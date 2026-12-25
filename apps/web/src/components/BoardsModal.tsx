import { useEffect, useRef } from "react";
import { FolderOpen, Plus, Trash2, Upload, X } from "lucide-react";
import type { BoardListEntry } from "@coframe/canvas-engine";
import type { ModeId } from "@coframe/schema";

interface BoardsModalProps {
  open: boolean;
  onClose: () => void;
  boards: BoardListEntry[];
  activeBoardId: string;
  onSelectBoard: (id: string) => void;
  onCreateBoard: (title: string, modeId: ModeId, template: "blank" | "raft" | "system-design" | "workshop") => void;
  onDeleteBoard: (id: string) => void;
  onImportBundle: () => void;
}

export function BoardsModal({
  open,
  onClose,
  boards,
  activeBoardId,
  onSelectBoard,
  onCreateBoard,
  onDeleteBoard,
  onImportBundle
}: BoardsModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="coframe-dialog"
      style={{ width: "min(680px, calc(100vw - 32px))" }}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="boards-title"
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <h1 id="boards-title">
              <FolderOpen size={19} color="var(--primary)" aria-hidden="true" />
              Boards &amp; Templates
            </h1>
            <p className="dialog-subtitle">Create a blank canvas, start from a template, or open any saved board.</p>
          </div>
          <button type="button" className="tool-btn" aria-label="Close boards" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="hub-grid" style={{ gap: 8 }}>
          {(
            [
              ["blank", "Blank Canvas", "co-thinker", "Empty sunlit canvas for fresh thinking"],
              ["raft", "Raft Consensus Study", "tutor", "Interactive distributed systems lesson"],
              ["system-design", "System Design", "architect", "Realtime gateway, CRDT, Redis & DB"],
              ["workshop", "Team Workshop", "facilitator", "Ideas, risks & next-actions board"]
            ] as const
          ).map(([tpl, title, mode, desc]) => (
            <button
              key={tpl}
              type="button"
              className="provider-row"
              style={{ textAlign: "left", cursor: "pointer" }}
              onClick={() => {
                onCreateBoard(tpl === "blank" ? "Untitled Board" : title, mode, tpl);
                onClose();
              }}
            >
              <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5 }}>
                <Plus size={14} color="var(--primary)" aria-hidden="true" />
                {title}
              </strong>
              <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{desc}</span>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: 12.5, fontFamily: "var(--font-mono)", color: "var(--ink-muted)" }}>
            SAVED BOARDS ({boards.length})
          </strong>
          <button type="button" className="pill-btn" onClick={() => { onImportBundle(); onClose(); }}>
            <Upload size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: "-2px" }} />
            Import .wb Bundle
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
          {boards.map((b) => (
            <div
              key={b.id}
              className={`provider-row ${b.id === activeBoardId ? "active" : ""}`}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
            >
              <button
                type="button"
                style={{ border: "none", background: "transparent", textAlign: "left", cursor: "pointer", flex: 1, padding: 0 }}
                onClick={() => { onSelectBoard(b.id); onClose(); }}
              >
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{b.title}</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-muted)", fontFamily: "var(--font-mono)" }}>
                  {b.modeId} · {b.parentBoardId ? "sub-board" : "root"} · {new Date(b.updatedAt).toLocaleDateString()}
                </div>
              </button>
              {boards.length > 1 && (
                <button
                  type="button"
                  className="tool-btn"
                  aria-label={`Delete ${b.title}`}
                  onClick={() => onDeleteBoard(b.id)}
                >
                  <Trash2 size={14} color="var(--danger)" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}
