/**
 * Removes Fireflies-style "## Action items" / "## Key decisions" blocks when the model only
 * emitted placeholder copy (display-only; saved markdown unchanged).
 */
export function omitEmptyStructuredSummarySections(markdown: string): string {
  let out = markdown.replace(
    /^##\s+Action items\b[^\n]*\n([\s\S]*?)(?=^## |\z)/gim,
    (full) => {
      if (
        /No follow-ups were identified/i.test(full) &&
        /\|\s*[—\-–]\s*\|/.test(full)
      ) {
        return '';
      }
      return full;
    }
  );
  out = out.replace(/^##\s+Key decisions\b[^\n]*\n([\s\S]*?)(?=^## |\z)/gim, (full) => {
    if (/No explicit decisions were captured/i.test(full)) return '';
    return full;
  });
  return out.replace(/\n{3,}/g, '\n\n').trimEnd();
}
