import type { BoardTheme } from "@coframe/schema";

export interface ThemePalette {
  bg: string;
  grid: string;
  gridStrong: string;
  ink: string;
  inkMuted: string;
  humanAccent: string;
  humanSoft: string;
  aiAccent: string;
  aiSoft: string;
  redPen: string;
  stickyFill: string;
  stickyStroke: string;
  cardFill: string;
  codeFill: string;
  frameFill: string;
  selection: string;
}

export const THEME_PALETTES: Record<BoardTheme, ThemePalette> = {
  vellum: {
    bg: "#FBF9F5",
    grid: "rgba(27, 28, 26, 0.065)",
    gridStrong: "rgba(27, 28, 26, 0.11)",
    ink: "#1B1C1A",
    inkMuted: "#55423F",
    humanAccent: "#6E2517",
    humanSoft: "#FFEDE9",
    aiAccent: "#00696D",
    aiSoft: "#E6F6F7",
    redPen: "#BA1A1A",
    stickyFill: "#FFF5DB",
    stickyStroke: "#D9B96B",
    cardFill: "#FFFFFF",
    codeFill: "#F5F3EF",
    frameFill: "rgba(239, 238, 234, 0.45)",
    selection: "#6E2517"
  },
  paper: {
    bg: "#FFFFFF",
    grid: "rgba(15, 23, 42, 0.06)",
    gridStrong: "rgba(15, 23, 42, 0.12)",
    ink: "#111827",
    inkMuted: "#4B5563",
    humanAccent: "#6E2517",
    humanSoft: "#FFF1EE",
    aiAccent: "#00696D",
    aiSoft: "#E6F6F7",
    redPen: "#BA1A1A",
    stickyFill: "#FEF3C7",
    stickyStroke: "#D97706",
    cardFill: "#FFFFFF",
    codeFill: "#F3F4F6",
    frameFill: "rgba(243, 244, 246, 0.55)",
    selection: "#00696D"
  },
  dark: {
    bg: "#161715",
    grid: "rgba(242, 240, 237, 0.065)",
    gridStrong: "rgba(242, 240, 237, 0.12)",
    ink: "#F2F0ED",
    inkMuted: "#B7ACA8",
    humanAccent: "#FFB4A5",
    humanSoft: "rgba(140, 59, 43, 0.28)",
    aiAccent: "#6AD5DA",
    aiSoft: "rgba(0, 105, 109, 0.28)",
    redPen: "#FF897D",
    stickyFill: "#3B311B",
    stickyStroke: "#9E7E36",
    cardFill: "#20221F",
    codeFill: "#1C1E1B",
    frameFill: "rgba(255, 255, 255, 0.03)",
    selection: "#6AD5DA"
  },
  blueprint: {
    bg: "#102A43",
    grid: "rgba(217, 236, 255, 0.09)",
    gridStrong: "rgba(217, 236, 255, 0.18)",
    ink: "#F0F4F8",
    inkMuted: "#9FB3C8",
    humanAccent: "#FFD08A",
    humanSoft: "rgba(255, 208, 138, 0.14)",
    aiAccent: "#7BE0D6",
    aiSoft: "rgba(123, 224, 214, 0.14)",
    redPen: "#FF8A80",
    stickyFill: "#243B53",
    stickyStroke: "#627D98",
    cardFill: "#163654",
    codeFill: "#0D2236",
    frameFill: "rgba(255, 255, 255, 0.04)",
    selection: "#7BE0D6"
  }
};
