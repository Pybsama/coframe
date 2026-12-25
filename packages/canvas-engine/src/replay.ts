import * as Y from "yjs";
import type { ReplayMarker } from "@coframe/schema";
import { BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

export interface ReplayDeltaEntry {
  tMs: number;
  /** base64 encoded Yjs binary update */
  updateB64: string;
  origin: string;
}

export interface ReplayCursorEntry {
  tMs: number;
  peerId: string;
  displayName: string;
  color: string;
  x: number;
  y: number;
  statusLabel?: string;
}

export interface ReplayTimeline {
  version: 1;
  boardId: string;
  startedAt: number;
  durationMs: number;
  baselineB64: string;
  deltas: ReplayDeltaEntry[];
  markers: ReplayMarker[];
  cursors: ReplayCursorEntry[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Real compact OpLog recorder & vector time-travel engine.
 * Captures baseline Yjs state, incremental binary deltas, turn/decision/checkpoint markers,
 * and transient AI/human cursor keyframes so any session can be scrubbed & forked cleanly.
 */
export class ReplayRecorder {
  private readonly store: BoardStore;
  private baseline: Uint8Array;
  private startedAt: number;
  private deltas: ReplayDeltaEntry[] = [];
  private markers: ReplayMarker[] = [];
  private cursors: ReplayCursorEntry[] = [];
  private lastCursorAt = 0;
  private recording = true;
  private updateHandler: (update: Uint8Array, origin: unknown) => void;
  private storageKey: string;

  constructor(store: BoardStore) {
    this.store = store;
    const boardId = store.getMeta().id;
    this.storageKey = `coframe.replay.${boardId}`;
    this.startedAt = Date.now();
    this.baseline = Y.encodeStateAsUpdate(store.doc);

    this.restoreFromStorage();

    this.updateHandler = (update: Uint8Array, origin: unknown) => {
      if (!this.recording || origin === "replay:restore") return;
      const tMs = Math.max(0, Date.now() - this.startedAt);
      this.deltas.push({
        tMs,
        updateB64: uint8ToBase64(update),
        origin: typeof origin === "string" ? origin : "remote"
      });
      // Cap in-memory delta log to 2,500 updates by folding oldest baseline if needed
      if (this.deltas.length > 2500) {
        this.compact();
      }
      this.persistThrottled();
    };
    store.doc.on("update", this.updateHandler);
  }

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistThrottled(): void {
    if (typeof localStorage === "undefined") return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      try {
        const serialized = JSON.stringify(this.exportTimeline());
        if (serialized.length < 2_500_000) {
          localStorage.setItem(this.storageKey, serialized);
        }
      } catch {
        // storage quota full — keep in memory
      }
    }, 1000);
  }

  private restoreFromStorage(): void {
    if (typeof localStorage === "undefined") return;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as ReplayTimeline;
      if (parsed.version === 1 && parsed.baselineB64 && Array.isArray(parsed.deltas)) {
        this.startedAt = parsed.startedAt;
        this.baseline = base64ToUint8(parsed.baselineB64);
        this.deltas = parsed.deltas;
        this.markers = parsed.markers ?? [];
        this.cursors = parsed.cursors ?? [];
      }
    } catch {
      // ignore corrupted local replay cache
    }
  }

  private compact(): void {
    const foldCount = Math.floor(this.deltas.length * 0.4);
    const temp = new Y.Doc();
    Y.applyUpdate(temp, this.baseline);
    for (let i = 0; i < foldCount; i++) {
      Y.applyUpdate(temp, base64ToUint8(this.deltas[i]!.updateB64));
    }
    this.baseline = Y.encodeStateAsUpdate(temp);
    this.deltas = this.deltas.slice(foldCount);
    temp.destroy();
  }

  recordMarker(kind: ReplayMarker["kind"], label: string, turnEpoch?: number): void {
    const tMs = Math.max(0, Date.now() - this.startedAt);
    this.markers.push({
      id: `mk_${Math.random().toString(36).slice(2, 8)}`,
      timestampMs: tMs,
      kind,
      label,
      turnEpoch
    });
    this.persistThrottled();
  }

  recordCursor(peerId: string, displayName: string, color: string, x: number, y: number, statusLabel?: string): void {
    const now = Date.now();
    if (now - this.lastCursorAt < 180) return;
    this.lastCursorAt = now;
    this.cursors.push({
      tMs: Math.max(0, now - this.startedAt),
      peerId,
      displayName,
      color,
      x: Math.round(x),
      y: Math.round(y),
      statusLabel
    });
    if (this.cursors.length > 1500) {
      this.cursors = this.cursors.slice(-1000);
    }
  }

  resetBaseline(): void {
    this.startedAt = Date.now();
    this.baseline = Y.encodeStateAsUpdate(this.store.doc);
    this.deltas = [];
    this.markers = [{ id: "mk_start", timestampMs: 0, kind: "turn_start", label: "Session start" }];
    this.cursors = [];
    this.persistThrottled();
  }

  setRecording(enabled: boolean): void {
    this.recording = enabled;
  }

  getDurationMs(): number {
    const lastDelta = this.deltas[this.deltas.length - 1]?.tMs ?? 0;
    const lastMarker = this.markers[this.markers.length - 1]?.timestampMs ?? 0;
    return Math.max(1000, lastDelta, lastMarker);
  }

  getMarkers(): ReplayMarker[] {
    return [...this.markers];
  }

  exportTimeline(): ReplayTimeline {
    return {
      version: 1,
      boardId: this.store.getMeta().id,
      startedAt: this.startedAt,
      durationMs: this.getDurationMs(),
      baselineB64: uint8ToBase64(this.baseline),
      deltas: [...this.deltas],
      markers: [...this.markers],
      cursors: [...this.cursors]
    };
  }

  loadTimeline(timeline: ReplayTimeline): void {
    this.startedAt = timeline.startedAt;
    this.baseline = base64ToUint8(timeline.baselineB64);
    this.deltas = [...timeline.deltas];
    this.markers = [...timeline.markers];
    this.cursors = [...timeline.cursors];
    this.persistThrottled();
  }

  /**
   * Reconstructs the exact vector Y.Doc state at timestamp `targetMs`.
   */
  reconstructDocAt(targetMs: number): Y.Doc {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, this.baseline);
    for (const delta of this.deltas) {
      if (delta.tMs <= targetMs) {
        Y.applyUpdate(doc, base64ToUint8(delta.updateB64));
      } else {
        break;
      }
    }
    return doc;
  }

  getLatestCursorsAt(targetMs: number): ReplayCursorEntry[] {
    const map = new Map<string, ReplayCursorEntry>();
    for (const c of this.cursors) {
      if (c.tMs <= targetMs) map.set(c.peerId, c);
      else break;
    }
    return Array.from(map.values());
  }

  /**
   * Forks the board at timestamp `targetMs` into a brand-new standalone BoardStore snapshot.
   */
  forkSnapshotAt(targetMs: number, newBoardId: string, newTitle: string): Uint8Array {
    const doc = this.reconstructDocAt(targetMs);
    const meta = doc.getMap<unknown>("meta");
    doc.transact(() => {
      meta.set("id", newBoardId);
      meta.set("title", newTitle);
      meta.set("updatedAt", Date.now());
    }, HUMAN_ORIGIN);
    const bytes = Y.encodeStateAsUpdate(doc);
    doc.destroy();
    return bytes;
  }

  destroy(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.store.doc.off("update", this.updateHandler);
  }
}

export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
