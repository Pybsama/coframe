<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/logo-wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/logo-wordmark.svg" />
    <img alt="Inkpair — Realtime Voice AI Whiteboard" src="./apps/web/public/logo-wordmark.svg" width="340" />
  </picture>
</p>

<p align="center">
  <strong>An open-source, real-time voice AI whiteboard where AI joins as a live teammate and deep visual teacher.</strong><br />
  Use it directly as a zero-install website, self-host in one container, or run locally with Ollama &amp; offline voice.
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-6E2517.svg" /></a>
  <a href="./.github/workflows/ci.yml"><img alt="CI" src="https://github.com/tarkven/inkpair/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://nodejs.org/"><img alt="Node.js >= 22" src="https://img.shields.io/badge/Node.js-%3E%3D22-00696D.svg" /></a>
  <a href="https://modelcontextprotocol.io/"><img alt="MCP 2026-07-28" src="https://img.shields.io/badge/MCP-2026--07--28-1F6E43.svg" /></a>
</p>

<p align="center">
  <img alt="Inkpair social preview card" src="./apps/web/public/og-image.png" width="760" />
</p>

Most AI tools dump walls of text or pop static boxes onto a screen. **Inkpair** puts an AI teammate right at an infinite whiteboard with a marker in hand: talk live or type, drop any PDF, notes, or code onto the canvas, and watch it **draw in causal story order while explaining simultaneously** — tracing every outline, writing every label, sketching SVGs stroke-by-stroke, circling bottlenecks in red pen, and never overwriting your locked human sketches.

---

## Try It in 5 Seconds (Zero API Key)

Open Inkpair and click **Watch Live Demo** on the Dashboard (or on any blank canvas) to watch a real choreographed walkthrough run directly through the live `ActionQueue` — naive architecture → red-pen bottleneck → draft Redis cache proposal → stroke-by-stroke SVG latency chart — with **zero API key required**.

---

## Why Inkpair?

### Human-Like Visual Thinking (Zero Spawning, Zero Snaps)
- **Simultaneous Draw & Explain (Voice + Text Parity):** Low-latency `minimal` thinking defaults, non-blocking voice tool execution, and instant geometry reservation so the AI explains *while* the pen draws on the board — no dead air and no stopping early after *"Let me explain…"*
- **Causal Story-Order Drawing:** Diagrams animate the way a real teacher or staff engineer draws — title first, then root node → connecting arrow → next node, wrapping completed clusters in frames last — with perimeter tracing, writing-phase cursor sweep, and smooth `MoveAnimation` glides instead of teleporting.
- **Stroke-by-Stroke SVG Illustrations:** Charts, physics/biology diagrams, Venn diagrams, and visual sketches are sanitized and drawn live polyline-by-polyline rather than fading in as static images.
- **Read-Along Captions & Undo AI:** Click any linked caption to pan and spotlight the exact elements drawn during that sentence, or roll back the last AI turn in one click without touching your own work.

### Built for Students & Teams
- **Workspace Lenses (`Study` / `Design` / `All`):** Clean top-bar lens switcher that adapts quick actions and teammate defaults without clutter. Power-user MCP & agent token plumbing stays neatly tucked behind **Developer & MCP Mode** in Settings.
- **Drop-Anything Front Door:** Drag and drop a PDF, Markdown chapter, notes, code file, or image directly onto the canvas — Inkpair ingests it into board sources and pops a 1-click banner: **Teach me visually** or **Critique this**. Drop a Mermaid flowchart (`.mmd` or `.mermaid`) to draw it as a draft you can accept or dismiss. The original file stays in board sources.
- **Point & Ask Deixis Pill:** Select any element(s) on the canvas to pop a floating pill right above your selection with **Explain**, **Quiz me** (Study) / **Critique** (Design), and an inline **Ask…** input.
- **1-Click Handoff Exports & Forkable Links:** Export a structured **Student Study Sheet (`.md`)**, **Architecture Decision Record (`ADR .md`)**, **2× PNG**, **theme-aware SVG**, **Printable PDF**, or portable **`.wb` bundle (with Sources)** — or copy a **Forkable Link (`?fork=1`)** so teammates or classmates can preview and clone your board in one click.

### Flexible AI, Multiplayer & Open Ecosystem
- **Bring Your Own Model (Cloud or 100% Local):** Native live streaming with **Gemini Live 1** (`gemini-live-1`), **Gemini Live Duplex 1**, **OpenAI Realtime 2.1 / Mini**, or any **OpenAI-compatible local/cloud stack** (Ollama, llama.cpp, vLLM, Groq, OpenRouter + Whisper / Kokoro-82M / Piper).
- **4-Layer HiDPI Canvas2D Engine:** `rbush` spatial culling, dirty-flagged idle rendering, Sketchy (`roughjs`) & Crisp styles, `perfect-freehand` ink, **markdown `table`s**, **formatted `math` cards**, **syntax-highlighted `code_block`s**, **pinned element comments**, magnetic snap guides, align/distribute/group (`Ctrl+G`), **Command Palette (`Ctrl+K`)**, interactive **Minimap**, **Auto-Tidy LR/TB** (`Ctrl+Shift+L`), `.excalidraw` import, and 4 bidirectional themes (**Sunlit Vellum**, **Dark**, **Paper**, **Blueprint**).
- **Zero-Install Web, Real-Time Multiplayer & MCP `2026-07-28`:** Runs offline in the browser with `y-indexeddb` — or self-host the single-port **Hocuspocus Yjs (`/collab`)** + Hono server with live collaborator cursors, SHA-256 hashed RBAC tokens, and Streamable HTTP `/mcp` + `inkpair-mcp` stdio CLI.

---

## Use Online (Zero-Install Website) & Deployment

Inkpair works in **two deployment modes**:

### Option A — Hosted Zero-Install Static Website (Vercel / Cloudflare Pages / Netlify)
Users open your website and immediately draw, run the zero-key live demo, drop files, save boards offline in IndexedDB, import/export `.wb` & `.excalidraw`, and connect their own BYOK API keys directly from the browser — **no local install required**.

- **Build command:** `pnpm build`
- **Publish directory:** `apps/web/dist`
- SPA routing configs are already included ([`apps/web/public/_redirects`](./apps/web/public/_redirects) and [`apps/web/vercel.json`](./apps/web/vercel.json)).
- *Note:* Server-backed features (multiplayer Yjs `/collab`, `/mcp`, `/api/search`, `/api/sources/fetch`, server-brokered tokens) automatically activate when paired with Option B.

### Option B — Full-Stack Single-Port Self-Host (Docker / Fly / Render / Railway)
One Node 24 container serves the **web app**, **HTTP API**, **`/mcp`**, **SSE**, and **Yjs multiplayer WebSocket (`/collab`)** on a single port (`8787`):

```bash
cp .env.example .env   # Optional server-managed keys & INKPAIR_REQUIRE_AUTH=true
docker compose up --build
```

Add `--profile local-voice` to also run the optional offline `faster-whisper` + `kokoro-onnx` sidecar (with streaming PCM16 TTS) on `:8090`:

```bash
docker compose --profile local-voice up --build
```

For public or shared deployments, set `INKPAIR_REQUIRE_AUTH=true` and `INKPAIR_ADMIN_KEY=<strong-random-secret>` in `.env`.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Web PWA & Desktop (@inkpair/web + @inkpair/desktop)"]
    UI["Inkpair Studio UI\n(Lens · Point & Ask · Drop Front Door · Demo)"]
    CE["@inkpair/canvas-engine\n(Canvas2D · Yjs · Animator · Exporters)"]
    AQ["@inkpair/ai-core\n(Causal ActionQueue · Audio · Sources)"]
    PR["@inkpair/providers\n(Gemini Live · OpenAI · Modular)"]
  end

  subgraph Server["Single-Port Self-Host (@inkpair/server :8787)"]
    API["Hono API\nToken Broker · /mcp · SSE · Static SPA"]
    WS["Hocuspocus Yjs (/collab)\nSync · Presence · onAuthenticate"]
    HUB["RoomHub\n(.yjs persistence · Hashed Tokens · RBAC)"]
  end

  UI --> CE
  AQ --> CE
  PR --> AQ
  CE <-->|"CRDT + Cursors"| WS
  WS <--> HUB
  API <--> HUB
  PR <-->|"WebRTC / WS"| API
```

### Workspace Packages

| Package | Responsibility |
| :--- | :--- |
| `@inkpair/schema` | Zod contracts for elements, comments, templates, authorship, RBAC, Action Protocol v1, scene graphs |
| `@inkpair/layout-engine` | Relative placement, spiral collision avoidance, port spreading, LR/TB Auto-Tidy, 10 diagram layouts |
| `@inkpair/canvas-engine` | 4-layer Canvas2D engine, perimeter + writing-phase animator, `MoveAnimation`, SVG/PNG/PDF/ADR/Study Sheet/`.wb` exporters, Excalidraw importer |
| `@inkpair/ai-core` | Causal story-order `ActionQueue`, SVG stroke sanitizer, board-first perception prompts, Sources PDF/file extraction, WebAudio PCM scheduler |
| `@inkpair/providers` | `GeminiLiveSession`, `OpenAIRealtimeSession`, `ModularPipelineSession`, `<wb-action>` stream parser |
| `@inkpair/mode-packs` | `Tutor`, `Architect`, `Facilitator`, `Co-Thinker`, and `Kids Explorer` modes + 10 starter templates |
| `@inkpair/platform` | `PlatformBridge` abstraction for Web storage/files vs. Desktop OS integration |
| `@inkpair/mcp-server` | Stateless MCP `2026-07-28` JSON-RPC 2.0 handler + `inkpair-mcp` stdio CLI |
| `@inkpair/agent-sdk` | Lightweight TypeScript client SDK for external agents |
| `apps/server` | Single-port Hono API + Hocuspocus Yjs WS (`/collab`), auth, SSRF guards, hashed tokens, `/mcp`, OpenAPI |
| `apps/web` | Zero-install PWA React 19 + Vite flagship studio app |
| `apps/desktop` | Tauri v2 desktop wrapper (icons, runtime probe, local bundle I/O) |
| `services/voice-local` | Optional offline FastAPI sidecar (`faster-whisper` STT + `kokoro-onnx` streaming TTS) |

---

## Local Development

```bash
pnpm install
pnpm build
pnpm dev
```

- **Web App:** `http://localhost:5173`
- **API / `/mcp` / SSE / Yjs WS (`/collab`):** `http://localhost:8787` (`GET /api/health`, `POST /mcp`, `GET /openapi.json`)

> **Tip:** Open **AI & Keys** on the Dashboard to save your `GEMINI_API_KEY` or `OPENAI_API_KEY` (stored locally in your browser in BYOK mode), configure an OpenAI-compatible local server (e.g., Ollama on `http://localhost:11434/v1`), or click **Watch Live Demo** with no key required.

### Connect External Agents via MCP (`2026-07-28`)

Enable **Developer & MCP Mode** in **Settings**, then open **MCP & Apps** or **Share** to mint a scoped room token (`viewer`, `commenter`, `drafter`, or `collaborator`) and copy the generated command:

```bash
# Claude Code
claude mcp add --transport http inkpair http://localhost:8787/mcp --header "Authorization: Bearer <TOKEN>"

# Codex
codex mcp add inkpair --url http://localhost:8787/mcp
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd + K` | Command palette (jump to anything) |
| `V` / `H` | Select / Pan hand |
| `P` / `M` / `L` | Pen / Highlighter / Laser pointer |
| `R` / `O` / `D` | Rectangle / Ellipse / Diamond |
| `S` / `A` / `T` / `F` | Sticky / Arrow / Text / Frame |
| `E` | Eraser |
| `Alt + drag` | Bypass magnetic alignment snap guides |
| `Double-click` | Edit node text or arrow label |
| `Ctrl/Cmd + G` (`Shift`) | Group / Ungroup selection |
| `Ctrl/Cmd + Shift + M` | Cycle workspace lens (Study → Design → All) |
| `Ctrl/Cmd + Shift + L` | Auto-Tidy layered flow layout (Undo-able) |
| `Ctrl/Cmd + Z` (`Shift`) | Undo / Redo |
| `?` | Toggle Keyboard Shortcuts modal |

---

## Verification & Quality

```bash
pnpm build       # Builds all 9 packages + server + web
pnpm typecheck   # Strict TypeScript checks across all workspace projects
pnpm test        # Vitest suite (8 suites, 40 tests)
```

---

## Security & Privacy

- Direct BYOK keys stay locally in your browser (`localStorage`) or OS vault on Desktop — never embedded in bundles or logged.
- Public self-hosts support `INKPAIR_REQUIRE_AUTH=true`, `INKPAIR_ADMIN_KEY`, SHA-256 hashed room tokens with TTL & revocation, `ALLOWED_ORIGINS` checks, and DNS + private-IP SSRF protection.
- See [`SECURITY.md`](./SECURITY.md) to report vulnerabilities.

## Contributing

Contributions are welcome! Read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) before opening a pull request.

## License

[Apache-2.0](./LICENSE)
