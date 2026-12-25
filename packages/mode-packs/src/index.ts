import { z } from "zod";
import { MODE_SYSTEM_PROMPTS } from "@coframe/ai-core";
import type { BoardElement, GridStyle, ModeId, RenderStyle } from "@coframe/schema";
import { elementToRect, routeSmartConnector } from "@coframe/layout-engine";
import { AI_ORIGIN, HUMAN_ORIGIN, type BoardStore, seedSampleRaftBoard } from "@coframe/canvas-engine";

export const ModePackManifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  audience: z.string().min(1),
  description: z.string().min(1),
  defaultStyle: z.enum(["sketchy", "crisp"]).default("sketchy"),
  defaultGrid: z.enum(["dots", "grid", "ruled", "none"]).default("grid"),
  systemPrompt: z.string().min(1),
  starterPrompts: z.array(z.string()).default([]),
  recommendedTemplate: z.enum(["blank", "raft", "system-design", "workshop"]).default("blank")
});
export type ModePackManifest = z.infer<typeof ModePackManifestSchema>;

export const BUILTIN_MODE_PACKS: Record<ModeId, ModePackManifest> = {
  tutor: {
    id: "tutor",
    name: "Tutor",
    audience: "Students & self-learners",
    description: "Progressive reveal, Socratic checkpoints, red-pen hints, and mastery tracking.",
    defaultStyle: "sketchy",
    defaultGrid: "grid",
    recommendedTemplate: "raft",
    systemPrompt: MODE_SYSTEM_PROMPTS.tutor,
    starterPrompts: [
      "Walk me through how Raft leader election recovers from split votes",
      "Quiz me by leaving a missing box for me to draw",
      "Check my sketch and mark misconceptions with red-pen hints"
    ]
  },
  architect: {
    id: "architect",
    name: "Architect",
    audience: "Developers & engineers",
    description: "System design sparring, failure-mode drills, trade-off tables, and Mermaid/ADR export.",
    defaultStyle: "crisp",
    defaultGrid: "dots",
    recommendedTemplate: "system-design",
    systemPrompt: MODE_SYSTEM_PROMPTS.architect,
    starterPrompts: [
      "Find the single point of failure in this architecture",
      "Design a rate limiter for 100k RPS step-by-step",
      "Draft a caching layer on the draft layer and explain trade-offs"
    ]
  },
  facilitator: {
    id: "facilitator",
    name: "Facilitator",
    audience: "Teams & businesses",
    description: "Workshop synthesis, sticky-note clustering, decision capture, and action owners.",
    defaultStyle: "sketchy",
    defaultGrid: "dots",
    recommendedTemplate: "workshop",
    systemPrompt: MODE_SYSTEM_PROMPTS.facilitator,
    starterPrompts: [
      "Cluster these ideas into themes and propose a top-3 roadmap",
      "Summarize our decisions and open questions on the board",
      "Run a quick risk premortem and put blockers in red"
    ]
  },
  "co-thinker": {
    id: "co-thinker",
    name: "Co-Thinker",
    audience: "Everyone",
    description: "Agile visual brainstorming partner for freeform thinking and analogies.",
    defaultStyle: "sketchy",
    defaultGrid: "grid",
    recommendedTemplate: "blank",
    systemPrompt: MODE_SYSTEM_PROMPTS["co-thinker"],
    starterPrompts: [
      "Help me map this messy idea visually",
      "Give me 3 contrasting approaches side by side",
      "Turn my notes into a clear step-by-step flow"
    ]
  }
};

export function parseModePackJson(raw: string): ModePackManifest {
  return ModePackManifestSchema.parse(JSON.parse(raw));
}

export function seedBoardTemplate(
  store: BoardStore,
  template: "blank" | "raft" | "system-design" | "workshop"
): void {
  store.doc.transact(() => {
    const ids: string[] = [];
    store.elementsMap.forEach((_, k) => ids.push(k));
    for (const id of ids) store.elementsMap.delete(id);
    const memIds: string[] = [];
    store.memoryMap.forEach((_, k) => memIds.push(k));
    for (const id of memIds) store.memoryMap.delete(id);
  }, HUMAN_ORIGIN);

  if (template === "blank") {
    store.updateMeta({
      defaultStyle: "sketchy" as RenderStyle,
      gridStyle: "grid" as GridStyle
    });
    return;
  }

  if (template === "raft") {
    seedSampleRaftBoard(store);
    return;
  }

  const now = Date.now();
  const human = { kind: "human" as const, peerId: "local-user", displayName: "You" };
  const ai = { kind: "ai" as const, peerId: "coframe-ai", displayName: "Coframe AI" };

  if (template === "system-design") {
    store.updateMeta({
      title: "Realtime Chat — System Design",
      modeId: "architect",
      defaultStyle: "crisp",
      gridStyle: "dots"
    });
    const mk = (id: string, x: number, y: number, w: number, h: number, text: string, stroke = "#00696D", fill = "#FFFFFF"): BoardElement => ({
      id,
      type: "rect",
      x,
      y,
      w,
      h,
      rotation: 0,
      zIndex: 2,
      layer: "committed",
      style: "crisp",
      seed: 100 + x,
      strokeColor: stroke,
      fillColor: fill,
      strokeWidth: 2,
      strokeDash: "solid",
      opacity: 1,
      locked: false,
      tags: ["arch"],
      author: ai,
      text,
      fontSize: 14,
      textAlign: "left",
      startArrow: "none",
      endArrow: "arrow",
      createdAt: now,
      updatedAt: now
    });
    const client = mk("sd_client", 80, 260, 180, 84, "Web / Desktop\nWebRTC + WS", "#1B1C1A");
    const gw = mk("sd_gw", 340, 260, 200, 84, "Edge Gateway\nTLS · Rate Limit", "#00696D");
    const ws = mk("sd_ws", 620, 170, 210, 84, "Presence / Sync\nHocuspocus Cluster", "#00696D");
    const api = mk("sd_api", 620, 350, 210, 84, "Token & MCP API\nNode 24 + Hono", "#00696D");
    const redis = mk("sd_redis", 920, 170, 190, 84, "Redis Pub/Sub\nRoom Fan-out", "#6E2517", "#FFEDE9");
    const db = mk("sd_db", 920, 350, 190, 84, "Postgres + R2\nDocs & Replays", "#1B1C1A");
    for (const el of [client, gw, ws, api, redis, db]) store.upsertElement(el, AI_ORIGIN, "owner");

    const connect = (id: string, a: BoardElement, b: BoardElement, label: string) => {
      const pts = routeSmartConnector(elementToRect(a), elementToRect(b));
      store.upsertElement(
        {
          id,
          type: "arrow",
          x: Math.min(...pts.map((p) => p.x)),
          y: Math.min(...pts.map((p) => p.y)),
          w: Math.max(8, Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))),
          h: Math.max(8, Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))),
          rotation: 0,
          zIndex: 4,
          layer: "committed",
          style: "crisp",
          seed: 5,
          strokeColor: "#00696D",
          fillColor: "transparent",
          strokeWidth: 1.8,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: [],
          author: ai,
          text: label,
          fontSize: 12,
          textAlign: "center",
          points: pts,
          from: { elementId: a.id, port: "auto" },
          to: { elementId: b.id, port: "auto" },
          startArrow: "none",
          endArrow: "arrow",
          createdAt: now,
          updatedAt: now
        },
        AI_ORIGIN,
        "owner"
      );
    };
    connect("se1", client, gw, "WSS");
    connect("se2", gw, ws, "Yjs CRDT");
    connect("se3", gw, api, "HTTPS /mcp");
    connect("se4", ws, redis, "sync");
    connect("se5", api, db, "persist");

    store.addMemory(
      { id: "sdm1", kind: "decision", text: "Single CRDT model powers both solo offline and cloud rooms.", relatedElementIds: ["sd_ws"], author: ai, createdAt: now },
      AI_ORIGIN
    );
    store.addMemory(
      { id: "sdm2", kind: "open_question", text: "How should we shard high-traffic rooms across regions?", relatedElementIds: ["sd_redis"], author: human, createdAt: now },
      HUMAN_ORIGIN
    );
    return;
  }

  // workshop template
  store.updateMeta({
    title: "Q1 Product Strategy Workshop",
    modeId: "facilitator",
    defaultStyle: "sketchy",
    gridStyle: "dots"
  });
  const cols = [
    { x: 100, title: "IDEAS & OPPORTUNITIES", color: "#00696D", notes: ["Zero-key instant guest boards", "One-click Claude Code MCP setup"] },
    { x: 460, title: "RISKS & QUESTIONS", color: "#BA1A1A", notes: ["Voice latency on cellular networks", "Handling overlapping team crosstalk"] },
    { x: 820, title: "NEXT ACTIONS", color: "#6E2517", notes: ["Ship desktop Tauri auto-updater", "Publish Mode Pack spec v1"] }
  ];
  cols.forEach((col, ci) => {
    store.upsertElement(
      {
        id: `ws_f_${ci}`,
        type: "frame",
        x: col.x,
        y: 140,
        w: 310,
        h: 420,
        rotation: 0,
        zIndex: 0,
        layer: "committed",
        style: "crisp",
        seed: 10 + ci,
        strokeColor: col.color,
        fillColor: "rgba(239, 238, 234, 0.4)",
        strokeWidth: 1.5,
        strokeDash: "dashed",
        opacity: 1,
        locked: false,
        tags: ["workshop"],
        author: ai,
        text: col.title,
        fontSize: 12,
        textAlign: "left",
        startArrow: "none",
        endArrow: "arrow",
        createdAt: now,
        updatedAt: now
      },
      AI_ORIGIN,
      "owner"
    );
    col.notes.forEach((text, ni) => {
      store.upsertElement(
        {
          id: `ws_n_${ci}_${ni}`,
          type: "sticky",
          x: col.x + 30,
          y: 196 + ni * 155,
          w: 250,
          h: 125,
          rotation: 0,
          zIndex: 2,
          layer: "committed",
          style: "sketchy",
          seed: 50 + ci * 10 + ni,
          strokeColor: "#D9B96B",
          fillColor: "#FFF5DB",
          strokeWidth: 1.5,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: ["workshop"],
          author: human,
          text,
          fontSize: 14,
          textAlign: "left",
          startArrow: "none",
          endArrow: "arrow",
          createdAt: now,
          updatedAt: now
        },
        HUMAN_ORIGIN,
        "owner"
      );
    });
  });
  store.addMemory(
    { id: "wsm1", kind: "decision", text: "Keep web app zero-install as the flagship entry point.", relatedElementIds: ["ws_n_0_0"], author: ai, createdAt: now },
    AI_ORIGIN
  );
  store.addMemory(
    { id: "wsm2", kind: "action_item", text: "Test team wake-word etiquette with 4 speakers.", relatedElementIds: ["ws_n_1_1"], author: human, createdAt: now },
    HUMAN_ORIGIN
  );
}
