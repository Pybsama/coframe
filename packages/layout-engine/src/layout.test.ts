import { describe, expect, it } from "vitest";
import type { BoardElement } from "@coframe/schema";
import { elementToRect, rectsOverlap, routeSmartConnector, solvePlacement } from "./index.js";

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
  author: { kind: "ai", peerId: "ai", displayName: "Coframe AI" },
  fontSize: 16,
  textAlign: "left",
  startArrow: "none",
  endArrow: "arrow",
  createdAt: 0,
  updatedAt: 0
});

describe("@coframe/layout-engine", () => {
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
});
