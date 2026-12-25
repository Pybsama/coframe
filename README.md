# Coframe

An open-source, real-time voice-driven AI whiteboard where AI joins as a live teammate and deep teacher — speaking, pointing, sketching incrementally, understanding messy drawings, and respecting human authorship.

**Apache-2.0 licensed.** Designed as a **flagship hosted Web App** (zero-setup direct launch), **self-hostable server**, **offline-first local canvas**, and upcoming **native Desktop App (Tauri v2)**.

## Architecture (M0–M2 Live)

- **`@coframe/schema`** — Zod single source of truth for board elements, authorship, RBAC/locked zones, Action Protocol v1, deictic context, and scene graphs.
- **`@coframe/platform`** — Clean `PlatformBridge` interface separating Web storage/file APIs from the upcoming Tauri v2 Desktop App (OS keychain, `.wb` associations, bundled MCP sidecar).
- **`@coframe/layout-engine`** — Semantic relative placement, spiral collision avoidance, smart obstacle-avoiding connector routing, and camera framing.
- **`@coframe/canvas-engine`** — 100% custom 4-layer HiDPI Canvas2D engine (`rbush` R-tree culling, `roughjs` seeded sketchy + crisp dual rendering, `perfect-freehand` ink, progressive AI stroke animator, ghost draft layer, ≤48 KiB JPEG snapshot compressor, Yjs + `y-indexeddb` persistence).
- **`@coframe/ai-core`** — Dual-lane interruptible `ActionQueue` (`turnEpoch` barge-in + pen interrupt), scene graph differ, tool declarations, mode system prompts, and 24 kHz PCM playback queue.
- **`@coframe/providers`** — **Gemini Live** (`gemini-live-1` & `gemini-live-duplex-1` on `v1beta`), **OpenAI Realtime** (`gpt-realtime-2.1` / `gpt-realtime-2.1-mini` WebRTC), and **StreamingActionTagParser** for modular open-source LLMs (Ollama / llama.cpp / vLLM).
- **`apps/server`** — Hono HTTP API (ephemeral WebRTC token brokers for Gemini & OpenAI, stateless Streamable HTTP `/mcp` foundation for MCP `2026-07-28`, OpenAPI 3.1) + Hocuspocus Yjs WebSocket sync server with SQLite persistence.
- **`apps/web`** — Flagship **Coframe Studio** React 19 + Vite UI designed in Google Stitch (`DESIGN.md`): sunlit vellum Pure Canvas (`Option A`) + on-demand collapsible Teammate Drawer (`Option C`), 3-row Rolling Captions, floating Ghost Proposal pills, Connect AI & Apps hub, and interactive zero-key Demo Sketch Turn.

## Quick Start

```bash
pnpm install
pnpm dev:web      # Flagship web app on http://localhost:5173 (works immediately with zero keys!)
```

To run the full stack with the ephemeral token broker, Hocuspocus multiplayer sync, and `/mcp` endpoint:

```bash
cp .env.example .env   # Optional: add GEMINI_API_KEY and/or OPENAI_API_KEY
pnpm build
pnpm dev               # Starts web (:5173), server + /mcp (:8787), and collab WS (:8788)
```

## Verify

```bash
pnpm build
pnpm typecheck
pnpm test
```

## Roadmap

- **M0–M2 (Current):** Monorepo, custom 4-layer Canvas2D + Yjs engine, semantic layout solver, ActionQueue barge-in, Gemini Live 1 & Duplex 1, OpenAI Realtime 2.1, Hono/Hocuspocus broker + `/mcp` foundation, flagship Coframe Studio web app.
- **M3:** Full modular open-source local voice pipeline (Silero VAD v5 WASM + Parakeet/Faster-Whisper + Ollama/llama.cpp + Kokoro-82M/Piper) + `docker-compose --profile local-voice`.
- **M4:** Mode Packs manifest system, nested sub-boards, interactive voice+stroke session replay & branching, `.wb` portable bundles.
- **M5:** Full `stdio` + Streamable HTTP MCP `2026-07-28` server (Claude Code, Codex, Cursor, Claude Web, Gemini Web, ChatGPT Web), outbound MCP client, Agent SDK, OAuth 2.1, team rooms & AI etiquette.
- **M6:** Native Desktop App (`apps/desktop`, Tauri v2), hosted cloud deployment manifests (Postgres + Redis + R2/S3), accessibility & frame-time benchmarks.
