import {
  INKPAIR_TOOL_DECLARATIONS,
  type LiveBoardSession,
  type NormalizedLiveEvent,
  type SessionCapabilities,
  type SessionInitConfig,
  type VisionFrameMeta
} from "@inkpair/ai-core";
import type { DeicticContext, SceneDiff } from "@inkpair/schema";

/**
 * OpenAI Realtime API adapter (`gpt-realtime-2.1` / `gpt-realtime-2.1-mini`):
 * Uses WebRTC `/v1/realtime/calls` with ephemeral client secret + `oai-events` DataChannel.
 */
export class OpenAIRealtimeSession implements LiveBoardSession {
  readonly model: string;
  readonly capabilities: SessionCapabilities = {
    nativeAudio: true,
    fullDuplex: false,
    visionFrames: true,
    interruptFlushMode: "hard_flush",
    maxVideoChunkBytes: 48 * 1024
  };
  private listeners = new Set<(ev: NormalizedLiveEvent) => void>();
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private mediaStream: MediaStream | null = null;
  private modelTranscript = "";
  private modelTranscriptId = "oai_m_1";
  private connected = false;
  private modelGenerating = false;
  private pendingContext = new Map<string, string>();
  private outputModality: "audio" | "text" = "audio";

  constructor(model: "gpt-realtime-2.1" | "gpt-realtime-2.1-mini" = "gpt-realtime-2.1") {
    this.model = model;
  }

  isConnected(): boolean {
    return this.connected;
  }

  on(handler: (ev: NormalizedLiveEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit(ev: NormalizedLiveEvent): void {
    if (ev.type === "status") {
      this.modelGenerating = ev.status === "in_progress";
    } else if (ev.type === "interrupted" || ev.type === "closed") {
      this.modelGenerating = false;
    }
    for (const fn of this.listeners) fn(ev);
  }

  async connect(config: SessionInitConfig): Promise<void> {
    const token = config.ephemeralToken ?? config.apiKey;
    if (!token) {
      throw new Error("OpenAI Realtime requires an ephemeral client secret or API key.");
    }
    this.outputModality = config.outputModality ?? "audio";

    const pc = new RTCPeerConnection();
    this.pc = pc;
    let negotiated = false;
    try {
      if (this.outputModality === "audio" && config.requireMic !== false) {
        const stream =
          config.mediaStream ??
          (await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false
          }));
        this.mediaStream = stream;
        for (const track of stream.getTracks()) pc.addTrack(track, stream);
        pc.ontrack = (ev) => {
          if (config.audioElement && ev.streams[0]) {
            config.audioElement.srcObject = ev.streams[0];
            void config.audioElement.play().catch(() => undefined);
          }
        };
      } else if (this.outputModality === "audio") {
        pc.ontrack = (ev) => {
          if (config.audioElement && ev.streams[0]) {
            config.audioElement.srcObject = ev.streams[0];
            void config.audioElement.play().catch(() => undefined);
          }
        };
      }

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          this.connected = false;
          if (negotiated) {
            this.emit({ type: "error", message: "OpenAI Realtime WebRTC connection failed." });
          }
        }
      };

      const dc = pc.createDataChannel("oai-events");
      this.dc = dc;
      const openPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("OpenAI Realtime DataChannel timed out.")), 15_000);
        dc.onopen = () => {
          clearTimeout(timer);
          this.connected = true;
          dc.send(
            JSON.stringify({
              type: "session.update",
              session: {
                instructions: config.systemInstruction,
                ...(config.voice && this.outputModality === "audio"
                  ? { audio: { output: { voice: config.voice } } }
                  : {}),
                tools: INKPAIR_TOOL_DECLARATIONS.map((t) => ({
                  type: "function",
                  name: t.name,
                  description: t.description,
                  parameters: t.parameters
                })),
                tool_choice: "auto"
              }
            })
          );
          this.emit({ type: "connected" });
          resolve();
        };
        dc.onerror = () => {
          clearTimeout(timer);
          reject(new Error("OpenAI Realtime DataChannel error."));
        };
        dc.onclose = () => {
          this.connected = false;
          if (negotiated) {
            this.emit({ type: "closed", reason: "datachannel_closed" });
          }
        };
      });
      openPromise.catch(() => undefined);
      dc.onmessage = (e) => {
        try {
          this.handleEvent(JSON.parse(String(e.data)));
        } catch {
          // ignore
        }
      };

      const offer = await pc.createOffer({ offerToReceiveAudio: this.outputModality === "audio" });
      await pc.setLocalDescription(offer);

      const res = await fetch(`https://api.openai.com/v1/realtime/calls?model=${encodeURIComponent(this.model)}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/sdp"
        },
        body: offer.sdp
      });
      if (!res.ok) {
        throw new Error(`OpenAI Realtime WebRTC failed (${res.status}): ${(await res.text()).slice(0, 260)}`);
      }
      const answerSdp = await res.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      await openPromise;
      negotiated = true;
    } catch (err) {
      this.dc?.close();
      this.pc?.close();
      this.dc = null;
      this.pc = null;
      if (this.mediaStream) {
        for (const track of this.mediaStream.getTracks()) track.stop();
        this.mediaStream = null;
      }
      throw err;
    }
  }

  private handleEvent(ev: Record<string, unknown>): void {
    const type = String(ev.type ?? "");
    if (type === "input_audio_buffer.speech_started") {
      this.emit({ type: "interrupted" });
      return;
    }
    if (
      (type === "response.audio_transcript.delta" ||
        type === "response.output_audio_transcript.delta" ||
        type === "response.text.delta" ||
        type === "response.output_text.delta") &&
      typeof ev.delta === "string"
    ) {
      this.modelTranscript += ev.delta;
      this.emit({
        type: "transcript",
        entry: {
          transcriptId: this.modelTranscriptId,
          source: "model",
          text: this.modelTranscript,
          isFinal: false,
          updatedAt: Date.now()
        }
      });
      return;
    }
    if (
      type === "response.audio_transcript.done" ||
      type === "response.output_audio_transcript.done" ||
      type === "response.text.done" ||
      type === "response.output_text.done"
    ) {
      this.emit({
        type: "transcript",
        entry: {
          transcriptId: this.modelTranscriptId,
          source: "model",
          text: String(ev.transcript ?? ev.text ?? this.modelTranscript),
          isFinal: true,
          updatedAt: Date.now()
        }
      });
      this.modelTranscript = "";
      this.modelTranscriptId = `oai_m_${Date.now()}`;
      return;
    }
    if (type === "conversation.item.input_audio_transcription.completed" && typeof ev.transcript === "string") {
      this.emit({
        type: "transcript",
        entry: {
          transcriptId: `oai_u_${Date.now()}`,
          source: "user",
          text: ev.transcript,
          isFinal: true,
          updatedAt: Date.now()
        }
      });
      return;
    }
    if (type === "response.function_call_arguments.done") {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(String(ev.arguments ?? "{}")) as Record<string, unknown>;
      } catch {
        // ignore invalid json
      }
      this.emit({
        type: "function_call",
        callId: String(ev.call_id ?? ""),
        name: String(ev.name ?? ""),
        args
      });
      return;
    }
    if (type === "response.done") {
      this.emit({ type: "status", status: "idle" });
      return;
    }
    if (type === "error") {
      const err = ev.error as { code?: string; message?: string } | undefined;
      this.emit({ type: "error", code: err?.code, message: err?.message ?? "OpenAI Realtime error" });
    }
  }

  private send(payload: unknown): void {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(payload));
  }

  sendAudioChunk(_pcm16kBase64: string): void {
    // Carried over RTP audio track
  }

  sendVisionFrame(jpegBase64: string, _meta: VisionFrameMeta): void {
    this.send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_image", image_url: `data:image/jpeg;base64,${jpegBase64}` }]
      }
    });
  }

  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff; proactive?: boolean } | { kind: "deictic"; context: DeicticContext }): void {
    const note = `[${event.kind}] ${JSON.stringify(event.kind === "deictic" ? event.context : event.diff)}`;
    this.pendingContext.set(event.kind, note);
    // Push silently into the OpenAI Realtime conversation context while idle so voice turns see live board edits!
    if (!this.modelGenerating && this.dc?.readyState === "open") {
      this.send({
        type: "conversation.item.create",
        item: { type: "message", role: "user", content: [{ type: "input_text", text: note }] }
      });
      this.pendingContext.delete(event.kind);
    }
  }

  updateSystemInstruction(instruction: string): void {
    if (this.dc?.readyState === "open") {
      this.send({
        type: "session.update",
        session: { instructions: instruction }
      });
    }
  }

  async sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void> {
    if (mode === "immediate") {
      this.send({ type: "response.cancel" });
      this.send({ type: "output_audio_buffer.clear" });
    }
    const ctxNotes = Array.from(this.pendingContext.values()).join("\n");
    this.pendingContext.clear();
    const merged = ctxNotes ? `${ctxNotes}\n\n${text}` : text;
    this.emit({ type: "status", status: "in_progress" });
    this.send({
      type: "conversation.item.create",
      item: { type: "message", role: "user", content: [{ type: "input_text", text: merged }] }
    });
    this.send({
      type: "response.create",
      response: this.outputModality === "text" ? { output_modalities: ["text"] } : undefined
    });
  }

  async sendToolResult(callId: string, _name: string, result: unknown): Promise<void> {
    this.send({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: callId, output: JSON.stringify(result) }
    });
    this.send({
      type: "response.create",
      response: this.outputModality === "text" ? { output_modalities: ["text"] } : undefined
    });
  }

  setMicMuted(muted: boolean): void {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getAudioTracks()) track.enabled = !muted;
    }
  }

  setVisionEnabled(_enabled: boolean): void {
    // Vision uses event-triggered snapshots on OpenAI Realtime
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.dc?.close();
    this.pc?.close();
    this.dc = null;
    this.pc = null;
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
    this.emit({ type: "closed", reason: "disconnect" });
  }
}
