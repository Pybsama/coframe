import type { BoardAction, SceneGraph } from "@coframe/schema";

export interface CoframeAgentOptions {
  serverUrl: string;
  roomId: string;
  agentName: string;
  token?: string;
}

/**
 * Lightweight TypeScript SDK for custom apps, bots, and multi-agent frameworks
 * joining any Coframe whiteboard room as a live collaborating teammate.
 */
export class CoframeAgentClient {
  private readonly base: string;
  private readonly roomId: string;
  private readonly agentName: string;
  private readonly token?: string;

  constructor(opts: CoframeAgentOptions) {
    this.base = opts.serverUrl.replace(/\/$/, "");
    this.roomId = opts.roomId;
    this.agentName = opts.agentName;
    this.token = opts.token;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Coframe-Room": this.roomId,
      "X-Coframe-Agent-Name": this.agentName
    };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  private async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const res = await fetch(`${this.base}/mcp`, {
      method: "POST",
      headers: { ...this.headers(), "Mcp-Method": "tools/call", "Mcp-Name": name },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
    if (!res.ok) throw new Error(`Coframe SDK error (${res.status}): ${await res.text()}`);
    const data = (await res.json()) as { result?: { content?: Array<{ text: string }>; isError?: boolean } };
    const text = data.result?.content?.[0]?.text ?? "{}";
    if (data.result?.isError) throw new Error(text);
    return JSON.parse(text);
  }

  async getScene(): Promise<SceneGraph> {
    return (await this.callTool("board_get_scene")) as SceneGraph;
  }

  async drawNode(opts: {
    id?: string;
    text: string;
    subtext?: string;
    kind?: "rect" | "ellipse" | "diamond" | "sticky" | "text" | "code_block" | "frame";
    anchorId?: string;
    direction?: "right" | "left" | "above" | "below" | "inside";
    layer?: "committed" | "draft";
    proposalGroupId?: string;
  }): Promise<unknown> {
    return this.callTool("node_create", opts);
  }

  async connectNodes(fromId: string, toId: string, label?: string, strokeDash: "solid" | "dashed" = "solid"): Promise<unknown> {
    return this.callTool("edge_connect", { fromId, toId, label, strokeDash });
  }

  async highlight(targetId: string, label?: string, color = "#00696D"): Promise<unknown> {
    return this.callTool("attention_circle_highlight", { targetId, label, color });
  }

  async annotate(targetId: string, kind: "hint" | "check" | "cross" | "circle", note?: string): Promise<unknown> {
    return this.callTool("annotation_mark", { targetId, kind, note });
  }

  async recordMemory(kind: "decision" | "open_question" | "action_item" | "concept_mastered", text: string): Promise<unknown> {
    return this.callTool("memory_record", { kind, text });
  }

  async applyActions(actions: BoardAction[]): Promise<unknown> {
    const res = await fetch(`${this.base}/api/rooms/${encodeURIComponent(this.roomId)}/actions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ actions, actorName: this.agentName })
    });
    if (!res.ok) throw new Error(`Action dispatch failed (${res.status}): ${await res.text()}`);
    return res.json();
  }
}
