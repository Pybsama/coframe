import { describe, expect, it } from "vitest";
import { droppedMermaidActions } from "./mermaid-drop.js";

describe("Mermaid file drops", () => {
  const flow = "flowchart LR\nA[Read] --> B{Ready}";

  it.each(["map.mmd", "map.Mermaid"])("imports %s as one draft with connected nodes", async (name) => {
    const actions = await droppedMermaidActions(new File([flow], name), "src_first");
    const [begin, from, to, edge] = actions;
    expect(actions).toHaveLength(4);
    expect(begin).toMatchObject({ type: "proposal.begin", groupId: "mermaid_src_first" });
    expect(from).toMatchObject({ type: "node.create", kind: "rect", text: "Read" });
    expect(to).toMatchObject({ type: "node.create", kind: "diamond", text: "Ready" });
    expect(edge).toMatchObject({ type: "edge.connect" });
    for (const action of actions.slice(1)) {
      expect(action).toMatchObject({ layer: "draft", proposalGroupId: "mermaid_src_first" });
    }
  });

  it("keeps the same node names in separate files independent", async () => {
    const file = new File([flow], "map.mmd");
    const first = await droppedMermaidActions(file, "src_first");
    const second = await droppedMermaidActions(file, "src_other");
    const ids = (actions: typeof first) => actions.flatMap((a) => a.type === "node.create" ? [a.id] : []);
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(4);
  });

  it("does not draw other sources or empty diagrams", async () => {
    expect(await droppedMermaidActions(new File([flow], "map.mmd.txt"), "src_notes")).toEqual([]);
    expect(await droppedMermaidActions(new File(["%% empty"], "empty.mmd"), "src_empty")).toEqual([]);
  });
});
