# Contributing to Inkpair

Thanks for helping build an open-source, real-time voice AI whiteboard!

## Prerequisites

- **Node.js** `>= 22` (CI runs Node 24)
- **pnpm** `11.8.0` (`corepack enable`)
- Optional: **Python 3.12+** for `services/voice-local`, **Rust / Cargo** for `apps/desktop` (Tauri v2)

## Local Setup

```bash
pnpm install
pnpm build
pnpm dev
```

- Web UI: `http://localhost:5173`
- HTTP / SSE / `/mcp` / Yjs WebSocket (`/collab`): `http://localhost:8787` (`ws://localhost:8787/collab`)

## Verification Checklist

Before opening a pull request, make sure all checks pass:

```bash
pnpm build
pnpm typecheck
pnpm test
```

If you touch `services/voice-local/app.py`, also run:

```bash
python -m py_compile services/voice-local/app.py
```

## Architecture Conventions

- **Single source of truth:** Add or update element/action/protocol types in `packages/schema` first.
- **Keep core packages browser-safe:** Do not import Node-only APIs (`fs`, `crypto`) inside `@inkpair/schema`, `@inkpair/layout-engine`, `@inkpair/canvas-engine`, `@inkpair/ai-core`, or `@inkpair/providers`.
- **Respect human authorship & RBAC:** Never bypass `canRoleMutateElement` or locked zones when adding AI/MCP mutations.
- **No fake demos or hardcoded secrets:** Ship real working paths only. Never commit `.env`, `data/*.yjs`, or API keys.
- **Adding a Mode Pack:** Register it in `packages/mode-packs/src/index.ts` and `MODE_SYSTEM_PROMPTS` in `packages/ai-core/src/perception.ts`.
- **Adding a Live Provider:** Implement `LiveBoardSession` in `packages/providers/src/` and add unit tests covering event parsing and interruption handling.

## Commit Style

Use concise [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` new capability
- `fix:` bug fix
- `docs:` documentation updates
- `test:` tests only
- `refactor:` internal restructuring without behavior changes
- `ci:` workflow or build updates

## Pull Requests

Keep PRs focused, explain the user-visible impact, include screenshots or short recordings for canvas/UI changes, and note any new tests added.
