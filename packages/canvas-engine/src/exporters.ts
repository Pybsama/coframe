import {
  BoardElementSchema,
  BoardMetaSchema,
  MemoryEntrySchema,
  type BoardAction,
  type BoardElement,
  type BoardMeta,
  type MemoryEntry
} from "@inkpair/schema";
import { exportElementsAsSvg } from "./snapshot.js";
import { drawBackgroundGrid, drawElement } from "./renderer.js";
import { BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

export interface PortableSourceItem {
  id: string;
  kind: "file" | "link" | "image" | "note";
  name: string;
  url?: string;
  mimeType: string;
  sizeBytes: number;
  charCount: number;
  excerpt: string;
  text: string;
  dataUrl?: string;
  addedAt: number;
}

export interface InkpairBundleV1 {
  format: "inkpair-bundle";
  version: 1;
  exportedAt: number;
  meta: BoardMeta;
  elements: BoardElement[];
  memory: MemoryEntry[];
  sources?: PortableSourceItem[];
}

export function exportPortableBundle(store: BoardStore, sources?: PortableSourceItem[]): InkpairBundleV1 {
  return {
    format: "inkpair-bundle",
    version: 1,
    exportedAt: Date.now(),
    meta: store.getMeta(),
    elements: store.getElements(),
    memory: store.getMemory(),
    ...(sources && sources.length > 0 ? { sources } : {})
  };
}

export function importPortableBundle(
  store: BoardStore,
  raw: string | InkpairBundleV1
): { importedElements: number; sources?: PortableSourceItem[] } {
  const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { format?: unknown }).format !== "inkpair-bundle" ||
    !Array.isArray((parsed as { elements?: unknown }).elements)
  ) {
    throw new Error("Invalid .wb bundle format.");
  }
  const bundleObj = parsed as Record<string, unknown>;
  const validElements: BoardElement[] = [];
  for (const rawEl of bundleObj.elements as unknown[]) {
    const res = BoardElementSchema.safeParse(rawEl);
    if (!res.success) {
      throw new Error(`Invalid board element in .wb bundle: ${res.error.issues[0]?.message ?? "schema mismatch"}`);
    }
    validElements.push(res.data);
  }
  const validMemory: MemoryEntry[] = [];
  if (Array.isArray(bundleObj.memory)) {
    for (const rawMem of bundleObj.memory) {
      const res = MemoryEntrySchema.safeParse(rawMem);
      if (res.success) validMemory.push(res.data);
    }
  }
  const metaResult = bundleObj.meta ? BoardMetaSchema.partial().safeParse(bundleObj.meta) : null;
  if (metaResult && !metaResult.success) {
    throw new Error("Invalid board metadata in .wb bundle.");
  }
  const validMeta = metaResult?.success ? metaResult.data : undefined;

  store.doc.transact(() => {
    const keys: string[] = [];
    store.elementsMap.forEach((_, k) => keys.push(k));
    for (const k of keys) store.elementsMap.delete(k);

    const memKeys: string[] = [];
    store.memoryMap.forEach((_, k) => memKeys.push(k));
    for (const k of memKeys) store.memoryMap.delete(k);

    for (const el of validElements) {
      store.elementsMap.set(el.id, el);
    }
    for (const m of validMemory) {
      store.memoryMap.set(m.id, m);
    }
    if (validMeta) {
      if (validMeta.title !== undefined) store.metaMap.set("title", validMeta.title);
      if (validMeta.theme !== undefined) store.metaMap.set("theme", validMeta.theme);
      if (validMeta.gridStyle !== undefined) store.metaMap.set("gridStyle", validMeta.gridStyle);
      if (validMeta.defaultStyle !== undefined) store.metaMap.set("defaultStyle", validMeta.defaultStyle);
      if (validMeta.modeId !== undefined) store.metaMap.set("modeId", validMeta.modeId);
      store.metaMap.set("updatedAt", Date.now());
    }
  }, HUMAN_ORIGIN);

  return {
    importedElements: validElements.length,
    ...(Array.isArray(bundleObj.sources) ? { sources: bundleObj.sources as PortableSourceItem[] } : {})
  };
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
 * Parses Mermaid flowchart syntax into Inkpair BoardAction items placed on the Draft Layer.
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
 * Exports a structured Architectural Decision Record (ADR) Markdown document for engineering teams,
 * combining board architecture (Mermaid), key components, recorded decisions, trade-offs, and action items.
 */
export function exportBoardAsAdr(store: BoardStore): string {
  const meta = store.getMeta();
  const elements = store.getElements();
  const memory = store.getMemory();
  const decisions = memory.filter((m) => m.kind === "decision");
  const questions = memory.filter((m) => m.kind === "open_question");
  const actions = memory.filter((m) => m.kind === "action_item");
  const components = elements.filter(
    (e) =>
      e.type !== "arrow" &&
      e.type !== "line" &&
      e.type !== "freehand" &&
      e.type !== "frame" &&
      e.layer !== "annotation" &&
      Boolean(e.text?.trim())
  );
  const annotations = elements.filter((e) => e.layer === "annotation" && Boolean(e.text?.trim()));
  const mermaid = exportToMermaid(elements);
  const dateStr = new Date(meta.updatedAt).toISOString().slice(0, 10);

  const lines: string[] = [
    `# ADR: ${meta.title}`,
    "",
    `- **Status:** Proposed`,
    `- **Date:** ${dateStr}`,
    `- **Source:** Inkpair Live Whiteboard`,
    "",
    "## Context & Architecture",
    "",
    "```mermaid",
    mermaid,
    "```",
    ""
  ];

  if (components.length > 0) {
    lines.push("## Components & Responsibilities", "");
    for (const c of components.slice(0, 30)) {
      const firstLine = (c.text ?? "").split("\n")[0]!.trim();
      const rest = (c.text ?? "").split("\n").slice(1).join(" · ").trim();
      lines.push(`- **${firstLine}**${rest ? `: ${rest}` : ""}${c.layer === "draft" ? " *(Draft proposal)*" : ""}`);
    }
    lines.push("");
  }

  lines.push("## Decisions", "");
  if (decisions.length > 0) {
    for (const d of decisions) lines.push(`- [x] ${d.text}`);
  } else {
    lines.push("- *(No explicit decisions recorded yet — capture them with AI memory or team notes.)*");
  }
  lines.push("");

  if (annotations.length > 0) {
    lines.push("## Review Notes & Flagged Risks", "");
    for (const a of annotations) {
      lines.push(`- **${(a.annotationKind ?? "note").toUpperCase()}:** ${a.text}`);
    }
    lines.push("");
  }

  if (questions.length > 0) {
    lines.push("## Open Questions & Trade-offs", "");
    for (const q of questions) lines.push(`- [ ] ${q.text}`);
    lines.push("");
  }

  if (actions.length > 0) {
    lines.push("## Next Steps / Action Items", "");
    for (const a of actions) lines.push(`- [ ] ${a.text}${a.owner ? ` (@${a.owner})` : ""}`);
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Exports a Student Chapter Mastery Study Sheet in clean Markdown with visual map,
 * formulas, key takeaways, recall checkpoints, and open doubts.
 */
export function exportBoardAsStudySheet(store: BoardStore): string {
  const meta = store.getMeta();
  const elements = store.getElements();
  const memory = store.getMemory();
  const mastered = memory.filter((m) => m.kind === "concept_mastered");
  const questions = memory.filter((m) => m.kind === "open_question");
  const formulas = elements.filter((e) => e.type === "math" && Boolean(e.text?.trim()));
  const codeSnippets = elements.filter((e) => e.type === "code_block" && Boolean(e.text?.trim()));
  const keyCards = elements.filter(
    (e) =>
      (e.type === "rect" || e.type === "sticky" || e.type === "ellipse" || e.type === "diamond") &&
      e.semanticRole !== "quiz_blank" &&
      Boolean(e.text?.trim())
  );
  const quizzes = elements.filter((e) => e.semanticRole === "quiz_blank");
  const mermaid = exportToMermaid(elements);

  const lines: string[] = [
    `# Study Sheet: ${meta.title}`,
    "",
    `- **Generated:** ${new Date(meta.updatedAt).toISOString().slice(0, 10)}`,
    `- **Concepts Mapped:** ${keyCards.length}`,
    "",
    "## Visual Concept Map",
    "",
    "```mermaid",
    mermaid,
    "```",
    ""
  ];

  if (keyCards.length > 0) {
    lines.push("## Core Ideas", "");
    for (const c of keyCards.slice(0, 30)) {
      const parts = (c.text ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
      lines.push(`- **${parts[0]}**${parts.length > 1 ? ` — ${parts.slice(1).join(" · ")}` : ""}`);
    }
    lines.push("");
  }

  if (formulas.length > 0) {
    lines.push("## Key Formulas", "");
    for (const f of formulas) lines.push(`- \`${f.text}\``);
    lines.push("");
  }

  if (codeSnippets.length > 0) {
    lines.push("## Code Examples", "");
    for (const c of codeSnippets) {
      lines.push("```" + (c.language ?? ""), c.text ?? "", "```", "");
    }
  }

  if (mastered.length > 0) {
    lines.push("## Checkpoints Mastered", "");
    for (const m of mastered) lines.push(`- [x] ${m.text}`);
    lines.push("");
  }

  if (quizzes.length > 0) {
    lines.push("## Active Recall Prompts", "");
    for (const q of quizzes) lines.push(`- [ ] ${q.text || "Fill in the blank"}`);
    lines.push("");
  }

  if (questions.length > 0) {
    lines.push("## Doubts to Revisit", "");
    for (const q of questions) lines.push(`- [ ] ${q.text}`);
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Generates a print-ready HTML study & planning sheet (save as PDF via browser Print).
 */
export function exportBoardPrintHtml(store: BoardStore): string {
  const meta = store.getMeta();
  const elements = store.getElements();
  const memory = store.getMemory();
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const svg = exportElementsAsSvg(elements, "paper");
  const listSection = (heading: string, items: MemoryEntry[]) =>
    items.length === 0
      ? ""
      : `<section><h2>${esc(heading)}</h2><ul>${items
          .map((m) => `<li>${esc(m.text)}${m.owner ? ` <em>(@${esc(m.owner)})</em>` : ""}</li>`)
          .join("")}</ul></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(meta.title)} — Inkpair</title>
<style>
  body { font-family: "DM Sans", system-ui, sans-serif; color: #1b1c1a; max-width: 980px; margin: 28px auto; padding: 0 20px; }
  header { border-bottom: 1px solid #dcd8d2; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: baseline; }
  h1 { margin: 0; font-size: 24px; }
  .meta { color: #55423f; font-size: 13px; }
  .diagram { border: 1px solid #dcd8d2; border-radius: 10px; padding: 12px; background: #fff; margin-bottom: 22px; overflow: hidden; }
  .diagram svg { width: 100%; height: auto; max-height: 620px; }
  h2 { font-size: 16px; color: #6e2517; margin: 16px 0 8px; }
  ul { margin: 0; padding-left: 20px; line-height: 1.55; }
  @media print { body { margin: 0; } .no-print { display: none; } }
</style></head><body>
<header><div><h1>${esc(meta.title)}</h1><div class="meta">Mode: ${esc(meta.modeId)} · ${elements.length} element(s) · Exported ${new Date().toLocaleString()}</div></div>
<button class="no-print" onclick="window.print()">Print / Save PDF</button></header>
<div class="diagram">${svg}</div>
${listSection("Decisions", memory.filter((m) => m.kind === "decision"))}
${listSection("Concepts Mastered", memory.filter((m) => m.kind === "concept_mastered"))}
${listSection("Action Items", memory.filter((m) => m.kind === "action_item"))}
${listSection("Open Questions", memory.filter((m) => m.kind === "open_question"))}
</body></html>`;
}

/**
 * Renders a subset (or full board) to a crisp high-DPI PNG byte array.
 */
export async function exportBoardPngBytes(
  store: BoardStore,
  scale = 2,
  onlyIds?: string[]
): Promise<Uint8Array> {
  if (typeof document === "undefined") {
    throw new Error("PNG export requires a browser canvas.");
  }
  const all = store.getElements();
  const elements = onlyIds && onlyIds.length > 0 ? all.filter((e) => onlyIds.includes(e.id)) : all;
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
