import { describe, expect, it } from "vitest";
import type { BoardElement } from "@inkpair/schema";
import { buildDiagramLayout, computeTidyLayout, elementToRect, rectsOverlap, routeSmartConnector, solvePlacement } from "./index.js";

const makeNode = (id: string, x: number, y: number, w = 200, h = 90): BoardElement => ({
  id,
  type: "rect",
  x,
  y,
  w,
  h,
  rotation: 0,
  zIndex: 0,
  layer: "committed",
  style: "sketchy",
  seed: 1,
  strokeColor: "#1f2328",
  fillColor: "transparent",
  strokeWidth: 2,
  strokeDash: "solid",
  opacity: 1,
  locked: false,
  tags: [],
  author: { kind: "ai", peerId: "ai", displayName: "Inkpair AI" },
  fontSize: 16,
  textAlign: "left",
  startArrow: "none",
  endArrow: "arrow",
  createdAt: 0,
  updatedAt: 0
});

describe("@inkpair/layout-engine", () => {
  it("places 30 sequential relative/open-viewport nodes with zero overlaps", () => {
    const nodes: BoardElement[] = [];
    const viewport = { x: 0, y: 0, w: 1440, h: 900 };

    for (let i = 0; i < 30; i++) {
      const size = { w: 180, h: 80 };
      const pos =
        i === 0
          ? solvePlacement({ strategy: "open_viewport", gap: 56 }, size, nodes, viewport)
          : solvePlacement(
              {
                strategy: "relative",
                anchorId: nodes[i % nodes.length]!.id,
                direction: (["right", "below", "left", "above"] as const)[i % 4],
                gap: 48
              },
              size,
              nodes,
              viewport
            );
      const next = makeNode(`n_${i}`, pos.x, pos.y, size.w, size.h);
      for (const existing of nodes) {
        expect(rectsOverlap(elementToRect(next), elementToRect(existing), 8)).toBe(false);
      }
      nodes.push(next);
    }
  });

  it("routes connector around a direct blocking obstacle", () => {
    const a = { x: 0, y: 100, w: 120, h: 60 };
    const blocker = { x: 200, y: 70, w: 140, h: 120 };
    const c = { x: 420, y: 100, w: 120, h: 60 };

    const path = routeSmartConnector(a, c, [blocker]);
    expect(path.length).toBeGreaterThan(2);
    expect(path[0]).toEqual({ x: 120, y: 130 });
    expect(path[path.length - 1]).toEqual({ x: 420, y: 130 });
  });

  it("auto-tidies messy overlapping DAG nodes left-to-right while keeping locked nodes fixed", () => {
    const elements: BoardElement[] = [
      makeNode("n1", 500, 300, 160, 70),
      makeNode("n2", 510, 310, 160, 70),
      makeNode("n3", 520, 320, 160, 70),
      { ...makeNode("locked_1", 90, 40, 140, 90), locked: true },
      { ...makeNode("e1", 0, 0, 10, 10), type: "arrow", from: { elementId: "n1", port: "auto" }, to: { elementId: "n2", port: "auto" }, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
      { ...makeNode("e2", 0, 0, 10, 10), type: "arrow", from: { elementId: "n2", port: "auto" }, to: { elementId: "n3", port: "auto" }, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }
    ];

    const res = computeTidyLayout(elements);
    expect(res.movedNodes.some((m) => m.id === "locked_1")).toBe(false);
    const p1 = res.movedNodes.find((m) => m.id === "n1")!;
    const p2 = res.movedNodes.find((m) => m.id === "n2")!;
    const p3 = res.movedNodes.find((m) => m.id === "n3")!;
    expect(p1.x).toBeLessThan(p2.x);
    expect(p2.x).toBeLessThan(p3.x);
    expect(res.reroutedEdges.length).toBe(2);
  });

  it("builds non-overlapping multi-layout diagrams (architecture, sequence, mindmap, timeline, comparison)", () => {
    const vp = { x: 0, y: 0, w: 1440, h: 900 };

    const arch = buildDiagramLayout(
      {
        title: "API Flow",
        layout: "architecture",
        nodes: [
          { id: "c", label: "Client", group: "edge" },
          { id: "g", label: "Gateway", group: "edge" },
          { id: "db", label: "Postgres", group: "data" }
        ],
        edges: [
          { from: "c", to: "g", label: "HTTPS" },
          { from: "g", to: "db", label: "SQL" }
        ],
        groups: [
          { id: "edge", title: "Edge" },
          { id: "data", title: "Storage" }
        ]
      },
      [],
      vp
    );
    expect(arch.frames.length).toBe(2);
    expect(arch.edges.length).toBe(2);
    expect(arch.titleNode?.text).toBe("API Flow");
    for (let i = 0; i < arch.nodes.length; i++) {
      for (let j = i + 1; j < arch.nodes.length; j++) {
        expect(rectsOverlap(arch.nodes[i]!, arch.nodes[j]!, 4)).toBe(false);
      }
    }

    const seq = buildDiagramLayout(
      {
        layout: "sequence",
        nodes: [
          { id: "u", label: "User" },
          { id: "s", label: "Auth Server" }
        ],
        edges: [
          { from: "u", to: "s", label: "POST /login" },
          { from: "s", to: "u", label: "200 JWT", dashed: true }
        ]
      },
      [],
      vp
    );
    expect(seq.edges.filter((e) => e.kind === "line").length).toBe(2); // lifelines
    expect(seq.edges.filter((e) => e.kind === "arrow").length).toBe(2); // messages

    const mm = buildDiagramLayout(
      {
        layout: "mindmap",
        nodes: [
          { id: "r", label: "Caching" },
          { id: "a", label: "Redis" },
          { id: "b", label: "CDN" },
          { id: "c", label: "TTL" }
        ],
        edges: []
      },
      [],
      vp
    );
    expect(mm.nodes.length).toBe(4);
    expect(mm.edges.length).toBe(3);

    const tl = buildDiagramLayout(
      {
        layout: "timeline",
        nodes: [
          { id: "t1", label: "Phase 1" },
          { id: "t2", label: "Phase 2" },
          { id: "t3", label: "Phase 3" }
        ],
        edges: []
      },
      [],
      vp
    );
    expect(tl.nodes[0]!.x).toBeLessThan(tl.nodes[1]!.x);
    expect(tl.nodes[1]!.x).toBeLessThan(tl.nodes[2]!.x);

    const cmp = buildDiagramLayout(
      {
        layout: "comparison",
        nodes: [
          { id: "p1", label: "Fast", group: "pros" },
          { id: "c1", label: "Memory cost", group: "cons" }
        ],
        edges: [],
        groups: [
          { id: "pros", title: "Pros" },
          { id: "cons", title: "Cons" }
        ]
      },
      [],
      vp
    );
    expect(cmp.frames.length).toBe(2);
    expect(cmp.nodes[0]!.x).toBeLessThan(cmp.nodes[1]!.x);

    // Cycle diagram builder (Water Cycle / Sprint Loop)
    const cyc = buildDiagramLayout(
      {
        layout: "cycle",
        nodes: [
          { id: "c1", label: "Evaporation" },
          { id: "c2", label: "Condensation" },
          { id: "c3", label: "Precipitation" },
          { id: "c4", label: "Collection" }
        ],
        edges: []
      },
      [],
      vp
    );
    expect(cyc.nodes.length).toBe(4);
    expect(cyc.edges.length).toBe(4); // auto-closes loop!

    // Kanban planning board builder
    const kb = buildDiagramLayout(
      {
        layout: "kanban",
        nodes: [
          { id: "k1", label: "Write spec", group: "todo" },
          { id: "k2", label: "Build API", group: "doing" },
          { id: "k3", label: "Ship MVP", group: "done" }
        ],
        edges: []
      },
      [],
      vp
    );
    expect(kb.frames.length).toBe(3);
    expect(kb.nodes[0]!.x).toBeLessThan(kb.nodes[1]!.x);
    expect(kb.nodes[1]!.x).toBeLessThan(kb.nodes[2]!.x);

    // Port spreading distributes multiple fan-out edges cleanly
    const fan = buildDiagramLayout(
      {
        layout: "architecture",
        direction: "LR",
        nodes: [
          { id: "gw", label: "Gateway" },
          { id: "s1", label: "Auth" },
          { id: "s2", label: "Billing" },
          { id: "s3", label: "Sync" }
        ],
        edges: [
          { from: "gw", to: "s1" },
          { from: "gw", to: "s2" },
          { from: "gw", to: "s3" }
        ]
      },
      [],
      vp
    );
    const startYs = new Set(fan.edges.map((e) => Math.round(e.points[0]!.y)));
    expect(startYs.size).toBe(3);
  });

  it("supports top-to-bottom Auto-Tidy and sizes tables/math cleanly", async () => {
    const { computeTidyLayout, estimateNodeSize } = await import("./index.js");
    const tbl = estimateNodeSize("table", "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |");
    expect(tbl.w).toBeGreaterThanOrEqual(320);
    expect(tbl.h).toBeGreaterThanOrEqual(116);

    const mk = (id: string, x: number, y: number) => ({
      id,
      type: "rect" as const,
      x,
      y,
      w: 160,
      h: 70,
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
      author: { kind: "human" as const, peerId: "u", displayName: "You" },
      fontSize: 14,
      textAlign: "left" as const,
      startArrow: "none" as const,
      endArrow: "arrow" as const,
      createdAt: 0,
      updatedAt: 0
    });
    const res = computeTidyLayout(
      [
        mk("n1", 500, 400),
        mk("n2", 50, 20),
        {
          ...mk("e1", 0, 0),
          type: "arrow" as const,
          from: { elementId: "n1", port: "auto" as const },
          to: { elementId: "n2", port: "auto" as const },
          points: [{ x: 0, y: 0 }, { x: 10, y: 10 }]
        }
      ],
      { direction: "TB" }
    );
    const p1 = res.movedNodes.find((m) => m.id === "n1")!;
    const p2 = res.movedNodes.find((m) => m.id === "n2")!;
    expect(p1.y).toBeLessThan(p2.y);
  });

  it("handles empty nodes safely in mindmap layout", () => {
    const res = buildDiagramLayout(
      { layout: "mindmap", nodes: [], edges: [] },
      [],
      { x: 0, y: 0, w: 1200, h: 800 }
    );
    expect(res.nodes).toEqual([]);
    expect(res.edges).toEqual([]);
  });
});
