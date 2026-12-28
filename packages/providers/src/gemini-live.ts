import {
  INKPAIR_TOOL_DECLARATIONS,
  type LiveBoardSession,
  type NormalizedLiveEvent,
  type SessionCapabilities,
  type SessionInitConfig,
  type VisionFrameMeta
} from "@inkpair/ai-core";
import type { DeicticContext, SceneDiff } from "@inkpair/schema";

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

/** Normalizes a Live Interactions ID (strips any leading `interactions/` prefix so URL encoding stays clean). */
export function normalizeInteractionId(id: string): string {
  return id.trim().replace(/^interactions\//, "");
}

/**
 * Builds valid non-OAuth SDP exchange attempts for Gemini Live Interactions `:webrtc`.
 * Never sends `Authorization: Bearer` — Google reserves `Bearer` strictly for OAuth 2 access tokens!
 */
export function buildGeminiWebRtcRequests(
  interactionId: string,
  authToken: string
): Array<{ url: string; headers: Record<string, string>; label: string }> {
  const cleanId = encodeURIComponent(normalizeInteractionId(interactionId));
  const baseUrl = `https://generativelanguage.googleapis.com/v1beta/interactions/${cleanId}:webrtc`;
  return [
    {
      url: baseUrl,
      headers: { "Content-Type": "application/json", "x-goog-api-key": authToken },
      label: "x-goog-api-key"
    },
    {
      url: baseUrl,
      headers: { "Content-Type": "application/json", Authorization: `Token ${authToken}` },
      label: "Authorization: Token"
    },
    {
      url: `${baseUrl}?access_token=${encodeURIComponent(authToken)}`,
      headers: { "Content-Type": "application/json" },
      label: "access_token query"
    }
  ];
}

/** Wait briefly for ICE gathering so non-trickle SDP offers carry candidates reliably. */
function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 1500): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}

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

let syntheticCallCounter = 1;

function parseArgsObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

export interface PendingStepFunctionCall {
  id: string;
  name: string;
  argsJson: string;
  argsObj?: Record<string, unknown>;
}

/** Pure parser for Live Interactions (`v1beta`) server events over WebRTC DataChannel or WS. */
export function parseLiveInteractionEvent(
  ev: Record<string, unknown>,
  transcriptBuffers: Map<string, string>,
  now = Date.now(),
  pendingStepCalls?: Map<string, PendingStepFunctionCall>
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
    if (status === "requires_action" && pendingStepCalls && pendingStepCalls.size > 0) {
      for (const [key, fc] of pendingStepCalls.entries()) {
        if (fc.name) {
          events.push({
            type: "function_call",
            callId: fc.id,
            name: fc.name,
            args: fc.argsObj ?? parseArgsObject(fc.argsJson)
          });
        }
        pendingStepCalls.delete(key);
      }
    }
    if (status === "idle" || status === "completed") {
      for (const [id, text] of transcriptBuffers.entries()) {
        if (text.trim()) {
          events.push({
            type: "transcript",
            entry: { transcriptId: id, source: "model", text: text.trim(), isFinal: true, updatedAt: now }
          });
        }
      }
      transcriptBuffers.clear();
    }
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
  if (type === "step.start") {
    const step = ev.step as { type?: string; id?: string; name?: string; arguments?: unknown; args?: unknown } | undefined;
    if (step?.type === "function_call" && pendingStepCalls) {
      const stepKey = String(ev.step_id ?? ev.index ?? step.id ?? "step_fc");
      const rawArgs = step.arguments ?? step.args;
      pendingStepCalls.set(stepKey, {
        id: String(step.id ?? `fc_${now}_${syntheticCallCounter++}`),
        name: String(step.name ?? ""),
        argsJson: typeof rawArgs === "string" ? rawArgs : "",
        argsObj: rawArgs && typeof rawArgs === "object" ? (rawArgs as Record<string, unknown>) : undefined
      });
    }
    return { events };
  }
  if (type === "step.delta") {
    const delta = ev.delta as { type?: string; text?: string; arguments?: string } | undefined;
    const stepKey = String(ev.step_id ?? ev.index ?? "model_step");
    // Accumulate incremental function_call JSON arguments when streamed as steps
    if (delta?.type === "arguments_delta" && typeof delta.arguments === "string" && pendingStepCalls) {
      const pending = pendingStepCalls.get(stepKey);
      if (pending) {
        pending.argsJson += delta.arguments;
      }
      return { events };
    }
    // Handle text deltas from text-only Live Interactions streams
    if (delta?.type === "text" && typeof delta.text === "string" && delta.text) {
      const nextText = (transcriptBuffers.get(stepKey) ?? "") + delta.text;
      transcriptBuffers.set(stepKey, nextText);
      events.push({
        type: "transcript",
        entry: { transcriptId: stepKey, source: "model", text: nextText, isFinal: false, updatedAt: now }
      });
    }
    return { events };
  }
  if (type === "step.stop") {
    const stepKey = String(ev.step_id ?? ev.index ?? "model_step");
    if (pendingStepCalls?.has(stepKey)) {
      const fc = pendingStepCalls.get(stepKey)!;
      pendingStepCalls.delete(stepKey);
      if (fc.name) {
        events.push({
          type: "function_call",
          callId: fc.id,
          name: fc.name,
          args: fc.argsObj ?? parseArgsObject(fc.argsJson)
        });
      }
    }
    const finalText = transcriptBuffers.get(stepKey);
    if (finalText && finalText.trim()) {
      events.push({
        type: "transcript",
        entry: { transcriptId: stepKey, source: "model", text: finalText.trim(), isFinal: true, updatedAt: now }
      });
      transcriptBuffers.delete(stepKey);
    }
    return { events };
  }
  if (type === "function_call") {
    const nested = ev.function_call as { id?: string; call_id?: string; name?: string; arguments?: unknown; args?: unknown } | undefined;
    const name = String(ev.name ?? nested?.name ?? "");
    const callId = String(ev.call_id ?? ev.id ?? nested?.call_id ?? nested?.id ?? `fc_${now}_${syntheticCallCounter++}`);
    const args = parseArgsObject(ev.arguments ?? ev.args ?? nested?.arguments ?? nested?.args);
    if (name) {
      events.push({ type: "function_call", callId, name, args });
    }
    return { events };
  }
  if (type === "tool_call" || Array.isArray(ev.function_calls) || Array.isArray(ev.functionCalls)) {
    const list = (ev.function_calls ?? ev.functionCalls ?? (ev.tool_call as { function_calls?: unknown[]; functionCalls?: unknown[] } | undefined)?.function_calls ?? (ev.tool_call as { functionCalls?: unknown[] } | undefined)?.functionCalls ?? []) as Array<{ id?: string; call_id?: string; name?: string; arguments?: unknown; args?: unknown }>;
    for (const fc of list) {
      if (!fc?.name) continue;
      events.push({
        type: "function_call",
        callId: String(fc.call_id ?? fc.id ?? `fc_${now}_${syntheticCallCounter++}`),
        name: String(fc.name),
        args: parseArgsObject(fc.arguments ?? fc.args)
      });
    }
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
  private pendingStepCalls = new Map<string, PendingStepFunctionCall>();
  private bidiState: BidiParseState = {
    modelTranscriptId: "m_1",
    userTranscriptId: "u_1",
    modelBuffer: "",
    userBuffer: "",
    sawAudioModality: false
  };
  private pendingContext = new Map<string, string>();
  private modelGenerating = false;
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

  /** True when the session connected over WebSocket (not WebRTC RTP) and therefore needs client-side PCM mic chunks. */
  needsClientMicPcm(): boolean {
    return this.transportMode !== "webrtc";
  }

  on(handler: (ev: NormalizedLiveEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit(ev: NormalizedLiveEvent): void {
    if (ev.type === "status") {
      this.modelGenerating = ev.status === "in_progress";
    } else if (ev.type === "audio_chunk") {
      this.modelGenerating = true;
    } else if (ev.type === "interrupted" || ev.type === "closed") {
      this.modelGenerating = false;
    }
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
    this.pendingStepCalls.clear();

    // 1. If we already have an interactionId + ephemeralToken from /api/live/gemini/session
    if (config.ephemeralToken && config.interactionId) {
      this.interactionId = normalizeInteractionId(config.interactionId);
      // Only use WebRTC when mic streaming is explicitly requested (avoids unnecessary mic prompt on typed turns
      // while still streaming BOTH real 24kHz voice audio AND full text transcripts over Live Interactions WS!).
      if (config.requireMic && (config.outputModality ?? "audio") === "audio") {
        this.transportMode = "webrtc";
        try {
          await this.connectWebRtc(config);
          return;
        } catch (rtcErr) {
          // Cleanly fall back to Live Interactions WS (or direct Bidi WS) if `:webrtc` auth/network rejects!
          console.warn("[inkpair] Gemini WebRTC failed, falling back to WebSocket:", rtcErr);
          this.cleanupPeer();
          this.transportMode = "live_ws";
          try {
            await this.connectLiveInteractionsWs(config);
            return;
          } catch (wsErr) {
            if (config.apiKey && this.variant === "gemini-live-1") {
              this.ws?.close();
              this.ws = null;
              this.transportMode = "bidi_ws";
              await this.connectBidiWs(config);
              return;
            }
            const rtcMsg = rtcErr instanceof Error ? rtcErr.message : String(rtcErr);
            const wsMsg = wsErr instanceof Error ? wsErr.message : String(wsErr);
            throw new Error(`${rtcMsg} (WebSocket fallback also failed: ${wsMsg})`);
          }
        }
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

  private cleanupPeer(): void {
    if (this.dc) {
      this.dc.onopen = null;
      this.dc.onclose = null;
      this.dc.onerror = null;
      this.dc.onmessage = null;
      try {
        this.dc.close();
      } catch {
        // ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
  }

  private async connectWebRtc(config: SessionInitConfig): Promise<void> {
    const pc = new RTCPeerConnection();
    this.pc = pc;
    let negotiated = false;
    let openPromise: Promise<void> | null = null;

    try {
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
          if (negotiated) {
            this.emit({ type: "error", message: "WebRTC peer connection failed." });
          }
        }
      };

      const dc = pc.createDataChannel("events");
      this.dc = dc;

      openPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Gemini WebRTC DataChannel timed out.")), 15_000);
        dc.onopen = () => {
          clearTimeout(timer);
          this.connected = true;
          this.emit({ type: "connected", sessionId: this.interactionId ?? config.interactionId });
          resolve();
        };
        dc.onclose = () => {
          clearTimeout(timer);
          this.connected = false;
          if (negotiated && !this.reconnecting) {
            this.emit({ type: "closed", reason: this.closedByClient ? "complete" : "datachannel_closed" });
          }
        };
        dc.onerror = () => {
          clearTimeout(timer);
          reject(new Error("Gemini WebRTC DataChannel error."));
        };
      });
      // Prevent unhandled rejection if SDP fetch throws before we await openPromise
      openPromise.catch(() => undefined);

      dc.onmessage = async (e) => {
        try {
          const text =
            typeof e.data === "string"
              ? e.data
              : e.data instanceof Blob
                ? await e.data.text()
                : e.data instanceof ArrayBuffer
                  ? new TextDecoder().decode(e.data)
                  : String(e.data);
          this.handleLiveInteractionPayload(JSON.parse(text));
        } catch {
          // ignore malformed event
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, 1500);
      const offerSdp = pc.localDescription?.sdp ?? offer.sdp;

      const token = config.ephemeralToken ?? config.apiKey ?? "";
      const attempts = buildGeminiWebRtcRequests(this.interactionId ?? config.interactionId!, token);
      let res: Response | null = null;
      let lastErrText = "";
      let lastStatus = 0;

      for (const attempt of attempts) {
        const candidate = await fetch(attempt.url, {
          method: "POST",
          headers: attempt.headers,
          body: JSON.stringify({ offer_sdp: offerSdp })
        });
        if (candidate.ok) {
          res = candidate;
          break;
        }
        lastStatus = candidate.status;
        lastErrText = (await candidate.text()).slice(0, 260);
        // Only retry alternate auth schemes on 401/403
        if (candidate.status !== 401 && candidate.status !== 403) break;
      }

      if (!res) {
        throw new Error(`Gemini WebRTC negotiation failed (${lastStatus}): ${lastErrText}`);
      }
      const answer = (await res.json()) as { answer_sdp: string };
      await pc.setRemoteDescription({ type: "answer", sdp: answer.answer_sdp });
      await openPromise;
      negotiated = true;
    } catch (err) {
      this.cleanupPeer();
      throw err;
    }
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
          // Lowercase thinking_level on Live Interactions; default to "minimal" for fastest response (never "minimal" on Duplex 1)
          const rawLevel = config.thinkingLevel ?? (this.variant === "gemini-live-duplex-1" ? "medium" : "minimal");
          const level = this.variant === "gemini-live-duplex-1" && rawLevel === "minimal" ? "medium" : rawLevel;
          ws.send(
            JSON.stringify({
              event_type: "interaction.create",
              model: this.variant,
              store: false,
              system_instruction: config.systemInstruction,
              tools: INKPAIR_TOOL_DECLARATIONS.map((t) => ({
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
                  functionDeclarations: INKPAIR_TOOL_DECLARATIONS.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: t.parameters,
                    // In live voice mode, mark tools NON_BLOCKING so the AI keeps speaking seamlessly
                    // while drawing on the whiteboard (zero silent pause!). In text mode, keep blocking
                    // so the instant (<2ms) tool response triggers the full explanation in one turn.
                    ...(!isTextMode ? { behavior: "NON_BLOCKING" } : {})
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
          const text =
            typeof msg.data === "string"
              ? msg.data
              : msg.data instanceof Blob
                ? await msg.data.text()
                : msg.data instanceof ArrayBuffer
                  ? new TextDecoder().decode(msg.data)
                  : String(msg.data);
          const payload = JSON.parse(text) as Record<string, unknown>;
          const { setupComplete, events } = parseBidiServerMessage(payload, this.bidiState);
          if (payload.toolCall) {
            console.debug("[inkpair][bidi] toolCall:", payload.toolCall);
          }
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
    const parsed = parseLiveInteractionEvent(ev, this.transcriptBuffers, Date.now(), this.pendingStepCalls);
    if (ev.event_type === "function_call" || ev.event_type === "tool_call" || ev.event_type === "step.start" || ev.event_type === "step.stop") {
      console.debug("[inkpair][gemini-live] event:", ev.event_type, ev);
    }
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
    } else {
      console.warn("[inkpair][gemini-live] Dropped outbound message (channel closed):", (payload as { event_type?: string })?.event_type ?? Object.keys(payload as object)[0]);
    }
  }

  sendAudioChunk(pcm16kBase64: string): void {
    if (this.transportMode === "webrtc") return; // RTP carries mic audio directly
    if (this.transportMode === "live_ws") {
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
   * Accumulates spatial/board/instruction updates by kind so none overwrite each other!
   * On idle BidiGenerateContent voice sessions, pushes silent `clientContent` (`turnComplete: false`)
   * so Gemini sees what you just circled or sketched BEFORE you finish speaking — never interrupting active output.
   */
  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff; proactive?: boolean } | { kind: "deictic"; context: DeicticContext }): void {
    if (this.variant === "gemini-live-duplex-1") return; // Duplex 1 rejects mid-session discrete input turns
    const note =
      event.kind === "deictic"
        ? `[spatial_context] ${JSON.stringify(event.context)}`
        : `[board_diff] ${JSON.stringify(event.diff)}`;
    this.pendingContext.set(event.kind, note);

    if (this.transportMode === "bidi_ws" && !this.modelGenerating && this.ws?.readyState === WebSocket.OPEN) {
      this.sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: note }] }],
          turnComplete: false
        }
      });
      this.pendingContext.delete(event.kind);
    }
  }

  updateSystemInstruction(instruction: string): void {
    if (this.variant === "gemini-live-duplex-1") return;
    const note = `[session_update] Apply these updated mode/board guidelines going forward:\n${instruction.slice(0, 6000)}`;
    this.pendingContext.set("system", note);
    if (this.transportMode === "bidi_ws" && !this.modelGenerating && this.ws?.readyState === WebSocket.OPEN) {
      this.sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: note }] }],
          turnComplete: false
        }
      });
      this.pendingContext.delete("system");
    }
  }

  async sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void> {
    if (this.variant === "gemini-live-duplex-1") {
      throw new Error("Mid-session discrete text turns are not supported on Gemini Live Duplex 1. Click Start Voice to talk full-duplex, or switch to Gemini Live 1.");
    }
    const ctxNotes = Array.from(this.pendingContext.values()).join("\n");
    this.pendingContext.clear();
    const merged = ctxNotes ? `${ctxNotes}\n\n${text}` : text;
    this.emit({ type: "status", status: "in_progress" });
    if (this.transportMode === "webrtc" || this.transportMode === "live_ws") {
      this.sendJson({ event_type: "input", content: [{ type: "text", text: merged }], mode });
    } else if (this.lastConfig?.outputModality === "text") {
      // Canonical complete user turn for text-only BidiGenerateContent sessions
      this.sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: merged }] }],
          turnComplete: true
        }
      });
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
          functionResponses: [
            {
              id: callId,
              name,
              response: isError ? { error: result } : { output: result }
            }
          ]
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
