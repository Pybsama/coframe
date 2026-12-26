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
 * AudioWorklet processor source for low-latency off-main-thread microphone capture (~20–30 ms frames).
 */
export const PCM_CAPTURE_WORKLET_CODE = `
class CoframePcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = Math.max(256, Math.round(sampleRate * 0.03)); // ~30ms chunks
    this.buffer = new Float32Array(this.bufSize);
    this.offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this.buffer[this.offset++] = ch[i];
      if (this.offset >= this.bufSize) {
        const copy = this.buffer.slice(0);
        this.port.postMessage(copy, [copy.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("coframe-pcm-capture", CoframePcmCaptureProcessor);
`;

/**
 * 24 kHz 16-bit LE mono PCM WebAudio scheduler:
 * - Uses the OS device's native AudioContext sample rate (never forces 24 kHz hardware mode, which can
 *   go silent on Windows audio drivers!) and lets WebAudio resample 24 kHz buffers cleanly in C++.
 * - Uses per-utterance GainNodes so barge-in flushes fade smoothly over 35 ms (zero audio clicks/pops)
 *   without muting the very next incoming response!
 * - Exposes live output waveform level & queued playback duration so AI cursor presence stays synced to speech.
 */
export class PcmPlaybackQueue {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private turnGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf = new Uint8Array(128);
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
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this.levelBuf = new Uint8Array(this.analyser.frequencyBinCount);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.turnGain = this.ctx.createGain();
      this.turnGain.gain.value = 1.0;
      this.turnGain.connect(this.masterGain);
      this.ctx.onstatechange = () => {
        if (this.ctx) {
          this.onStateChange?.(this.ctx.state === "running" ? "running" : this.ctx.state === "closed" ? "closed" : "suspended");
        }
      };
    } else if (!this.turnGain && this.masterGain) {
      this.turnGain = this.ctx.createGain();
      this.turnGain.gain.value = 1.0;
      this.turnGain.connect(this.masterGain);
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

  /** Returns remaining scheduled audio duration in milliseconds (0 when silent). */
  getQueuedAudioMs(): number {
    if (!this.ctx) return 0;
    return Math.max(0, Math.round((this.nextStartTime - this.ctx.currentTime) * 1000));
  }

  isPlaying(): boolean {
    return this.sources.length > 0 && this.getQueuedAudioMs() > 10;
  }

  /** Returns normalized real-time speaking amplitude (0..1) for driving the AI cursor voice halo. */
  getOutputLevel(): number {
    if (!this.analyser || !this.isPlaying()) return 0;
    this.analyser.getByteTimeDomainData(this.levelBuf);
    let sumSq = 0;
    for (let i = 0; i < this.levelBuf.length; i++) {
      const v = (this.levelBuf[i]! - 128) / 128;
      sumSq += v * v;
    }
    return Math.min(1, Math.sqrt(sumSq / this.levelBuf.length) * 4.2);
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
    if (!ctx || !this.turnGain) return false;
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
    src.connect(this.turnGain);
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

  /**
   * Click-free barge-in flush for turn-based models:
   * ramps the outgoing utterance's GainNode down over ~35 ms while immediately swapping in a fresh GainNode
   * so incoming words right after an interruption are crisp and never clipped.
   * Do NOT call on Duplex 1 VAD!
   */
  flush(fadeMs = 36): void {
    const oldSources = this.sources;
    const oldGain = this.turnGain;
    this.sources = [];
    this.leftoverByte = null;
    this.gotRealAudio = false;

    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.nextStartTime = now;

    // Immediately swap in a fresh GainNode at unity so subsequent audio chunks start cleanly
    const freshGain = this.ctx.createGain();
    freshGain.gain.value = 1.0;
    freshGain.connect(this.masterGain);
    this.turnGain = freshGain;

    if (oldGain && oldSources.length > 0 && fadeMs > 0) {
      const fadeSec = Math.min(0.08, fadeMs / 1000);
      try {
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(Math.max(0.0001, oldGain.gain.value), now);
        oldGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      } catch {
        // ignore WebAudio scheduling edge cases
      }
      for (const s of oldSources) {
        try {
          s.stop(now + fadeSec + 0.008);
        } catch {
          // already stopped
        }
      }
      setTimeout(() => {
        try {
          oldGain.disconnect();
        } catch {
          // ignore
        }
      }, fadeMs + 35);
    } else {
      for (const s of oldSources) {
        try {
          s.stop();
        } catch {
          // already stopped
        }
      }
      try {
        oldGain?.disconnect();
      } catch {
        // ignore
      }
    }
  }

  /** Plays a gentle two-note chime so users can confirm browser audio output without using API quota. */
  playTestChime(): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return false;
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    const notes = [440, 659.25];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      env.gain.setValueAtTime(0.001, now + i * 0.11);
      env.gain.exponentialRampToValueAtTime(0.14, now + i * 0.11 + 0.02);
      env.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.18);
      osc.connect(env);
      env.connect(this.masterGain!);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.2);
    });
    return true;
  }

  async close(): Promise<void> {
    this.flush(0);
    await this.ctx?.close();
    this.ctx = null;
    this.masterGain = null;
    this.turnGain = null;
    this.analyser = null;
  }
}

/**
 * Ultra-subtle synthesized whiteboard micro-SFX (zero external assets):
 * - Quiet filtered marker-on-glass scratch modulated by live AI pen-tip speed.
 * - Soft ascending/warm chime when the AI hands the pen back for a checkpoint.
 */
export class WhiteboardSfx {
  private ctx: AudioContext | null = null;
  private noiseNode: AudioBufferSourceNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private markerGain: GainNode | null = null;
  private enabled = false;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.setMarkerVelocity(0, false);
  }

  private ensureReady(): AudioContext | null {
    if (!this.enabled || typeof AudioContext === "undefined") return null;
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === "suspended") return null;
    return this.ctx;
  }

  private ensureMarkerLoop(ctx: AudioContext): void {
    if (this.noiseNode) return;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    // Soft pink-ish filtered noise resembles a felt-tip whiteboard marker
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99 * b0 + white * 0.05;
      b1 = 0.96 * b1 + white * 0.09;
      ch[i] = (b0 + b1 + white * 0.25) * 0.7;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1850;
    filter.Q.value = 1.9;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    this.noiseNode = src;
    this.filter = filter;
    this.markerGain = gain;
  }

  /** Modulates marker scratch loudness & pitch gently from tip speed (px/s). */
  setMarkerVelocity(speedPxPerSec: number, active: boolean): void {
    if (!this.enabled) {
      if (this.markerGain && this.ctx) {
        this.markerGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.025);
      }
      return;
    }
    const ctx = this.ensureReady();
    if (!ctx) return;
    this.ensureMarkerLoop(ctx);
    if (!this.markerGain || !this.filter) return;
    const norm = active ? Math.max(0.08, Math.min(1, speedPxPerSec / 650)) : 0;
    const targetGain = active ? norm * 0.042 : 0;
    const targetFreq = 1350 + norm * 1450;
    this.markerGain.gain.setTargetAtTime(targetGain, ctx.currentTime, active ? 0.018 : 0.035);
    this.filter.frequency.setTargetAtTime(targetFreq, ctx.currentTime, 0.03);
  }

  playTurnChime(): void {
    const ctx = this.ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      env.gain.setValueAtTime(0.0001, now + i * 0.08);
      env.gain.exponentialRampToValueAtTime(0.045, now + i * 0.08 + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.08 + 0.22);
      osc.connect(env);
      env.connect(ctx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.24);
    });
  }

  async close(): Promise<void> {
    try {
      this.noiseNode?.stop();
    } catch {
      // ignore
    }
    this.noiseNode = null;
    this.filter = null;
    this.markerGain = null;
    await this.ctx?.close();
    this.ctx = null;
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
