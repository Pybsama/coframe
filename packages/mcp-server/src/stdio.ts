#!/usr/bin/env node
/**
 * Standalone stdio MCP CLI server (`inkpair-mcp`) for Claude Code, Codex CLI, Gemini CLI, Cursor & VS Code.
 * Relays JSON-RPC requests to the configured Inkpair Streamable HTTP `/mcp` endpoint.
 *
 * Env vars:
 *   INKPAIR_SERVER_URL  (default: http://localhost:8787)
 *   INKPAIR_ROOM_ID     (default: default-raft)
 *   INKPAIR_TOKEN       (optional bearer token)
 *   INKPAIR_AGENT_NAME  (default: External Agent)
 */
import readline from "node:readline";

const SERVER_URL = (process.env.INKPAIR_SERVER_URL ?? "http://localhost:8787").replace(/\/$/, "");
const ROOM_ID = process.env.INKPAIR_ROOM_ID ?? "main";
const TOKEN = process.env.INKPAIR_TOKEN ?? "";
const AGENT_NAME = process.env.INKPAIR_AGENT_NAME ?? "Claude Code";

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: { id?: string | number | null; method?: string };
  try {
    parsed = JSON.parse(trimmed) as { id?: string | number | null; method?: string };
  } catch {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"
    );
    return;
  }

  // Notifications have no id and expect no response
  if (parsed.method?.startsWith("notifications/") && parsed.id === undefined) {
    return;
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Inkpair-Room": ROOM_ID,
      "X-Inkpair-Agent-Name": AGENT_NAME
    };
    if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
    if (parsed.method) headers["Mcp-Method"] = parsed.method;

    const res = await fetch(`${SERVER_URL}/mcp`, {
      method: "POST",
      headers,
      body: trimmed
    });
    const text = await res.text();
    process.stdout.write(text.trim() + "\n");
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: parsed.id ?? null,
        error: { code: -32000, message: err instanceof Error ? err.message : "Bridge error" }
      }) + "\n"
    );
  }
});
