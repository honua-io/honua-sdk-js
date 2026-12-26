import { HonuaCapabilityNotSupportedError, HonuaError, HonuaValidationError, createHonua } from "@honua/sdk";
import { addAttachment, deleteAttachments, downloadAttachment, listAttachments } from "@honua/sdk/query";
import { expect, it } from "vitest";

function attachmentMockFetch(calls: string[]): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/42/attachments?f=json")) {
      return Response.json({ attachmentInfos: [{ id: 7, name: "photo.jpg", contentType: "image/jpeg", size: 3 }] });
    }
    if (url.endsWith("/42/addAttachment")) {
      const form = init?.body as FormData;
      expect(form.get("f")).toBe("json");
      expect((form.get("attachment") as File).name).toBe("note.txt");
      return Response.json({ addAttachmentResult: { objectId: 7, success: true } });
    }
    if (url.endsWith("/42/attachments/7")) {
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "Content-Type": "image/jpeg", "Content-Disposition": 'attachment; filename="photo.jpg"' },
      });
    }
    if (url.endsWith("/42/deleteAttachments")) {
      expect(String(init?.body)).toContain("attachmentIds=7%2C8");
      return Response.json({
        deleteAttachmentResults: [
          { objectId: 7, success: true },
          { objectId: 8, success: false, error: { code: 1004, description: "Not found" } },
        ],
      });
    }
    return Response.json({}, { status: 404 });
  };
}

it("lists and uploads attachments on a GeoServices REST layer", async () => {
  const calls: string[] = [];
  const client = createHonua({
    baseUrl: "https://srv.example",
    apiKey: "secret-key",
    fetch: attachmentMockFetch(calls),
  });
  const layer = client.layer("parcels", 0);
  const listed = await listAttachments(layer, 42);
  expect(listed).toEqual([
    {
      id: 7,
      name: "photo.jpg",
      contentType: "image/jpeg",
      size: 3,
      url: "https://srv.example/rest/services/parcels/FeatureServer/0/42/attachments/7",
    },
  ]);
  const added = await addAttachment(layer, {
    objectId: 42,
    name: "note.txt",
    contentType: "text/plain",
    data: new Uint8Array([65, 66]),
  });
  expect(added).toEqual({ objectId: 7, success: true });
  expect(calls).toHaveLength(2);
});

it("downloads and deletes attachments on a GeoServices REST layer", async () => {
  const calls: string[] = [];
  const client = createHonua({ baseUrl: "https://srv.example", fetch: attachmentMockFetch(calls) });
  const layer = client.layer("parcels", 0);
  const downloaded = await downloadAttachment(layer, { objectId: 42, attachmentId: 7 });
  expect(downloaded.name).toBe("photo.jpg");
  expect([...new Uint8Array(downloaded.data)]).toEqual([1, 2, 3]);
  const deleted = await deleteAttachments(layer, { objectId: 42, attachmentIds: [7, 8] });
  expect(deleted[0].success).toBe(true);
  expect(deleted[1].error?.description).toBe("Not found");
  expect(calls).toHaveLength(2);
});

it("refuses attachments on non-GeoServices sources and surfaces rejected uploads and oversized downloads", async () => {
  const client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async () =>
      Response.json({ addAttachmentResult: { objectId: 1, success: false, error: { description: "Denied" } } }),
  });
  const memory = await client.open({ id: "mem", features: [] });
  await expect(listAttachments(memory, 1)).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  const layer = client.layer("parcels", 0);
  await expect(addAttachment(layer, { objectId: 1, name: "a.txt", data: new Uint8Array([1]) })).rejects.toThrow(
    "Denied",
  );
  await expect(deleteAttachments(layer, { objectId: 1, attachmentIds: [] })).rejects.toBeInstanceOf(
    HonuaValidationError,
  );
  const capped = createHonua({
    baseUrl: "https://srv.example",
    maxReplyBytes: 4,
    fetch: async () => new Response(new Uint8Array(10), { headers: { "Content-Type": "application/octet-stream" } }),
  });
  await expect(downloadAttachment(capped.layer("parcels", 0), { objectId: 1, attachmentId: 2 })).rejects.toBeInstanceOf(
    HonuaError,
  );
});

it("rejects HTTP 200 JSON error bodies when downloading an attachment", async () => {
  const client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async () => Response.json({ error: { code: 499, message: "Token Required" } }, { status: 200 }),
  });
  const layer = client.layer("parcels", 0);
  await expect(downloadAttachment(layer, { objectId: 1, attachmentId: 9 })).rejects.toThrow("Token Required");
});
