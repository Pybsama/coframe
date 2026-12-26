import { useEffect, useMemo, useRef, useState } from "react";
import { Command, CornerDownLeft, Search } from "lucide-react";

export interface CommandPaletteItem {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: CommandPaletteItem[];
}

export function CommandPalette({ open, onClose, items }: CommandPaletteProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q) ||
        (it.keywords?.toLowerCase().includes(q) ?? false)
    );
  }, [items, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0);
  }, [filtered.length, activeIndex]);

  const execute = (item: CommandPaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <dialog
      ref={ref}
      className="coframe-dialog cmd-palette-dialog"
      style={{ width: "min(560px, calc(100vw - 24px))", padding: 0 }}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-label="Command palette"
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onClose();
      }}
    >
      <div className="cmd-palette-inner">
        <div className="cmd-palette-head">
          <Search size={16} color="var(--ink-muted)" aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmd-palette-input"
            placeholder="Jump to a tool, mode, template, layout, or export…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (e.nativeEvent.isComposing) return;
                execute(filtered[activeIndex]);
              }
            }}
          />
          <span className="cmd-kbd">Esc</span>
        </div>

        <div className="cmd-palette-list" role="listbox" aria-label="Commands">
          {filtered.length === 0 ? (
            <div style={{ padding: "20px 14px", textAlign: "center", fontSize: 13, color: "var(--ink-muted)" }}>
              No matching commands
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`cmd-palette-item ${idx === activeIndex ? "active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => execute(item)}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span className="cmd-group-pill">{item.group}</span>
                  <span>{item.label}</span>
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {item.shortcut && <kbd className="cmd-kbd">{item.shortcut}</kbd>}
                  {idx === activeIndex && <CornerDownLeft size={12} color="var(--ink-muted)" aria-hidden="true" />}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="cmd-palette-foot">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Command size={11} aria-hidden="true" />K to toggle anytime
          </span>
          <span>↑↓ navigate · ↵ run</span>
        </div>
      </div>
    </dialog>
  );
}
