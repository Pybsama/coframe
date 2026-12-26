import type { BoardAction } from "@coframe/schema";
import { BoardActionSchema } from "@coframe/schema";

export interface ParsedChunk {
  spokenText: string;
  actions: BoardAction[];
  /** Ordered sequence of text/action beats preserving exact placement relative to spoken words. */
  beats: Array<{ kind: "text"; text: string } | { kind: "action"; action: BoardAction }>;
}

const ABBREVIATIONS = new Set([
  "e.g",
  "i.e",
  "etc",
  "vs",
  "dr",
  "mr",
  "mrs",
  "ms",
  "prof",
  "st",
  "jr",
  "sr",
  "u.s",
  "u.k",
  "fig",
  "no",
  "approx",
  "cf"
]);

/**
 * Strips stray Markdown tokens before sending prose to Text-to-Speech so voices never read
 * "asterisk asterisk" or raw code fences aloud.
 */
export function sanitizeForTts(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~#]+/g, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Abbreviation- and version-safe sentence splitter for natural streaming TTS prosody.
 * Never splits on `e.g.`, `i.e.`, `Dr.`, `v1.2`, `3.14`, `Node.js`, or ellipses mid-thought.
 */
export function splitSpeakableSentences(buffer: string): { sentences: string[]; remainder: string } {
  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < buffer.length; i++) {
    const ch = buffer[i]!;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;

    // Require whitespace (or newline) immediately after punctuation before ending a sentence
    const next = buffer[i + 1];
    if (next === undefined || !/\s/.test(next)) continue;

    // Ignore ellipses (`...`) and decimal/version tails
    if (ch === ".") {
      if (buffer[i - 1] === "." || buffer[i + 1] === ".") continue;
      const before = buffer.slice(start, i);
      const tokenMatch = before.match(/([A-Za-z0-9.]+)$/);
      const token = (tokenMatch?.[1] ?? "").toLowerCase();
      if (ABBREVIATIONS.has(token)) continue;
      // Single-letter initials like "A. Smith"
      if (/^[a-z]$/.test(token)) continue;
      // Dotted tech names ending before space (rare) or digits like "v1.2"
      if (/\d\.\d+$/.test(token)) continue;
    }

    const candidate = buffer.slice(start, i + 1).trim();
    if (candidate.length > 0) {
      sentences.push(candidate);
      start = i + 1;
      while (start < buffer.length && /\s/.test(buffer[start]!)) start++;
      i = start - 1;
    }
  }

  return { sentences, remainder: buffer.slice(start) };
}

/**
 * Interleaved Streaming Action Parser for modular / open-source local LLMs (Ollama, llama.cpp, vLLM, etc.).
 * Splits streamed text tokens so spoken prose flows immediately to sentence-buffered TTS while
 * `<wb-action>{...}</wb-action>` blocks preserve exact beat ordering alongside speech.
 */
export class StreamingActionTagParser {
  private buffer = "";
  private readonly openTag = "<wb-action>";
  private readonly closeTag = "</wb-action>";

  push(chunk: string): ParsedChunk {
    this.buffer += chunk;
    let spokenText = "";
    const actions: BoardAction[] = [];
    const beats: ParsedChunk["beats"] = [];

    while (this.buffer.length > 0) {
      const openIdx = this.buffer.indexOf(this.openTag);
      if (openIdx === -1) {
        // Hold back only a possible partial prefix of `<wb-action>`
        const keep = longestSuffixMatchingPrefix(this.buffer, this.openTag);
        const textSlice = this.buffer.slice(0, this.buffer.length - keep);
        if (textSlice) {
          spokenText += textSlice;
          beats.push({ kind: "text", text: textSlice });
        }
        this.buffer = this.buffer.slice(this.buffer.length - keep);
        break;
      }

      const before = this.buffer.slice(0, openIdx);
      if (before) {
        spokenText += before;
        beats.push({ kind: "text", text: before });
      }
      const closeIdx = this.buffer.indexOf(this.closeTag, openIdx + this.openTag.length);
      if (closeIdx === -1) {
        // Wait for closing tag to arrive in subsequent chunk
        this.buffer = this.buffer.slice(openIdx);
        break;
      }

      const rawJson = this.buffer.slice(openIdx + this.openTag.length, closeIdx).trim();
      this.buffer = this.buffer.slice(closeIdx + this.closeTag.length);
      try {
        const parsed = BoardActionSchema.safeParse(JSON.parse(rawJson));
        if (parsed.success) {
          actions.push(parsed.data);
          beats.push({ kind: "action", action: parsed.data });
        }
      } catch {
        // Ignore malformed partial action JSON without stalling speech
      }
    }

    return { spokenText, actions, beats };
  }

  flush(): ParsedChunk {
    const out = this.buffer;
    this.buffer = "";
    // Drop unclosed action tag on stream end
    const idx = out.indexOf(this.openTag);
    const spokenText = idx >= 0 ? out.slice(0, idx) : out;
    return {
      spokenText,
      actions: [],
      beats: spokenText ? [{ kind: "text", text: spokenText }] : []
    };
  }
}

function longestSuffixMatchingPrefix(text: string, prefix: string): number {
  const maxCheck = Math.min(text.length, prefix.length - 1);
  for (let len = maxCheck; len > 0; len--) {
    if (prefix.startsWith(text.slice(text.length - len))) {
      return len;
    }
  }
  return 0;
}
