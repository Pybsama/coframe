import {
  computeRmsLevel,
  type LiveBoardSession,
  type NormalizedLiveEvent,
  type SessionCapabilities,
  type SessionInitConfig,
  type VisionFrameMeta
} from "@inkpair/ai-core";
import type { BoardAction, DeicticContext, SceneDiff } from "@inkpair/schema";
import { StreamingActionTagParser, sanitizeForTts, splitSpeakableSentences } from "./modular-stream-parser.js";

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

WHITEBOARD-FIRST OUTPUT FORMAT (CRITICAL):
You are standing at a LIVE INTERACTIVE WHITEBOARD — the whiteboard is your primary teaching & design surface, NOT a plain chatbox!
1. ALWAYS DRAW ON THE BOARD: Whenever explaining a concept, process, architecture, comparison, math formula, or chapter, embed \`<wb-action>\` tags to draw diagrams/illustrations on the board immediately.
2. NEVER STOP EARLY: NEVER say "Let me explain..." or "I'll draw a diagram..." and stop! Draw AND explain the ENTIRE concept/subtopic smoothly from start to finish (intuition -> step-by-step mechanics -> concrete example/edge case) in ONE uninterrupted human turn, then check in at the end.
3. Speak naturally with contractions and zero markdown symbols. Embed JSON actions inline RIGHT AT the sentence where you introduce each visual:
<wb-action>{"type":"diagram.create","title":"Request Flow","layout":"architecture","direction":"LR","nodes":[{"id":"c","label":"Client"},{"id":"g","label":"API Gateway"},{"id":"s","label":"Service"}],"edges":[{"from":"c","to":"g","label":"HTTPS"},{"from":"g","to":"s","label":"gRPC"}]}</wb-action>
<wb-action>{"type":"graphic.svg","title":"Cache Hit Ratio","svg":"<svg viewBox='0 0 320 180' xmlns='http://www.w3.org/2000/svg'><rect width='320' height='180' rx='8' fill='#fbf9f5'/><rect x='40' y='40' width='80' height='100' fill='#00696d'/><text x='80' y='162' text-anchor='middle' font-size='13'>Hit 85%</text></svg>"}</wb-action>
<wb-action>{"type":"node.create","id":"n_cache","kind":"rect","text":"Redis Cache","placement":{"strategy":"relative","anchorId":"n_node_b","direction":"right","gap":56},"layer":"committed"}</wb-action>
<wb-action>{"type":"edge.connect","fromId":"n_node_b","toId":"n_cache","label":"cache read"}</wb-action>
<wb-action>{"type":"attention.spotlight","targetIds":["n_node_b","n_cache"],"label":"Hot path"}</wb-action>
<wb-action>{"type":"annotation.mark","targetId":"n_node_b","kind":"check","note":"Looks good"}</wb-action>
<wb-action>{"type":"memory.record","kind":"decision","text":"Short sentence summarizing decision"}</wb-action>
Never put markdown code fences inside <wb-action>. Keep spoken prose crisp and free of JSON, SVG, or IDs.`;

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface TtsBeatItem {
  sentence: string;
  preActions: BoardAction[];
  audioPromise?: Promise<string | null>;
}

const MAX_HISTORY_MESSAGES = 24;

/**
 * Composable open-source / BYO voice pipeline with human-like pacing:
 * - Adaptive RMS VAD endpointing (~680ms natural trailing silence) -> Whisper/Parakeet STT (or Browser SpeechRecognition)
 * - Streaming OpenAI-compatible LLM (Ollama/llama.cpp/vLLM/OpenRouter/Groq) with live system-prompt refresh & sliding window
 * - Abbreviation-safe sentence splitter + markdown cleanup + pipelined TTS prefetch (zero dead gaps between sentences!)
 * - Beat-synced `<wb-action>` execution so boxes & highlights appear *right as* TTS speaks that exact sentence!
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
  private ttsAbortController: AbortController | null = null;
  private recognition: unknown = null;
  private pendingContext = new Map<string, string>();
  private activeTtsAudio: HTMLAudioElement | null = null;
  private ttsQueue: TtsBeatItem[] = [];
  private pendingBeatActions: BoardAction[] = [];
  private speaking = false;
  private muted = false;
  private connected = false;
  private outputModality: "audio" | "text" = "audio";
  private mediaRecorder: MediaRecorder | null = null;
  private recorderStream: MediaStream | null = null;
  private vadCtx: AudioContext | null = null;
  private vadRaf: number | null = null;

  constructor(cfg: ModularPipelineConfig) {
    this.cfg = cfg;
  }

  isConnected(): boolean {
    return this.connected;
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  on(handler: (ev: NormalizedLiveEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit(ev: NormalizedLiveEvent): void {
    for (const fn of this.listeners) fn(ev);
  }

  updateSystemInstruction(instruction: string): void {
    const full = `${instruction}${MODULAR_PROTOCOL_APPENDIX}`;
    if (this.messages.length === 0) {
      this.messages.push({ role: "system", content: full });
    } else {
      this.messages[0] = { role: "system", content: full };
    }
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
        await this.startVadRecorderStt();
      }
    }
  }

  /**
   * Energy-based VAD endpointing for external Whisper / Parakeet / Kokoro voice-local servers:
   * detects speech onset, ignores silence/room noise, and cuts naturally after ~680ms trailing pause
   * (instead of chopping sentences mid-word on a fixed timer!).
   */
  private async startVadRecorderStt(): Promise<void> {
    if (typeof navigator === "undefined" || typeof MediaRecorder === "undefined" || typeof AudioContext === "undefined") {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      this.recorderStream = stream;

      const ctx = new AudioContext();
      this.vadCtx = ctx;
      if (ctx.state === "suspended") void ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);

      let chunks: BlobPart[] = [];
      let inSpeech = false;
      let speechStartedAt = 0;
      let lastVoiceAt = 0;
      let noiseFloor = 0.04;
      let discarding = false;

      const createAndStartRecorder = () => {
        if (!this.connected) return;
        const recorder = new MediaRecorder(stream);
        this.mediaRecorder = recorder;
        chunks = [];
        discarding = false;
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          const captured = chunks;
          const shouldDiscard = discarding;
          chunks = [];
          discarding = false;
          if (!this.connected || this.muted || shouldDiscard || captured.length === 0) {
            if (this.connected) createAndStartRecorder();
            return;
          }
          const blob = new Blob(captured, { type: recorder.mimeType || "audio/webm" });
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
          if (this.connected) createAndStartRecorder();
        };
        try {
          recorder.start(250);
        } catch {
          // ignore start collision
        }
      };

      createAndStartRecorder();

      const monitor = () => {
        if (!this.connected || this.vadCtx !== ctx) return;
        analyser.getFloatTimeDomainData(samples);
        const rms = computeRmsLevel(samples);
        const now = performance.now();

        if (!this.muted) {
          if (!inSpeech) {
            // Track gentle ambient noise floor while quiet
            noiseFloor = noiseFloor * 0.96 + Math.min(rms, 0.14) * 0.04;
            const triggerThreshold = Math.max(0.11, noiseFloor * 2.4);
            if (rms > triggerThreshold) {
              inSpeech = true;
              speechStartedAt = now;
              lastVoiceAt = now;
              // Instant barge-in if the AI is currently speaking!
              if (this.speaking || this.abortController) {
                this.cancelActiveTurn();
              }
            } else if (chunks.length > 6) {
              // Keep rolling silence buffer short so Whisper never gets long dead air
              chunks = chunks.slice(-2);
            }
          } else {
            const sustainThreshold = Math.max(0.08, noiseFloor * 1.8);
            if (rms > sustainThreshold) lastVoiceAt = now;
            const silenceMs = now - lastVoiceAt;
            const spokenMs = now - speechStartedAt;
            if ((silenceMs >= 680 && spokenMs >= 320) || spokenMs >= 18_000) {
              inSpeech = false;
              discarding = spokenMs < 320;
              if (this.mediaRecorder?.state === "recording") {
                try {
                  this.mediaRecorder.stop();
                } catch {
                  // ignore
                }
              }
            }
          }
        } else {
          inSpeech = false;
        }
        this.vadRaf = requestAnimationFrame(monitor);
      };
      this.vadRaf = requestAnimationFrame(monitor);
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
        if (this.speaking || this.abortController) {
          this.cancelActiveTurn();
        }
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
    // Browser STT uses SpeechRecognition directly; external Whisper/Parakeet endpoints use VAD + transcribeAudioBlob().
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

  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff; proactive?: boolean } | { kind: "deictic"; context: DeicticContext }): void {
    this.pendingContext.set(event.kind, `[${event.kind}] ${JSON.stringify(event.kind === "deictic" ? event.context : event.diff)}`);
  }

  private cancelActiveTurn(): void {
    this.abortController?.abort();
    this.abortController = null;
    this.ttsAbortController?.abort();
    this.ttsAbortController = null;
    this.ttsQueue = [];
    this.pendingBeatActions = [];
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

  private emitAction(act: BoardAction): void {
    this.emit({
      type: "function_call",
      callId: `mod_fc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: "__raw_action__",
      args: act as unknown as Record<string, unknown>
    });
  }

  private trimHistory(): void {
    if (this.messages.length <= MAX_HISTORY_MESSAGES + 1) return;
    const sys = this.messages[0]!;
    this.messages = [sys, ...this.messages.slice(-MAX_HISTORY_MESSAGES)];
  }

  async sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void> {
    if (mode === "immediate") {
      this.cancelActiveTurn();
    }

    const ctxNotes = Array.from(this.pendingContext.values()).join("\n");
    this.pendingContext.clear();
    const userContent = ctxNotes ? `${ctxNotes}\n\nUser: ${text}` : text;
    this.messages.push({ role: "user", content: userContent });
    this.trimHistory();

    const ac = new AbortController();
    this.abortController = ac;
    this.ttsAbortController = new AbortController();
    this.pendingBeatActions = [];
    this.emit({ type: "status", status: "in_progress" });

    const baseUrl = this.cfg.llmBaseUrl.replace(/\/$/, "");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.cfg.llmApiKey) headers.Authorization = `Bearer ${this.cfg.llmApiKey}`;

    const parser = new StreamingActionTagParser();
    const transcriptId = `mod_m_${Date.now()}`;
    const ttsActive = this.cfg.ttsProvider !== "none" && this.outputModality !== "text";
    let spokenSoFar = "";
    let sentenceBuf = "";

    const flushSentencesFromBuf = () => {
      const { sentences, remainder } = splitSpeakableSentences(sentenceBuf);
      sentenceBuf = remainder;
      for (const s of sentences) {
        const clean = sanitizeForTts(s);
        if (!clean) continue;
        if (ttsActive) {
          const boundActions = this.pendingBeatActions;
          this.pendingBeatActions = [];
          this.enqueueTts(clean, boundActions);
        }
      }
    };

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
            for (const beat of out.beats) {
              if (beat.kind === "text") {
                spokenSoFar += beat.text;
                sentenceBuf += beat.text;
                this.emit({
                  type: "transcript",
                  entry: { transcriptId, source: "model", text: spokenSoFar.trim(), isFinal: false, updatedAt: Date.now() }
                });
                flushSentencesFromBuf();
              } else {
                // Beat-synced! When TTS is active, hold action until the accompanying sentence starts speaking.
                if (ttsActive) {
                  this.pendingBeatActions.push(beat.action);
                } else {
                  this.emitAction(beat.action);
                }
              }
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
      const leftoverClean = sanitizeForTts(sentenceBuf);
      if (ttsActive && (leftoverClean || this.pendingBeatActions.length > 0)) {
        const bound = this.pendingBeatActions;
        this.pendingBeatActions = [];
        if (leftoverClean) {
          this.enqueueTts(leftoverClean, bound);
        } else {
          for (const a of bound) this.emitAction(a);
        }
      } else if (this.pendingBeatActions.length > 0) {
        const bound = this.pendingBeatActions;
        this.pendingBeatActions = [];
        for (const a of bound) this.emitAction(a);
      }

      this.messages.push({ role: "assistant", content: spokenSoFar.trim() });
      this.trimHistory();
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

  private prefetchTtsAudio(sentence: string, signal: AbortSignal): Promise<string | null> {
    if (this.cfg.ttsProvider !== "openai_compatible") return Promise.resolve(null);
    const endpoint = `${(this.cfg.ttsBaseUrl ?? this.cfg.llmBaseUrl).replace(/\/$/, "")}/audio/speech`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.cfg.ttsApiKey) headers.Authorization = `Bearer ${this.cfg.ttsApiKey}`;
    return fetch(endpoint, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        model: this.cfg.ttsModel ?? "kokoro",
        voice: this.cfg.ttsVoice ?? "af_heart",
        input: sentence
      })
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const blob = await res.blob();
        return URL.createObjectURL(blob);
      })
      .catch(() => null);
  }

  private enqueueTts(sentence: string, preActions: BoardAction[] = []): void {
    if (!sentence || this.cfg.ttsProvider === "none" || this.outputModality === "text") {
      for (const a of preActions) this.emitAction(a);
      return;
    }
    const signal = this.ttsAbortController?.signal;
    const item: TtsBeatItem = {
      sentence,
      preActions,
      // Pipeline TTS audio fetching immediately so sentence N+1 is ready before sentence N ends!
      audioPromise: this.cfg.ttsProvider === "openai_compatible" && signal ? this.prefetchTtsAudio(sentence, signal) : undefined
    };
    this.ttsQueue.push(item);
    if (!this.speaking) void this.drainTts();
  }

  private async drainTts(): Promise<void> {
    this.speaking = true;
    while (this.ttsQueue.length > 0 && this.connected) {
      const item = this.ttsQueue.shift()!;
      // Fire the beat-linked whiteboard actions RIGHT as this sentence begins playing!
      for (const act of item.preActions) {
        this.emitAction(act);
      }

      if (this.cfg.ttsProvider === "browser") {
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          await new Promise<void>((resolve) => {
            const u = new SpeechSynthesisUtterance(item.sentence);
            u.rate = 1.02;
            u.onend = () => resolve();
            u.onerror = () => resolve();
            window.speechSynthesis.speak(u);
          });
        }
      } else if (this.cfg.ttsProvider === "openai_compatible") {
        try {
          const url = item.audioPromise ? await item.audioPromise : null;
          if (url && this.connected && this.ttsAbortController && !this.ttsAbortController.signal.aborted) {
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
              void audio.play().catch(() => {
                URL.revokeObjectURL(url);
                resolve();
              });
            });
            this.activeTtsAudio = null;
          } else if (url) {
            URL.revokeObjectURL(url);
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
    if (this.vadRaf !== null) {
      cancelAnimationFrame(this.vadRaf);
      this.vadRaf = null;
    }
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
    await this.vadCtx?.close();
    this.vadCtx = null;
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
