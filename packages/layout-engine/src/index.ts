import type { BoardElement, PlacementSpec, Point } from "@coframe/schema";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function elementToRect(el: Pick<BoardElement, "x" | "y" | "w" | "h">): Rect {
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

export function rectsOverlap(a: Rect, b: Rect, padding = 16): boolean {
  return (
    a.x < b.x + b.w + padding &&
    a.x + a.w + padding > b.x &&
    a.y < b.y + b.h + padding &&
    a.y + a.h + padding > b.y
  );
}

export function unionRects(rects: Rect[]): Rect {
  if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Estimates crisp readable box dimensions for AI-generated nodes without raw pixel guesses.
 */
export function estimateNodeSize(
  kind: string,
  text: string,
  subtext?: string,
  explicitW?: number,
  explicitH?: number
): { w: number; h: number } {
  if (explicitW && explicitH) {
    return { w: explicitW, h: explicitH };
  }
  if (kind === "sticky") {
    const lines = Math.max(3, Math.ceil(text.length / 22));
    return { w: explicitW ?? 200, h: explicitH ?? Math.min(260, Math.max(140, lines * 28 + 36)) };
  }
  if (kind === "diamond") {
    return { w: explicitW ?? 180, h: explicitH ?? 120 };
  }
  if (kind === "code_block") {
    const codeLines = text.split("\n");
    const maxLen = Math.max(24, ...codeLines.map((l) => l.length));
    return {
      w: explicitW ?? Math.min(540, Math.max(240, maxLen * 8.4 + 40)),
      h: explicitH ?? Math.min(420, Math.max(96, codeLines.length * 22 + 48))
    };
  }
  if (kind === "text") {
    const lines = text.split("\n");
    const maxLen = Math.max(8, ...lines.map((l) => l.length));
    return {
      w: explicitW ?? Math.min(520, Math.max(100, maxLen * 9 + 20)),
      h: explicitH ?? Math.max(36, lines.length * 26 + 12)
    };
  }
  const allLines = (subtext ? `${text}\n${subtext}` : text).split("\n");
  const maxChars = Math.max(12, ...allLines.map((l) => l.length));
  const wrappedLines = allLines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 32)), 0);
  const w = explicitW ?? Math.min(340, Math.max(180, Math.min(32, maxChars) * 8.8 + 44));
  const h = explicitH ?? Math.min(260, Math.max(72, wrappedLines * 24 + 34));
  return { w, h };
}

/**
 * Finds the closest non-overlapping position using an expanding rectangular spiral search.
 */
export function resolveNonOverlappingPosition(
  desired: { x: number; y: number },
  size: { w: number; h: number },
  obstacles: Rect[],
  padding = 28
): { x: number; y: number } {
  const candidate: Rect = { x: desired.x, y: desired.y, w: size.w, h: size.h };
  if (!obstacles.some((o) => rectsOverlap(candidate, o, padding))) {
    return { x: Math.round(candidate.x), y: Math.round(candidate.y) };
  }

  const stepX = Math.max(48, Math.round(size.w * 0.45));
  const stepY = Math.max(48, Math.round(size.h * 0.55));
  const dirs: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1]
  ];

  for (let ring = 1; ring <= 24; ring++) {
    for (const [dx, dy] of dirs) {
      const test: Rect = {
        x: desired.x + dx * stepX * ring,
        y: desired.y + dy * stepY * ring,
        w: size.w,
        h: size.h
      };
      if (!obstacles.some((o) => rectsOverlap(test, o, padding))) {
        return { x: Math.round(test.x), y: Math.round(test.y) };
      }
    }
  }
  return { x: Math.round(desired.x), y: Math.round(desired.y + size.h + padding * 2) };
}

/**
 * Solves a semantic PlacementSpec against current board elements and viewport.
 */
export function solvePlacement(
  spec: PlacementSpec,
  size: { w: number; h: number },
  elements: BoardElement[],
  viewport: Rect,
  ignoreIds: Set<string> = new Set()
): { x: number; y: number } {
  const solidObstacles = elements
    .filter((el) => el.type !== "frame" && el.type !== "arrow" && el.type !== "line" && el.type !== "annotation" as string && !ignoreIds.has(el.id))
    .map(elementToRect);

  if (spec.strategy === "absolute" && spec.x !== undefined && spec.y !== undefined) {
    return resolveNonOverlappingPosition({ x: spec.x, y: spec.y }, size, solidObstacles, 12);
  }

  if (spec.strategy === "relative" && spec.anchorId) {
    const anchor = elements.find((el) => el.id === spec.anchorId);
    if (anchor) {
      const gap = spec.gap ?? 56;
      const dir = spec.direction ?? "right";
      let desired: { x: number; y: number };
      switch (dir) {
        case "right":
          desired = { x: anchor.x + anchor.w + gap, y: anchor.y + (anchor.h - size.h) / 2 };
          break;
        case "left":
          desired = { x: anchor.x - size.w - gap, y: anchor.y + (anchor.h - size.h) / 2 };
          break;
        case "above":
          desired = { x: anchor.x + (anchor.w - size.w) / 2, y: anchor.y - size.h - gap };
          break;
        case "below":
          desired = { x: anchor.x + (anchor.w - size.w) / 2, y: anchor.y + anchor.h + gap };
          break;
        case "inside":
          desired = { x: anchor.x + 28, y: anchor.y + 44 };
          return { x: Math.round(desired.x), y: Math.round(desired.y) };
        case "beside_cluster": {
          const cluster = elements.filter(
            (el) => el.parentFrameId && el.parentFrameId === anchor.parentFrameId && el.type !== "frame"
          );
          const bounds = cluster.length > 0 ? unionRects(cluster.map(elementToRect)) : elementToRect(anchor);
          desired = { x: bounds.x + bounds.w + gap * 1.4, y: bounds.y };
          break;
        }
      }
      return resolveNonOverlappingPosition(desired, size, solidObstacles, 24);
    }
  }

  // open_viewport: place cleanly in the right-center / center breathing space of the viewport
  const preferredCenter = {
    x: viewport.x + viewport.w * 0.56 - size.w / 2,
    y: viewport.y + viewport.h * 0.42 - size.h / 2
  };
  return resolveNonOverlappingPosition(preferredCenter, size, solidObstacles, 32);
}

export function computeFrameBounds(elements: BoardElement[], padding = 36, titleSpace = 38): Rect {
  const inner = unionRects(elements.map(elementToRect));
  return {
    x: Math.round(inner.x - padding),
    y: Math.round(inner.y - padding - titleSpace),
    w: Math.round(inner.w + padding * 2),
    h: Math.round(inner.h + padding * 2 + titleSpace)
  };
}

export type PortSide = "top" | "right" | "bottom" | "left";

export function getPortPoint(el: Rect, side: PortSide): Point {
  switch (side) {
    case "top":
      return { x: el.x + el.w / 2, y: el.y };
    case "right":
      return { x: el.x + el.w, y: el.y + el.h / 2 };
    case "bottom":
      return { x: el.x + el.w / 2, y: el.y + el.h };
    case "left":
      return { x: el.x, y: el.y + el.h / 2 };
  }
}

export function pickBestPorts(
  from: Rect,
  to: Rect,
  fromPref: "auto" | PortSide = "auto",
  toPref: "auto" | PortSide = "auto"
): { fromSide: PortSide; toSide: PortSide; start: Point; end: Point } {
  const fc = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const tc = { x: to.x + to.w / 2, y: to.y + to.h / 2 };
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;

  const autoFrom: PortSide =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  const autoTo: PortSide =
    Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";

  const fromSide = fromPref === "auto" ? autoFrom : fromPref;
  const toSide = toPref === "auto" ? autoTo : toPref;
  return {
    fromSide,
    toSide,
    start: getPortPoint(from, fromSide),
    end: getPortPoint(to, toSide)
  };
}

/**
 * Generates clean routed polyline waypoints between two rects, bowing around direct intermediate boxes.
 */
export function routeSmartConnector(
  from: Rect,
  to: Rect,
  obstacles: Rect[] = [],
  fromPref: "auto" | PortSide = "auto",
  toPref: "auto" | PortSide = "auto"
): Point[] {
  const { fromSide, toSide, start, end } = pickBestPorts(from, to, fromPref, toPref);

  // Simple obstacle check: does straight line segment intersect any other rect?
  const blocked = obstacles.some((obs) => segmentIntersectsRect(start, end, obs, 10));
  if (!blocked) {
    return [start, end];
  }

  // Orthogonal elbow fallback routing clear of obstacles
  const isHorizontalExit = fromSide === "left" || fromSide === "right";
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;

  const candidates: Point[][] = isHorizontalExit
    ? [
        [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end],
        [
          start,
          { x: start.x + (fromSide === "right" ? 36 : -36), y: start.y },
          {
            x: start.x + (fromSide === "right" ? 36 : -36),
            y: Math.min(from.y, to.y) - 42
          },
          {
            x: end.x + (toSide === "left" ? -36 : 36),
            y: Math.min(from.y, to.y) - 42
          },
          { x: end.x + (toSide === "left" ? -36 : 36), y: end.y },
          end
        ]
      ]
    : [
        [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end],
        [
          start,
          { x: start.x, y: start.y + (fromSide === "bottom" ? 36 : -36) },
          {
            x: Math.max(from.x + from.w, to.x + to.w) + 42,
            y: start.y + (fromSide === "bottom" ? 36 : -36)
          },
          {
            x: Math.max(from.x + from.w, to.x + to.w) + 42,
            y: end.y + (toSide === "top" ? -36 : 36)
          },
          { x: end.x, y: end.y + (toSide === "top" ? -36 : 36) },
          end
        ]
      ];

  for (const path of candidates) {
    let clear = true;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i]!;
      const b = path[i + 1]!;
      if (obstacles.some((o) => segmentIntersectsRect(a, b, o, 6))) {
        clear = false;
        break;
      }
    }
    if (clear) return path;
  }
  return candidates[1] ?? [start, end];
}

function segmentIntersectsRect(a: Point, b: Point, r: Rect, pad: number): boolean {
  const rx1 = r.x - pad;
  const ry1 = r.y - pad;
  const rx2 = r.x + r.w + pad;
  const ry2 = r.y + r.h + pad;

  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (maxX < rx1 || minX > rx2 || maxY < ry1 || minY > ry2) return false;

  // Check sample steps along segment (fast and exact enough for UI hit/routing)
  const steps = 12;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    if (px >= rx1 && px <= rx2 && py >= ry1 && py <= ry2) return true;
  }
  return false;
}

/**
 * Computes camera viewport center and zoom to comfortably fit a set of rects.
 */
export function computeCameraFit(
  rects: Rect[],
  viewportSize: { w: number; h: number },
  padding = 96,
  maxZoom = 1.35
): { x: number; y: number; zoom: number } {
  if (rects.length === 0) return { x: 0, y: 0, zoom: 1 };
  const bounds = unionRects(rects);
  const usableW = Math.max(120, viewportSize.w - padding * 2);
  const usableH = Math.max(120, viewportSize.h - padding * 2);
  const zoom = Math.max(0.2, Math.min(maxZoom, Math.min(usableW / Math.max(1, bounds.w), usableH / Math.max(1, bounds.h))));
  return {
    x: bounds.x + bounds.w / 2 - viewportSize.w / (2 * zoom),
    y: bounds.y + bounds.h / 2 - viewportSize.h / (2 * zoom),
    zoom
  };
}
