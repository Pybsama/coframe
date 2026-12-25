/**
 * Filters tiny leading zero-byte PCM chunks (<=4 bytes all zeros) before playback or TTFA timing.
 */
export function isLeadingSilentChunk(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return true;
  if (bytes.byteLength <= 4 && bytes.every((b) => b === 0)) return true;
  return false;
}

/**
 * Decodes standard OR URL-safe (`-`/`_`) base64 strings (ignoring whitespace and missing padding).
 */
export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = cleaned.length % 4 === 0 ? cleaned : cleaned + "=".repeat(4 - (cleaned.length % 4));
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * 24 kHz 16-bit LE mono PCM WebAudio scheduler:
 * - Uses the OS device's native AudioContext sample rate (never forces 24 kHz hardware mode, which can
 *   go silent on Windows audio drivers!) and lets WebAudio resample 24 kHz buffers cleanly in C++.
 * - Supports synchronous `unlock()` inside user gestures so Chrome/Edge never leaves playback suspended.
 * - Handles base64url chunks, odd-length leftover bytes, and exposes state/error callbacks for UI feedback.
 */
export class PcmPlaybackQueue {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextStartTime = 0;
  private sources: AudioBufferSourceNode[] = [];
  private gotRealAudio = false;
  private leftoverByte: number | null = null;
  private onStateChange?: (state: "running" | "suspended" | "closed", err?: string) => void;

  constructor(onStateChange?: (state: "running" | "suspended" | "closed", err?: string) => void) {
    this.onStateChange = onStateChange;
  }

  private ensureContext(): AudioContext | null {
    if (typeof AudioContext === "undefined") return null;
    if (!this.ctx || this.ctx.state === "closed") {
      // Native hardware sample rate prevents silent output on Windows/Bluetooth drivers
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1.0;
      this.gain.connect(this.ctx.destination);
      this.ctx.onstatechange = () => {
        if (this.ctx) {
          this.onStateChange?.(this.ctx.state === "running" ? "running" : this.ctx.state === "closed" ? "closed" : "suspended");
        }
      };
    }
    return this.ctx;
  }

  /** Must be called synchronously inside a user gesture (click / Enter / keydown) to satisfy autoplay policies. */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => this.onStateChange?.(ctx.state === "running" ? "running" : "suspended"))
        .catch((err) => this.onStateChange?.("suspended", err instanceof Error ? err.message : "Audio blocked"));
    } else {
      this.onStateChange?.("running");
    }
  }

  getState(): "running" | "suspended" | "closed" {
    if (!this.ctx) return "suspended";
    return this.ctx.state === "running" ? "running" : this.ctx.state === "closed" ? "closed" : "suspended";
  }

  enqueuePcm24k(base64: string, sampleRate = 24_000): boolean {
    if (!base64) return false;
    let raw: Uint8Array;
    try {
      raw = base64ToBytes(base64);
    } catch (err) {
      this.onStateChange?.(this.getState(), err instanceof Error ? err.message : "Invalid audio chunk");
      return false;
    }

    // Strip a 44-byte RIFF/WAVE header if a server ever wraps raw PCM
    if (
      !this.gotRealAudio &&
      raw.byteLength > 44 &&
      raw[0] === 0x52 &&
      raw[1] === 0x49 &&
      raw[2] === 0x46 &&
      raw[3] === 0x46
    ) {
      raw = raw.subarray(44);
    }

    if (!this.gotRealAudio && isLeadingSilentChunk(raw)) return false;
    this.gotRealAudio = true;

    // Combine any odd trailing byte from the previous chunk so Int16 LE framing stays exact
    let bytes = raw;
    if (this.leftoverByte !== null) {
      const merged = new Uint8Array(raw.byteLength + 1);
      merged[0] = this.leftoverByte;
      merged.set(raw, 1);
      bytes = merged;
      this.leftoverByte = null;
    }
    if (bytes.byteLength % 2 === 1) {
      this.leftoverByte = bytes[bytes.byteLength - 1]!;
      bytes = bytes.subarray(0, bytes.byteLength - 1);
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.gain) return false;
    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => this.onStateChange?.(ctx.state === "running" ? "running" : "suspended"))
        .catch(() => this.onStateChange?.("suspended", "Click Enable Audio to hear AI voice"));
      this.onStateChange?.("suspended");
    }

    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount === 0) return false;

    const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
    const buffer = ctx.createBuffer(1, sampleCount, sampleRate);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      ch[i] = view.getInt16(i * 2, true) / 32768;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain);
    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.025, this.nextStartTime);
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.sources.push(src);
    src.onended = () => {
      const idx = this.sources.indexOf(src);
      if (idx >= 0) this.sources.splice(idx, 1);
    };
    return true;
  }

  /** Hard flush for turn-based models (gemini-live-1 / openai-realtime / modular TTS). Do NOT call on Duplex 1 VAD! */
  flush(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // already stopped
      }
    }
    this.sources = [];
    this.leftoverByte = null;
    this.gotRealAudio = false;
    this.nextStartTime = this.ctx ? this.ctx.currentTime : 0;
  }

  async close(): Promise<void> {
    this.flush();
    await this.ctx?.close();
    this.ctx = null;
    this.gain = null;
  }
}

/**
 * Downsamples Float32 mic samples to 16 kHz 16-bit LE mono PCM base64.
 */
export function float32ToPcm16kBase64(input: Float32Array, inputSampleRate: number): string {
  const ratio = inputSampleRate / 16_000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = Math.min(input.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, input[srcIdx] ?? 0));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return bytesToBase64(new Uint8Array(out.buffer));
}

/**
 * Computes a normalized RMS audio level (0..1) from Float32 PCM samples for UI meters.
 */
export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.8);
}
