import { z } from "zod";
import { MODE_SYSTEM_PROMPTS } from "@inkpair/ai-core";
import { BoardTemplateIdSchema } from "@inkpair/schema";
import type { BoardElement, BoardTemplateId, GridStyle, ModeId, RenderStyle } from "@inkpair/schema";
import { elementToRect, routeSmartConnector } from "@inkpair/layout-engine";
import { AI_ORIGIN, HUMAN_ORIGIN, type BoardStore, seedSampleRaftBoard } from "@inkpair/canvas-engine";

export const ModePackManifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  audience: z.string().min(1),
  description: z.string().min(1),
  defaultStyle: z.enum(["sketchy", "crisp"]).default("sketchy"),
  defaultGrid: z.enum(["dots", "grid", "ruled", "none"]).default("grid"),
  systemPrompt: z.string().min(1),
  starterPrompts: z.array(z.string()).default([]),
  recommendedTemplate: BoardTemplateIdSchema.default("blank")
});
export type ModePackManifest = z.infer<typeof ModePackManifestSchema>;

export interface BoardTemplateMeta {
  id: BoardTemplateId;
  title: string;
  modeId: ModeId;
  category: "Work & Planning" | "Learning" | "Kids & Fun";
  description: string;
}

export const BOARD_TEMPLATE_CATALOG: BoardTemplateMeta[] = [
  {
    id: "blank",
    title: "Blank Whiteboard",
    modeId: "co-thinker",
    category: "Work & Planning",
    description: "Clean sunlit canvas for freeform sketching, planning, and live voice"
  },
  {
    id: "roadmap",
    title: "Project Launch Roadmap",
    modeId: "facilitator",
    category: "Work & Planning",
    description: "Milestones, Kanban lanes, comparison table, risks, and team action owners"
  },
  {
    id: "workshop",
    title: "Team Workshop",
    modeId: "facilitator",
    category: "Work & Planning",
    description: "Ideas, risks & questions, and next actions ready for group synthesis"
  },
  {
    id: "system-design",
    title: "System Design",
    modeId: "architect",
    category: "Work & Planning",
    description: "Edge gateway, CRDT cluster, Redis pub/sub, Postgres & trade-off table"
  },
  {
    id: "event-bus",
    title: "Event Bus",
    modeId: "architect",
    category: "Work & Planning",
    description: "Trace an order event to two services and plan for duplicate deliveries"
  },
  {
    id: "raft",
    title: "Raft Consensus Study",
    modeId: "tutor",
    category: "Learning",
    description: "Interactive distributed systems lesson with ghost proposal & checkpoints"
  },
  {
    id: "reaction-map",
    title: "Reaction Map",
    modeId: "tutor",
    category: "Learning",
    description: "Follow ethanol through two oxidation steps and compare functional groups"
  },
  {
    id: "water-cycle",
    title: "Water Cycle Adventure",
    modeId: "explorer",
    category: "Kids & Fun",
    description: "Colorful loop diagram showing how rain travels around Earth + quiz box"
  },
  {
    id: "photosynthesis",
    title: "How Plants Make Food",
    modeId: "explorer",
    category: "Kids & Fun",
    description: "Step-by-step leaf kitchen story, visual formula, and fun science facts"
  },
  {
    id: "fractions-pizza",
    title: "Fractions Pizza Party",
    modeId: "explorer",
    category: "Kids & Fun",
    description: "Visual slice math table, equation cards, and try-it-yourself puzzle"
  }
];

export const BUILTIN_MODE_PACKS: Record<ModeId, ModePackManifest> = {
  tutor: {
    id: "tutor",
    name: "Tutor",
    audience: "Students & self-learners",
    description: "Progressive reveal, Socratic checkpoints, red-pen hints, and mastery tracking.",
    defaultStyle: "sketchy",
    defaultGrid: "grid",
    recommendedTemplate: "raft",
    systemPrompt: MODE_SYSTEM_PROMPTS.tutor,
    starterPrompts: [
      "Walk me through how Raft leader election recovers from split votes",
      "Quiz me by leaving a missing box for me to draw",
      "Check my sketch and mark misconceptions with red-pen hints"
    ]
  },
  architect: {
    id: "architect",
    name: "Architect",
    audience: "Developers & engineers",
    description: "System design sparring, failure-mode drills, trade-off tables, and Mermaid/ADR export.",
    defaultStyle: "crisp",
    defaultGrid: "dots",
    recommendedTemplate: "system-design",
    systemPrompt: MODE_SYSTEM_PROMPTS.architect,
    starterPrompts: [
      "Find the single point of failure in this architecture",
      "Design a rate limiter for 100k RPS step-by-step",
      "Draft a caching layer on the draft layer and explain trade-offs"
    ]
  },
  facilitator: {
    id: "facilitator",
    name: "Facilitator",
    audience: "Teams & businesses",
    description: "Workshop synthesis, sticky-note clustering, decision capture, and action owners.",
    defaultStyle: "sketchy",
    defaultGrid: "dots",
    recommendedTemplate: "workshop",
    systemPrompt: MODE_SYSTEM_PROMPTS.facilitator,
    starterPrompts: [
      "Cluster these ideas into themes and propose a top-3 roadmap",
      "Summarize our decisions and open questions on the board",
      "Run a quick risk premortem and put blockers in red"
    ]
  },
  "co-thinker": {
    id: "co-thinker",
    name: "Co-Thinker",
    audience: "Everyone",
    description: "Agile visual brainstorming partner for freeform thinking, plans, and analogies.",
    defaultStyle: "sketchy",
    defaultGrid: "grid",
    recommendedTemplate: "blank",
    systemPrompt: MODE_SYSTEM_PROMPTS["co-thinker"],
    starterPrompts: [
      "Help me plan a weekend trip or project milestone board",
      "Give me 3 contrasting approaches side by side in a table",
      "Turn my messy notes into a clean Kanban board"
    ]
  },
  explorer: {
    id: "explorer",
    name: "Kids Explorer",
    audience: "Kids & curious beginners",
    description: "Warm, simple explanations, colorful story diagrams, math visuals, and fun quiz blanks.",
    defaultStyle: "sketchy",
    defaultGrid: "dots",
    recommendedTemplate: "water-cycle",
    systemPrompt: MODE_SYSTEM_PROMPTS.explorer,
    starterPrompts: [
      "Explain how rainbows form like a picture story!",
      "Draw the Solar System and give me a fun quiz box to fill in",
      "Teach me multiplication tricks using pizza slices and LEGO blocks"
    ]
  }
};

export function parseModePackJson(raw: string): ModePackManifest {
  return ModePackManifestSchema.parse(JSON.parse(raw));
}

function makeSimpleEl(
  overrides: Partial<BoardElement> & { id: string; type: BoardElement["type"]; x: number; y: number; w: number; h: number }
): BoardElement {
  const now = Date.now();
  return {
    rotation: 0,
    zIndex: 2,
    layer: "committed",
    style: "sketchy",
    seed: Math.abs(Math.round(overrides.x * 3 + overrides.y * 7)) + 1,
    strokeColor: "#00696D",
    fillColor: "#FFFFFF",
    strokeWidth: 2,
    strokeDash: "solid",
    opacity: 1,
    locked: false,
    tags: [],
    author: { kind: "ai", peerId: "inkpair-ai", displayName: "Inkpair AI" },
    fontSize: 15,
    textAlign: "left",
    startArrow: "none",
    endArrow: "arrow",
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function connectNodes(store: BoardStore, id: string, a: BoardElement, b: BoardElement, label = "", color = "#00696D", dashed = false) {
  const pts = routeSmartConnector(elementToRect(a), elementToRect(b));
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxX = Math.max(...pts.map((p) => p.x));
  const maxY = Math.max(...pts.map((p) => p.y));
  store.upsertElement(
    makeSimpleEl({
      id,
      type: "arrow",
      x: minX,
      y: minY,
      w: Math.max(8, maxX - minX),
      h: Math.max(8, maxY - minY),
      zIndex: 4,
      style: "crisp",
      strokeColor: color,
      fillColor: "transparent",
      strokeWidth: 2,
      strokeDash: dashed ? "dashed" : "solid",
      text: label || undefined,
      fontSize: 12,
      textAlign: "center",
      points: pts,
      from: { elementId: a.id, port: "auto" },
      to: { elementId: b.id, port: "auto" }
    }),
    AI_ORIGIN,
    "owner"
  );
}

export function seedBoardTemplate(store: BoardStore, template: BoardTemplateId): void {
  store.doc.transact(() => {
    const ids: string[] = [];
    store.elementsMap.forEach((_, k) => ids.push(k));
    for (const id of ids) store.elementsMap.delete(id);
    const memIds: string[] = [];
    store.memoryMap.forEach((_, k) => memIds.push(k));
    for (const id of memIds) store.memoryMap.delete(id);
  }, HUMAN_ORIGIN);

  if (template === "blank") {
    store.updateMeta({
      defaultStyle: "sketchy" as RenderStyle,
      gridStyle: "grid" as GridStyle
    });
    return;
  }

  if (template === "raft") {
    seedSampleRaftBoard(store);
    return;
  }

  const now = Date.now();
  const human = { kind: "human" as const, peerId: "local-user", displayName: "You" };
  const ai = { kind: "ai" as const, peerId: "inkpair-ai", displayName: "Inkpair AI" };

  if (template === "event-bus") {
    store.updateMeta({ title: "Microservices Event Bus", modeId: "architect", defaultStyle: "crisp", gridStyle: "dots" });
    const service = (id: string, x: number, y: number, text: string) =>
      makeSimpleEl({ id, type: "rect", x, y, w: 210, h: 90, text, textAlign: "center", style: "crisp" });
    const orders = service("eb_orders", 80, 200, "Order service\nSave the order");
    const bus = makeSimpleEl({
      id: "eb_bus", type: "rect", x: 450, y: 200, w: 180, h: 90, style: "crisp",
      text: "Event bus\nOrders topic", textAlign: "center", fillColor: "#E6F6F7"
    });
    const inventory = service("eb_inventory", 790, 100, "Inventory service\nReserve stock");
    const receipts = service("eb_receipts", 790, 300, "Receipt service\nEmail the customer");
    const question = makeSimpleEl({
      id: "eb_question", type: "sticky", x: 365, y: 400, w: 350, h: 100, style: "crisp",
      fillColor: "#FFF5DB", strokeColor: "#D9B96B",
      text: "If OrderPlaced arrives twice, how can each service avoid repeating its work?"
    });
    for (const node of [orders, bus, inventory, receipts, question]) store.upsertElement(node, AI_ORIGIN, "owner");
    connectNodes(store, "eb_publish", orders, bus, "OrderPlaced");
    connectNodes(store, "eb_reserve", bus, inventory);
    connectNodes(store, "eb_notify", bus, receipts);
    return;
  }

  if (template === "reaction-map") {
    store.updateMeta({ title: "Ethanol Reaction Map", modeId: "tutor", defaultStyle: "sketchy", gridStyle: "dots" });
    const compound = (id: string, x: number, text: string, fillColor: string) =>
      makeSimpleEl({ id, type: "rect", x, y: 140, w: 210, h: 116, text, textAlign: "center", fillColor });
    const alcohol = compound("rx_alcohol", 80, "Ethanol\nCH₃CH₂OH\nPrimary alcohol", "#E6F6F7");
    const aldehyde = compound("rx_aldehyde", 430, "Ethanal\nCH₃CHO\nAldehyde", "#FFFFFF");
    const acid = compound("rx_acid", 780, "Ethanoic acid\nCH₃COOH\nCarboxylic acid", "#FFEDE9");
    const quiz = makeSimpleEl({
      id: "rx_quiz", type: "sticky", x: 360, y: 340, w: 350, h: 120, semanticRole: "quiz_blank",
      strokeColor: "#D9B96B", strokeDash: "dashed", fillColor: "#FFF5DB",
      text: "Compare the three formulas. What changes at the end of the carbon chain in each step?"
    });
    for (const node of [alcohol, aldehyde, acid, quiz]) store.upsertElement(node, AI_ORIGIN, "owner");
    connectNodes(store, "rx_first", alcohol, aldehyde, "oxidation");
    connectNodes(store, "rx_second", aldehyde, acid, "oxidation");
    return;
  }

  if (template === "system-design") {
    store.updateMeta({
      title: "Realtime Chat — System Design",
      modeId: "architect",
      defaultStyle: "crisp",
      gridStyle: "dots"
    });
    const mk = (id: string, x: number, y: number, w: number, h: number, text: string, stroke = "#00696D", fill = "#FFFFFF"): BoardElement => ({
      id,
      type: "rect",
      x,
      y,
      w,
      h,
      rotation: 0,
      zIndex: 2,
      layer: "committed",
      style: "crisp",
      seed: 100 + x,
      strokeColor: stroke,
      fillColor: fill,
      strokeWidth: 2,
      strokeDash: "solid",
      opacity: 1,
      locked: false,
      tags: ["arch"],
      author: ai,
      text,
      fontSize: 14,
      textAlign: "left",
      startArrow: "none",
      endArrow: "arrow",
      createdAt: now,
      updatedAt: now
    });
    const client = mk("sd_client", 80, 260, 180, 84, "Web / Desktop\nWebRTC + WS", "#1B1C1A");
    const gw = mk("sd_gw", 340, 260, 200, 84, "Edge Gateway\nTLS · Rate Limit", "#00696D");
    const ws = mk("sd_ws", 620, 170, 210, 84, "Presence / Sync\nHocuspocus Cluster", "#00696D");
    const api = mk("sd_api", 620, 350, 210, 84, "Token & MCP API\nNode 24 + Hono", "#00696D");
    const redis = mk("sd_redis", 920, 170, 190, 84, "Redis Pub/Sub\nRoom Fan-out", "#6E2517", "#FFEDE9");
    const db = mk("sd_db", 920, 350, 190, 84, "Postgres + R2\nDocs & Snapshots", "#1B1C1A");
    for (const el of [client, gw, ws, api, redis, db]) store.upsertElement(el, AI_ORIGIN, "owner");

    const connect = (id: string, a: BoardElement, b: BoardElement, label: string) => {
      const pts = routeSmartConnector(elementToRect(a), elementToRect(b));
      store.upsertElement(
        {
          id,
          type: "arrow",
          x: Math.min(...pts.map((p) => p.x)),
          y: Math.min(...pts.map((p) => p.y)),
          w: Math.max(8, Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))),
          h: Math.max(8, Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))),
          rotation: 0,
          zIndex: 4,
          layer: "committed",
          style: "crisp",
          seed: 5,
          strokeColor: "#00696D",
          fillColor: "transparent",
          strokeWidth: 1.8,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: [],
          author: ai,
          text: label,
          fontSize: 12,
          textAlign: "center",
          points: pts,
          from: { elementId: a.id, port: "auto" },
          to: { elementId: b.id, port: "auto" },
          startArrow: "none",
          endArrow: "arrow",
          createdAt: now,
          updatedAt: now
        },
        AI_ORIGIN,
        "owner"
      );
    };
    connect("se1", client, gw, "WSS");
    connect("se2", gw, ws, "Yjs CRDT");
    connect("se3", gw, api, "HTTPS /mcp");
    connect("se4", ws, redis, "sync");
    connect("se5", api, db, "persist");

    store.addMemory(
      { id: "sdm1", kind: "decision", text: "Single CRDT model powers both solo offline and cloud rooms.", relatedElementIds: ["sd_ws"], author: ai, createdAt: now },
      AI_ORIGIN
    );
    store.addMemory(
      { id: "sdm2", kind: "open_question", text: "How should we shard high-traffic rooms across regions?", relatedElementIds: ["sd_redis"], author: human, createdAt: now },
      HUMAN_ORIGIN
    );
    return;
  }

  if (template === "roadmap") {
    store.updateMeta({
      title: "Project Launch Roadmap",
      modeId: "facilitator",
      defaultStyle: "crisp",
      gridStyle: "dots"
    });
    const m1 = makeSimpleEl({ id: "rm_1", type: "rect", x: 80, y: 120, w: 210, h: 86, style: "crisp", text: "1. Discovery\nInterviews · Goals", strokeColor: "#00696D" });
    const m2 = makeSimpleEl({ id: "rm_2", type: "rect", x: 360, y: 120, w: 210, h: 86, style: "crisp", text: "2. Prototype\nFlows · Validation", strokeColor: "#00696D" });
    const m3 = makeSimpleEl({ id: "rm_3", type: "rect", x: 640, y: 120, w: 210, h: 86, style: "crisp", text: "3. Beta Launch\nDocs · Telemetry", strokeColor: "#6E2517", fillColor: "#FFEDE9" });
    const m4 = makeSimpleEl({ id: "rm_4", type: "ellipse", x: 920, y: 120, w: 190, h: 86, style: "crisp", text: "4. Public v1.0\nGo-to-Market", strokeColor: "#1F6E43", fillColor: "#E9F5EE", textAlign: "center" });
    for (const n of [m1, m2, m3, m4]) store.upsertElement(n, AI_ORIGIN, "owner");
    connectNodes(store, "rm_e1", m1, m2, "Week 1-2");
    connectNodes(store, "rm_e2", m2, m3, "Week 3-4");
    connectNodes(store, "rm_e3", m3, m4, "Week 5+");

    store.upsertElement(
      makeSimpleEl({
        id: "rm_tbl",
        type: "table",
        x: 80,
        y: 268,
        w: 660,
        h: 196,
        style: "crisp",
        strokeColor: "#00696D",
        text: "| Milestone | Owner | Target | Status |\n| --- | --- | --- | --- |\n| Core spec signed off | Product | Day 5 | Done |\n| Interactive prototype | Design + Eng | Day 14 | In Progress |\n| Security & load check | Platform | Day 24 | Next |"
      }),
      AI_ORIGIN,
      "owner"
    );
    store.upsertElement(
      makeSimpleEl({
        id: "rm_risk",
        type: "sticky",
        x: 790,
        y: 268,
        w: 320,
        h: 196,
        strokeColor: "#BA1A1A",
        fillColor: "#FFF5DB",
        text: "Key Risks & Blockers\n• Scope creep before beta\n• Onboarding friction on mobile\n• Say 'Ask Inkpair' to brainstorm mitigations!"
      }),
      AI_ORIGIN,
      "owner"
    );
    store.addMemory(
      { id: "rm_m1", kind: "decision", text: "Ship focused v1.0 first before advanced add-ons.", relatedElementIds: ["rm_3"], author: ai, createdAt: now },
      AI_ORIGIN
    );
    store.addMemory(
      { id: "rm_m2", kind: "action_item", text: "Confirm beta test cohort (10–20 users).", owner: "Team", relatedElementIds: ["rm_tbl"], author: human, createdAt: now },
      HUMAN_ORIGIN
    );
    return;
  }

  if (template === "water-cycle") {
    store.updateMeta({
      title: "Water Cycle Adventure",
      modeId: "explorer",
      defaultStyle: "sketchy",
      gridStyle: "dots"
    });
    const evap = makeSimpleEl({ id: "wc_evap", type: "rect", x: 140, y: 310, w: 230, h: 96, strokeColor: "#00696D", fillColor: "#E6F6F7", text: "1. Evaporation\nSun warms rivers & oceans so water rises as vapor" });
    const cond = makeSimpleEl({ id: "wc_cond", type: "ellipse", x: 470, y: 110, w: 250, h: 108, strokeColor: "#1F6E43", fillColor: "#FFFFFF", textAlign: "center", text: "2. Condensation\nVapor cools & forms fluffy clouds" });
    const precip = makeSimpleEl({ id: "wc_precip", type: "rect", x: 800, y: 310, w: 230, h: 96, strokeColor: "#6E2517", fillColor: "#FFEDE9", text: "3. Precipitation\nHeavy droplets fall as rain or snow!" });
    const coll = makeSimpleEl({ id: "wc_coll", type: "rect", x: 480, y: 490, w: 230, h: 92, strokeColor: "#00696D", fillColor: "#E6F6F7", text: "4. Collection\nWater gathers back in lakes & seas" });
    const quiz = makeSimpleEl({
      id: "wc_quiz",
      type: "sticky",
      x: 470,
      y: 295,
      w: 250,
      h: 120,
      strokeColor: "#D9B96B",
      strokeDash: "dashed",
      fillColor: "#FFF5DB",
      semanticRole: "quiz_blank",
      text: "Your Turn!\nDouble-click to write:\nWhat heats up the ocean to start Step 1?"
    });
    for (const n of [evap, cond, precip, coll, quiz]) store.upsertElement(n, AI_ORIGIN, "owner");
    connectNodes(store, "wc_e1", evap, cond, "rises up");
    connectNodes(store, "wc_e2", cond, precip, "gets heavy");
    connectNodes(store, "wc_e3", precip, coll, "flows down");
    connectNodes(store, "wc_e4", coll, evap, "starts again!");
    store.addMemory(
      { id: "wc_m1", kind: "concept_mastered", text: "Earth reuses the exact same water over and over in a giant loop!", relatedElementIds: ["wc_coll"], author: ai, createdAt: now },
      AI_ORIGIN
    );
    return;
  }

  if (template === "photosynthesis") {
    store.updateMeta({
      title: "How Plants Make Food",
      modeId: "explorer",
      defaultStyle: "sketchy",
      gridStyle: "dots"
    });
    const sun = makeSimpleEl({ id: "ph_sun", type: "ellipse", x: 80, y: 120, w: 180, h: 86, strokeColor: "#D97706", fillColor: "#FFF5DB", textAlign: "center", text: "Sunlight\nEnergy power" });
    const water = makeSimpleEl({ id: "ph_water", type: "rect", x: 80, y: 240, w: 180, h: 78, strokeColor: "#00696D", fillColor: "#E6F6F7", text: "Water (H2O)\nSucked up by roots" });
    const co2 = makeSimpleEl({ id: "ph_co2", type: "rect", x: 80, y: 350, w: 180, h: 78, strokeColor: "#55423F", fillColor: "#F5F3EF", text: "Air (CO2)\nBreathed in by leaves" });
    const leaf = makeSimpleEl({ id: "ph_leaf", type: "ellipse", x: 400, y: 215, w: 230, h: 128, strokeColor: "#1F6E43", fillColor: "#E9F5EE", textAlign: "center", text: "Leaf Kitchen\nChlorophyll mixes all three!" });
    const sugar = makeSimpleEl({ id: "ph_sugar", type: "rect", x: 760, y: 170, w: 210, h: 86, strokeColor: "#6E2517", fillColor: "#FFEDE9", text: "Sweet Sugar (Food)\nHelps the plant grow" });
    const o2 = makeSimpleEl({ id: "ph_o2", type: "rect", x: 760, y: 300, w: 210, h: 86, strokeColor: "#00696D", fillColor: "#E6F6F7", text: "Fresh Oxygen (O2)\nShared for us to breathe!" });
    const eq = makeSimpleEl({ id: "ph_math", type: "math", x: 250, y: 480, w: 560, h: 82, style: "crisp", strokeColor: "#1F6E43", text: "6CO_2 + 6H_2O + \\text{Sunlight} \\rightarrow C_6H_{12}O_6 + 6O_2" });
    for (const n of [sun, water, co2, leaf, sugar, o2, eq]) store.upsertElement(n, AI_ORIGIN, "owner");
    connectNodes(store, "ph_e1", sun, leaf, "energy", "#D97706");
    connectNodes(store, "ph_e2", water, leaf, "drinks", "#00696D");
    connectNodes(store, "ph_e3", co2, leaf, "inhales", "#55423F");
    connectNodes(store, "ph_e4", leaf, sugar, "makes", "#6E2517");
    connectNodes(store, "ph_e5", leaf, o2, "releases", "#00696D");
    return;
  }

  if (template === "fractions-pizza") {
    store.updateMeta({
      title: "Fractions Pizza Party",
      modeId: "explorer",
      defaultStyle: "sketchy",
      gridStyle: "grid"
    });
    store.upsertElement(
      makeSimpleEl({ id: "fp_title", type: "text", x: 100, y: 74, w: 500, h: 42, fontSize: 24, text: "Fractions Pizza Party" }),
      AI_ORIGIN,
      "owner"
    );
    store.upsertElement(
      makeSimpleEl({
        id: "fp_tbl",
        type: "table",
        x: 100,
        y: 136,
        w: 580,
        h: 196,
        style: "crisp",
        strokeColor: "#6E2517",
        text: "| Fraction | Pizza Slices (of 8) | Sounds Like |\n| --- | --- | --- |\n| 1/2 | 4 slices | Half a pizza |\n| 1/4 | 2 slices | Quarter pizza |\n| 3/4 | 6 slices | Three quarters |"
      }),
      AI_ORIGIN,
      "owner"
    );
    store.upsertElement(
      makeSimpleEl({ id: "fp_math", type: "math", x: 100, y: 376, w: 340, h: 88, style: "crisp", strokeColor: "#00696D", text: "\\frac{1}{2} + \\frac{1}{4} = \\frac{2}{4} + \\frac{1}{4} = \\frac{3}{4}" }),
      AI_ORIGIN,
      "owner"
    );
    store.upsertElement(
      makeSimpleEl({
        id: "fp_quiz",
        type: "sticky",
        x: 490,
        y: 366,
        w: 290,
        h: 118,
        strokeColor: "#D9B96B",
        strokeDash: "dashed",
        fillColor: "#FFF5DB",
        semanticRole: "quiz_blank",
        text: "Pizza Challenge!\nDouble-click to answer:\nIf you eat 1/4 + 1/4 of a pizza, what fraction is left?"
      }),
      AI_ORIGIN,
      "owner"
    );
    store.addMemory(
      { id: "fp_m1", kind: "open_question", text: "Try solving 1/2 + 1/8 with the Inkpair Explorer tutor!", relatedElementIds: ["fp_quiz"], author: ai, createdAt: now },
      AI_ORIGIN
    );
    return;
  }

  // workshop template
  store.updateMeta({
    title: "Q1 Product Strategy Workshop",
    modeId: "facilitator",
    defaultStyle: "sketchy",
    gridStyle: "dots"
  });
  const cols = [
    { x: 100, title: "IDEAS & OPPORTUNITIES", color: "#00696D", notes: ["Zero-key instant guest boards", "One-click Claude Code MCP setup"] },
    { x: 460, title: "RISKS & QUESTIONS", color: "#BA1A1A", notes: ["Voice latency on cellular networks", "Handling overlapping team crosstalk"] },
    { x: 820, title: "NEXT ACTIONS", color: "#6E2517", notes: ["Ship desktop Tauri auto-updater", "Publish Mode Pack spec v1"] }
  ];
  cols.forEach((col, ci) => {
    store.upsertElement(
      {
        id: `ws_f_${ci}`,
        type: "frame",
        x: col.x,
        y: 140,
        w: 310,
        h: 420,
        rotation: 0,
        zIndex: 0,
        layer: "committed",
        style: "crisp",
        seed: 10 + ci,
        strokeColor: col.color,
        fillColor: "rgba(239, 238, 234, 0.4)",
        strokeWidth: 1.5,
        strokeDash: "dashed",
        opacity: 1,
        locked: false,
        tags: ["workshop"],
        author: ai,
        text: col.title,
        fontSize: 12,
        textAlign: "left",
        startArrow: "none",
        endArrow: "arrow",
        createdAt: now,
        updatedAt: now
      },
      AI_ORIGIN,
      "owner"
    );
    col.notes.forEach((text, ni) => {
      store.upsertElement(
        {
          id: `ws_n_${ci}_${ni}`,
          type: "sticky",
          x: col.x + 30,
          y: 196 + ni * 155,
          w: 250,
          h: 125,
          rotation: 0,
          zIndex: 2,
          layer: "committed",
          style: "sketchy",
          seed: 50 + ci * 10 + ni,
          strokeColor: "#D9B96B",
          fillColor: "#FFF5DB",
          strokeWidth: 1.5,
          strokeDash: "solid",
          opacity: 1,
          locked: false,
          tags: ["workshop"],
          author: human,
          text,
          fontSize: 14,
          textAlign: "left",
          startArrow: "none",
          endArrow: "arrow",
          createdAt: now,
          updatedAt: now
        },
        HUMAN_ORIGIN,
        "owner"
      );
    });
  });
  store.addMemory(
    { id: "wsm1", kind: "decision", text: "Keep web app zero-install as the flagship entry point.", relatedElementIds: ["ws_n_0_0"], author: ai, createdAt: now },
    AI_ORIGIN
  );
  store.addMemory(
    { id: "wsm2", kind: "action_item", text: "Test team wake-word etiquette with 4 speakers.", relatedElementIds: ["ws_n_1_1"], author: human, createdAt: now },
    HUMAN_ORIGIN
  );
}
