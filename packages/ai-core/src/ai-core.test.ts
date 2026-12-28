import { describe, expect, it } from "vitest";
import { BoardStore, CanvasEngine } from "@inkpair/canvas-engine";
import { rectsOverlap } from "@inkpair/layout-engine";
import {
  ActionQueue,
  INKPAIR_TOOL_DECLARATIONS,
  base64ToBytes,
  buildInkpairSystemContext,
  buildSourcesSummary,
  bytesToBase64,
  diffSceneGraphs,
  extractSvgStrokePolylines,
  hasSceneDiffChanges,
  isLeadingSilentChunk,
  mapToolCallToAction,
  orderDiagramElementsForStory,
  sanitizeSvgIllustration,
  searchSources,
  type SourceItem
} from "./index.js";

describe("@inkpair/ai-core", () => {
  it("computes compact scene diffs and ignores unchanged boards", () => {
    const a = {
      boardId: "b1",
      title: "Test",
      nodeCount: 1,
      nodes: [{ id: "n1", type: "rect", text: "A", layer: "committed", author: "human", locked: false, bbox: [0, 0, 100, 60] as [number, number, number, number] }],
      edges: [],
      pendingProposals: [],
      capturedAt: 1
    };
    expect(hasSceneDiffChanges(diffSceneGraphs(a, a))).toBe(false);

    const b = { ...a, nodes: [{ ...a.nodes[0]!, text: "A updated" }], capturedAt: 2 };
    const diff = diffSceneGraphs(a, b);
    expect(hasSceneDiffChanges(diff)).toBe(true);
    expect(diff.updated.length).toBe(1);
  });

  it("maps tool declarations to relative placement actions and filters silent chunks", () => {
    const action = mapToolCallToAction("node_create", {
      text: "Leader",
      anchorId: "n_node_b",
      direction: "right",
      layer: "draft",
      proposalGroupId: "p1"
    });
    expect(action).toMatchObject({
      type: "node.create",
      placement: { strategy: "relative", anchorId: "n_node_b", direction: "right" },
      layer: "draft"
    });
    expect(isLeadingSilentChunk(new Uint8Array([]))).toBe(true);
    expect(isLeadingSilentChunk(new Uint8Array([0, 0, 0, 0]))).toBe(true);
    expect(isLeadingSilentChunk(new Uint8Array([0, 12, 0, 0]))).toBe(false);
  });

  it("builds self-aware runtime context describing capabilities, room, and focus", () => {
    const ctx = buildInkpairSystemContext("You are a tutor.", {
      platform: "web",
      roomId: "room_42",
      boardTitle: "OS Scheduling",
      modeId: "tutor",
      providerId: "gemini-live-1",
      voiceActive: true,
      visionEnabled: false,
      fullDuplex: false,
      sceneSummary: "Nodes: [n1: CPU]",
      deicticSummary: "selected: [n1]"
    });
    expect(ctx).toContain("OS Scheduling");
    expect(ctx).toContain("room_42");
    expect(ctx).toContain("do NOT pretend to see freehand pixels");
    expect(ctx).toContain("Nodes: [n1: CPU]");
    expect(ctx).toContain("selected: [n1]");
  });

  it("decodes standard and URL-safe base64 audio chunks without throwing", () => {
    const sample = new Uint8Array([0xfb, 0xff, 0xef, 0xbe, 0x01, 0x02]);
    const std = bytesToBase64(sample);
    const urlSafe = std.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(Array.from(base64ToBytes(std))).toEqual(Array.from(sample));
    expect(Array.from(base64ToBytes(urlSafe))).toEqual(Array.from(sample));
  });

  it("signals the end of a queued drawing after the final element is committed", async () => {
    const store = new BoardStore("test-drain", false);
    const counts: number[] = [];
    const finished = new Promise<void>((resolve) => {
      const queue = new ActionQueue(new CanvasEngine(store), {
        onDrained: () => {
          counts.push(store.getElements().length);
          resolve();
        }
      });
      queue.enqueue(mapToolCallToAction("node_create", { text: "Start" })!);
      queue.enqueue(mapToolCallToAction("node_create", { text: "Finish" })!);
    });
    await finished;
    expect(counts).toEqual([2]);
    store.destroy();
  });

  it("serializes simultaneous node_create tool calls so boxes never collide", async () => {
    const store = new BoardStore("test-serial", false);
    const engine = new CanvasEngine(store);
    const queue = new ActionQueue(engine);

    const [r1, r2, r3] = await Promise.all([
      queue.enqueueAndAwait(mapToolCallToAction("node_create", { text: "Split Vote" })!),
      queue.enqueueAndAwait(mapToolCallToAction("node_create", { text: "Randomized Timers" })!),
      queue.enqueueAndAwait(mapToolCallToAction("node_create", { text: "Leader Elected" })!)
    ]);
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    const els = store.getElements();
    expect(els.length).toBe(3);
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        expect(rectsOverlap({ x: els[i]!.x, y: els[i]!.y, w: els[i]!.w, h: els[i]!.h }, { x: els[j]!.x, y: els[j]!.y, w: els[j]!.w, h: els[j]!.h }, 0)).toBe(false);
      }
    }
    store.destroy();
  });

  it("indexes and searches dropped reference sources and builds a compact AI manifest", () => {
    const sources: SourceItem[] = [
      {
        id: "s1",
        kind: "file",
        name: "raft-notes.md",
        mimeType: "text/markdown",
        sizeBytes: 240,
        charCount: 140,
        excerpt: "Randomized election timeouts break split votes in Raft.",
        text: "In Raft consensus, followers wait between 150ms and 300ms before starting a new election term. Randomized election timeouts prevent perpetual split votes.",
        addedAt: 1
      },
      {
        id: "s2",
        kind: "link",
        name: "WebRTC Guide",
        url: "https://example.com/webrtc",
        mimeType: "text/html",
        sizeBytes: 120,
        charCount: 95,
        excerpt: "SCTP data channels carry events.",
        text: "WebRTC DataChannel messages should remain under 48 KiB for reliable cross-browser delivery.",
        addedAt: 2
      }
    ];
    const hits = searchSources(sources, "split votes 150ms");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.name).toBe("raft-notes.md");
    expect(hits[0]?.snippet).toContain("150ms");

    const summary = buildSourcesSummary(sources);
    expect(summary).toContain("source_search");
    expect(summary).toContain("raft-notes.md");
    expect(summary).toContain("https://example.com/webrtc");
  });

  it("exposes and maps the full whiteboard toolset including spotlight, walk_edge, edits, and proposals", () => {
    const names = new Set<string>(INKPAIR_TOOL_DECLARATIONS.map((t) => t.name));
    for (const expected of [
      "attention_point",
      "attention_laser_sweep",
      "attention_spotlight",
      "attention_walk_edge",
      "camera_pan_to",
      "node_update",
      "node_move",
      "element_erase",
      "frame_group",
      "sketch_freehand_path",
      "proposal_begin",
      "proposal_commit",
      "proposal_discard",
      "teaching_checkpoint"
    ]) {
      expect(names.has(expected)).toBe(true);
    }

    expect(mapToolCallToAction("node_update", { id: "n1", text: "Updated" })).toMatchObject({
      type: "node.update",
      id: "n1",
      text: "Updated"
    });
    expect(mapToolCallToAction("node_move", { id: "n1", anchorId: "n0", direction: "below" })).toMatchObject({
      type: "node.move",
      id: "n1",
      placement: { strategy: "relative", anchorId: "n0", direction: "below" }
    });
    expect(mapToolCallToAction("attention_spotlight", { targetIds: ["n1", "n2"], label: "Hot path" })).toMatchObject({
      type: "attention.spotlight",
      targetIds: ["n1", "n2"],
      label: "Hot path"
    });
    expect(mapToolCallToAction("attention_walk_edge", { edgeId: "e1", label: "RPC" })).toMatchObject({
      type: "attention.walk_edge",
      edgeId: "e1",
      label: "RPC"
    });
    expect(mapToolCallToAction("frame_group", { title: "Cluster", elementIds: ["n1"] })).toMatchObject({
      type: "frame.group",
      title: "Cluster",
      elementIds: ["n1"]
    });
    expect(mapToolCallToAction("annotation_mark", { targetId: "n1", kind: "check" })).toMatchObject({
      type: "annotation.mark",
      kind: "check",
      color: "#1F6E43"
    });
    expect(mapToolCallToAction("proposal_begin", { groupId: "p9", summary: "Add cache" })).toMatchObject({
      type: "proposal.begin",
      groupId: "p9"
    });
  });

  it("executes spotlight, edge walk, emphasis marks, and sketchy default edge styles in ActionQueue", async () => {
    const store = new BoardStore("test-human-feel", false);
    store.updateMeta({ defaultStyle: "sketchy" });
    const engine = new CanvasEngine(store);
    const queue = new ActionQueue(engine);

    const n1 = await queue.enqueueAndAwait(mapToolCallToAction("node_create", { id: "a", text: "Client" })!);
    const n2 = await queue.enqueueAndAwait(mapToolCallToAction("node_create", { id: "b", text: "Server", anchorId: "a", direction: "right" })!);
    const edge = await queue.enqueueAndAwait(mapToolCallToAction("edge_connect", { id: "e1", fromId: "a", toId: "b", label: "HTTP" })!);
    expect(n1.ok && n2.ok && edge.ok).toBe(true);
    expect(store.getElement("e1")?.style).toBe("sketchy");

    const mark = await queue.enqueueAndAwait(mapToolCallToAction("annotation_mark", { targetId: "a", kind: "underline" })!);
    expect(mark.ok).toBe(true);
    expect(engine.animator.emphasisMarks.some((m) => m.kind === "underline")).toBe(true);

    const spot = await queue.enqueueAndAwait(mapToolCallToAction("attention_spotlight", { targetIds: ["a", "b"], label: "Core flow" })!);
    expect(spot.ok).toBe(true);
    expect(engine.animator.spotlight?.targetIds.has("a")).toBe(true);

    const walk = await queue.enqueueAndAwait(mapToolCallToAction("attention_walk_edge", { edgeId: "e1", label: "GET" })!);
    expect(walk.ok).toBe(true);
    expect(engine.animator.edgeWalks.length).toBe(1);

    const conciseCtx = buildInkpairSystemContext("Tutor", {
      platform: "web",
      roomId: "r1",
      boardTitle: "B",
      modeId: "tutor",
      providerId: "gemini-live-1",
      voiceActive: true,
      visionEnabled: false,
      fullDuplex: false,
      responseStyle: "concise"
    });
    expect(conciseCtx).toContain("complete answer");
    expect(conciseCtx).toContain("Great question!");

    store.destroy();
  });

  it("sanitizes SVG illustrations and executes diagram_create and diagram_illustration in ActionQueue", async () => {
    const clean = sanitizeSvgIllustration(
      `<svg viewBox="0 0 300 200" onload="alert(1)"><script>evil()</script><foreignObject>bad</foreignObject><a href="javascript:alert(2)"><rect width="300" height="200" fill="#fff"/></a><text x="20" y="40">Safe</text></svg>`
    );
    expect(clean).not.toBeNull();
    expect(clean!.safeSvg).not.toContain("<script");
    expect(clean!.safeSvg).not.toContain("foreignObject");
    expect(clean!.safeSvg).not.toContain("onload");
    expect(clean!.safeSvg).not.toContain("javascript:");
    expect(clean!.safeSvg).toContain("xmlns=");
    expect(clean!.dataUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(sanitizeSvgIllustration("<div>not svg</div>")).toBeNull();

    const store = new BoardStore("test-diagrams", false);
    const engine = new CanvasEngine(store);
    const queue = new ActionQueue(engine);

    const dRes = await queue.enqueueAndAwait(
      mapToolCallToAction("diagram_create", {
        title: "Auth Flow",
        layout: "sequence",
        nodes: [
          { id: "c", label: "Browser" },
          { id: "a", label: "API" }
        ],
        edges: [{ from: "c", to: "a", label: "Login" }]
      })!
    );
    expect(dRes.ok).toBe(true);
    expect(dRes.nodeIds?.c).toBeTruthy();
    expect(dRes.edgeIds?.length).toBeGreaterThanOrEqual(3); // 2 lifelines + 1 message arrow

    const gRes = await queue.enqueueAndAwait(
      mapToolCallToAction("diagram_illustration", {
        title: "Bar Chart",
        svg: `<svg viewBox="0 0 320 180"><rect width="320" height="180" fill="#ffffff"/><rect x="40" y="40" width="60" height="100" fill="#00696d"/></svg>`
      })!
    );
    expect(gRes.ok).toBe(true);
    expect(store.getElement(gRes.elementId!)?.type).toBe("image");

    const fullCtx = buildInkpairSystemContext("Tutor", {
      platform: "web",
      roomId: "r1",
      boardTitle: "B",
      modeId: "tutor",
      providerId: "gemini-live-1",
      voiceActive: true,
      visionEnabled: false,
      fullDuplex: false,
      responseStyle: "balanced"
    });
    expect(fullCtx).toContain("FULL concept or current subtopic");
    expect(fullCtx).toContain("diagram_create");
    expect(fullCtx).toContain("diagram_illustration");

    store.destroy();
  });

  it("extracts PDF BT..ET hex UTF-16BE tokens, maps board_tidy direction, and defines Kids Explorer prompt", async () => {
    const { extractPdfTextTokens } = await import("./sources.js");
    const { MODE_SYSTEM_PROMPTS } = await import("./perception.js");

    const samplePdf = "BT <FEFF00480065006C006C006F> Tj [(Water) -220 (Cycle)] TJ (\\(Kids\\)) Tj ET";
    const parsed = extractPdfTextTokens(samplePdf);
    expect(parsed).toContain("Hello");
    expect(parsed).toContain("Water Cycle");
    expect(parsed).toContain("(Kids)");

    expect(mapToolCallToAction("board_tidy", { direction: "TB" })).toEqual({ type: "board.tidy", direction: "TB" });
    expect(MODE_SYSTEM_PROMPTS.explorer).toContain("quiz_blank");
  });

  it("extracts ordered world-space polylines from SVG illustrations and orders diagrams in causal story order", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <rect x="0" y="0" width="200" height="100" fill="#ffffff" />
      <circle cx="50" cy="50" r="20" stroke="#00696d" fill="none" />
      <path d="M 80 50 Q 110 20 140 50 L 170 50" stroke="#00696d" fill="none" />
      <line x1="20" y1="80" x2="180" y2="80" stroke="#1b1c1a" />
    </svg>`;
    const paths = extractSvgStrokePolylines(svg, 400, 200, 100, 50);
    // Skips full-bleed background rect, keeps circle + path + line
    expect(paths.length).toBe(3);
    // Line (20,80)->(180,80) in 200x100 viewBox maps to (140,210)->(460,210) at world (100,50) size 400x200
    const linePath = paths[2]!;
    expect(linePath[0]).toEqual({ x: 140, y: 210 });
    expect(linePath[1]).toEqual({ x: 460, y: 210 });

    const stub = (id: string, type: "text" | "rect" | "arrow" | "frame") => ({ id, type } as any);
    const ordered = orderDiagramElementsForStory({
      titleEl: stub("title", "text"),
      nodeOrder: ["a", "b", "c"],
      nodeElByLocalId: new Map([
        ["a", stub("n_a", "rect")],
        ["b", stub("n_b", "rect")],
        ["c", stub("n_c", "rect")]
      ]),
      edges: [
        { el: stub("e_ab", "arrow"), fromLocalId: "a", toLocalId: "b" },
        { el: stub("e_bc", "arrow"), fromLocalId: "b", toLocalId: "c" }
      ],
      frameEls: [stub("fr_1", "frame")]
    });
    expect(ordered.map((e) => e.id)).toEqual(["title", "n_a", "n_b", "e_ab", "n_c", "e_bc", "fr_1"]);
  });

  it("preserves updates/moves/erases against queued reservedElements and reserves edge.connect", async () => {
    const store = new BoardStore("test-reserved-race", false);
    const engine = new CanvasEngine(store);
    const queue = new ActionQueue(engine);

    // Enable non-headless reservedElements path with a minimal rAF stub & animator ticking
    const prevRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 5)) as typeof requestAnimationFrame;
    const tickTimer = setInterval(() => {
      engine.animator.tick(performance.now() + 2000, 16);
    }, 10);
    try {
      const n1 = await queue.enqueueAndAwait(mapToolCallToAction("node_create", { id: "r_a", text: "Initial" })!);
      const n2 = await queue.enqueueAndAwait(mapToolCallToAction("node_create", { id: "r_b", text: "Target" })!);
      const n3 = await queue.enqueueAndAwait(mapToolCallToAction("node_create", { id: "r_c", text: "Temporary" })!);
      expect(n1.ok && n2.ok && n3.ok).toBe(true);

      // Update r_a, reserve edge r_e1, and erase r_c while still in reservedElements
      const upd = await queue.enqueueAndAwait(mapToolCallToAction("node_update", { id: "r_a", text: "Updated" })!);
      const edge = await queue.enqueueAndAwait(mapToolCallToAction("edge_connect", { id: "r_e1", fromId: "r_a", toId: "r_b" })!);
      const erased = await queue.enqueueAndAwait(mapToolCallToAction("element_erase", { id: "r_c" })!);
      expect(upd.ok).toBe(true);
      expect(edge.ok).toBe(true);
      expect(erased.ok).toBe(true);

      // Wait until the background drawChain drains & ticks complete
      for (let i = 0; i < 60; i++) {
        engine.animator.tick(performance.now() + 10_000, 16);
        if (store.getElement("r_a") && store.getElement("r_e1")) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(store.getElement("r_a")?.text).toBe("Updated");
      expect(store.getElement("r_e1")).toBeDefined();
      expect(store.getElement("r_c")).toBeUndefined();
    } finally {
      clearInterval(tickTimer);
      globalThis.requestAnimationFrame = prevRaf;
      store.destroy();
    }
  });
});
