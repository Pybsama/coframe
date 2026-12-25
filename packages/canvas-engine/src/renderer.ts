import rough from "roughjs";
import { getStroke } from "perfect-freehand";
import type { BoardElement, BoardTheme, GridStyle, Point } from "@coframe/schema";
import {
  computePerimeterPolyline,
  computePolylineTip,
  easeInOutCubic,
  easeOutCubic,
  type AnimatedStroke,
  type HighlightRing,
  type LaserTrail,
  type LiveCursor
} from "./animator.js";
import { THEME_PALETTES, type ThemePalette } from "./themes.js";

export interface SnapGuide {
  axis: "x" | "y";
  value: number;
  start: number;
  end: number;
}

const imageCache = new Map<string, HTMLImageElement>();
let imageLoadCallback: (() => void) | null = null;

export function setImageLoadCallback(cb: () => void): void {
  imageLoadCallback = cb;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export function getFreehandPath2D(points: Point[], size = 4): Path2D | null {
  if (points.length < 2) return null;
  const input = points.map((p) => [p.x, p.y, p.pressure ?? 0.5]);
  const outline = getStroke(input, {
    size,
    thinning: 0.55,
    smoothing: 0.65,
    streamline: 0.45,
    simulatePressure: points.every((p) => p.pressure === undefined)
  });
  if (outline.length === 0) return null;
  const path = new Path2D();
  const first = outline[0]!;
  path.moveTo(first[0]!, first[1]!);
  for (let i = 0; i < outline.length; i++) {
    const p0 = outline[i]!;
    const p1 = outline[(i + 1) % outline.length]!;
    path.quadraticCurveTo(p0[0]!, p0[1]!, (p0[0]! + p1[0]!) / 2, (p0[1]! + p1[1]!) / 2);
  }
  path.closePath();
  return path;
}

export function drawBackgroundGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  theme: BoardTheme,
  gridStyle: GridStyle
): void {
  const palette = THEME_PALETTES[theme];
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);
  if (gridStyle === "none") return;

  const baseStep = 32;
  let step = baseStep * camera.zoom;
  while (step < 14) step *= 2;
  while (step > 96) step /= 2;

  const offsetX = ((-camera.x * camera.zoom) % step + step) % step;
  const offsetY = ((-camera.y * camera.zoom) % step + step) % step;

  ctx.save();
  if (gridStyle === "dots") {
    ctx.fillStyle = palette.gridStrong;
    for (let x = offsetX; x < width; x += step) {
      for (let y = offsetY; y < height; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1, Math.min(1.6, camera.zoom)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (gridStyle === "grid") {
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX; x < width; x += step) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, height);
    }
    for (let y = offsetY; y < height; y += step) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(width, Math.round(y) + 0.5);
    }
    ctx.stroke();
  } else if (gridStyle === "ruled") {
    ctx.strokeStyle = palette.gridStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = offsetY; y < height; y += step * 1.25) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(width, Math.round(y) + 0.5);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function drawElement(
  ctx: CanvasRenderingContext2D,
  el: BoardElement,
  theme: BoardTheme,
  revealProgress = 1,
  extraOpacity = 1
): void {
  const palette = THEME_PALETTES[theme];
  const rc = rough.canvas(ctx.canvas);
  const strokeDash =
    el.layer === "draft"
      ? [7, 5]
      : el.strokeDash === "dashed"
        ? [8, 6]
        : el.strokeDash === "dotted"
          ? [2, 5]
          : undefined;

  ctx.save();
  ctx.globalAlpha = el.opacity * extraOpacity * (el.layer === "draft" ? 0.72 : 1);

  if (el.rotation) {
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate(el.rotation);
    ctx.translate(-cx, -cy);
  }

  const isSketchy = el.style === "sketchy";
  const isDarkSurface = theme === "dark" || theme === "blueprint";
  const rawStroke = el.strokeColor || (el.author.kind === "ai" ? palette.aiAccent : palette.ink);
  const strokeColor =
    isDarkSurface && (rawStroke === "#1B1C1A" || rawStroke === "#1f2328") ? palette.ink : rawStroke;
  const rawFill = el.fillColor === "transparent" ? undefined : el.fillColor;
  const baseFill =
    isDarkSurface && rawFill === "#FFFFFF"
      ? palette.cardFill
      : isDarkSurface && rawFill === "#FFF5DB"
        ? palette.stickyFill
        : isDarkSurface && rawFill === "#F5F3EF"
          ? palette.codeFill
          : rawFill;

  // Real progressive pen-drawing reveal for shapes (replaces flat curtain clip wipe!)
  if (
    revealProgress < 1 &&
    el.type !== "freehand" &&
    el.type !== "arrow" &&
    el.type !== "line" &&
    el.type !== "image"
  ) {
    const outlineT = easeInOutCubic(Math.min(1, revealProgress / 0.68));
    const fillAlpha = Math.max(0, Math.min(1, (revealProgress - 0.36) / 0.44));
    const textT = Math.max(0, Math.min(1, (revealProgress - 0.56) / 0.44));

    const fill =
      baseFill ??
      (el.type === "sticky"
        ? palette.stickyFill
        : el.type === "code_block"
          ? palette.codeFill
          : el.type === "frame"
            ? palette.frameFill
            : el.type === "text"
              ? undefined
              : palette.cardFill);

    // 1. Soft wash fill fades in as perimeter closes
    if (fill && fillAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = el.opacity * extraOpacity * fillAlpha * (el.layer === "draft" ? 0.65 : 1);
      ctx.fillStyle = fill;
      if (el.type === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (el.type === "diamond") {
        ctx.beginPath();
        ctx.moveTo(el.x + el.w / 2, el.y);
        ctx.lineTo(el.x + el.w, el.y + el.h / 2);
        ctx.lineTo(el.x + el.w / 2, el.y + el.h);
        ctx.lineTo(el.x, el.y + el.h / 2);
        ctx.closePath();
        ctx.fill();
      } else {
        roundRect(ctx, el.x, el.y, el.w, el.h, el.type === "frame" ? 12 : el.type === "sticky" ? 6 : 8);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Real progressive perimeter stroke + glowing pen nib spark
    if (el.type !== "text") {
      const perimeter = computePerimeterPolyline(el);
      const { partial, tip } = computePolylineTip(perimeter, outlineT);
      if (partial.length >= 2) {
        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = el.type === "frame" ? 1.5 : el.strokeWidth;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (strokeDash) ctx.setLineDash(strokeDash);
        ctx.beginPath();
        ctx.moveTo(partial[0]!.x, partial[0]!.y);
        for (let i = 1; i < partial.length; i++) {
          ctx.lineTo(partial[i]!.x, partial[i]!.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        if (outlineT < 0.99) {
          // Subtle luminous ink nib spark at active drawing point
          ctx.fillStyle = strokeColor;
          ctx.globalAlpha = 0.25;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 3. Typewriter text reveal once shape outline settles
    if (el.text && textT > 0.02) {
      const charCount = Math.max(1, Math.ceil(el.text.length * textT));
      const partialEl: BoardElement = { ...el, text: el.text.slice(0, charCount) };
      ctx.save();
      ctx.globalAlpha = el.opacity * extraOpacity * Math.min(1, textT * 1.4);
      if (el.type === "frame") {
        ctx.font = `600 12px "DM Mono", monospace`;
        ctx.fillStyle = el.author.kind === "ai" ? palette.aiAccent : palette.inkMuted;
        ctx.fillText(partialEl.text!.toUpperCase(), el.x + 14, el.y + 22);
      } else {
        drawWrappedText(ctx, partialEl, palette, el.type === "code_block" ? 32 : 14);
      }
      ctx.restore();
    }

    ctx.restore();
    return;
  }

  switch (el.type) {
    case "frame": {
      ctx.fillStyle = baseFill ?? palette.frameFill;
      roundRect(ctx, el.x, el.y, el.w, el.h, 12);
      ctx.fill();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(el.layer === "draft" ? [7, 5] : [6, 4]);
      roundRect(ctx, el.x, el.y, el.w, el.h, 12);
      ctx.stroke();
      ctx.setLineDash([]);
      if (el.text) {
        ctx.font = `600 12px "DM Mono", monospace`;
        ctx.fillStyle = el.author.kind === "ai" ? palette.aiAccent : palette.inkMuted;
        ctx.fillText(el.text.toUpperCase(), el.x + 14, el.y + 22);
      }
      break;
    }

    case "rect":
    case "sticky":
    case "code_block":
    case "subboard_portal":
    case "math": {
      const fill =
        baseFill ??
        (el.type === "sticky"
          ? palette.stickyFill
          : el.type === "code_block"
            ? palette.codeFill
            : palette.cardFill);
      const border = el.type === "sticky" && el.strokeColor === "#1f2328" ? palette.stickyStroke : strokeColor;

      if (isSketchy && el.type !== "code_block") {
        rc.rectangle(el.x, el.y, el.w, el.h, {
          seed: el.seed,
          roughness: el.type === "sticky" ? 0.65 : 0.72,
          bowing: 0.45,
          disableMultiStroke: true,
          stroke: border,
          strokeWidth: el.strokeWidth,
          strokeLineDash: strokeDash,
          fill,
          fillStyle: "solid"
        });
      } else {
        ctx.fillStyle = fill;
        roundRect(ctx, el.x, el.y, el.w, el.h, el.type === "sticky" ? 6 : 8);
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.lineWidth = el.strokeWidth;
        if (strokeDash) ctx.setLineDash(strokeDash);
        roundRect(ctx, el.x, el.y, el.w, el.h, el.type === "sticky" ? 6 : 8);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (el.type === "subboard_portal") {
        ctx.font = `600 11px "DM Mono", monospace`;
        ctx.fillStyle = palette.aiAccent;
        ctx.fillText("↗ SUB-BOARD", el.x + 14, el.y + el.h - 12);
      }

      if (el.type === "code_block") {
        ctx.fillStyle = "rgba(0, 105, 109, 0.12)";
        roundRect(ctx, el.x + 1, el.y + 1, el.w - 2, 24, 6);
        ctx.fill();
        ctx.font = `600 10.5px "DM Mono", monospace`;
        ctx.fillStyle = palette.aiAccent;
        ctx.fillText((el.language ?? "code").toUpperCase(), el.x + 12, el.y + 16);
      }

      if (el.text) {
        drawWrappedText(ctx, el, palette, el.type === "code_block" ? 32 : 14);
      }
      break;
    }

    case "image": {
      if (el.assetUrl && typeof Image !== "undefined") {
        let img = imageCache.get(el.assetUrl);
        if (!img) {
          img = new Image();
          img.onload = () => imageLoadCallback?.();
          img.src = el.assetUrl;
          imageCache.set(el.assetUrl, img);
        }
        if (img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, el.x, el.y, el.w, el.h);
        } else {
          ctx.fillStyle = palette.codeFill;
          roundRect(ctx, el.x, el.y, el.w, el.h, 8);
          ctx.fill();
          ctx.font = `500 12px "DM Mono", monospace`;
          ctx.fillStyle = palette.inkMuted;
          ctx.fillText("Loading image…", el.x + 14, el.y + 24);
        }
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      roundRect(ctx, el.x, el.y, el.w, el.h, 8);
      ctx.stroke();
      break;
    }

    case "ellipse": {
      const fill = baseFill ?? palette.cardFill;
      if (isSketchy) {
        rc.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w, el.h, {
          seed: el.seed,
          roughness: 1.05,
          stroke: strokeColor,
          strokeWidth: el.strokeWidth,
          strokeLineDash: strokeDash,
          fill,
          fillStyle: "solid"
        });
      } else {
        ctx.beginPath();
        ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = el.strokeWidth;
        if (strokeDash) ctx.setLineDash(strokeDash);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (el.text) drawWrappedText(ctx, el, palette);
      break;
    }

    case "diamond": {
      const fill = baseFill ?? palette.cardFill;
      const pts: Array<[number, number]> = [
        [el.x + el.w / 2, el.y],
        [el.x + el.w, el.y + el.h / 2],
        [el.x + el.w / 2, el.y + el.h],
        [el.x, el.y + el.h / 2]
      ];
      if (isSketchy) {
        rc.polygon(pts, {
          seed: el.seed,
          roughness: 1.0,
          stroke: strokeColor,
          strokeWidth: el.strokeWidth,
          strokeLineDash: strokeDash,
          fill,
          fillStyle: "solid"
        });
      } else {
        ctx.beginPath();
        ctx.moveTo(pts[0]![0], pts[0]![1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]![0], pts[i]![1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = el.strokeWidth;
        if (strokeDash) ctx.setLineDash(strokeDash);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (el.text) drawWrappedText(ctx, el, palette);
      break;
    }

    case "text": {
      if (el.text) {
        if (el.annotationKind === "hint") {
          ctx.fillStyle = palette.humanSoft;
          ctx.strokeStyle = palette.redPen;
          ctx.lineWidth = 1;
          roundRect(ctx, el.x - 6, el.y - 2, el.w + 12, el.h + 4, 8);
          ctx.fill();
          ctx.stroke();
        }
        drawWrappedText(ctx, el, palette, 4);
      }
      break;
    }

    case "freehand": {
      if (!el.points || el.points.length < 2) break;
      const count = Math.max(2, Math.ceil(el.points.length * revealProgress));
      const slice = el.points.slice(0, count);
      const path = getFreehandPath2D(slice, Math.max(2, el.strokeWidth * 1.45));
      if (path) {
        ctx.fillStyle = strokeColor;
        ctx.fill(path);
      }
      break;
    }

    case "arrow":
    case "line": {
      if (!el.points || el.points.length < 2) break;
      const shaftT = revealProgress < 1 ? easeOutCubic(Math.min(1, revealProgress / 0.86)) : 1;
      const { partial, tip } = computePolylineTip(el.points, shaftT);
      if (partial.length < 2) break;

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = el.strokeWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (strokeDash) ctx.setLineDash(strokeDash);

      ctx.beginPath();
      ctx.moveTo(partial[0]!.x, partial[0]!.y);
      for (let i = 1; i < partial.length; i++) {
        ctx.lineTo(partial[i]!.x, partial[i]!.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      if (revealProgress < 0.86) {
        ctx.save();
        ctx.fillStyle = strokeColor;
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (el.type === "arrow" && el.endArrow !== "none" && revealProgress > 0.78) {
        drawArrowhead(ctx, partial[partial.length - 2]!, partial[partial.length - 1]!, strokeColor, el.strokeWidth);
      }
      if (el.type === "arrow" && el.startArrow !== "none" && revealProgress > 0.2) {
        drawArrowhead(ctx, partial[1]!, partial[0]!, strokeColor, el.strokeWidth);
      }
      if (el.text && revealProgress > 0.56) {
        // Compute true geometric midpoint of the longest polyline segment
        let bestMid = {
          x: (partial[0]!.x + partial[partial.length - 1]!.x) / 2,
          y: (partial[0]!.y + partial[partial.length - 1]!.y) / 2
        };
        let bestLen = -1;
        for (let i = 0; i < partial.length - 1; i++) {
          const a = partial[i]!;
          const b = partial[i + 1]!;
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          if (len > bestLen) {
            bestLen = len;
            bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          }
        }
        const labelAlpha = Math.min(1, (revealProgress - 0.56) / 0.34);
        ctx.save();
        ctx.globalAlpha *= labelAlpha;
        ctx.font = `500 12px "DM Mono", monospace`;
        const tw = ctx.measureText(el.text).width;
        ctx.fillStyle = palette.bg;
        roundRect(ctx, bestMid.x - tw / 2 - 5, bestMid.y - 11, tw + 10, 20, 4);
        ctx.fill();
        ctx.fillStyle = palette.ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(el.text, bestMid.x, bestMid.y - 1);
        ctx.textAlign = "left";
        ctx.restore();
      }
      break;
    }

    default:
      break;
  }

  if (el.locked) {
    ctx.font = `600 10px "DM Mono", monospace`;
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText("LOCK", el.x + el.w - 32, el.y - 6);
  }

  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  el: BoardElement,
  palette: ThemePalette,
  pad = 14
): void {
  if (!el.text) return;
  const isMono = el.type === "code_block" || el.type === "math";
  const fontSize = el.type === "code_block" ? 13 : el.fontSize;
  const fontFamily = isMono ? `"DM Mono", monospace` : `"Commissioner", "DM Sans", sans-serif`;
  ctx.font = `${el.type === "rect" || el.type === "diamond" ? "500" : "400"} ${fontSize}px ${fontFamily}`;
  ctx.fillStyle =
    el.type === "text" && el.strokeColor !== "#1f2328"
      ? el.strokeColor
      : el.annotationKind === "hint"
        ? palette.redPen
        : palette.ink;
  ctx.textBaseline = "top";

  const maxWidth = Math.max(24, el.w - pad * 2);
  const rawLines = el.text.split("\n");
  const lines: string[] = [];

  for (const raw of rawLines) {
    const words = raw.split(" ");
    let current = "";
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    lines.push(current);
  }

  const lineH = fontSize * 1.42;
  const totalH = lines.length * lineH;
  const startY =
    el.type === "sticky" || el.type === "code_block" || el.type === "text"
      ? el.y + pad
      : el.y + Math.max(pad, (el.h - totalH) / 2);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const y = startY + i * lineH;
    if (y > el.y + el.h - 4) break;
    if (el.textAlign === "center" || el.type === "diamond" || el.type === "ellipse") {
      ctx.textAlign = "center";
      ctx.fillText(line, el.x + el.w / 2, y, maxWidth);
    } else if (el.textAlign === "right") {
      ctx.textAlign = "right";
      ctx.fillText(line, el.x + el.w - pad, y, maxWidth);
    } else {
      ctx.textAlign = "left";
      // Subtle bold first line on structured node cards with multi-line subtext
      if (i === 0 && lines.length > 1 && el.type === "rect") {
        ctx.font = `600 ${fontSize}px "DM Sans", sans-serif`;
      } else if (i === 1 && el.type === "rect") {
        ctx.font = `400 ${Math.max(12, fontSize - 2)}px "DM Mono", monospace`;
        ctx.fillStyle = palette.inkMuted;
      }
      ctx.fillText(line, el.x + pad, y, maxWidth);
    }
  }
  ctx.textAlign = "left";
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  prev: Point,
  tip: Point,
  color: string,
  width: number
): void {
  const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
  const len = Math.max(10, width * 4.2);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - len * Math.cos(angle - Math.PI / 6), tip.y - len * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(tip.x - len * Math.cos(angle + Math.PI / 6), tip.y - len * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export function slicePolyline(points: Point[], progress: number): Point[] {
  if (progress >= 1 || points.length < 2) return points;
  let total = 0;
  const segs: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const d = Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
    segs.push(d);
    total += d;
  }
  const target = total * Math.max(0, progress);
  const out: Point[] = [points[0]!];
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const len = segs[i]!;
    if (acc + len >= target) {
      const rem = len > 0 ? (target - acc) / len : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      out.push({ x: a.x + (b.x - a.x) * rem, y: a.y + (b.y - a.y) * rem });
      break;
    }
    acc += len;
    out.push(points[i + 1]!);
  }
  return out;
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawLiveOverlay(
  ctx: CanvasRenderingContext2D,
  theme: BoardTheme,
  camera: CameraState,
  animatedStrokes: AnimatedStroke[],
  lasers: LaserTrail[],
  rings: HighlightRing[],
  cursors: Iterable<LiveCursor>,
  selectedElements: BoardElement[],
  draftStroke: BoardElement | null,
  now = performance.now(),
  marqueeRect: { x: number; y: number; w: number; h: number } | null = null,
  snapGuides: SnapGuide[] = []
): void {
  const palette = THEME_PALETTES[theme];

  // Magnetic alignment snap guides while dragging human shapes
  if (snapGuides.length > 0) {
    ctx.save();
    ctx.strokeStyle = palette.aiAccent;
    ctx.lineWidth = 1 / camera.zoom;
    ctx.setLineDash([4 / camera.zoom, 4 / camera.zoom]);
    ctx.globalAlpha = 0.72;
    for (const g of snapGuides) {
      ctx.beginPath();
      if (g.axis === "x") {
        ctx.moveTo(g.value, g.start);
        ctx.lineTo(g.value, g.end);
      } else {
        ctx.moveTo(g.start, g.value);
        ctx.lineTo(g.end, g.value);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Marquee multi-select box
  if (marqueeRect) {
    ctx.save();
    ctx.fillStyle = "rgba(0, 105, 109, 0.08)";
    ctx.strokeStyle = palette.aiAccent;
    ctx.lineWidth = 1.25 / camera.zoom;
    ctx.setLineDash([5 / camera.zoom, 4 / camera.zoom]);
    ctx.fillRect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
    ctx.strokeRect(marqueeRect.x, marqueeRect.y, marqueeRect.w, marqueeRect.h);
    ctx.restore();
  }

  // Animated in-progress AI strokes
  for (const s of animatedStrokes) {
    drawElement(ctx, s.element, theme, s.progress, s.fadeOpacity);
  }

  // Human in-progress stroke / shape preview
  if (draftStroke) {
    drawElement(ctx, draftStroke, theme, 1, 0.92);
  }

  // Selection outlines & resize handles
  for (const el of selectedElements) {
    ctx.save();
    ctx.strokeStyle = palette.selection;
    ctx.lineWidth = 1.5 / camera.zoom;
    ctx.setLineDash([4 / camera.zoom, 3 / camera.zoom]);
    ctx.strokeRect(el.x - 5 / camera.zoom, el.y - 5 / camera.zoom, el.w + 10 / camera.zoom, el.h + 10 / camera.zoom);
    ctx.setLineDash([]);
    const hs = 8 / camera.zoom;
    const handles = [
      [el.x - 5 / camera.zoom, el.y - 5 / camera.zoom],
      [el.x + el.w + 5 / camera.zoom, el.y - 5 / camera.zoom],
      [el.x + el.w + 5 / camera.zoom, el.y + el.h + 5 / camera.zoom],
      [el.x - 5 / camera.zoom, el.y + el.h + 5 / camera.zoom]
    ];
    ctx.fillStyle = palette.bg;
    for (const [hx, hy] of handles) {
      ctx.fillRect(hx! - hs / 2, hy! - hs / 2, hs, hs);
      ctx.strokeRect(hx! - hs / 2, hy! - hs / 2, hs, hs);
    }
    ctx.restore();
  }

  // Red-pen spotlight circles — draw themselves with a brisk 360° hand sweep first!
  for (const r of rings) {
    const elapsed = now - r.startedAt;
    const t = Math.min(1, elapsed / r.durationMs);
    const sweepT = easeOutCubic(Math.min(1, elapsed / 340));
    const alpha = t < 0.8 ? 1 : 1 - (t - 0.8) / 0.2;
    const pulse = sweepT >= 1 ? 1 + Math.sin(t * Math.PI * 3.5) * 0.032 : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.strokeStyle = r.color;
    ctx.lineWidth = 2.6 / camera.zoom;
    ctx.setLineDash([8 / camera.zoom, 6 / camera.zoom]);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(
      r.x,
      r.y,
      r.rx * pulse,
      r.ry * pulse,
      0,
      -Math.PI * 0.65,
      -Math.PI * 0.65 + sweepT * Math.PI * 2
    );
    ctx.stroke();
    ctx.setLineDash([]);
    if (r.label && sweepT > 0.65) {
      const lblAlpha = Math.min(1, (sweepT - 0.65) / 0.35);
      ctx.globalAlpha = Math.max(0, alpha * lblAlpha);
      ctx.font = `600 ${12 / camera.zoom}px "DM Sans", sans-serif`;
      const tw = ctx.measureText(r.label).width;
      const lx = r.x + r.rx * 0.72;
      const ly = r.y - r.ry * 0.85;
      ctx.fillStyle = palette.humanSoft;
      roundRect(ctx, lx, ly - 10 / camera.zoom, tw + 16 / camera.zoom, 22 / camera.zoom, 11 / camera.zoom);
      ctx.fill();
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 1 / camera.zoom;
      ctx.stroke();
      ctx.fillStyle = r.color;
      ctx.textBaseline = "middle";
      ctx.fillText(r.label, lx + 8 / camera.zoom, ly + 1 / camera.zoom);
    }
    ctx.restore();
  }

  // Laser trails
  for (const l of lasers) {
    const t = Math.min(1, (now - l.startedAt) / l.durationMs);
    const alpha = 1 - t;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.strokeStyle = l.color;
    ctx.lineWidth = 4 / camera.zoom;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(l.points[0]!.x, l.points[0]!.y);
    for (let i = 1; i < l.points.length; i++) ctx.lineTo(l.points[i]!.x, l.points[i]!.y);
    ctx.stroke();
    ctx.restore();
  }

  // Multiplayer & AI Cursors (with glowing nib ripple when actively drawing!)
  for (const c of cursors) {
    ctx.save();
    const s = 1 / camera.zoom;
    ctx.translate(c.x, c.y);
    ctx.scale(s, s);
    if (c.penDown) {
      ctx.fillStyle = c.color;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    // Pointer arrow
    ctx.fillStyle = c.color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 17);
    ctx.lineTo(5, 13);
    ctx.lineTo(13, 12);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Name + status pill
    const label = c.statusLabel ? `${c.displayName} · ${c.statusLabel}` : c.displayName;
    ctx.font = `600 12px "DM Sans", sans-serif`;
    const tw = ctx.measureText(label).width;
    roundRect(ctx, 14, 14, tw + 16, 24, 12);
    ctx.fillStyle = c.color;
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 22, 26);
    ctx.restore();
  }
}
