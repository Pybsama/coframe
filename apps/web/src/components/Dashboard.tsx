import { useRef, useState } from "react";
import {
  Copy,
  Download,
  FolderKanban,
  KeyRound,
  Moon,
  Network,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Upload
} from "lucide-react";
import type { BoardListEntry } from "@inkpair/canvas-engine";
import { BOARD_TEMPLATE_CATALOG, BUILTIN_MODE_PACKS } from "@inkpair/mode-packs";
import type { PlatformBridge } from "@inkpair/platform";
import type { ModularPipelineConfig } from "@inkpair/providers";
import type { BoardTemplateId, BoardTheme, GridStyle, ModeId, ProviderId, RenderStyle } from "@inkpair/schema";
import { ProviderSettingsView, type LiveVoicePrefs } from "./ProviderSettingsView";
import { BrandMark } from "./BrandMark";
import { TemplatePreview } from "./TemplatePreview";
import type { AiEtiquette } from "./SettingsModal";

export type DashboardTab = "boards" | "keys" | "mcp" | "settings";

interface DashboardProps {
  boards: BoardListEntry[];
  activeBoardId: string;
  platform: PlatformBridge;
  activeProvider: ProviderId;
  voicePrefs: LiveVoicePrefs;
  onVoicePrefsChange: (next: LiveVoicePrefs) => void;
  modularConfig: ModularPipelineConfig;
  theme: BoardTheme;
  gridStyle: GridStyle;
  defaultStyle: RenderStyle;
  etiquette: AiEtiquette;
  collabConnected: boolean;
  sseConnected: boolean;
  onOpenBoard: (id: string) => void;
  onCreateBoard: (title: string, modeId: ModeId, template: BoardTemplateId) => void;
  onRenameBoard: (id: string, title: string) => void;
  onDuplicateBoard: (id: string) => void;
  onExportBoard: (id: string) => void;
  onDeleteBoard: (id: string) => void;
  onImportBundle: () => void;
  onSelectProvider: (id: ProviderId) => void;
  onModularConfigChange: (cfg: ModularPipelineConfig) => void;
  onThemeChange: (t: BoardTheme) => void;
  onGridChange: (g: GridStyle) => void;
  onDefaultStyleChange: (s: RenderStyle) => void;
  onEtiquetteChange: (e: AiEtiquette) => void;
  onStatus: (msg: string) => void;
  onStartDemo?: () => void;
  devMode?: boolean;
  onDevModeChange?: (enabled: boolean) => void;
}

export function Dashboard({
  boards,
  activeBoardId,
  platform,
  activeProvider,
  voicePrefs,
  onVoicePrefsChange,
  modularConfig,
  theme,
  gridStyle,
  defaultStyle,
  etiquette,
  collabConnected,
  sseConnected,
  onOpenBoard,
  onCreateBoard,
  onRenameBoard,
  onDuplicateBoard,
  onExportBoard,
  onDeleteBoard,
  onImportBundle,
  onSelectProvider,
  onModularConfigChange,
  onThemeChange,
  onGridChange,
  onDefaultStyleChange,
  onEtiquetteChange,
  onStatus,
  onStartDemo,
  devMode = false,
  onDevModeChange
}: DashboardProps) {
  const [tab, setTab] = useState<DashboardTab>("boards");
  const [query, setQuery] = useState("");
  const [templateCat, setTemplateCat] = useState<"All" | "Work & Planning" | "Learning" | "Kids & Fun">("All");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameCancelledRef = useRef(false);

  const visibleTemplates =
    templateCat === "All"
      ? BOARD_TEMPLATE_CATALOG
      : BOARD_TEMPLATE_CATALOG.filter((t) => t.category === templateCat);

  const filtered = boards.filter((b) =>
    b.title.toLowerCase().includes(query.trim().toLowerCase()) ||
    b.modeId.toLowerCase().includes(query.trim().toLowerCase())
  );

  const navItems: Array<{ id: DashboardTab; label: string; icon: React.ReactNode }> = [
    { id: "boards", label: "Whiteboards", icon: <FolderKanban size={16} aria-hidden="true" /> },
    { id: "keys", label: "AI & Keys", icon: <KeyRound size={16} aria-hidden="true" /> },
    ...(devMode ? [{ id: "mcp" as const, label: "MCP & Apps", icon: <Network size={16} aria-hidden="true" /> }] : []),
    { id: "settings", label: "Settings", icon: <Settings size={16} aria-hidden="true" /> }
  ];

  return (
    <div className="dash-shell">
      <aside className="dash-sidebar" aria-label="Dashboard navigation">
        <div className="dash-brand">
          <BrandMark size={34} />
          <div>
            <div style={{ fontFamily: "var(--font-ui)", fontWeight: 700, fontSize: 15 }}>Inkpair</div>
            <div style={{ fontSize: 11, color: "var(--ink-muted)", fontFamily: "var(--font-mono)" }}>Voice AI Studio</div>
          </div>
        </div>

        <nav className="dash-nav" aria-label="Dashboard sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="dash-nav-btn"
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="dash-sidebar-foot">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span className="status-pill sync">
              <span className="status-dot" aria-hidden="true" />
              {collabConnected ? "Server Live" : sseConnected ? "Agent Ready" : "Local First"}
            </span>
            <button
              type="button"
              className="tool-btn"
              style={{ minInlineSize: 28, minBlockSize: 28, border: "1px solid var(--border)" }}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark mode"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              onClick={() => onThemeChange(theme === "dark" ? "vellum" : "dark")}
            >
              {theme === "dark" ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            </button>
          </div>
          <div style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 6 }}>
            Active: <code style={{ fontFamily: "var(--font-mono)" }}>{activeProvider}</code>
          </div>
        </div>
      </aside>

      <main className="dash-main">
        {tab === "boards" && (
          <div className="dash-content">
            <div className="dash-header">
              <div>
                <h1 className="dash-title">Whiteboards</h1>
                <p className="dash-sub">Start a blank canvas, pick a template, or reopen any saved session.</p>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {onStartDemo && (
                  <button
                    type="button"
                    className="drawer-cta secondary"
                    style={{ width: "auto", borderColor: "var(--secondary)", color: "var(--secondary)" }}
                    onClick={onStartDemo}
                  >
                    <Sparkles size={15} aria-hidden="true" /> Watch Live Demo
                  </button>
                )}
                <button type="button" className="drawer-cta secondary" style={{ width: "auto" }} onClick={onImportBundle}>
                  <Upload size={15} aria-hidden="true" /> Import .wb
                </button>
                <button
                  type="button"
                  className="drawer-cta"
                  style={{ width: "auto" }}
                  onClick={() => onCreateBoard("Untitled Board", "co-thinker", "blank")}
                >
                  <Plus size={16} aria-hidden="true" /> New Whiteboard
                </button>
              </div>
            </div>

            <section aria-label="Start from template">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                <div className="drawer-section-label" style={{ margin: 0 }}>Quick Start Templates</div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }} role="tablist" aria-label="Template categories">
                  {(["All", "Work & Planning", "Learning", "Kids & Fun"] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={templateCat === cat}
                      className={`pill-btn ${templateCat === cat ? "accept" : ""}`}
                      style={{ fontSize: 11.5, padding: "3px 9px" }}
                      onClick={() => setTemplateCat(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
              <div className="dash-template-grid">
                {visibleTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="dash-template-card"
                    onClick={() => onCreateBoard(tpl.id === "blank" ? "Untitled Board" : tpl.title, tpl.modeId, tpl.id)}
                  >
                    <TemplatePreview template={tpl.id} />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong>{tpl.title}</strong>
                      <span className="status-pill byok">{BUILTIN_MODE_PACKS[tpl.modeId].name}</span>
                    </div>
                    <span style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>{tpl.description}</span>
                  </button>
                ))}
              </div>
            </section>

            <section aria-label="Saved whiteboards">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
                <div className="drawer-section-label" style={{ margin: 0 }}>
                  Your Whiteboards ({filtered.length})
                </div>
                <div style={{ position: "relative", minWidth: 220 }}>
                  <Search size={14} color="var(--ink-muted)" aria-hidden="true" style={{ position: "absolute", left: 10, top: 9 }} />
                  <input
                    className="field-input"
                    style={{ paddingLeft: 30 }}
                    placeholder="Search boards…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Search whiteboards"
                  />
                </div>
              </div>

              <div className="dash-board-grid">
                {filtered.map((b) => (
                  <article key={b.id} className="dash-board-card">
                    {renamingId === b.id ? (
                      <input
                        className="field-input"
                        autoFocus
                        value={renameDraft}
                        aria-label={`Rename ${b.title}`}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onFocus={() => {
                          renameCancelledRef.current = false;
                        }}
                        onBlur={() => {
                          if (!renameCancelledRef.current && renameDraft.trim()) {
                            onRenameBoard(b.id, renameDraft.trim());
                          }
                          renameCancelledRef.current = false;
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            renameCancelledRef.current = true;
                            setRenamingId(null);
                          }
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            renameCancelledRef.current = false;
                            if (renameDraft.trim()) onRenameBoard(b.id, renameDraft.trim());
                            setRenamingId(null);
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="dash-board-open"
                        onClick={() => onOpenBoard(b.id)}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <strong style={{ fontSize: 14.5, fontFamily: "var(--font-ui)" }}>{b.title}</strong>
                          <span className="status-pill" style={{ background: "var(--surface-container)", color: "var(--ink-muted)" }}>
                            {BUILTIN_MODE_PACKS[b.modeId]?.name ?? b.modeId}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--ink-muted)", fontFamily: "var(--font-mono)" }}>
                          {b.parentBoardId ? "Sub-board · " : ""}
                          Updated {new Date(b.updatedAt).toLocaleString()}
                        </div>
                      </button>
                    )}
                    <div className="dash-board-actions">
                      <button type="button" className="pill-btn accept" onClick={() => onOpenBoard(b.id)}>
                        Open
                      </button>
                      <div style={{ display: "inline-flex", gap: 2 }}>
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ minInlineSize: 28, minBlockSize: 28 }}
                          aria-label={`Rename ${b.title}`}
                          title="Rename"
                          onClick={() => { setRenamingId(b.id); setRenameDraft(b.title); }}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ minInlineSize: 28, minBlockSize: 28 }}
                          aria-label={`Duplicate ${b.title}`}
                          title="Duplicate"
                          onClick={() => onDuplicateBoard(b.id)}
                        >
                          <Copy size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ minInlineSize: 28, minBlockSize: 28 }}
                          aria-label={`Export ${b.title}`}
                          title="Export .wb"
                          onClick={() => onExportBoard(b.id)}
                        >
                          <Download size={13} aria-hidden="true" />
                        </button>
                        {boards.length > 1 && (
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ minInlineSize: 28, minBlockSize: 28, color: "var(--danger)" }}
                            aria-label={`Delete ${b.title}`}
                            title="Delete"
                            onClick={() => onDeleteBoard(b.id)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === "keys" && (
          <div className="dash-content">
            <div className="dash-header">
              <div>
                <h1 className="dash-title">AI &amp; API Keys</h1>
                <p className="dash-sub">
                  Save your Gemini, OpenAI, or local/open-source endpoint once — every whiteboard uses it automatically.
                </p>
              </div>
            </div>
            <ProviderSettingsView
              section="all"
              platform={platform}
              roomId={activeBoardId}
              activeProvider={activeProvider}
              voicePrefs={voicePrefs}
              onVoicePrefsChange={onVoicePrefsChange}
              onSelectProvider={onSelectProvider}
              modularConfig={modularConfig}
              onModularConfigChange={onModularConfigChange}
              onStatus={onStatus}
            />
          </div>
        )}

        {tab === "mcp" && (
          <div className="dash-content">
            <div className="dash-header">
              <div>
                <h1 className="dash-title">MCP &amp; Connected Apps</h1>
                <p className="dash-sub">
                  Plug Claude Code, Codex, Cursor, Claude Web, Gemini Web, or ChatGPT Web into any Inkpair room.
                </p>
              </div>
            </div>
            <ProviderSettingsView
              section="mcp"
              platform={platform}
              roomId={activeBoardId}
              activeProvider={activeProvider}
              voicePrefs={voicePrefs}
              onVoicePrefsChange={onVoicePrefsChange}
              onSelectProvider={onSelectProvider}
              modularConfig={modularConfig}
              onModularConfigChange={onModularConfigChange}
              onStatus={onStatus}
            />
          </div>
        )}

        {tab === "settings" && (
          <div className="dash-content">
            <div className="dash-header">
              <div>
                <h1 className="dash-title">Default Settings</h1>
                <p className="dash-sub">Global appearance, canvas defaults, and voice etiquette across all boards.</p>
              </div>
            </div>

            <div className="hub-grid">
              <label className="hub-card">
                <strong style={{ fontSize: 13.5 }}>Default Canvas Theme</strong>
                <select className="field-select" value={theme} onChange={(e) => onThemeChange(e.target.value as BoardTheme)}>
                  <option value="vellum">Sunlit Vellum</option>
                  <option value="paper">Crisp White Paper</option>
                  <option value="dark">Studio Dark</option>
                  <option value="blueprint">Engineering Blueprint</option>
                </select>
              </label>

              <label className="hub-card">
                <strong style={{ fontSize: 13.5 }}>Default Background Grid</strong>
                <select className="field-select" value={gridStyle} onChange={(e) => onGridChange(e.target.value as GridStyle)}>
                  <option value="grid">Drafting Grid</option>
                  <option value="dots">Dot Matrix</option>
                  <option value="ruled">Ruled Notebook</option>
                  <option value="none">Blank Canvas</option>
                </select>
              </label>

              <label className="hub-card">
                <strong style={{ fontSize: 13.5 }}>Default Stroke Style</strong>
                <select className="field-select" value={defaultStyle} onChange={(e) => onDefaultStyleChange(e.target.value as RenderStyle)}>
                  <option value="sketchy">Sketchy (Hand-drawn)</option>
                  <option value="crisp">Crisp (Technical Vector)</option>
                </select>
              </label>

              <label className="hub-card">
                <strong style={{ fontSize: 13.5 }}>AI Voice Etiquette</strong>
                <select className="field-select" value={etiquette} onChange={(e) => onEtiquetteChange(e.target.value as AiEtiquette)}>
                  <option value="hands_free">1-on-1 Hands-Free</option>
                  <option value="ptt">Team Push-to-Talk</option>
                  <option value="ask_only">Ask AI Only (Quiet)</option>
                </select>
              </label>
            </div>

            {onDevModeChange && (
              <label
                className="hub-card"
                style={{ marginTop: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer" }}
              >
                <div>
                  <strong style={{ fontSize: 13.5, display: "block" }}>Developer &amp; MCP Mode</strong>
                  <span style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>
                    Show MCP server setup, Connect Apps toolbar button, and scoped agent token minting.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={devMode}
                  onChange={(e) => onDevModeChange(e.target.checked)}
                  aria-label="Enable Developer and MCP Mode"
                  style={{ width: 17, height: 17, accentColor: "var(--secondary)" }}
                />
              </label>
            )}

            <div className="hub-card" style={{ marginTop: 14 }}>
              <div className="hub-card-head">
                <span>Key Storage &amp; Privacy</span>
                <span className="status-pill byok">{platform.secrets.storageLabel}</span>
              </div>
              <p style={{ margin: 0, fontSize: 13, color: "var(--ink-muted)" }}>
                Direct BYOK keys stay in your browser (or OS keychain in the native Desktop App). Hosted server sessions use
                short-lived ephemeral WebRTC tokens.
              </p>
              <div>
                <button type="button" className="pill-btn accept" onClick={() => setTab("keys")}>
                  Manage API Keys &amp; Providers
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
