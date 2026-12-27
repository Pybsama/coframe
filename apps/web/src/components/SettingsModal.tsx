import { useEffect, useRef } from "react";
import { Download, FileCode2, FileText, ImageDown, RotateCcw, Settings, Upload, X } from "lucide-react";
import type { BoardTheme, GridStyle, RenderStyle } from "@coframe/schema";

export type AiEtiquette = "hands_free" | "ptt" | "ask_only";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  theme: BoardTheme;
  gridStyle: GridStyle;
  defaultStyle: RenderStyle;
  etiquette: AiEtiquette;
  markerSfxEnabled: boolean;
  onThemeChange: (t: BoardTheme) => void;
  onGridChange: (g: GridStyle) => void;
  onDefaultStyleChange: (s: RenderStyle) => void;
  onEtiquetteChange: (e: AiEtiquette) => void;
  onMarkerSfxChange: (enabled: boolean) => void;
  devMode?: boolean;
  onDevModeChange?: (enabled: boolean) => void;
  onExportPng: () => void;
  onExportSvg: () => void;
  onExportMarkdown: () => void;
  onExportAdr?: () => void;
  onExportStudySheet?: () => void;
  onExportBundle: () => void;
  onImportBundle: () => void;
  onClearBoard: () => void;
}

export function SettingsModal({
  open,
  onClose,
  theme,
  gridStyle,
  defaultStyle,
  etiquette,
  markerSfxEnabled,
  onThemeChange,
  onGridChange,
  onDefaultStyleChange,
  onEtiquetteChange,
  onMarkerSfxChange,
  devMode = false,
  onDevModeChange,
  onExportPng,
  onExportSvg,
  onExportMarkdown,
  onExportAdr,
  onExportStudySheet,
  onExportBundle,
  onImportBundle,
  onClearBoard
}: SettingsModalProps) {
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
      style={{ width: "min(560px, calc(100vw - 32px))" }}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="settings-title"
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <h1 id="settings-title">
              <Settings size={19} aria-hidden="true" />
              Canvas Settings &amp; Export
            </h1>
            <p className="dialog-subtitle">Surface theme, grid, team voice etiquette, and portable board exports.</p>
          </div>
          <button type="button" className="tool-btn" aria-label="Close settings" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="hub-grid" style={{ gap: 10 }}>
          <label className="provider-row">
            <strong style={{ fontSize: 12.5 }}>Canvas Theme</strong>
            <select className="field-select" value={theme} onChange={(e) => onThemeChange(e.target.value as BoardTheme)}>
              <option value="vellum">Sunlit Vellum</option>
              <option value="paper">Crisp White Paper</option>
              <option value="dark">Studio Dark</option>
              <option value="blueprint">Engineering Blueprint</option>
            </select>
          </label>
          <label className="provider-row">
            <strong style={{ fontSize: 12.5 }}>Background Grid</strong>
            <select className="field-select" value={gridStyle} onChange={(e) => onGridChange(e.target.value as GridStyle)}>
              <option value="grid">Drafting Grid</option>
              <option value="dots">Dot Matrix</option>
              <option value="ruled">Ruled Notebook</option>
              <option value="none">Blank Canvas</option>
            </select>
          </label>
          <label className="provider-row">
            <strong style={{ fontSize: 12.5 }}>Default Stroke Style</strong>
            <select className="field-select" value={defaultStyle} onChange={(e) => onDefaultStyleChange(e.target.value as RenderStyle)}>
              <option value="sketchy">Sketchy (Hand-drawn)</option>
              <option value="crisp">Crisp (Technical Vector)</option>
            </select>
          </label>
          <label className="provider-row">
            <strong style={{ fontSize: 12.5 }}>AI Voice Etiquette</strong>
            <select className="field-select" value={etiquette} onChange={(e) => onEtiquetteChange(e.target.value as AiEtiquette)}>
              <option value="hands_free">1-on-1 Hands-Free</option>
              <option value="ptt">Team Push-to-Talk</option>
              <option value="ask_only">Ask AI Only (Quiet)</option>
            </select>
          </label>
          <label className="provider-row" style={{ gridColumn: "1 / -1", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div>
              <strong style={{ fontSize: 12.5, display: "block" }}>Marker &amp; Turn Chime SFX</strong>
              <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>Subtle synthesized felt-tip pen sound &amp; soft chime when it&apos;s your turn</span>
            </div>
            <input
              type="checkbox"
              checked={markerSfxEnabled}
              onChange={(e) => onMarkerSfxChange(e.target.checked)}
              aria-label="Enable marker and turn chime sound effects"
              style={{ width: 16, height: 16, accentColor: "var(--secondary)" }}
            />
          </label>
          {onDevModeChange && (
            <label className="provider-row" style={{ gridColumn: "1 / -1", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div>
                <strong style={{ fontSize: 12.5, display: "block" }}>Developer &amp; MCP Mode</strong>
                <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>Show Connect Apps / MCP controls and scoped agent token minting</span>
              </div>
              <input
                type="checkbox"
                checked={devMode}
                onChange={(e) => onDevModeChange(e.target.checked)}
                aria-label="Enable Developer and MCP Mode"
                style={{ width: 16, height: 16, accentColor: "var(--secondary)" }}
              />
            </label>
          )}
        </div>

        <div>
          <div className="drawer-section-label">Export &amp; Import</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button type="button" className="drawer-cta secondary" onClick={onExportPng}>
              <ImageDown size={14} aria-hidden="true" /> Export PNG (2×)
            </button>
            <button type="button" className="drawer-cta secondary" onClick={onExportSvg}>
              <FileCode2 size={14} aria-hidden="true" /> Export SVG
            </button>
            <button type="button" className="drawer-cta secondary" onClick={onExportAdr ?? onExportMarkdown}>
              <FileText size={14} aria-hidden="true" /> Export ADR (.md)
            </button>
            {onExportStudySheet ? (
              <button type="button" className="drawer-cta secondary" onClick={onExportStudySheet}>
                <FileText size={14} aria-hidden="true" /> Export Study Sheet (.md)
              </button>
            ) : (
              <button type="button" className="drawer-cta secondary" onClick={onExportMarkdown}>
                <FileText size={14} aria-hidden="true" /> Export Markdown
              </button>
            )}
            <button type="button" className="drawer-cta secondary" style={{ gridColumn: "1 / -1" }} onClick={onExportBundle}>
              <Download size={14} aria-hidden="true" /> Export .wb Bundle
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button type="button" className="drawer-cta secondary" style={{ flex: 1 }} onClick={onImportBundle}>
              <Upload size={14} aria-hidden="true" /> Import .wb / .excalidraw
            </button>
            <button type="button" className="drawer-cta secondary" style={{ flex: 1 }} onClick={onClearBoard}>
              <RotateCcw size={14} aria-hidden="true" /> Clear Board
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
