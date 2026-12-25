import { describe, expect, it } from "vitest";
import { canRoleMutateElement, type BoardAction, type SceneGraph } from "@coframe/schema";
import { handleMcpRpc, type McpRoomExecutor } from "./handler.js";

function makeFakeExecutor(): McpRoomExecutor & { calls: BoardAction[] } {
  const calls: BoardAction[] = [];
  const scene: SceneGraph = {
    boardId: "r1",
    title: "Test Room",
    nodeCount: 1,
    nodes: [
      {
        id: "human_box",
        type: "rect",
        text: "Human Box",
        layer: "committed",
        author: "human",
        locked: false,
        bbox: [0, 0, 120, 60]
      }
    ],
    edges: [],
    pendingProposals: [],
    capturedAt: 1
  };
  return {
    calls,
    async getScene() {
      return scene;
    },
    async applyAction(_roomId, action, actor) {
      if (action.type === "element.erase") {
        if (!canRoleMutateElement(actor.role, { layer: "committed", author: { kind: "human" } }, "delete")) {
          return { ok: false, error: "Forbidden: cannot delete human element" };
        }
      }
      calls.push(action);
      return { ok: true, elementId: "el_new" };
    }
  };
}

describe("@coframe/mcp-server", () => {
  it("supports MCP 2026-07-28 server/discover, tools/list, and room mutations with RBAC", async () => {
    const exec = makeFakeExecutor();
    const ctx = { roomId: "r1", peerId: "ag_1", actorName: "Claude Code", role: "collaborator" as const };

    const disc = await handleMcpRpc({ jsonrpc: "2.0", id: 1, method: "server/discover" }, exec, ctx);
    expect((disc.result as { protocolVersion: string }).protocolVersion).toBe("2026-07-28");

    const list = await handleMcpRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, exec, ctx);
    expect((list.result as { tools: unknown[] }).tools.length).toBeGreaterThanOrEqual(10);

    const draw = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "node_create", arguments: { text: "Auth Service", anchorId: "human_box", direction: "right" } }
      },
      exec,
      ctx
    );
    expect((draw.result as { isError: boolean }).isError).toBe(false);
    expect(exec.calls.length).toBe(1);

    const blockedErase = await handleMcpRpc(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "element_erase", arguments: { id: "human_box" } }
      },
      exec,
      ctx
    );
    expect((blockedErase.result as { isError: boolean }).isError).toBe(true);
  });
});
