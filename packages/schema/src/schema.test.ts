import { describe, expect, it } from "vitest";
import { BoardActionSchema, BoardElementSchema, canRoleMutateElement, getActionLane } from "./index.js";

describe("@inkpair/schema", () => {
  it("validates BoardElement defaults and rejects invalid opacity", () => {
    const valid = BoardElementSchema.parse({
      id: "el_1",
      type: "rect",
      x: 10,
      y: 20,
      w: 160,
      h: 80,
      author: { kind: "human", peerId: "p_1", displayName: "You" },
      createdAt: 1,
      updatedAt: 1
    });
    expect(valid.layer).toBe("committed");
    expect(valid.style).toBe("sketchy");
    expect(valid.locked).toBe(false);

    expect(() =>
      BoardElementSchema.parse({
        id: "el_2",
        type: "rect",
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        opacity: 1.5,
        author: { kind: "ai", peerId: "ai_1", displayName: "Inkpair AI" },
        createdAt: 1,
        updatedAt: 1
      })
    ).toThrow();
  });

  it("classifies action lanes cleanly", () => {
    const attn = BoardActionSchema.parse({ type: "attention.point", targetId: "n1" });
    const draw = BoardActionSchema.parse({ type: "node.create", text: "Client" });
    const draft = BoardActionSchema.parse({ type: "node.create", text: "Cache", layer: "draft" });
    const teach = BoardActionSchema.parse({ type: "teaching.ask_and_wait", prompt: "What breaks?" });
    expect(getActionLane(attn)).toBe("attention");
    expect(getActionLane(draw)).toBe("draw");
    expect(getActionLane(draft)).toBe("proposal");
    expect(getActionLane(teach)).toBe("teaching");
  });

  it("enforces RBAC & locked-zone safety boundaries", () => {
    expect(canRoleMutateElement("viewer", { layer: "committed" }, "create")).toBe(false);
    expect(canRoleMutateElement("drafter", { layer: "committed" }, "update")).toBe(false);
    expect(canRoleMutateElement("drafter", { layer: "draft" }, "create")).toBe(true);
    expect(canRoleMutateElement("collaborator", { locked: true, layer: "committed" }, "update")).toBe(false);
    expect(
      canRoleMutateElement("collaborator", { layer: "committed", author: { kind: "human" } }, "delete")
    ).toBe(false);
    expect(
      canRoleMutateElement("collaborator", { layer: "committed", author: { kind: "ai" } }, "delete")
    ).toBe(true);
    expect(canRoleMutateElement("owner", { locked: true, layer: "committed" }, "delete")).toBe(true);
  });
});
