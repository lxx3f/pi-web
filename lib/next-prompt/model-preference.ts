import { existsSync, readFileSync } from "node:fs";
import { getGlobalSettingsPath, updateGlobalSettings } from "../global-settings-file";
import { isRecord } from "../is-record";

// The global default model for `/next` prediction, stored as pi-web's own
// `nextPromptModel` key in pi's global settings.json. pi's SettingsManager
// persists only the fields it modifies, merged over the current file, so this
// key survives pi CLI writes. Unset means the session's current model.

export type NextPromptModelOverride = { provider: string; modelId: string };

/** The valid `nextPromptModel` value in a settings object, trimmed; else undefined. */
export function nextPromptModelOf(settings: Record<string, unknown>): NextPromptModelOverride | undefined {
  const value = settings.nextPromptModel;
  if (!isRecord(value)) return undefined;
  const provider = typeof value.provider === "string" ? value.provider.trim() : "";
  const modelId = typeof value.modelId === "string" ? value.modelId.trim() : "";
  if (!provider || !modelId) return undefined;
  return { provider, modelId };
}

/**
 * Read the global default model for next-prompt prediction. Called on the
 * generation path, so it never throws: a missing, broken or foreign value
 * reads as unset and prediction falls back to the session's model.
 */
export function readNextPromptModel(settingsPath = getGlobalSettingsPath()): NextPromptModelOverride | undefined {
  if (!existsSync(settingsPath)) return undefined;
  try {
    const text = readFileSync(settingsPath, "utf8").replace(/^\uFEFF/, "");
    if (!text) return undefined;
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? nextPromptModelOf(parsed) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Save (or clear with null) the global default model. Clearing deletes only
 * this key and does not create settings.json when it is missing. A settings
 * file that does not parse is left untouched and the error is thrown.
 */
export async function writeNextPromptModel(
  model: NextPromptModelOverride | null,
  settingsPath = getGlobalSettingsPath(),
): Promise<NextPromptModelOverride | undefined> {
  if (model === null && !existsSync(settingsPath)) return undefined;
  return updateGlobalSettings(settingsPath, (settings) => {
    if (model) settings.nextPromptModel = { provider: model.provider.trim(), modelId: model.modelId.trim() };
    else delete settings.nextPromptModel;
    return nextPromptModelOf(settings);
  });
}
