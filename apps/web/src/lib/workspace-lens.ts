export const WORKSPACE_LENSES = [
  { id: "study", label: "Study", defaultMode: "tutor" },
  { id: "design", label: "Design", defaultMode: "architect" },
  { id: "all", label: "All", defaultMode: null }
] as const;

export type WorkspaceLens = (typeof WORKSPACE_LENSES)[number];

export function nextWorkspaceLens(current: WorkspaceLens["id"]): WorkspaceLens {
  const index = WORKSPACE_LENSES.findIndex((lens) => lens.id === current);
  return WORKSPACE_LENSES[index + 1] ?? WORKSPACE_LENSES[0];
}
