import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Group,
  Lock,
  MessageSquare,
  Sparkles,
  Trash2,
  Ungroup,
  Unlock
} from "lucide-react";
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
  onAlign?: (mode: "left" | "center-h" | "right" | "top" | "center-v" | "bottom") => void;
  onDistribute?: (axis: "horizontal" | "vertical") => void;
  onGroup?: () => void;
  onUngroup?: () => void;
  onExportSelection?: () => void;
  onOpenComments?: () => void;
}

export function SelectionToolbar({
  selected,
  onPatch,
  onDuplicate,
  onDelete,
  onBringForward,
  onSendBackward,
  onAskAi,
  onAlign,
  onDistribute,
  onGroup,
  onUngroup,
  onExportSelection,
  onOpenComments
}: SelectionToolbarProps) {
  if (selected.length === 0) return null;
  const first = selected[0]!;
  const allLocked = selected.every((e) => e.locked);
  const hasGrouped = selected.some((e) => typeof e.meta?.groupId === "string");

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
      {selected.length >= 2 && onAlign && (
        <>
          <span role="separator" aria-orientation="vertical" className="toolbar-sep" />
          <button type="button" className="tool-btn" title="Align left" aria-label="Align left" onClick={() => onAlign("left")}>
            <AlignStartVertical size={14} aria-hidden="true" />
          </button>
          <button type="button" className="tool-btn" title="Align center horizontally" aria-label="Align center horizontally" onClick={() => onAlign("center-h")}>
            <AlignCenterVertical size={14} aria-hidden="true" />
          </button>
          <button type="button" className="tool-btn" title="Align top" aria-label="Align top" onClick={() => onAlign("top")}>
            <AlignStartHorizontal size={14} aria-hidden="true" />
          </button>
          <button type="button" className="tool-btn" title="Align middle vertically" aria-label="Align middle vertically" onClick={() => onAlign("center-v")}>
            <AlignCenterHorizontal size={14} aria-hidden="true" />
          </button>
          <button type="button" className="tool-btn" title="Align bottom" aria-label="Align bottom" onClick={() => onAlign("bottom")}>
            <AlignEndHorizontal size={14} aria-hidden="true" />
          </button>
        </>
      )}
      {selected.length >= 3 && onDistribute && (
        <>
          <button type="button" className="tool-btn" title="Distribute horizontally" aria-label="Distribute horizontally" onClick={() => onDistribute("horizontal")}>
            <AlignHorizontalSpaceAround size={14} aria-hidden="true" />
          </button>
          <button type="button" className="tool-btn" title="Distribute vertically" aria-label="Distribute vertically" onClick={() => onDistribute("vertical")}>
            <AlignVerticalSpaceAround size={14} aria-hidden="true" />
          </button>
        </>
      )}
      {selected.length >= 2 && onGroup && (
        <button type="button" className="tool-btn" title="Group (Ctrl+G)" aria-label="Group selection" onClick={onGroup}>
          <Group size={14} aria-hidden="true" />
        </button>
      )}
      {hasGrouped && onUngroup && (
        <button type="button" className="tool-btn" title="Ungroup (Ctrl+Shift+G)" aria-label="Ungroup selection" onClick={onUngroup}>
          <Ungroup size={14} aria-hidden="true" />
        </button>
      )}
      <span role="separator" aria-orientation="vertical" className="toolbar-sep" />
      <button
        type="button"
        className="tool-btn"
        title={allLocked ? "Unlock zone (allow AI edits)" : "Lock zone (block AI edits)"}
        aria-pressed={allLocked}
        onClick={() => onPatch({ locked: !allLocked })}
      >
        {allLocked ? <Lock size={14} aria-hidden="true" /> : <Unlock size={14} aria-hidden="true" />}
      </button>
      {selected.length === 1 && onOpenComments && (
        <button type="button" className="tool-btn" title="Comments" aria-label="Comments" onClick={onOpenComments}>
          <MessageSquare size={14} aria-hidden="true" />
        </button>
      )}
      <button type="button" className="tool-btn" title="Bring forward" aria-label="Bring forward" onClick={onBringForward}>
        <ArrowUp size={14} aria-hidden="true" />
      </button>
      <button type="button" className="tool-btn" title="Send backward" aria-label="Send backward" onClick={onSendBackward}>
        <ArrowDown size={14} aria-hidden="true" />
      </button>
      <button type="button" className="tool-btn" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={onDuplicate}>
        <Copy size={14} aria-hidden="true" />
      </button>
      {onExportSelection && (
        <button type="button" className="tool-btn" title="Export selection PNG" aria-label="Export selection PNG" onClick={onExportSelection}>
          <Download size={14} aria-hidden="true" />
        </button>
      )}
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
