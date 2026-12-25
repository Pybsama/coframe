import { z } from "zod";

export const DeicticContextSchema = z.object({
  pointerHoverId: z.string().optional(),
  pointerWorld: z.object({ x: z.number(), y: z.number() }).optional(),
  selectedIds: z.array(z.string()).default([]),
  laserCircledIds: z.array(z.string()).default([]),
  recentHumanStrokeBBox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  viewportWorldBounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  activeFrameId: z.string().optional(),
  capturedAt: z.number()
});
export type DeicticContext = z.infer<typeof DeicticContextSchema>;

export const SceneGraphNodeSchema = z.object({
  id: z.string(),
  type: z.string(),
  text: z.string().optional(),
  semanticRole: z.string().optional(),
  layer: z.string(),
  author: z.string(),
  locked: z.boolean(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  parentFrameId: z.string().optional(),
  proposalGroupId: z.string().optional()
});

export const SceneGraphEdgeSchema = z.object({
  id: z.string(),
  fromId: z.string().optional(),
  toId: z.string().optional(),
  label: z.string().optional(),
  layer: z.string()
});

export const SceneGraphSchema = z.object({
  boardId: z.string(),
  title: z.string(),
  nodeCount: z.number(),
  nodes: z.array(SceneGraphNodeSchema),
  edges: z.array(SceneGraphEdgeSchema),
  pendingProposals: z.array(z.object({ groupId: z.string(), elementIds: z.array(z.string()) })),
  capturedAt: z.number()
});
export type SceneGraph = z.infer<typeof SceneGraphSchema>;

export const SceneDiffSchema = z.object({
  added: z.array(SceneGraphNodeSchema),
  updated: z.array(SceneGraphNodeSchema),
  removedIds: z.array(z.string()),
  addedEdges: z.array(SceneGraphEdgeSchema),
  removedEdgeIds: z.array(z.string()),
  timestamp: z.number()
});
export type SceneDiff = z.infer<typeof SceneDiffSchema>;

export const RoomRoleSchema = z.enum(["viewer", "commenter", "drafter", "collaborator", "facilitator", "owner"]);
export type RoomRole = z.infer<typeof RoomRoleSchema>;

export const ModeIdSchema = z.enum(["tutor", "architect", "facilitator", "co-thinker"]);
export type ModeId = z.infer<typeof ModeIdSchema>;

export const ProviderIdSchema = z.enum([
  "gemini-live-1",
  "gemini-live-duplex-1",
  "openai-realtime-2.1",
  "openai-realtime-2.1-mini",
  "modular-pipeline"
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ConnectionModeSchema = z.enum(["local_offline", "direct_byok", "server_broker"]);
export type ConnectionMode = z.infer<typeof ConnectionModeSchema>;

export const CaptionEntrySchema = z.object({
  transcriptId: z.string(),
  source: z.enum(["user", "model", "external_agent"]),
  text: z.string(),
  isFinal: z.boolean(),
  updatedAt: z.number()
});
export type CaptionEntry = z.infer<typeof CaptionEntrySchema>;

export const DuplexKnobsSchema = z.object({
  backchannel: z.enum(["default", "low", "high"]).default("default"),
  interruption: z.enum(["default", "low", "high"]).default("default")
});
export type DuplexKnobs = z.infer<typeof DuplexKnobsSchema>;

export const ReplayMarkerSchema = z.object({
  id: z.string(),
  timestampMs: z.number(),
  kind: z.enum(["turn_start", "checkpoint", "proposal", "decision", "user_interrupt"]),
  label: z.string(),
  turnEpoch: z.number().int().optional()
});
export type ReplayMarker = z.infer<typeof ReplayMarkerSchema>;

export const ProposalGroupSummarySchema = z.object({
  groupId: z.string(),
  summary: z.string(),
  elementIds: z.array(z.string()),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()])
});
export type ProposalGroupSummary = z.infer<typeof ProposalGroupSummarySchema>;

export function canRoleMutateElement(
  role: RoomRole,
  target: { locked?: boolean; layer?: string; author?: { kind?: string } },
  op: "create" | "update" | "delete"
): boolean {
  if (role === "viewer") return false;
  if (target.locked && role !== "owner" && role !== "facilitator") return false;
  if (role === "commenter") {
    return op === "create" && target.layer === "annotation";
  }
  if (role === "drafter") {
    return target.layer === "draft" || target.layer === "annotation";
  }
  if (role === "collaborator") {
    if (op === "delete" && target.author?.kind === "human") return false;
    return true;
  }
  return true;
}
