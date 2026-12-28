import type { BoardElement } from "@inkpair/schema";
import { elementToRect, routeSmartConnector } from "@inkpair/layout-engine";
import { AI_ORIGIN, type BoardStore, HUMAN_ORIGIN } from "./yjs-store.js";

/**
 * Seeds the starter "Raft Leader Election — Study Session" board matching the Inkpair Studio design.
 * Only called when a brand-new empty board is created for the first time.
 */
export function seedSampleRaftBoard(store: BoardStore): void {
  if (store.getElements().length > 0) return;

  const now = Date.now();
  store.updateMeta({
    title: "Raft Leader Election — Study Session",
    theme: "vellum",
    gridStyle: "grid",
    defaultStyle: "sketchy",
    modeId: "tutor"
  });

  const human = { kind: "human" as const, peerId: "local-user", displayName: "You" };
  const ai = { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" };

  const nodeA: BoardElement = {
    id: "n_node_a",
    type: "rect",
    x: 90,
    y: 165,
    w: 220,
    h: 96,
    rotation: 0,
    zIndex: 2,
    layer: "committed",
    style: "sketchy",
    seed: 101,
    strokeColor: "#1B1C1A",
    fillColor: "#FFFFFF",
    strokeWidth: 2,
    strokeDash: "solid",
    opacity: 1,
    locked: false,
    semanticRole: "follower",
    tags: ["raft"],
    author: human,
    text: "Node A · Follower\nterm: 4 · votedFor: —\ntimer: 240ms",
    fontSize: 15,
    textAlign: "left",
    startArrow: "none",
    endArrow: "arrow",
    createdAt: now,
    updatedAt: now
  };

  const nodeB: BoardElement = {
    ...nodeA,
    id: "n_node_b",
    x: 410,
    y: 265,
    w: 230,
    h: 98,
    seed: 202,
    strokeColor: "#6E2517",
    fillColor: "#FFEDE9",
    semanticRole: "candidate",
    text: "Node B · Candidate\nterm: 5 · votes: 1/3\nelection timeout 180ms"
  };

  const nodeC: BoardElement = {
    ...nodeA,
    id: "n_node_c",
    x: 90,
    y: 385,
    seed: 303,
    text: "Node C · Follower\nterm: 4 · idle\ntimer: 185ms"
  };

  const humanSticky: BoardElement = {
    id: "n_sticky_split",
    type: "sticky",
    x: 90,
    y: 525,
    w: 240,
    h: 112,
    rotation: 0,
    zIndex: 3,
    layer: "committed",
    style: "sketchy",
    seed: 404,
    strokeColor: "#D9B96B",
    fillColor: "#FFF5DB",
    strokeWidth: 1.5,
    strokeDash: "solid",
    opacity: 1,
    locked: false,
    semanticRole: "question",
    tags: ["raft"],
    author: human,
    text: "Wait: what if B & C both time out and split the vote?",
    fontSize: 14,
    textAlign: "left",
    startArrow: "none",
    endArrow: "arrow",
    createdAt: now,
    updatedAt: now
  };

  const hintLabel: BoardElement = {
    id: "n_hint_1",
    type: "text",
    x: 390,
    y: 540,
    w: 260,
    h: 52,
    rotation: 0,
    zIndex: 5,
    layer: "annotation",
    style: "crisp",
    seed: 450,
    strokeColor: "#BA1A1A",
    fillColor: "transparent",
    strokeWidth: 1.5,
    strokeDash: "solid",
    opacity: 1,
    locked: false,
    semanticRole: "hint",
    tags: ["teaching"],
    author: ai,
    text: "Hint: Randomized timers break symmetry before Term 6 starts.",
    fontSize: 13,
    textAlign: "left",
    annotationKind: "hint",
    startArrow: "none",
    endArrow: "arrow",
    createdAt: now,
    updatedAt: now
  };

  const aiWindow: BoardElement = {
    ...nodeA,
    id: "n_ai_window",
    x: 720,
    y: 165,
    w: 265,
    h: 98,
    seed: 505,
    strokeColor: "#00696D",
    fillColor: "#FFFFFF",
    semanticRole: "rule",
    author: ai,
    text: "Randomized Election Window\ntimeout ∈ [150ms, 300ms]\nPrevents repeated split votes"
  };

  const aiQuorum: BoardElement = {
    ...aiWindow,
    id: "n_ai_quorum",
    y: 315,
    seed: 606,
    text: "Quorum Majority Rule\nquorum = ⌊N/2⌋ + 1 = 2 of 3\nAt most 1 leader per term"
  };

  const proposalFrame: BoardElement = {
    id: "n_prop_frame",
    type: "frame",
    x: 1055,
    y: 155,
    w: 280,
    h: 270,
    rotation: 0,
    zIndex: 1,
    layer: "draft",
    proposalGroupId: "prop_heartbeat",
    style: "crisp",
    seed: 707,
    strokeColor: "#00696D",
    fillColor: "rgba(230, 246, 247, 0.45)",
    strokeWidth: 1.5,
    strokeDash: "dashed",
    opacity: 1,
    locked: false,
    tags: ["proposal"],
    author: ai,
    text: "PROPOSED BY INKPAIR AI",
    fontSize: 12,
    textAlign: "left",
    startArrow: "none",
    endArrow: "arrow",
    meta: { proposalSummary: "Add Term 5 Leader & Log Replication step" },
    createdAt: now,
    updatedAt: now
  };

  const propLeader: BoardElement = {
    ...aiWindow,
    id: "n_prop_leader",
    x: 1080,
    y: 205,
    w: 230,
    h: 82,
    zIndex: 4,
    layer: "draft",
    proposalGroupId: "prop_heartbeat",
    seed: 808,
    text: "Node B → Leader (Term 5)\nAppendEntries() every 50ms",
    meta: { proposalSummary: "Add Term 5 Leader & Log Replication step" }
  };

  const propLog: BoardElement = {
    ...propLeader,
    id: "n_prop_log",
    y: 318,
    seed: 909,
    text: "Log Replication · Index 12\ncommitIndex = 12 on majority"
  };

  const makeArrow = (
    id: string,
    from: BoardElement,
    to: BoardElement,
    label: string,
    color: string,
    layer: "committed" | "draft" = "committed",
    dash: "solid" | "dashed" = "solid",
    proposalGroupId?: string
  ): BoardElement => {
    const pts = routeSmartConnector(elementToRect(from), elementToRect(to));
    return {
      id,
      type: "arrow",
      x: Math.min(...pts.map((p) => p.x)),
      y: Math.min(...pts.map((p) => p.y)),
      w: Math.max(8, Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))),
      h: Math.max(8, Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))),
      rotation: 0,
      zIndex: 4,
      layer,
      proposalGroupId,
      style: "crisp",
      seed: 1000 + Math.floor(Math.random() * 500),
      strokeColor: color,
      fillColor: "transparent",
      strokeWidth: 1.8,
      strokeDash: dash,
      opacity: 1,
      locked: false,
      tags: [],
      author: layer === "draft" ? ai : human,
      text: label,
      fontSize: 12,
      textAlign: "center",
      points: pts,
      from: { elementId: from.id, port: "auto" },
      to: { elementId: to.id, port: "auto" },
      startArrow: "none",
      endArrow: "arrow",
      createdAt: now,
      updatedAt: now
    };
  };

  const sectionHuman: BoardElement = {
    id: "lbl_human",
    type: "text",
    x: 90,
    y: 124,
    w: 280,
    h: 24,
    rotation: 0,
    zIndex: 1,
    layer: "committed",
    style: "crisp",
    seed: 11,
    strokeColor: "#55423F",
    fillColor: "transparent",
    strokeWidth: 1,
    strokeDash: "solid",
    opacity: 0.85,
    locked: false,
    tags: [],
    author: human,
    text: "HUMAN SKETCH · CLUSTER N=3",
    fontSize: 12,
    textAlign: "left",
    startArrow: "none",
    endArrow: "arrow",
    createdAt: now,
    updatedAt: now
  };

  const sectionAi: BoardElement = {
    ...sectionHuman,
    id: "lbl_ai",
    x: 720,
    strokeColor: "#00696D",
    author: ai,
    text: "INKPAIR AI · CONSENSUS RULES"
  };

  for (const el of [sectionHuman, nodeA, nodeB, nodeC, humanSticky]) {
    store.upsertElement(el, HUMAN_ORIGIN, "owner");
  }
  for (const el of [
    sectionAi,
    aiWindow,
    aiQuorum,
    hintLabel,
    proposalFrame,
    propLeader,
    propLog,
    makeArrow("e_ba", nodeB, nodeA, "RequestVote(T=5)", "#1B1C1A"),
    makeArrow("e_bc", nodeB, nodeC, "RequestVote(T=5)", "#1B1C1A"),
    makeArrow("e_wq", aiWindow, aiQuorum, "", "#00696D"),
    makeArrow("e_ql", aiQuorum, propLeader, "", "#00696D", "draft", "dashed", "prop_heartbeat"),
    makeArrow("e_ll", propLeader, propLog, "", "#00696D", "draft", "dashed", "prop_heartbeat")
  ]) {
    store.upsertElement(el, AI_ORIGIN, "owner");
  }

  store.addMemory(
    {
      id: "mem_1",
      kind: "decision",
      text: "Cluster size fixed at N=3 (majority quorum = 2).",
      relatedElementIds: ["n_node_a", "n_node_b", "n_node_c"],
      author: ai,
      createdAt: now - 12000
    },
    AI_ORIGIN
  );
  store.addMemory(
    {
      id: "mem_2",
      kind: "decision",
      text: "Election timeout window randomized in [150ms, 300ms].",
      relatedElementIds: ["n_ai_window"],
      author: ai,
      createdAt: now - 6000
    },
    AI_ORIGIN
  );
  store.addMemory(
    {
      id: "mem_3",
      kind: "open_question",
      text: "What resets follower timers during a split vote?",
      relatedElementIds: ["n_sticky_split"],
      author: human,
      createdAt: now - 2000
    },
    HUMAN_ORIGIN
  );
}
