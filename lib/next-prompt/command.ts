import type { NextPromptCommand } from "./service";

export type NextPromptParseResult =
  | { kind: "command"; command: NextPromptCommand }
  | { kind: "model_picker" }
  | { kind: "error"; error: string }
  | null;

const USAGE = "Usage: /next [auto|off|status|model [default|<provider> <model>]|accept <1-3>]";

/** Parse the native composer command. A bare /next model is UI-only picker state. */
export function parseNextPromptCommand(text: string): NextPromptParseResult {
  const trimmed = text.trim();
  const match = /^\/next(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  const args = (match[1]?.trim() ?? "").split(/\s+/).filter(Boolean);
  const command = (action: NextPromptCommand["action"], extra: Partial<NextPromptCommand> = {}): NextPromptParseResult => ({
    kind: "command", command: { type: "next_prompt", action, ...extra },
  });
  if (args.length === 0) return command("generate");
  if (args.length === 1 && ["auto", "off", "status"].includes(args[0])) return command(args[0] as "auto" | "off" | "status");
  if (args[0] === "accept" && args.length === 2 && /^[1-3]$/.test(args[1])) return command("accept", { index: Number(args[1]) });
  if (args[0] === "model") {
    if (args.length === 1) return { kind: "model_picker" };
    if (args.length === 2 && args[1] === "default") return command("model");
    if (args.length === 3) return command("model", { provider: args[1], modelId: args[2] });
  }
  return { kind: "error", error: USAGE };
}
