import { expect, it } from "vitest";
import { nextWorkspaceLens } from "./workspace-lens";

it("cycles through the lens buttons in order, leaving the board mode alone on All", () => {
  const study = nextWorkspaceLens("all");
  expect(study.id).toBe("study");
  expect(study.defaultMode).toBe("tutor");

  const design = nextWorkspaceLens(study.id);
  expect(design.id).toBe("design");
  expect(design.defaultMode).toBe("architect");

  const all = nextWorkspaceLens(design.id);
  expect(all.id).toBe("all");
  expect(all.defaultMode).toBeNull();
});
