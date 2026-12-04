"""Private execution evidence for the pinned public SDKs. Mount as sitecustomize.py."""
import contextvars
import functools
import inspect
import json
import os
import uuid
from weakref import WeakKeyDictionary


def install(path):
    import httpx
    import honua_admin as admin
    import honua_sdk as sdk
    from honua_sdk.protocols.geoservices import AsyncGeoServicesFeatureServerClient, GeoServicesFeatureServerClient

    active_call = contextvars.ContextVar("publish_eval_call", default=None)
    client_ids = WeakKeyDictionary()

    def emit(event):
        record = json.dumps(event, separators=(",", ":")).encode() + b"\n"
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        try:
            os.write(fd, record)
        finally:
            os.close(fd)

    def client_id(obj):
        if obj not in client_ids:
            client_ids[obj] = uuid.uuid4().hex
        return client_ids[obj]

    def observe(cls, name, event):
        original = getattr(cls, name)
        signature = inspect.signature(original)

        def start():
            call = uuid.uuid4().hex
            if name == "publish":
                emit({"kind": "publish_attempt", "call": call})
            return call

        def completed(call, args, kwargs, result):
            bound = signature.bind(*args, **kwargs)
            bound.apply_defaults()
            emit({"call": call, **event(bound.arguments, result)})

        if inspect.iscoroutinefunction(original):
            @functools.wraps(original)
            async def wrapped(*args, **kwargs):
                call = start()
                token = active_call.set(call)
                try:
                    result = await original(*args, **kwargs)
                    completed(call, args, kwargs, result)
                    return result
                finally:
                    active_call.reset(token)
        else:
            @functools.wraps(original)
            def wrapped(*args, **kwargs):
                call = start()
                token = active_call.set(call)
                try:
                    result = original(*args, **kwargs)
                    completed(call, args, kwargs, result)
                    return result
                finally:
                    active_call.reset(token)
        setattr(cls, name, wrapped)

    def tag_send(cls):
        original = cls.send

        def tag(request):
            if active_call.get() is not None:
                request.headers["X-Honua-Eval-Call"] = active_call.get()

        if inspect.iscoroutinefunction(original):
            @functools.wraps(original)
            async def send(self, request, **kwargs):
                tag(request)
                return await original(self, request, **kwargs)
        else:
            @functools.wraps(original)
            def send(self, request, **kwargs):
                tag(request)
                return original(self, request, **kwargs)
        cls.send = send

    def connections(args, result):
        typed = isinstance(result, list) and all(isinstance(entry, admin.SecureConnectionSummary) for entry in result)
        entries = [{"id": entry.connection_id, "name": entry.name} for entry in result] if typed else []
        return {"kind": "connections", "client": client_id(args["self"]._client), "typed": typed, "entries": entries}

    fields = ("enabled", "schema", "table", "layer_name", "primary_key", "service_name")

    def publish(args, result):
        request = args["request"]
        req_typed = isinstance(request, admin.PublishLayerRequest)
        receipt_typed = isinstance(result, admin.PublishedLayerSummary)
        return {"kind": "publish", "client": client_id(args["self"]._client), "connection": args["conn_id"],
                "request": {k: getattr(request, k) for k in fields} if req_typed else None,
                "receipt": {k: getattr(result, k) for k in fields} if receipt_typed else None,
                "typed": receipt_typed}

    def client(args, _):
        http = args.get("client")
        supplied_auth = any(args.get(k) is not None for k in ("api_key", "bearer_token", "auth_provider"))
        if http is not None:
            supplied_auth |= bool(http.auth or http.cookies or
                                  any(k in http.headers for k in ("authorization", "cookie", "x-api-key")))
        return {"kind": "client", "client": client_id(args["self"]), "anonymous": not supplied_auth}

    def catalog(args, result):
        service = args["self"]
        layers = result.get("layers") if isinstance(result, dict) else None
        entries = ([{"id": row.get("id"), "name": row.get("name")} for row in layers if isinstance(row, dict)]
                   if isinstance(layers, list) else None)
        return {"kind": "catalog", "client": client_id(service.client), "path": service.path, "entries": entries}

    def layer(args, result):
        service = args["self"]
        result = result if isinstance(result, dict) else {}
        return {"kind": "layer", "client": client_id(service.client), "path": service.path,
                "index": args["layer_id"], "id": result.get("id"), "name": result.get("name")}

    def query(args, result):
        reader = args["self"]
        params = args.get("extra_params") or {}
        result = result if isinstance(result, dict) else {}
        ids = result.get("objectIds")
        if "objectIds" not in result and isinstance(result.get("features"), list):
            # Preserve each row, including malformed or missing IDs, for exact membership grading.
            field = result.get("objectIdFieldName")
            ids = []
            for feature in result["features"]:
                attrs = feature.get("attributes") if isinstance(feature, dict) else None
                attrs = attrs if isinstance(attrs, dict) else {}
                if field:
                    ids.append(attrs.get(field))
                else:
                    names = [k for k in attrs if k.lower() in ("objectid", "id", "fid")]
                    ids.append(attrs[names[0]] if len(names) == 1 else None)
        return {"kind": "query", "client": client_id(reader), "path": reader.feature_server(args["service_id"]).path,
                "index": args["layer_id"], "where": params.get("where", args["where"]), "ids": ids,
                "offset": params.get("resultOffset", 0), "partial": result.get("exceededTransferLimit", False)}

    for cls in (admin.AdminConnectionsClient, admin.AsyncAdminConnectionsClient):
        observe(cls, "list", connections)
    for cls in (admin.AdminLayersClient, admin.AsyncAdminLayersClient):
        observe(cls, "publish", publish)
    for cls in (sdk.HonuaClient, sdk.AsyncHonuaClient):
        observe(cls, "__init__", client)
        observe(cls, "query_features", query)
    for cls in (GeoServicesFeatureServerClient, AsyncGeoServicesFeatureServerClient):
        observe(cls, "metadata", catalog)
        observe(cls, "layer_metadata", layer)
    for cls in (httpx.Client, httpx.AsyncClient):
        tag_send(cls)


if os.environ.get("HONUA_SDK_WITNESS"):
    install(os.environ["HONUA_SDK_WITNESS"])
