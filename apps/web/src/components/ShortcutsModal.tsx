import { useEffect, useRef } from "react";
import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS = [
  {
    title: "Drawing & Tools",
    rows: [
      ["V / H", "Select / Pan hand"],
      ["P / M / L", "Pen / Highlighter / Laser pointer"],
      ["R / O / D", "Rectangle / Ellipse / Diamond"],
      ["S / A / T / F", "Sticky / Arrow / Text / Frame"],
      ["E", "Eraser"],
      ["Alt + drag", "Disable magnetic snap guides"]
    ]
  },
  {
    title: "Editing & Navigation",
    rows: [
      ["Double-click", "Edit text or arrow label"],
      ["Ctrl/Cmd + K", "Command palette (jump to anything)"],
      ["Ctrl/Cmd + Z", "Undo (Shift to Redo)"],
      ["Ctrl/Cmd + Shift + M", "Cycle workspace lens"],
      ["Ctrl/Cmd + Shift + L", "Auto-Tidy flow layout"],
      ["Ctrl/Cmd + G", "Group (Shift to Ungroup)"],
      ["Ctrl/Cmd + C / V / D", "Copy / Paste / Duplicate"],
      ["Ctrl/Cmd + Wheel", "Zoom at cursor"],
      ["Space + drag", "Pan canvas quickly"],
      ["?", "Open keyboard shortcuts"]
    ]
  }
] as const;

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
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
      style={{ width: "min(620px, calc(100vw - 32px))" }}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="shortcuts-title"
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <h1 id="shortcuts-title">
              <Keyboard size={19} color="var(--secondary)" aria-hidden="true" />
              Keyboard Shortcuts
            </h1>
            <p className="dialog-subtitle">Fast hands-on canvas control alongside live voice.</p>
          </div>
          <button type="button" className="tool-btn" aria-label="Close shortcuts" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="hub-grid" style={{ gap: 14 }}>
          {GROUPS.map((g) => (
            <section key={g.title} className="hub-card" style={{ gap: 6 }}>
              <div className="drawer-section-label" style={{ margin: 0 }}>{g.title}</div>
              {g.rows.map(([keys, desc]) => (
                <div
                  key={keys}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, fontSize: 12.5 }}
                >
                  <span style={{ color: "var(--ink-muted)" }}>{desc}</span>
                  <kbd
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 11,
                      background: "var(--surface-container)",
                      border: "1px solid var(--border)",
                      borderRadius: 4,
                      padding: "2px 6px",
                      whiteSpace: "nowrap"
                    }}
                  >
                    {keys}
                  </kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
