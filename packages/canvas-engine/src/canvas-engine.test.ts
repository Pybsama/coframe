import { describe, expect, it } from "vitest";
import {
  AnimationController,
  computeMultiPathTip,
  computePerimeterPolyline,
  computePolylineTip,
  computeWritingTip,
  estimateNaturalDrawDuration
} from "./animator.js";
import { exportBoardAsAdr, exportBoardAsStudySheet, exportPortableBundle, exportToMarkdown, exportToMermaid, importPortableBundle, parseMermaidToActions } from "./exporters.js";
import { resolveAccentColor, resolveElementColors } from "./renderer.js";
import { exportElementsAsSvg } from "./snapshot.js";
import { seedSampleRaftBoard } from "./seed-raft.js";
import { BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

describe("@inkpair/canvas-engine", () => {
  it("seeds sample Raft board, supports proposal commit/discard, and undo/redo", () => {
    const store = new BoardStore("test-raft", false);
    seedSampleRaftBoard(store);

    const groups = store.getProposalGroups();
    expect(groups.length).toBe(1);
    expect(groups[0]!.groupId).toBe("prop_heartbeat");

    const committed = store.commitProposalGroup("prop_heartbeat");
    expect(committed).toBeGreaterThan(0);
    expect(store.getProposalGroups().length).toBe(0);

    const svg = exportElementsAsSvg(store.getElements());
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Node A");

    const mermaid = exportToMermaid(store.getElements());
    expect(mermaid).toContain("flowchart LR");
    const parsed = parseMermaidToActions(mermaid);
    expect(parsed.length).toBeGreaterThan(2);

    const md = exportToMarkdown(store);
    expect(md).toContain("## Decisions");

    // Portable .wb bundle roundtrip
    const bundle = exportPortableBundle(store);
    const store2 = new BoardStore("test-raft-import", false);
    const imported = importPortableBundle(store2, JSON.stringify(bundle));
    expect(imported.importedElements).toBe(store.getElements().length);

    store.destroy();
    store2.destroy();
  });

  it("adapts element and cursor colors bidirectionally between Dark, Blueprint, Paper, and Vellum", () => {
    const darkCreatedCard = {
      type: "rect" as const,
      strokeColor: "#6AD5DA",
      fillColor: "#20221F",
      author: { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" }
    };
    const onVellum = resolveElementColors(darkCreatedCard, "vellum");
    expect(onVellum.fillColor).toBe("#FFFFFF");
    expect(onVellum.strokeColor).toBe("#00696D");
    expect(onVellum.textColor).toBe("#1B1C1A");

    const lightCreatedCard = {
      type: "rect" as const,
      strokeColor: "#00696D",
      fillColor: "#FFFFFF",
      author: { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" }
    };
    const onDark = resolveElementColors(lightCreatedCard, "dark");
    expect(onDark.fillColor).toBe("#20221F");
    expect(onDark.strokeColor).toBe("#6AD5DA");
    expect(onDark.textColor).toBe("#F2F0ED");

    const customDarkFill = {
      type: "rect" as const,
      strokeColor: "#1B1C1A",
      fillColor: "#181818",
      author: { kind: "human" as const, peerId: "u", displayName: "You" }
    };
    expect(resolveElementColors(customDarkFill, "vellum").textColor).toBe("#F2F0ED");

    expect(resolveAccentColor("#6AD5DA", "ai", "vellum")).toBe("#00696D");
    expect(resolveAccentColor("#00696D", "ai", "dark")).toBe("#6AD5DA");
  });

  it("handles epoch barge-in: snap-commits strokes >=70% and fades <70%", () => {
    const anim = new AnimationController();
    const committed: string[] = [];
    const baseEl = {
      id: "s_a",
      type: "rect" as const,
      x: 0,
      y: 0,
      w: 100,
      h: 60,
      rotation: 0,
      zIndex: 1,
      layer: "committed" as const,
      style: "sketchy" as const,
      seed: 1,
      strokeColor: "#00696D",
      fillColor: "#FFFFFF",
      strokeWidth: 2,
      strokeDash: "solid" as const,
      opacity: 1,
      locked: false,
      tags: [],
      author: { kind: "ai" as const, peerId: "ai", displayName: "AI" },
      fontSize: 15,
      textAlign: "left" as const,
      startArrow: "none" as const,
      endArrow: "arrow" as const,
      createdAt: 0,
      updatedAt: 0
    };

    let s1Done = 0;
    let s2Done = 0;
    const s1 = anim.addStroke(baseEl, 1, 500, () => { s1Done++; }, "inkpair-ai", 0);
    const s2 = anim.addStroke({ ...baseEl, id: "s_b" }, 1, 500, () => { s2Done++; }, "inkpair-ai", 0);
    s1.progress = 0.82;
    s2.progress = 0.25;

    anim.cancelEpoch(1, (el) => committed.push(el.id));
    expect(committed).toEqual(["s_a"]);
    expect(s1Done).toBe(1);
    expect(s2.cancelling).toBe(true);
    // Regression: once a cancelled <40% stroke finishes fading out, onComplete MUST still fire
    // so ActionQueue.drawChain never permanently deadlocks on barge-in!
    anim.tick(200, 150);
    expect(s2Done).toBe(1);
    expect(s1Done).toBe(1);
    expect(anim.strokes.length).toBe(0);
  });

  it("traces shape perimeter accurately and moves the AI pen cursor along the active stroke tip", () => {
    const anim = new AnimationController();
    const el = {
      id: "draw_1",
      type: "rect" as const,
      x: 100,
      y: 200,
      w: 200,
      h: 100,
      rotation: 0,
      zIndex: 1,
      layer: "committed" as const,
      style: "crisp" as const,
      seed: 42,
      strokeColor: "#00696D",
      fillColor: "#FFFFFF",
      strokeWidth: 2,
      strokeDash: "solid" as const,
      opacity: 1,
      locked: false,
      tags: [],
      author: { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" },
      text: "API Gateway",
      fontSize: 15,
      textAlign: "left" as const,
      startArrow: "none" as const,
      endArrow: "arrow" as const,
      createdAt: 0,
      updatedAt: 0
    };

    const perim = computePerimeterPolyline(el);
    expect(perim.length).toBeGreaterThanOrEqual(8);
    const startTip = computePolylineTip(perim, 0);
    const midTip = computePolylineTip(perim, 0.5);
    expect(midTip.tip.x).toBeGreaterThan(startTip.tip.x);
    expect(midTip.tip.y).toBeGreaterThan(startTip.tip.y);

    anim.moveCursor("inkpair-ai", "Inkpair AI", "ai", "#00696D", 100, 200, "Drawing", 0);
    anim.addStroke(el, 1, 500, () => undefined, "inkpair-ai", 0);
    anim.tick(170, 16); // ~34% progress -> mid outline phase, penDown === true!
    const cur = anim.cursors.get("inkpair-ai")!;
    expect(cur.penDown).toBe(true);
    expect(cur.statusLabel).toBe("Drawing");
    expect(cur.targetX).toBeGreaterThan(150);
  });

  it("undoes only the last AI turnEpoch without deleting human elements or earlier AI turns", () => {
    const store = new BoardStore("test-undo-ai", false);
    const base = {
      x: 0,
      y: 0,
      w: 120,
      h: 60,
      rotation: 0,
      zIndex: 1,
      layer: "committed" as const,
      style: "crisp" as const,
      seed: 1,
      strokeColor: "#00696D",
      fillColor: "#FFFFFF",
      strokeWidth: 2,
      strokeDash: "solid" as const,
      opacity: 1,
      locked: false,
      tags: [],
      fontSize: 14,
      textAlign: "left" as const,
      startArrow: "none" as const,
      endArrow: "arrow" as const,
      createdAt: 0,
      updatedAt: 0
    };
    store.upsertElement({ ...base, id: "h1", type: "rect", author: { kind: "human", peerId: "u", displayName: "You" }, text: "Human" }, HUMAN_ORIGIN);
    store.upsertElement({ ...base, id: "a1", type: "rect", turnEpoch: 1, author: { kind: "ai", peerId: "ai", displayName: "AI" }, text: "Turn 1" }, "inkpair:ai", "owner");
    store.upsertElement({ ...base, id: "a2", type: "rect", turnEpoch: 2, author: { kind: "ai", peerId: "ai", displayName: "AI" }, text: "Turn 2" }, "inkpair:ai", "owner");

    const removed = store.undoAiTurn();
    expect(removed).toBe(1);
    expect(store.getElement("h1")).toBeDefined();
    expect(store.getElement("a1")).toBeDefined();
    expect(store.getElement("a2")).toBeUndefined();
    store.destroy();
  });

  it("scales draw duration naturally by perimeter and expires emphasis, edge walks, and spotlight", () => {
    const small = estimateNaturalDrawDuration({ type: "text", w: 80, h: 28 });
    const card = estimateNaturalDrawDuration({ type: "rect", w: 220, h: 90 });
    const frame = estimateNaturalDrawDuration({ type: "frame", w: 680, h: 420 });
    expect(small).toBeLessThan(card);
    expect(card).toBeLessThan(frame);

    const anim = new AnimationController();
    anim.moveCursor("inkpair-ai", "Inkpair AI", "ai", "#00696D", 50, 50, "Listening", 0);
    anim.setCursorActivity("inkpair-ai", "speaking", "Speaking", 0.6);
    expect(anim.hasActiveAnimations()).toBe(true);

    anim.addEmphasis("check", { x: 10, y: 10, w: 100, h: 60 }, "#1F6E43", 500, "Nice", 0);
    anim.addEdgeWalk([{ x: 0, y: 0 }, { x: 100, y: 0 }], "#00696D", 600, "req", 0);
    anim.setSpotlight(["n1"], "#00696D", 700, "Focus", 0);
    expect(anim.emphasisMarks.length).toBe(1);
    expect(anim.edgeWalks.length).toBe(1);
    expect(anim.spotlight).not.toBeNull();

    anim.tick(800, 16);
    expect(anim.emphasisMarks.length).toBe(0);
    expect(anim.edgeWalks.length).toBe(0);
    expect(anim.spotlight).toBeNull();
  });

  it("renders table/math/code helpers, theme-aware SVG export, Excalidraw import, print HTML, and .wb sources", async () => {
    const { formatMathText, parseMarkdownTable, tokenizeCodeLine } = await import("./rich-render.js");
    const { parseExcalidrawToElements } = await import("./excalidraw-import.js");
    const { exportBoardPrintHtml } = await import("./exporters.js");

    const tbl = parseMarkdownTable("| A | B |\n| --- | --- |\n| 1 | 2 |");
    expect(tbl.headers).toEqual(["A", "B"]);
    expect(tbl.rows).toEqual([["1", "2"]]);

    const math = formatMathText("\\frac{1}{2} + \\sqrt{x^2} \\rightarrow \\pi");
    expect(math).toContain("1/2");
    expect(math).toContain("√(x²)");
    expect(math).toContain("→ π");

    const toks = tokenizeCodeLine("const count = 42; // total");
    expect(toks.some((t) => t.kind === "keyword" && t.text === "const")).toBe(true);
    expect(toks.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    expect(toks.some((t) => t.kind === "comment")).toBe(true);

    // Rich dark-mode SVG export with all shapes + arrowheads + escaping
    const store = new BoardStore("test-svg", false);
    store.updateMeta({ title: "Rich Board", theme: "dark" });
    const now = Date.now();
    const base = {
      rotation: 0, zIndex: 1, layer: "committed" as const, style: "crisp" as const, seed: 1,
      strokeColor: "#6AD5DA", fillColor: "#20221F", strokeWidth: 2, strokeDash: "solid" as const,
      opacity: 1, locked: false, tags: [], author: { kind: "ai" as const, peerId: "ai", displayName: "AI" },
      fontSize: 14, textAlign: "left" as const, startArrow: "none" as const, endArrow: "arrow" as const,
      createdAt: now, updatedAt: now
    };
    store.upsertElement({ ...base, id: "d1", type: "diamond", x: 10, y: 10, w: 120, h: 80, text: "Check?\nLine 2" }, "inkpair:ai", "owner");
    store.upsertElement({ ...base, id: "t1", type: "table", x: 200, y: 10, w: 300, h: 120, text: "| Col1 | Col2 |\n| --- | --- |\n| Val1 | Val2 |" }, "inkpair:ai", "owner");
    store.upsertElement({ ...base, id: "e1", type: "arrow", x: 130, y: 50, w: 70, h: 4, text: "ok", points: [{ x: 130, y: 50 }, { x: 200, y: 50 }] }, "inkpair:ai", "owner");
    const svg = exportElementsAsSvg(store.getElements(), "dark");
    expect(svg).toContain("<polygon");
    expect(svg).toContain("Line 2");
    expect(svg).toContain("marker-end=");
    expect(svg).toContain("Val1");
    expect(svg).toContain("#161715");

    const html = exportBoardPrintHtml(store);
    expect(html).toContain("Print / Save PDF");
    expect(html).toContain("Rich Board");

    // Portable bundle with optional sources
    const bundle = exportPortableBundle(store, [
      { id: "src1", kind: "note", name: "Syllabus", mimeType: "text/plain", sizeBytes: 12, charCount: 12, excerpt: "Hello", text: "Hello world!", addedAt: now }
    ]);
    const store2 = new BoardStore("test-wb-src", false);
    const imp = importPortableBundle(store2, JSON.stringify(bundle));
    expect(imp.sources?.length).toBe(1);
    expect(imp.sources?.[0]?.name).toBe("Syllabus");

    // Excalidraw import
    const exc = parseExcalidrawToElements({
      type: "excalidraw",
      elements: [
        { id: "r1", type: "rectangle", x: 0, y: 0, width: 120, height: 60 },
        { id: "txt1", type: "text", x: 10, y: 10, width: 100, height: 20, text: "API", containerId: "r1" },
        { id: "d1", type: "diamond", x: 200, y: 0, width: 100, height: 80 },
        { id: "a1", type: "arrow", x: 120, y: 30, width: 80, height: 0, points: [[0, 0], [80, 0]], startBinding: { elementId: "r1" }, endBinding: { elementId: "d1" }, endArrowhead: "arrow" }
      ]
    });
    expect(exc.length).toBe(3); // container-bound text merged into rect!
    expect(exc.find((e) => e.type === "rect")?.text).toBe("API");
    expect(exc.find((e) => e.type === "arrow")?.from?.elementId).toBe(exc.find((e) => e.type === "rect")?.id);

    store.destroy();
    store2.destroy();
  });

  it("tracks multi-path SVG tips, writing-phase cursor sweep, and smooth MoveAnimation glides", () => {
    const multi = computeMultiPathTip(
      [
        [{ x: 0, y: 0 }, { x: 100, y: 0 }],
        [{ x: 0, y: 50 }, { x: 100, y: 50 }]
      ],
      0.75
    );
    expect(multi.completed.length).toBe(1);
    expect(Math.round(multi.tip.x)).toBe(50);
    expect(Math.round(multi.tip.y)).toBe(50);

    const anim = new AnimationController();
    const el = {
      id: "card_1",
      type: "rect" as const,
      x: 100,
      y: 100,
      w: 200,
      h: 90,
      rotation: 0,
      zIndex: 1,
      layer: "committed" as const,
      style: "crisp" as const,
      seed: 7,
      strokeColor: "#00696D",
      fillColor: "#FFFFFF",
      strokeWidth: 2,
      strokeDash: "solid" as const,
      opacity: 1,
      locked: false,
      tags: [],
      author: { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" },
      text: "Load Balancer",
      fontSize: 15,
      textAlign: "left" as const,
      startArrow: "none" as const,
      endArrow: "arrow" as const,
      createdAt: 0,
      updatedAt: 0
    };

    const writeStart = computeWritingTip(el, 0.1);
    const writeEnd = computeWritingTip(el, 0.9);
    expect(writeEnd.x).toBeGreaterThan(writeStart.x);
    expect(writeStart.y).toBeGreaterThan(el.y);
    expect(writeStart.y).toBeLessThan(el.y + el.h);

    anim.moveCursor("inkpair-ai", "Inkpair AI", "ai", "#00696D", 100, 100, "Drawing", 0);
    anim.addStroke(el, 1, 500, () => undefined, "inkpair-ai", 0);
    // At 78% progress -> writing phase inside the card!
    anim.tick(390, 16);
    const cur = anim.cursors.get("inkpair-ai")!;
    expect(cur.penDown).toBe(true);
    expect(cur.statusLabel).toBe("Writing");
    expect(cur.targetX).toBeGreaterThan(el.x);
    expect(cur.targetX).toBeLessThan(el.x + el.w);

    // Smooth MoveAnimation completes and hides element while in flight
    let moved = 0;
    anim.addMove(el, 400, 260, 300, () => { moved++; }, "inkpair-ai", 1000);
    expect(anim.isElementMoving("card_1")).toBe(true);
    anim.tick(1150, 16);
    expect(anim.isElementMoving("card_1")).toBe(true);
    expect(anim.cursors.get("inkpair-ai")?.statusLabel).toBe("Moving");
    anim.tick(1350, 16);
    expect(anim.isElementMoving("card_1")).toBe(false);
    expect(moved).toBe(1);
  });

  it("exports structured ADR and Student Study Sheet markdown from board elements and memory", () => {
    const store = new BoardStore("test-adr-study", false);
    seedSampleRaftBoard(store);
    const adr = exportBoardAsAdr(store);
    expect(adr).toContain("# ADR:");
    expect(adr).toContain("## Context & Architecture");
    expect(adr).toContain("## Components & Responsibilities");
    expect(adr).toContain("## Decisions");
    expect(adr).toContain("```mermaid");

    const study = exportBoardAsStudySheet(store);
    expect(study).toContain("# Study Sheet:");
    expect(study).toContain("## Visual Concept Map");
    expect(study).toContain("## Core Ideas");
    store.destroy();
  });

  it("rejects malformed .wb bundles and sanitizes non-finite SVG attributes", async () => {
    const { importPortableBundle } = await import("./exporters.js");
    const { exportElementsAsSvg } = await import("./snapshot.js");
    const store = new BoardStore("test-wb-validate", false);

    expect(() =>
      importPortableBundle(
        store,
        JSON.stringify({
          format: "inkpair-bundle",
          version: 1,
          exportedAt: Date.now(),
          meta: { title: "Bad" },
          elements: [{ id: "bad", type: "rect", strokeWidth: '2" onload="alert(1)' }],
          memory: []
        })
      )
    ).toThrow(/Invalid board element/);

    const svg = exportElementsAsSvg(
      [
        {
          id: "x1",
          type: "rect",
          x: Number.NaN,
          y: '0" onload="alert(1)' as unknown as number,
          w: 120,
          h: 60,
          rotation: 0,
          zIndex: 1,
          layer: "committed",
          style: "crisp",
          seed: 1,
          strokeColor: "#00696D",
          fillColor: "#FFFFFF",
          strokeWidth: '2" /><script>alert(1)</script><rect a="' as unknown as number,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: [],
          author: { kind: "human", peerId: "u", displayName: "You" },
          fontSize: 14,
          textAlign: "left",
          startArrow: "none",
          endArrow: "arrow",
          text: "Safe",
          createdAt: 0,
          updatedAt: 0
        }
      ],
      "vellum"
    );
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("onload=");
    expect(svg).not.toContain("NaN");
    store.destroy();
  });

  it("guards animator durations against NaN/Infinity/zero and ignores empty lasers", () => {
    const anim = new AnimationController();
    anim.addLaser([], "#BA1A1A", Number.NaN, 0);
    expect(anim.lasers.length).toBe(0);

    anim.addRing(10, 10, 20, 20, "#00696D", Number.NaN, "NaN", 0);
    anim.addEmphasis("check", { x: 0, y: 0, w: 40, h: 40 }, "#1F6E43", Number.POSITIVE_INFINITY, "Inf", 0);
    anim.addEdgeWalk([{ x: 0, y: 0 }, { x: 50, y: 0 }], "#00696D", 0, "Zero", 0);
    anim.setSpotlight(["n1"], "#00696D", Number.NaN, "Bad", 0);

    expect(Number.isFinite(anim.rings[0]!.durationMs)).toBe(true);
    expect(Number.isFinite(anim.emphasisMarks[0]!.durationMs)).toBe(true);
    expect(Number.isFinite(anim.edgeWalks[0]!.durationMs)).toBe(true);
    expect(Number.isFinite(anim.spotlight!.durationMs)).toBe(true);

    // Must expire cleanly instead of spinning rAF forever
    anim.tick(5000, 16);
    expect(anim.rings.length).toBe(0);
    expect(anim.emphasisMarks.length).toBe(0);
    expect(anim.edgeWalks.length).toBe(0);
    expect(anim.spotlight).toBeNull();
  });
});
