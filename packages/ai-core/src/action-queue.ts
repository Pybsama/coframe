import type { BoardAction, BoardElement, QueuedAction } from "@coframe/schema";
import { getActionLane } from "@coframe/schema";
import { computeFrameBounds, elementToRect, estimateNodeSize, routeSmartConnector, solvePlacement } from "@coframe/layout-engine";
import { AI_ORIGIN, type CanvasEngine, EXTERNAL_AGENT_ORIGIN, THEME_PALETTES } from "@coframe/canvas-engine";

export interface ActionResult {
  ok: boolean;
  elementId?: string;
  bounds?: { x: number; y: number; w: number; h: number };
  error?: string;
}

export interface ActionQueueHooks {
  onCaption?: (text: string, source: "model" | "external_agent") => void;
  onWaitingForUser?: (prompt: string, hint?: string) => void;
  onCheckpoint?: (title: string, summary?: string) => void;
  onActionExecuted?: (entry: { label: string; elementId?: string; type: string }) => void;
}

/**
 * Dual-lane interruptible choreographer:
 * - `attention` lane runs immediately in parallel with speech.
 * - `draw` & `proposal` lanes run sequentially with smooth cursor anticipation & human cadence.
 * - Epoch-based barge-in immediately drops pending actions from stale turns.
 */
export class ActionQueue {
  private currentEpoch = 1;
  private queue: QueuedAction[] = [];
  private draining = false;
  private drawChain: Promise<void> = Promise.resolve();
  private engine: CanvasEngine;
  private hooks: ActionQueueHooks;
  private activeProposalSummary = "Proposed update";

  constructor(engine: CanvasEngine, hooks: ActionQueueHooks = {}) {
    this.engine = engine;
    this.hooks = hooks;
  }

  getEpoch(): number {
    return this.currentEpoch;
  }

  getPendingCount(): number {
    return this.queue.length;
  }

  /**
   * Immediately cancels all pending actions and smoothly stops/completes active animated strokes.
   */
  interrupt(): number {
    const oldEpoch = this.currentEpoch;
    this.currentEpoch++;
    this.queue = this.queue.filter((q) => q.turnEpoch > oldEpoch);
    this.engine.animator.cancelEpoch(oldEpoch, (el) => {
      const origin = el.author.kind === "external_agent" ? EXTERNAL_AGENT_ORIGIN : AI_ORIGIN;
      this.engine.store.upsertElement(el, origin, "collaborator");
    });
    return this.currentEpoch;
  }

  /**
   * Executes an action inside the queue and returns exact created elementId + bounds
   * so multi-turn AI tool loops can chain `node_create` -> `edge_connect` accurately.
   * CRITICAL: `draw` & `proposal` actions serialize through `drawChain` so simultaneous tool calls
   * in the same model turn NEVER collide on `solvePlacement` or fight over the AI cursor!
   */
  async enqueueAndAwait(
    action: BoardAction,
    opts?: { actorPeerId?: string; actorName?: string; actorKind?: "ai" | "external_agent"; turnEpoch?: number; skipIfExists?: boolean }
  ): Promise<ActionResult> {
    const queued: QueuedAction = {
      id: `act_${Math.random().toString(36).slice(2, 9)}`,
      turnEpoch: opts?.turnEpoch ?? this.currentEpoch,
      enqueuedAt: Date.now(),
      action,
      actorPeerId: opts?.actorPeerId ?? "coframe-ai",
      actorName: opts?.actorName ?? "Coframe AI",
      actorKind: opts?.actorKind ?? "ai"
    };
    const lane = getActionLane(action);
    if (lane === "attention" || lane === "teaching") {
      return this.executeOne(queued, opts?.skipIfExists);
    }
    const run = this.drawChain.then(() => this.executeOne(queued, opts?.skipIfExists));
    this.drawChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  enqueue(
    action: BoardAction,
    opts?: { actorPeerId?: string; actorName?: string; actorKind?: "ai" | "external_agent"; turnEpoch?: number; skipIfExists?: boolean }
  ): void {
    const queued: QueuedAction = {
      id: `act_${Math.random().toString(36).slice(2, 9)}`,
      turnEpoch: opts?.turnEpoch ?? this.currentEpoch,
      enqueuedAt: Date.now(),
      action,
      actorPeerId: opts?.actorPeerId ?? "coframe-ai",
      actorName: opts?.actorName ?? "Coframe AI",
      actorKind: opts?.actorKind ?? "ai"
    };

    const lane = getActionLane(action);
    if (lane === "attention") {
      void this.executeOne(queued, opts?.skipIfExists);
      return;
    }

    this.queue.push(queued);
    if (!this.draining) {
      void this.drain(opts?.skipIfExists);
    }
  }

  private async drain(skipIfExists = false): Promise<void> {
    this.draining = true;
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (next.turnEpoch < this.currentEpoch) continue;
      await this.executeOne(next, skipIfExists);
      if (typeof requestAnimationFrame !== "undefined" && this.queue.length > 0) {
        // Brief natural human breathing beat between sequential strokes
        await new Promise((r) => setTimeout(r, 55));
      }
    }
    this.draining = false;
  }

  private async executeOne(item: QueuedAction, skipIfExists = false): Promise<ActionResult> {
    const { action, actorPeerId, actorName, actorKind, turnEpoch } = item;
    if (turnEpoch < this.currentEpoch) return { ok: false, error: "Interrupted by user" };

    const store = this.engine.store;
    const meta = store.getMeta();
    const origin = actorKind === "external_agent" ? EXTERNAL_AGENT_ORIGIN : AI_ORIGIN;
    const author = { kind: actorKind, peerId: actorPeerId, displayName: actorName };
    const accent = meta.theme === "dark" ? "#6AD5DA" : "#00696D";

    switch (action.type) {
      case "cursor.move": {
        const pt = this.resolveTargetPoint(action.targetId, action.x, action.y);
        this.engine.animator.moveCursor(actorPeerId, actorName, actorKind, accent, pt.x, pt.y, action.statusLabel);
        this.hooks.onActionExecuted?.({ label: `Moved cursor${action.statusLabel ? ` · ${action.statusLabel}` : ""}`, elementId: action.targetId, type: action.type });
        return { ok: true, elementId: action.targetId };
      }

      case "attention.point": {
        const pt = this.resolveTargetPoint(action.targetId, action.x, action.y);
        this.engine.animator.moveCursor(actorPeerId, actorName, actorKind, accent, pt.x, pt.y, action.label ?? "Pointing");
        this.engine.animator.addRing(pt.x, pt.y, 26, 26, accent, action.durationMs, action.label);
        this.hooks.onActionExecuted?.({ label: `Pointed at ${action.targetId ?? "canvas"}`, elementId: action.targetId, type: action.type });
        return { ok: true, elementId: action.targetId };
      }

      case "attention.circle_highlight": {
        const target = action.targetId ? store.getElement(action.targetId) : undefined;
        const cx = target ? target.x + target.w / 2 : action.x ?? 400;
        const cy = target ? target.y + target.h / 2 : action.y ?? 300;
        const rx = target ? target.w / 2 + 24 : action.radius ?? 68;
        const ry = target ? target.h / 2 + 20 : (action.radius ?? 68) * 0.68;
        this.engine.animator.moveCursor(actorPeerId, actorName, actorKind, action.color, cx - rx * 0.6, cy + ry * 0.7, "Highlighting");
        this.engine.animator.addRing(cx, cy, rx, ry, action.color, action.durationMs, action.label);
        this.hooks.onActionExecuted?.({ label: `Circled "${target?.text?.split("\n")[0] ?? action.targetId ?? "region"}"`, elementId: action.targetId, type: action.type });
        return { ok: true, elementId: action.targetId };
      }

      case "attention.laser_sweep": {
        this.engine.animator.addLaser(action.points, action.color, action.durationMs);
        const last = action.points[action.points.length - 1]!;
        this.engine.animator.moveCursor(actorPeerId, actorName, actorKind, action.color, last.x, last.y, "Showing");
        return { ok: true };
      }

      case "camera.pan_to": {
        if (action.targetIds && action.targetIds.length > 0) {
          this.engine.fitElements(action.targetIds, 110, true);
        } else if (action.x !== undefined && action.y !== undefined) {
          this.engine.smoothPanTo(action.x, action.y, action.zoom);
        }
        return { ok: true };
      }

      case "proposal.begin": {
        this.activeProposalSummary = action.summary;
        return { ok: true };
      }

      case "proposal.commit": {
        store.commitProposalGroup(action.groupId);
        return { ok: true };
      }

      case "proposal.discard": {
        store.discardProposalGroup(action.groupId);
        return { ok: true };
      }

      case "node.create": {
        // Deduplicate SSE events when Hocuspocus CRDT already delivered the exact element ID
        if (skipIfExists && action.id) {
          const already = store.getElement(action.id);
          if (already) {
            this.engine.smoothEnsureVisible(already);
            this.engine.animator.moveCursor(actorPeerId, actorName, actorKind, accent, already.x + 8, already.y, "Drawing");
            await this.engine.playVisualReveal(already, turnEpoch, action.durationMs, actorPeerId);
            return { ok: true, elementId: already.id, bounds: { x: already.x, y: already.y, w: already.w, h: already.h } };
          }
        }
        const size = estimateNodeSize(action.kind, action.text, action.subtext, action.w, action.h);
        const pos = solvePlacement(action.placement, size, store.getElements(), this.engine.getViewportWorldRect());
        const now = Date.now();
        const palette = THEME_PALETTES[meta.theme];
        const el: BoardElement = {
          id: action.id ?? `ai_${Math.random().toString(36).slice(2, 9)}`,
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
          strokeColor: action.strokeColor ?? (action.kind === "sticky" ? palette.stickyStroke : accent),
          fillColor:
            action.fillColor ??
            (action.kind === "sticky"
              ? palette.stickyFill
              : action.layer === "draft"
                ? palette.aiSoft
                : action.kind === "code_block"
                  ? palette.codeFill
                  : palette.cardFill),
          strokeWidth: 2,
          strokeDash: action.layer === "draft" ? "dashed" : "solid",
          opacity: 1,
          locked: false,
          semanticRole: action.semanticRole,
          tags: [],
          author,
          turnEpoch,
          text: action.subtext ? `${action.text}\n${action.subtext}` : action.text,
          fontSize: 15,
          textAlign: action.kind === "diamond" || action.kind === "ellipse" ? "center" : "left",
          language: action.language,
          targetBoardId: action.targetBoardId,
          startArrow: "none",
          endArrow: "arrow",
          meta: action.layer === "draft" ? { proposalSummary: this.activeProposalSummary } : undefined,
          createdAt: now,
          updatedAt: now
        };

        this.engine.smoothEnsureVisible(el);
        await this.glideCursorToStart(actorPeerId, actorName, actorKind, accent, pos.x + 8, pos.y, "Drawing");
        await this.animateAndCommit(el, turnEpoch, Math.max(460, action.durationMs), origin, actorPeerId);
        this.hooks.onActionExecuted?.({
          label: `Drew ${action.kind} "${action.text.split("\n")[0]}"`,
          elementId: el.id,
          type: action.type
        });
        return { ok: true, elementId: el.id, bounds: { x: el.x, y: el.y, w: el.w, h: el.h } };
      }

      case "node.update": {
        const patch: Partial<BoardElement> = {};
        if (action.text !== undefined) patch.text = action.text;
        if (action.strokeColor !== undefined) patch.strokeColor = action.strokeColor;
        if (action.fillColor !== undefined) patch.fillColor = action.fillColor;
        if (action.semanticRole !== undefined) patch.semanticRole = action.semanticRole;
        if (action.style !== undefined) patch.style = action.style;
        const ok = store.updateElement(action.id, patch, origin, "collaborator");
        if (ok) this.hooks.onActionExecuted?.({ label: `Updated ${action.id}`, elementId: action.id, type: action.type });
        return { ok, elementId: action.id, error: ok ? undefined : "Element not found or locked" };
      }

      case "node.move": {
        const existing = store.getElement(action.id);
        if (!existing) return { ok: false, error: "Element not found" };
        const pos = solvePlacement(
          action.placement,
          { w: existing.w, h: existing.h },
          store.getElements(),
          this.engine.getViewportWorldRect(),
          new Set([existing.id])
        );
        const ok = store.updateElement(action.id, { x: pos.x, y: pos.y }, origin, "collaborator");
        return { ok, elementId: action.id, bounds: { x: pos.x, y: pos.y, w: existing.w, h: existing.h } };
      }

      case "edge.connect": {
        if (skipIfExists && action.id) {
          const already = store.getElement(action.id);
          if (already) {
            await this.engine.playVisualReveal(already, turnEpoch, action.durationMs, actorPeerId);
            return { ok: true, elementId: already.id };
          }
        }
        const fromEl = store.getElement(action.fromId);
        const toEl = store.getElement(action.toId);
        if (!fromEl || !toEl) return { ok: false, error: `Missing node (${!fromEl ? action.fromId : action.toId})` };
        const obstacles = store
          .getElements()
          .filter((e) => e.id !== fromEl.id && e.id !== toEl.id && e.type !== "frame" && e.type !== "arrow" && e.type !== "line")
          .map(elementToRect);
        const pts = routeSmartConnector(elementToRect(fromEl), elementToRect(toEl), obstacles);
        const minX = Math.min(...pts.map((p) => p.x));
        const minY = Math.min(...pts.map((p) => p.y));
        const maxX = Math.max(...pts.map((p) => p.x));
        const maxY = Math.max(...pts.map((p) => p.y));
        const now = Date.now();
        const el: BoardElement = {
          id: action.id ?? `edge_${Math.random().toString(36).slice(2, 9)}`,
          type: "arrow",
          x: minX,
          y: minY,
          w: Math.max(8, maxX - minX),
          h: Math.max(8, maxY - minY),
          rotation: 0,
          zIndex: Math.max(4, store.getNextZIndex()),
          layer: action.layer,
          proposalGroupId: action.proposalGroupId,
          style: "crisp",
          seed: Math.floor(Math.random() * 1_000_000),
          strokeColor: action.strokeColor ?? accent,
          fillColor: "transparent",
          strokeWidth: 2,
          strokeDash: action.strokeDash,
          opacity: 1,
          locked: false,
          tags: [],
          author,
          turnEpoch,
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
        const start = pts[0]!;
        this.engine.smoothEnsureVisible(el);
        await this.glideCursorToStart(actorPeerId, actorName, actorKind, accent, start.x, start.y, "Connecting");
        await this.animateAndCommit(el, turnEpoch, Math.max(360, action.durationMs), origin, actorPeerId);
        this.hooks.onActionExecuted?.({
          label: `Connected ${action.fromId} → ${action.toId}${action.label ? ` (${action.label})` : ""}`,
          elementId: el.id,
          type: action.type
        });
        return { ok: true, elementId: el.id };
      }

      case "sketch.freehand_path": {
        const minX = Math.min(...action.points.map((p) => p.x));
        const minY = Math.min(...action.points.map((p) => p.y));
        const maxX = Math.max(...action.points.map((p) => p.x));
        const maxY = Math.max(...action.points.map((p) => p.y));
        const now = Date.now();
        const el: BoardElement = {
          id: action.id ?? `sk_${Math.random().toString(36).slice(2, 9)}`,
          type: "freehand",
          x: minX,
          y: minY,
          w: Math.max(8, maxX - minX),
          h: Math.max(8, maxY - minY),
          rotation: 0,
          zIndex: store.getNextZIndex(),
          layer: "committed",
          style: "sketchy",
          seed: Math.floor(Math.random() * 1_000_000),
          strokeColor: action.strokeColor,
          fillColor: "transparent",
          strokeWidth: action.strokeWidth,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: [],
          author,
          turnEpoch,
          points: action.points,
          fontSize: 14,
          textAlign: "left",
          startArrow: "none",
          endArrow: "none",
          createdAt: now,
          updatedAt: now
        };
        const firstPt = action.points[0]!;
        this.engine.smoothEnsureVisible(el);
        await this.glideCursorToStart(actorPeerId, actorName, actorKind, action.strokeColor, firstPt.x, firstPt.y, "Sketching");
        await this.animateAndCommit(el, turnEpoch, Math.max(420, action.durationMs), origin, actorPeerId);
        return { ok: true, elementId: el.id };
      }

      case "frame.group": {
        const targets = action.elementIds
          .map((id) => store.getElement(id))
          .filter((el): el is BoardElement => Boolean(el));
        if (targets.length === 0) return { ok: false, error: "No matching elements" };
        const bounds = computeFrameBounds(targets);
        const now = Date.now();
        const id = action.id ?? `fr_${Math.random().toString(36).slice(2, 9)}`;
        store.upsertElement(
          {
            id,
            type: "frame",
            x: bounds.x,
            y: bounds.y,
            w: bounds.w,
            h: bounds.h,
            rotation: 0,
            zIndex: 0,
            layer: action.layer,
            proposalGroupId: action.proposalGroupId,
            style: "crisp",
            seed: Math.floor(Math.random() * 1_000_000),
            strokeColor: action.strokeColor ?? accent,
            fillColor: "rgba(230, 246, 247, 0.3)",
            strokeWidth: 1.5,
            strokeDash: "dashed",
            opacity: 1,
            locked: false,
            tags: [],
            author,
            turnEpoch,
            text: action.title,
            fontSize: 12,
            textAlign: "left",
            startArrow: "none",
            endArrow: "none",
            createdAt: now,
            updatedAt: now
          },
          origin,
          "collaborator"
        );
        return { ok: true, elementId: id, bounds };
      }

      case "annotation.mark": {
        const target = store.getElement(action.targetId);
        if (!target) return { ok: false, error: "Target element not found" };
        const cx = target.x + target.w / 2;
        const cy = target.y + target.h / 2;
        this.engine.animator.addRing(cx, cy, target.w / 2 + 18, target.h / 2 + 14, action.color, 3000, action.note);
        if (action.note) {
          const now = Date.now();
          const annId = action.id ?? `ann_${Math.random().toString(36).slice(2, 9)}`;
          store.upsertElement(
            {
              id: annId,
              type: "text",
              x: target.x + target.w + 26,
              y: target.y + 8,
              w: 220,
              h: 52,
              rotation: 0,
              zIndex: store.getNextZIndex(),
              layer: "annotation",
              style: "crisp",
              seed: 1,
              strokeColor: action.color,
              fillColor: "transparent",
              strokeWidth: 1.5,
              strokeDash: "solid",
              opacity: 1,
              locked: false,
              tags: ["annotation"],
              author,
              turnEpoch,
              text: action.note,
              fontSize: 13,
              textAlign: "left",
              annotationKind: action.kind,
              startArrow: "none",
              endArrow: "none",
              createdAt: now,
              updatedAt: now
            },
            origin,
            "collaborator"
          );
          this.hooks.onActionExecuted?.({ label: `Annotated "${action.note}"`, elementId: annId, type: action.type });
          return { ok: true, elementId: annId };
        }
        return { ok: true, elementId: action.targetId };
      }

      case "element.erase": {
        const ok = store.deleteElement(action.id, origin, "collaborator");
        return { ok, error: ok ? undefined : "Element locked, human-owned, or missing" };
      }

      case "teaching.ask_and_wait": {
        this.hooks.onWaitingForUser?.(action.prompt, action.hint);
        this.hooks.onActionExecuted?.({ label: `Paused for your sketch: "${action.prompt}"`, type: action.type });
        return { ok: true };
      }

      case "teaching.checkpoint": {
        this.hooks.onCheckpoint?.(action.title, action.summary);
        return { ok: true };
      }

      case "memory.record": {
        const id = `mem_${Math.random().toString(36).slice(2, 9)}`;
        store.addMemory(
          {
            id,
            kind: action.kind,
            text: action.text,
            owner: action.owner,
            relatedElementIds: action.relatedElementIds,
            author,
            createdAt: Date.now()
          },
          origin
        );
        this.hooks.onActionExecuted?.({ label: `Recorded ${action.kind}: "${action.text}"`, type: action.type });
        return { ok: true, elementId: id };
      }

      case "caption.beat": {
        this.hooks.onCaption?.(action.text, action.source);
        return { ok: true };
      }
    }
  }

  private async glideCursorToStart(
    peerId: string,
    name: string,
    kind: "ai" | "external_agent",
    color: string,
    x: number,
    y: number,
    label: string
  ): Promise<void> {
    const existing = this.engine.animator.cursors.get(peerId);
    const dist = existing ? Math.hypot(x - existing.x, y - existing.y) : 120;
    this.engine.animator.moveCursor(peerId, name, kind, color, x, y, label);
    if (typeof requestAnimationFrame !== "undefined" && dist > 140) {
      // Short anticipation travel beat before laying down ink
      await new Promise((r) => setTimeout(r, Math.min(180, Math.round(dist * 0.28))));
    }
  }

  private animateAndCommit(
    el: BoardElement,
    turnEpoch: number,
    durationMs: number,
    origin: string,
    actorPeerId?: string
  ): Promise<void> {
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame === "undefined") {
        // Headless test / Node environment: commit immediately
        this.engine.store.upsertElement(el, origin, "collaborator");
        resolve();
        return;
      }
      this.engine.animator.addStroke(
        el,
        turnEpoch,
        durationMs,
        () => {
          if (turnEpoch >= this.currentEpoch) {
            this.engine.store.upsertElement(el, origin, "collaborator");
          }
          resolve();
        },
        actorPeerId
      );
    });
  }

  private resolveTargetPoint(targetId?: string, x?: number, y?: number): { x: number; y: number } {
    if (targetId) {
      const el = this.engine.store.getElement(targetId);
      if (el) return { x: el.x + el.w / 2, y: el.y + el.h / 2 };
    }
    return { x: x ?? 480, y: y ?? 300 };
  }
}
