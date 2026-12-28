# Changelog

All notable changes to Inkpair are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.2.0-alpha] - 2026-12-28

### Changed
- **Project Rename & Version Alignment:** Renamed project from Coframe to **Inkpair** (`@inkpair/*`, `inkpair-mcp`, `INKPAIR_*` env vars, `InkpairBot/0.2`, `inkpair-ai` peer ID, wordmarks, and `og-image.png`) and aligned all package, server, desktop, and voice-local manifests to `0.2.0-alpha` (`0.2.0-alpha.0` in Cargo, `0.2.0a0` in PEP 440).
- **Voice & Text Mode Parity + Low-Latency Simultaneous Explaining:**
  - Defaulted `thinkingLevel` to `"minimal"` on Gemini Live 1 (keeping `"medium"` on Duplex 1) and enabled `NON_BLOCKING` voice tools for zero silent pause while sketching.
  - Fixed text-mode early-stop bug by using blocking tool calls + canonical `clientContent` turns with `turnComplete: true` and instant `drawing_live` tool-result nudges so the AI streams its full explanation simultaneously while the board animates.
  - Upgraded `buildInkpairSystemContext` and `MODULAR_PROTOCOL_APPENDIX` with board-first visual pedagogy and single-call visual batching.
  - Tightened stroke durations, cursor glide waits, and inter-stroke speech beat caps for brisk, responsive drawing without sacrificing stroke fidelity.

### Added
- **Human-Like Visual Thinking Engine:**
  - Perimeter stroke tracing followed by a writing-phase cursor sweep across text lines (`computeWritingTip`).
  - Smooth `MoveAnimation` element glides for `node_move` instead of instant coordinate snaps.
  - Stroke-by-stroke SVG illustration reveals (`extractSvgStrokePolylines` + `computeMultiPathTip`) so charts, diagrams, and sketches draw live polyline-by-polyline.
  - Causal story-order diagram choreography (`orderDiagramElementsForStory`: title → causal BFS nodes interleaved with edges → group frames last) with curved Bezier hand flight and lightweight speech-beat pacing.
- **Core Student & Team Loop:**
  - Floating **Point & Ask Deixis Pill** (`PointAskPill`) above selected elements with **Explain**, **Quiz me** (Study) / **Critique** (Design), and inline **Ask…**.
  - **Drop-Anything Front Door:** drag-and-drop PDF, Markdown, text, code, image, or Mermaid flowchart (`.mmd` / `.mermaid`) files directly onto the canvas for instant source ingestion, reviewable draft import, and a 1-click **Teach me visually** / **Critique this** action banner.
  - **1-Click Handoff Exporters:** `exportBoardAsStudySheet` (Student Study Sheet `.md`) and `exportBoardAsAdr` (Architecture Decision Record `.md`), plus lens-aware quick actions in the Teammate Drawer.
- **Distribution, Polish & Progressive Disclosure:**
  - **Zero-Key Live AI Demo** (`demo-script.ts`): 1-click **Watch Live Demo** on the Dashboard and empty canvas running a real choreographed walkthrough through `ActionQueue` with no API key required.
  - **Workspace Lens (`Study` / `Design` / `All`)** in the top bar (plus `Ctrl/Cmd + Shift + M` shortcut) and **Developer & MCP Mode** toggle.
  - **Quick Start Template Previews:** lightweight inline SVG previews on Dashboard template cards with Blueprint theme `--success` tokens.
  - **Forkable Share Links (`?fork=1`)** with a 1-click **Fork to My Boards** banner that clones shared boards into the user's own workspace.

## [0.1.0] - 2026-12-25

- Initial monorepo foundation: custom 4-layer Canvas2D + Yjs engine, layout engine, Gemini Live / OpenAI Realtime / modular providers, stateless MCP `2026-07-28` server, Hocuspocus collab server, Dashboard, Mode Packs, `.wb` / PNG / SVG / Markdown+Mermaid exports, Tauri v2 desktop scaffold, and `services/voice-local` sidecar.
