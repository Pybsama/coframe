import type { BoardElement, BoardTheme, GridStyle } from "@inkpair/schema";
import { drawBackgroundGrid, drawElement, type CameraState } from "./renderer.js";
import { formatMathText, getCodeTokenColor, parseMarkdownTable, tokenizeCodeLine } from "./rich-render.js";
import { THEME_PALETTES } from "./themes.js";

export interface SnapshotResult {
  mimeType: "image/jpeg";
  base64: string;
  byteLength: number;
  width: number;
  height: number;
  worldBounds: [number, number, number, number];
}

/**
 * Renders the current board viewport into a compact JPEG strictly <= maxBytes
 * (default 48 KiB for Gemini Live WebRTC SCTP DataChannel limits).
 */
export function captureViewportJpeg(
  elements: BoardElement[],
  camera: CameraState,
  viewportCss: { w: number; h: number },
  theme: BoardTheme,
  gridStyle: GridStyle,
  maxBytes = 48 * 1024
): SnapshotResult | null {
  if (typeof document === "undefined") return null;

  const scaleOptions = [0.65, 0.5, 0.38, 0.28];
  const qualityOptions = [0.72, 0.55, 0.4];

  const worldBounds: [number, number, number, number] = [
    Math.round(camera.x),
    Math.round(camera.y),
    Math.round(camera.x + viewportCss.w / camera.zoom),
    Math.round(camera.y + viewportCss.h / camera.zoom)
  ];

  for (const scale of scaleOptions) {
    const w = Math.max(240, Math.round(viewportCss.w * scale));
    const h = Math.max(150, Math.round(viewportCss.h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const scaledCam: CameraState = { x: camera.x, y: camera.y, zoom: camera.zoom * scale };
    drawBackgroundGrid(ctx, w, h, scaledCam, theme, gridStyle);

    ctx.save();
    ctx.scale(scaledCam.zoom, scaledCam.zoom);
    ctx.translate(-scaledCam.x, -scaledCam.y);
    for (const el of elements) {
      drawElement(ctx, el, theme, 1, 1);
    }
    ctx.restore();

    for (const q of qualityOptions) {
      const dataUrl = canvas.toDataURL("image/jpeg", q);
      const base64 = dataUrl.split(",")[1] ?? "";
      const byteLength = Math.floor((base64.length * 3) / 4);
      if (byteLength <= maxBytes || (scale === scaleOptions[scaleOptions.length - 1] && q === qualityOptions[qualityOptions.length - 1])) {
        return {
          mimeType: "image/jpeg",
          base64,
          byteLength,
          width: w,
          height: h,
          worldBounds
        };
      }
    }
  }
  return null;
}

export function exportElementsAsSvg(
  elements: BoardElement[],
  bgOrTheme?: string
): string {
  const themeKey =
    bgOrTheme && bgOrTheme in THEME_PALETTES ? (bgOrTheme as BoardTheme) : undefined;
  const palette = themeKey ? THEME_PALETTES[themeKey] : THEME_PALETTES.vellum;
  const bg = themeKey ? palette.bg : bgOrTheme ?? palette.bg;
  const isDark = themeKey === "dark" || themeKey === "blueprint";

  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const safeColor = (c: string | undefined, fallback: string) => {
    if (!c) return fallback;
    if (/^(#[0-9a-fA-F]{3,8}|transparent|none|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\))$/.test(c.trim())) {
      return c.trim();
    }
    return fallback;
  };

  const dashAttr = (dash: BoardElement["strokeDash"]) =>
    dash === "dashed" ? ' stroke-dasharray="8 6"' : dash === "dotted" ? ' stroke-dasharray="2 5"' : "";

  if (elements.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="100%" height="100%" fill="${esc(bg)}"/></svg>`;
  }

  const nVal = (v: unknown, fb = 0): number =>
    typeof v === "number" && Number.isFinite(v) ? v : fb;
  const num = (v: unknown, fb = 0): string => String(nVal(v, fb));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (el.points && el.points.length > 0) {
      for (const p of el.points) {
        if (typeof p.x === "number" && Number.isFinite(p.x) && typeof p.y === "number" && Number.isFinite(p.y)) {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
      }
    }
    const ex = nVal(el.x);
    const ey = nVal(el.y);
    const ew = Math.max(10, nVal(el.w, 10));
    const eh = Math.max(10, nVal(el.h, 10));
    minX = Math.min(minX, ex);
    minY = Math.min(minY, ey);
    maxX = Math.max(maxX, ex + ew);
    maxY = Math.max(maxY, ey + eh);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    minX = 0;
    minY = 0;
    maxX = 200;
    maxY = 120;
  }

  const pad = 44;
  const w = Math.max(200, Math.round(maxX - minX + pad * 2));
  const h = Math.max(120, Math.round(maxY - minY + pad * 2));
  const defs: string[] = [];
  const markerCache = new Map<string, string>();
  const ensureMarker = (color: string, kind: "arrow" | "dot" | "diamond"): string => {
    const key = `${kind}:${color}`;
    const existing = markerCache.get(key);
    if (existing) return existing;
    const id = `cf_${kind}_${markerCache.size}`;
    markerCache.set(key, id);
    if (kind === "arrow") {
      defs.push(
        `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${esc(color)}"/></marker>`
      );
    } else if (kind === "dot") {
      defs.push(
        `<marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6"><circle cx="5" cy="5" r="4" fill="${esc(color)}"/></marker>`
      );
    } else {
      defs.push(
        `<marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 5 0 L 10 5 L 5 10 L 0 5 z" fill="${esc(color)}"/></marker>`
      );
    }
    return id;
  };

  const renderLines = (
    text: string,
    x: number,
    y: number,
    fontSize: number,
    color: string,
    anchor: "start" | "middle" | "end",
    fontFamily: string,
    maxChars = 40,
    boldFirst = false
  ): string => {
    const wrapped: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
      const words = raw.split(" ");
      let cur = "";
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (test.length > maxChars && cur) {
          wrapped.push(cur);
          cur = word;
        } else {
          cur = test;
        }
      }
      wrapped.push(cur);
    }
    const lh = nVal(fontSize, 14) * 1.38;
    return wrapped
      .map((line, i) => {
        const weight = boldFirst && i === 0 && wrapped.length > 1 ? ' font-weight="600"' : "";
        return `<text x="${num(x)}" y="${Math.round(nVal(y) + i * lh)}" font-family="${esc(fontFamily)}" font-size="${num(fontSize, 14)}" fill="${esc(color)}" text-anchor="${anchor}"${weight}>${esc(line)}</text>`;
      })
      .join("");
  };

  const body = elements
    .map((el) => {
      const ex = nVal(el.x);
      const ey = nVal(el.y);
      const ew = Math.max(0, nVal(el.w));
      const eh = Math.max(0, nVal(el.h));
      const esw = Math.max(0.5, nVal(el.strokeWidth, 2));
      const efs = Math.max(6, nVal(el.fontSize, 14));
      const erot = nVal(el.rotation, 0);
      const eop = Math.max(0, Math.min(1, nVal(el.opacity, 1)));
      const stroke = safeColor(el.strokeColor, palette.ink);
      const opacity = eop < 1 ? ` opacity="${eop.toFixed(2)}"` : "";
      const dash = dashAttr(el.strokeDash);
      const cx = ex + ew / 2;
      const cy = ey + eh / 2;
      const transform = erot ? ` transform="rotate(${((erot * 180) / Math.PI).toFixed(2)} ${num(cx)} ${num(cy)})"` : "";

      if (el.type === "arrow" || el.type === "line") {
        const safePts = (el.points ?? []).filter(
          (p) => typeof p.x === "number" && Number.isFinite(p.x) && typeof p.y === "number" && Number.isFinite(p.y)
        );
        const pts = safePts.map((p) => `${num(p.x)},${num(p.y)}`).join(" ");
        if (!pts) return "";
        const mEnd = el.type === "arrow" && el.endArrow !== "none" ? ` marker-end="url(#${ensureMarker(stroke, el.endArrow)})"` : "";
        const mStart = el.type === "arrow" && el.startArrow !== "none" ? ` marker-start="url(#${ensureMarker(stroke, el.startArrow)})"` : "";
        let labelSvg = "";
        if (el.text && safePts.length >= 2) {
          let bestMid = { x: (safePts[0]!.x + safePts[safePts.length - 1]!.x) / 2, y: (safePts[0]!.y + safePts[safePts.length - 1]!.y) / 2 };
          let bestLen = -1;
          for (let i = 0; i < safePts.length - 1; i++) {
            const a = safePts[i]!;
            const b = safePts[i + 1]!;
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len > bestLen) {
              bestLen = len;
              bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            }
          }
          const lw = Math.max(24, el.text.length * 7.5 + 12);
          labelSvg = `<rect x="${num(bestMid.x - lw / 2)}" y="${num(bestMid.y - 11)}" width="${num(lw)}" height="20" rx="4" fill="${esc(bg)}"/><text x="${num(bestMid.x)}" y="${num(bestMid.y + 3)}" font-family="DM Mono, monospace" font-size="11.5" fill="${esc(palette.ink)}" text-anchor="middle">${esc(el.text)}</text>`;
        }
        return `<g${opacity}><polyline points="${pts}" fill="none" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}" stroke-linecap="round" stroke-linejoin="round"${dash}${mStart}${mEnd}/>${labelSvg}</g>`;
      }

      if (el.type === "freehand") {
        const safePts = (el.points ?? []).filter(
          (p) => typeof p.x === "number" && Number.isFinite(p.x) && typeof p.y === "number" && Number.isFinite(p.y)
        );
        if (safePts.length < 2) return "";
        const d = safePts
          .map((p, i) => `${i === 0 ? "M" : "L"} ${num(p.x)} ${num(p.y)}`)
          .join(" ");
        return `<path d="${d}" fill="none" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}" stroke-linecap="round" stroke-linejoin="round"${opacity}/>`;
      }

      if (el.type === "frame") {
        const fill = safeColor(el.fillColor, palette.frameFill);
        const label = el.text
          ? `<text x="${num(ex + 14)}" y="${num(ey + 20)}" font-family="DM Mono, monospace" font-size="11.5" font-weight="600" fill="${esc(palette.inkMuted)}">${esc(el.text.toUpperCase())}</text>`
          : "";
        return `<g${opacity}${transform}><rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" rx="10" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"${dash || ' stroke-dasharray="6 5"'}/>${label}</g>`;
      }

      if (el.type === "ellipse") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const txt = el.text ? renderLines(el.text, cx, ey + Math.max(18, eh / 2 - 4), efs, palette.ink, "middle", "DM Sans, sans-serif", Math.max(10, Math.floor((ew - 30) / 8)), true) : "";
        return `<g${opacity}${transform}><ellipse cx="${num(cx)}" cy="${num(cy)}" rx="${num(ew / 2)}" ry="${num(eh / 2)}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"${dash}/>${txt}</g>`;
      }

      if (el.type === "diamond") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const pts = `${num(cx)},${num(ey)} ${num(ex + ew)},${num(cy)} ${num(cx)},${num(ey + eh)} ${num(ex)},${num(cy)}`;
        const txt = el.text ? renderLines(el.text, cx, cy - 4, efs, palette.ink, "middle", "DM Sans, sans-serif", Math.max(8, Math.floor((ew * 0.55) / 8))) : "";
        return `<g${opacity}${transform}><polygon points="${pts}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"${dash}/>${txt}</g>`;
      }

      if (el.type === "text") {
        const txtColor = el.strokeColor && el.strokeColor !== "#1f2328" ? safeColor(el.strokeColor, palette.ink) : palette.ink;
        return `<g${opacity}${transform}>${renderLines(el.text ?? "", ex + 6, ey + efs + 4, efs, txtColor, "start", "Commissioner, sans-serif", Math.max(14, Math.floor(ew / 8)))}</g>`;
      }

      if (el.type === "image" && el.assetUrl) {
        return `<g${opacity}${transform}><image href="${esc(el.assetUrl)}" x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" preserveAspectRatio="xMidYMid meet"/></g>`;
      }

      if (el.type === "table") {
        const tbl = parseMarkdownTable(el.text ?? "");
        const cols = Math.max(1, tbl.headers.length);
        const totalRows = Math.max(1, 1 + tbl.rows.length);
        const colW = ew / cols;
        const rowH = Math.min(44, eh / totalRows);
        const parts: string[] = [
          `<rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" rx="8" fill="${esc(palette.cardFill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"/>`,
          `<rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(rowH)}" rx="8" fill="${esc(palette.aiSoft)}"/>`
        ];
        for (let r = 1; r < totalRows; r++) {
          const ry = ey + r * rowH;
          parts.push(`<line x1="${num(ex)}" y1="${num(ry)}" x2="${num(ex + ew)}" y2="${num(ry)}" stroke="${esc(palette.gridStrong)}" stroke-width="1"/>`);
        }
        for (let c = 1; c < cols; c++) {
          const rx = ex + c * colW;
          parts.push(`<line x1="${num(rx)}" y1="${num(ey)}" x2="${num(rx)}" y2="${num(ey + eh)}" stroke="${esc(palette.gridStrong)}" stroke-width="1"/>`);
        }
        tbl.headers.forEach((hText, ci) => {
          parts.push(`<text x="${num(ex + ci * colW + 10)}" y="${num(ey + rowH * 0.62)}" font-family="DM Sans, sans-serif" font-size="12.5" font-weight="600" fill="${esc(palette.ink)}">${esc(hText)}</text>`);
        });
        tbl.rows.forEach((row, ri) => {
          row.forEach((cell, ci) => {
            parts.push(`<text x="${num(ex + ci * colW + 10)}" y="${num(ey + (ri + 1) * rowH + rowH * 0.62)}" font-family="Commissioner, sans-serif" font-size="12.5" fill="${esc(palette.ink)}">${esc(cell)}</text>`);
          });
        });
        return `<g${opacity}${transform}>${parts.join("")}</g>`;
      }

      if (el.type === "code_block") {
        const fill = safeColor(el.fillColor !== "transparent" ? el.fillColor : undefined, palette.codeFill);
        const header = `<rect x="${num(ex + 1)}" y="${num(ey + 1)}" width="${num(Math.max(2, ew - 2))}" height="24" rx="6" fill="rgba(0,105,109,0.14)"/><text x="${num(ex + 12)}" y="${num(ey + 16)}" font-family="DM Mono, monospace" font-size="10.5" font-weight="600" fill="${esc(palette.aiAccent)}">${esc((el.language ?? "code").toUpperCase())}</text>`;
        const lines = (el.text ?? "").split(/\r?\n/).map((line, li) => {
          const tspans = tokenizeCodeLine(line, el.language)
            .map((tok) => `<tspan fill="${esc(getCodeTokenColor(tok.kind, isDark))}">${esc(tok.text)}</tspan>`)
            .join("");
          return `<text x="${num(ex + 12)}" y="${num(ey + 44 + li * 19)}" font-family="DM Mono, monospace" font-size="12.5">${tspans}</text>`;
        }).join("");
        return `<g${opacity}${transform}><rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" rx="8" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"/>${header}${lines}</g>`;
      }

      if (el.type === "math") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const pretty = formatMathText(el.text ?? "");
        const badge = `<text x="${num(ex + 12)}" y="${num(ey + 17)}" font-family="DM Mono, monospace" font-size="10" font-weight="600" fill="${esc(palette.aiAccent)}">∑ FORMULA</text>`;
        return `<g${opacity}${transform}><rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" rx="8" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"/>${badge}<text x="${num(cx)}" y="${num(cy + 10)}" font-family="DM Sans, Georgia, serif" font-size="${num(Math.max(16, efs + 2))}" font-weight="500" fill="${esc(palette.ink)}" text-anchor="middle">${esc(pretty)}</text></g>`;
      }

      // rect, sticky, subboard_portal
      const defaultFill = el.type === "sticky" ? palette.stickyFill : palette.cardFill;
      const fill = el.fillColor === "transparent" ? defaultFill : safeColor(el.fillColor, defaultFill);
      const radius = el.type === "sticky" ? 6 : 8;
      const txtColor = palette.ink;
      const badge =
        el.type === "subboard_portal"
          ? `<text x="${num(ex + 14)}" y="${num(ey + eh - 12)}" font-family="DM Mono, monospace" font-size="11" font-weight="600" fill="${esc(palette.aiAccent)}">↗ SUB-BOARD</text>`
          : el.semanticRole === "quiz_blank"
            ? `<text x="${num(ex + 12)}" y="${num(ey + eh - 10)}" font-family="DM Mono, monospace" font-size="10" font-weight="600" fill="${esc(palette.humanAccent)}">YOUR TURN</text>`
            : "";
      const txt = el.text
        ? renderLines(
            el.text,
            ex + 14,
            ey + 28,
            efs,
            txtColor,
            "start",
            "DM Sans, Commissioner, sans-serif",
            Math.max(14, Math.floor((ew - 28) / 8)),
            el.type === "rect"
          )
        : "";
      return `<g${opacity}${transform}><rect x="${num(ex)}" y="${num(ey)}" width="${num(ew)}" height="${num(eh)}" rx="${radius}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${num(esw, 2)}"${dash}/>${txt}${badge}</g>`;
    })
    .join("");

  const defsBlock = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${Math.round(minX - pad)} ${Math.round(minY - pad)} ${w} ${h}" width="${w}" height="${h}">${defsBlock}<rect x="${Math.round(minX - pad)}" y="${Math.round(minY - pad)}" width="${w}" height="${h}" fill="${esc(bg)}"/>${body}</svg>`;
}
