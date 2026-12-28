import { z } from "zod";

export const AuthorKindSchema = z.enum(["human", "ai", "external_agent"]);
export type AuthorKind = z.infer<typeof AuthorKindSchema>;

export const RenderStyleSchema = z.enum(["sketchy", "crisp"]);
export type RenderStyle = z.infer<typeof RenderStyleSchema>;

export const ElementLayerSchema = z.enum(["committed", "draft", "annotation"]);
export type ElementLayer = z.infer<typeof ElementLayerSchema>;

export const ElementTypeSchema = z.enum([
  "rect",
  "ellipse",
  "diamond",
  "sticky",
  "text",
  "freehand",
  "arrow",
  "line",
  "frame",
  "image",
  "code_block",
  "math",
  "table",
  "subboard_portal"
]);
export type ElementType = z.infer<typeof ElementTypeSchema>;

export const AuthorMetaSchema = z.object({
  kind: AuthorKindSchema,
  peerId: z.string().min(1),
  displayName: z.string().min(1)
});
export type AuthorMeta = z.infer<typeof AuthorMetaSchema>;

export const PointSchema = z.object({
  x: z.number(),
  y: z.number(),
  pressure: z.number().min(0).max(1).optional()
});
export type Point = z.infer<typeof PointSchema>;

export const AnchorRefSchema = z.object({
  elementId: z.string().min(1),
  port: z.enum(["auto", "top", "right", "bottom", "left"]).default("auto")
});
export type AnchorRef = z.infer<typeof AnchorRefSchema>;

export const ArrowheadSchema = z.enum(["none", "arrow", "dot", "diamond"]);
export type Arrowhead = z.infer<typeof ArrowheadSchema>;

export const BoardElementSchema = z.object({
  id: z.string().min(1),
  type: ElementTypeSchema,
  x: z.number(),
  y: z.number(),
  w: z.number().min(0),
  h: z.number().min(0),
  rotation: z.number().default(0),
  zIndex: z.number().default(0),
  layer: ElementLayerSchema.default("committed"),
  proposalGroupId: z.string().optional(),
  style: RenderStyleSchema.default("sketchy"),
  seed: z.number().int().default(1),
  strokeColor: z.string().default("#1f2328"),
  fillColor: z.string().default("transparent"),
  strokeWidth: z.number().positive().default(2),
  strokeDash: z.enum(["solid", "dashed", "dotted"]).default("solid"),
  opacity: z.number().min(0).max(1).default(1),
  locked: z.boolean().default(false),
  parentFrameId: z.string().optional(),
  semanticRole: z.string().optional(),
  tags: z.array(z.string()).default([]),
  author: AuthorMetaSchema,
  turnEpoch: z.number().int().optional(),
  text: z.string().optional(),
  fontSize: z.number().positive().default(16),
  textAlign: z.enum(["left", "center", "right"]).default("left"),
  /** For freehand / line / arrow */
  points: z.array(PointSchema).optional(),
  /** For arrows/lines bound to shapes */
  from: AnchorRefSchema.optional(),
  to: AnchorRefSchema.optional(),
  startArrow: ArrowheadSchema.default("none"),
  endArrow: ArrowheadSchema.default("arrow"),
  /** For code blocks */
  language: z.string().optional(),
  /** For images */
  assetUrl: z.string().optional(),
  /** For subboard_portal */
  targetBoardId: z.string().optional(),
  /** For annotation.mark */
  annotationKind: z.enum(["circle", "underline", "check", "cross", "highlight", "hint"]).optional(),
  /** Optional metadata for domain packs */
  meta: z.record(z.unknown()).optional(),
  createdAt: z.number(),
  updatedAt: z.number()
});
export type BoardElement = z.infer<typeof BoardElementSchema>;

export const BoardThemeSchema = z.enum(["vellum", "paper", "dark", "blueprint"]);
export type BoardTheme = z.infer<typeof BoardThemeSchema>;

export const GridStyleSchema = z.enum(["dots", "grid", "ruled", "none"]);
export type GridStyle = z.infer<typeof GridStyleSchema>;

export const BoardTemplateIdSchema = z.enum([
  "blank",
  "raft",
  "system-design",
  "workshop",
  "roadmap",
  "event-bus",
  "reaction-map",
  "water-cycle",
  "photosynthesis",
  "fractions-pizza"
]);
export type BoardTemplateId = z.infer<typeof BoardTemplateIdSchema>;

export const ElementCommentSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  authorName: z.string().min(1),
  authorKind: AuthorKindSchema.default("human"),
  resolved: z.boolean().default(false),
  createdAt: z.number()
});
export type ElementComment = z.infer<typeof ElementCommentSchema>;

export const BoardMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).default("Untitled Board"),
  theme: BoardThemeSchema.default("vellum"),
  gridStyle: GridStyleSchema.default("grid"),
  defaultStyle: RenderStyleSchema.default("sketchy"),
  modeId: z.enum(["tutor", "architect", "facilitator", "co-thinker", "explorer"]).default("tutor"),
  createdAt: z.number(),
  updatedAt: z.number()
});
export type BoardMeta = z.infer<typeof BoardMetaSchema>;

export const MemoryEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["decision", "open_question", "concept_mastered", "concept_struggling", "action_item"]),
  text: z.string().min(1),
  owner: z.string().optional(),
  relatedElementIds: z.array(z.string()).default([]),
  author: AuthorMetaSchema,
  createdAt: z.number()
});
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>;
