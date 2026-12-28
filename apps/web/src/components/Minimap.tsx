import { useMemo } from "react";
import { THEME_PALETTES, type CameraState } from "@inkpair/canvas-engine";
import type { BoardElement, BoardTheme } from "@inkpair/schema";

interface MinimapProps {
  elements: BoardElement[];
  camera: CameraState;
  viewportSize: { w: number; h: number };
  theme: BoardTheme;
  onJump: (worldX: number, worldY: number) => void;
}

const MAP_W = 168;
const MAP_H = 104;

export function Minimap({ elements, camera, viewportSize, theme, onJump }: MinimapProps) {
  const palette = THEME_PALETTES[theme];

  const geom = useMemo(() => {
    const viewX = camera.x;
    const viewY = camera.y;
    const viewW = viewportSize.w / Math.max(0.15, camera.zoom);
    const viewH = viewportSize.h / Math.max(0.15, camera.zoom);

    let minX = viewX;
    let minY = viewY;
    let maxX = viewX + viewW;
    let maxY = viewY + viewH;
    for (const el of elements) {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + Math.max(12, el.w));
      maxY = Math.max(maxY, el.y + Math.max(12, el.h));
    }
    const pad = 120;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    const spanW = Math.max(400, maxX - minX);
    const spanH = Math.max(240, maxY - minY);
    const scale = Math.min(MAP_W / spanW, MAP_H / spanH);
    const ox = (MAP_W - spanW * scale) / 2;
    const oy = (MAP_H - spanH * scale) / 2;
    return { minX, minY, scale, ox, oy, viewX, viewY, viewW, viewH };
  }, [elements, camera, viewportSize]);

  const toWorld = (clientX: number, clientY: number, el: SVGSVGElement) => {
    const rect = el.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    return {
      x: geom.minX + (mx - geom.ox) / geom.scale,
      y: geom.minY + (my - geom.oy) / geom.scale
    };
  };

  if (elements.length === 0) return null;

  return (
    <div className="minimap-shell floating-surface" aria-label="Board minimap">
      <svg
        width={MAP_W}
        height={MAP_H}
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        style={{ display: "block", cursor: "crosshair", borderRadius: 6, background: palette.bg }}
        onPointerDown={(e) => {
          const w = toWorld(e.clientX, e.clientY, e.currentTarget);
          onJump(w.x, w.y);
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return;
          const w = toWorld(e.clientX, e.clientY, e.currentTarget);
          onJump(w.x, w.y);
        }}
      >
        {elements.map((el) => {
          if (el.type === "arrow" || el.type === "line" || el.type === "freehand") {
            if (!el.points || el.points.length < 2) return null;
            const pts = el.points
              .map((p) => `${(p.x - geom.minX) * geom.scale + geom.ox},${(p.y - geom.minY) * geom.scale + geom.oy}`)
              .join(" ");
            return (
              <polyline
                key={el.id}
                points={pts}
                fill="none"
                stroke={palette.inkMuted}
                strokeWidth="1"
                opacity={0.55}
              />
            );
          }
          const rx = (el.x - geom.minX) * geom.scale + geom.ox;
          const ry = (el.y - geom.minY) * geom.scale + geom.oy;
          const rw = Math.max(2.5, el.w * geom.scale);
          const rh = Math.max(2.5, el.h * geom.scale);
          const fill =
            el.type === "frame"
              ? "transparent"
              : el.type === "sticky"
                ? palette.stickyStroke
                : el.author.kind === "ai"
                  ? palette.aiAccent
                  : palette.humanAccent;
          return (
            <rect
              key={el.id}
              x={rx}
              y={ry}
              width={rw}
              height={rh}
              rx={1.5}
              fill={fill}
              stroke={el.type === "frame" ? palette.inkMuted : "none"}
              strokeWidth={el.type === "frame" ? 0.8 : 0}
              opacity={el.type === "frame" ? 0.5 : 0.85}
            />
          );
        })}

        <rect
          x={(geom.viewX - geom.minX) * geom.scale + geom.ox}
          y={(geom.viewY - geom.minY) * geom.scale + geom.oy}
          width={Math.max(8, geom.viewW * geom.scale)}
          height={Math.max(6, geom.viewH * geom.scale)}
          rx={2}
          fill="none"
          stroke={palette.selection}
          strokeWidth={1.6}
        />
      </svg>
    </div>
  );
}
