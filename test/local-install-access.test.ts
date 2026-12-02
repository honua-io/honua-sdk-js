import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/control-plane/generated/admin-operations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/control-plane/generated/admin-operations.js")>()),
  ADMIN_RELEASE_CONTRACT_COMPATIBLE: true,
  ADMIN_RELEASE_OPERATION_COUNT: 396,
  ADMIN_RELEASE_CONTRACT_STATUS: "compatible",
}));

import { inspectLocalAgentAccess, installHonuaLocal } from "../src/local-install.js";
import { writePrivateFileAtomic } from "../src/node/private-file.js";

const cleanup: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of cleanup.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("local installer access handoff", () => {
  it("keeps material file-bound and returns exact secret-free identity and grant evidence", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-"));
    cleanup.push(directory);
    const material = "hnua_one-time-material-that-must-not-enter-the-receipt";
    const credentialId = "11111111-1111-4111-8111-111111111111";
    const grants = ["admin:read", "admin:write", "read:*"];
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
      if (url.pathname === "/api/v1/admin/api-keys" && init?.method === "POST") {
        return jsonResponse(
          {
            success: true,
            data: {
              apiKey: { id: credentialId, name: "honua-local-agent", permissions: grants, status: "active" },
              key: material,
            },
          },
          201,
        );
      }
      if (url.pathname === "/api/v1/admin/api-keys" && init?.method === "GET") {
        return jsonResponse({
          success: true,
          data: [
            {
              id: credentialId,
              name: "honua-local-agent",
              keyPrefix: material.slice(0, 12),
              permissions: grants,
              status: "active",
            },
          ],
        });
      }
      if (url.pathname === `/api/v1/admin/api-keys/${credentialId}/effective-permissions`) {
        return jsonResponse({
          success: true,
          data: {
            id: credentialId,
            name: "honua-local-agent",
            permissions: grants,
            status: "active",
            canAuthenticate: true,
          },
        });
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url.pathname}`);
    });
    const result = await installHonuaLocal(
      { directory, profile: "gp-dev", timeoutMs: 1_000 },
      {
        fetchFn,
        randomSecret: (bytes) => `generated-${bytes}`,
        run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
        wait: async () => undefined,
      },
    );

    expect(result.accessCredential).toEqual({
      id: credentialId,
      name: "honua-local-agent",
      status: "active",
      requestedGrants: grants,
      effectiveGrants: grants,
      canAuthenticate: true,
      referenceType: "private-env-file",
      referenceDigestSha256: createHash("sha256")
        .update(`file:${path.join(directory, ".env")}#HONUA_ADMIN_KEY`, "utf8")
        .digest("hex"),
      provisioned: true,
    });
    expect(JSON.stringify(result)).not.toContain(material);
    expect(readFileSync(result.envFile, "utf8")).toContain(`HONUA_ADMIN_KEY=${material}`);
    expect(readFileSync(result.mcpConfigFile, "utf8")).toContain(material);
    if (process.platform !== "win32") {
      expect(statSync(result.envFile).mode & 0o777).toBe(0o600);
      expect(statSync(result.mcpConfigFile).mode & 0o777).toBe(0o600);
    }
    const reused = await installHonuaLocal(
      { directory, profile: "gp-dev", timeoutMs: 1_000 },
      {
        fetchFn,
        randomSecret: (bytes) => `unused-${bytes}`,
        run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
        wait: async () => undefined,
      },
    );
    expect(reused.accessCredential).toEqual({ ...result.accessCredential, provisioned: false });
    expect(JSON.stringify(reused)).not.toContain(material);
    expect(fetchFn).toHaveBeenCalledTimes(6);
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  }, 20_000);

  it("fails closed instead of reusing a broader existing local-agent credential", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-scope-"));
    cleanup.push(directory);
    const material = "hnua_existing-material-that-must-not-enter-the-error";
    const envFile = path.join(directory, ".env");
    await writePrivateFileAtomic(
      envFile,
      [
        "HONUA_SERVER_IMAGE=example.invalid/honua@sha256:1234",
        "HONUA_HTTP_PORT=8080",
        "POSTGRES_PASSWORD=postgres",
        "HONUA_ADMIN_PASSWORD=root",
        "HONUA_CONNECTION_ENCRYPTION_MASTER_KEY=master",
        `HONUA_ADMIN_KEY=${material}`,
        "",
      ].join("\n"),
    );
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
      if (url.pathname === "/api/v1/admin/api-keys") {
        return jsonResponse({
          success: true,
          data: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              name: "honua-local-agent",
              keyPrefix: material.slice(0, 12),
              permissions: ["admin:approve", "admin:read", "admin:write", "read:*"],
              status: "active",
            },
          ],
        });
      }
      if (url.pathname === "/api/v1/admin/api-keys/44444444-4444-4444-8444-444444444444/effective-permissions") {
        return jsonResponse({
          success: true,
          data: {
            id: "44444444-4444-4444-8444-444444444444",
            name: "honua-local-agent",
            permissions: ["admin:read", "admin:write", "read:*"],
            status: "active",
            canAuthenticate: true,
          },
        });
      }
      throw new Error(`unexpected request ${url.pathname}`);
    });

    await expect(
      installHonuaLocal(
        { directory, profile: "gp-dev", timeoutMs: 1_000 },
        {
          fetchFn,
          randomSecret: (bytes) => `unused-${bytes}`,
          run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
          wait: async () => undefined,
        },
      ),
    ).rejects.toThrow("exactly one active local-agent identity");
  });

  it.each(["effective-permissions failure", "broader effective grants"])(
    "revokes a newly issued key after %s",
    async (failure) => {
      const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-rollback-"));
      cleanup.push(directory);
      const credentialId = "22222222-2222-4222-8222-222222222222";
      const material = "hnua_orphan-prevention-material";
      let revoked = 0;
      const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
        if (url.pathname === "/api/v1/admin/api-keys" && init?.method === "POST") {
          return jsonResponse(
            {
              success: true,
              data: {
                apiKey: {
                  id: credentialId,
                  name: "honua-local-agent",
                  permissions: ["admin:read", "admin:write", "read:*"],
                  status: "active",
                },
                key: material,
              },
            },
            201,
          );
        }
        if (url.pathname === `/api/v1/admin/api-keys/${credentialId}/effective-permissions`) {
          if (failure === "effective-permissions failure") {
            return jsonResponse({ title: "Unavailable", status: 503 }, 503);
          }
          return jsonResponse({
            success: true,
            data: {
              id: credentialId,
              name: "honua-local-agent",
              permissions: ["admin:approve", "admin:read", "admin:write", "read:*"],
              status: "active",
              canAuthenticate: true,
            },
          });
        }
        if (url.pathname === `/api/v1/admin/api-keys/${credentialId}/revoke` && init?.method === "POST") {
          revoked += 1;
          return jsonResponse({ success: true, data: { id: credentialId, status: "revoked" } });
        }
        throw new Error(`unexpected request ${init?.method ?? "GET"} ${url.pathname}`);
      });

      await expect(
        installHonuaLocal(
          { directory, timeoutMs: 1_000 },
          {
            fetchFn,
            randomSecret: (bytes) => `generated-${bytes}`,
            run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
            wait: async () => undefined,
          },
        ),
      ).rejects.toThrow();
      expect(revoked).toBe(1);
      expect(readFileSync(path.join(directory, ".env"), "utf8")).not.toContain(material);
    },
  );

  it("revokes and scrubs a newly issued key when private-file persistence fails", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-persist-"));
    cleanup.push(directory);
    const credentialId = "33333333-3333-4333-8333-333333333333";
    const material = "hnua_persistence-failure-material";
    let revoked = 0;
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
      if (url.pathname === "/api/v1/admin/api-keys" && init?.method === "POST") {
        return jsonResponse(
          {
            success: true,
            data: {
              apiKey: {
                id: credentialId,
                name: "honua-local-agent",
                permissions: ["admin:read", "admin:write", "read:*"],
                status: "active",
              },
              key: material,
            },
          },
          201,
        );
      }
      if (url.pathname === `/api/v1/admin/api-keys/${credentialId}/effective-permissions`) {
        mkdirSync(path.join(directory, ".mcp.json"));
        return jsonResponse({
          success: true,
          data: {
            id: credentialId,
            name: "honua-local-agent",
            permissions: ["admin:read", "admin:write", "read:*"],
            status: "active",
            canAuthenticate: true,
          },
        });
      }
      if (url.pathname === `/api/v1/admin/api-keys/${credentialId}/revoke` && init?.method === "POST") {
        revoked += 1;
        return jsonResponse({ success: true, data: { id: credentialId, status: "revoked" } });
      }
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url.pathname}`);
    });

    await expect(
      installHonuaLocal(
        { directory, timeoutMs: 1_000 },
        {
          fetchFn,
          randomSecret: (bytes) => `generated-${bytes}`,
          run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
          wait: async () => undefined,
        },
      ),
    ).rejects.toThrow();
    expect(revoked).toBe(1);
    expect(readFileSync(path.join(directory, ".env"), "utf8")).not.toContain(material);
  });

  it("refuses to reuse an existing permissive credential file", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-mode-"));
    cleanup.push(directory);
    const material = "hnua_existing-private-material";
    const envFile = path.join(directory, ".env");
    writeFileSync(
      envFile,
      [
        "HONUA_SERVER_IMAGE=example.invalid/honua@sha256:1234",
        "HONUA_HTTP_PORT=8080",
        "POSTGRES_PASSWORD=postgres",
        "HONUA_ADMIN_PASSWORD=root",
        "HONUA_CONNECTION_ENCRYPTION_MASTER_KEY=master",
        `HONUA_ADMIN_KEY=${material}`,
        "",
      ].join("\n"),
      { encoding: "utf8", mode: 0o644 },
    );
    if (process.platform !== "win32") chmodSync(envFile, 0o644);
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
      if (url.pathname === "/api/v1/admin/api-keys") {
        return jsonResponse({
          success: true,
          data: [
            {
              id: "44444444-4444-4444-8444-444444444444",
              name: "honua-local-agent",
              keyPrefix: material.slice(0, 12),
              permissions: ["admin:read", "admin:write", "read:*"],
              status: "active",
            },
          ],
        });
      }
      if (url.pathname === "/api/v1/admin/api-keys/44444444-4444-4444-8444-444444444444/effective-permissions") {
        return jsonResponse({
          success: true,
          data: {
            id: "44444444-4444-4444-8444-444444444444",
            name: "honua-local-agent",
            permissions: ["admin:read", "admin:write", "read:*"],
            status: "active",
            canAuthenticate: true,
          },
        });
      }
      throw new Error(`unexpected request ${url.pathname}`);
    });

    await expect(
      installHonuaLocal(
        { directory, timeoutMs: 1_000 },
        {
          fetchFn,
          run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
          wait: async () => undefined,
        },
      ),
    ).rejects.toThrow("Refusing to read local credentials from an unverified private file");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(readFileSync(envFile, "utf8")).toContain(material);
  });

  it.each([
    { label: "legacy two-grant key is re-minted with read:*", listed: LEGACY_GRANTS },
    { label: "effective-permissions missing read:* takes the legacy path", listed: CURRENT_GRANTS },
  ])("$label", async ({ listed }) => {
    const directory = await legacyInstallDirectory("honua-local-access-legacy-");
    const scenario = legacyServer({ listedGrants: listed });

    const result = await installHonuaLocal(
      { directory, profile: "gp-dev", timeoutMs: 1_000 },
      runtimeFor(scenario.fetchFn),
    );

    expect(result.credentialReissued).toBe(true);
    expect(result.reason).toBe("legacy-grants");
    expect(result.accessCredential).toMatchObject({
      id: NEW_ID,
      name: "honua-local-agent",
      requestedGrants: CURRENT_GRANTS,
      effectiveGrants: CURRENT_GRANTS,
      provisioned: true,
    });
    expect(scenario.created).toEqual([{ name: "honua-local-agent", permissions: CURRENT_GRANTS }]);
    expect(scenario.revoked).toEqual([LEGACY_ID]);
    expect(readFileSync(path.join(directory, ".env"), "utf8")).toContain(UNRELATED_ENV_TEXT);
    for (const file of [".env", ".mcp.json", "claude_desktop_config.json"]) {
      const content = readFileSync(path.join(directory, file), "utf8");
      expect(content).toContain(NEW_MATERIAL);
      expect(content).not.toContain(LEGACY_MATERIAL);
    }
    expect(JSON.stringify(result)).not.toContain(NEW_MATERIAL);
    expect(JSON.stringify(result)).not.toContain(LEGACY_MATERIAL);
  });

  it("reports credentialReissued false when the existing key already carries read:*", async () => {
    const directory = await legacyInstallDirectory("honua-local-access-current-");
    const scenario = legacyServer({ listedGrants: CURRENT_GRANTS, effectiveGrants: CURRENT_GRANTS });

    const result = await installHonuaLocal({ directory, timeoutMs: 1_000 }, runtimeFor(scenario.fetchFn));

    expect(result.credentialReissued).toBe(false);
    expect(result).not.toHaveProperty("reason");
    expect(result.accessCredential).toMatchObject({ id: LEGACY_ID, provisioned: false });
    expect(scenario.created).toEqual([]);
    expect(scenario.revoked).toEqual([]);
  });

  it("rolls the replacement back when the legacy key cannot be revoked", async () => {
    const directory = await legacyInstallDirectory("honua-local-access-legacy-rollback-");
    const scenario = legacyServer({ listedGrants: LEGACY_GRANTS, failLegacyRevoke: true });

    await expect(installHonuaLocal({ directory, timeoutMs: 1_000 }, runtimeFor(scenario.fetchFn))).rejects.toThrow(
      "legacy local-agent credential could not be revoked",
    );

    expect(scenario.revoked).toEqual([NEW_ID]);
    expect(readFileSync(path.join(directory, ".env"), "utf8")).toContain(UNRELATED_ENV_TEXT);
    for (const file of [".env", ".mcp.json", "claude_desktop_config.json"]) {
      const content = readFileSync(path.join(directory, file), "utf8");
      expect(content).toContain(LEGACY_MATERIAL);
      expect(content).not.toContain(NEW_MATERIAL);
    }
  });

  it.each([
    {
      label: "two active local-agent keys",
      extraKeys: [{ id: OTHER_ID, keyPrefix: "hnua_other-p", permissions: LEGACY_GRANTS }],
      prefix: undefined,
      message: "more than one active local-agent identity",
    },
    {
      label: "a key prefix that does not match .env",
      extraKeys: [],
      prefix: "hnua_someone",
      message: "exactly one active local-agent identity",
    },
  ])("ambiguous state still refuses: $label", async ({ extraKeys, prefix, message }) => {
    const directory = await legacyInstallDirectory("honua-local-access-ambiguous-");
    const scenario = legacyServer({ listedGrants: LEGACY_GRANTS, extraKeys, prefix });

    await expect(installHonuaLocal({ directory, timeoutMs: 1_000 }, runtimeFor(scenario.fetchFn))).rejects.toThrow(
      message,
    );

    expect(scenario.created).toEqual([]);
    expect(scenario.revoked).toEqual([]);
    expect(readFileSync(path.join(directory, ".env"), "utf8")).toContain(LEGACY_MATERIAL);
  });

  it("read-only access inspection reports a legacy key instead of re-issuing it", async () => {
    const scenario = legacyServer({ listedGrants: LEGACY_GRANTS });

    await expect(inspectLocalAgentAccess("http://127.0.0.1:8080", LEGACY_MATERIAL, scenario.fetchFn)).rejects.toThrow(
      "without read:*",
    );
    expect(scenario.created).toEqual([]);
    expect(scenario.revoked).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("refuses a symbolic-link credential target", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "honua-local-access-symlink-"));
    cleanup.push(directory);
    const external = path.join(directory, "external.env");
    writeFileSync(external, "DO_NOT_OVERWRITE=true\n", "utf8");
    symlinkSync(external, path.join(directory, ".env"));

    await expect(
      installHonuaLocal(
        { directory, timeoutMs: 1_000 },
        {
          randomSecret: (bytes) => `generated-${bytes}`,
          run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
          wait: async () => undefined,
        },
      ),
    ).rejects.toThrow("unverified private file");
    expect(readFileSync(external, "utf8")).toBe("DO_NOT_OVERWRITE=true\n");
  });
});

const CURRENT_GRANTS = ["admin:read", "admin:write", "read:*"];
const UNRELATED_ENV_TEXT = '# consumer configuration\nexport CONSUMER_SECRET="retain=exactly"\n';
const LEGACY_GRANTS = ["admin:read", "admin:write"];
const LEGACY_ID = "55555555-5555-4555-8555-555555555555";
const NEW_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ID = "77777777-7777-4777-8777-777777777777";
const LEGACY_MATERIAL = "hnua_legacy-two-grant-material";
const NEW_MATERIAL = "hnua_reissued-read-wildcard-material";

async function legacyInstallDirectory(prefix: string): Promise<string> {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanup.push(directory);
  await writePrivateFileAtomic(
    path.join(directory, ".env"),
    [
      "HONUA_SERVER_IMAGE=example.invalid/honua@sha256:1234",
      "HONUA_HTTP_PORT=8080",
      "POSTGRES_PASSWORD=postgres",
      "HONUA_ADMIN_PASSWORD=root",
      "HONUA_CONNECTION_ENCRYPTION_MASTER_KEY=master",
      `HONUA_ADMIN_KEY=${LEGACY_MATERIAL}`,
      UNRELATED_ENV_TEXT,
    ].join("\n"),
  );
  const legacyConfig = JSON.stringify({ mcpServers: { honua: { env: { HONUA_ADMIN_KEY: LEGACY_MATERIAL } } } });
  await writePrivateFileAtomic(path.join(directory, ".mcp.json"), legacyConfig);
  await writePrivateFileAtomic(path.join(directory, "claude_desktop_config.json"), legacyConfig);
  return directory;
}

function legacyServer(options: {
  readonly listedGrants: readonly string[];
  readonly effectiveGrants?: readonly string[];
  readonly extraKeys?: readonly { id: string; keyPrefix: string; permissions: readonly string[] }[];
  readonly prefix?: string;
  readonly failLegacyRevoke?: boolean;
}) {
  const created: unknown[] = [];
  const revoked: string[] = [];
  const effective = (id: string, permissions: readonly string[]) =>
    jsonResponse({
      success: true,
      data: { id, name: "honua-local-agent", permissions, status: "active", canAuthenticate: true },
    });
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const method = (input instanceof Request ? input.method : init?.method) ?? "GET";
    if (url.pathname === "/healthz/ready") return new Response("ready", { status: 200 });
    if (url.pathname === "/api/v1/admin/api-keys" && method === "GET") {
      return jsonResponse({
        success: true,
        data: [
          {
            id: LEGACY_ID,
            name: "honua-local-agent",
            keyPrefix: options.prefix ?? LEGACY_MATERIAL.slice(0, 12),
            permissions: options.listedGrants,
            status: "active",
          },
          ...(options.extraKeys ?? []).map((key) => ({ ...key, name: "honua-local-agent", status: "active" })),
        ],
      });
    }
    if (url.pathname === "/api/v1/admin/api-keys" && method === "POST") {
      const body = input instanceof Request ? await input.text() : String(init?.body);
      created.push(JSON.parse(body));
      return jsonResponse(
        {
          success: true,
          data: {
            apiKey: { id: NEW_ID, name: "honua-local-agent", permissions: CURRENT_GRANTS, status: "active" },
            key: NEW_MATERIAL,
          },
        },
        201,
      );
    }
    if (url.pathname === `/api/v1/admin/api-keys/${LEGACY_ID}/effective-permissions`) {
      return effective(LEGACY_ID, options.effectiveGrants ?? LEGACY_GRANTS);
    }
    if (url.pathname === `/api/v1/admin/api-keys/${NEW_ID}/effective-permissions`) {
      return effective(NEW_ID, CURRENT_GRANTS);
    }
    const revoke = /^\/api\/v1\/admin\/api-keys\/([^/]+)\/revoke$/.exec(url.pathname);
    if (revoke?.[1] && method === "POST") {
      if (revoke[1] === LEGACY_ID && options.failLegacyRevoke) {
        return jsonResponse({ title: "Unavailable", status: 503 }, 503);
      }
      revoked.push(revoke[1]);
      return jsonResponse({ success: true, data: { id: revoke[1], status: "revoked" } });
    }
    throw new Error(`unexpected request ${method} ${url.pathname}`);
  });
  return { fetchFn, created, revoked };
}

function runtimeFor(fetchFn: typeof fetch) {
  return {
    fetchFn,
    randomSecret: (bytes: number) => `unused-${bytes}`,
    run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
    wait: async () => undefined,
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}
