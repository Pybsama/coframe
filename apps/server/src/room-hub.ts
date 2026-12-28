import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BoardAction, BoardElement, RoomRole, SceneGraph } from "@inkpair/schema";
import { computeFrameBounds, computeTidyLayout, elementToRect, estimateNodeSize, routeSmartConnector, solvePlacement } from "@inkpair/layout-engine";
import { BoardStore, EXTERNAL_AGENT_ORIGIN } from "@inkpair/canvas-engine";
import type { McpRoomExecutor } from "@inkpair/mcp-server";

export interface RoomActionEvent {
  id: string;
  roomId: string;
  timestamp: number;
  actorName: string;
  actorPeerId: string;
  action: BoardAction;
  createdElementId?: string;
}

export interface StoredTokenRecord {
  id: string;
  tokenHash: string;
  tokenPrefix: string;
  roomId: string;
  role: RoomRole;
  label: string;
  createdAt: number;
  expiresAt?: number;
}

export interface RoomTokenSummary {
  id: string;
  tokenPrefix: string;
  roomId: string;
  role: RoomRole;
  label: string;
  createdAt: number;
  expiresAt?: number;
}

export interface MintedRoomToken extends RoomTokenSummary {
  token: string;
}

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

type SseListener = (ev: RoomActionEvent) => void;

/**
 * Production in-process RoomHub:
 * - Maintains authoritative Yjs BoardStore per room, persisted as `.yjs` snapshots on disk.
 * - Stores SHA-256 hashed scoped tokens with optional TTL expiration and revocation.
 * - Executes MCP / Agent SDK / REST actions with real semantic layout + RBAC + locked-zone enforcement.
 * - Broadcasts real-time action events over SSE to every connected browser tab in that room.
 */
export class RoomHub implements McpRoomExecutor {
  private rooms = new Map<string, BoardStore>();
  private listeners = new Map<string, Set<SseListener>>();
  private tokens = new Map<string, StoredTokenRecord>();
  private persistDir: string;

  constructor(persistDir = process.env.INKPAIR_DATA_DIR ?? path.resolve(process.cwd(), "data")) {
    this.persistDir = persistDir;
    fs.mkdirSync(this.persistDir, { recursive: true });
    this.loadTokens();
  }

  private roomFile(roomId: string): string {
    const safe = roomId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return path.join(this.persistDir, `${safe}.yjs`);
  }

  private tokensFile(): string {
    return path.join(this.persistDir, "_tokens.json");
  }

  private loadTokens(): void {
    try {
      const f = this.tokensFile();
      if (!fs.existsSync(f)) return;
      const list = JSON.parse(fs.readFileSync(f, "utf8")) as Array<Partial<StoredTokenRecord> & { token?: string }>;
      const now = Date.now();
      let migrated = false;
      for (const rec of list) {
        if (!rec.roomId || !rec.role || !rec.label) continue;
        if (rec.expiresAt && rec.expiresAt <= now) {
          migrated = true;
          continue;
        }
        const tokenHash = rec.tokenHash ?? (rec.token ? hashToken(rec.token) : "");
        if (!tokenHash) continue;
        if (rec.token) migrated = true;
        const id = rec.id ?? `tok_${crypto.randomBytes(6).toString("hex")}`;
        const tokenPrefix = rec.tokenPrefix ?? (rec.token ? `${rec.token.slice(0, 7)}…` : "cf_…");
        this.tokens.set(tokenHash, {
          id,
          tokenHash,
          tokenPrefix,
          roomId: rec.roomId,
          role: rec.role,
          label: rec.label,
          createdAt: rec.createdAt ?? now,
          expiresAt: rec.expiresAt
        });
      }
      if (migrated) this.saveTokens();
    } catch {
      // ignore corrupted token file
    }
  }

  private saveTokens(): void {
    try {
      fs.writeFileSync(this.tokensFile(), JSON.stringify(Array.from(this.tokens.values()), null, 2), { mode: 0o600 });
    } catch {
      // ignore
    }
  }

  mintToken(
    roomId: string,
    role: RoomRole,
    label = "External Agent",
    opts?: { ttlMs?: number }
  ): MintedRoomToken {
    const token = `cf_${crypto.randomBytes(20).toString("hex")}`;
    const tokenHash = hashToken(token);
    const createdAt = Date.now();
    const expiresAt = opts?.ttlMs && opts.ttlMs > 0 ? createdAt + opts.ttlMs : undefined;
    const id = `tok_${crypto.randomBytes(6).toString("hex")}`;
    const tokenPrefix = `${token.slice(0, 9)}…`;
    const rec: StoredTokenRecord = { id, tokenHash, tokenPrefix, roomId, role, label, createdAt, expiresAt };
    this.tokens.set(tokenHash, rec);
    this.saveTokens();
    return { id, token, tokenPrefix, roomId, role, label, createdAt, expiresAt };
  }

  listTokens(roomId?: string): RoomTokenSummary[] {
    const now = Date.now();
    const out: RoomTokenSummary[] = [];
    for (const rec of this.tokens.values()) {
      if (rec.expiresAt && rec.expiresAt <= now) continue;
      if (roomId && rec.roomId !== roomId) continue;
      out.push({
        id: rec.id,
        tokenPrefix: rec.tokenPrefix,
        roomId: rec.roomId,
        role: rec.role,
        label: rec.label,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt
      });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  revokeToken(tokenId: string, roomId?: string): boolean {
    for (const [hash, rec] of this.tokens.entries()) {
      if (rec.id === tokenId && (!roomId || rec.roomId === roomId)) {
        this.tokens.delete(hash);
        this.saveTokens();
        return true;
      }
    }
    return false;
  }

  resolveToken(bearer: string | undefined): RoomTokenSummary | null {
    if (!bearer) return null;
    const raw = bearer.replace(/^Bearer\s+/i, "").trim();
    if (!raw) return null;
    const incomingHash = hashToken(raw);
    const now = Date.now();
    for (const [storedHash, rec] of this.tokens.entries()) {
      if (timingSafeEqualHex(storedHash, incomingHash)) {
        if (rec.expiresAt && rec.expiresAt <= now) {
          this.tokens.delete(storedHash);
          this.saveTokens();
          return null;
        }
        return {
          id: rec.id,
          tokenPrefix: rec.tokenPrefix,
          roomId: rec.roomId,
          role: rec.role,
          label: rec.label,
          createdAt: rec.createdAt,
          expiresAt: rec.expiresAt
        };
      }
    }
    return null;
  }

  listRooms(): Array<{ id: string; title: string; elements: number; updatedAt: number }> {
    const out: Array<{ id: string; title: string; elements: number; updatedAt: number }> = [];
    for (const [id, store] of this.rooms.entries()) {
      const meta = store.getMeta();
      out.push({ id, title: meta.title, elements: store.getElements().length, updatedAt: meta.updatedAt });
    }
    return out;
  }

  getOrCreateRoom(roomId: string): BoardStore {
    let store = this.rooms.get(roomId);
    if (store) return store;

    store = new BoardStore(roomId, false);
    const file = this.roomFile(roomId);
    if (fs.existsSync(file)) {
      const bytes = new Uint8Array(fs.readFileSync(file));
      store.applySnapshot(bytes);
    }
    this.rooms.set(roomId, store);
    return store;
  }

  exportRoomBytes(roomId: string): Uint8Array {
    return this.getOrCreateRoom(roomId).exportSnapshot();
  }

  mergeRoomBytes(roomId: string, update: Uint8Array): void {
    const store = this.getOrCreateRoom(roomId);
    store.applySnapshot(update);
    this.persistRoom(roomId);
  }

  private persistRoom(roomId: string): void {
    const store = this.rooms.get(roomId);
    if (!store) return;
    try {
      fs.writeFileSync(this.roomFile(roomId), store.exportSnapshot());
    } catch {
      // ignore disk errors
    }
  }

  subscribe(roomId: string, fn: SseListener): () => void {
    let set = this.listeners.get(roomId);
    if (!set) {
      set = new Set();
      this.listeners.set(roomId, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }

  private broadcast(ev: RoomActionEvent): void {
    const set = this.listeners.get(ev.roomId);
    if (!set) return;
    for (const fn of set) fn(ev);
  }

  async getScene(roomId: string): Promise<SceneGraph> {
    return this.getOrCreateRoom(roomId).toSceneGraph();
  }

  async applyAction(
    roomId: string,
    action: BoardAction,
    actor: { peerId: string; name: string; role: RoomRole }
  ): Promise<{ ok: boolean; error?: string; elementId?: string }> {
    const store = this.getOrCreateRoom(roomId);
    const meta = store.getMeta();
    const author = { kind: "external_agent" as const, peerId: actor.peerId, displayName: actor.name };
    const viewport = { x: 0, y: 0, w: 1440, h: 900 };
    let createdElementId: string | undefined;

    switch (action.type) {
      case "node.create": {
        const size = estimateNodeSize(action.kind, action.text, action.subtext, action.w, action.h);
        const pos = solvePlacement(action.placement, size, store.getElements(), viewport);
        const now = Date.now();
        const el: BoardElement = {
          id: action.id ?? `ext_${crypto.randomBytes(4).toString("hex")}`,
          type: action.kind,
          x: pos.x,
          y: pos.y,
          w: size.w,
          h: size.h,
          rotation: 0,
          zIndex: store.getNextZIndex(),
          layer: action.layer,
          proposalGroupId: action.proposalGroupId,
          style: action.style ?? meta.defaultStyle,
          seed: Math.floor(Math.random() * 1_000_000),
          strokeColor: action.strokeColor ?? "#00696D",
          fillColor: action.fillColor ?? (action.kind === "sticky" ? "#FFF5DB" : "#FFFFFF"),
          strokeWidth: 2,
          strokeDash: action.layer === "draft" ? "dashed" : "solid",
          opacity: 1,
          locked: false,
          semanticRole: action.semanticRole,
          tags: ["external_agent"],
          author,
          text: action.subtext ? `${action.text}\n${action.subtext}` : action.text,
          fontSize: 15,
          textAlign: "left",
          startArrow: "none",
          endArrow: "arrow",
          createdAt: now,
          updatedAt: now
        };
        const ok = store.upsertElement(el, EXTERNAL_AGENT_ORIGIN, actor.role);
        if (!ok) return { ok: false, error: `Role '${actor.role}' cannot create element on layer '${action.layer}'` };
        createdElementId = el.id;
        break;
      }

      case "node.update": {
        const ok = store.updateElement(
          action.id,
          {
            ...(action.text !== undefined ? { text: action.text } : {}),
            ...(action.strokeColor !== undefined ? { strokeColor: action.strokeColor } : {}),
            ...(action.fillColor !== undefined ? { fillColor: action.fillColor } : {})
          },
          EXTERNAL_AGENT_ORIGIN,
          actor.role
        );
        if (!ok) return { ok: false, error: "Element missing, locked, or forbidden for role" };
        createdElementId = action.id;
        break;
      }

      case "node.move": {
        const existing = store.getElement(action.id);
        if (!existing) return { ok: false, error: "Element not found" };
        const pos = solvePlacement(
          action.placement,
          { w: existing.w, h: existing.h },
          store.getElements(),
          viewport,
          new Set([existing.id])
        );
        const ok = store.updateElement(action.id, { x: pos.x, y: pos.y }, EXTERNAL_AGENT_ORIGIN, actor.role);
        if (!ok) return { ok: false, error: "Move blocked by locked zone or role" };
        createdElementId = action.id;
        break;
      }

      case "edge.connect": {
        const fromEl = store.getElement(action.fromId);
        const toEl = store.getElement(action.toId);
        if (!fromEl || !toEl) return { ok: false, error: "fromId or toId not found" };
        const pts = routeSmartConnector(elementToRect(fromEl), elementToRect(toEl));
        const now = Date.now();
        const el: BoardElement = {
          id: action.id ?? `ext_e_${crypto.randomBytes(4).toString("hex")}`,
          type: "arrow",
          x: Math.min(...pts.map((p) => p.x)),
          y: Math.min(...pts.map((p) => p.y)),
          w: Math.max(8, Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))),
          h: Math.max(8, Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))),
          rotation: 0,
          zIndex: 4,
          layer: action.layer,
          proposalGroupId: action.proposalGroupId,
          style: "crisp",
          seed: Math.floor(Math.random() * 1_000_000),
          strokeColor: action.strokeColor ?? "#00696D",
          fillColor: "transparent",
          strokeWidth: 2,
          strokeDash: action.strokeDash,
          opacity: 1,
          locked: false,
          tags: ["external_agent"],
          author,
          text: action.label,
          fontSize: 12,
          textAlign: "center",
          points: pts,
          from: { elementId: fromEl.id, port: "auto" },
          to: { elementId: toEl.id, port: "auto" },
          startArrow: action.startArrow,
          endArrow: action.endArrow,
          createdAt: now,
          updatedAt: now
        };
        const ok = store.upsertElement(el, EXTERNAL_AGENT_ORIGIN, actor.role);
        if (!ok) return { ok: false, error: "Forbidden for role" };
        createdElementId = el.id;
        break;
      }

      case "frame.group": {
        const targets = action.elementIds.map((id) => store.getElement(id)).filter((e): e is BoardElement => Boolean(e));
        if (targets.length === 0) return { ok: false, error: "No matching elements to group" };
        const bounds = computeFrameBounds(targets);
        const now = Date.now();
        const el: BoardElement = {
          id: action.id ?? `ext_f_${crypto.randomBytes(4).toString("hex")}`,
          type: "frame",
          x: bounds.x,
          y: bounds.y,
          w: bounds.w,
          h: bounds.h,
          rotation: 0,
          zIndex: 0,
          layer: action.layer,
          style: "crisp",
          seed: 1,
          strokeColor: action.strokeColor ?? "#00696D",
          fillColor: "rgba(230,246,247,0.3)",
          strokeWidth: 1.5,
          strokeDash: "dashed",
          opacity: 1,
          locked: false,
          tags: [],
          author,
          text: action.title,
          fontSize: 12,
          textAlign: "left",
          startArrow: "none",
          endArrow: "none",
          createdAt: now,
          updatedAt: now
        };
        store.upsertElement(el, EXTERNAL_AGENT_ORIGIN, actor.role);
        createdElementId = el.id;
        break;
      }

      case "proposal.commit": {
        store.commitProposalGroup(action.groupId);
        break;
      }

      case "proposal.discard": {
        store.discardProposalGroup(action.groupId);
        break;
      }

      case "element.erase": {
        const ok = store.deleteElement(action.id, EXTERNAL_AGENT_ORIGIN, actor.role);
        if (!ok) return { ok: false, error: "Cannot delete locked/human element or element missing" };
        break;
      }

      case "memory.record": {
        store.addMemory(
          {
            id: `mem_${crypto.randomBytes(4).toString("hex")}`,
            kind: action.kind,
            text: action.text,
            owner: action.owner,
            relatedElementIds: action.relatedElementIds,
            author,
            createdAt: Date.now()
          },
          EXTERNAL_AGENT_ORIGIN
        );
        break;
      }

      case "board.tidy": {
        const res = computeTidyLayout(store.getElements());
        store.applyLayoutBatch(res.movedNodes, res.reroutedEdges, EXTERNAL_AGENT_ORIGIN);
        break;
      }

      default:
        // Transient attention/cursor/teaching/caption actions broadcast straight to connected browsers
        break;
    }

    this.persistRoom(roomId);
    // Attach exact created element ID onto the broadcast action so Hocuspocus + SSE never duplicate nodes
    // (including REST payloads where optional `id` was omitted by Zod parsing).
    const broadcastAction: BoardAction =
      createdElementId &&
      (action.type === "node.create" ||
        action.type === "node.update" ||
        action.type === "node.move" ||
        action.type === "edge.connect" ||
        action.type === "frame.group")
        ? ({ ...action, id: createdElementId } as BoardAction)
        : action;
    this.broadcast({
      id: `evt_${crypto.randomBytes(4).toString("hex")}`,
      roomId,
      timestamp: Date.now(),
      actorName: actor.name,
      actorPeerId: actor.peerId,
      action: broadcastAction,
      createdElementId
    });
    return { ok: true, elementId: createdElementId };
  }
}
