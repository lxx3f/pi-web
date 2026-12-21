/**
 * The Models request for Settings › General's next-prompt model row, or null
 * when no project folder is open: `/api/models` answers 403 for the server's
 * own cwd when it is outside the allowed roots, so a cwd-less Settings asks
 * nothing and the row shows only the saved value.
 */
export function nextPromptModelsUrl(cwd: string | null): string | null {
  if (!cwd) return null;
  return `/api/models?scope=all&cwd=${encodeURIComponent(cwd)}`;
}
