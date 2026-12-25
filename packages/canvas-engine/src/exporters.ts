import type { BoardAction, BoardElement, BoardMeta, MemoryEntry } from "@coframe/schema";
import { exportElementsAsSvg } from "./snapshot.js";
import { drawBackgroundGrid, drawElement } from "./renderer.js";
import type { ReplayTimeline } from "./replay.js";
import { BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

export interface CoframeBundleV1 {
  format: "coframe-bundle";
  version: 1;
  exportedAt: number;
  meta: BoardMeta;
  elements: BoardElement[];
  memory: MemoryEntry[];
  replay?: ReplayTimeline;
}

export function exportPortableBundle(store: BoardStore, replay?: ReplayTimeline): CoframeBundleV1 {
  return {
    format: "coframe-bundle",
    version: 1,
    exportedAt: Date.now(),
    meta: store.getMeta(),
    elements: store.getElements(),
    memory: store.getMemory(),
    replay
  };
}

export function importPortableBundle(store: BoardStore, raw: string | CoframeBundleV1): { importedElements: number; replay?: ReplayTimeline } {
  const bundle = typeof raw === "string" ? (JSON.parse(raw) as CoframeBundleV1) : raw;
  if (bundle.format !== "coframe-bundle" || !Array.isArray(bundle.elements)) {
    throw new Error("Invalid .wb bundle format.");
  }
  store.doc.transact(() => {
    const keys: string[] = [];
    store.elementsMap.forEach((_, k) => keys.push(k));
    for (const k of keys) store.elementsMap.delete(k);

    const memKeys: string[] = [];
    store.memoryMap.forEach((_, k) => memKeys.push(k));
    for (const k of memKeys) store.memoryMap.delete(k);

    for (const el of bundle.elements) {
      store.elementsMap.set(el.id, el);
    }
    for (const m of bundle.memory ?? []) {
      store.memoryMap.set(m.id, m);
    }
    if (bundle.meta) {
      store.metaMap.set("title", bundle.meta.title);
      store.metaMap.set("theme", bundle.meta.theme);
      store.metaMap.set("gridStyle", bundle.meta.gridStyle);
      store.metaMap.set("defaultStyle", bundle.meta.defaultStyle);
      store.metaMap.set("modeId", bundle.meta.modeId);
      store.metaMap.set("updatedAt", Date.now());
    }
  }, HUMAN_ORIGIN);

  return { importedElements: bundle.elements.length, replay: bundle.replay };
}

/**
 * Exports the board's structured nodes and arrows into valid Mermaid flowchart syntax.
 */
export function exportToMermaid(elements: BoardElement[]): string {
  const nodes = elements.filter(
    (e) => e.type !== "arrow" && e.type !== "line" && e.type !== "frame" && e.type !== "freehand" && e.type !== "text"
  );
  const edges = elements.filter((e) => (e.type === "arrow" || e.type === "line") && e.from && e.to);
  const idMap = new Map<string, string>();
  nodes.forEach((n, i) => idMap.set(n.id, `N${i + 1}`));

  const lines: string[] = ["flowchart LR"];
  for (const n of nodes) {
    const mid = idMap.get(n.id)!;
    const label = (n.text ?? n.type).replace(/\n/g, " · ").replace(/"/g, "'");
    if (n.type === "diamond") lines.push(`  ${mid}{"${label}"}`);
    else if (n.type === "ellipse") lines.push(`  ${mid}(["${label}"])`);
    else lines.push(`  ${mid}["${label}"]`);
  }
  for (const e of edges) {
    const a = idMap.get(e.from!.elementId);
    const b = idMap.get(e.to!.elementId);
    if (!a || !b) continue;
    const lbl = e.text ? `|"${e.text.replace(/"/g, "'")}"|` : "";
    const arrow = e.strokeDash === "dashed" ? "-.->" : "-->";
    lines.push(`  ${a} ${arrow}${lbl} ${b}`);
  }
  return lines.join("\n");
}

/**
 * Parses Mermaid flowchart syntax into Coframe BoardAction items placed on the Draft Layer.
 * Supports `A[Label] --> B[Label]`, `A -- text --> B`, `A -->|text| B`, and standalone node declarations.
 */
export function parseMermaidToActions(source: string, proposalGroupId = `mermaid_${Date.now()}`): BoardAction[] {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%") && !/^flowchart\b|^graph\b/i.test(l));

  const declared = new Map<string, { id: string; text: string; kind: "rect" | "diamond" | "ellipse" }>();
  const actions: BoardAction[] = [
    { type: "proposal.begin", groupId: proposalGroupId, summary: "Imported Mermaid diagram" }
  ];

  const registerNode = (token: string): string => {
    const clean = token.trim();
    const mRect = clean.match(/^([A-Za-z0-9_]+)\s*\["?([^\]"]+)"?\]$/);
    const mRound = clean.match(/^([A-Za-z0-9_]+)\s*\(\["?([^\]"]+)"?\]\)$/);
    const mParen = clean.match(/^([A-Za-z0-9_]+)\s*\("?([^)"]+)"?\)$/);
    const mDiam = clean.match(/^([A-Za-z0-9_]+)\s*\{"?([^}"]+)"?\}$/);

    let rawId = clean;
    let text = clean;
    let kind: "rect" | "diamond" | "ellipse" = "rect";
    if (mRound) {
      rawId = mRound[1]!;
      text = mRound[2]!;
      kind = "ellipse";
    } else if (mDiam) {
      rawId = mDiam[1]!;
      text = mDiam[2]!;
      kind = "diamond";
    } else if (mRect) {
      rawId = mRect[1]!;
      text = mRect[2]!;
    } else if (mParen) {
      rawId = mParen[1]!;
      text = mParen[2]!;
      kind = "ellipse";
    } else {
      rawId = clean.replace(/[^A-Za-z0-9_]/g, "");
      if (!rawId) return "";
    }

    if (!declared.has(rawId)) {
      const nodeId = `mm_${proposalGroupId.slice(-5)}_${rawId}`;
      const existingIds = Array.from(declared.values()).map((d) => d.id);
      const prevId = existingIds[existingIds.length - 1];
      declared.set(rawId, { id: nodeId, text, kind });
      actions.push({
        type: "node.create",
        id: nodeId,
        kind,
        text,
        placement: prevId
          ? { strategy: "relative", anchorId: prevId, direction: "right", gap: 60 }
          : { strategy: "open_viewport", gap: 56 },
        layer: "draft",
        proposalGroupId,
        durationMs: 360
      });
    }
    return declared.get(rawId)!.id;
  };

  for (const line of lines) {
    const edgeMatch = line.match(/^(.+?)\s*(-->|-.->|==>)\s*(?:\|([^|]+)\|)?\s*(.+)$/);
    if (edgeMatch) {
      const fromId = registerNode(edgeMatch[1]!);
      const toId = registerNode(edgeMatch[4]!);
      if (fromId && toId) {
        actions.push({
          type: "edge.connect",
          fromId,
          toId,
          label: edgeMatch[3]?.trim(),
          strokeDash: edgeMatch[2] === "-.->" ? "dashed" : "solid",
          startArrow: "none",
          endArrow: "arrow",
          layer: "draft",
          proposalGroupId,
          durationMs: 260
        });
      }
      continue;
    }
    registerNode(line);
  }

  return actions.length > 1 ? actions : [];
}

/**
 * Exports a clean Architecture Decision / Study Summary Markdown document with embedded Mermaid.
 */
export function exportToMarkdown(store: BoardStore): string {
  const meta = store.getMeta();
  const elements = store.getElements();
  const memory = store.getMemory();
  const decisions = memory.filter((m) => m.kind === "decision");
  const questions = memory.filter((m) => m.kind === "open_question");
  const actions = memory.filter((m) => m.kind === "action_item");
  const mastered = memory.filter((m) => m.kind === "concept_mastered");
  const mermaid = exportToMermaid(elements);

  const lines: string[] = [
    `# ${meta.title}`,
    "",
    `- **Mode:** ${meta.modeId}`,
    `- **Updated:** ${new Date(meta.updatedAt).toISOString()}`,
    `- **Elements:** ${elements.length}`,
    "",
    "## Diagram",
    "",
    "```mermaid",
    mermaid,
    "```",
    ""
  ];

  if (decisions.length > 0) {
    lines.push("## Decisions", "");
    for (const d of decisions) lines.push(`- [x] ${d.text}`);
    lines.push("");
  }
  if (questions.length > 0) {
    lines.push("## Open Questions", "");
    for (const q of questions) lines.push(`- [ ] ${q.text}`);
    lines.push("");
  }
  if (actions.length > 0) {
    lines.push("## Action Items", "");
    for (const a of actions) lines.push(`- [ ] ${a.text}${a.owner ? ` (@${a.owner})` : ""}`);
    lines.push("");
  }
  if (mastered.length > 0) {
    lines.push("## Concepts Mastered", "");
    for (const c of mastered) lines.push(`- ${c.text}`);
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Renders the full board to a crisp high-DPI PNG Blob for direct download/sharing.
 */
export async function exportBoardPngBytes(store: BoardStore, scale = 2): Promise<Uint8Array> {
  if (typeof document === "undefined") {
    throw new Error("PNG export requires a browser canvas.");
  }
  const elements = store.getElements();
  const meta = store.getMeta();
  let minX = 0;
  let minY = 0;
  let maxX = 1280;
  let maxY = 720;
  if (elements.length > 0) {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    for (const el of elements) {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + Math.max(16, el.w));
      maxY = Math.max(maxY, el.y + Math.max(16, el.h));
    }
  }
  const pad = 64;
  const cssW = Math.min(4096, Math.max(400, maxX - minX + pad * 2));
  const cssH = Math.min(4096, Math.max(300, maxY - minY + pad * 2));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(cssW * scale);
  canvas.height = Math.round(cssH * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable.");

  ctx.scale(scale, scale);
  drawBackgroundGrid(ctx, cssW, cssH, { x: minX - pad, y: minY - pad, zoom: 1 }, meta.theme, meta.gridStyle);
  ctx.save();
  ctx.translate(-(minX - pad), -(minY - pad));
  for (const el of elements) {
    drawElement(ctx, el, meta.theme, 1, 1);
  }
  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export { exportElementsAsSvg };
