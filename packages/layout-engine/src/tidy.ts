import type { BoardElement } from "@inkpair/schema";
import { elementToRect, routeSmartConnector, spreadEdgePorts, type Rect } from "./index.js";

export interface TidyResult {
  movedNodes: Array<{ id: string; x: number; y: number }>;
  reroutedEdges: Array<{
    id: string;
    points: Array<{ x: number; y: number }>;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
}

/**
 * Deterministic layered DAG + component grid auto-layout solver (zero external deps).
 * - Assigns topological columns (ranks) from directed arrows (`from -> to`).
 * - Applies a barycenter vertical ordering pass to minimize edge crossings.
 * - Respects locked elements (never moves them).
 * - Packs disconnected components cleanly below one another and re-routes all attached arrows.
 */
export function computeTidyLayout(
  elements: BoardElement[],
  opts: {
    originX?: number;
    originY?: number;
    gapX?: number;
    gapY?: number;
    componentGapY?: number;
    direction?: "LR" | "TB";
  } = {}
): TidyResult {
  const originX = opts.originX ?? 100;
  const originY = opts.originY ?? 120;
  const gapX = opts.gapX ?? 92;
  const gapY = opts.gapY ?? 52;
  const componentGapY = opts.componentGapY ?? 96;
  const direction = opts.direction ?? "LR";

  const nodes = elements.filter(
    (e) =>
      e.type !== "arrow" &&
      e.type !== "line" &&
      e.type !== "frame" &&
      e.type !== "freehand" &&
      e.layer !== "annotation" &&
      !e.locked
  );
  if (nodes.length === 0) {
    return { movedNodes: [], reroutedEdges: [] };
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edges = elements.filter(
    (e) =>
      (e.type === "arrow" || e.type === "line") &&
      e.from?.elementId &&
      e.to?.elementId &&
      nodeMap.has(e.from.elementId) &&
      nodeMap.has(e.to.elementId) &&
      e.from.elementId !== e.to.elementId
  );

  // Build undirected adjacency for connected components & directed edges for ranking
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const undirected = new Map<string, Set<string>>();
  for (const n of nodes) {
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
    undirected.set(n.id, new Set());
  }
  for (const e of edges) {
    const a = e.from!.elementId;
    const b = e.to!.elementId;
    outgoing.get(a)!.push(b);
    incoming.get(b)!.push(a);
    undirected.get(a)!.add(b);
    undirected.get(b)!.add(a);
  }

  // Extract connected components
  const visited = new Set<string>();
  const components: BoardElement[][] = [];
  const sortedSeeds = [...nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const seed of sortedSeeds) {
    if (visited.has(seed.id)) continue;
    const comp: BoardElement[] = [];
    const stack = [seed.id];
    visited.add(seed.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(nodeMap.get(cur)!);
      for (const next of undirected.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    components.push(comp);
  }

  // Separate connected graphs from isolated free nodes so isolated notes pack into a clean grid row
  const graphs = components.filter((c) => c.length > 1);
  const singles = components.filter((c) => c.length === 1).map((c) => c[0]!);

  const movedMap = new Map<string, { x: number; y: number }>();
  let cursorY = originY;

  for (const comp of graphs) {
    const ids = new Set(comp.map((n) => n.id));
    // Longest-path DAG rank assignment with cycle guard
    const inDeg = new Map<string, number>();
    const rank = new Map<string, number>();
    for (const n of comp) {
      inDeg.set(n.id, (incoming.get(n.id) ?? []).filter((p) => ids.has(p)).length);
      rank.set(n.id, 0);
    }

    const queue: string[] = [];
    for (const n of comp) {
      if ((inDeg.get(n.id) ?? 0) === 0) queue.push(n.id);
    }
    const processed = new Set<string>();
    while (queue.length > 0) {
      const u = queue.shift()!;
      processed.add(u);
      const r = rank.get(u) ?? 0;
      for (const v of outgoing.get(u) ?? []) {
        if (!ids.has(v)) continue;
        rank.set(v, Math.max(rank.get(v) ?? 0, r + 1));
        const nextDeg = (inDeg.get(v) ?? 1) - 1;
        inDeg.set(v, nextDeg);
        if (nextDeg === 0) queue.push(v);
      }
    }
    // Fallback for any cycle participants: preserve relative horizontal order
    if (processed.size < comp.length) {
      const rem = comp.filter((n) => !processed.has(n.id)).sort((a, b) => a.x - b.x);
      let maxR = Math.max(0, ...Array.from(rank.values()));
      for (const n of rem) {
        rank.set(n.id, ++maxR);
      }
    }

    // Group into columns
    const layers = new Map<number, BoardElement[]>();
    for (const n of comp) {
      const r = rank.get(n.id) ?? 0;
      const list = layers.get(r) ?? [];
      list.push(n);
      layers.set(r, list);
    }
    const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);

    // Initial order by current y coordinate, then 1 barycenter sweep to untangle edges
    for (const r of sortedRanks) {
      layers.get(r)!.sort((a, b) => a.y - b.y || a.x - b.x);
    }
    const rowIdx = new Map<string, number>();
    const indexLayers = () => {
      for (const r of sortedRanks) {
        layers.get(r)!.forEach((n, idx) => rowIdx.set(n.id, idx));
      }
    };
    indexLayers();
    for (let i = 1; i < sortedRanks.length; i++) {
      const r = sortedRanks[i]!;
      layers.get(r)!.sort((a, b) => {
        const pa = (incoming.get(a.id) ?? []).filter((id) => ids.has(id));
        const pb = (incoming.get(b.id) ?? []).filter((id) => ids.has(id));
        const ba = pa.length > 0 ? pa.reduce((s, id) => s + (rowIdx.get(id) ?? 0), 0) / pa.length : rowIdx.get(a.id) ?? 0;
        const bb = pb.length > 0 ? pb.reduce((s, id) => s + (rowIdx.get(id) ?? 0), 0) / pb.length : rowIdx.get(b.id) ?? 0;
        return ba - bb;
      });
      indexLayers();
    }

    // Compute layer thicknesses & center shorter bands against the widest/tallest band
    const bandMinorTotals = new Map<number, number>();
    let compMaxMinor = 0;
    for (const r of sortedRanks) {
      const list = layers.get(r)!;
      const minorGap = direction === "LR" ? gapY : gapX * 0.72;
      const total =
        list.reduce((sum, n) => sum + (direction === "LR" ? n.h : n.w), 0) +
        Math.max(0, list.length - 1) * minorGap;
      bandMinorTotals.set(r, total);
      compMaxMinor = Math.max(compMaxMinor, total);
    }

    if (direction === "LR") {
      let cursorX = originX;
      for (const r of sortedRanks) {
        const list = layers.get(r)!;
        const colW = Math.max(...list.map((n) => n.w));
        const colH = bandMinorTotals.get(r) ?? 0;
        let y = cursorY + (compMaxMinor - colH) / 2;
        for (const n of list) {
          movedMap.set(n.id, {
            x: Math.round(cursorX + (colW - n.w) / 2),
            y: Math.round(y)
          });
          y += n.h + gapY;
        }
        cursorX += colW + gapX;
      }
      cursorY += compMaxMinor + componentGapY;
    } else {
      let bandY = cursorY;
      for (const r of sortedRanks) {
        const list = layers.get(r)!;
        const rowH = Math.max(...list.map((n) => n.h));
        const rowW = bandMinorTotals.get(r) ?? 0;
        let x = originX + (compMaxMinor - rowW) / 2;
        for (const n of list) {
          movedMap.set(n.id, {
            x: Math.round(x),
            y: Math.round(bandY + (rowH - n.h) / 2)
          });
          x += n.w + gapX * 0.72;
        }
        bandY += rowH + gapY * 1.45;
      }
      cursorY = bandY + componentGapY * 0.75;
    }
  }

  // Pack isolated nodes neatly into rows of up to 4
  if (singles.length > 0) {
    singles.sort((a, b) => a.y - b.y || a.x - b.x);
    const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(singles.length))));
    let col = 0;
    let x = originX;
    let rowMaxH = 0;
    for (const n of singles) {
      movedMap.set(n.id, { x: Math.round(x), y: Math.round(cursorY) });
      x += n.w + Math.round(gapX * 0.65);
      rowMaxH = Math.max(rowMaxH, n.h);
      col++;
      if (col >= cols) {
        col = 0;
        x = originX;
        cursorY += rowMaxH + gapY;
        rowMaxH = 0;
      }
    }
  }

  const movedNodes = Array.from(movedMap.entries()).map(([id, pos]) => ({ id, x: pos.x, y: pos.y }));

  // Re-route every connected arrow using the updated positions
  const updatedElements = elements.map((el) => {
    const m = movedMap.get(el.id);
    return m ? { ...el, x: m.x, y: m.y } : el;
  });
  const byId = new Map(updatedElements.map((e) => [e.id, e]));
  const rectById = new Map<string, Rect>(updatedElements.map((e) => [e.id, elementToRect(e)]));
  const solidRects = (excludeA: string, excludeB: string) =>
    updatedElements
      .filter((e) => e.id !== excludeA && e.id !== excludeB && e.type !== "frame" && e.type !== "arrow" && e.type !== "line" && e.type !== "freehand")
      .map(elementToRect);

  const reroutable = elements.filter(
    (el) =>
      (el.type === "arrow" || el.type === "line") &&
      el.from &&
      el.to &&
      (movedMap.has(el.from.elementId) || movedMap.has(el.to.elementId)) &&
      byId.has(el.from.elementId) &&
      byId.has(el.to.elementId)
  );
  const spread = spreadEdgePorts(
    reroutable.map((e) => ({ fromId: e.from!.elementId, toId: e.to!.elementId })),
    rectById,
    direction === "TB" ? "bottom" : "auto",
    direction === "TB" ? "top" : "auto"
  );

  const reroutedEdges: TidyResult["reroutedEdges"] = [];
  reroutable.forEach((el, idx) => {
    const fromEl = byId.get(el.from!.elementId)!;
    const toEl = byId.get(el.to!.elementId)!;
    const sp = spread[idx]!;
    const rawPts = routeSmartConnector(
      elementToRect(fromEl),
      elementToRect(toEl),
      solidRects(fromEl.id, toEl.id),
      el.from!.port === "auto" ? sp.fromSide : el.from!.port,
      el.to!.port === "auto" ? sp.toSide : el.to!.port
    );
    const pts =
      rawPts.length >= 2 && el.from!.port === "auto" && el.to!.port === "auto"
        ? [sp.start, ...rawPts.slice(1, -1), sp.end]
        : rawPts;
    const minX = Math.min(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxX = Math.max(...pts.map((p) => p.x));
    const maxY = Math.max(...pts.map((p) => p.y));
    reroutedEdges.push({
      id: el.id,
      points: pts,
      x: minX,
      y: minY,
      w: Math.max(8, maxX - minX),
      h: Math.max(8, maxY - minY)
    });
  });

  return { movedNodes, reroutedEdges };
}
