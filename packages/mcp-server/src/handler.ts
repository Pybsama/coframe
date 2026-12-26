import { COFRAME_TOOL_DECLARATIONS, mapToolCallToAction } from "@coframe/ai-core";
import type { BoardAction, RoomRole, SceneGraph } from "@coframe/schema";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
  };
}

const OVERRIDDEN_MCP_NAMES = new Set(["proposal_commit", "proposal_discard", "element_erase"]);

export const COFRAME_MCP_TOOLS: McpToolDefinition[] = [
  ...COFRAME_TOOL_DECLARATIONS.filter((t) => !OVERRIDDEN_MCP_NAMES.has(t.name)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.parameters as unknown as Record<string, unknown>,
    annotations:
      t.name === "board_get_scene"
        ? { readOnlyHint: true, idempotentHint: true }
        : { readOnlyHint: false, destructiveHint: false }
  })),
  {
    name: "proposal_commit",
    description: "Accept and commit a ghost proposal group on the draft layer.",
    inputSchema: {
      type: "object",
      properties: { groupId: { type: "string" } },
      required: ["groupId"]
    },
    annotations: { readOnlyHint: false }
  },
  {
    name: "proposal_discard",
    description: "Dismiss and remove a ghost proposal group on the draft layer.",
    inputSchema: {
      type: "object",
      properties: { groupId: { type: "string" } },
      required: ["groupId"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true }
  },
  {
    name: "element_erase",
    description: "Erase a specific unlocked element (requires collaborator/owner role; cannot delete human elements as collaborator).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, reason: { type: "string" } },
      required: ["id"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true }
  }
];

export interface McpRoomExecutor {
  getScene(roomId: string): Promise<SceneGraph>;
  applyAction(
    roomId: string,
    action: BoardAction,
    actor: { peerId: string; name: string; role: RoomRole }
  ): Promise<{ ok: boolean; error?: string; elementId?: string }>;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * Stateless MCP 2026-07-28 JSON-RPC 2.0 handler shared by Streamable HTTP (/mcp) and stdio CLI.
 */
export async function handleMcpRpc(
  rpc: JsonRpcRequest,
  executor: McpRoomExecutor,
  context: { roomId: string; peerId: string; actorName: string; role: RoomRole }
): Promise<JsonRpcResponse> {
  const id = rpc.id ?? null;
  if (!rpc.method) {
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid JSON-RPC request" } };
  }

  if (rpc.method === "server/discover" || rpc.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2026-07-28",
        serverInfo: { name: "coframe-mcp", version: "0.3.0" },
        capabilities: { tools: {} }
      }
    };
  }

  if (rpc.method === "notifications/initialized" || rpc.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (rpc.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: COFRAME_MCP_TOOLS }
    };
  }

  if (rpc.method === "tools/call") {
    const params = rpc.params ?? {};
    const toolName = String(params.name ?? "");
    const args = (params.arguments as Record<string, unknown>) ?? {};

    if (toolName === "board_get_scene") {
      const scene = await executor.getScene(context.roomId);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(scene, null, 2) }]
        }
      };
    }

    let action: BoardAction | null = null;
    if (toolName === "proposal_commit") {
      action = { type: "proposal.commit", groupId: String(args.groupId ?? "") };
    } else if (toolName === "proposal_discard") {
      action = { type: "proposal.discard", groupId: String(args.groupId ?? "") };
    } else if (toolName === "element_erase") {
      action = {
        type: "element.erase",
        id: String(args.id ?? ""),
        reason: typeof args.reason === "string" ? args.reason : undefined
      };
    } else {
      action = mapToolCallToAction(toolName, args);
    }

    if (!action) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: `Unknown Coframe MCP tool: ${toolName}` }]
        }
      };
    }

    const res = await executor.applyAction(context.roomId, action, {
      peerId: context.peerId,
      name: context.actorName,
      role: context.role
    });
    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: !res.ok,
        content: [{ type: "text", text: JSON.stringify(res) }]
      }
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${rpc.method}` }
  };
}
