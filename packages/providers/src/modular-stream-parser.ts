import type { BoardAction } from "@coframe/schema";
import { BoardActionSchema } from "@coframe/schema";

export interface ParsedChunk {
  spokenText: string;
  actions: BoardAction[];
}

/**
 * Interleaved Streaming Action Parser for modular / open-source local LLMs (Ollama, llama.cpp, vLLM, etc.).
 * Splits streamed text tokens so spoken prose flows immediately to sentence-buffered TTS while
 * `<wb-action>{...}</wb-action>` blocks stream simultaneously into Coframe's ActionQueue.
 */
export class StreamingActionTagParser {
  private buffer = "";
  private readonly openTag = "<wb-action>";
  private readonly closeTag = "</wb-action>";

  push(chunk: string): ParsedChunk {
    this.buffer += chunk;
    let spokenText = "";
    const actions: BoardAction[] = [];

    while (this.buffer.length > 0) {
      const openIdx = this.buffer.indexOf(this.openTag);
      if (openIdx === -1) {
        // Hold back only a possible partial prefix of `<wb-action>`
        const keep = longestSuffixMatchingPrefix(this.buffer, this.openTag);
        spokenText += this.buffer.slice(0, this.buffer.length - keep);
        this.buffer = this.buffer.slice(this.buffer.length - keep);
        break;
      }

      spokenText += this.buffer.slice(0, openIdx);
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
        if (parsed.success) actions.push(parsed.data);
      } catch {
        // Ignore malformed partial action JSON without stalling speech
      }
    }

    return { spokenText, actions };
  }

  flush(): ParsedChunk {
    const out = this.buffer;
    this.buffer = "";
    // Drop unclosed action tag on stream end
    const idx = out.indexOf(this.openTag);
    return { spokenText: idx >= 0 ? out.slice(0, idx) : out, actions: [] };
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
