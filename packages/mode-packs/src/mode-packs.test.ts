import { describe, expect, it } from "vitest";
import { BoardStore } from "@inkpair/canvas-engine";
import { BoardTemplateIdSchema } from "@inkpair/schema";
import { BOARD_TEMPLATE_CATALOG, BUILTIN_MODE_PACKS, parseModePackJson, seedBoardTemplate } from "./index.js";

describe("@inkpair/mode-packs", () => {
  it("accepts every catalog entry as a recommended template", () => {
    for (const { id, modeId } of BOARD_TEMPLATE_CATALOG) {
      const manifest = { ...BUILTIN_MODE_PACKS[modeId], recommendedTemplate: id };
      expect(parseModePackJson(JSON.stringify(manifest)).recommendedTemplate).toBe(id);
    }
    expect(BOARD_TEMPLATE_CATALOG.map((t) => t.id).sort()).toEqual([...BoardTemplateIdSchema.options].sort());
  });

  it("fans out one event to two independent services", () => {
    const store = new BoardStore("test-event-bus", false);
    seedBoardTemplate(store, "event-bus");
    expect(store.getMeta().modeId).toBe("architect");
    const arrows = store.getElements().filter((e) => e.type === "arrow");
    const bus = arrows.find((e) => e.text === "OrderPlaced")?.to?.elementId;
    expect(bus).toBeDefined();
    const subscribers = arrows.filter((e) => e.from?.elementId === bus);
    expect(subscribers.map((e) => e.to && store.getElement(e.to.elementId)?.text)).toEqual(
      expect.arrayContaining([expect.stringContaining("Inventory"), expect.stringContaining("Receipt")])
    );
    store.destroy();
  });

  it("seeds a reaction map with a question the learner can edit", () => {
    const store = new BoardStore("test-reaction", false);
    seedBoardTemplate(store, "reaction-map");
    expect(store.getMeta().modeId).toBe("tutor");
    const elements = store.getElements();
    const arrows = elements.filter((e) => e.type === "arrow");
    expect(arrows).toHaveLength(2);
    expect(arrows.map((e) => [e.from?.elementId, e.to?.elementId])).toEqual(
      expect.arrayContaining([["rx_alcohol", "rx_aldehyde"], ["rx_aldehyde", "rx_acid"]])
    );
    expect(elements.some((e) => e.semanticRole === "quiz_blank" && !e.locked)).toBe(true);
    store.destroy();
  });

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
