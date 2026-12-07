import assert from "node:assert/strict";
import test from "node:test";
import { buildTranscript, cleanSuggestion, cleanSuggestions, PREDICTION_SYSTEM_PROMPT } from "./prediction.ts";

function messageEntry(id, role, text) {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: "2026-12-07T00:00:00.000Z",
    message: {
      role,
      content: [{ type: "text", text }],
      timestamp: 1,
    },
  };
}

test("asks for concise conversational prompts rather than exhaustive instructions", () => {
  assert.match(PREDICTION_SYSTEM_PROMPT, /casual, conversational/i);
  assert.match(PREDICTION_SYSTEM_PROMPT, /sound like something a person would actually type/i);
  assert.match(PREDICTION_SYSTEM_PROMPT, /avoid exhaustive or overly precise instructions/i);
  assert.match(PREDICTION_SYSTEM_PROMPT, /exactly three distinct/i);
  assert.match(PREDICTION_SYSTEM_PROMPT, /match the conversation language/i);
});

test("cleans a labelled suggestion and discards its explanation", () => {
  assert.equal(
    cleanSuggestion('Next prompt: "Run the tests"\nExplanation: useful'),
    "Run the tests",
  );
});

test("cleans a fenced suggestion and is idempotent", () => {
  const cleaned = cleanSuggestion("```text\nCheck the failing test\n```");
  assert.equal(cleaned, "Check the failing test");
  assert.equal(cleanSuggestion(cleaned), cleaned);
});

test("rejects empty and multi-paragraph output", () => {
  assert.equal(cleanSuggestion(""), "");
  assert.equal(cleanSuggestion("Run the tests\n\nThis would be useful"), "");
});

test("cleans up to three distinct numbered or bulleted suggestions", () => {
  assert.deepEqual(
    cleanSuggestions("1. Run the tests\n- Inspect the diff\n3) Commit the changes\n4. Deploy immediately"),
    ["Inspect the diff", "Commit the changes", "Deploy immediately"],
  );
});

test("cleans fenced suggestions and removes blank or duplicate lines", () => {
  assert.deepEqual(
    cleanSuggestions("```text\nRun the tests\n\nRun the tests\nNext prompt: \"Inspect the diff\"\n```"),
    ["Run the tests", "Inspect the diff"],
  );
  assert.deepEqual(cleanSuggestions("\n\n"), []);
});

test("rejects an overlong reasoning line instead of showing it as a suggestion", () => {
  assert.deepEqual(cleanSuggestions("I need reason through the whole request before answering. ".repeat(20)), []);
});

test("uses the final three lines when a provider emits a reasoning preamble", () => {
  assert.deepEqual(
    cleanSuggestions("I should reason about the request before answering.\nShow the button\nWire up the button action\nTest the button"),
    ["Show the button", "Wire up the button action", "Test the button"],
  );
});

test("bounds transcript to the latest messages without mutating entries", () => {
  const entries = [
    messageEntry("1", "user", "first request"),
    messageEntry("2", "assistant", "first answer"),
    messageEntry("3", "user", "second request"),
    messageEntry("4", "assistant", "second answer"),
  ];
  const snapshot = structuredClone(entries);

  const transcript = buildTranscript(entries, 2);

  assert.match(transcript, /User: second request/);
  assert.match(transcript, /Assistant: second answer/);
  assert.doesNotMatch(transcript, /User: first request/);
  assert.deepEqual(entries, snapshot);
});

test("includes assistant tool names but omits arguments and tool results", () => {
  const entries = [
    {
      ...messageEntry("1", "assistant", "I will inspect it"),
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "I will inspect it" },
          { type: "toolCall", id: "call-1", name: "read", arguments: { path: "src/index.ts" } },
        ],
      },
    },
    messageEntry("2", "user", "continue"),
    {
      ...messageEntry("3", "assistant", "ignored"),
      message: { role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text: "secret result" }] },
    },
  ];

  const transcript = buildTranscript(entries);

  assert.match(transcript, /Assistant tool calls: read/);
  assert.doesNotMatch(transcript, /src\/index\.ts|arguments|secret result/);
});

test("counts messages rather than tool-call lines and bounds many tool calls", () => {
  const assistant = {
    ...messageEntry("2", "assistant", "Used many tools"),
    message: {
      role: "assistant",
      content: [
        { type: "text", text: "Used many tools" },
        ...Array.from({ length: 20 }, (_, index) => ({
          type: "toolCall", id: `call-${index}`, name: `tool-${index}`, arguments: { secret: `value-${index}` },
        })),
      ],
    },
  };

  const transcript = buildTranscript([messageEntry("1", "user", "Keep this request"), assistant], 2);

  assert.match(transcript, /User: Keep this request/);
  assert.match(transcript, /Assistant: Used many tools/);
  assert.match(transcript, /10 more tool calls/);
  assert.doesNotMatch(transcript, /tool-10|value-0/);
});

test("truncates oversized entries and caps total transcript size", () => {
  const entries = Array.from({ length: 12 }, (_, index) =>
    messageEntry(String(index), index % 2 ? "assistant" : "user", `${index}:${"x".repeat(5000)}SENSITIVE_TAIL`),
  );

  const transcript = buildTranscript(entries);

  assert.ok(transcript.length <= 24000, `transcript was ${transcript.length} characters`);
  assert.match(transcript, /\[truncated\]/);
  assert.doesNotMatch(transcript, /SENSITIVE_TAIL/);
});
