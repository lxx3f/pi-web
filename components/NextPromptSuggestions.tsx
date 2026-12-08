"use client";

import { useI18n } from "@/hooks/useI18n";
import type { NextPromptPublicState } from "@/lib/types";

export function NextPromptSuggestions({
  state,
  onAccept,
  disabled = false,
}: {
  state: NextPromptPublicState | null;
  onAccept: (index: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  if (!state?.suggestions.length) return null;

  return (
    <section className="next-prompt-suggestions" aria-label={t("chat.commandNext")}>
      <div className="next-prompt-suggestions-inner">
        <div className="next-prompt-suggestions-header">
          <span className="next-prompt-suggestions-icon" aria-hidden="true">✦</span>
          <span>{t("chat.suggestions")}</span>
        </div>
        <div className="next-prompt-suggestions-list" role="group" aria-label={t("chat.commandNext")}>
          {state.suggestions.map((suggestion, index) => (
            <button
              key={`${index}:${suggestion}`}
              type="button"
              className="next-prompt-suggestion"
              title={suggestion}
              aria-label={suggestion}
              disabled={disabled}
              onClick={() => onAccept(index + 1)}
            >
              <span className="next-prompt-suggestion-text">{suggestion}</span>
              <span className="next-prompt-suggestion-arrow" aria-hidden="true">↗</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
