import { useEffect } from "react";
import { ArrowDown, ArrowUp, Copy, FolderPlus, Lock, Maximize2, Sparkles, Trash2 } from "lucide-react";

interface ContextMenuProps {
  menu: { hitId: string | null; screenX: number; screenY: number } | null;
  onClose: () => void;
  onAskAi: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleLock: () => void;
  onBringForward: () => void;
  onSendBackward: () => void;
  onFitBoard: () => void;
  onCreateSubBoard: () => void;
}

export function ContextMenu({
  menu,
  onClose,
  onAskAi,
  onDuplicate,
  onDelete,
  onToggleLock,
  onBringForward,
  onSendBackward,
  onFitBoard,
  onCreateSubBoard
}: ContextMenuProps) {
  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const left = Math.max(8, Math.min(menu.screenX, window.innerWidth - 210));
  const top = Math.max(8, Math.min(menu.screenY, window.innerHeight - 280));

  return (
    <div
      className="ctx-menu floating-surface"
      style={{ left, top }}
      role="menu"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {menu.hitId ? (
        <>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onAskAi(); onClose(); }}>
            <Sparkles size={14} color="var(--secondary)" aria-hidden="true" /> Ask AI about this
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onDuplicate(); onClose(); }}>
            <Copy size={14} aria-hidden="true" /> Duplicate
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onToggleLock(); onClose(); }}>
            <Lock size={14} aria-hidden="true" /> Toggle Lock Zone
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onBringForward(); onClose(); }}>
            <ArrowUp size={14} aria-hidden="true" /> Bring Forward
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onSendBackward(); onClose(); }}>
            <ArrowDown size={14} aria-hidden="true" /> Send Backward
          </button>
          <div className="ctx-sep" />
          <button type="button" role="menuitem" className="ctx-item danger" onClick={() => { onDelete(); onClose(); }}>
            <Trash2 size={14} aria-hidden="true" /> Delete
          </button>
        </>
      ) : (
        <>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onFitBoard(); onClose(); }}>
            <Maximize2 size={14} aria-hidden="true" /> Fit Board to View
          </button>
          <button type="button" role="menuitem" className="ctx-item" onClick={() => { onCreateSubBoard(); onClose(); }}>
            <FolderPlus size={14} aria-hidden="true" /> Create Nested Sub-Board
          </button>
        </>
      )}
    </div>
  );
}
