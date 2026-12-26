<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/logo-wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/logo-wordmark.svg" />
    <img alt="Coframe — Realtime Voice AI Whiteboard" src="./apps/web/public/logo-wordmark.svg" width="340" />
  </picture>
</p>

<p align="center">
  <strong>An open-source, real-time voice AI whiteboard where AI joins as a live teammate and deep visual teacher.</strong><br />
  Use it directly as a zero-install website, self-host in one container, or run locally with Ollama &amp; offline voice.
</p>

<p align="center">
  <a href="./LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache--2.0-6E2517.svg" /></a>
  <a href="./.github/workflows/ci.yml"><img alt="CI" src="https://github.com/tarkven/coframe/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://nodejs.org/"><img alt="Node.js >= 22" src="https://img.shields.io/badge/Node.js-%3E%3D22-00696D.svg" /></a>
  <a href="https://modelcontextprotocol.io/"><img alt="MCP 2026-07-28" src="https://img.shields.io/badge/MCP-2026--07--28-1F6E43.svg" /></a>
</p>

<p align="center">
  <img alt="Coframe social preview card" src="./apps/web/public/og-image.png" width="760" />
</p>

Coframe lets teams, developers, students, and curious kids think visually out loud. Speak or type — Coframe answers with **both live voice and full scrollable captions**, draws crisp diagrams step-by-step with a **progressive pen-stroke cursor**, highlights and annotates your own sketches, and never overwrites locked human work.

---

## Highlights

- **Built for Teams, Students, Devs & Kids:** Switch between **Tutor**, **Architect**, **Facilitator**, **Co-Thinker**, and **Kids Explorer** modes (with warm analogies and interactive `"YOUR TURN · DOUBLE-CLICK"` quiz cards).
- **Rich Templates & Instant Diagrams:** Start from **Project Launch Roadmap**, **Team Workshop**, **System Design**, **Raft Consensus Study**, **Water Cycle Adventure**, **How Plants Make Food**, or **Fractions Pizza Party**. AI builds full `flowchart`, `architecture`, `pipeline`, `hierarchy`, `sequence`, `mindmap`, `timeline`, `comparison`, **`cycle`**, and **`kanban`** diagrams with evenly spread connector ports.
- **Real-Time Live Voice + Text:** Native streaming sessions via **Gemini Live 1** (`gemini-live-1`, default `Fola`), **Gemini Live Duplex 1** (`gemini-live-duplex-1`), **OpenAI Realtime 2.1 / Mini**, or any **open-source/local STT + LLM + TTS pipeline** (Ollama, llama.cpp, vLLM, Groq, OpenRouter, Whisper, Kokoro-82M, Piper).
- **4-Layer HiDPI Canvas2D Engine:** `rbush` spatial culling, dirty-flagged idle rendering, Sketchy (`roughjs`) & Crisp styles, `perfect-freehand` ink, **markdown `table`s**, **formatted `math` cards**, **syntax-highlighted `code_block`s**, **pinned element comments**, magnetic snap guides, align/distribute/group (`Ctrl+G`), cross-tab copy/paste, **Command Palette (`Ctrl+K`)**, interactive **Minimap**, **Auto-Tidy LR/TB** (`Ctrl+Shift+L`), and bidirectional **Sunlit Vellum / Dark / Paper / Blueprint** themes.
- **Talk-While-Drawing + Web Search + Reference Sources:** Non-blocking interleaved `ActionQueue`, built-in **free Web Search** (plus optional Tavily / Brave / Exa / Serper keys), and a **Sources** tab supporting PDF (including UTF-16BE), DOCX, Markdown, CSV, JSON, code, images, and SSRF-safe fetched URLs.
- **Read-Along Captions & Undo AI:** Click any linked caption to pan and spotlight the exact elements drawn during that sentence, and roll back the last AI turn in one click.
- **Zero-Install Web, Multiplayer & MCP `2026-07-28`:** Runs directly in the browser with `y-indexeddb` offline persistence — or connects to a single-port **Hocuspocus Yjs (`/collab`)** + Hono server with live collaborator cursors, Share links, SHA-256 hashed RBAC tokens, and Streamable HTTP `/mcp` / `coframe-mcp` stdio CLI.
- **Exports & Interop:** Export **2× PNG** (full board or selection), **theme-aware rich SVG**, **Printable PDF Study/Plan Sheet**, **Markdown/ADR + Mermaid**, and portable **`.wb` bundles (including Sources)** — plus import **`.wb`** and **`.excalidraw`** files.
- **Native Desktop Scaffold:** Tauri v2 wrapper in [`apps/desktop`](./apps/desktop) with custom icons, local runtime probing, and file bridge commands.

---

## Use Online (Zero-Install Website) & Deployment

Coframe works in **two deployment modes**:

### Option A — Hosted Zero-Install Static Website (Vercel / Cloudflare Pages / Netlify)
Users open your website and immediately draw, use templates, save boards offline in IndexedDB, import/export `.wb` & `.excalidraw`, and connect their own BYOK API keys directly from the browser — **no local install required**.

- **Build command:** `pnpm build`
- **Publish directory:** `apps/web/dist`
- SPA routing configs are already included ([`apps/web/public/_redirects`](./apps/web/public/_redirects) and [`apps/web/vercel.json`](./apps/web/vercel.json)).
- *Note:* Server-backed features (multiplayer Yjs `/collab`, `/mcp`, `/api/search`, `/api/sources/fetch`, server-brokered tokens) automatically activate when paired with Option B.

### Option B — Full-Stack Single-Port Self-Host (Docker / Fly / Render / Railway)
One Node 24 container serves the **web app**, **HTTP API**, **`/mcp`**, **SSE**, and **Yjs multiplayer WebSocket (`/collab`)** on a single port (`8787`):

```bash
cp .env.example .env   # Optional server-managed keys & COFRAME_REQUIRE_AUTH=true
docker compose up --build
```

Add `--profile local-voice` to also run the optional offline `faster-whisper` + `kokoro-onnx` sidecar (with streaming PCM16 TTS) on `:8090`:

```bash
docker compose --profile local-voice up --build
```

For public or shared deployments, set `COFRAME_REQUIRE_AUTH=true` and `COFRAME_ADMIN_KEY=<strong-random-secret>` in `.env`.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Web PWA & Desktop (@coframe/web + @coframe/desktop)"]
    UI["Coframe Studio UI\n(Dashboard · Palette · Minimap · Sources)"]
    CE["@coframe/canvas-engine\n(Canvas2D · Yjs · Rich Elements)"]
    AQ["@coframe/ai-core\n(ActionQueue · Audio · Sources)"]
    PR["@coframe/providers\n(Gemini Live · OpenAI · Modular)"]
  end

  subgraph Server["Single-Port Self-Host (@coframe/server :8787)"]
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
| `@coframe/schema` | Zod contracts for elements, comments, templates, authorship, RBAC, Action Protocol v1, scene graphs |
| `@coframe/layout-engine` | Relative placement, spiral collision avoidance, port spreading, LR/TB Auto-Tidy, 10 diagram layouts |
| `@coframe/canvas-engine` | 4-layer Canvas2D engine, `roughjs` + `perfect-freehand`, table/math/code renderers, SVG/PNG/PDF/`.wb` exporters, Excalidraw importer |
| `@coframe/ai-core` | Non-blocking interleaved `ActionQueue`, scene differ, tool declarations, Sources indexing/PDF extraction, WebAudio PCM scheduler |
| `@coframe/providers` | `GeminiLiveSession`, `OpenAIRealtimeSession`, `ModularPipelineSession`, `<wb-action>` stream parser |
| `@coframe/mode-packs` | `Tutor`, `Architect`, `Facilitator`, `Co-Thinker`, and `Kids Explorer` modes + 8 starter templates |
| `@coframe/platform` | `PlatformBridge` abstraction for Web storage/files vs. Desktop OS integration |
| `@coframe/mcp-server` | Stateless MCP `2026-07-28` JSON-RPC 2.0 handler + `coframe-mcp` stdio CLI |
| `@coframe/agent-sdk` | Lightweight TypeScript client SDK for external agents |
| `apps/server` | Single-port Hono API + Hocuspocus Yjs WS (`/collab`), auth, SSRF guards, hashed tokens, `/mcp`, OpenAPI |
| `apps/web` | Zero-install PWA React 19 + Vite flagship web app |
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

> **Tip:** Open **AI & Keys** on the Dashboard to save your `GEMINI_API_KEY` or `OPENAI_API_KEY` (stored locally in your browser in BYOK mode), configure an OpenAI-compatible local server (e.g., Ollama on `http://localhost:11434/v1`), or copy one-click **MCP** setup commands. You can also test speaker audio anytime with **Test Speaker** (zero API quota).

### Connect External Agents via MCP (`2026-07-28`)

From **Dashboard → MCP & Apps** or **Share**, mint a scoped room token (`viewer`, `commenter`, `drafter`, or `collaborator`) and copy the generated command:

```bash
# Claude Code
claude mcp add --transport http coframe http://localhost:8787/mcp --header "Authorization: Bearer <TOKEN>"

# Codex
codex mcp add coframe --url http://localhost:8787/mcp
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
| `Ctrl/Cmd + Shift + L` | Auto-Tidy layered flow layout (Undo-able) |
| `Ctrl/Cmd + Z` (`Shift`) | Undo / Redo |
| `?` | Toggle Keyboard Shortcuts modal |

---

## Verification & Quality

```bash
pnpm build       # Builds all 9 packages + server + web
pnpm typecheck   # Strict TypeScript checks across 12 workspace projects
pnpm test        # Vitest suite (8 suites, 37 tests)
```

---

## Security & Privacy

- Direct BYOK keys stay locally in your browser (`localStorage`) or OS vault on Desktop — never embedded in bundles or logged.
- Public self-hosts support `COFRAME_REQUIRE_AUTH=true`, `COFRAME_ADMIN_KEY`, SHA-256 hashed room tokens with TTL & revocation, `ALLOWED_ORIGINS` checks, and DNS + private-IP SSRF protection.
- See [`SECURITY.md`](./SECURITY.md) to report vulnerabilities.

## Contributing

Contributions are welcome! Read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) before opening a pull request.

## License

[Apache-2.0](./LICENSE)
