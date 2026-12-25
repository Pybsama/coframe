import {
  type LiveBoardSession,
  type NormalizedLiveEvent,
  type SessionCapabilities,
  type SessionInitConfig,
  type VisionFrameMeta
} from "@coframe/ai-core";
import type { DeicticContext, SceneDiff } from "@coframe/schema";
import { StreamingActionTagParser } from "./modular-stream-parser.js";

export interface ModularPipelineConfig {
  llmBaseUrl: string;
  llmApiKey?: string;
  llmModel: string;
  sttProvider: "browser" | "openai_compatible" | "none";
  sttBaseUrl?: string;
  sttApiKey?: string;
  sttModel?: string;
  ttsProvider: "browser" | "openai_compatible" | "none";
  ttsBaseUrl?: string;
  ttsApiKey?: string;
  ttsModel?: string;
  ttsVoice?: string;
}

const MODULAR_PROTOCOL_APPENDIX = `

OUTPUT FORMAT (CRITICAL):
Speak naturally in short, clear sentences for Text-to-Speech.
Whenever you want to draw, point, highlight, annotate, or record memory on the whiteboard, embed a JSON action inline using exact XML tags — you can interleave multiple tags while speaking:
<wb-action>{"type":"node.create","id":"n_cache","kind":"rect","text":"Redis Cache","placement":{"strategy":"relative","anchorId":"n_node_b","direction":"right","gap":56},"layer":"committed"}</wb-action>
<wb-action>{"type":"edge.connect","fromId":"n_node_b","toId":"n_cache","label":"cache read"}</wb-action>
<wb-action>{"type":"attention.circle_highlight","targetId":"n_node_b","label":"Check timeout"}</wb-action>
<wb-action>{"type":"memory.record","kind":"decision","text":"Short sentence summarizing decision"}</wb-action>
Never put markdown code fences inside <wb-action>. Keep spoken sentences crisp and free of JSON.`;

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Fully working composable open-source / BYO voice pipeline:
 * VAD (browser SpeechRecognition / mic energy) -> STT -> Streaming OpenAI-compatible LLM (Ollama/llama.cpp/vLLM/OpenRouter/Groq)
 * -> Interleaved StreamingActionTagParser (live animated strokes WHILE speaking!) -> Sentence-buffered TTS (Kokoro/Piper/OpenAI TTS/SpeechSynthesis).
 */
export class ModularPipelineSession implements LiveBoardSession {
  readonly capabilities: SessionCapabilities = {
    nativeAudio: false,
    fullDuplex: false,
    visionFrames: false,
    interruptFlushMode: "hard_flush",
    maxVideoChunkBytes: 0
  };

  private listeners = new Set<(ev: NormalizedLiveEvent) => void>();
  private cfg: ModularPipelineConfig;
  private messages: ChatMessage[] = [];
  private abortController: AbortController | null = null;
  private recognition: unknown = null;
  private latestContext = "";
  private activeTtsAudio: HTMLAudioElement | null = null;
  private ttsQueue: string[] = [];
  private speaking = false;
  private muted = false;
  private connected = false;
  private outputModality: "audio" | "text" = "audio";
  private mediaRecorder: MediaRecorder | null = null;
  private recorderStream: MediaStream | null = null;

  constructor(cfg: ModularPipelineConfig) {
    this.cfg = cfg;
  }

  isConnected(): boolean {
    return this.connected;
  }

  on(handler: (ev: NormalizedLiveEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit(ev: NormalizedLiveEvent): void {
    for (const fn of this.listeners) fn(ev);
  }

  async connect(config: SessionInitConfig): Promise<void> {
    this.outputModality = config.outputModality ?? "audio";
    this.messages = [
      {
        role: "system",
        content: `${config.systemInstruction}${MODULAR_PROTOCOL_APPENDIX}`
      }
    ];
    this.connected = true;
    this.emit({ type: "connected", sessionId: `modular_${Date.now()}` });

    if (this.outputModality === "audio") {
      if (this.cfg.sttProvider === "browser") {
        this.startBrowserSpeechRecognition();
      } else if (this.cfg.sttProvider === "openai_compatible") {
        await this.startRecorderStt();
      }
    }
  }

  private async startRecorderStt(): Promise<void> {
    if (typeof navigator === "undefined" || typeof MediaRecorder === "undefined") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.recorderStream = stream;
      const recorder = new MediaRecorder(stream);
      this.mediaRecorder = recorder;
      let chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        if (!this.connected || this.muted || chunks.length === 0) {
          chunks = [];
          return;
        }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        chunks = [];
        try {
          const text = await this.transcribeAudioBlob(blob);
          if (text.trim()) {
            this.emit({
              type: "transcript",
              entry: { transcriptId: `stt_${Date.now()}`, source: "user", text: text.trim(), isFinal: true, updatedAt: Date.now() }
            });
            await this.sendTextTurn(text.trim(), "immediate");
          }
        } catch (err) {
          this.emit({ type: "error", message: err instanceof Error ? err.message : "STT transcription failed" });
        }
        if (this.connected && this.mediaRecorder === recorder) {
          try {
            recorder.start();
          } catch {
            // ignore
          }
        }
      };
      recorder.start();
      // Cycle recording every 4.5s for hands-free Whisper/Parakeet chunks
      const cycle = setInterval(() => {
        if (!this.connected || this.mediaRecorder !== recorder) {
          clearInterval(cycle);
          return;
        }
        if (recorder.state === "recording") recorder.stop();
      }, 4500);
    } catch (err) {
      this.emit({ type: "error", message: err instanceof Error ? err.message : "Microphone permission denied" });
    }
  }

  private startBrowserSpeechRecognition(): void {
    if (typeof window === "undefined") return;
    const win = window as unknown as Record<string, new () => unknown>;
    const Rec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Rec) return;

    const rec = new Rec() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (ev: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    let currentId = `mod_u_${Date.now()}`;

    rec.onresult = (ev) => {
      if (this.muted) return;
      let interim = "";
      let finalTxt = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i]!;
        if (res.isFinal) finalTxt += res[0].transcript;
        else interim += res[0].transcript;
      }
      if (interim.trim()) {
        // User started speaking -> instant barge-in interruption!
        this.cancelActiveTurn();
        this.emit({
          type: "transcript",
          entry: { transcriptId: currentId, source: "user", text: interim.trim(), isFinal: false, updatedAt: Date.now() }
        });
      }
      if (finalTxt.trim()) {
        this.emit({
          type: "transcript",
          entry: { transcriptId: currentId, source: "user", text: finalTxt.trim(), isFinal: true, updatedAt: Date.now() }
        });
        currentId = `mod_u_${Date.now()}`;
        void this.sendTextTurn(finalTxt.trim(), "immediate");
      }
    };
    rec.onend = () => {
      if (this.connected && this.cfg.sttProvider === "browser") {
        try {
          rec.start();
        } catch {
          // ignore restart collision
        }
      }
    };
    rec.onerror = () => {
      // non-fatal (e.g. no-speech)
    };
    try {
      rec.start();
      this.recognition = rec;
    } catch {
      // ignore permission/availability failure
    }
  }

  sendAudioChunk(_pcm16kBase64: string): void {
    // Browser STT uses SpeechRecognition directly; external Whisper/Parakeet endpoints use transcribeAudioBlob().
  }

  /**
   * Sends a recorded audio Blob to any OpenAI-compatible STT endpoint (faster-whisper, Parakeet, services/voice-local, OpenAI).
   */
  async transcribeAudioBlob(blob: Blob): Promise<string> {
    if (this.cfg.sttProvider !== "openai_compatible") return "";
    const endpoint = `${(this.cfg.sttBaseUrl ?? this.cfg.llmBaseUrl).replace(/\/$/, "")}/audio/transcriptions`;
    const form = new FormData();
    form.append("file", blob, "speech.webm");
    form.append("model", this.cfg.sttModel ?? "whisper-1");
    const headers: Record<string, string> = {};
    if (this.cfg.sttApiKey) headers.Authorization = `Bearer ${this.cfg.sttApiKey}`;
    const res = await fetch(endpoint, { method: "POST", headers, body: form });
    if (!res.ok) throw new Error(`STT failed (${res.status}): ${await res.text()}`);
    const json = (await res.json()) as { text?: string };
    return json.text ?? "";
  }

  sendVisionFrame(_jpegBase64: string, _meta: VisionFrameMeta): void {
    // Local text-only models rely on compact scene graph context
  }

  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff } | { kind: "deictic"; context: DeicticContext }): void {
    this.latestContext = `[${event.kind}] ${JSON.stringify(event)}`;
  }

  private cancelActiveTurn(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.ttsQueue = [];
    this.speaking = false;
    if (this.activeTtsAudio) {
      this.activeTtsAudio.pause();
      this.activeTtsAudio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.emit({ type: "interrupted" });
  }

  async sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void> {
    if (mode === "immediate") {
      this.cancelActiveTurn();
    }

    const userContent = this.latestContext ? `${this.latestContext}\n\nUser: ${text}` : text;
    this.latestContext = "";
    this.messages.push({ role: "user", content: userContent });

    const ac = new AbortController();
    this.abortController = ac;
    this.emit({ type: "status", status: "in_progress" });

    const baseUrl = this.cfg.llmBaseUrl.replace(/\/$/, "");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.cfg.llmApiKey) headers.Authorization = `Bearer ${this.cfg.llmApiKey}`;

    const parser = new StreamingActionTagParser();
    const transcriptId = `mod_m_${Date.now()}`;
    let spokenSoFar = "";
    let sentenceBuf = "";

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: ac.signal,
        body: JSON.stringify({
          model: this.cfg.llmModel,
          stream: true,
          messages: this.messages
        })
      });
      if (!res.ok || !res.body) {
        throw new Error(`LLM request failed (${res.status}): ${await res.text()}`);
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let sseBuf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuf += dec.decode(value, { stream: true });
        const lines = sseBuf.split(/\r?\n/);
        sseBuf = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content ?? "";
            if (!delta) continue;
            const out = parser.push(delta);
            if (out.spokenText) {
              spokenSoFar += out.spokenText;
              sentenceBuf += out.spokenText;
              this.emit({
                type: "transcript",
                entry: { transcriptId, source: "model", text: spokenSoFar.trim(), isFinal: false, updatedAt: Date.now() }
              });
              // Stream complete sentences immediately to TTS!
              const splitMatch = sentenceBuf.match(/^([\s\S]+?[.!?])(\s+|$)([\s\S]*)$/);
              if (splitMatch) {
                this.enqueueTts(splitMatch[1]!.trim());
                sentenceBuf = splitMatch[3] ?? "";
              }
            }
            for (const act of out.actions) {
              this.emit({
                type: "function_call",
                callId: `mod_fc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: "__raw_action__",
                args: act as unknown as Record<string, unknown>
              });
            }
          } catch {
            // ignore non-JSON keepalive
          }
        }
      }

      const tail = parser.flush();
      if (tail.spokenText.trim()) {
        spokenSoFar += tail.spokenText;
        sentenceBuf += tail.spokenText;
      }
      if (sentenceBuf.trim()) {
        this.enqueueTts(sentenceBuf.trim());
      }
      this.messages.push({ role: "assistant", content: spokenSoFar.trim() });
      this.emit({
        type: "transcript",
        entry: { transcriptId, source: "model", text: spokenSoFar.trim(), isFinal: true, updatedAt: Date.now() }
      });
      this.emit({ type: "status", status: "idle" });
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      this.emit({ type: "error", message: err instanceof Error ? err.message : "Modular pipeline error" });
      this.emit({ type: "status", status: "idle" });
    }
  }

  private enqueueTts(sentence: string): void {
    if (!sentence || this.cfg.ttsProvider === "none" || this.outputModality === "text") return;
    this.ttsQueue.push(sentence);
    if (!this.speaking) void this.drainTts();
  }

  private async drainTts(): Promise<void> {
    this.speaking = true;
    while (this.ttsQueue.length > 0 && this.connected) {
      const sentence = this.ttsQueue.shift()!;
      if (this.cfg.ttsProvider === "browser") {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          await new Promise<void>((resolve) => {
            const u = new SpeechSynthesisUtterance(sentence);
            u.rate = 1.03;
            u.onend = () => resolve();
            u.onerror = () => resolve();
            window.speechSynthesis.speak(u);
          });
        }
      } else if (this.cfg.ttsProvider === "openai_compatible") {
        try {
          const endpoint = `${(this.cfg.ttsBaseUrl ?? this.cfg.llmBaseUrl).replace(/\/$/, "")}/audio/speech`;
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (this.cfg.ttsApiKey) headers.Authorization = `Bearer ${this.cfg.ttsApiKey}`;
          const res = await fetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify({
              model: this.cfg.ttsModel ?? "kokoro",
              voice: this.cfg.ttsVoice ?? "af_heart",
              input: sentence
            })
          });
          if (res.ok) {
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            await new Promise<void>((resolve) => {
              const audio = new Audio(url);
              this.activeTtsAudio = audio;
              audio.onended = () => {
                URL.revokeObjectURL(url);
                resolve();
              };
              audio.onerror = () => {
                URL.revokeObjectURL(url);
                resolve();
              };
              void audio.play().catch(() => resolve());
            });
            this.activeTtsAudio = null;
          }
        } catch {
          // continue cleanly to next sentence
        }
      }
    }
    this.speaking = false;
  }

  async sendToolResult(_callId: string, _name: string, _result: unknown): Promise<void> {
    // Handled inline via <wb-action>
  }

  setMicMuted(muted: boolean): void {
    this.muted = muted;
  }

  setVisionEnabled(_enabled: boolean): void {
    // Not applicable to text-only local models
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.cancelActiveTurn();
    const rec = this.recognition as { stop?: () => void } | null;
    rec?.stop?.();
    this.recognition = null;
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    this.recorderStream?.getTracks().forEach((t) => t.stop());
    this.recorderStream = null;
    this.emit({ type: "closed", reason: "disconnect" });
  }
}

export async function testOpenAiCompatibleEndpoint(
  baseUrl: string,
  apiKey?: string
): Promise<{ ok: boolean; latencyMs: number; models: string[]; error?: string }> {
  const start = performance.now();
  try {
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { headers });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return { ok: false, latencyMs, models: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (json.data ?? []).map((m) => m.id ?? "").filter(Boolean);
    return { ok: true, latencyMs, models };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      models: [],
      error: err instanceof Error ? err.message : "Unreachable"
    };
  }
}
