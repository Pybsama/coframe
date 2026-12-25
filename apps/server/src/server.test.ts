import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { handleMcpRpc } from "@coframe/mcp-server";
import { RoomHub } from "./room-hub.js";

describe("@coframe/server RoomHub + MCP deduplication", () => {
  it("broadcasts exact created element IDs on SSE so Hocuspocus clients never duplicate nodes, and enforces RBAC", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coframe-srv-test-"));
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
});
