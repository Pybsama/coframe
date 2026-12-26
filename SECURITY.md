# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues for security vulnerabilities. Report them privately through **GitHub Security Advisories** (or directly to the maintainers), including:

- Affected package/file and version
- Clear reproduction steps or proof-of-concept
- Potential impact and any suggested mitigation

We aim to acknowledge reports within 72 hours and coordinate fixes responsibly.

## Security Model

- **BYOK Keys:** In Direct BYOK web mode (including any zero-install static website deployment), keys stay locally in the user's browser (`localStorage`). In the native Desktop App (`apps/desktop`), keys are isolated behind the `PlatformBridge` secret vault for OS keychain storage. Coframe never ships hardcoded provider keys in client bundles.
- **Server-Brokered Sessions:** `/api/live/gemini/session` and `/api/live/openai/session` mint short-lived ephemeral WebRTC/WS tokens rather than returning long-lived server keys.
- **Room Authentication & Token Hygiene:** On shared or public servers, set `COFRAME_REQUIRE_AUTH=true` and `COFRAME_ADMIN_KEY`. Scoped room tokens (`viewer`, `commenter`, `drafter`, `collaborator`, `facilitator`, `owner`) are **SHA-256 hashed on disk** (`0o600`), support TTL expiration and `DELETE` revocation, and are enforced on REST routes, SSE, `/mcp`, and Hocuspocus Yjs WebSocket (`onAuthenticate`, with `readOnly = true` for `viewer` tokens).
- **MCP & Outbound SSRF Protection:** `POST /mcp` enforces `Origin` allowlist checks (`ALLOWED_ORIGINS`, returning HTTP `403` on untrusted origins), bounded sliding-window rate limits, and RBAC/locked-zone protections. Both `POST /api/sources/fetch` and `POST /api/mcp-client/rpc` validate target URLs via DNS + private/loopback IP blocking (`COFRAME_ALLOW_LOCAL_MCP=true` explicitly opts in localhost MCP servers).
- **SVG & Untrusted Board Content:** AI-generated SVG illustrations are sanitized before rendering, and SVG exports escape text/attributes and validate color values. Text inside sticky notes, sources, and imported `.wb` bundles is treated as untrusted data and isolated from privileged system instructions.
- **Local Voice Sidecar (`services/voice-local`):** Restricts CORS via `ALLOWED_ORIGINS` and supports optional bearer auth via `VOICE_API_KEY`.
- **Full-Duplex Privacy (`gemini-live-duplex-1`):** Continuous AV capture requires explicit user activation — Coframe never starts Duplex 1 in always-on mode, and disabling vision stops and removes video tracks.
