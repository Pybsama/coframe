import { useEffect, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Mic,
  PencilRuler,
  Plus,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import { BUILTIN_MODE_PACKS } from "@coframe/mode-packs";
import type { CaptionEntry, MemoryEntry, ModeId, ProviderId } from "@coframe/schema";

export interface AiTraceItem {
  id: string;
  label: string;
  elementId?: string;
  timestamp: number;
}

interface TeammateDrawerProps {
  open: boolean;
  onClose: () => void;
  liveActive: boolean;
  voiceReplyEnabled: boolean;
  micLevel: number;
  pttActive: boolean;
  aiBusy: boolean;
  aiStateLabel: string;
  visionEnabled: boolean;
  modeId: ModeId;
  providerId: ProviderId;
  captions: CaptionEntry[];
  trace: AiTraceItem[];
  memory: MemoryEntry[];
  waitingPrompt: string | null;
  lastError: string | null;
  onToggleLive: () => void;
  onToggleVoiceReply: () => void;
  onToggleVision: () => void;
  onInterrupt: () => void;
  onModeChange: (m: ModeId) => void;
  onSendMessage: (text: string) => void;
  onFocusElement: (elementId: string) => void;
  onTriggerCheckpoint: () => void;
  onSubmitCheckpoint: () => void;
  onAddMemory: (kind: MemoryEntry["kind"], text: string) => void;
  onDeleteMemory: (id: string) => void;
}

export function TeammateDrawer({
  open,
  onClose,
  liveActive,
  voiceReplyEnabled,
  micLevel,
  pttActive,
  aiBusy,
  aiStateLabel,
  visionEnabled,
  modeId,
  providerId,
  captions,
  trace,
  memory,
  waitingPrompt,
  lastError,
  onToggleLive,
  onToggleVoiceReply,
  onToggleVision,
  onInterrupt,
  onModeChange,
  onSendMessage,
  onFocusElement,
  onTriggerCheckpoint,
  onSubmitCheckpoint,
  onAddMemory,
  onDeleteMemory
}: TeammateDrawerProps) {
  const [prompt, setPrompt] = useState("");
  const [newMem, setNewMem] = useState("");
  const [newMemKind, setNewMemKind] = useState<MemoryEntry["kind"]>("decision");
  const chatScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    // Keep auto-scrolling only if user is already near the bottom
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 90) {
      el.scrollTop = el.scrollHeight;
    }
  }, [captions]);

  if (!open) return null;

  const pack = BUILTIN_MODE_PACKS[modeId];
  const decisions = memory.filter((m) => m.kind === "decision" || m.kind === "concept_mastered");
  const questions = memory.filter((m) => m.kind === "open_question" || m.kind === "action_item");

  const submitPrompt = () => {
    const t = prompt.trim();
    if (!t || aiBusy) return;
    onSendMessage(t);
    setPrompt("");
  };

  const submitMemory = () => {
    const t = newMem.trim();
    if (!t) return;
    onAddMemory(newMemKind, t);
    setNewMem("");
  };

  return (
    <aside className="teammate-drawer floating-surface" aria-label="Coframe Teammate panel">
      <div className="drawer-header">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
          <span
            className="status-dot"
            style={{ background: aiBusy || liveActive ? "var(--success)" : "var(--secondary)" }}
          />
          Coframe Teammate
        </span>
        <button type="button" className="tool-btn" aria-label="Close teammate panel" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button"
          className={`voice-orb ${liveActive ? "live" : ""}`}
          style={{ flex: 1, justifyContent: "center" }}
          onClick={onToggleLive}
        >
          <Mic size={15} aria-hidden="true" />
          {liveActive ? (
            <>
              <span className="mic-eq" aria-hidden="true">
                <span style={{ transform: `scaleY(${0.28 + micLevel * 0.72})` }} />
                <span style={{ transform: `scaleY(${0.35 + micLevel * 0.65})` }} />
                <span style={{ transform: `scaleY(${0.22 + micLevel * 0.78})` }} />
              </span>
              {pttActive ? "Hold Space · Stop" : "Live · Stop"}
            </>
          ) : (
            "Start Voice"
          )}
        </button>
        {(liveActive || aiBusy) && (
          <button
            type="button"
            className="tool-btn"
            aria-label="Interrupt AI"
            title="Interrupt AI turn"
            onClick={onInterrupt}
            style={{ border: "1px solid var(--danger)", color: "var(--danger)" }}
          >
            <Square size={14} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="tool-btn"
          aria-pressed={voiceReplyEnabled}
          aria-label={voiceReplyEnabled ? "Mute AI voice replies" : "Speak AI replies aloud"}
          title={voiceReplyEnabled ? "AI voice replies On (text + voice)" : "AI voice replies Muted (text only)"}
          onClick={onToggleVoiceReply}
          style={{ border: "1px solid var(--border)" }}
        >
          {voiceReplyEnabled ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="tool-btn"
          aria-pressed={visionEnabled}
          aria-label="Toggle vision snapshots"
          title="Toggle vision snapshots"
          onClick={onToggleVision}
          style={{ border: "1px solid var(--border)" }}
        >
          {visionEnabled ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
        </button>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontSize: 11,
          fontFamily: "var(--font-mono)",
          color: aiBusy ? "var(--primary)" : "var(--secondary)"
        }}
      >
        {aiBusy && <Loader2 size={12} className="spin" aria-hidden="true" />}
        <span>{aiStateLabel || `${providerId} · Vision ${visionEnabled ? "On" : "Off"}`}</span>
      </div>

      {lastError && (
        <div
          role="alert"
          style={{
            fontSize: 12,
            color: "var(--danger)",
            background: "var(--danger-soft)",
            border: "1px solid color-mix(in srgb, var(--danger) 30%, transparent)",
            borderRadius: "var(--radius-sm)",
            padding: "7px 9px",
            wordBreak: "break-word"
          }}
        >
          {lastError}
        </div>
      )}

      <div>
        <div className="drawer-section-label">Teammate Mode</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}>
          {(["tutor", "architect", "facilitator", "co-thinker"] as const).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={modeId === id}
              className="mode-btn"
              style={{ border: "1px solid var(--border)", textAlign: "center", padding: "5px 8px" }}
              onClick={() => onModeChange(id)}
            >
              {BUILTIN_MODE_PACKS[id].name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="drawer-section-label">Conversation ({captions.length})</div>
        <div
          ref={chatScrollRef}
          className="provider-row captions-scroll"
          style={{ gap: 6, padding: "8px 10px", maxHeight: 220, overflowY: "auto" }}
        >
          {captions.length === 0 ? (
            <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              No conversation yet — click Start Voice or type below.
            </span>
          ) : (
            captions.map((c) => (
              <div key={c.transcriptId} className="caption-row">
                <span className={`caption-source ${c.source}`}>{c.source === "user" ? "You:" : "AI:"}</span>
                <span className="caption-text">{c.text}</span>
              </div>
            ))
          )}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <input
            className="field-input"
            placeholder="Ask AI to explain or draw…"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                submitPrompt();
              }
            }}
            aria-label="Message Coframe AI"
          />
          <button type="button" className="pill-btn accept" disabled={aiBusy} aria-label="Send message" onClick={submitPrompt}>
            {aiBusy ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />}
          </button>
        </div>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
          {pack.starterPrompts.slice(0, 2).map((sp) => (
            <button
              key={sp}
              type="button"
              className="pill-btn"
              disabled={aiBusy}
              style={{ fontSize: 11, fontWeight: 500, textAlign: "left" }}
              onClick={() => onSendMessage(sp)}
            >
              {sp.slice(0, 38)}…
            </button>
          ))}
        </div>
      </div>

      {trace.length > 0 && (
        <div>
          <div className="drawer-section-label" style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <Activity size={12} aria-hidden="true" /> How AI Drew This ({trace.length})
          </div>
          <div className="provider-row" style={{ gap: 4, padding: "6px 8px", maxHeight: 130, overflowY: "auto" }}>
            {trace.slice(-8).map((item) => (
              <button
                key={item.id}
                type="button"
                style={{
                  border: "none",
                  background: "transparent",
                  textAlign: "left",
                  padding: "2px 4px",
                  fontSize: 11.5,
                  fontFamily: "var(--font-mono)",
                  color: item.elementId ? "var(--secondary)" : "var(--ink-muted)",
                  cursor: item.elementId ? "pointer" : "default"
                }}
                onClick={() => item.elementId && onFocusElement(item.elementId)}
              >
                → {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {waitingPrompt ? (
        <div className="provider-row" style={{ borderColor: "var(--primary)", background: "var(--primary-soft)" }}>
          <strong style={{ fontSize: 12 }}>Checkpoint Active</strong>
          <span style={{ fontSize: 12 }}>{waitingPrompt}</span>
          <button type="button" className="drawer-cta" onClick={onSubmitCheckpoint}>
            Done — Check my sketch
          </button>
        </div>
      ) : (
        <button type="button" className="drawer-cta" onClick={onTriggerCheckpoint}>
          <PencilRuler size={15} aria-hidden="true" />
          Your turn to draw
        </button>
      )}

      <div>
        <div className="drawer-section-label">Decisions ({decisions.length})</div>
        {decisions.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>None recorded yet.</div>
        ) : (
          decisions.map((d) => (
            <div key={d.id} className="memory-item">
              <CheckCircle2 size={13} color="var(--success)" style={{ flexShrink: 0, marginTop: 3 }} aria-hidden="true" />
              <span style={{ flex: 1 }}>{d.text}</span>
              <button
                type="button"
                className="tool-btn"
                style={{ minInlineSize: 22, minBlockSize: 22, padding: 2 }}
                aria-label="Remove memory"
                onClick={() => onDeleteMemory(d.id)}
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </div>
          ))
        )}
      </div>

      <div>
        <div className="drawer-section-label">Open Questions &amp; Actions ({questions.length})</div>
        {questions.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>None yet.</div>
        ) : (
          questions.map((q) => (
            <div key={q.id} className="memory-item">
              <HelpCircle size={13} color="var(--danger)" style={{ flexShrink: 0, marginTop: 3 }} aria-hidden="true" />
              <span style={{ flex: 1 }}>{q.text}</span>
              <button
                type="button"
                className="tool-btn"
                style={{ minInlineSize: 22, minBlockSize: 22, padding: 2 }}
                aria-label="Remove item"
                onClick={() => onDeleteMemory(q.id)}
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </div>
          ))
        )}
        <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
          <select
            className="field-select"
            style={{ width: 92, padding: "5px 4px", fontSize: 11.5 }}
            value={newMemKind}
            onChange={(e) => setNewMemKind(e.target.value as MemoryEntry["kind"])}
            aria-label="Memory entry type"
          >
            <option value="decision">Decision</option>
            <option value="open_question">Question</option>
            <option value="action_item">Action</option>
          </select>
          <input
            className="field-input"
            style={{ padding: "5px 8px", fontSize: 12 }}
            placeholder="Add note…"
            value={newMem}
            onChange={(e) => setNewMem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                submitMemory();
              }
            }}
          />
          <button type="button" className="pill-btn" aria-label="Add memory entry" onClick={submitMemory}>
            <Plus size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
