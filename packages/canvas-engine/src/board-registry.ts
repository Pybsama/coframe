import type { ModeId } from "@coframe/schema";

export interface BoardListEntry {
  id: string;
  title: string;
  modeId: ModeId;
  parentBoardId?: string;
  updatedAt: number;
  template?: "blank" | "raft" | "system-design" | "workshop";
}

const REGISTRY_KEY = "coframe.boards.registry.v1";

export class BoardRegistry {
  private entries: BoardListEntry[] = [];

  constructor() {
    this.load();
    if (this.entries.length === 0) {
      this.entries = [
        {
          id: "main",
          title: "Untitled Board",
          modeId: "co-thinker",
          updatedAt: Date.now(),
          template: "blank"
        }
      ];
      this.save();
    }
  }

  private load(): void {
    if (typeof localStorage === "undefined") return;
    try {
      const raw = localStorage.getItem(REGISTRY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BoardListEntry[];
        if (Array.isArray(parsed)) this.entries = parsed;
      }
    } catch {
      // ignore
    }
  }

  private save(): void {
    if (typeof localStorage === "undefined") return;
    try {
      localStorage.setItem(REGISTRY_KEY, JSON.stringify(this.entries));
    } catch {
      // ignore
    }
  }

  list(): BoardListEntry[] {
    return [...this.entries].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): BoardListEntry | undefined {
    return this.entries.find((e) => e.id === id);
  }

  ensure(entry: BoardListEntry): BoardListEntry {
    const existing = this.get(entry.id);
    if (existing) return existing;
    this.entries.push(entry);
    this.save();
    return entry;
  }

  create(opts: {
    title: string;
    modeId: ModeId;
    template?: BoardListEntry["template"];
    parentBoardId?: string;
    id?: string;
  }): BoardListEntry {
    const entry: BoardListEntry = {
      id: opts.id ?? `brd_${Math.random().toString(36).slice(2, 10)}`,
      title: opts.title,
      modeId: opts.modeId,
      parentBoardId: opts.parentBoardId,
      template: opts.template ?? "blank",
      updatedAt: Date.now()
    };
    this.entries.push(entry);
    this.save();
    return entry;
  }

  update(id: string, patch: Partial<Pick<BoardListEntry, "title" | "modeId" | "updatedAt">>): void {
    const target = this.get(id);
    if (!target) return;
    Object.assign(target, patch, { updatedAt: patch.updatedAt ?? Date.now() });
    this.save();
  }

  remove(id: string): void {
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length === 0) {
      this.entries.push({
        id: "main",
        title: "Untitled Board",
        modeId: "co-thinker",
        updatedAt: Date.now(),
        template: "blank"
      });
    }
    this.save();
  }

  getBreadcrumbs(id: string): BoardListEntry[] {
    const chain: BoardListEntry[] = [];
    let current = this.get(id);
    const guard = new Set<string>();
    while (current && !guard.has(current.id)) {
      guard.add(current.id);
      chain.unshift(current);
      current = current.parentBoardId ? this.get(current.parentBoardId) : undefined;
    }
    return chain;
  }
}
