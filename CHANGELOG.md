# Changelog

All notable changes to Coframe are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.0.0] - 2026-12-27

### Added
- **Human-Like Visual Thinking Engine (Zero Spawning & Zero Snaps):**
  - Perimeter stroke tracing followed by a writing-phase cursor sweep across text lines (`computeWritingTip`).
  - Smooth `MoveAnimation` element glides for `node_move` instead of instant coordinate snaps.
  - Stroke-by-stroke SVG illustration reveals (`extractSvgStrokePolylines` + `computeMultiPathTip`) so charts, diagrams, and sketches draw live polyline-by-polyline.
  - Causal story-order diagram choreography (`orderDiagramElementsForStory`: title → causal BFS nodes interleaved with edges → group frames last) with curved Bezier hand flight and lightweight speech-beat pacing.
- **Core Student & Team Loop:**
  - Floating **Point & Ask Deixis Pill** (`PointAskPill`) above selected elements with **Explain**, **Quiz me** (Study) / **Critique** (Design), and inline **Ask…**.
  - **Drop-Anything Front Door:** drag-and-drop PDF, Markdown, text, code, or image files directly onto the canvas for instant source ingestion and a 1-click **Teach me visually** / **Critique this** action banner.
  - **1-Click Handoff Exporters:** `exportBoardAsStudySheet` (Student Study Sheet `.md`) and `exportBoardAsAdr` (Architecture Decision Record `.md`), plus lens-aware quick actions in the Teammate Drawer.
- **Distribution, Polish & Progressive Disclosure:**
  - **Zero-Key Live AI Demo** (`demo-script.ts`): 1-click **Watch Live Demo** on the Dashboard and empty canvas running a real choreographed walkthrough through `ActionQueue` with no API key required.
  - **Workspace Lens (`Study` / `Design` / `All`)** in the top bar and **Developer & MCP Mode** toggle (hiding MCP/Connect Apps and Scoped Agent Token UI by default for a clean first-run experience).
  - **Forkable Share Links (`?fork=1`)** with a 1-click **Fork to My Boards** banner that clones shared boards into the user's own workspace.

### Changed
- **Voice & Text Mode Parity + Low-Latency Simultaneous Explaining:**
  - Defaulted `thinkingLevel` to `"minimal"` on Gemini Live 1 (keeping `"medium"` on Duplex 1) and enabled `NON_BLOCKING` voice tools for zero silent pause while sketching.
  - Fixed text-mode early-stop bug by using blocking tool calls + canonical `clientContent` turns with `turnComplete: true` and instant `drawing_live` tool-result nudges so the AI streams its full explanation simultaneously while the board animates.
  - Upgraded `buildCoframeSystemContext` and `MODULAR_PROTOCOL_APPENDIX` with board-first visual pedagogy and single-call visual batching.
  - Tightened stroke durations, cursor glide waits, and inter-stroke speech beat caps for brisk, responsive drawing without sacrificing stroke fidelity.

## [0.3.0] - 2026-12-26

### Added
- **Brand Identity & PWA Asset Suite:** Custom geometric Coframe drafting mark (`logo-mark.svg`, `favicon.svg`, `logo-wordmark.svg`, `logo-wordmark-dark.svg`), supersampled PNG icons (`180`, `192`, `512`, maskable `512`), multi-size `favicon.ico`, Tauri v2 desktop icons (`apps/desktop/src-tauri/icons/`), `og-image.png` (`1200×630`), `manifest.webmanifest`, `robots.txt`, and static-hosting SPA configs (`_redirects`, `vercel.json`).
- **Kids Explorer Mode & Rich Templates:** Added `explorer` (**Kids Explorer**) mode with warm, analogy-driven guidance and interactive `quiz_blank` ("YOUR TURN · DOUBLE-CLICK") cards, plus **Project Launch Roadmap**, **Water Cycle Adventure**, **How Plants Make Food**, and **Fractions Pizza Party** templates in a unified categorized catalog.
- **New Diagram Layouts & Port Spreading:** Added **`cycle`** (ring loops) and **`kanban`** (planning lanes) layouts to `diagram_create`, `direction: "LR" | "TB"` to Auto-Tidy (`board_tidy`), and `spreadEdgePorts` so fan-in/fan-out arrows space out cleanly.
- **Rich Elements (`table`, `math`, `code_block`):** Zero-dependency Canvas2D & SVG rendering for markdown tables (header tint, zebra rows), formatted Unicode math formulas (`∑ FORMULA`), syntax-highlighted code blocks, card elevation shadows, sticky-note corner folds, and comment-count badges.
- **Power-User Ergonomics:** **Command Palette** (`Ctrl/Cmd+K`), interactive click/drag **Minimap**, **Pinned Element Comments**, multi-select **Align / Distribute / Group / Ungroup** (`Ctrl/Cmd+G`), cross-tab system clipboard copy/paste with arrow remapping, **Selection PNG export**, **Print/PDF study & planning sheet**, **Excalidraw (`.excalidraw`) importer**, and optional `sources` inside `.wb` bundles.
- **Single-Port Self-Hosting & Security Hardening:** Multiplexed HTTP API, `/mcp`, SSE, static SPA, and Hocuspocus Yjs WebSocket (`/collab`) onto one port (`PORT=8787`), added `COFRAME_REQUIRE_AUTH` + `COFRAME_ADMIN_KEY`, SHA-256 hashed room tokens with TTL & revocation (`GET`/`DELETE`), SSRF protection on `/api/mcp-client/rpc`, and bounded rate-limit eviction.
- **Sources PDF Parser & Voice/Desktop Upgrades:** Enhanced pure-TS PDF extractor (`BT..ET`, octal escapes, kerning spaces, hex + UTF-16BE BOM), streaming sentence-chunked TTS (`/v1/audio/speech/stream`) with `ALLOWED_ORIGINS` + `VOICE_API_KEY` on `services/voice-local`, and live TCP local runtime probing + file commands in `apps/desktop/src-tauri/src/main.rs`.

### Changed
- Replaced plain text brand badges with the reusable `<BrandMark />` SVG component and updated HTML metadata with full Open Graph, Twitter Card, PWA, and light/dark `theme-color` tags.
- Rewrote `exportElementsAsSvg` for theme-aware backgrounds/text, diamonds, freehand paths, tables, formatted math, syntax-colored code, arrowheads, dashed strokes, multi-line labels, and XML/color sanitization.

### Removed
- Removed unused `ReplayMarkerSchema` from `@coframe/schema` and stale `"Docs & Replays"` copy from the System Design template.

## [0.2.0] - 2026-12-26

### Added
- **Auto-Tidy Layered Flow Layout** (`Ctrl+Shift+L`, bottom dock button, and `board_tidy` AI/MCP tool) using a zero-dependency topological DAG + barycenter crossing-reduction solver that preserves locked elements and re-routes connected arrows cleanly.
- **Read-Along Caption Links:** Clicking any AI caption linked to drawings smoothly pans the camera and pulses spotlight rings around the exact elements created during that moment.
- **Web Search (Free Default + Optional Paid Keys):** `web_search` tool backed by `POST /api/search` using free built-in DuckDuckGo search by default, with optional saved API key slots for **Tavily**, **Brave Search**, **Exa**, and **Serper** in **AI & Keys**.
- **Sources Panel (`Chat & Notes | Sources`):** Drop/upload PDF, DOCX, Markdown, Text, CSV, JSON, HTML, code files, and images, paste text snippets, or fetch public URLs (`POST /api/sources/fetch` with DNS + private-IP SSRF protection). Persisted per board in IndexedDB and exposed to every AI provider via `source_search` and a compact reference manifest.
- **Undo Last AI Turn (`Undo AI`):** One-click rollback of the most recent AI `turnEpoch` without affecting human-authored sketches.
- **Live Collaborator Presence & Share Modal:** Real-time remote human cursors via Hocuspocus Yjs Awareness, display names, peer counts, view-only share links (`?role=viewer`), and scoped agent token minting.
- **Image Upload Button** in the bottom dock (alongside drag-drop and paste).
- **One-Click Dark Mode** toggles in both the Dashboard sidebar and the board top bar, with **bidirectional** theme adaptation across all 4 themes (`vellum`, `paper`, `dark`, `blueprint`), luminance contrast safeguards, and live cursor accent re-theming.
- **Keyboard Shortcuts Modal (`?`)** and **Test Speaker** chime button (no API quota required).
- **React Error Boundary**, inline SVG favicon, `<meta>` tags, and Vite manual chunk splitting.
- **Full OSS Community Suite:** rewritten `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, GitHub Issue/PR templates, deterministic Dockerfile (`--frozen-lockfile`), and Compose healthchecks.

### Changed
- **Non-Blocking Interleaved Drawing (`ActionQueue`):** `node_create` and `edge_connect` reserve non-overlapping geometry and return `elementId` + `bounds` immediately while the pen animates asynchronously along `drawChain`, so the AI talks *alongside* its drawing instead of stalling silently.
- **Removed Replay & Presentation/Slides** and added dirty-flagged idle rendering to `CanvasEngine.loop()` to eliminate background Yjs delta serialization, `localStorage` thrashing, and idle 60fps canvas redraws.
- Replaced REST `gemini-4-hydrogen` text turns with persistent streaming live model sessions (`gemini-live-1`, `gemini-live-duplex-1`, `gpt-realtime-2.1` / `mini`, and modular local STT+LLM+TTS) supporting **both** voice and full scrollable captions when typing (without forcing mic prompts).
- Overhauled pen-drawing animations to progressive edge-by-edge perimeter traces with a luminous ink nib spark, tracked cursor tip, wash fill fade-in, typewriter text reveal, and 360° hand-swept highlight rings.
- Updated `PcmPlaybackQueue` to use the OS native `AudioContext` sample rate, synchronous gesture `unlock()`, URL-safe base64 decoding, WAV header stripping, odd-byte alignment, and an **Enable Audio** prompt when autoplay is blocked.
- Deduplicated SSE + Hocuspocus sync by propagating exact `createdElementId` values on broadcasts.

### Fixed
- Fixed Dark → Light theme reversal leaving dark-filled AI boxes (`#20221F`), dark unreadable text, and mismatched bright-cyan cursors (`#6AD5DA`) after switching back to Sunlit Vellum.
- Fixed truncated captions caused by `output.transcript.stop` overwriting accumulated text with trailing fragments.
- Fixed single-line header wrapping on `1440px` desktop widths and improved dark-mode contrast for cards and strokes.

## [0.1.0] - 2026-12-25

- Initial monorepo foundation: custom 4-layer Canvas2D + Yjs engine, layout engine, Gemini Live / OpenAI Realtime / modular providers, stateless MCP `2026-07-28` server, Hocuspocus collab server, Dashboard, Mode Packs, Replay & Fork, `.wb` / PNG / SVG / Markdown+Mermaid exports, Tauri v2 desktop scaffold, and `services/voice-local` sidecar.
