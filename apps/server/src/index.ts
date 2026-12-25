import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { Server as HocuspocusServer } from "@hocuspocus/server";
import * as Y from "yjs";
import { COFRAME_TOOL_DECLARATIONS, MODE_SYSTEM_PROMPTS } from "@coframe/ai-core";
import { handleMcpRpc } from "@coframe/mcp-server";
import { BoardActionSchema, type ModeId, type RoomRole } from "@coframe/schema";
import { RoomHub } from "./room-hub.js";

const PORT = Number(process.env.PORT ?? 8787);
const COLLAB_PORT = Number(process.env.COLLAB_PORT ?? PORT + 1);
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://localhost:8787")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);

const hub = new RoomHub();
const app = new Hono();

// Lightweight sliding-window per-IP rate limiter (180 req/min on API, skips SSE streams)
const rateBuckets = new Map<string, number[]>();
app.use("/api/*", async (c, next) => {
  if (c.req.path.endsWith("/events") || c.req.path === "/api/health") return next();
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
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
    allowHeaders: ["Content-Type", "Authorization", "X-Coframe-Provider-Key", "X-Coframe-Room", "X-Coframe-Agent-Name"]
  })
);

app.use(
  "/mcp",
  cors({
    origin: (origin) => (ALLOWED_ORIGINS.has(origin) ? origin : ""),
    allowMethods: ["POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "X-Coframe-Room", "X-Coframe-Agent-Name", "Mcp-Method", "Mcp-Name"]
  })
);

app.get("/api/health", (c) =>
  c.json({
    ok: true,
    service: "coframe-server",
    version: "0.1.0",
    collabPort: COLLAB_PORT,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
    rooms: hub.listRooms().length,
    mcpSpec: "2026-07-28"
  })
);

// Room management & scoped bearer tokens
app.get("/api/rooms", (c) => c.json({ rooms: hub.listRooms() }));

app.post("/api/rooms", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: string; title?: string };
  const roomId = body.id || `room_${Math.random().toString(36).slice(2, 10)}`;
  const store = hub.getOrCreateRoom(roomId);
  if (body.title) store.updateMeta({ title: body.title });
  return c.json({ id: roomId, meta: store.getMeta() });
});

app.get("/api/rooms/:roomId/scene", async (c) => {
  const scene = await hub.getScene(c.req.param("roomId"));
  return c.json(scene);
});

app.post("/api/rooms/:roomId/tokens", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { role?: RoomRole; label?: string };
  const role: RoomRole = body.role ?? "collaborator";
  const rec = hub.mintToken(c.req.param("roomId"), role, body.label ?? "External Agent");
  return c.json(rec);
});

app.post("/api/rooms/:roomId/actions", async (c) => {
  const roomId = c.req.param("roomId");
  const auth = hub.resolveToken(c.req.header("Authorization"));
  const role: RoomRole = auth ? auth.role : "collaborator";
  const actorName = auth?.label ?? c.req.header("X-Coframe-Agent-Name") ?? "API Agent";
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
        role
      })
    );
  }
  return c.json({ results });
});

// Live SSE stream so connected browser tabs watch MCP / Claude Code / Agent SDK actions animate live!
app.get("/api/rooms/:roomId/events", (c) => {
  const roomId = c.req.param("roomId");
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

// Outbound MCP Client proxy (connect GitHub, Linear, Notion, or local MCP HTTP servers into Coframe)
app.post("/api/mcp-client/rpc", async (c) => {
  const body = (await c.req.json().catch(() => null)) as {
    serverUrl?: string;
    token?: string;
    method?: string;
    params?: Record<string, unknown>;
  } | null;
  if (!body?.serverUrl || !body.method) {
    return c.json({ error: "serverUrl and method are required" }, 400);
  }
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (body.token) headers.Authorization = `Bearer ${body.token}`;
    const res = await fetch(body.serverUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: body.method, params: body.params ?? {} })
    });
    const text = await res.text();
    return c.text(text, res.status as 200);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Outbound MCP error" }, 502);
  }
});

// Ephemeral Gemini Live Interactions v1beta token broker (supports both AQ.Ab8... and AIza... keys via x-goog-api-key)
app.post("/api/live/gemini/session", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    model?: "gemini-live-1" | "gemini-live-duplex-1";
    modeId?: ModeId;
    voice?: string;
    language?: string;
    thinkingLevel?: "minimal" | "low" | "medium" | "high";
    systemInstruction?: string;
    outputModality?: "audio" | "text";
  };
  const apiKey = c.req.header("X-Coframe-Provider-Key") || process.env.GEMINI_API_KEY;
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
        tools: COFRAME_TOOL_DECLARATIONS.map((t) => ({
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

    const tokenRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interaction.id)}/auth_tokens`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({})
      }
    );
    if (!tokenRes.ok) return c.json({ error: (await tokenRes.text()).slice(0, 400) }, 502);
    const token = (await tokenRes.json()) as { auth_token: string };
    return c.json({ interactionId: interaction.id, authToken: token.auth_token, model });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Failed to broker Gemini Live session" }, 502);
  }
});

// Optional server-assisted key check so AQ.Ab8... keys and CORS-restricted keys verify accurately
app.post("/api/live/gemini/verify", async (c) => {
  const apiKey = c.req.header("X-Coframe-Provider-Key") || process.env.GEMINI_API_KEY;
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
  const body = (await c.req.json().catch(() => ({}))) as {
    model?: "gpt-realtime-2.1" | "gpt-realtime-2.1-mini";
    voice?: string;
    modeId?: ModeId;
    systemInstruction?: string;
  };
  const apiKey = c.req.header("X-Coframe-Provider-Key") || process.env.OPENAI_API_KEY;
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

  const tokenRec = hub.resolveToken(c.req.header("Authorization"));
  const roomId = tokenRec?.roomId ?? c.req.header("X-Coframe-Room") ?? "main";
  const actorName = tokenRec?.label ?? c.req.header("X-Coframe-Agent-Name") ?? "MCP Agent";
  const role: RoomRole = tokenRec?.role ?? "collaborator";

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
    info: { title: "Coframe Whiteboard API", version: "0.1.0" },
    paths: {
      "/api/health": { get: { summary: "Health and configured providers" } },
      "/api/rooms": { get: { summary: "List rooms" }, post: { summary: "Create or fetch room" } },
      "/api/rooms/{roomId}/scene": { get: { summary: "Read semantic scene graph" } },
      "/api/rooms/{roomId}/actions": { post: { summary: "Dispatch live animated BoardActions" } },
      "/api/rooms/{roomId}/events": { get: { summary: "SSE live stream of room actions" } },
      "/api/rooms/{roomId}/tokens": { post: { summary: "Mint scoped RBAC agent token" } },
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

// Single source of truth: Hocuspocus Yjs rooms load & persist directly through RoomHub (data/<roomId>.yjs)
const collab = HocuspocusServer.configure({
  port: COLLAB_PORT,
  async onLoadDocument({ documentName, document }) {
    const bytes = hub.exportRoomBytes(documentName);
    if (bytes.byteLength > 0) {
      Y.applyUpdate(document, bytes);
    }
  },
  async onStoreDocument({ documentName, document }) {
    hub.mergeRoomBytes(documentName, Y.encodeStateAsUpdate(document));
  }
});

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`[coframe-server] HTTP + /mcp + SSE listening on http://localhost:${PORT}`);
});
void collab.listen().then(() => {
  console.log(`[coframe-collab] Hocuspocus Yjs WS listening on ws://localhost:${COLLAB_PORT}`);
});
