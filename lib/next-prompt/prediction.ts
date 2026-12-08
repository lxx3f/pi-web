import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export const PREDICTION_SYSTEM_PROMPT = `Predict the user's next message in this coding session.
Return exactly three distinct short, actionable prompts that the user is most likely to send next, one per line.
Use casual, conversational wording that would sound like something a person would actually type.
Prefer a simple next action; avoid exhaustive or overly precise instructions, formal phrasing, and unnecessary detail.
Match the conversation language. Do not answer the prompts, add explanations, use markdown fences, or wrap them in labels.
If there is no reasonable next action, return an empty response.`;

function textContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join("\n");
}

const MAX_ENTRY_CHARS = 4000;
const MAX_TOTAL_CHARS = 24000;
const MAX_TOOL_CALLS_PER_MESSAGE = 10;

function truncateText(value: string): string {
  return value.length <= MAX_ENTRY_CHARS ? value : `${value.slice(0, MAX_ENTRY_CHARS)}\n…[truncated]`;
}

export function buildTranscript(entries: readonly SessionEntry[], maxMessages = 12): string {
  const messages: string[] = [];

  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role !== "user" && message.role !== "assistant") continue;

    const role = message.role === "user" ? "User" : "Assistant";
    const text = textContent(message.content);
    const sections: string[] = [];
    if (text) sections.push(`${role}: ${truncateText(text)}`);

    if (message.role === "assistant" && Array.isArray(message.content)) {
      const toolCalls = message.content.filter((part) => part.type === "toolCall");
      if (toolCalls.length > 0) {
        const names = toolCalls
          .slice(0, MAX_TOOL_CALLS_PER_MESSAGE)
          .map((part) => part.name.slice(0, 100))
          .join(", ");
        const remaining = toolCalls.length - MAX_TOOL_CALLS_PER_MESSAGE;
        sections.push(`Assistant tool calls: ${names}${remaining > 0 ? ` (${remaining} more tool calls)` : ""}`);
      }
    }

    if (sections.length > 0) messages.push(sections.join("\n"));
  }

  return messages.slice(-Math.max(0, maxMessages)).join("\n\n").slice(-MAX_TOTAL_CHARS);
}

function stripMatchingQuotes(value: string): string {
  const first = value.at(0);
  const last = value.at(-1);
  if (value.length >= 2 && ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === "`" && last === "`"))) {
    return value.slice(1, -1).trim();
  }
  return value;
}

export function cleanSuggestion(raw: string): string {
  let value = raw.trim();
  const fence = value.match(/^```[\w-]*\s*\n([\s\S]*?)\n```$/);
  if (fence) value = fence[1].trim();

  value = value.replace(/^(?:next(?: user)? prompt|suggestion|下一段提示词|下一步提示)\s*[:：]\s*/i, "");
  const lines = value.split("\n");
  if (lines.length > 1) {
    if (lines.some((line) => !line.trim()) || !lines.slice(1).every((line) => /^(?:explanation|说明|解释)\s*[:：]/i.test(line.trim()))) {
      return "";
    }
    value = lines[0].trim();
  }

  value = stripMatchingQuotes(value.trim());
  return value.includes("\n") ? "" : value;
}

export function cleanSuggestions(raw: string): string[] {
  let value = raw.trim();
  const fence = value.match(/^```[\w-]*\s*\n([\s\S]*?)\n```$/);
  if (fence) value = fence[1].trim();

  const suggestions: string[] = [];
  const seen = new Set<string>();
  for (const line of value.split(/\r?\n/)) {
    if (/^(?:explanation|说明|解释)\s*[:：]/i.test(line.trim())) continue;
    const suggestion = cleanSuggestion(line.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, ""));
    if (!suggestion || suggestion.length > 240 || seen.has(suggestion)) continue;
    seen.add(suggestion);
    suggestions.push(suggestion);
  }
  return suggestions.slice(-3);
}
