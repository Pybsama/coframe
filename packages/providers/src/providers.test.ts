import { describe, expect, it } from "vitest";
import {
  buildGeminiWebRtcRequests,
  describeGeminiCloseCode,
  normalizeInteractionId,
  parseBidiServerMessage,
  parseLiveInteractionEvent,
  type BidiParseState,
  type PendingStepFunctionCall
} from "./gemini-live.js";
import { StreamingActionTagParser, sanitizeForTts, splitSpeakableSentences } from "./modular-stream-parser.js";

describe("@coframe/providers StreamingActionTagParser", () => {
  it("streams prose immediately while buffering split <wb-action> tags across tokens and preserving beat order", () => {
    const parser = new StreamingActionTagParser();
    const r1 = parser.push("First let's draw <wb-");
    expect(r1.spokenText).toBe("First let's draw ");
    expect(r1.actions).toEqual([]);

    const r2 = parser.push('action>{"type":"node.create","text":"Leader"}</wb-action> right here.');
    expect(r2.spokenText).toBe(" right here.");
    expect(r2.actions.length).toBe(1);
    expect(r2.actions[0]).toMatchObject({ type: "node.create", text: "Leader" });
    expect(r2.beats).toEqual([
      { kind: "action", action: expect.objectContaining({ type: "node.create", text: "Leader" }) },
      { kind: "text", text: " right here." }
    ]);

    const end = parser.flush();
    expect(end.spokenText).toBe("");
  });

  it("splits speakable sentences without breaking on abbreviations, decimals, or versions and strips markdown", () => {
    const res = splitSpeakableSentences("Use e.g. Redis v1.2 or 3.14 ms latency... Wait! Is Node.js ready? Next step");
    expect(res.sentences).toEqual([
      "Use e.g. Redis v1.2 or 3.14 ms latency... Wait!",
      "Is Node.js ready?"
    ]);
    expect(res.remainder).toBe("Next step");

    expect(sanitizeForTts("Look at **Cache** and `node_1` in [docs](https://example.com).")).toBe(
      "Look at Cache and node1 in docs."
    );
  });
});

describe("@coframe/providers Gemini Live parsers", () => {
  it("handles Bidi setupComplete, streaming TEXT parts, function calls, and thinking IDLE gate", () => {
    const state: BidiParseState = {
      modelTranscriptId: "m_1",
      userTranscriptId: "u_1",
      modelBuffer: "",
      userBuffer: "",
      sawAudioModality: false
    };

    const setup = parseBidiServerMessage({ setupComplete: {} }, state, 10);
    expect(setup.setupComplete).toBe(true);

    const thoughtPart = parseBidiServerMessage(
      { serverContent: { modelTurn: { parts: [{ text: "internal", thought: true }, { text: "Hello " }] } } },
      state,
      20
    );
    expect(thoughtPart.events).toEqual([
      {
        type: "transcript",
        entry: { transcriptId: "m_1", source: "model", text: "Hello ", isFinal: false, updatedAt: 20 }
      }
    ]);

    // Under thinking mode, intermediate turnComplete MUST NOT emit idle until interactionStatus === "IDLE"
    const intermediate = parseBidiServerMessage(
      {
        serverContent: {
          turnComplete: true,
          interactionStatus: "IN_PROGRESS",
          modelTurn: { parts: [{ text: "board!" }] }
        }
      },
      state,
      30
    );
    expect(intermediate.events.some((e) => e.type === "status" && e.status === "idle")).toBe(false);
    expect(intermediate.events.some((e) => e.type === "status" && e.status === "in_progress")).toBe(true);

    const idle = parseBidiServerMessage(
      {
        serverContent: { interactionStatus: "IDLE" },
        toolCall: { functionCalls: [{ id: "fc_1", name: "node_create", args: { text: "Gateway" } }] }
      },
      state,
      40
    );
    expect(idle.events[0]).toMatchObject({ type: "function_call", callId: "fc_1", name: "node_create" });
    expect(idle.events[1]).toMatchObject({ type: "status", status: "idle" });
  });

  it("handles Live Interactions ready, transcript accumulation, interruption, and close-code diagnostics", () => {
    const bufs = new Map<string, string>();
    const created = parseLiveInteractionEvent({ event_type: "interaction.created", id: "ix_1" }, bufs, 1);
    expect(created.ready).toBe(true);
    expect(created.interactionId).toBe("ix_1");

    parseLiveInteractionEvent(
      { event_type: "output.transcript.delta", transcript_id: "t1", source: "model", text: "Let's sketch " },
      bufs,
      2
    );
    const finalEv = parseLiveInteractionEvent(
      {
        event_type: "output.transcript.stop",
        transcript_id: "t1",
        source: "model",
        transcription_type: "final",
        text: "Let's sketch a queue."
      },
      bufs,
      3
    );
    expect(finalEv.events[0]).toMatchObject({
      type: "transcript",
      entry: { text: "Let's sketch a queue.", isFinal: true }
    });
    expect(bufs.size).toBe(0);

    // Regression: when output.transcript.stop carries only a tail fragment (like "out first."),
    // it MUST append onto earlier deltas instead of replacing the entire sentence!
    parseLiveInteractionEvent(
      { event_type: "output.transcript.delta", transcript_id: "t2", source: "model", text: "Randomized timers time" },
      bufs,
      4
    );
    const tailEv = parseLiveInteractionEvent(
      { event_type: "output.transcript.stop", transcript_id: "t2", source: "model", text: "out first." },
      bufs,
      5
    );
    expect(tailEv.events[0]).toMatchObject({
      type: "transcript",
      entry: { text: "Randomized timers time out first.", isFinal: true }
    });

    const intr = parseLiveInteractionEvent({ event_type: "output.interrupted" }, bufs, 6);
    expect(intr.events).toEqual([{ type: "interrupted" }]);

    expect(describeGeminiCloseCode(1007)).toContain("1007");
    expect(describeGeminiCloseCode(1008)).toContain("API key");
  });

  it("never sends OAuth Bearer headers on Gemini WebRTC SDP exchange and normalizes interaction IDs", () => {
    expect(normalizeInteractionId("interactions/ix_abc123")).toBe("ix_abc123");
    expect(normalizeInteractionId("ix_abc123")).toBe("ix_abc123");

    const reqs = buildGeminiWebRtcRequests("interactions/ix_abc", "auth_tokens/tok_1");
    expect(reqs.length).toBe(3);
    expect(reqs[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions/ix_abc:webrtc");
    expect(reqs[0]!.headers["x-goog-api-key"]).toBe("auth_tokens/tok_1");
    expect(reqs[1]!.headers.Authorization).toBe("Token auth_tokens/tok_1");
    expect(reqs[2]!.url).toContain("access_token=auth_tokens%2Ftok_1");
    for (const r of reqs) {
      expect(r.headers.Authorization ?? "").not.toMatch(/^Bearer\s/i);
    }
  });

  it("finalizes and clears step.delta buffers on step.stop and idle status updates", () => {
    const bufs = new Map<string, string>();
    const d1 = parseLiveInteractionEvent(
      { event_type: "step.delta", step_id: "st_1", delta: { type: "text", text: "Hello " } },
      bufs,
      10
    );
    expect(d1.events[0]).toMatchObject({ type: "transcript", entry: { text: "Hello ", isFinal: false } });
    const d2 = parseLiveInteractionEvent(
      { event_type: "step.delta", step_id: "st_1", delta: { type: "text", text: "world!" } },
      bufs,
      11
    );
    expect(d2.events[0]).toMatchObject({ type: "transcript", entry: { text: "Hello world!", isFinal: false } });
    const stop = parseLiveInteractionEvent({ event_type: "step.stop", step_id: "st_1" }, bufs, 12);
    expect(stop.events[0]).toMatchObject({ type: "transcript", entry: { text: "Hello world!", isFinal: true } });
    expect(bufs.size).toBe(0);
  });

  it("parses stepped Live Interactions function_call arguments_delta and stringified args", () => {
    const bufs = new Map<string, string>();
    const pending = new Map<string, PendingStepFunctionCall>();
    parseLiveInteractionEvent(
      {
        event_type: "step.start",
        step_id: "fc_step_1",
        step: { type: "function_call", id: "call_42", name: "diagram_create" }
      },
      bufs,
      1,
      pending
    );
    parseLiveInteractionEvent(
      {
        event_type: "step.delta",
        step_id: "fc_step_1",
        delta: { type: "arguments_delta", arguments: '{"layout":"architecture",' }
      },
      bufs,
      2,
      pending
    );
    parseLiveInteractionEvent(
      {
        event_type: "step.delta",
        step_id: "fc_step_1",
        delta: { type: "arguments_delta", arguments: '"nodes":[{"id":"a","label":"Client"}]}' }
      },
      bufs,
      3,
      pending
    );
    const done = parseLiveInteractionEvent({ event_type: "step.stop", step_id: "fc_step_1" }, bufs, 4, pending);
    expect(done.events).toEqual([
      {
        type: "function_call",
        callId: "call_42",
        name: "diagram_create",
        args: { layout: "architecture", nodes: [{ id: "a", label: "Client" }] }
      }
    ]);

    const directStr = parseLiveInteractionEvent(
      { event_type: "function_call", id: "call_99", name: "node_create", args: '{"text":"Hello"}' },
      bufs,
      5,
      pending
    );
    expect(directStr.events).toEqual([
      { type: "function_call", callId: "call_99", name: "node_create", args: { text: "Hello" } }
    ]);
  });
});
