import type { BoardElement, Point } from "@coframe/schema";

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
}

/**
 * Estimates natural human drawing duration scaled by shape perimeter (Fitts-like cadence):
 * tiny labels sweep briskly (~300ms), cards feel deliberate (~500–700ms), large frames sweep purposefully (~850–1050ms).
 */
export function estimateNaturalDrawDuration(el: Pick<BoardElement, "type" | "w" | "h" | "points">, hintMs?: number): number {
  let length = 0;
  if ((el.type === "arrow" || el.type === "line" || el.type === "freehand") && el.points && el.points.length >= 2) {
    for (let i = 0; i < el.points.length - 1; i++) {
      length += Math.hypot(el.points[i + 1]!.x - el.points[i]!.x, el.points[i + 1]!.y - el.points[i]!.y);
    }
    const natural = Math.round(Math.max(280, Math.min(820, 200 + length * 0.62)));
    return hintMs ? Math.round((natural + hintMs) * 0.5) : natural;
  }
  if (el.type === "text") {
    return Math.round(Math.max(240, Math.min(520, 180 + el.w * 0.85)));
  }
  length = el.type === "ellipse" ? Math.PI * (el.w + el.h) * 0.5 : 2 * (el.w + el.h);
  const minMs = el.type === "frame" ? 640 : 340;
  const maxMs = el.type === "frame" ? 1100 : 880;
  const natural = Math.round(Math.max(minMs, Math.min(maxMs, 240 + length * 0.42)));
  return hintMs ? Math.round(natural * 0.72 + hintMs * 0.28) : natural;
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

export class AnimationController {
  readonly strokes: AnimatedStroke[] = [];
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
    now = performance.now()
  ): AnimatedStroke {
    const perimeter = computePerimeterPolyline(element);
    const stroke: AnimatedStroke = {
      id: element.id,
      element,
      turnEpoch,
      startedAt: now,
      durationMs: Math.max(120, durationMs),
      progress: 0,
      cancelling: false,
      fadeOpacity: 1,
      actorPeerId,
      perimeter,
      onComplete
    };
    this.strokes.push(stroke);
    return stroke;
  }

  addLaser(points: Point[], color: string, durationMs = 1600, now = performance.now()): void {
    this.lasers.push({
      id: `laser_${Math.random().toString(36).slice(2, 8)}`,
      points,
      color,
      startedAt: now,
      durationMs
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
      durationMs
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
      durationMs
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
      durationMs: Math.max(400, durationMs)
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
      durationMs: Math.max(600, durationMs)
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
      if (c.statusLabel === "Drawing" || c.statusLabel === "Connecting") {
        c.statusLabel = undefined;
      }
    }
  }

  hasActiveAnimations(): boolean {
    return (
      this.strokes.length > 0 ||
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
      if (Math.hypot(c.targetX - c.x, c.targetY - c.y) > 0.5) return true;
    }
    return false;
  }

  tick(now = performance.now(), dtMs = 16): void {
    const activeDrawingPeers = new Set<string>();
    let maxSpeed = 0;
    let anyPenDown = false;

    // Advance strokes and lock pen cursor directly to active stroke tip!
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

      if (s.actorPeerId && s.perimeter.length >= 2) {
        const isLineLike = s.element.type === "arrow" || s.element.type === "line" || s.element.type === "freehand";
        const outlineT = isLineLike ? easeOutCubic(Math.min(1, s.progress / 0.88)) : easeInOutCubic(Math.min(1, s.progress / 0.68));
        const { tip } = computePolylineTip(s.perimeter, outlineT);
        const cur = this.cursors.get(s.actorPeerId);
        if (cur) {
          activeDrawingPeers.add(s.actorPeerId);
          cur.penDown = s.progress < (isLineLike ? 0.9 : 0.7);
          cur.statusLabel = isLineLike ? "Connecting" : "Drawing";
          if (cur.penDown) {
            anyPenDown = true;
            cur.activity = "drawing";
            const prevX = cur.x;
            const prevY = cur.y;
            cur.targetX = tip.x;
            cur.targetY = tip.y;
            // Tight responsive follow while actually drawing ink
            cur.x += (tip.x - cur.x) * 0.72;
            cur.y += (tip.y - cur.y) * 0.72;
            const stepDist = Math.hypot(cur.x - prevX, cur.y - prevY);
            maxSpeed = Math.max(maxSpeed, (stepDist / Math.max(1, dtMs)) * 1000);
            if (!cur.trail) cur.trail = [];
            cur.trail.push({ x: cur.x, y: cur.y, at: now });
            if (cur.trail.length > 18) cur.trail.shift();
          } else {
            // Gently glide clear of text while fill & label settle
            cur.targetX = s.element.x + s.element.w + 16;
            cur.targetY = s.element.y + s.element.h + 12;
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

    // Glide non-drawing cursors smoothly with organic deceleration & trim ink trails
    const factor = 1 - Math.exp(-dtMs / 68);
    for (const c of this.cursors.values()) {
      if (c.trail && c.trail.length > 0) {
        c.trail = c.trail.filter((pt) => now - pt.at < 260);
      }
      if (!activeDrawingPeers.has(c.peerId)) {
        c.penDown = false;
        c.x += (c.targetX - c.x) * factor;
        c.y += (c.targetY - c.y) * factor;
      } else if (!c.penDown) {
        c.x += (c.targetX - c.x) * factor;
        c.y += (c.targetY - c.y) * factor;
      }
    }
  }
}
