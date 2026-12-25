import { ArrowDown, ArrowUp, Copy, Lock, Sparkles, Trash2, Unlock } from "lucide-react";
import type { BoardElement } from "@coframe/schema";

const STROKE_SWATCHES = ["#1B1C1A", "#6E2517", "#00696D", "#BA1A1A", "#1F6E43", "#8A5300"];
const FILL_SWATCHES = ["transparent", "#FFFFFF", "#FFF5DB", "#FFEDE9", "#E6F6F7", "#E9F5EE"];

interface SelectionToolbarProps {
  selected: BoardElement[];
  onPatch: (patch: Partial<BoardElement>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onBringForward: () => void;
  onSendBackward: () => void;
  onAskAi: () => void;
}

export function SelectionToolbar({
  selected,
  onPatch,
  onDuplicate,
  onDelete,
  onBringForward,
  onSendBackward,
  onAskAi
}: SelectionToolbarProps) {
  if (selected.length === 0) return null;
  const first = selected[0]!;
  const allLocked = selected.every((e) => e.locked);

  return (
    <div className="selection-bar floating-surface" role="toolbar" aria-label="Selected element styles">
      <div className="swatch-row" aria-label="Stroke color">
        {STROKE_SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            className={`swatch-btn ${first.strokeColor === c ? "active" : ""}`}
            style={{ background: c }}
            aria-label={`Stroke ${c}`}
            onClick={() => onPatch({ strokeColor: c })}
          />
        ))}
      </div>
      <span role="separator" aria-orientation="vertical" className="toolbar-sep" />
      <div className="swatch-row" aria-label="Fill color">
        {FILL_SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            className={`swatch-btn ${first.fillColor === c ? "active" : ""}`}
            style={{
              background: c === "transparent" ? "linear-gradient(135deg, transparent 45%, #ba1a1a 48%, #ba1a1a 52%, transparent 55%)" : c
            }}
            aria-label={`Fill ${c}`}
            onClick={() => onPatch({ fillColor: c })}
          />
        ))}
      </div>
      <span role="separator" aria-orientation="vertical" className="toolbar-sep" />
      <button
        type="button"
        className="tool-btn"
        title="Toggle dashed border"
        aria-pressed={first.strokeDash === "dashed"}
        onClick={() => onPatch({ strokeDash: first.strokeDash === "dashed" ? "solid" : "dashed" })}
      >
        {first.strokeDash === "dashed" ? "Dashed" : "Solid"}
      </button>
      <button
        type="button"
        className="tool-btn"
        title={allLocked ? "Unlock zone (allow AI edits)" : "Lock zone (block AI edits)"}
        aria-pressed={allLocked}
        onClick={() => onPatch({ locked: !allLocked })}
      >
        {allLocked ? <Lock size={14} aria-hidden="true" /> : <Unlock size={14} aria-hidden="true" />}
      </button>
      <button type="button" className="tool-btn" title="Bring forward" aria-label="Bring forward" onClick={onBringForward}>
        <ArrowUp size={14} aria-hidden="true" />
      </button>
      <button type="button" className="tool-btn" title="Send backward" aria-label="Send backward" onClick={onSendBackward}>
        <ArrowDown size={14} aria-hidden="true" />
      </button>
      <button type="button" className="tool-btn" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={onDuplicate}>
        <Copy size={14} aria-hidden="true" />
      </button>
      <button type="button" className="tool-btn" title="Ask AI about selection" onClick={onAskAi} style={{ color: "var(--secondary)" }}>
        <Sparkles size={14} aria-hidden="true" />
        Ask AI
      </button>
      <button type="button" className="tool-btn" title="Delete (Del)" aria-label="Delete" onClick={onDelete} style={{ color: "var(--danger)" }}>
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
