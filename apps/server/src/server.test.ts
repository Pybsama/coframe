import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handleMcpRpc } from "@inkpair/mcp-server";
import { BoardActionSchema } from "@inkpair/schema";
import { RoomHub } from "./room-hub.js";
import { extractReadableTextFromHtml, validatePublicUrl } from "./web-tools.js";

describe("@inkpair/server RoomHub + MCP deduplication", () => {
  it("broadcasts exact created element IDs on SSE so Hocuspocus clients never duplicate nodes, and enforces RBAC", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkpair-srv-test-"));
    try {
      const hub = new RoomHub(tmpDir);
      const seen: Array<{ id?: string; createdElementId?: string }> = [];
      const unsub = hub.subscribe("test-room", (ev) => {
        seen.push({
          id: "id" in ev.action ? ev.action.id : undefined,
          createdElementId: ev.createdElementId
        });
      });

      const created = await handleMcpRpc(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "node_create", arguments: { text: "Event Bus" } }
        },
        hub,
        { roomId: "test-room", peerId: "mcp_1", actorName: "Claude", role: "collaborator" }
      );
      const payload = JSON.parse(
        ((created.result as { content: Array<{ text: string }> }).content[0]?.text) ?? "{}"
      ) as { ok: boolean; elementId?: string };
      expect(payload.ok).toBe(true);
      expect(payload.elementId).toBeTruthy();
      expect(seen.length).toBe(1);
      expect(seen[0]?.id).toBe(payload.elementId);
      expect(seen[0]?.createdElementId).toBe(payload.elementId);

      // Drafter role MUST be denied on committed layer
      const denied = await hub.applyAction(
        "test-room",
        {
          type: "node.create",
          kind: "rect",
          text: "Blocked",
          placement: { strategy: "open_viewport", gap: 56 },
          layer: "committed",
          durationMs: 400
        },
        { peerId: "d1", name: "Drafter", role: "drafter" }
      );
      expect(denied.ok).toBe(false);
      unsub();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks SSRF private/loopback URLs and strips scripts when extracting link text", async () => {
    expect((await validatePublicUrl("http://127.0.0.1:8787/api/health")).ok).toBe(false);
    expect((await validatePublicUrl("http://localhost:5173")).ok).toBe(false);
    expect((await validatePublicUrl("http://169.254.169.254/latest/meta-data/")).ok).toBe(false);
    expect((await validatePublicUrl("http://192.168.1.5/admin")).ok).toBe(false);
    expect((await validatePublicUrl("file:///etc/passwd")).ok).toBe(false);

    const parsed = extractReadableTextFromHtml(
      "<html><head><title>Raft &amp; Paxos</title><script>alert(1)</script><style>body{color:red}</style></head><body><h1>Consensus</h1><p>Quorum is N/2 + 1.</p></body></html>"
    );
    expect(parsed.title).toBe("Raft & Paxos");
    expect(parsed.text).toContain("Consensus");
    expect(parsed.text).toContain("Quorum is N/2 + 1.");
    expect(parsed.text).not.toContain("alert(1)");
    expect(parsed.text).not.toContain("color:red");
  });

  it("hashes scoped room tokens on disk, hides raw tokens on list, and enforces TTL + revocation", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkpair-tok-test-"));
    try {
      const hub = new RoomHub(tmpDir);
      const minted = hub.mintToken("r1", "drafter", "CI Bot", { ttlMs: 60_000 });
      expect(minted.token.startsWith("cf_")).toBe(true);
      expect(hub.resolveToken(`Bearer ${minted.token}`)?.role).toBe("drafter");

      const onDisk = fs.readFileSync(path.join(tmpDir, "_tokens.json"), "utf8");
      expect(onDisk).not.toContain(minted.token); // Never stored in plaintext!

      const summaries = hub.listTokens("r1");
      expect(summaries.length).toBe(1);
      expect("token" in summaries[0]!).toBe(false);

      expect(hub.revokeToken(minted.id, "r1")).toBe(true);
      expect(hub.resolveToken(`Bearer ${minted.token}`)).toBeNull();

      const expired = hub.mintToken("r1", "viewer", "Old Link", { ttlMs: -10 });
      // Force expiration timestamp into the past
      const disk2 = JSON.parse(fs.readFileSync(path.join(tmpDir, "_tokens.json"), "utf8")) as Array<{ id: string; expiresAt?: number }>;
      const target = disk2.find((t) => t.id === expired.id);
      if (target) target.expiresAt = Date.now() - 1000;
      fs.writeFileSync(path.join(tmpDir, "_tokens.json"), JSON.stringify(disk2));
      const reloaded = new RoomHub(tmpDir);
      expect(reloaded.resolveToken(`Bearer ${expired.token}`)).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("propagates createdElementId for REST BoardActionSchema payloads that omit optional id", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkpair-rest-dedup-"));
    try {
      const hub = new RoomHub(tmpDir);
      const parsed = BoardActionSchema.safeParse({
        type: "node.create",
        kind: "rect",
        text: "REST Node",
        placement: { strategy: "open_viewport", gap: 56 },
        layer: "committed"
      });
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect("id" in parsed.data).toBe(false);

      const seen: Array<{ actionId?: string; createdElementId?: string }> = [];
      const unsub = hub.subscribe("rest-room", (ev) => {
        seen.push({
          actionId: "id" in ev.action ? ev.action.id : undefined,
          createdElementId: ev.createdElementId
        });
      });

      const res = await hub.applyAction("rest-room", parsed.data, {
        peerId: "api_1",
        name: "API Agent",
        role: "collaborator"
      });
      expect(res.ok).toBe(true);
      expect(res.elementId).toBeTruthy();
      expect(seen[0]?.createdElementId).toBe(res.elementId);
      expect(seen[0]?.actionId).toBe(res.elementId);
      unsub();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks IPv6 loopback, private/link-local, and hex-normalized IPv4-mapped IPv6 SSRF URLs", async () => {
    expect((await validatePublicUrl("http://[::1]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[::ffff:127.0.0.1]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[::ffff:7f00:1]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[::ffff:169.254.169.254]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[fe80::1]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[fc00::1]/")).ok).toBe(false);
    expect((await validatePublicUrl("http://[fd12:3456::1]/")).ok).toBe(false);
  });

  it("grants collaborator access when INKPAIR_REQUIRE_AUTH=false and blocks billable/proxy routes when true", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inkpair-auth-test-"));
    const prevReq = process.env.INKPAIR_REQUIRE_AUTH;
    const prevData = process.env.INKPAIR_DATA_DIR;
    try {
      process.env.INKPAIR_DATA_DIR = tmpDir;
      process.env.INKPAIR_REQUIRE_AUTH = "false";
      vi.resetModules();
      const modOpen = await import("./index.js");
      const openAuth = modOpen.authorizeRoomAccess(undefined, "main", "read", { requireAuth: false });
      expect(openAuth.ok).toBe(true);
      if (openAuth.ok) expect(openAuth.role).toBe("collaborator");

      process.env.INKPAIR_REQUIRE_AUTH = "true";
      vi.resetModules();
      const modLocked = await import("./index.js");
      for (const route of [
        "/api/search",
        "/api/sources/fetch",
        "/api/live/gemini/session",
        "/api/live/gemini/verify",
        "/api/live/openai/session"
      ]) {
        const res = await modLocked.app.request(route, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: "test", url: "https://example.com" })
        });
        expect(res.status).toBe(401);
      }
    } finally {
      if (prevReq === undefined) delete process.env.INKPAIR_REQUIRE_AUTH;
      else process.env.INKPAIR_REQUIRE_AUTH = prevReq;
      if (prevData === undefined) delete process.env.INKPAIR_DATA_DIR;
      else process.env.INKPAIR_DATA_DIR = prevData;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
