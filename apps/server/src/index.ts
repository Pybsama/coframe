import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { getRequestListener, serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { Server as HocuspocusServer } from "@hocuspocus/server";
import * as Y from "yjs";
import { INKPAIR_TOOL_DECLARATIONS, MODE_SYSTEM_PROMPTS } from "@inkpair/ai-core";
import { handleMcpRpc } from "@inkpair/mcp-server";
import { BoardActionSchema, RoomRoleSchema, type ModeId, type RoomRole } from "@inkpair/schema";
import { RoomHub } from "./room-hub.js";
import { fetchSafeUrlText, runWebSearch, validatePublicUrl, type SearchProviderId } from "./web-tools.js";

const PORT = Number(process.env.PORT ?? 8787);
const SINGLE_PORT_COLLAB = process.env.SINGLE_PORT_COLLAB !== "false";
const COLLAB_PORT = SINGLE_PORT_COLLAB ? PORT : Number(process.env.COLLAB_PORT ?? PORT + 1);
const REQUIRE_AUTH = process.env.INKPAIR_REQUIRE_AUTH === "true";
const ADMIN_KEY = process.env.INKPAIR_ADMIN_KEY?.trim() || "";
const ALLOW_LOCAL_MCP = process.env.INKPAIR_ALLOW_LOCAL_MCP === "true";
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://localhost:8787")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);

const hub = new RoomHub();
const app = new Hono();

function isAdminAuthorized(header: string | undefined, adminKey = ADMIN_KEY): boolean {
  if (!adminKey || !header) return false;
  const raw = header.replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(raw);
  const b = Buffer.from(adminKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function authorizeRoomAccess(
  bearer: string | undefined,
  roomId: string | undefined,
  minAccess: "read" | "write" | "admin",
  opts?: { requireAuth?: boolean; adminKey?: string; hub?: RoomHub }
): { ok: true; role: RoomRole; label: string; peerId: string } | { ok: false; status: 401 | 403; error: string } {
  const requireAuth = opts?.requireAuth ?? REQUIRE_AUTH;
  const adminKey = opts?.adminKey ?? ADMIN_KEY;
  const roomHub = opts?.hub ?? hub;
  if (isAdminAuthorized(bearer, adminKey)) {
    return { ok: true, role: "owner", label: "Server Admin", peerId: "admin" };
  }
  const tokenRec = roomHub.resolveToken(bearer);
  if (bearer && !tokenRec) {
    return { ok: false, status: 401, error: "Invalid or expired bearer token." };
  }
  if (tokenRec) {
    if (roomId && tokenRec.roomId !== roomId && tokenRec.roomId !== "*") {
      return { ok: false, status: 403, error: "Token is not scoped to this room." };
    }
    if (minAccess === "admin" && tokenRec.role !== "owner" && tokenRec.role !== "facilitator") {
      return { ok: false, status: 403, error: "Owner or facilitator token required." };
    }
    if (minAccess === "write" && tokenRec.role === "viewer") {
      return { ok: false, status: 403, error: "Viewer tokens are read-only." };
    }
    return {
      ok: true,
      role: tokenRec.role,
      label: tokenRec.label,
      peerId: `tok_${tokenRec.id}`
    };
  }
  if (requireAuth) {
    return { ok: false, status: 401, error: "Authentication required. Provide a valid Bearer token." };
  }
  return { ok: true, role: "collaborator", label: "Local Client", peerId: "local" };
}

function sanitizeRoomId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "main";
}

// Lightweight sliding-window per-IP rate limiter (180 req/min on API) with bounded eviction
const rateBuckets = new Map<string, number[]>();
let lastRateSweep = Date.now();
app.use("/api/*", async (c, next) => {
  if (c.req.path.endsWith("/events") || c.req.path === "/api/health") return next();
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  if (now - lastRateSweep > 60_000 || rateBuckets.size > 500) {
    lastRateSweep = now;
    for (const [k, stamps] of rateBuckets.entries()) {
      const alive = stamps.filter((t) => now - t < 60_000);
      if (alive.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, alive);
    }
  }
  const recent = (rateBuckets.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 180) {
    return c.json({ error: "Rate limit exceeded. Retry in a moment." }, 429);
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  return next();
});

app.use(
  "/api/*",
  cors({
    origin: (origin) => (ALLOWED_ORIGINS.has(origin) ? origin : ""),
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-Inkpair-Provider-Key",
      "X-Inkpair-Search-Key",
      "X-Inkpair-Search-Provider",
      "X-Inkpair-Room",
      "X-Inkpair-Agent-Name"
    ]
  })
);

app.use(
  "/mcp",
  cors({
    origin: (origin) => (ALLOWED_ORIGINS.has(origin) ? origin : ""),
    allowMethods: ["POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "X-Inkpair-Room", "X-Inkpair-Agent-Name", "Mcp-Method", "Mcp-Name"]
  })
);

app.get("/api/health", (c) =>
  c.json({
    ok: true,
    service: "inkpair-server",
    version: "0.2.0-alpha",
    collabPort: COLLAB_PORT,
    collabPath: SINGLE_PORT_COLLAB ? "/collab" : undefined,
    singlePortCollab: SINGLE_PORT_COLLAB,
    authRequired: REQUIRE_AUTH,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
    rooms: hub.listRooms().length,
    mcpSpec: "2026-07-28"
  })
);

// Room management & scoped bearer tokens (hashed on disk, TTL + revocation supported)
app.get("/api/rooms", (c) => {
  const auth = authorizeRoomAccess(c.req.header("Authorization"), undefined, "admin");
  if (!auth.ok && REQUIRE_AUTH) return c.json({ error: auth.error }, auth.status);
  return c.json({ rooms: hub.listRooms() });
});

app.post("/api/rooms", async (c) => {
  const auth = authorizeRoomAccess(c.req.header("Authorization"), undefined, "write");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as { id?: string; title?: string };
  const roomId = sanitizeRoomId(body.id || `room_${Math.random().toString(36).slice(2, 10)}`);
  const store = hub.getOrCreateRoom(roomId);
  if (body.title) store.updateMeta({ title: body.title });
  return c.json({ id: roomId, meta: store.getMeta() });
});

app.get("/api/rooms/:roomId/scene", async (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const auth = authorizeRoomAccess(c.req.header("Authorization"), roomId, "read");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const scene = await hub.getScene(roomId);
  return c.json(scene);
});

app.get("/api/rooms/:roomId/tokens", (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const auth = authorizeRoomAccess(c.req.header("Authorization"), roomId, "admin");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  return c.json({ tokens: hub.listTokens(roomId) });
});

app.post("/api/rooms/:roomId/tokens", async (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const auth = authorizeRoomAccess(c.req.header("Authorization"), roomId, "admin");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as { role?: RoomRole; label?: string; ttlHours?: number };
  const parsedRole = RoomRoleSchema.safeParse(body.role ?? "collaborator");
  const role: RoomRole = parsedRole.success ? parsedRole.data : "collaborator";
  const ttlMs =
    typeof body.ttlHours === "number" && Number.isFinite(body.ttlHours) && body.ttlHours > 0
      ? Math.min(24 * 365, body.ttlHours) * 3_600_000
      : undefined;
  const rec = hub.mintToken(roomId, role, body.label ?? "External Agent", { ttlMs });
  return c.json(rec);
});

app.delete("/api/rooms/:roomId/tokens/:tokenId", (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const auth = authorizeRoomAccess(c.req.header("Authorization"), roomId, "admin");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const revoked = hub.revokeToken(c.req.param("tokenId"), roomId);
  if (!revoked) return c.json({ error: "Token not found." }, 404);
  return c.json({ ok: true });
});

app.post("/api/rooms/:roomId/actions", async (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const auth = authorizeRoomAccess(c.req.header("Authorization"), roomId, "write");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const actorName = auth.label !== "Local Client" ? auth.label : (c.req.header("X-Inkpair-Agent-Name") ?? "API Agent");
  const body = (await c.req.json().catch(() => ({}))) as { actions?: unknown[]; actorName?: string };
  if (!Array.isArray(body.actions)) return c.json({ error: "actions array required" }, 400);

  const results = [];
  for (const raw of body.actions) {
    const parsed = BoardActionSchema.safeParse(raw);
    if (!parsed.success) {
      results.push({ ok: false, error: parsed.error.message });
      continue;
    }
    results.push(
      await hub.applyAction(roomId, parsed.data, {
        peerId: `api_${actorName.toLowerCase().replace(/\W+/g, "_")}`,
        name: body.actorName ?? actorName,
        role: auth.role
      })
    );
  }
  return c.json({ results });
});

// Live SSE stream so connected browser tabs watch MCP / Claude Code / Agent SDK actions animate live!
app.get("/api/rooms/:roomId/events", (c) => {
  const roomId = sanitizeRoomId(c.req.param("roomId"));
  const authHeader = c.req.header("Authorization") ?? (c.req.query("token") ? `Bearer ${c.req.query("token")}` : undefined);
  const auth = authorizeRoomAccess(authHeader, roomId, "read");
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  return streamSSE(c, async (stream) => {
    await stream.writeSSE({ event: "connected", data: JSON.stringify({ roomId, ts: Date.now() }) });
    const unsub = hub.subscribe(roomId, (ev) => {
      void stream.writeSSE({ event: "action", data: JSON.stringify(ev) });
    });
    const ping = setInterval(() => {
      void stream.writeSSE({ event: "ping", data: String(Date.now()) });
    }, 15_000);
    await new Promise<void>((resolve) => {
      c.req.raw.signal.addEventListener("abort", () => {
        clearInterval(ping);
        unsub();
        resolve();
      });
    });
  });
});

// Enforce room auth on billable/proxy routes when INKPAIR_REQUIRE_AUTH=true (or when a Bearer token is sent)
function checkProxyAuth(c: { req: { header: (name: string) => string | undefined } }) {
  return authorizeRoomAccess(c.req.header("Authorization"), undefined, "write");
}

// Web search endpoint: Free DuckDuckGo built-in by default, or optional paid keys (Tavily / Brave / Exa / Serper)
app.post("/api/search", async (c) => {
  const auth = checkProxyAuth(c);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => null)) as { query?: string; provider?: SearchProviderId; limit?: number } | null;
  if (!body?.query || typeof body.query !== "string") {
    return c.json({ error: "query string is required" }, 400);
  }
  const headerProvider = c.req.header("X-Inkpair-Search-Provider") as SearchProviderId | undefined;
  const rawProvider = headerProvider ?? body.provider ?? "free";
  const provider: SearchProviderId =
    rawProvider === "tavily" || rawProvider === "brave" || rawProvider === "exa" || rawProvider === "serper"
      ? rawProvider
      : "free";
  const envKey =
    provider === "tavily"
      ? process.env.TAVILY_API_KEY
      : provider === "brave"
        ? process.env.BRAVE_SEARCH_API_KEY
        : provider === "exa"
          ? process.env.EXA_API_KEY
          : provider === "serper"
            ? process.env.SERPER_API_KEY
            : undefined;
  const apiKey = c.req.header("X-Inkpair-Search-Key") || envKey;
  try {
    const out = await runWebSearch(body.query, provider, apiKey, Math.min(10, Math.max(1, body.limit ?? 6)));
    return c.json(out);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Search failed" }, 502);
  }
});

// Safe SSRF-guarded link fetcher for Sources panel
app.post("/api/sources/fetch", async (c) => {
  const auth = checkProxyAuth(c);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => null)) as { url?: string } | null;
  if (!body?.url || typeof body.url !== "string") {
    return c.json({ error: "url string is required" }, 400);
  }
  const result = await fetchSafeUrlText(body.url);
  if (!result.ok) {
    return c.json({ error: result.error }, 400);
  }
  return c.json(result);
});

// Outbound MCP Client proxy (connect GitHub, Linear, Notion, or opt-in local MCP HTTP servers into Inkpair)
app.post("/api/mcp-client/rpc", async (c) => {
  const auth = authorizeRoomAccess(c.req.header("Authorization"), undefined, "write");
  if (!auth.ok && REQUIRE_AUTH) return c.json({ error: auth.error }, auth.status);

  const body = (await c.req.json().catch(() => null)) as {
    serverUrl?: string;
    token?: string;
    method?: string;
    params?: Record<string, unknown>;
  } | null;
  if (!body?.serverUrl || !body.method) {
    return c.json({ error: "serverUrl and method are required" }, 400);
  }
  let targetUrl: URL;
  try {
    targetUrl = new URL(body.serverUrl.trim());
  } catch {
    return c.json({ error: "Invalid serverUrl." }, 400);
  }
  const host = targetUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isHttp = targetUrl.protocol === "http:" || targetUrl.protocol === "https:";
  const isLoopback = isHttp && (host === "localhost" || host === "127.0.0.1" || host === "::1");
  if (!(ALLOW_LOCAL_MCP && isLoopback)) {
    const check = await validatePublicUrl(body.serverUrl);
    if (!check.ok) {
      return c.json(
        { error: `Blocked outbound MCP URL: ${check.reason} (set INKPAIR_ALLOW_LOCAL_MCP=true for local MCP servers)` },
        400
      );
    }
    targetUrl = check.url;
  }
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (body.token) headers.Authorization = `Bearer ${body.token}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15_000);
    try {
      const res = await fetch(targetUrl.toString(), {
        method: "POST",
        redirect: "manual",
        headers,
        signal: ac.signal,
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: body.method, params: body.params ?? {} })
      });
      if (res.status >= 300 && res.status < 400) {
        return c.json({ error: "Outbound MCP server redirected; redirects are blocked for security." }, 400);
      }
      const text = await res.text();
      return c.text(text, res.status as 200);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Outbound MCP error" }, 502);
  }
});

// Ephemeral Gemini Live Interactions v1beta token broker (supports both AQ.Ab8... and AIza... keys via x-goog-api-key)
app.post("/api/live/gemini/session", async (c) => {
  const auth = checkProxyAuth(c);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as {
    model?: "gemini-live-1" | "gemini-live-duplex-1";
    modeId?: ModeId;
    voice?: string;
    language?: string;
    thinkingLevel?: "minimal" | "low" | "medium" | "high";
    systemInstruction?: string;
    outputModality?: "audio" | "text";
  };
  const apiKey = c.req.header("X-Inkpair-Provider-Key") || process.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ error: "GEMINI_API_KEY is not configured on this server." }, 400);

  const model = body.model === "gemini-live-duplex-1" ? "gemini-live-duplex-1" : "gemini-live-1";
  const thinkingLevel =
    model === "gemini-live-duplex-1" && body.thinkingLevel === "minimal"
      ? "medium"
      : body.thinkingLevel ?? (model === "gemini-live-duplex-1" ? "medium" : "low");
  const systemInstruction =
    typeof body.systemInstruction === "string" && body.systemInstruction.trim()
      ? body.systemInstruction.slice(0, 16_000)
      : MODE_SYSTEM_PROMPTS[body.modeId ?? "tutor"];

  const generationConfig: Record<string, unknown> = {
    thinking_level: thinkingLevel,
    speech_config: [{ voice: body.voice ?? "Fola", language: body.language ?? "en-US" }]
  };

  try {
    const createRes = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model,
        store: false,
        system_instruction: systemInstruction,
        tools: INKPAIR_TOOL_DECLARATIONS.map((t) => ({
          type: "function",
          name: t.name,
          description: t.description,
          parameters: t.parameters
        })),
        generation_config: generationConfig
      })
    });
    if (!createRes.ok) return c.json({ error: (await createRes.text()).slice(0, 400) }, 502);
    const interaction = (await createRes.json()) as { id: string };
    const cleanInteractionId = interaction.id.trim().replace(/^interactions\//, "");

    const tokenRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(cleanInteractionId)}/auth_tokens`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({})
      }
    );
    if (!tokenRes.ok) return c.json({ error: (await tokenRes.text()).slice(0, 400) }, 502);
    const token = (await tokenRes.json()) as { auth_token?: string };
    if (!token.auth_token) {
      return c.json({ error: "Gemini auth_tokens endpoint returned no auth_token." }, 502);
    }
    return c.json({ interactionId: cleanInteractionId, authToken: token.auth_token, model });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Failed to broker Gemini Live session" }, 502);
  }
});

// Optional server-assisted key check so AQ.Ab8... keys and CORS-restricted keys verify accurately
app.post("/api/live/gemini/verify", async (c) => {
  const auth = checkProxyAuth(c);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const apiKey = c.req.header("X-Inkpair-Provider-Key") || process.env.GEMINI_API_KEY;
  if (!apiKey) return c.json({ ok: false, message: "No Gemini API key provided." }, 400);
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey }
    });
    if (!res.ok) {
      return c.json({ ok: false, message: `Gemini rejected key (HTTP ${res.status}). Check AI Studio key permissions.` });
    }
    return c.json({ ok: true, message: "Gemini API key verified and ready for Gemini Live 1 & Duplex 1." });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : "Verification error" }, 502);
  }
});

// Ephemeral OpenAI Realtime secret broker
app.post("/api/live/openai/session", async (c) => {
  const auth = checkProxyAuth(c);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);
  const body = (await c.req.json().catch(() => ({}))) as {
    model?: "gpt-realtime-2.1" | "gpt-realtime-2.1-mini";
    voice?: string;
    modeId?: ModeId;
    systemInstruction?: string;
  };
  const apiKey = c.req.header("X-Inkpair-Provider-Key") || process.env.OPENAI_API_KEY;
  if (!apiKey) return c.json({ error: "OPENAI_API_KEY is not configured on this server." }, 400);

  const model = body.model === "gpt-realtime-2.1-mini" ? "gpt-realtime-2.1-mini" : "gpt-realtime-2.1";
  const instructions =
    typeof body.systemInstruction === "string" && body.systemInstruction.trim()
      ? body.systemInstruction.slice(0, 16_000)
      : MODE_SYSTEM_PROMPTS[body.modeId ?? "tutor"];

  try {
    const res = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        session: {
          type: "realtime",
          model,
          instructions,
          audio: { output: { voice: body.voice ?? "marin" } }
        }
      })
    });
    if (!res.ok) return c.json({ error: (await res.text()).slice(0, 400) }, 502);
    const data = (await res.json()) as { value?: string; client_secret?: { value: string } };
    return c.json({ ephemeralToken: data.value ?? data.client_secret?.value, model });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Failed to broker OpenAI Realtime session" }, 502);
  }
});

// Real stateless Streamable HTTP MCP 2026-07-28 endpoint wired directly to live RoomHub!
app.post("/mcp", async (c) => {
  const origin = c.req.header("Origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return c.json({ error: "Forbidden origin" }, 403);
  }
  const rpc = (await c.req.json().catch(() => null)) as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  } | null;
  if (!rpc || !rpc.method) {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } }, 400);
  }

  const bearer = c.req.header("Authorization");
  const tokenRec = hub.resolveToken(bearer);
  if (bearer && !tokenRec && !isAdminAuthorized(bearer)) {
    return c.json({ jsonrpc: "2.0", id: rpc.id ?? null, error: { code: -32001, message: "Invalid or expired bearer token" } }, 401);
  }
  if (REQUIRE_AUTH && !tokenRec && !isAdminAuthorized(bearer)) {
    return c.json({ jsonrpc: "2.0", id: rpc.id ?? null, error: { code: -32001, message: "Bearer token required" } }, 401);
  }
  const isAdmin = isAdminAuthorized(bearer);
  const roomId = sanitizeRoomId(tokenRec?.roomId && tokenRec.roomId !== "*" ? tokenRec.roomId : (c.req.header("X-Inkpair-Room") ?? "main"));
  const actorName = isAdmin ? "Server Admin" : (tokenRec?.label ?? c.req.header("X-Inkpair-Agent-Name") ?? "MCP Agent");
  const role: RoomRole = isAdmin ? "owner" : (tokenRec?.role ?? "collaborator");

  const response = await handleMcpRpc(rpc, hub, {
    roomId,
    peerId: `mcp_${actorName.toLowerCase().replace(/\W+/g, "_")}`,
    actorName,
    role
  });
  return c.json(response);
});

app.get("/openapi.json", (c) =>
  c.json({
    openapi: "3.1.0",
    info: { title: "Inkpair Whiteboard API", version: "0.2.0-alpha" },
    paths: {
      "/api/health": { get: { summary: "Health, single-port WS info, and configured providers" } },
      "/api/rooms": { get: { summary: "List rooms" }, post: { summary: "Create or fetch room" } },
      "/api/rooms/{roomId}/scene": { get: { summary: "Read semantic scene graph" } },
      "/api/rooms/{roomId}/actions": { post: { summary: "Dispatch live animated BoardActions" } },
      "/api/rooms/{roomId}/events": { get: { summary: "SSE live stream of room actions" } },
      "/api/rooms/{roomId}/tokens": {
        get: { summary: "List active room token metadata (masked)" },
        post: { summary: "Mint scoped RBAC agent token with optional TTL" }
      },
      "/api/rooms/{roomId}/tokens/{tokenId}": { delete: { summary: "Revoke a room token" } },
      "/api/search": { post: { summary: "Web search (free default + optional paid provider keys)" } },
      "/api/sources/fetch": { post: { summary: "SSRF-guarded URL text fetcher for Sources panel" } },
      "/api/live/gemini/session": { post: { summary: "Mint ephemeral Gemini Live WebRTC token" } },
      "/api/live/openai/session": { post: { summary: "Mint ephemeral OpenAI Realtime secret" } },
      "/mcp": { post: { summary: "Stateless Streamable HTTP MCP 2026-07-28 endpoint" } }
    }
  })
);

// Production single-container SPA static hosting (serves apps/web/dist if present)
const webDist = process.env.WEB_DIST_DIR ?? path.resolve(process.cwd(), "../web/dist");
if (fs.existsSync(webDist)) {
  app.use("/*", serveStatic({ root: webDist }));
  app.get("*", (c) => c.html(fs.readFileSync(path.join(webDist, "index.html"), "utf8")));
}

const honoRequestListener = getRequestListener(app.fetch);

// Single source of truth: Hocuspocus Yjs rooms load & persist directly through RoomHub (data/<roomId>.yjs)
// In default single-port mode, HTTP (/api, /mcp, SPA) and WebSocket (/collab) share PORT!
const collab = HocuspocusServer.configure({
  port: COLLAB_PORT,
  quiet: true,
  async onRequest({ request, response }) {
    if (!SINGLE_PORT_COLLAB) return;
    await honoRequestListener(request, response);
    // Reject empty error so Hocuspocus skips its default "OK" body (Hono already responded)
    return Promise.reject();
  },
  async onAuthenticate({ token, documentName, connection }) {
    const roomId = sanitizeRoomId(documentName);
    const bearer = token ? `Bearer ${token}` : undefined;
    const auth = authorizeRoomAccess(bearer, roomId, "read");
    if (!auth.ok) throw new Error(auth.error);
    if (auth.role === "viewer") {
      connection.readOnly = true;
    }
    return { role: auth.role, label: auth.label };
  },
  async onLoadDocument({ documentName, document }) {
    const bytes = hub.exportRoomBytes(sanitizeRoomId(documentName));
    if (bytes.byteLength > 0) {
      Y.applyUpdate(document, bytes);
    }
  },
  async onStoreDocument({ documentName, document }) {
    hub.mergeRoomBytes(sanitizeRoomId(documentName), Y.encodeStateAsUpdate(document));
  }
});

export { app };

const isMainModule =
  typeof process.argv[1] === "string" && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  if (SINGLE_PORT_COLLAB) {
    void collab.listen().then(() => {
      console.log(
        `[inkpair-server] HTTP + /mcp + SSE + Yjs WS (/collab) listening on http://localhost:${PORT}${REQUIRE_AUTH ? " [AUTH REQUIRED]" : ""}`
      );
    });
  } else {
    serve({ fetch: app.fetch, port: PORT }, () => {
      console.log(`[inkpair-server] HTTP + /mcp + SSE listening on http://localhost:${PORT}`);
    });
    void collab.listen().then(() => {
      console.log(`[inkpair-collab] Hocuspocus Yjs WS listening on ws://localhost:${COLLAB_PORT}`);
    });
  }
}
