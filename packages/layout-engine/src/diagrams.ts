import type { BoardElement, DiagramLayout, PlacementSpec, Point } from "@inkpair/schema";
import {
  computeFrameBounds,
  elementToRect,
  estimateNodeSize,
  resolveNonOverlappingPosition,
  routeSmartConnector,
  spreadEdgePorts,
  type Rect
} from "./index.js";

export interface DiagramNodeInput {
  id: string;
  label: string;
  subtext?: string;
  kind?: "rect" | "ellipse" | "diamond" | "sticky" | "text" | "code_block" | "math" | "table" | "frame" | "subboard_portal";
  group?: string;
  color?: string;
}

export interface DiagramEdgeInput {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  color?: string;
}

export interface DiagramGroupInput {
  id: string;
  title: string;
  color?: string;
}

export interface DiagramBuildSpec {
  title?: string;
  layout: DiagramLayout;
  direction?: "LR" | "TB";
  nodes: DiagramNodeInput[];
  edges: DiagramEdgeInput[];
  groups?: DiagramGroupInput[];
  placement?: PlacementSpec;
}

export interface SolvedDiagramNode {
  localId: string;
  kind: NonNullable<DiagramNodeInput["kind"]>;
  text: string;
  subtext?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  strokeColor?: string;
  group?: string;
  isHeader?: boolean;
}

export interface SolvedDiagramEdge {
  fromLocalId?: string;
  toLocalId?: string;
  label?: string;
  dashed?: boolean;
  strokeColor?: string;
  kind: "arrow" | "line";
  points: Point[];
}

export interface SolvedDiagramFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  strokeColor?: string;
}

export interface SolvedDiagram {
  titleNode?: SolvedDiagramNode;
  frames: SolvedDiagramFrame[];
  nodes: SolvedDiagramNode[];
  edges: SolvedDiagramEdge[];
  bounds: Rect;
}

/**
 * Pure multi-layout diagram solver generating clean, balanced, non-overlapping geometry for:
 * - flowchart / architecture / pipeline / hierarchy (layered DAG LR or TB with group frames)
 * - sequence (actors + vertical dashed lifelines + horizontal labeled message arrows)
 * - mindmap (centered root + balanced radiating left/right branches)
 * - timeline (horizontal milestone spine + alternating above/below callouts)
 * - comparison (aligned multi-column matrix with column frames)
 */
export function buildDiagramLayout(
  spec: DiagramBuildSpec,
  existingElements: BoardElement[],
  viewport: Rect
): SolvedDiagram {
  const layout = spec.layout;
  const groups = spec.groups ?? [];
  let localNodes: SolvedDiagramNode[] = [];
  let localEdges: SolvedDiagramEdge[] = [];
  let localFrames: SolvedDiagramFrame[] = [];

  if (layout === "sequence") {
    ({ nodes: localNodes, edges: localEdges } = solveSequence(spec.nodes, spec.edges));
  } else if (layout === "mindmap") {
    ({ nodes: localNodes, edges: localEdges } = solveMindmap(spec.nodes, spec.edges));
  } else if (layout === "timeline") {
    ({ nodes: localNodes, edges: localEdges } = solveTimeline(spec.nodes));
  } else if (layout === "comparison") {
    ({ nodes: localNodes, edges: localEdges, frames: localFrames } = solveComparison(spec.nodes, groups));
  } else if (layout === "cycle") {
    ({ nodes: localNodes, edges: localEdges } = solveCycle(spec.nodes, spec.edges));
  } else if (layout === "kanban") {
    ({ nodes: localNodes, edges: localEdges, frames: localFrames } = solveKanban(spec.nodes, groups));
  } else {
    const dir = spec.direction ?? (layout === "hierarchy" ? "TB" : "LR");
    ({ nodes: localNodes, edges: localEdges, frames: localFrames } = solveLayeredDag(spec.nodes, spec.edges, groups, dir));
  }

  // Optional crisp title label centered above the diagram
  let titleNode: SolvedDiagramNode | undefined;
  if (spec.title && spec.title.trim()) {
    const contentBounds = computeAllBounds(localNodes, localFrames, localEdges);
    const titleSize = estimateNodeSize("text", spec.title.trim());
    titleNode = {
      localId: "__title__",
      kind: "text",
      text: spec.title.trim(),
      x: Math.round(contentBounds.x),
      y: Math.round(contentBounds.y - titleSize.h - 20),
      w: Math.max(titleSize.w, Math.min(480, contentBounds.w)),
      h: titleSize.h,
      isHeader: true
    };
  }

  const allLocalBounds = computeAllBounds(
    titleNode ? [titleNode, ...localNodes] : localNodes,
    localFrames,
    localEdges
  );

  // Determine collision-free world origin offset
  const solidObstacles = existingElements
    .filter((el) => el.type !== "frame" && el.type !== "arrow" && el.type !== "line")
    .map(elementToRect);

  let desiredX = viewport.x + viewport.w * 0.5 - allLocalBounds.w / 2;
  let desiredY = viewport.y + viewport.h * 0.44 - allLocalBounds.h / 2;
  if (spec.placement?.strategy === "absolute" && spec.placement.x !== undefined && spec.placement.y !== undefined) {
    desiredX = spec.placement.x;
    desiredY = spec.placement.y;
  } else if (spec.placement?.strategy === "relative" && spec.placement.anchorId) {
    const anchor = existingElements.find((e) => e.id === spec.placement!.anchorId);
    if (anchor) {
      const gap = spec.placement.gap ?? 72;
      const dir = spec.placement.direction ?? "right";
      if (dir === "right") {
        desiredX = anchor.x + anchor.w + gap;
        desiredY = anchor.y;
      } else if (dir === "left") {
        desiredX = anchor.x - allLocalBounds.w - gap;
        desiredY = anchor.y;
      } else if (dir === "above") {
        desiredX = anchor.x;
        desiredY = anchor.y - allLocalBounds.h - gap;
      } else {
        desiredX = anchor.x;
        desiredY = anchor.y + anchor.h + gap;
      }
    }
  }

  const targetOrigin = resolveNonOverlappingPosition(
    { x: desiredX, y: desiredY },
    { w: Math.max(120, allLocalBounds.w), h: Math.max(80, allLocalBounds.h) },
    solidObstacles,
    48
  );
  const dx = Math.round(targetOrigin.x - allLocalBounds.x);
  const dy = Math.round(targetOrigin.y - allLocalBounds.y);

  const shiftNode = (n: SolvedDiagramNode): SolvedDiagramNode => ({ ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) });
  const shiftedNodes = localNodes.map(shiftNode);
  const shiftedTitle = titleNode ? shiftNode(titleNode) : undefined;
  const shiftedFrames = localFrames.map((f) => ({ ...f, x: Math.round(f.x + dx), y: Math.round(f.y + dy) }));
  const shiftedEdges = localEdges.map((e) => ({
    ...e,
    points: e.points.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) }))
  }));

  return {
    titleNode: shiftedTitle,
    frames: shiftedFrames,
    nodes: shiftedNodes,
    edges: shiftedEdges,
    bounds: {
      x: targetOrigin.x,
      y: targetOrigin.y,
      w: allLocalBounds.w,
      h: allLocalBounds.h
    }
  };
}

function solveLayeredDag(
  inputs: DiagramNodeInput[],
  edges: DiagramEdgeInput[],
  groups: DiagramGroupInput[],
  direction: "LR" | "TB"
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[]; frames: SolvedDiagramFrame[] } {
  const byId = new Map(inputs.map((n) => [n.id, n]));
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const n of inputs) {
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }
  const validEdges = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  for (const e of validEdges) {
    outgoing.get(e.from)!.push(e.to);
    incoming.get(e.to)!.push(e.from);
  }

  // Kahn longest-path rank assignment with cycle guard
  const inDeg = new Map<string, number>();
  const rank = new Map<string, number>();
  const queue: string[] = [];
  for (const n of inputs) {
    const deg = incoming.get(n.id)!.length;
    inDeg.set(n.id, deg);
    rank.set(n.id, 0);
    if (deg === 0) queue.push(n.id);
  }
  const seen = new Set<string>();
  while (queue.length > 0) {
    const u = queue.shift()!;
    seen.add(u);
    const r = rank.get(u) ?? 0;
    for (const v of outgoing.get(u) ?? []) {
      rank.set(v, Math.max(rank.get(v) ?? 0, r + 1));
      const nd = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, nd);
      if (nd === 0) queue.push(v);
    }
  }
  if (seen.size < inputs.length) {
    let fallback = Math.max(0, ...Array.from(rank.values()));
    for (const n of inputs) {
      if (!seen.has(n.id)) rank.set(n.id, Math.min(fallback++, 6));
    }
  }

  const layers = new Map<number, DiagramNodeInput[]>();
  for (const n of inputs) {
    const r = rank.get(n.id) ?? 0;
    const list = layers.get(r) ?? [];
    list.push(n);
    layers.set(r, list);
  }
  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);

  // One barycenter ordering pass for cleaner crossings
  const orderIdx = new Map<string, number>();
  const indexAll = () => {
    for (const r of sortedRanks) {
      layers.get(r)!.forEach((n, i) => orderIdx.set(n.id, i));
    }
  };
  indexAll();
  for (let i = 1; i < sortedRanks.length; i++) {
    const r = sortedRanks[i]!;
    layers.get(r)!.sort((a, b) => {
      const pa = incoming.get(a.id) ?? [];
      const pb = incoming.get(b.id) ?? [];
      const ba = pa.length > 0 ? pa.reduce((s, id) => s + (orderIdx.get(id) ?? 0), 0) / pa.length : orderIdx.get(a.id) ?? 0;
      const bb = pb.length > 0 ? pb.reduce((s, id) => s + (orderIdx.get(id) ?? 0), 0) / pb.length : orderIdx.get(b.id) ?? 0;
      return ba - bb;
    });
    indexAll();
  }

  const sizeMap = new Map<string, { w: number; h: number }>();
  for (const n of inputs) {
    sizeMap.set(n.id, estimateNodeSize(n.kind ?? "rect", n.label, n.subtext));
  }

  const gapMajor = direction === "LR" ? 96 : 82;
  const gapMinor = direction === "LR" ? 48 : 56;
  const layerMinorTotals = new Map<number, number>();
  let maxMinor = 0;
  for (const r of sortedRanks) {
    const list = layers.get(r)!;
    const total =
      list.reduce((s, n) => s + (direction === "LR" ? sizeMap.get(n.id)!.h : sizeMap.get(n.id)!.w), 0) +
      Math.max(0, list.length - 1) * gapMinor;
    layerMinorTotals.set(r, total);
    maxMinor = Math.max(maxMinor, total);
  }

  const nodes: SolvedDiagramNode[] = [];
  let cursorMajor = 0;
  for (const r of sortedRanks) {
    const list = layers.get(r)!;
    const bandThickness = Math.max(
      ...list.map((n) => (direction === "LR" ? sizeMap.get(n.id)!.w : sizeMap.get(n.id)!.h))
    );
    let cursorMinor = (maxMinor - (layerMinorTotals.get(r) ?? 0)) / 2;
    for (const n of list) {
      const sz = sizeMap.get(n.id)!;
      const x = direction === "LR" ? cursorMajor + (bandThickness - sz.w) / 2 : cursorMinor;
      const y = direction === "LR" ? cursorMinor : cursorMajor + (bandThickness - sz.h) / 2;
      nodes.push({
        localId: n.id,
        kind: n.kind ?? "rect",
        text: n.label,
        subtext: n.subtext,
        x: Math.round(x),
        y: Math.round(y),
        w: sz.w,
        h: sz.h,
        strokeColor: n.color,
        group: n.group
      });
      cursorMinor += (direction === "LR" ? sz.h : sz.w) + gapMinor;
    }
    cursorMajor += bandThickness + gapMajor;
  }

  // Group frames
  const frames: SolvedDiagramFrame[] = [];
  for (const g of groups) {
    const members = nodes.filter((n) => n.group === g.id);
    if (members.length === 0) continue;
    const pseudo = members.map((m) => ({ x: m.x, y: m.y, w: m.w, h: m.h })) as BoardElement[];
    const fb = computeFrameBounds(pseudo, 30, 34);
    frames.push({
      id: g.id,
      title: g.title,
      x: fb.x,
      y: fb.y,
      w: fb.w,
      h: fb.h,
      strokeColor: g.color
    });
  }

  const nodeMap = new Map(nodes.map((n) => [n.localId, n]));
  const rectById = new Map<string, Rect>(nodes.map((n) => [n.localId, { x: n.x, y: n.y, w: n.w, h: n.h }]));
  const spread = spreadEdgePorts(
    validEdges.map((e) => ({ fromId: e.from, toId: e.to })),
    rectById,
    direction === "TB" ? "bottom" : "auto",
    direction === "TB" ? "top" : "auto"
  );
  const routedEdges: SolvedDiagramEdge[] = validEdges.map((e, idx) => {
    const from = nodeMap.get(e.from)!;
    const to = nodeMap.get(e.to)!;
    const sp = spread[idx]!;
    const obstacles = nodes.filter((n) => n.localId !== e.from && n.localId !== e.to);
    const rawPts = routeSmartConnector(from, to, obstacles, sp.fromSide, sp.toSide);
    const pts = rawPts.length >= 2 ? [sp.start, ...rawPts.slice(1, -1), sp.end] : rawPts;
    return {
      fromLocalId: e.from,
      toLocalId: e.to,
      label: e.label,
      dashed: e.dashed,
      strokeColor: e.color,
      kind: "arrow",
      points: pts
    };
  });

  return { nodes, edges: routedEdges, frames };
}

function solveSequence(
  inputs: DiagramNodeInput[],
  edges: DiagramEdgeInput[]
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[] } {
  const actorSpacing = 220;
  const headerY = 0;
  const stepGap = 62;
  const startLineY = 84;
  const lineEndY = startLineY + Math.max(2, edges.length + 1) * stepGap;

  const nodes: SolvedDiagramNode[] = [];
  const centers = new Map<string, number>();
  inputs.forEach((n, idx) => {
    const sz = estimateNodeSize("rect", n.label, n.subtext);
    const w = Math.max(136, Math.min(200, sz.w));
    const h = Math.max(54, Math.min(76, sz.h));
    const x = idx * actorSpacing;
    nodes.push({
      localId: n.id,
      kind: n.kind ?? "rect",
      text: n.label,
      subtext: n.subtext,
      x,
      y: headerY,
      w,
      h,
      strokeColor: n.color,
      isHeader: true
    });
    centers.set(n.id, x + w / 2);
  });

  const outEdges: SolvedDiagramEdge[] = [];
  // Dashed vertical lifelines
  inputs.forEach((n) => {
    const cx = centers.get(n.id)!;
    const header = nodes.find((x) => x.localId === n.id)!;
    outEdges.push({
      kind: "line",
      dashed: true,
      strokeColor: n.color,
      points: [
        { x: cx, y: header.y + header.h },
        { x: cx, y: lineEndY }
      ]
    });
  });

  // Horizontal message arrows ordered top -> bottom
  edges.forEach((e, idx) => {
    const fx = centers.get(e.from);
    const tx = centers.get(e.to);
    if (fx === undefined || tx === undefined) return;
    const y = startLineY + (idx + 1) * stepGap - 18;
    if (e.from === e.to) {
      // Self-call loop
      outEdges.push({
        kind: "arrow",
        label: e.label,
        dashed: e.dashed,
        strokeColor: e.color,
        points: [
          { x: fx, y },
          { x: fx + 54, y },
          { x: fx + 54, y: y + 26 },
          { x: fx, y: y + 26 }
        ]
      });
    } else {
      outEdges.push({
        kind: "arrow",
        label: e.label,
        dashed: e.dashed,
        strokeColor: e.color,
        points: [
          { x: fx, y },
          { x: tx, y }
        ]
      });
    }
  });

  return { nodes, edges: outEdges };
}

function solveMindmap(
  inputs: DiagramNodeInput[],
  edges: DiagramEdgeInput[]
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[] } {
  if (inputs.length === 0) return { nodes: [], edges: [] };
  const root = inputs[0]!;
  const rootSz = estimateNodeSize("ellipse", root.label, root.subtext);
  const rootNode: SolvedDiagramNode = {
    localId: root.id,
    kind: root.kind ?? "ellipse",
    text: root.label,
    subtext: root.subtext,
    x: 0,
    y: 0,
    w: Math.max(180, rootSz.w),
    h: Math.max(82, rootSz.h),
    strokeColor: root.color
  };

  const rest = inputs.slice(1);
  const right = rest.filter((_, i) => i % 2 === 0);
  const left = rest.filter((_, i) => i % 2 === 1);
  const nodes: SolvedDiagramNode[] = [rootNode];
  const nodeMap = new Map<string, SolvedDiagramNode>([[root.id, rootNode]]);

  const placeColumn = (list: DiagramNodeInput[], side: "left" | "right") => {
    const gapY = 32;
    const sizes = list.map((n) => estimateNodeSize(n.kind ?? "sticky", n.label, n.subtext));
    const totalH = sizes.reduce((s, sz) => s + sz.h, 0) + Math.max(0, list.length - 1) * gapY;
    let y = rootNode.y + rootNode.h / 2 - totalH / 2;
    list.forEach((n, idx) => {
      const sz = sizes[idx]!;
      const w = Math.min(240, Math.max(150, sz.w));
      const h = Math.min(130, Math.max(60, sz.h));
      const x = side === "right" ? rootNode.x + rootNode.w + 110 : rootNode.x - w - 110;
      const solved: SolvedDiagramNode = {
        localId: n.id,
        kind: n.kind ?? "rect",
        text: n.label,
        subtext: n.subtext,
        x,
        y,
        w,
        h,
        strokeColor: n.color
      };
      nodes.push(solved);
      nodeMap.set(n.id, solved);
      y += h + gapY;
    });
  };

  placeColumn(right, "right");
  placeColumn(left, "left");

  const validEdges: DiagramEdgeInput[] = edges.length > 0 ? edges : rest.map((n) => ({ from: root.id, to: n.id }));
  const outEdges: SolvedDiagramEdge[] = [];
  for (const e of validEdges) {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b || a.localId === b.localId) continue;
    outEdges.push({
      fromLocalId: e.from,
      toLocalId: e.to,
      label: e.label,
      dashed: e.dashed,
      strokeColor: e.color,
      kind: "arrow",
      points: routeSmartConnector(a, b, [])
    });
  }

  return { nodes, edges: outEdges };
}

function solveTimeline(inputs: DiagramNodeInput[]): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[] } {
  const stepX = 250;
  const spineY = 180;
  const nodes: SolvedDiagramNode[] = [];
  const outEdges: SolvedDiagramEdge[] = [];

  if (inputs.length >= 2) {
    outEdges.push({
      kind: "arrow",
      points: [
        { x: -30, y: spineY },
        { x: (inputs.length - 1) * stepX + 210, y: spineY }
      ]
    });
  }

  inputs.forEach((n, idx) => {
    const sz = estimateNodeSize(n.kind ?? "rect", n.label, n.subtext);
    const w = Math.min(220, Math.max(160, sz.w));
    const h = Math.min(130, Math.max(70, sz.h));
    const x = idx * stepX;
    const above = idx % 2 === 0;
    const y = above ? spineY - h - 54 : spineY + 54;
    nodes.push({
      localId: n.id,
      kind: n.kind ?? "rect",
      text: n.label,
      subtext: n.subtext,
      x,
      y,
      w,
      h,
      strokeColor: n.color
    });
    const cx = x + w / 2;
    outEdges.push({
      kind: "line",
      dashed: true,
      strokeColor: n.color,
      points: [
        { x: cx, y: above ? y + h : y },
        { x: cx, y: spineY }
      ]
    });
  });

  return { nodes, edges: outEdges };
}

function solveComparison(
  inputs: DiagramNodeInput[],
  groups: DiagramGroupInput[]
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[]; frames: SolvedDiagramFrame[] } {
  const cols =
    groups.length > 0
      ? groups
      : [{ id: "__default__", title: "Comparison" }];
  const colW = 260;
  const colGap = 44;
  const nodes: SolvedDiagramNode[] = [];
  const frames: SolvedDiagramFrame[] = [];

  cols.forEach((g, ci) => {
    const members = groups.length > 0 ? inputs.filter((n) => n.group === g.id) : inputs;
    if (members.length === 0) return;
    const x = ci * (colW + colGap);
    let y = 44;
    const colNodes: SolvedDiagramNode[] = [];
    for (const m of members) {
      const sz = estimateNodeSize(m.kind ?? "sticky", m.label, m.subtext, colW - 36);
      const h = Math.max(66, sz.h);
      const node: SolvedDiagramNode = {
        localId: m.id,
        kind: m.kind ?? "rect",
        text: m.label,
        subtext: m.subtext,
        x: x + 18,
        y,
        w: colW - 36,
        h,
        strokeColor: m.color ?? g.color,
        group: g.id
      };
      colNodes.push(node);
      nodes.push(node);
      y += h + 20;
    }
    const fb = computeFrameBounds(colNodes as unknown as BoardElement[], 20, 38);
    frames.push({
      id: g.id,
      title: g.title,
      x: fb.x,
      y: fb.y,
      w: fb.w,
      h: fb.h,
      strokeColor: g.color
    });
  });

  return { nodes, edges: [], frames };
}

function solveCycle(
  inputs: DiagramNodeInput[],
  edges: DiagramEdgeInput[]
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[] } {
  const count = Math.max(1, inputs.length);
  const radiusX = Math.max(210, count * 64);
  const radiusY = Math.max(170, count * 46);
  const nodes: SolvedDiagramNode[] = [];
  const nodeMap = new Map<string, SolvedDiagramNode>();

  inputs.forEach((n, idx) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / count;
    const sz = estimateNodeSize(n.kind ?? "rect", n.label, n.subtext);
    const w = Math.min(220, Math.max(152, sz.w));
    const h = Math.min(116, Math.max(68, sz.h));
    const node: SolvedDiagramNode = {
      localId: n.id,
      kind: n.kind ?? (idx === 0 ? "ellipse" : "rect"),
      text: n.label,
      subtext: n.subtext,
      x: Math.round(Math.cos(angle) * radiusX - w / 2),
      y: Math.round(Math.sin(angle) * radiusY - h / 2),
      w,
      h,
      strokeColor: n.color
    };
    nodes.push(node);
    nodeMap.set(n.id, node);
  });

  const cycleEdges: DiagramEdgeInput[] =
    edges.length > 0
      ? edges
      : count > 1
        ? inputs.map((n, i) => ({
            from: n.id,
            to: inputs[(i + 1) % count]!.id
          }))
        : [];

  const rectById = new Map<string, Rect>(nodes.map((n) => [n.localId, { x: n.x, y: n.y, w: n.w, h: n.h }]));
  const valid = cycleEdges.filter((e) => nodeMap.has(e.from) && nodeMap.has(e.to) && e.from !== e.to);
  const spread = spreadEdgePorts(valid.map((e) => ({ fromId: e.from, toId: e.to })), rectById);
  const outEdges: SolvedDiagramEdge[] = valid.map((e, idx) => {
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    const sp = spread[idx]!;
    const raw = routeSmartConnector(a, b, [], sp.fromSide, sp.toSide);
    return {
      fromLocalId: e.from,
      toLocalId: e.to,
      label: e.label,
      dashed: e.dashed,
      strokeColor: e.color,
      kind: "arrow",
      points: raw.length >= 2 ? [sp.start, ...raw.slice(1, -1), sp.end] : raw
    };
  });

  return { nodes, edges: outEdges };
}

function solveKanban(
  inputs: DiagramNodeInput[],
  groups: DiagramGroupInput[]
): { nodes: SolvedDiagramNode[]; edges: SolvedDiagramEdge[]; frames: SolvedDiagramFrame[] } {
  const defaultCols: DiagramGroupInput[] = [
    { id: "todo", title: "TO DO", color: "#6E2517" },
    { id: "doing", title: "IN PROGRESS", color: "#00696D" },
    { id: "done", title: "DONE", color: "#1F6E43" }
  ];
  const cols = groups.length > 0 ? groups : defaultCols;
  const colW = 264;
  const colGap = 40;
  const nodes: SolvedDiagramNode[] = [];
  const frames: SolvedDiagramFrame[] = [];
  let maxColH = 260;

  // First pass: assign cards to columns (if no group matches, round-robin cleanly)
  const buckets = new Map<string, DiagramNodeInput[]>(cols.map((c) => [c.id, []]));
  inputs.forEach((n, idx) => {
    if (n.group && buckets.has(n.group)) buckets.get(n.group)!.push(n);
    else buckets.get(cols[idx % cols.length]!.id)!.push(n);
  });

  cols.forEach((g, ci) => {
    const x = ci * (colW + colGap);
    let y = 52;
    const members = buckets.get(g.id) ?? [];
    for (const m of members) {
      const sz = estimateNodeSize(m.kind ?? "sticky", m.label, m.subtext, colW - 36);
      const h = Math.max(76, Math.min(180, sz.h));
      nodes.push({
        localId: m.id,
        kind: m.kind ?? "sticky",
        text: m.label,
        subtext: m.subtext,
        x: x + 18,
        y,
        w: colW - 36,
        h,
        strokeColor: m.color ?? g.color,
        group: g.id
      });
      y += h + 18;
    }
    maxColH = Math.max(maxColH, y + 16);
  });

  cols.forEach((g, ci) => {
    frames.push({
      id: g.id,
      title: g.title,
      x: ci * (colW + colGap),
      y: 0,
      w: colW,
      h: maxColH,
      strokeColor: g.color
    });
  });

  return { nodes, edges: [], frames };
}

function computeAllBounds(
  nodes: SolvedDiagramNode[],
  frames: SolvedDiagramFrame[],
  edges: SolvedDiagramEdge[]
): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number, w = 0, h = 0) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const n of nodes) expand(n.x, n.y, n.w, n.h);
  for (const f of frames) expand(f.x, f.y, f.w, f.h);
  for (const e of edges) for (const p of e.points) expand(p.x, p.y);
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 300, h: 180 };
  return { x: minX, y: minY, w: Math.max(40, maxX - minX), h: Math.max(40, maxY - minY) };
}
