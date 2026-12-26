import type { BoardElement, BoardTheme, GridStyle } from "@coframe/schema";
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

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (el.points && el.points.length > 0) {
      for (const p of el.points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    }
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + Math.max(10, el.w));
    maxY = Math.max(maxY, el.y + Math.max(10, el.h));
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
    const lh = fontSize * 1.38;
    return wrapped
      .map((line, i) => {
        const weight = boldFirst && i === 0 && wrapped.length > 1 ? ' font-weight="600"' : "";
        return `<text x="${x}" y="${Math.round(y + i * lh)}" font-family="${esc(fontFamily)}" font-size="${fontSize}" fill="${esc(color)}" text-anchor="${anchor}"${weight}>${esc(line)}</text>`;
      })
      .join("");
  };

  const body = elements
    .map((el) => {
      const stroke = safeColor(el.strokeColor, palette.ink);
      const opacity = el.opacity < 1 ? ` opacity="${el.opacity.toFixed(2)}"` : "";
      const dash = dashAttr(el.strokeDash);
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      const transform = el.rotation ? ` transform="rotate(${((el.rotation * 180) / Math.PI).toFixed(2)} ${cx} ${cy})"` : "";

      if (el.type === "arrow" || el.type === "line") {
        const pts = (el.points ?? []).map((p) => `${p.x},${p.y}`).join(" ");
        if (!pts) return "";
        const mEnd = el.type === "arrow" && el.endArrow !== "none" ? ` marker-end="url(#${ensureMarker(stroke, el.endArrow)})"` : "";
        const mStart = el.type === "arrow" && el.startArrow !== "none" ? ` marker-start="url(#${ensureMarker(stroke, el.startArrow)})"` : "";
        let labelSvg = "";
        if (el.text && el.points && el.points.length >= 2) {
          let bestMid = { x: (el.points[0]!.x + el.points[el.points.length - 1]!.x) / 2, y: (el.points[0]!.y + el.points[el.points.length - 1]!.y) / 2 };
          let bestLen = -1;
          for (let i = 0; i < el.points.length - 1; i++) {
            const a = el.points[i]!;
            const b = el.points[i + 1]!;
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            if (len > bestLen) {
              bestLen = len;
              bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            }
          }
          const lw = Math.max(24, el.text.length * 7.5 + 12);
          labelSvg = `<rect x="${bestMid.x - lw / 2}" y="${bestMid.y - 11}" width="${lw}" height="20" rx="4" fill="${esc(bg)}"/><text x="${bestMid.x}" y="${bestMid.y + 3}" font-family="DM Mono, monospace" font-size="11.5" fill="${esc(palette.ink)}" text-anchor="middle">${esc(el.text)}</text>`;
        }
        return `<g${opacity}><polyline points="${pts}" fill="none" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dash}${mStart}${mEnd}/>${labelSvg}</g>`;
      }

      if (el.type === "freehand") {
        if (!el.points || el.points.length < 2) return "";
        const d = el.points
          .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
          .join(" ");
        return `<path d="${d}" fill="none" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${opacity}/>`;
      }

      if (el.type === "frame") {
        const fill = safeColor(el.fillColor, palette.frameFill);
        const label = el.text
          ? `<text x="${el.x + 14}" y="${el.y + 20}" font-family="DM Mono, monospace" font-size="11.5" font-weight="600" fill="${esc(palette.inkMuted)}">${esc(el.text.toUpperCase())}</text>`
          : "";
        return `<g${opacity}${transform}><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="10" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"${dash || ' stroke-dasharray="6 5"'}/>${label}</g>`;
      }

      if (el.type === "ellipse") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const txt = el.text ? renderLines(el.text, cx, el.y + Math.max(18, el.h / 2 - 4), el.fontSize, palette.ink, "middle", "DM Sans, sans-serif", Math.max(10, Math.floor((el.w - 30) / 8)), true) : "";
        return `<g${opacity}${transform}><ellipse cx="${cx}" cy="${cy}" rx="${el.w / 2}" ry="${el.h / 2}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"${dash}/>${txt}</g>`;
      }

      if (el.type === "diamond") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const pts = `${cx},${el.y} ${el.x + el.w},${cy} ${cx},${el.y + el.h} ${el.x},${cy}`;
        const txt = el.text ? renderLines(el.text, cx, cy - 4, el.fontSize, palette.ink, "middle", "DM Sans, sans-serif", Math.max(8, Math.floor((el.w * 0.55) / 8))) : "";
        return `<g${opacity}${transform}><polygon points="${pts}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"${dash}/>${txt}</g>`;
      }

      if (el.type === "text") {
        const txtColor = el.strokeColor && el.strokeColor !== "#1f2328" ? safeColor(el.strokeColor, palette.ink) : palette.ink;
        return `<g${opacity}${transform}>${renderLines(el.text ?? "", el.x + 6, el.y + el.fontSize + 4, el.fontSize, txtColor, "start", "Commissioner, sans-serif", Math.max(14, Math.floor(el.w / 8)))}</g>`;
      }

      if (el.type === "image" && el.assetUrl) {
        return `<g${opacity}${transform}><image href="${esc(el.assetUrl)}" x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" preserveAspectRatio="xMidYMid meet"/></g>`;
      }

      if (el.type === "table") {
        const tbl = parseMarkdownTable(el.text ?? "");
        const cols = Math.max(1, tbl.headers.length);
        const totalRows = Math.max(1, 1 + tbl.rows.length);
        const colW = el.w / cols;
        const rowH = Math.min(44, el.h / totalRows);
        const parts: string[] = [
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${esc(palette.cardFill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"/>`,
          `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${rowH}" rx="8" fill="${esc(palette.aiSoft)}"/>`
        ];
        for (let r = 1; r < totalRows; r++) {
          const ry = el.y + r * rowH;
          parts.push(`<line x1="${el.x}" y1="${ry}" x2="${el.x + el.w}" y2="${ry}" stroke="${esc(palette.gridStrong)}" stroke-width="1"/>`);
        }
        for (let c = 1; c < cols; c++) {
          const rx = el.x + c * colW;
          parts.push(`<line x1="${rx}" y1="${el.y}" x2="${rx}" y2="${el.y + el.h}" stroke="${esc(palette.gridStrong)}" stroke-width="1"/>`);
        }
        tbl.headers.forEach((hText, ci) => {
          parts.push(`<text x="${el.x + ci * colW + 10}" y="${el.y + rowH * 0.62}" font-family="DM Sans, sans-serif" font-size="12.5" font-weight="600" fill="${esc(palette.ink)}">${esc(hText)}</text>`);
        });
        tbl.rows.forEach((row, ri) => {
          row.forEach((cell, ci) => {
            parts.push(`<text x="${el.x + ci * colW + 10}" y="${el.y + (ri + 1) * rowH + rowH * 0.62}" font-family="Commissioner, sans-serif" font-size="12.5" fill="${esc(palette.ink)}">${esc(cell)}</text>`);
          });
        });
        return `<g${opacity}${transform}>${parts.join("")}</g>`;
      }

      if (el.type === "code_block") {
        const fill = safeColor(el.fillColor !== "transparent" ? el.fillColor : undefined, palette.codeFill);
        const header = `<rect x="${el.x + 1}" y="${el.y + 1}" width="${Math.max(2, el.w - 2)}" height="24" rx="6" fill="rgba(0,105,109,0.14)"/><text x="${el.x + 12}" y="${el.y + 16}" font-family="DM Mono, monospace" font-size="10.5" font-weight="600" fill="${esc(palette.aiAccent)}">${esc((el.language ?? "code").toUpperCase())}</text>`;
        const lines = (el.text ?? "").split(/\r?\n/).map((line, li) => {
          const tspans = tokenizeCodeLine(line, el.language)
            .map((tok) => `<tspan fill="${esc(getCodeTokenColor(tok.kind, isDark))}">${esc(tok.text)}</tspan>`)
            .join("");
          return `<text x="${el.x + 12}" y="${el.y + 44 + li * 19}" font-family="DM Mono, monospace" font-size="12.5">${tspans}</text>`;
        }).join("");
        return `<g${opacity}${transform}><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"/>${header}${lines}</g>`;
      }

      if (el.type === "math") {
        const fill = el.fillColor === "transparent" ? palette.cardFill : safeColor(el.fillColor, palette.cardFill);
        const pretty = formatMathText(el.text ?? "");
        const badge = `<text x="${el.x + 12}" y="${el.y + 17}" font-family="DM Mono, monospace" font-size="10" font-weight="600" fill="${esc(palette.aiAccent)}">∑ FORMULA</text>`;
        return `<g${opacity}${transform}><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"/>${badge}<text x="${cx}" y="${cy + 10}" font-family="DM Sans, Georgia, serif" font-size="${Math.max(16, el.fontSize + 2)}" font-weight="500" fill="${esc(palette.ink)}" text-anchor="middle">${esc(pretty)}</text></g>`;
      }

      // rect, sticky, subboard_portal
      const defaultFill = el.type === "sticky" ? palette.stickyFill : palette.cardFill;
      const fill = el.fillColor === "transparent" ? defaultFill : safeColor(el.fillColor, defaultFill);
      const radius = el.type === "sticky" ? 6 : 8;
      const txtColor = palette.ink;
      const badge =
        el.type === "subboard_portal"
          ? `<text x="${el.x + 14}" y="${el.y + el.h - 12}" font-family="DM Mono, monospace" font-size="11" font-weight="600" fill="${esc(palette.aiAccent)}">↗ SUB-BOARD</text>`
          : el.semanticRole === "quiz_blank"
            ? `<text x="${el.x + 12}" y="${el.y + el.h - 10}" font-family="DM Mono, monospace" font-size="10" font-weight="600" fill="${esc(palette.humanAccent)}">YOUR TURN</text>`
            : "";
      const txt = el.text
        ? renderLines(
            el.text,
            el.x + 14,
            el.y + 28,
            el.fontSize,
            txtColor,
            "start",
            "DM Sans, Commissioner, sans-serif",
            Math.max(14, Math.floor((el.w - 28) / 8)),
            el.type === "rect"
          )
        : "";
      return `<g${opacity}${transform}><rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${radius}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${el.strokeWidth}"${dash}/>${txt}${badge}</g>`;
    })
    .join("");

  const defsBlock = defs.length > 0 ? `<defs>${defs.join("")}</defs>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${Math.round(minX - pad)} ${Math.round(minY - pad)} ${w} ${h}" width="${w}" height="${h}">${defsBlock}<rect x="${Math.round(minX - pad)}" y="${Math.round(minY - pad)}" width="${w}" height="${h}" fill="${esc(bg)}"/>${body}</svg>`;
}
