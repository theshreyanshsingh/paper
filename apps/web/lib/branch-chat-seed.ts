export const BRANCH_TRANSCRIPT_KEY = 'paper:branch-transcript-v1';

/** Message rows we can safely re-hydrate without blob URLs (attachments are dropped on branch). */
export type BranchTranscriptTurn =
  | {
      role: 'user';
      text: string;
      createdAt?: number;
      recordings?: Array<{ id: string; title: string }>;
    }
  | {
      role: 'assistant';
      text: string;
      createdAt?: number;
    };

export type BranchTranscriptSnapshot = { turns: BranchTranscriptTurn[] };

export function stashBranchTranscript(snapshot: BranchTranscriptSnapshot): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (!snapshot.turns?.length) return;
    sessionStorage.setItem(BRANCH_TRANSCRIPT_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore quota */
  }
}

export function consumeBranchTranscript(): BranchTranscriptSnapshot | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(BRANCH_TRANSCRIPT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(BRANCH_TRANSCRIPT_KEY);
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== 'object') return null;
    const turnsUnknown = (j as { turns?: unknown }).turns;
    if (!Array.isArray(turnsUnknown) || turnsUnknown.length === 0) return null;
    const turns: BranchTranscriptTurn[] = [];
    for (const row of turnsUnknown) {
      if (!row || typeof row !== 'object') continue;
      const role = (row as { role?: unknown }).role;
      const text = typeof (row as { text?: unknown }).text === 'string' ? (row as { text: string }).text : '';
      if (role !== 'user' && role !== 'assistant') continue;
      const createdAt =
        typeof (row as { createdAt?: unknown }).createdAt === 'number'
          ? (row as { createdAt: number }).createdAt
          : undefined;
      if (role === 'assistant') {
        turns.push({ role: 'assistant', text, ...(createdAt != null ? { createdAt } : {}) });
        continue;
      }
      const recordingsRaw = (row as { recordings?: unknown }).recordings;
      const recordings =
        Array.isArray(recordingsRaw) &&
        recordingsRaw.every(
          (r) =>
            r &&
            typeof r === 'object' &&
            typeof (r as { id?: unknown }).id === 'string' &&
            typeof (r as { title?: unknown }).title === 'string'
        )
          ? (recordingsRaw as Array<{ id: string; title: string }>)
          : undefined;
      turns.push({
        role: 'user',
        text,
        ...(createdAt != null ? { createdAt } : {}),
        ...(recordings?.length ? { recordings } : {}),
      });
    }
    return turns.length > 0 ? { turns } : null;
  } catch {
    return null;
  }
}

export const BRANCH_SEED_STORAGE_KEY = 'paper:branch-chat-draft-v1';

export type BranchChatSeed = {
  /** Short header so the branch is visibly separated in the composer. */
  title: string;
  /** Composer draft text (prior messages inlined). */
  draft: string;
};

export function stashBranchComposerSeed(seed: BranchChatSeed): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(BRANCH_SEED_STORAGE_KEY, JSON.stringify(seed));
  } catch {
    /* ignore quota */
  }
}

export function consumeBranchComposerSeed(): BranchChatSeed | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(BRANCH_SEED_STORAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(BRANCH_SEED_STORAGE_KEY);
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== 'object') return null;
    const draft = typeof (j as { draft?: unknown }).draft === 'string' ? (j as { draft: string }).draft : '';
    const title = typeof (j as { title?: unknown }).title === 'string' ? (j as { title: string }).title : 'Branched chat';
    if (!draft.trim()) return null;
    return { draft, title };
  } catch {
    return null;
  }
}
