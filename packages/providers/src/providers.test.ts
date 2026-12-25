import { describe, expect, it } from "vitest";
import {
  describeGeminiCloseCode,
  parseBidiServerMessage,
  parseLiveInteractionEvent,
  type BidiParseState
} from "./gemini-live.js";
import { StreamingActionTagParser } from "./modular-stream-parser.js";

describe("@coframe/providers StreamingActionTagParser", () => {
  it("streams prose immediately while buffering split <wb-action> tags across tokens", () => {
    const parser = new StreamingActionTagParser();
    const r1 = parser.push("First let's draw <wb-");
    expect(r1.spokenText).toBe("First let's draw ");
    expect(r1.actions).toEqual([]);

    const r2 = parser.push('action>{"type":"node.create","text":"Leader"}</wb-action> right here.');
    expect(r2.spokenText).toBe(" right here.");
    expect(r2.actions.length).toBe(1);
    expect(r2.actions[0]).toMatchObject({ type: "node.create", text: "Leader" });

    const end = parser.flush();
    expect(end.spokenText).toBe("");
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
});
