import type { CaptionEntry, DeicticContext, DuplexKnobs, ModeId, SceneDiff } from "@inkpair/schema";

export interface SessionCapabilities {
  nativeAudio: boolean;
  fullDuplex: boolean;
  visionFrames: boolean;
  interruptFlushMode: "hard_flush" | "soft_duplex";
  maxVideoChunkBytes: number;
}

export interface SessionInitConfig {
  modeId: ModeId;
  systemInstruction: string;
  voice?: string;
  language?: string;
  thinkingLevel?: "minimal" | "low" | "medium" | "high";
  outputModality?: "audio" | "text";
  responseStyle?: "concise" | "balanced" | "deep";
  /** True only when user clicked Live voice (requests microphone). False lets typed turns still receive voice + text! */
  requireMic?: boolean;
  duplexKnobs?: DuplexKnobs;
  apiKey?: string;
  ephemeralToken?: string;
  interactionId?: string;
  baseUrl?: string;
  audioElement?: HTMLAudioElement;
  mediaStream?: MediaStream;
  enableVision?: boolean;
  /** Optional server-broker endpoint to mint ephemeral WebRTC tokens using user key or server key. */
  brokerUrl?: string;
}

export interface VisionFrameMeta {
  worldBounds: [number, number, number, number];
  reason: "user_pause" | "pan_settle" | "laser_circle" | "explicit_inspect";
}

export type NormalizedLiveEvent =
  | { type: "connected"; sessionId?: string }
  | { type: "status"; status: "in_progress" | "requires_action" | "idle" | "completed" | "failed" | "cancelled" }
  | { type: "audio_chunk"; pcm24kBase64: string }
  | { type: "transcript"; entry: CaptionEntry }
  | { type: "function_call"; callId: string; name: string; args: Record<string, unknown> }
  | { type: "interrupted" }
  | { type: "requires_reconnection" }
  | { type: "error"; code?: string; message: string }
  | { type: "closed"; reason?: string };

export interface LiveBoardSession {
  readonly capabilities: SessionCapabilities;
  isConnected(): boolean;
  connect(config: SessionInitConfig): Promise<void>;
  sendAudioChunk(pcm16kBase64: string): void;
  sendVisionFrame(jpegBase64: string, meta: VisionFrameMeta): void;
  sendContextEvent(event: { kind: "scene_diff"; diff: SceneDiff; proactive?: boolean } | { kind: "deictic"; context: DeicticContext }): void;
  sendTextTurn(text: string, mode: "queue" | "immediate"): Promise<void>;
  sendToolResult(callId: string, name: string, result: unknown, isError?: boolean): Promise<void>;
  updateSystemInstruction?(instruction: string): void;
  setMicMuted(muted: boolean): void;
  setVisionEnabled(enabled: boolean): void;
  disconnect(reason: "complete" | "detach"): Promise<void>;
  on(handler: (ev: NormalizedLiveEvent) => void): () => void;
}
