"use client";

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
  if (!state?.suggestions.length) return null;
  return (
    <div className="next-prompt-suggestions" role="group" aria-label="Next prompt suggestions">
      <div className="extension-status-shelf">
        {state.suggestions.map((suggestion, index) => (
          <div key={`${index}:${suggestion}`} className="extension-status-line">
            <span className="extension-status-text">
              <button
                type="button"
                className="extension-status-command"
                title={suggestion}
                aria-label={suggestion}
                disabled={disabled}
                onClick={() => onAccept(index + 1)}
              >
                {suggestion}
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
