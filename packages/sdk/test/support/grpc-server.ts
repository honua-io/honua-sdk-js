import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  type QueryFeaturesRequest,
  QueryFeaturesRequestSchema,
  QueryFeaturesResponseSchema,
} from "@honua/geospatial-grpc/geospatial/v1/feature_service_pb.js";
import { createHonua } from "@honua/sdk";
import { GRPC_WEB_TRAILER_FLAG, decodeGrpcWebFrames, encodeGrpcWebFrame } from "@honua/sdk/grpc-web";

type Answer = MessageInitShape<typeof QueryFeaturesResponseSchema>;

export function grpcReply(answer: Answer): Response {
  const message = encodeGrpcWebFrame(
    toBinary(QueryFeaturesResponseSchema, create(QueryFeaturesResponseSchema, answer)),
  );
  const trailers = encodeGrpcWebFrame(new TextEncoder().encode("grpc-status: 0\r\n"), GRPC_WEB_TRAILER_FLAG);
  return new Response(Uint8Array.from([...message, ...trailers]));
}

export function grpcRefusal(status: number, message: string): Response {
  const trailers = new TextEncoder().encode(`grpc-status: ${status}\r\ngrpc-message: ${message}\r\n`);
  return new Response(new Uint8Array(encodeGrpcWebFrame(trailers, GRPC_WEB_TRAILER_FLAG)));
}

/** A layer whose QueryFeatures calls go to `answer`, and whose layer description is `layer`. */
export function openGrpcLayer(answer: (request: QueryFeaturesRequest) => Answer | Response, layer: object = {}) {
  const requests: QueryFeaturesRequest[] = [];
  const descriptions: string[] = [];
  const client = createHonua({
    baseUrl: "https://grpc.test",
    transport: "grpc-web",
    retries: 0,
    fetch: async (input, init) => {
      if (init?.method !== "POST") {
        descriptions.push(String(input));
        return Response.json(layer);
      }
      const { messages } = decodeGrpcWebFrames(init.body as Uint8Array);
      const request = fromBinary(QueryFeaturesRequestSchema, messages[0]);
      requests.push(request);
      const reply = answer(request);
      return reply instanceof Response ? reply : grpcReply(reply);
    },
  });
  return { source: client.layer("parks", 0), requests, descriptions };
}
