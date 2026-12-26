import { useState } from "react";
import { Check, ClipboardCopy, KeyRound, Play, Volume2 } from "lucide-react";
import { PcmPlaybackQueue } from "@coframe/ai-core";
import type { PlatformBridge } from "@coframe/platform";
import {
  GEMINI_LIVE_PRESET_VOICES,
  testOpenAiCompatibleEndpoint,
  type ModularPipelineConfig
} from "@coframe/providers";
import type { ProviderId } from "@coframe/schema";
import { ApiKeyRow } from "./ApiKeyRow";

export type SearchProviderChoice = "free" | "tavily" | "brave" | "exa" | "serper";

export interface LiveVoicePrefs {
  geminiVoice: string;
  openaiVoice: string;
  thinkingLevel: "minimal" | "low" | "medium" | "high";
  searchProvider: SearchProviderChoice;
}

interface ProviderSettingsViewProps {
  section: "all" | "realtime" | "local" | "mcp";
  platform: PlatformBridge;
  roomId: string;
  activeProvider: ProviderId;
  voicePrefs: LiveVoicePrefs;
  onVoicePrefsChange: (next: LiveVoicePrefs) => void;
  onSelectProvider: (id: ProviderId) => void;
  modularConfig: ModularPipelineConfig;
  onModularConfigChange: (cfg: ModularPipelineConfig) => void;
  onStatus: (msg: string) => void;
}

async function verifyGeminiKey(key: string): Promise<{ ok: boolean; message: string }> {
  // Prefer server proxy verification so both AQ.Ab8... and AIza... keys pass cleanly without CORS issues.
  try {
    const srvRes = await fetch("/api/live/gemini/verify", {
      method: "POST",
      headers: { "X-Coframe-Provider-Key": key }
    });
    if (srvRes.ok) {
      const data = (await srvRes.json()) as { ok: boolean; message: string };
      return data;
    }
  } catch {
    // Fall back to direct browser verification if server isn't running
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
  if (res.ok) return { ok: true, message: "Gemini API key verified and ready for Gemini Live 1 & Duplex 1." };
  return { ok: false, message: `Gemini rejected key (HTTP ${res.status}). Check AI Studio key permissions.` };
}

async function verifyOpenAiKey(key: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch("https://api.openai.com/v1/models", {
    headers: { Authorization: `Bearer ${key}` }
  });
  if (res.ok) return { ok: true, message: "OpenAI API key verified and ready for Realtime 2.1." };
  return { ok: false, message: `OpenAI rejected key (HTTP ${res.status}).` };
}

export function ProviderSettingsView({
  section,
  platform,
  roomId,
  activeProvider,
  voicePrefs,
  onVoicePrefsChange,
  onSelectProvider,
  modularConfig,
  onModularConfigChange,
  onStatus
}: ProviderSettingsViewProps) {
  const [mcpToken, setMcpToken] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [localSaved, setLocalSaved] = useState(false);

  const showRealtime = section === "all" || section === "realtime";
  const showLocal = section === "all" || section === "local";
  const showMcp = section === "all" || section === "mcp";

  const mintMcpToken = async () => {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "collaborator", label: "MCP Agent" })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rec = (await res.json()) as { token: string };
      setMcpToken(rec.token);
      onStatus("Minted scoped token for this room");
    } catch {
      onStatus("Start Coframe server (pnpm dev) to mint scoped room tokens");
    }
  };

  const copySnippet = async (
    client: "claude_code" | "codex" | "cursor" | "claude_web" | "gemini_web" | "chatgpt_web",
    label: string
  ) => {
    const snippet = platform.getMcpInstallSnippet(client, window.location.origin, mcpToken || undefined);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedId(client);
      onStatus(`Copied ${label} MCP snippet`);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      onStatus("Clipboard access denied");
    }
  };

  const handleTestLocal = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await testOpenAiCompatibleEndpoint(modularConfig.llmBaseUrl, modularConfig.llmApiKey);
    setTesting(false);
    if (res.ok) {
      setTestResult({
        ok: true,
        text: `Connected (${res.latencyMs} ms) · Models: ${res.models.slice(0, 5).join(", ") || "ready"}`
      });
      if (res.models[0] && !modularConfig.llmModel) {
        onModularConfigChange({ ...modularConfig, llmModel: res.models[0] });
      }
    } else {
      setTestResult({ ok: false, text: `Unreachable (${res.latencyMs} ms): ${res.error}` });
    }
  };

  const isDuplex = activeProvider === "gemini-live-duplex-1";

  return (
    <div className={section === "all" ? "hub-grid" : "settings-stack"}>
      {showRealtime && (
        <section className="hub-card" aria-label="Realtime Voice Keys">
          <div className="hub-card-head">
            <span>Realtime Live Models &amp; Keys</span>
            <span className="status-pill byok">Direct BYOK · {platform.secrets.storageLabel}</span>
          </div>

          <div className={`provider-row ${activeProvider === "gemini-live-1" ? "active" : ""}`}>
            <div className="provider-top">
              <div>
                <strong>Gemini Live 1</strong>{" "}
                {activeProvider === "gemini-live-1" && <span className="status-pill sync">Active</span>}
                <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  Fast streaming voice + text + vision + tools (70+ languages)
                </div>
              </div>
              <button
                type="button"
                className={`pill-btn ${activeProvider === "gemini-live-1" ? "accept" : ""}`}
                onClick={() => onSelectProvider("gemini-live-1")}
              >
                {activeProvider === "gemini-live-1" ? "Selected" : "Select"}
              </button>
            </div>
            <ApiKeyRow
              secretKey="gemini_api_key"
              label="Gemini API key"
              placeholder="Paste GEMINI_API_KEY (AIza... or AQ...)"
              platform={platform}
              onVerify={verifyGeminiKey}
            />
          </div>

          <div className={`provider-row ${isDuplex ? "active" : ""}`}>
            <div className="provider-top">
              <div>
                <strong>Gemini Live Duplex 1</strong>{" "}
                {isDuplex && <span className="status-pill sync">Active</span>}
                <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  Full-duplex overlapping speech · English · Uses Gemini key above
                </div>
              </div>
              <button
                type="button"
                className={`pill-btn ${isDuplex ? "accept" : ""}`}
                onClick={() => {
                  onSelectProvider("gemini-live-duplex-1");
                  if (voicePrefs.thinkingLevel === "minimal") {
                    onVoicePrefsChange({ ...voicePrefs, thinkingLevel: "medium" });
                  }
                }}
              >
                {isDuplex ? "Selected" : "Select"}
              </button>
            </div>
          </div>

          <div className={`provider-row ${activeProvider === "openai-realtime-2.1" || activeProvider === "openai-realtime-2.1-mini" ? "active" : ""}`}>
            <div className="provider-top">
              <div>
                <strong>OpenAI Realtime 2.1</strong>{" "}
                {(activeProvider === "openai-realtime-2.1" || activeProvider === "openai-realtime-2.1-mini") && (
                  <span className="status-pill sync">Active</span>
                )}
                <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                  Native speech-to-speech &amp; text over WebRTC
                </div>
              </div>
              <div style={{ display: "inline-flex", gap: 4 }}>
                <button
                  type="button"
                  className={`pill-btn ${activeProvider === "openai-realtime-2.1" ? "accept" : ""}`}
                  onClick={() => onSelectProvider("openai-realtime-2.1")}
                >
                  2.1
                </button>
                <button
                  type="button"
                  className={`pill-btn ${activeProvider === "openai-realtime-2.1-mini" ? "accept" : ""}`}
                  onClick={() => onSelectProvider("openai-realtime-2.1-mini")}
                >
                  Mini
                </button>
              </div>
            </div>
            <ApiKeyRow
              secretKey="openai_api_key"
              label="OpenAI API key"
              placeholder="Paste OPENAI_API_KEY (sk-...)"
              platform={platform}
              onVerify={verifyOpenAiKey}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 2 }}>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              Gemini Voice
              <select
                className="field-select"
                style={{ marginTop: 4 }}
                value={voicePrefs.geminiVoice}
                onChange={(e) => onVoicePrefsChange({ ...voicePrefs, geminiVoice: e.target.value })}
              >
                {GEMINI_LIVE_PRESET_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              Thinking Speed / Depth
              <select
                className="field-select"
                style={{ marginTop: 4 }}
                value={isDuplex && voicePrefs.thinkingLevel === "minimal" ? "medium" : voicePrefs.thinkingLevel}
                onChange={(e) =>
                  onVoicePrefsChange({
                    ...voicePrefs,
                    thinkingLevel: e.target.value as LiveVoicePrefs["thinkingLevel"]
                  })
                }
              >
                {!isDuplex && <option value="minimal">Minimal (Fastest)</option>}
                <option value="low">Low (Balanced)</option>
                <option value="medium">Medium (Default on Duplex)</option>
                <option value="high">High (Deep reasoning)</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 2 }}>
            <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
              Confirm speaker output works without using API quota:
            </span>
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                const q = new PcmPlaybackQueue();
                const ok = q.playTestChime();
                onStatus(ok ? "Played speaker test chime — if silent, check system/tab volume" : "WebAudio unavailable in this browser");
                setTimeout(() => void q.close(), 650);
              }}
            >
              <Volume2 size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: "-1px" }} />
              Test Speaker
            </button>
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, marginTop: 4, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 12.5 }}>Web Search</strong>
              <span className="status-pill sync">
                {voicePrefs.searchProvider === "free" ? "Free built-in" : `${voicePrefs.searchProvider} key`}
              </span>
            </div>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              Search Engine (free by default, optional paid key for richer results)
              <select
                className="field-select"
                style={{ marginTop: 4 }}
                value={voicePrefs.searchProvider}
                onChange={(e) =>
                  onVoicePrefsChange({
                    ...voicePrefs,
                    searchProvider: e.target.value as SearchProviderChoice
                  })
                }
              >
                <option value="free">Free Built-in (DuckDuckGo — no API key)</option>
                <option value="tavily">Tavily Search (paid API key)</option>
                <option value="brave">Brave Search (paid API key)</option>
                <option value="exa">Exa Semantic Search (paid API key)</option>
                <option value="serper">Serper Google Search (paid API key)</option>
              </select>
            </label>
            {voicePrefs.searchProvider === "tavily" && (
              <ApiKeyRow
                secretKey="tavily_api_key"
                label="Tavily API key"
                placeholder="Paste tvly-..."
                platform={platform}
              />
            )}
            {voicePrefs.searchProvider === "brave" && (
              <ApiKeyRow
                secretKey="brave_api_key"
                label="Brave Search API key"
                placeholder="Paste BSA..."
                platform={platform}
              />
            )}
            {voicePrefs.searchProvider === "exa" && (
              <ApiKeyRow
                secretKey="exa_api_key"
                label="Exa API key"
                placeholder="Paste Exa API key..."
                platform={platform}
              />
            )}
            {voicePrefs.searchProvider === "serper" && (
              <ApiKeyRow
                secretKey="serper_api_key"
                label="Serper API key"
                placeholder="Paste Serper API key..."
                platform={platform}
              />
            )}
          </div>
        </section>
      )}

      {showLocal && (
        <section className="hub-card" aria-label="Local and Open Source Modular Pipeline">
          <div className="hub-card-head">
            <span>Open-Source &amp; Custom Pipeline</span>
            <span className="status-pill" style={{ background: "var(--surface-container)", color: "var(--ink-muted)" }}>
              STT · LLM · TTS
            </span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              STT (Speech-to-Text)
              <select
                className="field-select"
                style={{ marginTop: 4 }}
                value={modularConfig.sttProvider}
                onChange={(e) => {
                  onModularConfigChange({ ...modularConfig, sttProvider: e.target.value as ModularPipelineConfig["sttProvider"] });
                  setLocalSaved(true);
                }}
              >
                <option value="browser">Browser Speech</option>
                <option value="openai_compatible">Whisper / Parakeet API</option>
                <option value="none">Text Only</option>
              </select>
            </label>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              TTS (Text-to-Speech)
              <select
                className="field-select"
                style={{ marginTop: 4 }}
                value={modularConfig.ttsProvider}
                onChange={(e) => {
                  onModularConfigChange({ ...modularConfig, ttsProvider: e.target.value as ModularPipelineConfig["ttsProvider"] });
                  setLocalSaved(true);
                }}
              >
                <option value="browser">Browser Voice</option>
                <option value="openai_compatible">Kokoro / Piper / OpenAI</option>
                <option value="none">Muted (Captions)</option>
              </select>
            </label>
          </div>

          <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            LLM Base URL (Ollama, llama.cpp, vLLM, LM Studio, OpenRouter, Groq)
            <input
              className="field-input field-mono"
              style={{ marginTop: 4 }}
              value={modularConfig.llmBaseUrl}
              onChange={(e) => {
                onModularConfigChange({ ...modularConfig, llmBaseUrl: e.target.value });
                setLocalSaved(true);
              }}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              Model ID
              <input
                className="field-input field-mono"
                style={{ marginTop: 4 }}
                value={modularConfig.llmModel}
                placeholder="llama3.2 / qwen2.5"
                onChange={(e) => {
                  onModularConfigChange({ ...modularConfig, llmModel: e.target.value });
                  setLocalSaved(true);
                }}
              />
            </label>
            <label style={{ fontSize: 12, color: "var(--ink-muted)" }}>
              API Key (optional)
              <input
                type="password"
                className="field-input field-mono"
                style={{ marginTop: 4 }}
                value={modularConfig.llmApiKey ?? ""}
                placeholder="Saved automatically"
                onChange={(e) => {
                  onModularConfigChange({ ...modularConfig, llmApiKey: e.target.value || undefined });
                  setLocalSaved(true);
                }}
              />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="pill-btn" disabled={testing} onClick={() => void handleTestLocal()}>
              <Play size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: "-1px" }} />
              {testing ? "Testing..." : "Test Endpoint"}
            </button>
            <button
              type="button"
              className={`pill-btn ${activeProvider === "modular-pipeline" ? "accept" : ""}`}
              style={{ flex: 1 }}
              onClick={() => {
                onSelectProvider("modular-pipeline");
                onStatus(`Active: Modular Pipeline (${modularConfig.llmModel || "custom"})`);
              }}
            >
              {activeProvider === "modular-pipeline" ? "Active Pipeline" : "Use Modular Pipeline"}
            </button>
            {localSaved && <span style={{ fontSize: 11.5, color: "var(--success)" }}>Auto-saved</span>}
          </div>

          {testResult && (
            <div style={{ fontSize: 12, fontFamily: "var(--font-mono)", color: testResult.ok ? "var(--success)" : "var(--danger)" }}>
              {testResult.text}
            </div>
          )}
        </section>
      )}

      {showMcp && (
        <section className="hub-card" aria-label="MCP and Web Apps">
          <div className="hub-card-head">
            <span>MCP &amp; Web Apps</span>
            <button type="button" className="pill-btn" onClick={() => void mintMcpToken()}>
              <KeyRound size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: "-1px" }} />
              {mcpToken ? "Rotate Token" : "Mint Token"}
            </button>
          </div>
          <div className="mcp-grid">
            {(
              [
                ["claude_code", "Claude Code"],
                ["codex", "Codex"],
                ["cursor", "Cursor"],
                ["claude_web", "Claude Web"],
                ["gemini_web", "Gemini Web"],
                ["chatgpt_web", "ChatGPT Web"]
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" className="mcp-chip" onClick={() => void copySnippet(id, label)}>
                <span>{label}</span>
                {copiedId === id ? (
                  <Check size={14} color="var(--success)" aria-hidden="true" />
                ) : (
                  <ClipboardCopy size={14} color="var(--ink-muted)" aria-hidden="true" />
                )}
              </button>
            ))}
          </div>
          <div
            className="provider-row"
            style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}
          >
            <span style={{ color: "var(--ink-muted)", whiteSpace: "nowrap" }}>MCP 2026-07-28</span>
            <code style={{ whiteSpace: "nowrap" }}>{window.location.origin}/mcp</code>
          </div>
          {mcpToken && (
            <div style={{ fontSize: 11.5, fontFamily: "var(--font-mono)", color: "var(--success)", wordBreak: "break-all" }}>
              Token ready (embedded in copied snippets): {mcpToken.slice(0, 12)}…
            </div>
          )}
        </section>
      )}
    </div>
  );
}
