/**
 * Facts for the weekly digest, read only from a recording's stored summary markdown (AI output with
 * `## General summary / ## Main topics / ## Action items / ## Key decisions`, or the user's edit of it).
 */

export type SummarySections = { general: string; topics: string; actions: string; decisions: string };
export type DigestActionItem = { owner: string | null; task: string };
export type MeetingFacts = { gist: string | null; actions: DigestActionItem[]; decisions: string[] };

const MAX_GIST_CHARS = 220;
const MAX_ITEM_CHARS = 300;
const MAX_ITEMS_PER_MEETING = 12;

type SectionKey = keyof SummarySections;

function sectionKeyFor(heading: string): SectionKey | null {
  const t = stripInlineMarkdown(heading).toLowerCase().replace(/[:.]+$/, '').trim();
  if (t === 'general summary' || t === 'ai summary' || t === 'summary' || t === 'overview') return 'general';
  if (t === 'main topics' || t === 'topics' || t === 'discussion') return 'topics';
  if (t === 'action items' || t === 'follow-ups' || t === 'follow ups' || t === 'next steps') return 'actions';
  if (t === 'key decisions' || t === 'decisions') return 'decisions';
  return null;
}

/** Plain text from inline markdown (links → text, no emphasis/code/HTML, no `(m:ss)` timestamps). */
export function stripInlineMarkdown(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/\(\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[-–]\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

/** Split by the four known headings (any level). Text before the first heading counts as general. */
export function splitSummarySections(markdown: string): SummarySections {
  const out: SummarySections = { general: '', topics: '', actions: '', decisions: '' };
  let current: SectionKey | 'other' = 'general';
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      const key = sectionKeyFor(h[2]!);
      if (key) {
        current = key;
        continue;
      }
      // Unknown top-level heading: a section we don't use. Sub-headings stay in their section.
      if (h[1]!.length <= 2) {
        current = 'other';
        continue;
      }
    }
    if (current !== 'other') out[current] += `${line}\n`;
  }
  for (const k of Object.keys(out) as SectionKey[]) out[k] = out[k].trim();
  return out;
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+(.*)$/;
const CHECKBOX = /^\[( |x|X)\]\s*/;

/** First sentence of the general summary (or the first prose line anywhere), one line, capped. */
export function summaryGist(sections: SummarySections): string | null {
  for (const source of [sections.general, sections.topics]) {
    for (const p of paragraphs(source)) {
      const lines = p
        .split('\n')
        .filter((l) => !/^\s*\|/.test(l) && !/^\s*#/.test(l))
        .map((l) => l.replace(BULLET, '$1'));
      const text = stripInlineMarkdown(lines.join(' '));
      if (text.length < 3) continue;
      const first = /^(.+?[.!?])(?:\s+(?=[A-Z0-9"“(])|$)/.exec(text)?.[1] ?? text;
      return clip(first, MAX_GIST_CHARS);
    }
  }
  return null;
}

function isPlaceholder(s: string): boolean {
  return /no (?:follow-?ups|action items) were identified|no explicit decisions were captured|^none\.?$|^n\/a$|^[—–-]$/i.test(s);
}

function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => stripInlineMarkdown(c.replace(/\\\|/g, '|')));
}

/** Open action items: `| Owner | Task |` table rows or bullets; checked boxes (`[x]`) count as done. */
export function parseActionItems(section: string): DigestActionItem[] {
  const out: DigestActionItem[] = [];
  for (const raw of section.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('|')) {
      if (/^\|?\s*:?-{2,}/.test(line.replace(/\s/g, '').replace(/^\|/, ''))) continue; // | --- | --- |
      const cells = tableCells(line);
      if (cells.every((c) => !c)) continue;
      // Header row (`| Owner | Task |`, possibly with extra columns).
      if (cells.some((c) => /^task$/i.test(c)) && cells.some((c) => /^(owner|assignee|who)$/i.test(c))) continue;
      const owner = cells.length >= 2 ? cells[0]! : '';
      const task = (cells.length >= 2 ? cells.slice(1) : cells).filter(Boolean).join(' — ');
      if (!task || isPlaceholder(task)) continue;
      out.push({
        owner: owner && !isPlaceholder(owner) && !/^unassigned$/i.test(owner) ? clip(owner, 80) : null,
        task: clip(task, MAX_ITEM_CHARS),
      });
    } else {
      const b = BULLET.exec(line);
      if (!b) continue;
      const item = b[1]!;
      const box = CHECKBOX.exec(item);
      if (box && box[1] !== ' ') continue; // done
      const task = stripInlineMarkdown(item.replace(CHECKBOX, ''));
      if (!task || isPlaceholder(task)) continue;
      out.push({ owner: null, task: clip(task, MAX_ITEM_CHARS) });
    }
    if (out.length >= MAX_ITEMS_PER_MEETING) break;
  }
  return out;
}

/** Decisions as one line each: bullets, else paragraphs; the "none captured" placeholder is dropped. */
export function parseDecisions(section: string): string[] {
  const lines = section.split('\n');
  const bullets = lines.map((l) => BULLET.exec(l)?.[1]).filter((x): x is string => x != null);
  const items = bullets.length > 0 ? bullets : paragraphs(section).filter((p) => !/^\s*\|/.test(p));
  return items
    .map((s) => stripInlineMarkdown(s))
    .filter((s) => s.length > 0 && !isPlaceholder(s))
    .slice(0, MAX_ITEMS_PER_MEETING)
    .map((s) => clip(s, MAX_ITEM_CHARS));
}

export function factsFromSections(sections: SummarySections): MeetingFacts {
  return {
    gist: summaryGist(sections),
    actions: parseActionItems(sections.actions),
    decisions: parseDecisions(sections.decisions),
  };
}

export function meetingFacts(summaryMarkdown: string | null): MeetingFacts {
  return factsFromSections(splitSummarySections(summaryMarkdown ?? ''));
}
