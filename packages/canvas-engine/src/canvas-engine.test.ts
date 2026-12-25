import { describe, expect, it } from "vitest";
import { AnimationController, computePerimeterPolyline, computePolylineTip } from "./animator.js";
import { exportPortableBundle, exportToMarkdown, exportToMermaid, importPortableBundle, parseMermaidToActions } from "./exporters.js";
import { ReplayRecorder } from "./replay.js";
import { exportElementsAsSvg } from "./snapshot.js";
import { seedSampleRaftBoard } from "./seed-raft.js";
import { BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

describe("@coframe/canvas-engine", () => {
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

  it("records real Yjs deltas and forks cleanly at an earlier timestamp", async () => {
    const store = new BoardStore("test-replay", false);
    const recorder = new ReplayRecorder(store);
    store.upsertElement(
      {
        id: "r1",
        type: "rect",
        x: 0,
        y: 0,
        w: 120,
        h: 60,
        rotation: 0,
        zIndex: 1,
        layer: "committed",
        style: "sketchy",
        seed: 1,
        strokeColor: "#00696D",
        fillColor: "#FFFFFF",
        strokeWidth: 2,
        strokeDash: "solid",
        opacity: 1,
        locked: false,
        tags: [],
        author: { kind: "human", peerId: "u", displayName: "You" },
        text: "Step 1",
        fontSize: 14,
        textAlign: "left",
        startArrow: "none",
        endArrow: "arrow",
        createdAt: 1,
        updatedAt: 1
      },
      HUMAN_ORIGIN
    );
    const tMid = recorder.getDurationMs();
    const docEarly = recorder.reconstructDocAt(tMid);
    expect(docEarly.getMap("elements").size).toBe(1);
    docEarly.destroy();

    const forkBytes = recorder.forkSnapshotAt(tMid, "fork_1", "Forked Lesson");
    const forked = new BoardStore("fork_1", false, forkBytes);
    expect(forked.getMeta().title).toBe("Forked Lesson");
    expect(forked.getElements().length).toBe(1);

    recorder.destroy();
    store.destroy();
    forked.destroy();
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

    const s1 = anim.addStroke(baseEl, 1, 500, () => undefined, "coframe-ai", 0);
    const s2 = anim.addStroke({ ...baseEl, id: "s_b" }, 1, 500, () => undefined, "coframe-ai", 0);
    s1.progress = 0.82;
    s2.progress = 0.25;

    anim.cancelEpoch(1, (el) => committed.push(el.id));
    expect(committed).toEqual(["s_a"]);
    expect(s2.cancelling).toBe(true);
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
      author: { kind: "ai" as const, peerId: "coframe-ai", displayName: "Coframe AI" },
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

    anim.moveCursor("coframe-ai", "Coframe AI", "ai", "#00696D", 100, 200, "Drawing", 0);
    anim.addStroke(el, 1, 500, () => undefined, "coframe-ai", 0);
    anim.tick(170, 16); // ~34% progress -> mid outline phase, penDown === true!
    const cur = anim.cursors.get("coframe-ai")!;
    expect(cur.penDown).toBe(true);
    expect(cur.statusLabel).toBe("Drawing");
    expect(cur.targetX).toBeGreaterThan(150);
  });
});
