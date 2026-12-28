import type { Arrowhead, BoardElement, Point } from "@inkpair/schema";

interface ExcalidrawElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roughness?: number;
  opacity?: number;
  isDeleted?: boolean;
  seed?: number;
  text?: string;
  fontSize?: number;
  textAlign?: "left" | "center" | "right";
  containerId?: string | null;
  points?: Array<[number, number]>;
  startBinding?: { elementId?: string } | null;
  endBinding?: { elementId?: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  name?: string;
  locked?: boolean;
}

interface ExcalidrawFile {
  type?: string;
  elements?: ExcalidrawElement[];
}

function mapArrowhead(v: string | null | undefined, defaultVal: Arrowhead): Arrowhead {
  if (!v) return "none";
  if (v === "dot") return "dot";
  if (v === "diamond") return "diamond";
  if (v === "arrow" || v === "triangle") return "arrow";
  return defaultVal;
}

/**
 * Parses an Excalidraw (.excalidraw / JSON) scene into Inkpair BoardElement items.
 * Handles rectangles, ellipses, diamonds, text (including container-bound labels),
 * freedraw ink, frames, lines, and bound arrows cleanly.
 */
export function parseExcalidrawToElements(raw: string | ExcalidrawFile): BoardElement[] {
  const data = (typeof raw === "string" ? JSON.parse(raw) : raw) as ExcalidrawFile;
  if (!Array.isArray(data.elements)) {
    throw new Error("Invalid Excalidraw file: missing elements array.");
  }

  const alive = data.elements.filter((el) => el && !el.isDeleted && typeof el.x === "number" && typeof el.y === "number");
  const boundTextByContainer = new Map<string, string>();
  for (const el of alive) {
    if (el.type === "text" && el.containerId && typeof el.text === "string") {
      const prev = boundTextByContainer.get(el.containerId);
      boundTextByContainer.set(el.containerId, prev ? `${prev}\n${el.text}` : el.text);
    }
  }

  const now = Date.now();
  const idMap = new Map<string, string>();
  alive.forEach((el, idx) => {
    idMap.set(el.id, `exc_${now.toString(36).slice(-4)}_${idx}_${el.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6)}`);
  });

  const out: BoardElement[] = [];
  let z = 1;
  for (const el of alive) {
    if (el.type === "text" && el.containerId) continue; // merged into parent shape
    const mappedId = idMap.get(el.id)!;
    const strokeDash = el.strokeStyle === "dashed" ? "dashed" : el.strokeStyle === "dotted" ? "dotted" : "solid";
    const fillColor = el.backgroundColor && el.backgroundColor !== "transparent" ? el.backgroundColor : "transparent";
    const opacity = typeof el.opacity === "number" ? Math.max(0.05, Math.min(1, el.opacity / 100)) : 1;
    const common = {
      id: mappedId,
      x: Math.round(el.x),
      y: Math.round(el.y),
      w: Math.max(8, Math.round(Math.abs(el.width || 120))),
      h: Math.max(8, Math.round(Math.abs(el.height || 64))),
      rotation: el.angle ?? 0,
      zIndex: z++,
      layer: "committed" as const,
      style: (el.roughness ?? 1) > 0 ? ("sketchy" as const) : ("crisp" as const),
      seed: Math.abs(Math.round(el.seed ?? z * 17)) || 1,
      strokeColor: el.strokeColor || "#1B1C1A",
      fillColor,
      strokeWidth: Math.max(1, el.strokeWidth ?? 2),
      strokeDash: strokeDash as "solid" | "dashed" | "dotted",
      opacity,
      locked: Boolean(el.locked),
      tags: ["excalidraw"],
      author: { kind: "human" as const, peerId: "import", displayName: "Excalidraw Import" },
      fontSize: Math.max(11, Math.min(48, el.fontSize ?? 15)),
      textAlign: (el.textAlign ?? "left") as "left" | "center" | "right",
      startArrow: "none" as Arrowhead,
      endArrow: "none" as Arrowhead,
      createdAt: now,
      updatedAt: now
    };

    const label = boundTextByContainer.get(el.id) ?? el.text ?? el.name;

    switch (el.type) {
      case "rectangle":
        out.push({ ...common, type: "rect", text: label });
        break;
      case "ellipse":
        out.push({ ...common, type: "ellipse", textAlign: "center", text: label });
        break;
      case "diamond":
        out.push({ ...common, type: "diamond", textAlign: "center", text: label });
        break;
      case "frame":
        out.push({ ...common, type: "frame", zIndex: 0, strokeDash: "dashed", text: el.name || label || "Frame" });
        break;
      case "text":
        out.push({ ...common, type: "text", text: el.text ?? "", fillColor: "transparent" });
        break;
      case "freedraw": {
        const pts: Point[] = (el.points ?? []).map(([px, py]) => ({ x: Math.round(el.x + px), y: Math.round(el.y + py) }));
        if (pts.length >= 2) {
          out.push({ ...common, type: "freehand", fillColor: "transparent", points: pts });
        }
        break;
      }
      case "arrow":
      case "line": {
        const pts: Point[] = (el.points ?? []).map(([px, py]) => ({ x: Math.round(el.x + px), y: Math.round(el.y + py) }));
        if (pts.length >= 2) {
          const minX = Math.min(...pts.map((p) => p.x));
          const minY = Math.min(...pts.map((p) => p.y));
          const maxX = Math.max(...pts.map((p) => p.x));
          const maxY = Math.max(...pts.map((p) => p.y));
          const fromId = el.startBinding?.elementId ? idMap.get(el.startBinding.elementId) : undefined;
          const toId = el.endBinding?.elementId ? idMap.get(el.endBinding.elementId) : undefined;
          out.push({
            ...common,
            type: el.type === "arrow" ? "arrow" : "line",
            x: minX,
            y: minY,
            w: Math.max(8, maxX - minX),
            h: Math.max(8, maxY - minY),
            fillColor: "transparent",
            points: pts,
            text: boundTextByContainer.get(el.id),
            from: fromId ? { elementId: fromId, port: "auto" } : undefined,
            to: toId ? { elementId: toId, port: "auto" } : undefined,
            startArrow: el.type === "arrow" ? mapArrowhead(el.startArrowhead, "none") : "none",
            endArrow: el.type === "arrow" ? mapArrowhead(el.endArrowhead, "arrow") : "none"
          });
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}
