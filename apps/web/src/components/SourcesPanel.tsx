import { useRef, useState } from "react";
import {
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Plus,
  StickyNote,
  Trash2,
  Upload
} from "lucide-react";
import { extractSourceFromFile, makeSourceExcerpt, type SourceItem } from "@coframe/ai-core";

interface SourcesPanelProps {
  sources: SourceItem[];
  onAddSources: (items: SourceItem[]) => void;
  onRemoveSource: (id: string) => void;
  onInsertImageToBoard?: (dataUrl: string, name: string) => void;
  onStatus: (msg: string) => void;
}

export function SourcesPanel({
  sources,
  onAddSources,
  onRemoveSource,
  onInsertImageToBoard,
  onStatus
}: SourcesPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const added: SourceItem[] = [];
      for (const f of files) {
        if (f.size > 15 * 1024 * 1024) {
          setError(`"${f.name}" exceeds 15 MB limit.`);
          continue;
        }
        added.push(await extractSourceFromFile(f));
      }
      if (added.length > 0) {
        onAddSources(added);
        onStatus(`Added ${added.length} source(s) for AI reference`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read file.");
    } finally {
      setBusy(false);
    }
  };

  const handleFetchUrl = async () => {
    const raw = urlDraft.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/sources/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalized })
      });
      const data = (await res.json().catch(() => null)) as
        | { title?: string; url?: string; text?: string; error?: string }
        | null;
      if (!res.ok || !data?.text) {
        throw new Error(data?.error ?? `Could not fetch URL (HTTP ${res.status}).`);
      }
      const item: SourceItem = {
        id: `src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: "link",
        name: data.title || new URL(normalized).hostname,
        url: data.url || normalized,
        mimeType: "text/html",
        sizeBytes: data.text.length,
        charCount: data.text.length,
        excerpt: makeSourceExcerpt(data.text),
        text: data.text,
        addedAt: Date.now()
      };
      onAddSources([item]);
      setUrlDraft("");
      onStatus(`Fetched link "${item.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch link.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = () => {
    const body = noteBody.trim();
    if (!body) return;
    const item: SourceItem = {
      id: `src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: "note",
      name: noteTitle.trim() || makeSourceExcerpt(body, 40),
      mimeType: "text/plain",
      sizeBytes: body.length,
      charCount: body.length,
      excerpt: makeSourceExcerpt(body),
      text: body,
      addedAt: Date.now()
    };
    onAddSources([item]);
    setNoteTitle("");
    setNoteBody("");
    setNoteOpen(false);
    onStatus(`Added note "${item.name}"`);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept=".pdf,.docx,.txt,.md,.csv,.json,.xml,.html,.htm,.yaml,.yml,.log,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.sql,.css,image/*"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <div
        className={`source-dropzone${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer?.files?.length) void handleFiles(e.dataTransfer.files);
        }}
      >
        <Upload size={18} color="var(--secondary)" aria-hidden="true" />
        <div style={{ fontSize: 12.5, fontWeight: 600 }}>Drop files here</div>
        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
          PDF, DOCX, MD, TXT, CSV, JSON, code &amp; images
        </div>
        <button
          type="button"
          className="pill-btn"
          style={{ marginTop: 4 }}
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          {busy ? <Loader2 size={12} className="spin" aria-hidden="true" /> : "Browse files"}
        </button>
      </div>

      <div style={{ display: "flex", gap: 5 }}>
        <input
          className="field-input"
          style={{ fontSize: 12 }}
          placeholder="Paste a URL / link to reference…"
          value={urlDraft}
          onChange={(e) => setUrlDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              void handleFetchUrl();
            }
          }}
          aria-label="Reference URL"
        />
        <button
          type="button"
          className="pill-btn accept"
          disabled={busy || !urlDraft.trim()}
          aria-label="Fetch reference link"
          onClick={() => void handleFetchUrl()}
        >
          {busy ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <Globe size={13} aria-hidden="true" />}
        </button>
      </div>

      <div>
        <button
          type="button"
          className="pill-btn"
          style={{ width: "100%", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}
          onClick={() => setNoteOpen((v) => !v)}
        >
          <Plus size={12} aria-hidden="true" />
          {noteOpen ? "Hide note editor" : "Paste text snippet"}
        </button>
        {noteOpen && (
          <div className="provider-row" style={{ marginTop: 6, gap: 6 }}>
            <input
              className="field-input"
              style={{ fontSize: 12 }}
              placeholder="Title (optional)"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
            />
            <textarea
              className="field-textarea"
              rows={3}
              style={{ fontSize: 12 }}
              placeholder="Paste syllabus, spec, notes, or excerpts…"
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
            />
            <button type="button" className="pill-btn accept" disabled={!noteBody.trim()} onClick={handleAddNote}>
              Save snippet
            </button>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          style={{
            fontSize: 11.5,
            color: "var(--danger)",
            background: "var(--danger-soft)",
            borderRadius: "var(--radius-xs)",
            padding: "6px 8px"
          }}
        >
          {error}
        </div>
      )}

      <div>
        <div className="drawer-section-label">Attached ({sources.length})</div>
        {sources.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            No references yet. Drop PDFs, notes, code, or links — AI will search and cite them alongside web search.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {sources.map((s) => (
              <div key={s.id} className="source-item">
                <span className="source-icon" aria-hidden="true">
                  {s.kind === "link" ? (
                    <Globe size={13} color="var(--secondary)" />
                  ) : s.kind === "image" ? (
                    <ImageIcon size={13} color="var(--primary)" />
                  ) : s.kind === "note" ? (
                    <StickyNote size={13} color="var(--ink-muted)" />
                  ) : (
                    <FileText size={13} color="var(--secondary)" />
                  )}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="source-name" title={s.url ?? s.name}>
                    {s.name}
                  </div>
                  <div className="source-meta">
                    {s.kind === "link" ? "Link" : s.kind === "image" ? "Image" : `${Math.max(1, Math.round(s.charCount / 1000))}k chars`}
                  </div>
                  {s.kind === "image" && s.dataUrl && onInsertImageToBoard && (
                    <button
                      type="button"
                      className="pill-btn"
                      style={{ marginTop: 4, padding: "2px 7px", fontSize: 10.5 }}
                      onClick={() => onInsertImageToBoard(s.dataUrl!, s.name)}
                    >
                      Place on board
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="tool-btn"
                  style={{ minInlineSize: 24, minBlockSize: 24, padding: 2 }}
                  aria-label={`Remove ${s.name}`}
                  onClick={() => onRemoveSource(s.id)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
