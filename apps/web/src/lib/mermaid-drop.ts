import { parseMermaidToActions } from "@inkpair/canvas-engine";

export async function droppedMermaidActions(file: File, sourceId: string) {
  if (!/\.(mmd|mermaid)$/i.test(file.name)) return [];
  // Source previews may be truncated or contain a placeholder for an empty file.
  // Use the original diagram and keep repeated node names local to this drop.
  return parseMermaidToActions(await file.text(), `mermaid_${sourceId}`);
}
