import RBush from "rbush";
import type { BoardElement } from "@inkpair/schema";
import type { Rect } from "@inkpair/layout-engine";

interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
}

export class SpatialIndex {
  private tree = new RBush<SpatialItem>();
  private byId = new Map<string, SpatialItem>();

  rebuild(elements: Iterable<BoardElement>): void {
    this.tree.clear();
    this.byId.clear();
    const batch: SpatialItem[] = [];
    for (const el of elements) {
      const item = this.toItem(el);
      this.byId.set(el.id, item);
      batch.push(item);
    }
    this.tree.load(batch);
  }

  upsert(el: BoardElement): void {
    const existing = this.byId.get(el.id);
    if (existing) {
      this.tree.remove(existing);
    }
    const item = this.toItem(el);
    this.byId.set(el.id, item);
    this.tree.insert(item);
  }

  remove(id: string): void {
    const existing = this.byId.get(id);
    if (!existing) return;
    this.tree.remove(existing);
    this.byId.delete(id);
  }

  queryRect(rect: Rect, padding = 32): string[] {
    return this.tree
      .search({
        minX: rect.x - padding,
        minY: rect.y - padding,
        maxX: rect.x + rect.w + padding,
        maxY: rect.y + rect.h + padding
      })
      .map((i) => i.id);
  }

  private toItem(el: BoardElement): SpatialItem {
    const pad = Math.max(8, el.strokeWidth * 2);
    if ((el.type === "freehand" || el.type === "arrow" || el.type === "line") && el.points && el.points.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of el.points) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      return {
        minX: minX - pad,
        minY: minY - pad,
        maxX: maxX + pad,
        maxY: maxY + pad,
        id: el.id
      };
    }
    return {
      minX: el.x - pad,
      minY: el.y - pad,
      maxX: el.x + el.w + pad,
      maxY: el.y + el.h + pad,
      id: el.id
    };
  }
}
