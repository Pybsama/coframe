import type { BoardElement, Point } from "@inkpair/schema";

export interface AnimatedStroke {
  id: string;
  element: BoardElement;
  turnEpoch: number;
  startedAt: number;
  durationMs: number;
  progress: number; // 0..1
  cancelling: boolean;
  settled?: boolean;
  fadeOpacity: number;
  actorPeerId?: string;
  perimeter: Point[];
  /** Optional ordered world-space polylines for progressive SVG sketch reveals */
  svgPaths?: Point[][];
  onComplete: () => void;
}

export interface MoveAnimation {
  id: string;
  element: BoardElement;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startedAt: number;
  durationMs: number;
  progress: number; // 0..1
  actorPeerId?: string;
  onComplete: () => void;
}

export interface LaserTrail {
  id: string;
  points: Point[];
  color: string;
  startedAt: number;
  durationMs: number;
}

export interface HighlightRing {
  id: string;
  x: number;
  y: number;
  rx: number;
  ry: number;
  color: string;
  label?: string;
  startedAt: number;
  durationMs: number;
}

export interface EmphasisMark {
  id: string;
  kind: "circle" | "underline" | "check" | "cross" | "highlight" | "hint" | "point";
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  label?: string;
  startedAt: number;
  durationMs: number;
}

export interface EdgeWalk {
  id: string;
  points: Point[];
  color: string;
  label?: string;
  startedAt: number;
  durationMs: number;
}

export interface SpotlightState {
  targetIds: Set<string>;
  color: string;
  label?: string;
  startedAt: number;
  durationMs: number;
}

export type CursorActivity = "idle" | "listening" | "thinking" | "speaking" | "drawing";

export interface LiveCursor {
  peerId: string;
  displayName: string;
  kind: "human" | "ai" | "external_agent";
  color: string;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  penDown: boolean;
  activity?: CursorActivity;
  audioLevel?: number;
  trail?: Array<{ x: number; y: number; at: number }>;
  statusLabel?: string;
  updatedAt: number;
  /** Optional quadratic Bezier flight state for organic curved hand travel */
  arcFromX?: number;
  arcFromY?: number;
  arcCtrlX?: number;
  arcCtrlY?: number;
  arcStartedAt?: number;
  arcDurationMs?: number;
}

/**
 * Estimates natural human drawing duration scaled by shape perimeter (Fitts-like cadence):
 * tiny labels sweep briskly (~300ms), cards feel deliberate (~500–700ms), large frames sweep purposefully (~850–1050ms).
 */
function safeDuration(v: number | undefined, min: number, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.max(min, v) : fallback;
}

export function estimateNaturalDrawDuration(el: Pick<BoardElement, "type" | "w" | "h" | "points">, hintMs?: number): number {
  const safeHint = typeof hintMs === "number" && Number.isFinite(hintMs) && hintMs > 0 ? hintMs : undefined;
  let length = 0;
  if ((el.type === "arrow" || el.type === "line" || el.type === "freehand") && el.points && el.points.length >= 2) {
    for (let i = 0; i < el.points.length - 1; i++) {
      length += Math.hypot(el.points[i + 1]!.x - el.points[i]!.x, el.points[i + 1]!.y - el.points[i]!.y);
    }
    const natural = Math.round(Math.max(190, Math.min(540, 140 + (Number.isFinite(length) ? length : 0) * 0.44)));
    return safeHint ? Math.round((natural + safeHint) * 0.5) : natural;
  }
  if (el.type === "text") {
    const w = Number.isFinite(el.w) ? el.w : 120;
    return Math.round(Math.max(170, Math.min(360, 130 + w * 0.6)));
  }
  const w = Number.isFinite(el.w) ? el.w : 160;
  const h = Number.isFinite(el.h) ? el.h : 80;
  length = el.type === "ellipse" ? Math.PI * (w + h) * 0.5 : 2 * (w + h);
  const minMs = el.type === "frame" ? 440 : 240;
  const maxMs = el.type === "frame" ? 780 : 620;
  const natural = Math.round(Math.max(minMs, Math.min(maxMs, 175 + length * 0.3)));
  return safeHint ? Math.round(natural * 0.72 + safeHint * 0.28) : natural;
}

/** Smooth human-like ease-out curve for natural drawing cadence */
export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

export function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Subtle deterministic pseudo-random wobble seeded by element.seed */
function seededJitter(seed: number, idx: number, amp = 1.2): number {
  const s = Math.sin(seed * 0.13 + idx * 12.9898) * 43758.5453;
  return ((s - Math.floor(s)) - 0.5) * 2 * amp;
}

/**
 * Generates the ordered drawing perimeter polyline for any BoardElement so BOTH
 * progressive stroke rendering and AI pen-cursor tracking share identical coordinates.
 */
export function computePerimeterPolyline(el: BoardElement): Point[] {
  if ((el.type === "arrow" || el.type === "line" || el.type === "freehand") && el.points && el.points.length >= 2) {
    return el.points;
  }

  const jitter = el.style === "sketchy" && el.type !== "code_block" && el.type !== "frame" ? 1.1 : 0;

  if (el.type === "ellipse") {
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    const rx = el.w / 2;
    const ry = el.h / 2;
    const steps = 44;
    const pts: Point[] = [];
    for (let i = 0; i <= steps; i++) {
      // Start near upper-left (~-135deg) for a natural hand-drawn circle sweep
      const ang = -Math.PI * 0.75 + (i / steps) * Math.PI * 2;
      const j = jitter ? seededJitter(el.seed, i, jitter * 0.8) : 0;
      pts.push({ x: cx + Math.cos(ang) * (rx + j), y: cy + Math.sin(ang) * (ry + j) });
    }
    return pts;
  }

  if (el.type === "diamond") {
    const corners: Point[] = [
      { x: el.x + el.w / 2, y: el.y },
      { x: el.x + el.w, y: el.y + el.h / 2 },
      { x: el.x + el.w / 2, y: el.y + el.h },
      { x: el.x, y: el.y + el.h / 2 },
      { x: el.x + el.w / 2, y: el.y }
    ];
    return subdivideWithJitter(corners, el.seed, jitter, 4);
  }

  if (el.type === "text") {
    // Text sweeps gently across its baseline left -> right
    return [
      { x: el.x, y: el.y + el.h * 0.5 },
      { x: el.x + el.w, y: el.y + el.h * 0.5 }
    ];
  }

  // rect / sticky / code_block / frame / subboard_portal / math / image
  const r = el.type === "frame" ? 12 : el.type === "sticky" ? 6 : 8;
  const x = el.x;
  const y = el.y;
  const w = el.w;
  const h = el.h;
  const corners: Point[] = [
    { x: x + r, y },
    { x: x + w - r, y },
    { x: x + w, y: y + r },
    { x: x + w, y: y + h - r },
    { x: x + w - r, y: y + h },
    { x: x + r, y: y + h },
    { x, y: y + h - r },
    { x, y: y + r },
    { x: x + r, y }
  ];
  return subdivideWithJitter(corners, el.seed, jitter, 3);
}

function subdivideWithJitter(corners: Point[], seed: number, jitter: number, stepsPerEdge: number): Point[] {
  if (jitter === 0) return corners;
  const out: Point[] = [];
  let idx = 0;
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i]!;
    const b = corners[i + 1]!;
    for (let s = 0; s < stepsPerEdge; s++) {
      const t = s / stepsPerEdge;
      out.push({
        x: a.x + (b.x - a.x) * t + seededJitter(seed, idx++, jitter),
        y: a.y + (b.y - a.y) * t + seededJitter(seed, idx++, jitter)
      });
    }
  }
  out.push(corners[corners.length - 1]!);
  return out;
}

/**
 * Slices a polyline to `progress` (0..1) by arc length and returns the exact moving pen tip.
 */
export function computePolylineTip(points: Point[], progress: number): { partial: Point[]; tip: Point } {
  if (points.length === 0) return { partial: [], tip: { x: 0, y: 0 } };
  if (points.length === 1) return { partial: [points[0]!], tip: points[0]! };
  const clamped = Math.max(0, Math.min(1, progress));
  if (clamped >= 1) return { partial: points, tip: points[points.length - 1]! };

  let total = 0;
  const segs: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const d = Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
    segs.push(d);
    total += d;
  }
  const target = total * clamped;
  const partial: Point[] = [points[0]!];
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const len = segs[i]!;
    if (acc + len >= target) {
      const rem = len > 0 ? (target - acc) / len : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      const tip = { x: a.x + (b.x - a.x) * rem, y: a.y + (b.y - a.y) * rem };
      partial.push(tip);
      return { partial, tip };
    }
    acc += len;
    partial.push(points[i + 1]!);
  }
  return { partial, tip: partial[partial.length - 1]! };
}

/**
 * Slices a sequence of ordered polylines (e.g., extracted SVG illustration paths) to `progress` (0..1)
 * by total arc length, returning completed paths, the active partial path, and the exact pen tip.
 */
export function computeMultiPathTip(
  paths: Point[][],
  progress: number
): { completed: Point[][]; currentPartial: Point[]; tip: Point } {
  const valid = paths.filter((p) => p.length >= 2);
  if (valid.length === 0) {
    return { completed: [], currentPartial: [], tip: { x: 0, y: 0 } };
  }
  const clamped = Math.max(0, Math.min(1, progress));
  const lengths = valid.map((pts) => {
    let sum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      sum += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    }
    return Math.max(1, sum);
  });
  const total = lengths.reduce((a, b) => a + b, 0);
  if (clamped >= 1) {
    const lastPath = valid[valid.length - 1]!;
    return { completed: valid, currentPartial: [], tip: lastPath[lastPath.length - 1]! };
  }
  const target = total * clamped;
  const completed: Point[][] = [];
  let acc = 0;
  for (let i = 0; i < valid.length; i++) {
    const len = lengths[i]!;
    if (acc + len >= target) {
      const localT = len > 0 ? (target - acc) / len : 1;
      const { partial, tip } = computePolylineTip(valid[i]!, localT);
      return { completed, currentPartial: partial, tip };
    }
    completed.push(valid[i]!);
    acc += len;
  }
  const lastPath = valid[valid.length - 1]!;
  return { completed, currentPartial: [], tip: lastPath[lastPath.length - 1]! };
}

/**
 * Estimates the moving pen tip while writing text inside an element during the text-reveal phase,
 * sweeping left-to-right across lines with a subtle natural handwriting vertical oscillation.
 */
export function computeWritingTip(el: BoardElement, textT: number): Point {
  const t = Math.max(0, Math.min(1, textT));
  const text = (el.text ?? "").trim();
  const wobble = Math.sin(t * Math.PI * 16 + el.seed * 0.3) * 2.1;

  if (el.type === "frame") {
    const span = Math.min(Math.max(48, text.length * 7.5), Math.max(48, el.w - 28));
    return { x: el.x + 14 + span * t, y: el.y + 18 + wobble * 0.6 };
  }

  if (el.type === "math") {
    const padX = Math.max(18, el.w * 0.14);
    const span = Math.max(24, el.w - padX * 2);
    return { x: el.x + padX + span * t, y: el.y + el.h * 0.5 + 6 + wobble };
  }

  if (el.type === "code_block") {
    const rawLines = text.split(/\r?\n/).filter(Boolean);
    const lineCount = Math.max(1, Math.min(rawLines.length, Math.max(1, Math.floor((el.h - 44) / 19))));
    const scaled = t * lineCount;
    const lineIdx = Math.min(lineCount - 1, Math.floor(scaled));
    const lineT = Math.min(1, scaled - lineIdx);
    const lineLen = (rawLines[lineIdx]?.length ?? 16) * 7.4;
    const maxLineW = Math.max(24, el.w - 28);
    return {
      x: el.x + 14 + Math.min(maxLineW, lineLen) * lineT,
      y: el.y + 40 + lineIdx * 19 + wobble * 0.5
    };
  }

  if (el.type === "text") {
    const lines = Math.max(1, Math.min(4, Math.ceil((text.length * (el.fontSize * 0.54)) / Math.max(60, el.w - 8))));
    const scaled = t * lines;
    const lineIdx = Math.min(lines - 1, Math.floor(scaled));
    const lineT = Math.min(1, scaled - lineIdx);
    const lineH = el.fontSize * 1.3;
    const startY = el.y + Math.max(el.fontSize * 0.7, (el.h - lines * lineH) / 2 + lineH * 0.5);
    return {
      x: el.x + 4 + Math.max(20, el.w - 8) * lineT,
      y: startY + lineIdx * lineH + wobble
    };
  }

  // Cards, stickies, diamonds, ellipses, tables
  const innerW = Math.max(28, el.w - 28);
  const estLines = Math.max(1, Math.min(4, Math.ceil((text.length * 7.5) / innerW)));
  const scaled = t * estLines;
  const lineIdx = Math.min(estLines - 1, Math.floor(scaled));
  const lineT = Math.min(1, scaled - lineIdx);
  const lineH = Math.min(20, Math.max(14, (el.h - 24) / Math.max(1, estLines)));
  const blockH = estLines * lineH;
  const topY = el.y + Math.max(18, (el.h - blockH) / 2 + lineH * 0.55);
  return {
    x: el.x + 14 + innerW * 0.88 * lineT,
    y: topY + lineIdx * lineH + wobble
  };
}

export class AnimationController {
  readonly strokes: AnimatedStroke[] = [];
  readonly moves: MoveAnimation[] = [];
  readonly lasers: LaserTrail[] = [];
  readonly rings: HighlightRing[] = [];
  readonly emphasisMarks: EmphasisMark[] = [];
  readonly edgeWalks: EdgeWalk[] = [];
  readonly cursors = new Map<string, LiveCursor>();
  spotlight: SpotlightState | null = null;
  activePenSpeed = 0;
  activePenDown = false;

  addStroke(
    element: BoardElement,
    turnEpoch: number,
    durationMs: number,
    onComplete: () => void,
    actorPeerId?: string,
    now = performance.now(),
    svgPaths?: Point[][]
  ): AnimatedStroke {
    const perimeter = computePerimeterPolyline(element);
    const stroke: AnimatedStroke = {
      id: element.id,
      element,
      turnEpoch,
      startedAt: now,
      durationMs: safeDuration(durationMs, 120, 320),
      progress: 0,
      cancelling: false,
      fadeOpacity: 1,
      actorPeerId,
      perimeter,
      svgPaths: svgPaths && svgPaths.length > 0 ? svgPaths : undefined,
      onComplete
    };
    this.strokes.push(stroke);
    return stroke;
  }

  addMove(
    element: BoardElement,
    toX: number,
    toY: number,
    durationMs: number,
    onComplete: () => void,
    actorPeerId?: string,
    now = performance.now()
  ): MoveAnimation {
    // Replace any existing in-flight move for the same element
    const existingIdx = this.moves.findIndex((m) => m.id === element.id);
    if (existingIdx !== -1) {
      const old = this.moves.splice(existingIdx, 1)[0]!;
      old.onComplete();
    }
    const move: MoveAnimation = {
      id: element.id,
      element,
      fromX: element.x,
      fromY: element.y,
      toX,
      toY,
      startedAt: now,
      durationMs: safeDuration(durationMs, 180, 360),
      progress: 0,
      actorPeerId,
      onComplete
    };
    this.moves.push(move);
    return move;
  }

  isElementMoving(id: string): boolean {
    return this.moves.some((m) => m.id === id);
  }

  addLaser(points: Point[], color: string, durationMs = 1600, now = performance.now()): void {
    if (points.length < 2) return;
    this.lasers.push({
      id: `laser_${Math.random().toString(36).slice(2, 8)}`,
      points,
      color,
      startedAt: now,
      durationMs: safeDuration(durationMs, 120, 1600)
    });
  }

  addRing(
    x: number,
    y: number,
    rx: number,
    ry: number,
    color: string,
    durationMs = 2400,
    label?: string,
    now = performance.now()
  ): void {
    this.rings.push({
      id: `ring_${Math.random().toString(36).slice(2, 8)}`,
      x,
      y,
      rx,
      ry,
      color,
      label,
      startedAt: now,
      durationMs: safeDuration(durationMs, 120, 2400)
    });
  }

  addEmphasis(
    kind: EmphasisMark["kind"],
    rect: { x: number; y: number; w: number; h: number },
    color: string,
    durationMs = 2600,
    label?: string,
    now = performance.now()
  ): void {
    this.emphasisMarks.push({
      id: `em_${Math.random().toString(36).slice(2, 8)}`,
      kind,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      color,
      label,
      startedAt: now,
      durationMs: safeDuration(durationMs, 120, 2600)
    });
  }

  addEdgeWalk(
    points: Point[],
    color: string,
    durationMs = 1800,
    label?: string,
    now = performance.now()
  ): void {
    if (points.length < 2) return;
    this.edgeWalks.push({
      id: `walk_${Math.random().toString(36).slice(2, 8)}`,
      points,
      color,
      label,
      startedAt: now,
      durationMs: safeDuration(durationMs, 400, 1800)
    });
  }

  setSpotlight(
    targetIds: string[],
    color = "#00696D",
    durationMs = 3400,
    label?: string,
    now = performance.now()
  ): void {
    if (targetIds.length === 0) {
      this.spotlight = null;
      return;
    }
    this.spotlight = {
      targetIds: new Set(targetIds),
      color,
      label,
      startedAt: now,
      durationMs: safeDuration(durationMs, 600, 3400)
    };
  }

  clearSpotlight(): void {
    this.spotlight = null;
  }

  setCursorActivity(
    peerId: string,
    activity: CursorActivity,
    statusLabel?: string,
    audioLevel?: number
  ): void {
    const cur = this.cursors.get(peerId);
    if (!cur) return;
    cur.activity = activity;
    if (statusLabel !== undefined) cur.statusLabel = statusLabel;
    if (audioLevel !== undefined) cur.audioLevel = audioLevel;
  }

  moveCursor(
    peerId: string,
    displayName: string,
    kind: "human" | "ai" | "external_agent",
    color: string,
    targetX: number,
    targetY: number,
    statusLabel?: string,
    now = Date.now()
  ): void {
    const existing = this.cursors.get(peerId);
    if (existing) {
      const dist = Math.hypot(targetX - existing.x, targetY - existing.y);
      // Use a natural curved wrist arc for longer pen-up travels instead of a robotic straight line
      if (!existing.penDown && dist > 75) {
        const midX = (existing.x + targetX) * 0.5;
        const midY = (existing.y + targetY) * 0.5;
        const dx = targetX - existing.x;
        const dy = targetY - existing.y;
        const perpLen = Math.max(1, Math.hypot(dx, dy));
        // Gentle bow perpendicular to travel (bias slightly upward like a human wrist lift)
        const bow = Math.min(54, dist * 0.16);
        let nx = -dy / perpLen;
        let ny = dx / perpLen;
        if (ny > 0.25) {
          nx = -nx;
          ny = -ny;
        }
        existing.arcFromX = existing.x;
        existing.arcFromY = existing.y;
        existing.arcCtrlX = midX + nx * bow;
        existing.arcCtrlY = midY + ny * bow;
        existing.arcStartedAt = typeof performance !== "undefined" ? performance.now() : now;
        existing.arcDurationMs = Math.round(Math.min(340, Math.max(140, dist * 0.42)));
      } else if (dist <= 75) {
        existing.arcStartedAt = undefined;
        existing.arcDurationMs = undefined;
      }
      existing.targetX = targetX;
      existing.targetY = targetY;
      existing.statusLabel = statusLabel;
      existing.updatedAt = now;
      existing.color = color;
    } else {
      // Enter smoothly from slightly above-left instead of popping in abruptly
      this.cursors.set(peerId, {
        peerId,
        displayName,
        kind,
        color,
        x: targetX - 48,
        y: targetY - 36,
        targetX,
        targetY,
        penDown: false,
        statusLabel,
        updatedAt: now
      });
    }
  }

  removeCursor(peerId: string): void {
    this.cursors.delete(peerId);
  }

  /**
   * Epoch barge-in cancellation:
   * - If stroke >= 40% complete, snap-complete cleanly into Yjs.
   * - Otherwise mark cancelling and fade out smoothly over ~120ms, STILL invoking `onComplete()`
   *   once faded so callers awaiting the stroke (e.g. ActionQueue.drawChain) NEVER deadlock!
   */
  cancelEpoch(turnEpoch: number, commitPartial: (el: BoardElement) => void): void {
    for (const s of this.strokes) {
      if (s.turnEpoch <= turnEpoch && !s.cancelling) {
        if (s.progress >= 0.4) {
          s.progress = 1;
          commitPartial(s.element);
          s.cancelling = true;
          s.fadeOpacity = 0;
          if (!s.settled) {
            s.settled = true;
            s.onComplete();
          }
        } else {
          s.cancelling = true;
        }
      }
    }
    for (const c of this.cursors.values()) {
      c.penDown = false;
      c.arcStartedAt = undefined;
      c.arcDurationMs = undefined;
      if (
        c.statusLabel === "Drawing" ||
        c.statusLabel === "Connecting" ||
        c.statusLabel === "Writing" ||
        c.statusLabel === "Sketching" ||
        c.statusLabel === "Moving"
      ) {
        c.statusLabel = undefined;
      }
    }
  }

  hasActiveAnimations(): boolean {
    return (
      this.strokes.length > 0 ||
      this.moves.length > 0 ||
      this.lasers.length > 0 ||
      this.rings.length > 0 ||
      this.emphasisMarks.length > 0 ||
      this.edgeWalks.length > 0 ||
      this.spotlight !== null ||
      this.hasSpeakingOrThinkingCursor() ||
      this.hasMovingCursor()
    );
  }

  private hasSpeakingOrThinkingCursor(): boolean {
    for (const c of this.cursors.values()) {
      if (c.activity === "speaking" || c.activity === "thinking" || c.activity === "listening") return true;
      if (c.trail && c.trail.length > 0) return true;
    }
    return false;
  }

  private hasMovingCursor(): boolean {
    for (const c of this.cursors.values()) {
      if (c.arcStartedAt !== undefined) return true;
      if (Math.hypot(c.targetX - c.x, c.targetY - c.y) > 0.5) return true;
    }
    return false;
  }

  tick(now = performance.now(), dtMs = 16): void {
    const activeDrawingPeers = new Set<string>();
    let maxSpeed = 0;
    let anyPenDown = false;

    // Advance strokes and lock pen cursor directly to active stroke tip or writing tip!
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i]!;
      if (s.cancelling) {
        s.fadeOpacity -= dtMs / 120;
        if (s.fadeOpacity <= 0) {
          this.strokes.splice(i, 1);
          // ALWAYS settle the completion callback so drawChain never deadlocks on cancelled strokes!
          if (!s.settled) {
            s.settled = true;
            s.onComplete();
          }
        }
        continue;
      }
      const raw = (now - s.startedAt) / s.durationMs;
      s.progress = Math.min(1, raw);

      if (s.actorPeerId && (s.perimeter.length >= 2 || (s.svgPaths && s.svgPaths.length > 0))) {
        const cur = this.cursors.get(s.actorPeerId);
        if (cur) {
          activeDrawingPeers.add(s.actorPeerId);
          cur.arcStartedAt = undefined;
          cur.arcDurationMs = undefined;

          const isSvgSketch = Boolean(s.svgPaths && s.svgPaths.length > 0);
          const isLineLike = s.element.type === "arrow" || s.element.type === "line" || s.element.type === "freehand";
          const isTextOnly = s.element.type === "text";
          const hasText = Boolean(s.element.text && s.element.text.trim().length > 0);

          let tip: Point | null = null;
          let followAlpha = 0.72;

          if (isSvgSketch) {
            const sketchT = easeInOutCubic(Math.min(1, s.progress / 0.86));
            cur.penDown = s.progress < 0.88;
            cur.statusLabel = "Sketching";
            if (cur.penDown) {
              tip = computeMultiPathTip(s.svgPaths!, sketchT).tip;
              followAlpha = 0.78;
            }
          } else if (isLineLike) {
            const outlineT = easeOutCubic(Math.min(1, s.progress / 0.88));
            cur.penDown = s.progress < 0.9;
            cur.statusLabel = "Connecting";
            if (cur.penDown) {
              tip = computePolylineTip(s.perimeter, outlineT).tip;
            }
          } else if (isTextOnly) {
            const textT = easeOutCubic(Math.min(1, s.progress / 0.92));
            cur.penDown = s.progress < 0.92;
            cur.statusLabel = "Writing";
            if (cur.penDown) {
              tip = computeWritingTip(s.element, textT);
              followAlpha = 0.62;
            }
          } else if (s.progress < 0.66) {
            // Outline drawing phase
            const outlineT = easeInOutCubic(Math.min(1, s.progress / 0.66));
            cur.penDown = true;
            cur.statusLabel = "Drawing";
            tip = computePolylineTip(s.perimeter, outlineT).tip;
          } else if (hasText && s.progress < 0.94) {
            // Writing phase: cursor sweeps inside the shape across the label lines!
            const textT = Math.max(0, Math.min(1, (s.progress - 0.62) / 0.32));
            cur.penDown = true;
            cur.statusLabel = "Writing";
            tip = computeWritingTip(s.element, textT);
            followAlpha = 0.56;
          } else {
            cur.penDown = false;
            cur.statusLabel = hasText ? "Writing" : "Drawing";
          }

          if (cur.penDown && tip) {
            anyPenDown = true;
            cur.activity = "drawing";
            const prevX = cur.x;
            const prevY = cur.y;
            cur.targetX = tip.x;
            cur.targetY = tip.y;
            cur.x += (tip.x - cur.x) * followAlpha;
            cur.y += (tip.y - cur.y) * followAlpha;
            const stepDist = Math.hypot(cur.x - prevX, cur.y - prevY);
            maxSpeed = Math.max(maxSpeed, (stepDist / Math.max(1, dtMs)) * 1000);
            if (!cur.trail) cur.trail = [];
            cur.trail.push({ x: cur.x, y: cur.y, at: now });
            if (cur.trail.length > 18) cur.trail.shift();
          } else {
            // Gently glide clear of text while final ink settles
            cur.targetX = s.element.x + s.element.w + 14;
            cur.targetY = s.element.y + s.element.h + 10;
          }
        }
      }

      if (raw >= 1) {
        s.progress = 1;
        this.strokes.splice(i, 1);
        if (!s.settled) {
          s.settled = true;
          s.onComplete();
        }
      }
    }

    // Advance smooth element moves (zero-teleport AI drags)
    for (let i = this.moves.length - 1; i >= 0; i--) {
      const m = this.moves[i]!;
      const raw = (now - m.startedAt) / m.durationMs;
      m.progress = Math.min(1, raw);
      const eased = easeInOutCubic(m.progress);
      const curX = m.fromX + (m.toX - m.fromX) * eased;
      const curY = m.fromY + (m.toY - m.fromY) * eased;

      if (m.actorPeerId) {
        const cur = this.cursors.get(m.actorPeerId);
        if (cur) {
          activeDrawingPeers.add(m.actorPeerId);
          cur.arcStartedAt = undefined;
          cur.arcDurationMs = undefined;
          cur.penDown = false;
          cur.activity = "drawing";
          cur.statusLabel = "Moving";
          cur.targetX = curX + m.element.w * 0.5;
          cur.targetY = curY + Math.min(22, m.element.h * 0.25);
          cur.x += (cur.targetX - cur.x) * 0.65;
          cur.y += (cur.targetY - cur.y) * 0.65;
        }
      }

      if (raw >= 1) {
        m.progress = 1;
        this.moves.splice(i, 1);
        m.onComplete();
      }
    }

    this.activePenSpeed = maxSpeed;
    this.activePenDown = anyPenDown;

    // Expire lasers
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i]!;
      if (now - l.startedAt >= l.durationMs) this.lasers.splice(i, 1);
    }

    // Expire rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]!;
      if (now - r.startedAt >= r.durationMs) this.rings.splice(i, 1);
    }

    // Expire emphasis marks
    for (let i = this.emphasisMarks.length - 1; i >= 0; i--) {
      const m = this.emphasisMarks[i]!;
      if (now - m.startedAt >= m.durationMs) this.emphasisMarks.splice(i, 1);
    }

    // Expire edge walks
    for (let i = this.edgeWalks.length - 1; i >= 0; i--) {
      const w = this.edgeWalks[i]!;
      if (now - w.startedAt >= w.durationMs) this.edgeWalks.splice(i, 1);
    }

    // Expire spotlight
    if (this.spotlight && now - this.spotlight.startedAt >= this.spotlight.durationMs) {
      this.spotlight = null;
    }

    // Glide non-drawing cursors smoothly with curved Bezier arcs, organic deceleration & thinking drift
    const factor = 1 - Math.exp(-dtMs / 68);
    for (const c of this.cursors.values()) {
      if (c.trail && c.trail.length > 0) {
        c.trail = c.trail.filter((pt) => now - pt.at < 260);
      }
      if (!activeDrawingPeers.has(c.peerId)) {
        c.penDown = false;
        if (
          c.arcStartedAt !== undefined &&
          c.arcDurationMs !== undefined &&
          c.arcFromX !== undefined &&
          c.arcFromY !== undefined &&
          c.arcCtrlX !== undefined &&
          c.arcCtrlY !== undefined
        ) {
          const arcRaw = (now - c.arcStartedAt) / c.arcDurationMs;
          if (arcRaw >= 1) {
            c.x = c.targetX;
            c.y = c.targetY;
            c.arcStartedAt = undefined;
            c.arcDurationMs = undefined;
          } else {
            const t = easeInOutCubic(Math.max(0, arcRaw));
            const inv = 1 - t;
            c.x = inv * inv * c.arcFromX + 2 * inv * t * c.arcCtrlX + t * t * c.targetX;
            c.y = inv * inv * c.arcFromY + 2 * inv * t * c.arcCtrlY + t * t * c.targetY;
          }
        } else {
          // Subtle living hover drift while AI is thinking
          const driftX = c.activity === "thinking" ? Math.sin(now * 0.0022) * 3.5 : 0;
          const driftY = c.activity === "thinking" ? Math.cos(now * 0.0031) * 2.4 : 0;
          c.x += (c.targetX + driftX - c.x) * factor;
          c.y += (c.targetY + driftY - c.y) * factor;
        }
      } else if (!c.penDown) {
        c.x += (c.targetX - c.x) * factor;
        c.y += (c.targetY - c.y) * factor;
      }
    }
  }
}
