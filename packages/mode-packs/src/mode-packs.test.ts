import { describe, expect, it } from "vitest";
import { BoardStore } from "@inkpair/canvas-engine";
import { BUILTIN_MODE_PACKS, parseModePackJson, seedBoardTemplate } from "./index.js";

describe("@inkpair/mode-packs", () => {
  it("validates custom mode pack JSON and seeds templates cleanly", () => {
    const parsed = parseModePackJson(JSON.stringify(BUILTIN_MODE_PACKS.tutor));
    expect(parsed.id).toBe("tutor");

    const store = new BoardStore("test-mp", false);
    seedBoardTemplate(store, "system-design");
    expect(store.getElements().length).toBeGreaterThanOrEqual(10);
    expect(store.getMeta().modeId).toBe("architect");
    expect(store.getElements().some((e) => (e.text ?? "").includes("Replays"))).toBe(false);

    // Kids Explorer & Team Planning templates
    expect(BUILTIN_MODE_PACKS.explorer.name).toBe("Kids Explorer");
    seedBoardTemplate(store, "roadmap");
    expect(store.getElements().some((e) => e.type === "table")).toBe(true);

    seedBoardTemplate(store, "water-cycle");
    expect(store.getMeta().modeId).toBe("explorer");
    expect(store.getElements().some((e) => e.semanticRole === "quiz_blank")).toBe(true);

    seedBoardTemplate(store, "photosynthesis");
    expect(store.getElements().some((e) => e.type === "math")).toBe(true);

    seedBoardTemplate(store, "fractions-pizza");
    expect(store.getElements().some((e) => e.type === "table")).toBe(true);
    expect(store.getElements().some((e) => e.type === "math")).toBe(true);

    seedBoardTemplate(store, "blank");
    expect(store.getElements().length).toBe(0);
    store.destroy();
  });
});
