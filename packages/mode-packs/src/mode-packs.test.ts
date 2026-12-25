import { describe, expect, it } from "vitest";
import { BoardStore } from "@coframe/canvas-engine";
import { BUILTIN_MODE_PACKS, parseModePackJson, seedBoardTemplate } from "./index.js";

describe("@coframe/mode-packs", () => {
  it("validates custom mode pack JSON and seeds templates cleanly", () => {
    const parsed = parseModePackJson(JSON.stringify(BUILTIN_MODE_PACKS.tutor));
    expect(parsed.id).toBe("tutor");

    const store = new BoardStore("test-mp", false);
    seedBoardTemplate(store, "system-design");
    expect(store.getElements().length).toBeGreaterThanOrEqual(10);
    expect(store.getMeta().modeId).toBe("architect");

    seedBoardTemplate(store, "blank");
    expect(store.getElements().length).toBe(0);
    store.destroy();
  });
});
