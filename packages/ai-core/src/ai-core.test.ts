import { describe, expect, it } from "vitest";
import { BoardStore, CanvasEngine } from "@coframe/canvas-engine";
import { rectsOverlap } from "@coframe/layout-engine";
import {
  ActionQueue,
  base64ToBytes,
  buildCoframeSystemContext,
  bytesToBase64,
  diffSceneGraphs,
  hasSceneDiffChanges,
  isLeadingSilentChunk,
  mapToolCallToAction
} from "./index.js";

describe("@coframe/ai-core", () => {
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
    const ctx = buildCoframeSystemContext("You are a tutor.", {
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
});
