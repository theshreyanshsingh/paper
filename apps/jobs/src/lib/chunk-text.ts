/**
 * Character-based chunking for embedding (plan: 300–500 tokens; we use ~450 UTF-16 units with overlap).
 */
export function chunkTextForEmbedding(text: string, maxChars = 450, overlap = 72): string[] {
  const t = text.trim();
  if (!t) return [];
  if (t.length <= maxChars) return [t];
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    const slice = t.slice(i, i + maxChars);
    out.push(slice);
    if (i + maxChars >= t.length) break;
    i += Math.max(1, maxChars - overlap);
  }
  return out;
}
