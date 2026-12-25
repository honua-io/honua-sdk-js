import { type HonuaHttpError, type HonuaOptions, createHonua, redactHeaders, redactUrl } from "@honua/sdk";
import { expect, it } from "vitest";
import { redactText } from "../src/redaction.js";
import { createMessageReader } from "../src/stream-messages.js";

const SECRET = "s3cr3t-value";
const baseUrl = "https://example.org";

const TENANT_SIGN_IN = { headers: { "Tenant-Pass": SECRET } };

async function failWith(body: unknown, signIn: HonuaOptions = TENANT_SIGN_IN): Promise<HonuaHttpError> {
  const fetch = async () => Response.json(body, { status: 400 });
  await using client = createHonua({ baseUrl, fetch, ...signIn });
  return client
    .layer("parks", 0)
    .query()
    .then(
      () => expect.unreachable(),
      (error) => error,
    );
}

it.each(["X-Amz-Security-Token", "X-Goog-Api-Key", "Tenant-Pass", "X-Session", "Set-Cookie", "Authorization"])(
  "leaves the value of the header %s out",
  (name) => {
    expect(redactHeaders({ [name]: SECRET })).toEqual({ [name.toLowerCase()]: "[REDACTED]" });
  },
);

it("keeps the headers that describe a request", () => {
  const headers = { accept: "application/json", "content-type": "text/plain", "x-request-id": "r-1", etag: '"1"' };
  expect(redactHeaders(headers)).toEqual(headers);
  expect(redactHeaders({ location: `/tiles?sig=${SECRET}` })).toEqual({ location: "/tiles?sig=%5BREDACTED%5D" });
});

it.each(["token", "sig", "X-Amz-Signature", "subscription-key", "tenant", "code"])(
  "leaves the value of the query parameter %s out of an address",
  (name) => {
    const redacted = `${name}=%5BREDACTED%5D`;
    expect(redactUrl(`${baseUrl}/a?f=json&${name}=${SECRET}`)).toBe(`${baseUrl}/a?f=json&${redacted}`);
    expect(redactUrl(`/a?${name}=${SECRET}`)).toBe(`/a?${redacted}`);
    expect(redactText(`GET ${baseUrl}/a?${name}=${SECRET} failed`)).toBe(`GET ${baseUrl}/a?${redacted} failed`);
  },
);

it("leaves out the user and the fragment of an address, and keeps what was asked for", () => {
  expect(redactUrl(`https://ana:${SECRET}@example.org/a#access_token=${SECRET}`)).toBe(`${baseUrl}/a`);
  expect(redactUrl(`/a#access_token=${SECRET}`)).toBe("/a");
  const asked = `${baseUrl}/a?where=A%3D1&outFields=*&resultOffset=10&$top=5&bbox=1,2,3,4&limit=10`;
  expect(redactUrl(asked)).toBe(asked);
});

it("gives a receipt without the credentials that the server repeats", async () => {
  const details = [`token=${SECRET}`, `{"apiKey":"${SECRET}"}`, `X-Api-Key: ${SECRET}`, `/next?sig=${SECRET}`];
  const error = await failWith({ error: { code: 400, message: `client_secret=${SECRET} is wrong`, details } });
  expect(error.serverDetails).toHaveLength(details.length);
  expect(JSON.stringify([error.message, error.serverDetails, error.receipt])).not.toContain(SECRET);
  expect(JSON.stringify(error)).not.toContain(SECRET);
});

it("gives the details of a failure without the values of secret names", async () => {
  const fieldErrors = [{ code: "range", path: "/limit", field: "limit", message: `password=${SECRET}` }];
  const serverFeature = { id: 7, properties: { accessToken: SECRET, name: "Pump" }, notes: [`token=${SECRET}`] };
  const { receipt } = await failWith({ code: "edit.conflict", message: "Stale", fieldErrors, serverFeature });
  expect(JSON.stringify(receipt)).not.toContain(SECRET);
  expect(receipt.details).toMatchObject({ serverFeature: { id: 7, properties: { name: "Pump" } } });
  expect(receipt.fieldErrors).toMatchObject([{ field: "limit" }]);
});

it.each<[string, HonuaOptions]>([
  [`API key ${SECRET} is not known`, { apiKey: SECRET }],
  [`Tenant-Pass: ${SECRET} is wrong`, TENANT_SIGN_IN],
  [`The token ${SECRET} is not valid`, { token: SECRET }],
  [`Authorization: ApiKey ${SECRET}`, {}],
  ["Authorization: ApiKey onlylowercase", {}],
  [`Ocp-Apim-Subscription-Key: ${SECRET}`, {}],
  [`apiKey: ${SECRET}`, {}],
  [`sig=${SECRET} is wrong`, {}],
])("removes a credential from the message %j", async (message, signIn) => {
  const details = signIn.headers ? { requestHeaders: signIn.headers } : { sig: SECRET };
  const error = await failWith({ code: "auth.refused", message, details }, signIn);
  expect(JSON.stringify([error.message, error.receipt])).not.toContain(SECRET);
  expect(error.message).toContain("[REDACTED]");
});

it.each([
  "Authorization: missing credentials",
  "Authorization: missing credentials.",
  "Authorization: required parameter",
  "Authorization: invalid credentials",
])("keeps ordinary words in the message %j", async (message) => {
  const error = await failWith({ code: "auth.refused", message }, {});
  expect(error.message).toBe(message);
});

it("removes credentials from the reason of a refused row and of an ended stream", async () => {
  const description = `token=${SECRET} refused, /x?sig=${SECRET}`;
  const rows = { deleteResults: [{ objectId: 1, success: false, error: { code: 1, description } }] };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(rows) });
  const { deletes } = await client.layer("parks", 0).applyEdits({ deletes: [1] });
  expect(deletes[0].error).toBe("token=[REDACTED] refused, /x?sig=%5BREDACTED%5D");
  const ended = { type: "status", data: JSON.stringify({ status: "error", message: description }) };
  expect(() => createMessageReader()(ended)).toThrow("token=[REDACTED] refused");
});

it("removes the credential of the request from what a server says about an edit or a stream", async () => {
  const replyWith = async (body: unknown) => {
    const client = createHonua({ baseUrl, token: SECRET, fetch: async () => Response.json(body) });
    return client.layer("parks", 0).applyEdits({ deletes: [1] });
  };
  const said = `Key ${SECRET} may not delete`;
  const redacted = "Key [REDACTED] may not delete";
  const row = { objectId: 1, success: false, error: { code: 1, description: said } };
  expect((await replyWith({ deleteResults: [row] })).deletes[0].error).toBe(redacted);
  await expect(replyWith({ error: { code: 400, message: said } })).rejects.toMatchObject({
    cause: { message: redacted },
  });

  const event = `data: ${JSON.stringify({ type: "status", status: "error", message: said })}\n\n`;
  const fetch = async () => new Response(event, { headers: { "content-type": "text/event-stream" } });
  await using client = createHonua({ baseUrl, token: SECRET, fetch });
  const stream = client.layer("parks", 0).stream({ url: `${baseUrl}/events`, reconnect: false });
  await expect(stream[Symbol.asyncIterator]().next()).rejects.toThrow(redacted);
});

it("keeps codes, request IDs and longer words that share the value of a header", async () => {
  const headers = { "X-App": "honua", "X-Trace-Id": "trace-12345", "X-Env": "test" };
  const body = { code: "honua.edit.conflict", correlationId: "trace-12345", message: "Use the latest version" };
  const error = await failWith(body, { headers });
  expect(error).toMatchObject({ code: "honua.edit.conflict", serverCode: "honua.edit.conflict" });
  expect(error.receipt.correlationId).toBe("trace-12345");
  expect(error.message).toBe("Use the latest version");
});

it("removes the settings in the fragment of an address that a text or a header quotes", () => {
  const address = `${baseUrl}/c#access_token=${SECRET}`;
  expect(redactText(`Cannot read ${address}`)).not.toContain(SECRET);
  expect(JSON.stringify(redactHeaders({ location: address, link: `<${address}>` }))).not.toContain(SECRET);
});

it.each([
  "Missing authorization: sign in first",
  "Invalid token: expired",
  "Unexpected token at 4",
  "The password is too short",
  "where=1=1 is not valid",
])("keeps the text %j", async (message) => {
  expect((await failWith({ error: { code: 400, message } })).message).toBe(message);
});

it("keeps the reply for the application, and out of what a logger prints", async () => {
  const body = { error: { code: 400, message: "Refused", details: [`token=${SECRET}`] } };
  const error = await failWith(body);
  expect(error.body).toEqual(body);
  expect(Object.keys(error)).not.toContain("body");
});
