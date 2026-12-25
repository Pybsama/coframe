import {
  COFRAME_TOOL_DECLARATIONS,
  type LiveBoardSession,
  type NormalizedLiveEvent,
  type SessionCapabilities,
  type SessionInitConfig,
  type VisionFrameMeta
} from "@coframe/ai-core";
import type { DeicticContext, SceneDiff } from "@coframe/schema";

const ZERO_PCM_16K_200MS_B64 =
  typeof btoa !== "undefined"
    ? btoa(String.fromCharCode(...new Uint8Array(6400)))
    : Buffer.alloc(6400).toString("base64");

export type GeminiLiveVariant = "gemini-live-1" | "gemini-live-duplex-1";

export const GEMINI_LIVE_PRESET_VOICES = [
  { id: "Fola", label: "Fola (Default)" },
  { id: "Puck", label: "Puck" },
  { id: "Charon", label: "Charon" },
  { id: "Kore", label: "Kore" },
  { id: "Fenrir", label: "Fenrir" },
  { id: "Aoede", label: "Aoede" }
] as const;

/** Translates WebSocket close codes into clear, actionable human messages. */
export function describeGeminiCloseCode(code: number, reason?: string): string {
  const detail = reason ? ` (${reason})` : "";
  switch (code) {
    case 1000:
      return "Session closed cleanly.";
    case 1006:
      return `Connection dropped unexpectedly${detail}. Check network or API key access.`;
    case 1007:
      return `Gemini Live rejected session setup (invalid argument, close 1007)${detail}. Verify model/voice/thinking settings.`;
    case 1008:
      return `Gemini Live closed session (auth, policy, or 120s inactivity timeout, close 1008)${detail}. Check your Gemini API key permissions.`;
    case 1011:
      return `Gemini Live encountered a server error (close 1011)${detail}. Please retry.`;
    default:
      return reason || `Gemini Live disconnected (code ${code}).`;
  }
}

export interface BidiParseState {
  modelTranscriptId: string;
  userTranscriptId: string;
  modelBuffer: string;
  userBuffer: string;
  sawAudioModality: boolean;
}

/** Pure parser for BidiGenerateContent (`v1beta`) server messages (unit-testable). */
export function parseBidiServerMessage(
  msg: Record<string, unknown>,
  state: BidiParseState,
  now = Date.now()
): { setupComplete: boolean; events: NormalizedLiveEvent[] } {
  const events: NormalizedLiveEvent[] = [];
  if (msg.setupComplete !== undefined) {
    return { setupComplete: true, events };
  }

  const toolCall = msg.toolCall as
    | { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> }
    | undefined;
  if (toolCall?.functionCalls) {
    for (const fc of toolCall.functionCalls) {
      events.push({
        type: "function_call",
        callId: fc.id ?? `fc_${now}_${Math.random().toString(36).slice(2, 6)}`,
        name: fc.name ?? "",
        args: fc.args ?? {}
      });
    }
  }

  const goAway = msg.goAway as { timeLeft?: string } | undefined;
  if (goAway) {
    events.push({ type: "requires_reconnection" });
  }

  const sc = msg.serverContent as
    | {
        interrupted?: boolean;
        turnComplete?: boolean;
        generationComplete?: boolean;
        interactionStatus?: string;
        modelTurn?: { parts?: Array<{ text?: string; thought?: boolean; inlineData?: { data?: string; mimeType?: string } }> };
        inputTranscription?: { text?: string };
        outputTranscription?: { text?: string };
      }
    | undefined;
  if (!sc) return { setupComplete: false, events };

  if (sc.interrupted) {
    state.modelBuffer = "";
    state.modelTranscriptId = `m_${now}`;
    events.push({ type: "interrupted" });
  }

  let partTextDelta = "";
  for (const part of sc.modelTurn?.parts ?? []) {
    if (part.inlineData?.data) {
      state.sawAudioModality = true;
      events.push({ type: "audio_chunk", pcm24kBase64: part.inlineData.data });
    }
    if (typeof part.text === "string" && part.text && !part.thought) {
      partTextDelta += part.text;
    }
  }

  if (sc.inputTranscription?.text) {
    state.userBuffer += sc.inputTranscription.text;
    events.push({
      type: "transcript",
      entry: {
        transcriptId: state.userTranscriptId,
        source: "user",
        text: state.userBuffer.trim(),
        isFinal: Boolean(sc.turnComplete),
        updatedAt: now
      }
    });
  }

  // On AUDIO sessions, read outputTranscription. On TEXT sessions, read modelTurn.parts[].text.
  const modelDelta = sc.outputTranscription?.text ?? (state.sawAudioModality ? "" : partTextDelta);
  if (modelDelta) {
    state.modelBuffer += modelDelta;
    events.push({
      type: "transcript",
      entry: {
        transcriptId: state.modelTranscriptId,
        source: "model",
        text: state.modelBuffer,
        isFinal: Boolean(sc.turnComplete || sc.generationComplete),
        updatedAt: now
      }
    });
  }

  // Under LOW/MEDIUM/HIGH thinking, turnComplete fires on intermediate spoken updates;
  // wait for interactionStatus === "IDLE" before declaring the turn finished.
  const isTurnReallyIdle =
    sc.interactionStatus === "IDLE" || (!sc.interactionStatus && Boolean(sc.turnComplete));

  if (isTurnReallyIdle) {
    events.push({ type: "status", status: "idle" });
    state.modelBuffer = "";
    state.modelTranscriptId = `m_${now + 1}`;
    state.userBuffer = "";
    state.userTranscriptId = `u_${now + 1}`;
  } else if (sc.interactionStatus === "IN_PROGRESS") {
    events.push({ type: "status", status: "in_progress" });
  }

  return { setupComplete: false, events };
}

/** Pure parser for Live Interactions (`v1beta`) server events over WebRTC DataChannel or WS. */
export function parseLiveInteractionEvent(
  ev: Record<string, unknown>,
  transcriptBuffers: Map<string, string>,
  now = Date.now()
): { ready?: boolean; interactionId?: string; events: NormalizedLiveEvent[] } {
  const events: NormalizedLiveEvent[] = [];
  const type = String(ev.event_type ?? "");

  if (type === "interaction.created" || type === "interaction.connected") {
    const id = typeof ev.id === "string" ? ev.id : undefined;
    return { ready: true, interactionId: id, events };
  }
  if (type === "interaction.requires_reconnection") {
    events.push({ type: "requires_reconnection" });
    return { events };
  }
  if (type === "interaction.status_update") {
    const status = String(ev.status ?? "in_progress") as
      | "in_progress"
      | "requires_action"
      | "idle"
      | "completed"
      | "failed"
      | "cancelled";
    events.push({ type: "status", status });
    return { events };
  }
  if (type === "output.audio.append" && typeof ev.data === "string") {
    events.push({ type: "audio_chunk", pcm24kBase64: ev.data });
    return { events };
  }
  if (type === "output.interrupted") {
    events.push({ type: "interrupted" });
    return { events };
  }
  if (
    type === "output.transcript.start" ||
    type === "output.transcript.delta" ||
    type === "output.transcript.stop"
  ) {
    const source = ev.source === "user" ? "user" : "model";
    const transcriptId = String(ev.transcript_id ?? `${source}_live`);
    const chunk = typeof ev.text === "string" ? ev.text : "";
    const prev = type === "output.transcript.start" ? "" : transcriptBuffers.get(transcriptId) ?? "";
    // Preserve full sentence text: only replace if server sent a cumulative string containing prev;
    // otherwise append delta/tail fragments cleanly so final chunks never wipe earlier words!
    let nextText = prev;
    if (chunk) {
      if (!prev) {
        nextText = chunk;
      } else if (chunk.startsWith(prev)) {
        nextText = chunk;
      } else if (prev.endsWith(chunk)) {
        nextText = prev;
      } else {
        const needsSpace =
          !/\s$/.test(prev) && !/^\s/.test(chunk) && !/^[,.;:!?'"\])]/.test(chunk);
        nextText = needsSpace ? `${prev} ${chunk}` : prev + chunk;
      }
    }
    transcriptBuffers.set(transcriptId, nextText);
    const isFinal = ev.transcription_type === "final" || type === "output.transcript.stop";
    if (nextText) {
      events.push({
        type: "transcript",
        entry: {
          transcriptId,
          source,
          text: nextText.trim(),
          isFinal,
          updatedAt: now
        }
      });
    }
    if (isFinal) transcriptBuffers.delete(transcriptId);
    return { events };
  }
  if (type === "step.delta") {
    // Handle text deltas from text-only Live Interactions streams
    const delta = ev.delta as { type?: string; text?: string } | undefined;
    if (delta?.type === "text" && typeof delta.text === "string" && delta.text) {
      const id = String(ev.step_id ?? "model_step");
      const nextText = (transcriptBuffers.get(id) ?? "") + delta.text;
      transcriptBuffers.set(id, nextText);
      events.push({
        type: "transcript",
        entry: { transcriptId: id, source: "model", text: nextText, isFinal: false, updatedAt: now }
      });
    }
    return { events };
  }
  if (type === "function_call") {
    events.push({
      type: "function_call",
      callId: String(ev.call_id ?? `fc_${now}`),
      name: String(ev.name ?? ""),
      args: (ev.arguments as Record<string, unknown>) ?? {}
    });
    return { events };
  }
  if (type === "error") {
    const errObj = ev.error as { code?: string; message?: string } | undefined;
    events.push({ type: "error", code: errObj?.code, message: errObj?.message ?? "Gemini Live error" });
    return { events };
  }
  return { events };
}

/**
 * Gemini Live API adapter (`v1beta`, `store: false`):
 * - `gemini-live-1`: Stable default supporting BOTH audio WebRTC/WS and fast streaming TEXT WS turns
 *   with `mode: "immediate"` text barge-in and live tool calling.
 * - `gemini-live-duplex-1`: Full-duplex overlapping AV over Live Interactions API ONLY (never BidiGenerateContent,
 *   stop/remove video track on vision-off, no hard-cut on client VAD, 3-row Rolling Captions).
 */
export class GeminiLiveSession implements LiveBoardSession {
  readonly variant: GeminiLiveVariant;
  readonly capabilities: SessionCapabilities;
  private listeners = new Set<(ev: NormalizedLiveEvent) => void>();
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private mediaStream: MediaStream | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private sendError: unknown = null;
  private lastConfig: SessionInitConfig | null = null;
  private interactionId: string | undefined;
  private transcriptBuffers = new Map<string, string>();
  private bidiState: BidiParseState = {
    modelTranscriptId: "m_1",
    userTranscriptId: "u_1",
    modelBuffer: "",
    userBuffer: "",
    sawAudioModality: false
  };
  private pendingContextNote = "";
  private connected = false;
  private closedByClient = false;
  private reconnecting = false;
  private transportMode: "webrtc" | "live_ws" | "bidi_ws" = "bidi_ws";

  constructor(variant: GeminiLiveVariant = "gemini-live-1") {
    this.variant = variant;
    this.capabilities = {
      nativeAudio: true,
      fullDuplex: variant === "gemini-live-duplex-1",
      visionFrames: true,
      interruptFlushMode: variant === "gemini-live-duplex-1" ? "soft_duplex" : "hard_flush",
      maxVideoChunkBytes: 48 * 1024
    };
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
    this.sendError = null;
    this.closedByClient = false;
    this.lastConfig = config;
    this.bidiState = {
      modelTranscriptId: `m_${Date.now()}`,
      userTranscriptId: `u_${Date.now()}`,
      modelBuffer: "",
      userBuffer: "",
      sawAudioModality: (config.outputModality ?? "audio") === "audio"
    };
    this.transcriptBuffers.clear();

    // 1. If we already have an interactionId + ephemeralToken from /api/live/gemini/session
    if (config.ephemeralToken && config.interactionId) {
      this.interactionId = config.interactionId;
      // Only use WebRTC when mic streaming is explicitly requested (avoids unnecessary mic prompt on typed turns
      // while still streaming BOTH real 24kHz voice audio AND full text transcripts over Live Interactions WS!).
      if (config.requireMic && (config.outputModality ?? "audio") === "audio") {
        this.transportMode = "webrtc";
        await this.connectWebRtc(config);
      } else {
        this.transportMode = "live_ws";
        await this.connectLiveInteractionsWs(config);
      }
      return;
    }

    // 2. Duplex 1 uses Live Interactions API only (never BidiGenerateContent)
    if (this.variant === "gemini-live-duplex-1") {
      if (!config.apiKey && !config.ephemeralToken) {
        throw new Error("Gemini Live Duplex 1 requires a Gemini API key or server-brokered session.");
      }
      this.transportMode = "live_ws";
      await this.connectLiveInteractionsWs(config);
      return;
    }

    // 3. Direct BidiGenerateContent WS for gemini-live-1 (works with both TEXT and AUDIO modalities!)
    if (!config.apiKey) {
      throw new Error("Gemini Live 1 requires a Gemini API key or server-brokered session.");
    }
    this.transportMode = "bidi_ws";
    await this.connectBidiWs(config);
  }

  private async connectWebRtc(config: SessionInitConfig): Promise<void> {
    const pc = new RTCPeerConnection();
    this.pc = pc;

    const stream =
      config.mediaStream ??
      this.mediaStream ??
      (await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      }));
    this.mediaStream = stream;
    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    pc.ontrack = (ev) => {
      if (config.audioElement && ev.streams[0]) {
        config.audioElement.srcObject = ev.streams[0];
        void config.audioElement.play().catch(() => undefined);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        this.connected = false;
        this.emit({ type: "error", message: "WebRTC peer connection failed." });
      }
    };

    const dc = pc.createDataChannel("events");
    this.dc = dc;

    const openPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Gemini WebRTC DataChannel timed out.")), 15_000);
      dc.onopen = () => {
        clearTimeout(timer);
        this.connected = true;
        this.emit({ type: "connected", sessionId: config.interactionId });
        resolve();
      };
      dc.onclose = () => {
        clearTimeout(timer);
        this.connected = false;
        if (!this.reconnecting) {
          this.emit({ type: "closed", reason: this.closedByClient ? "complete" : "datachannel_closed" });
        }
      };
      dc.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Gemini WebRTC DataChannel error."));
      };
    });

    dc.onmessage = (e) => {
      try {
        this.handleLiveInteractionPayload(JSON.parse(String(e.data)));
      } catch {
        // ignore malformed event
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(config.interactionId!)}:webrtc`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.ephemeralToken}`
        },
        body: JSON.stringify({ offer_sdp: offer.sdp })
      }
    );
    if (!res.ok) {
      throw new Error(`Gemini WebRTC negotiation failed (${res.status}): ${(await res.text()).slice(0, 260)}`);
    }
    const answer = (await res.json()) as { answer_sdp: string };
    await pc.setRemoteDescription({ type: "answer", sdp: answer.answer_sdp });
    await openPromise;
  }

  private async connectLiveInteractionsWs(config: SessionInitConfig): Promise<void> {
    const url = config.ephemeralToken
      ? `wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=${encodeURIComponent(config.ephemeralToken)}`
      : `wss://generativelanguage.googleapis.com/v1beta/interactions/live?key=${encodeURIComponent(config.apiKey!)}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        done(() => reject(new Error("Gemini Live Interactions handshake timed out (12s).")));
      }, 12_000);

      ws.onopen = () => {
        if (config.interactionId) {
          ws.send(JSON.stringify({ event_type: "interaction.connect", id: config.interactionId }));
        } else {
          // Lowercase thinking_level on Live Interactions; never "minimal" on Duplex 1
          const rawLevel = config.thinkingLevel ?? (this.variant === "gemini-live-duplex-1" ? "medium" : "low");
          const level = this.variant === "gemini-live-duplex-1" && rawLevel === "minimal" ? "medium" : rawLevel;
          ws.send(
            JSON.stringify({
              event_type: "interaction.create",
              model: this.variant,
              store: false,
              system_instruction: config.systemInstruction,
              tools: COFRAME_TOOL_DECLARATIONS.map((t) => ({
                type: "function",
                name: t.name,
                description: t.description,
                parameters: t.parameters
              })),
              generation_config: {
                thinking_level: level,
                speech_config: [{ voice: config.voice ?? "Fola", language: config.language ?? "en-US" }]
              }
            })
          );
        }
      };

      ws.onerror = () => {
        done(() => reject(new Error("Gemini Live Interactions WebSocket error. Verify key & network.")));
      };

      ws.onclose = (ev) => {
        this.stopKeepalive();
        this.connected = false;
        const msg = describeGeminiCloseCode(ev.code, ev.reason);
        if (!settled) {
          done(() => reject(new Error(msg)));
          return;
        }
        if (!this.closedByClient && !this.reconnecting && ev.code !== 1000) {
          this.emit({ type: "error", code: String(ev.code), message: msg });
        }
        if (!this.reconnecting) {
          this.emit({ type: "closed", reason: this.closedByClient ? "complete" : msg });
        }
      };

      ws.onmessage = async (msg) => {
        try {
          const text = msg.data instanceof Blob ? await msg.data.text() : String(msg.data);
          const payload = JSON.parse(text) as Record<string, unknown>;
          const parsed = this.handleLiveInteractionPayload(payload);
          if (parsed?.ready && !settled) {
            this.connected = true;
            if (parsed.interactionId) this.interactionId = parsed.interactionId;
            if ((config.outputModality ?? "audio") === "audio") {
              this.startDuplexKeepalive();
            }
            this.emit({ type: "connected", sessionId: this.interactionId });
            done(() => resolve());
          }
          if (payload.event_type === "error" && !settled) {
            const errObj = payload.error as { message?: string } | undefined;
            done(() => reject(new Error(errObj?.message ?? "Gemini Live rejected session.")));
          }
        } catch {
          // ignore malformed frame
        }
      };
    });
  }

  private async connectBidiWs(config: SessionInitConfig): Promise<void> {
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(config.apiKey!)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    const isTextMode = config.outputModality === "text";

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        done(() => reject(new Error("Gemini Live setup timed out waiting for setupComplete (12s).")));
      }, 12_000);

      ws.onopen = () => {
        // BidiGenerateContent uses UPPERCASE thinkingLevel and NON_BLOCKING behavior when thinking enabled
        const upperThinking = (config.thinkingLevel ?? "minimal").toUpperCase();
        const generationConfig: Record<string, unknown> = {
          responseModalities: [isTextMode ? "TEXT" : "AUDIO"]
        };
        if (!isTextMode) {
          generationConfig.speechConfig = {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice ?? "Fola" } }
          };
        }
        if (upperThinking !== "MINIMAL") {
          generationConfig.thinkingConfig = { thinkingLevel: upperThinking };
        }

        ws.send(
          JSON.stringify({
            setup: {
              model: `models/${this.variant}`,
              generationConfig,
              ...(isTextMode ? {} : { inputAudioTranscription: {}, outputAudioTranscription: {} }),
              systemInstruction: { parts: [{ text: config.systemInstruction }] },
              tools: [
                {
                  functionDeclarations: COFRAME_TOOL_DECLARATIONS.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: t.parameters,
                    ...(upperThinking !== "MINIMAL" ? { behavior: "NON_BLOCKING" } : {})
                  }))
                }
              ]
            }
          })
        );
      };

      ws.onerror = () => {
        done(() => reject(new Error("Gemini BidiGenerateContent WebSocket failed to connect.")));
      };

      ws.onclose = (ev) => {
        this.connected = false;
        const msg = describeGeminiCloseCode(ev.code, ev.reason);
        if (!settled) {
          done(() => reject(new Error(msg)));
          return;
        }
        if (!this.closedByClient && ev.code !== 1000) {
          this.emit({ type: "error", code: String(ev.code), message: msg });
        }
        this.emit({ type: "closed", reason: this.closedByClient ? "complete" : msg });
      };

      ws.onmessage = async (msg) => {
        try {
          const text = msg.data instanceof Blob ? await msg.data.text() : String(msg.data);
          const payload = JSON.parse(text) as Record<string, unknown>;
          const { setupComplete, events } = parseBidiServerMessage(payload, this.bidiState);
          if (setupComplete && !settled) {
            this.connected = true;
            this.emit({ type: "connected" });
            done(() => resolve());
            return;
          }
          for (const ev of events) {
            this.emit(ev);
          }
        } catch {
          // ignore malformed event
        }
      };
    });
  }

  private handleLiveInteractionPayload(ev: Record<string, unknown>) {
    const parsed = parseLiveInteractionEvent(ev, this.transcriptBuffers);
    for (const out of parsed.events) {
      if (out.type === "requires_reconnection") {
        void this.attemptReconnect();
      }
      this.emit(out);
    }
    return parsed;
  }

  private async attemptReconnect(): Promise<void> {
    if (this.reconnecting || this.closedByClient || !this.lastConfig || !this.interactionId) return;
    this.reconnecting = true;
    try {
      // Keep MediaStream tracks alive across maintenance reconnection
      this.dc?.close();
      this.pc?.close();
      this.ws?.close();
      if (this.transportMode === "webrtc") {
        await this.connectWebRtc({ ...this.lastConfig, interactionId: this.interactionId, mediaStream: this.mediaStream ?? undefined });
      } else {
        await this.connectLiveInteractionsWs({ ...this.lastConfig, interactionId: this.interactionId });
      }
    } catch (err) {
      this.emit({ type: "error", message: err instanceof Error ? err.message : "Reconnect failed." });
    } finally {
      this.reconnecting = false;
    }
  }

  private startDuplexKeepalive(): void {
    this.stopKeepalive();
    if (this.variant !== "gemini-live-duplex-1") return;
    // Required 100-500ms zero-PCM keepalive on Duplex 1 raw WS to avoid stalling/60s idle timeout
    this.keepaliveTimer = setInterval(() => {
      if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      try {
        this.ws.send(JSON.stringify({ event_type: "input.audio.append", data: ZERO_PCM_16K_200MS_B64 }));
      } catch (err) {
        this.sendError = err;
        this.stopKeepalive();
        this.emit({ type: "error", message: String(err) });
      }
    }, 200);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  private sendJson(payload: unknown): void {
    const raw = JSON.stringify(payload);
    if (this.transportMode === "webrtc" && this.dc?.readyState === "open") {
      this.dc.send(raw);
    } else if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(raw);
    }
  }

  sendAudioChunk(pcm16kBase64: string): void {
    if (this.transportMode === "webrtc") return; // RTP carries mic audio directly
    if (this.variant === "gemini-live-duplex-1") {
      this.sendJson({ event_type: "input.audio.append", data: pcm16kBase64 });
    } else {
      this.sendJson({ realtimeInput: { audio: { data: pcm16kBase64, mimeType: "audio/pcm;rate=16000" } } });
    }
  }

  sendVisionFrame(jpegBase64: string, _meta: VisionFrameMeta): void {
    // Enforce ~48 KiB byte ceiling for DataChannel safety
    if (Math.floor((jpegBase64.length * 3) / 4) > 50 * 1024) return;
    if (this.transportMode === "webrtc" || this.transportMode === "live_ws") {
      this.sendJson({ event_type: "input.video.append", data: jpegBase64, mime_type: "image/jpeg" });
    } else {
      this.sendJson({ realtimeInput: { video: { data: jpegBase64, mimeType: "image/jpeg" } } });
    }
  }

  /**
   * Queues compact spatial/board context so it merges into the next text turn
   * instead of firing TWO separate user messages back-to-back.
   */
  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff } | { kind: "deictic"; context: DeicticContext }): void {
    if (this.variant === "gemini-live-duplex-1") return; // Duplex 1 rejects mid-session discrete input turns
    this.pendingContextNote =
      event.kind === "deictic"
        ? `[spatial_context] ${JSON.stringify(event.context)}`
        : `[board_diff] ${JSON.stringify(event.diff)}`;
  }

  async sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void> {
    if (this.variant === "gemini-live-duplex-1") {
      throw new Error("Mid-session discrete text turns are not supported on Gemini Live Duplex 1. Click Start Voice to talk full-duplex, or switch to Gemini Live 1.");
    }
    const merged = this.pendingContextNote ? `${this.pendingContextNote}\n\n${text}` : text;
    this.pendingContextNote = "";
    this.emit({ type: "status", status: "in_progress" });
    if (this.transportMode === "webrtc" || this.transportMode === "live_ws") {
      this.sendJson({ event_type: "input", content: [{ type: "text", text: merged }], mode });
    } else {
      this.sendJson({ realtimeInput: { text: merged } });
    }
  }

  async sendToolResult(callId: string, name: string, result: unknown, isError = false): Promise<void> {
    if (this.transportMode === "webrtc" || this.transportMode === "live_ws") {
      this.sendJson({ event_type: "function_result", call_id: callId, name, is_error: isError, result });
    } else {
      this.sendJson({
        toolResponse: {
          functionResponses: [{ id: callId, name, response: { output: result, isError } }]
        }
      });
    }
  }

  setMicMuted(muted: boolean): void {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
  }

  setVisionEnabled(enabled: boolean): void {
    // Critical Duplex 1 rule: when disabling vision, STOP and REMOVE video tracks rather than setting enabled=false.
    if (!enabled && this.mediaStream) {
      for (const track of this.mediaStream.getVideoTracks()) {
        track.stop();
        this.mediaStream.removeTrack(track);
      }
    }
  }

  async disconnect(reason: "complete" | "detach"): Promise<void> {
    this.closedByClient = true;
    this.stopKeepalive();
    if (!this.sendError && reason === "complete") {
      if (this.transportMode === "webrtc" || this.transportMode === "live_ws") {
        this.sendJson({ event_type: "interaction.complete" });
      }
    } else if (reason === "detach") {
      this.sendJson({ event_type: "interaction.disconnect" });
    }
    this.dc?.close();
    this.pc?.close();
    this.ws?.close();
    this.dc = null;
    this.pc = null;
    this.ws = null;
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
    this.connected = false;
    this.emit({ type: "closed", reason });
  }
}
