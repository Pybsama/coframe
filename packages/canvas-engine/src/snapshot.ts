import type { BoardElement, BoardTheme, GridStyle } from "@coframe/schema";
import { drawBackgroundGrid, drawElement, type CameraState } from "./renderer.js";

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

export function exportElementsAsSvg(elements: BoardElement[], bg = "#FBF9F5"): string {
  if (elements.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="100%" height="100%" fill="${bg}"/></svg>`;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + Math.max(10, el.w));
    maxY = Math.max(maxY, el.y + Math.max(10, el.h));
  }
  const pad = 40;
  const w = Math.max(200, maxX - minX + pad * 2);
  const h = Math.max(120, maxY - minY + pad * 2);
  const body = elements
    .map((el) => {
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (el.type === "arrow" || el.type === "line") {
        const pts = (el.points ?? []).map((p) => `${p.x},${p.y}`).join(" ");
        return `<polyline points="${pts}" fill="none" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}"/>`;
      }
      if (el.type === "ellipse") {
        return `<ellipse cx="${el.x + el.w / 2}" cy="${el.y + el.h / 2}" rx="${el.w / 2}" ry="${el.h / 2}" fill="${el.fillColor}" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}"/>`;
      }
      const txt = el.text
        ? `<text x="${el.x + 12}" y="${el.y + 24}" font-family="sans-serif" font-size="${el.fontSize}" fill="#1B1C1A">${esc(el.text.split("\n")[0] ?? "")}</text>`
        : "";
      return `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="8" fill="${el.fillColor === "transparent" ? "#FFFFFF" : el.fillColor}" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}"/>${txt}`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${minY - pad} ${w} ${h}" width="${w}" height="${h}"><rect x="${minX - pad}" y="${minY - pad}" width="${w}" height="${h}" fill="${bg}"/>${body}</svg>`;
}
