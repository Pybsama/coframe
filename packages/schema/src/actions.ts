import { z } from "zod";
import { ArrowheadSchema, ElementLayerSchema, PointSchema, RenderStyleSchema } from "./elements.js";

export const PlacementDirectionSchema = z.enum(["right", "left", "above", "below", "inside", "beside_cluster"]);
export type PlacementDirection = z.infer<typeof PlacementDirectionSchema>;

export const PlacementSpecSchema = z.object({
  strategy: z.enum(["relative", "open_viewport", "absolute"]).default("open_viewport"),
  anchorId: z.string().optional(),
  direction: PlacementDirectionSchema.optional(),
  gap: z.number().min(8).max(400).default(56),
  x: z.number().optional(),
  y: z.number().optional()
});
export type PlacementSpec = z.infer<typeof PlacementSpecSchema>;

export const ActionLaneSchema = z.enum(["attention", "draw", "proposal", "teaching", "perception"]);
export type ActionLane = z.infer<typeof ActionLaneSchema>;

export const NodeKindSchema = z.enum([
  "rect",
  "ellipse",
  "diamond",
  "sticky",
  "text",
  "code_block",
  "math",
  "table",
  "frame",
  "subboard_portal"
]);

export const DiagramLayoutSchema = z.enum([
  "flowchart",
  "architecture",
  "pipeline",
  "hierarchy",
  "sequence",
  "mindmap",
  "timeline",
  "comparison",
  "cycle",
  "kanban"
]);
export type DiagramLayout = z.infer<typeof DiagramLayoutSchema>;

export const DiagramNodeInputSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  subtext: z.string().optional(),
  kind: NodeKindSchema.optional(),
  group: z.string().optional(),
  color: z.string().optional()
});

export const DiagramEdgeInputSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  dashed: z.boolean().optional(),
  color: z.string().optional()
});

export const DiagramGroupInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  color: z.string().optional()
});

export const BoardActionSchema = z.discriminatedUnion("type", [
  // Attention lane (immediate, parallel with speech)
  z.object({
    type: z.literal("cursor.move"),
    x: z.number().optional(),
    y: z.number().optional(),
    targetId: z.string().optional(),
    statusLabel: z.string().optional()
  }),
  z.object({
    type: z.literal("attention.point"),
    targetId: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    durationMs: z.number().default(1800),
    label: z.string().optional()
  }),
  z.object({
    type: z.literal("attention.circle_highlight"),
    targetId: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    radius: z.number().optional(),
    color: z.string().default("#8b2e22"),
    label: z.string().optional(),
    durationMs: z.number().default(2400)
  }),
  z.object({
    type: z.literal("attention.laser_sweep"),
    points: z.array(PointSchema).min(2),
    color: z.string().default("#0f6b6e"),
    durationMs: z.number().default(1600)
  }),
  z.object({
    type: z.literal("attention.spotlight"),
    targetIds: z.array(z.string()).min(1),
    label: z.string().optional(),
    color: z.string().default("#00696D"),
    durationMs: z.number().default(3400)
  }),
  z.object({
    type: z.literal("attention.walk_edge"),
    edgeId: z.string(),
    label: z.string().optional(),
    color: z.string().default("#00696D"),
    durationMs: z.number().default(1800)
  }),
  z.object({
    type: z.literal("camera.pan_to"),
    targetIds: z.array(z.string()).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    zoom: z.number().min(0.15).max(4).optional()
  }),

  // Draw lane (sequential with human-like cadence)
  z.object({
    type: z.literal("node.create"),
    id: z.string().optional(),
    kind: NodeKindSchema.default("rect"),
    text: z.string(),
    subtext: z.string().optional(),
    semanticRole: z.string().optional(),
    placement: PlacementSpecSchema.default({ strategy: "open_viewport", gap: 56 }),
    w: z.number().min(40).max(1200).optional(),
    h: z.number().min(32).max(900).optional(),
    strokeColor: z.string().optional(),
    fillColor: z.string().optional(),
    style: RenderStyleSchema.optional(),
    layer: ElementLayerSchema.default("committed"),
    proposalGroupId: z.string().optional(),
    language: z.string().optional(),
    targetBoardId: z.string().optional(),
    durationMs: z.number().min(80).max(3000).default(520)
  }),
  z.object({
    type: z.literal("node.update"),
    id: z.string(),
    text: z.string().optional(),
    strokeColor: z.string().optional(),
    fillColor: z.string().optional(),
    semanticRole: z.string().optional(),
    style: RenderStyleSchema.optional()
  }),
  z.object({
    type: z.literal("node.move"),
    id: z.string(),
    placement: PlacementSpecSchema
  }),
  z.object({
    type: z.literal("edge.connect"),
    id: z.string().optional(),
    fromId: z.string(),
    toId: z.string(),
    label: z.string().optional(),
    strokeDash: z.enum(["solid", "dashed", "dotted"]).default("solid"),
    strokeColor: z.string().optional(),
    style: RenderStyleSchema.optional(),
    startArrow: ArrowheadSchema.default("none"),
    endArrow: ArrowheadSchema.default("arrow"),
    layer: ElementLayerSchema.default("committed"),
    proposalGroupId: z.string().optional(),
    durationMs: z.number().min(80).max(2000).default(360)
  }),
  z.object({
    type: z.literal("sketch.freehand_path"),
    id: z.string().optional(),
    points: z.array(PointSchema).min(2),
    strokeColor: z.string().default("#0f6b6e"),
    strokeWidth: z.number().default(2.5),
    durationMs: z.number().min(80).max(3000).default(480)
  }),
  z.object({
    type: z.literal("frame.group"),
    id: z.string().optional(),
    title: z.string(),
    elementIds: z.array(z.string()).min(1),
    strokeColor: z.string().optional(),
    layer: ElementLayerSchema.default("committed"),
    proposalGroupId: z.string().optional()
  }),
  z.object({
    type: z.literal("annotation.mark"),
    id: z.string().optional(),
    targetId: z.string(),
    kind: z.enum(["circle", "underline", "check", "cross", "highlight", "hint"]),
    note: z.string().optional(),
    color: z.string().default("#8b2e22"),
    durationMs: z.number().default(420)
  }),
  z.object({
    type: z.literal("element.erase"),
    id: z.string(),
    reason: z.string().optional()
  }),

  // Proposal / Ghost Draft layer
  z.object({
    type: z.literal("proposal.begin"),
    groupId: z.string(),
    summary: z.string()
  }),
  z.object({
    type: z.literal("proposal.commit"),
    groupId: z.string()
  }),
  z.object({
    type: z.literal("proposal.discard"),
    groupId: z.string()
  }),

  // Teaching, Memory & Captions
  z.object({
    type: z.literal("teaching.ask_and_wait"),
    prompt: z.string(),
    hint: z.string().optional(),
    targetAreaIds: z.array(z.string()).default([])
  }),
  z.object({
    type: z.literal("teaching.checkpoint"),
    title: z.string(),
    summary: z.string().optional()
  }),
  z.object({
    type: z.literal("memory.record"),
    kind: z.enum(["decision", "open_question", "concept_mastered", "concept_struggling", "action_item"]),
    text: z.string(),
    owner: z.string().optional(),
    relatedElementIds: z.array(z.string()).default([])
  }),
  z.object({
    type: z.literal("caption.beat"),
    text: z.string(),
    source: z.enum(["model", "external_agent"]).default("model")
  }),
  z.object({
    type: z.literal("board.tidy"),
    direction: z.enum(["LR", "TB"]).optional()
  }),
  z.object({
    type: z.literal("diagram.create"),
    title: z.string().optional(),
    layout: DiagramLayoutSchema.default("flowchart"),
    direction: z.enum(["LR", "TB"]).optional(),
    nodes: z.array(DiagramNodeInputSchema).min(1),
    edges: z.array(DiagramEdgeInputSchema).default([]),
    groups: z.array(DiagramGroupInputSchema).default([]),
    placement: PlacementSpecSchema.optional(),
    layer: ElementLayerSchema.default("committed"),
    proposalGroupId: z.string().optional(),
    style: RenderStyleSchema.optional(),
    durationMs: z.number().min(80).max(2000).default(440)
  }),
  z.object({
    type: z.literal("graphic.svg"),
    id: z.string().optional(),
    title: z.string().default("Illustration"),
    svg: z.string().min(10),
    w: z.number().min(64).max(1200).optional(),
    h: z.number().min(64).max(900).optional(),
    placement: PlacementSpecSchema.optional(),
    layer: ElementLayerSchema.default("committed"),
    proposalGroupId: z.string().optional(),
    durationMs: z.number().min(80).max(2000).default(520)
  })
]);

export type BoardAction = z.infer<typeof BoardActionSchema>;

export function getActionLane(action: BoardAction): ActionLane {
  switch (action.type) {
    case "cursor.move":
    case "attention.point":
    case "attention.circle_highlight":
    case "attention.laser_sweep":
    case "attention.spotlight":
    case "attention.walk_edge":
    case "camera.pan_to":
      return "attention";
    case "proposal.begin":
    case "proposal.commit":
    case "proposal.discard":
      return "proposal";
    case "teaching.ask_and_wait":
    case "teaching.checkpoint":
    case "memory.record":
    case "caption.beat":
      return "teaching";
    default:
      return "layer" in action && action.layer === "draft" ? "proposal" : "draw";
  }
}

export interface QueuedAction {
  id: string;
  turnEpoch: number;
  enqueuedAt: number;
  action: BoardAction;
  actorPeerId: string;
  actorName: string;
  actorKind: "ai" | "external_agent";
}
