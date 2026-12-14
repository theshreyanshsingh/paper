import { marked } from 'marked';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Summaries are model output fed by meeting audio and shared docs: never let raw HTML or
// script URLs from the markdown reach `innerHTML` in the editor.
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link(token) {
      if (/^\s*(javascript|vbscript|data):/i.test(token.href)) {
        return this.parser.parseInline(token.tokens);
      }
      return false;
    },
    image(token) {
      if (/^\s*(javascript|vbscript|data):/i.test(token.href)) {
        return escapeHtml(token.text);
      }
      return false;
    },
  },
});

let turndown: TurndownService | null = null;

function getTurndown(): TurndownService {
  if (!turndown) {
    const t = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });
    t.use(gfm);
    turndown = t;
  }
  return turndown;
}

export function summaryMarkdownToHtml(markdown: string): string {
  const md = markdown.trim();
  if (!md) return '';
  return marked.parse(md) as string;
}

function elementTextOneLine(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isGeneralSummaryHeadingElement(el: Element): boolean {
  const t = el.tagName.toLowerCase();
  if (!/^h[1-6]$/.test(t)) return false;
  const x = elementTextOneLine(el);
  return x === 'general summary' || x === 'ai summary';
}

/** Find `<p>` immediately before `ul` (may skip empty divs / br). */
function previousParagraphBeforeUl(ul: Element): HTMLParagraphElement | null {
  let sib: Element | null = ul.previousElementSibling;
  while (sib) {
    const tag = sib.tagName.toLowerCase();
    if (tag === 'p') return sib as HTMLParagraphElement;
    if (tag === 'div') {
      if (sib.children.length === 1 && sib.firstElementChild?.tagName.toLowerCase() === 'p') {
        return sib.firstElementChild as HTMLParagraphElement;
      }
      const text = (sib.textContent ?? '').replace(/\s+/g, '').trim();
      if (text === '' || (sib.childNodes.length === 1 && sib.firstChild?.nodeName === 'BR')) {
        sib = sib.previousElementSibling;
        continue;
      }
    }
    if (tag === 'br') {
      sib = sib.previousElementSibling;
      continue;
    }
    break;
  }
  return null;
}

/** True when `<p>` contains only `<strong>`/`<b>` with the duplicate title (Turndown pattern). */
function isBoldOnlyGeneralSummaryParagraph(el: Element): boolean {
  if (el.tagName.toLowerCase() !== 'p') return false;
  const kids = Array.from(el.childNodes).filter((n) => n.nodeType !== Node.TEXT_NODE || (n.textContent ?? '').trim());
  if (kids.length !== 1 || kids[0]!.nodeType !== Node.ELEMENT_NODE) return false;
  const inner = kids[0] as Element;
  const tag = inner.tagName.toLowerCase();
  if (tag !== 'strong' && tag !== 'b') return false;
  const x = elementTextOneLine(inner);
  return x === 'general summary' || x === 'ai summary';
}

/**
 * contentEditable often ends up with a second `<h2|h3>` or `<p><strong>General summary</strong></p>`
 * before the list. Turndown turns that into duplicate markdown sections. Strip those nodes before turndown.
 */
function dedupeGeneralSummaryInEditorHtml(html: string): string {
  const h = html.trim();
  if (!h) return html;
  if (typeof document !== 'undefined') {
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    let seenGsHeading = false;
    const toRemove: Element[] = [];
    for (const node of wrap.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (isGeneralSummaryHeadingElement(node)) {
        if (seenGsHeading) toRemove.push(node);
        else seenGsHeading = true;
      }
    }
    if (seenGsHeading) {
      for (const p of wrap.querySelectorAll('p')) {
        if (isBoldOnlyGeneralSummaryParagraph(p)) toRemove.push(p);
      }
    }
    for (const el of toRemove) el.remove();
    /** Same text as `<p>` before `<ul>` or `<ol>` (Turndown may emit either). */
    const psToStrip: HTMLParagraphElement[] = [];
    for (const list of wrap.querySelectorAll('ul, ol')) {
      const p = previousParagraphBeforeUl(list);
      if (!p) continue;
      const pNorm = (p.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      const li = list.querySelector('li');
      const liNorm = (li?.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (pNorm.length > 0 && pNorm === liNorm) psToStrip.push(p);
    }
    for (const p of psToStrip) p.remove();
    return wrap.innerHTML;
  }
  const headingRe = /<h([1-6])\b[^>]*>\s*(?:General\s+summary|AI\s+Summary)\s*<\/h\1>/gi;
  let seenHeading = false;
  let out = h.replace(headingRe, (m) => {
    if (!seenHeading) {
      seenHeading = true;
      return m;
    }
    return '';
  });
  if (!seenHeading) return out;
  out = out.replace(
    /<p\b[^>]*>\s*<(strong|b)\b[^>]*>\s*(?:General\s+summary|AI\s+Summary)\s*<\/\1>\s*<\/p>/gi,
    ''
  );
  return out.replace(/<p\b[^>]*>([\s\S]*?)<\/p>\s*(<ul\b[^>]*>[\s\S]*?<\/ul>)/gi, (_m, para: string, ul: string) => {
    const pT = String(para)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    const liM = String(ul).match(/<li\b[^>]*>([\s\S]*?)<\/li>/i);
    if (!liM) return _m;
    const lT = String(liM[1])
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    if (pT.length > 0 && pT === lT) return ul;
    return _m;
  });
}

export function summaryHtmlToMarkdown(html: string): string {
  const cleaned = dedupeGeneralSummaryInEditorHtml(html);
  return getTurndown().turndown(cleaned).trim();
}

/** ATX heading for the meeting summary section (legacy "General summary" or "AI Summary"). */
const GENERAL_SUMMARY_HEADING_RE = /^(#{1,6})\s+(?:General summary|AI Summary)\s*$/gim;
const GENERAL_SUMMARY_HEADING_LINE = /^(#{1,6})\s+(?:General summary|AI Summary)\s*$/i;
/** Turndown sometimes turns a second title node into a bold-only paragraph, not a heading. */
const BOLD_ONLY_GENERAL_SUMMARY_LINE = /^\s*\*\*(?:General summary|AI Summary)\*\*\s*$/i;
const UNDERLINE_BOLD_GENERAL_SUMMARY_LINE = /^\s*__(?:General summary|AI Summary)__\s*$/i;

function normalizeComparableText(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** First list line: GFM bullets (-, *, +), ordered numeric lists, or pasted bullet character (content without the marker). */
function markdownFirstListItemContent(line: string): string | null {
  const t = line.trim();
  const gfmBullet = t.match(/^[-*+]\s+(.+)$/);
  if (gfmBullet) return gfmBullet[1]!.trim();
  const ordered = t.match(/^\d+\.\s+(.+)$/);
  if (ordered) return ordered[1]!.trim();
  const unicodeBullet = t.match(/^•\s*(.+)$/);
  if (unicodeBullet) return unicodeBullet[1]!.trim();
  return null;
}

/** Drop a paragraph when the next block is a list whose first item is the same text (single-heading duplicate body). */
function collapseDuplicateParagraphBeforeListMarkdown(markdown: string): string {
  const lines = markdown.split('\n');
  const headingIdx = lines.findIndex((l) => GENERAL_SUMMARY_HEADING_LINE.test(l.trim()));
  if (headingIdx === -1) return markdown;

  let i = headingIdx + 1;
  while (i < lines.length && lines[i]!.trim() === '') i++;

  const paraStart = i;
  const paraLines: string[] = [];
  while (i < lines.length) {
    const line = lines[i]!;
    const t = line.trim();
    if (t === '') break;
    if (/^#{1,6}\s/.test(t)) break;
    if (markdownFirstListItemContent(line) !== null) break;
    paraLines.push(line);
    i++;
  }
  if (paraLines.length === 0) return markdown;

  while (i < lines.length && lines[i]!.trim() === '') i++;
  if (i >= lines.length) return markdown;

  const liRaw = markdownFirstListItemContent(lines[i]!);
  if (liRaw == null) return markdown;

  const paraRaw = paraLines.map((l) => l.trim()).join(' ').trim();
  if (normalizeComparableText(paraRaw) !== normalizeComparableText(liRaw)) return markdown;

  const before = lines.slice(0, paraStart);
  const after = lines.slice(i);
  return [...before, ...after].join('\n').trim();
}

/** Paragraph that repeats the first list item *after* the list (common Turndown / loose-list pattern). */
function collapseDuplicateParagraphAfterFirstListMarkdown(markdown: string): string {
  const lines = markdown.split('\n');
  const headingIdx = lines.findIndex((l) => GENERAL_SUMMARY_HEADING_LINE.test(l.trim()));
  if (headingIdx === -1) return markdown;

  let i = headingIdx + 1;
  while (i < lines.length && lines[i]!.trim() === '') i++;

  const firstLi = markdownFirstListItemContent(lines[i] ?? '');
  if (firstLi == null) return markdown;
  const firstLiNorm = normalizeComparableText(firstLi);
  i++;
  while (i < lines.length) {
    const line = lines[i]!;
    if (markdownFirstListItemContent(line) !== null) {
      i++;
      continue;
    }
    if (/^\s{2,}\S/.test(line)) {
      i++;
      continue;
    }
    break;
  }
  while (i < lines.length && lines[i]!.trim() === '') i++;

  const paraStart = i;
  const paraLines: string[] = [];
  while (i < lines.length) {
    const line = lines[i]!;
    const t = line.trim();
    if (t === '') break;
    if (/^#{1,6}\s/.test(t)) break;
    if (markdownFirstListItemContent(line) !== null) break;
    paraLines.push(line);
    i++;
  }
  if (paraLines.length === 0) return markdown;

  const paraRaw = paraLines.map((l) => l.trim()).join(' ').trim();
  if (normalizeComparableText(paraRaw) !== firstLiNorm) return markdown;

  const before = lines.slice(0, paraStart);
  const after = lines.slice(i);
  return [...before, ...after].join('\n').trim();
}

function stripLeadingBoldGeneralSummaryTitles(markdown: string): string {
  const lines = markdown.split('\n');
  let start = 0;
  while (start < lines.length) {
    const t = lines[start]!.trim();
    if (t === '') {
      start++;
      continue;
    }
    if (BOLD_ONLY_GENERAL_SUMMARY_LINE.test(lines[start]!) || UNDERLINE_BOLD_GENERAL_SUMMARY_LINE.test(lines[start]!)) {
      start++;
      continue;
    }
    break;
  }
  return lines.slice(start).join('\n').trim();
}

/** Plain line "General summary" (no ATX) renders as a second title when a real `## General summary` also exists. */
function stripPlainGeneralSummaryLinesWhenAtxHeadingExists(markdown: string): string {
  if ([...markdown.matchAll(GENERAL_SUMMARY_HEADING_RE)].length === 0) return markdown;
  const lines = markdown.split('\n');
  const out = lines.filter((line) => {
    const t = line.trim();
    if (GENERAL_SUMMARY_HEADING_LINE.test(t)) return true;
    if (/^\s*(?:General summary|AI Summary)\s*$/i.test(line) && !/^#{1,6}\s/.test(t)) return false;
    return true;
  });
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Paragraph immediately before `## General summary` that duplicates the first list item (edit/cancel artifact). */
/**
 * Two ATX "General summary" blocks where the first body is only paragraphs that duplicate
 * the first list item of the second block (common edit/cancel + Turndown pattern). Keeps the list section.
 */
function mergeLeadingGeneralSummarySectionIfDuplicateOfFollowingList(markdown: string): string {
  const lines = markdown.split('\n');
  const idxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (GENERAL_SUMMARY_HEADING_LINE.test(lines[i]!.trim())) idxs.push(i);
  }
  if (idxs.length < 2) return markdown;
  const h0 = idxs[0]!;
  const h1 = idxs[1]!;
  let i = h0 + 1;
  while (i < h1 && lines[i]!.trim() === '') i++;
  const bodyLines: string[] = [];
  while (i < h1) {
    const t = lines[i]!.trim();
    if (t === '') {
      i++;
      continue;
    }
    if (/^#{1,6}\s/.test(t)) return markdown;
    if (markdownFirstListItemContent(lines[i]!) !== null) return markdown;
    bodyLines.push(lines[i]!);
    i++;
  }
  if (bodyLines.length === 0) return markdown;

  let j = h1 + 1;
  while (j < lines.length && lines[j]!.trim() === '') j++;
  const li0 = markdownFirstListItemContent(lines[j] ?? '');
  if (li0 == null) return markdown;

  const bodyText = bodyLines.map((l) => l.trim()).join(' ').trim();
  if (normalizeComparableText(bodyText) !== normalizeComparableText(li0)) return markdown;

  return [...lines.slice(0, h0), ...lines.slice(h1)].join('\n').trim();
}

/** Lines strictly between start (after heading) and endExclusive; trims trailing blank runs. */
function sliceGeneralSummaryBodyLines(lines: string[], start: number, endExclusive: number): string[] {
  let e = endExclusive;
  while (e > start && lines[e - 1]!.trim() === '') e--;
  if (e <= start) return [];
  return lines.slice(start, e);
}

/** Comparable signature for a GS body: list items joined, or null if body mixes lists with non-list lines. */
function listOnlyBodySignature(bodyLines: string[]): string | null {
  const items: string[] = [];
  for (const line of bodyLines) {
    const t = line.trim();
    if (!t) continue;
    if (/^#{1,6}\s/.test(t)) return null;
    const li = markdownFirstListItemContent(line);
    if (li == null) return null;
    items.push(normalizeComparableText(li));
  }
  return items.length > 0 ? items.join('\x1e') : null;
}

/**
 * Two adjacent `## General summary` blocks whose bodies are both list-only and list-for-list duplicates
 * (common when Turndown / edit-cancel emits a second heading before a repeated bullet list).
 */
function mergeDuplicateGeneralSummaryListSections(markdown: string): string {
  const lines = markdown.split('\n');
  const idxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (GENERAL_SUMMARY_HEADING_LINE.test(lines[i]!.trim())) idxs.push(i);
  }
  if (idxs.length < 2) return markdown;
  const h0 = idxs[0]!;
  const h1 = idxs[1]!;
  const h2 = idxs[2] ?? lines.length;
  const body0 = sliceGeneralSummaryBodyLines(lines, h0 + 1, h1);
  const body1 = sliceGeneralSummaryBodyLines(lines, h1 + 1, h2);
  const sig0 = listOnlyBodySignature(body0);
  const sig1 = listOnlyBodySignature(body1);
  if (sig0 == null || sig1 == null || sig0 !== sig1) return markdown;
  return [...lines.slice(0, h0), ...lines.slice(h1)].join('\n').trim();
}

/** First GS block is list-only; second is paragraph-only repeating the first list item (drops the redundant second heading + paragraph). */
function mergeDuplicateGeneralSummaryListThenParagraphSection(markdown: string): string {
  const lines = markdown.split('\n');
  const idxs: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (GENERAL_SUMMARY_HEADING_LINE.test(lines[i]!.trim())) idxs.push(i);
  }
  if (idxs.length < 2) return markdown;
  const h0 = idxs[0]!;
  const h1 = idxs[1]!;
  const h2 = idxs[2] ?? lines.length;
  const body0 = sliceGeneralSummaryBodyLines(lines, h0 + 1, h1);
  const body1 = sliceGeneralSummaryBodyLines(lines, h1 + 1, h2);
  const listSig = listOnlyBodySignature(body0);
  if (listSig == null) return markdown;
  const firstItemNorm = listSig.split('\x1e')[0]!;
  const paraLines: string[] = [];
  for (const line of body1) {
    const t = line.trim();
    if (!t) continue;
    if (/^#{1,6}\s/.test(t)) return markdown;
    if (markdownFirstListItemContent(line) !== null) return markdown;
    paraLines.push(line);
  }
  if (paraLines.length === 0) return markdown;
  const paraNorm = normalizeComparableText(paraLines.map((l) => l.trim()).join(' '));
  if (paraNorm !== firstItemNorm) return markdown;
  return [...lines.slice(0, h1), ...lines.slice(h2)].join('\n').trim();
}

function collapseOrphanParagraphBeforeAtxGeneralSummary(markdown: string): string {
  const lines = markdown.split('\n');
  const headingIdx = lines.findIndex((l) => GENERAL_SUMMARY_HEADING_LINE.test(l.trim()));
  if (headingIdx <= 0) return markdown;

  let j = headingIdx - 1;
  while (j >= 0 && lines[j]!.trim() === '') j--;
  if (j < 0) return markdown;

  let k = j;
  const paraRev: string[] = [];
  while (k >= 0) {
    const t = lines[k]!.trim();
    if (t === '') break;
    if (/^#{1,6}\s/.test(t)) break;
    if (markdownFirstListItemContent(lines[k]!) !== null) break;
    if (/^\s*(?:General summary|AI Summary)\s*$/i.test(lines[k]!)) break;
    paraRev.unshift(lines[k]!);
    k--;
  }
  if (paraRev.length === 0) return markdown;

  let after = headingIdx + 1;
  while (after < lines.length && lines[after]!.trim() === '') after++;
  const liRaw = markdownFirstListItemContent(lines[after] ?? '');
  if (liRaw == null) return markdown;

  const paraRaw = paraRev.map((l) => l.trim()).join(' ').trim();
  if (normalizeComparableText(paraRaw) !== normalizeComparableText(liRaw)) return markdown;

  const paraStart = k + 1;
  return [...lines.slice(0, paraStart), ...lines.slice(headingIdx)].join('\n').trim();
}

function normalizeSummaryMarkdownIterative(markdown: string): string {
  let prev = '';
  let cur = markdown.trim();
  for (let n = 0; n < 8 && cur !== prev; n++) {
    prev = cur;
    cur = mergeDuplicateGeneralSummaryListSections(cur);
    cur = mergeDuplicateGeneralSummaryListThenParagraphSection(cur);
    cur = mergeLeadingGeneralSummarySectionIfDuplicateOfFollowingList(cur);
    cur = stripPlainGeneralSummaryLinesWhenAtxHeadingExists(cur);
    cur = stripLeadingBoldGeneralSummaryTitles(cur);
    cur = collapseOrphanParagraphBeforeAtxGeneralSummary(cur);
    cur = collapseDuplicateParagraphBeforeListMarkdown(cur);
    cur = collapseDuplicateParagraphAfterFirstListMarkdown(cur);
  }
  return cur;
}

/** Unify product copy: older saves use "General summary". */
function migrateLegacyGeneralSummaryHeadingToAi(md: string): string {
  return md
    .replace(/^(#{1,6})\s+General summary(\s*)$/gim, '$1 AI Summary$2')
    .replace(/^\s*\*\*General summary\*\*\s*$/gim, '**AI Summary**')
    .replace(/^\s*__General summary__\s*$/gim, '__AI Summary__');
}

/**
 * The recording page uses a tab for "AI Summary"; strip a leading section title so the body is not redundant.
 * Only removes the first non-empty block if it is the legacy ATX or bold-only title line.
 */
function stripLeadingSummarySectionHeading(md: string): string {
  const lines = md.split('\n');
  let i = 0;
  while (i < lines.length && lines[i]!.trim() === '') i++;
  if (i >= lines.length) return md.trim();
  const line = lines[i]!;
  const t = line.trim();
  if (GENERAL_SUMMARY_HEADING_LINE.test(t)) {
    i++;
    while (i < lines.length && lines[i]!.trim() === '') i++;
    return lines.slice(i).join('\n').trim();
  }
  if (BOLD_ONLY_GENERAL_SUMMARY_LINE.test(line) || UNDERLINE_BOLD_GENERAL_SUMMARY_LINE.test(line)) {
    i++;
    while (i < lines.length && lines[i]!.trim() === '') i++;
    return lines.slice(i).join('\n').trim();
  }
  return md.trim();
}

/**
 * Collapse duplicate "General summary" blocks (turndown + contenteditable often emit a second section).
 * Turndown may repeat the title as `### General summary` after `## General summary`; our read view maps
 * both to the same heading style, so we treat any ATX level as the same section title.
 * It may also emit `**General summary**` on its own line (bold paragraph), which looks like a second title.
 */
export function normalizeSavedSummaryMarkdown(markdown: string): string {
  let trimmed = markdown.trim();
  if (!trimmed) return trimmed;
  /** Run before the ATX de-dupe pass so a plain "General summary" line is not kept ahead of `## General summary`. */
  trimmed = stripPlainGeneralSummaryLinesWhenAtxHeadingExists(trimmed);
  const lines = trimmed.split('\n');
  const out: string[] = [];
  let seenHeading = false;
  for (const line of lines) {
    const t = line.trim();
    if (GENERAL_SUMMARY_HEADING_LINE.test(t)) {
      if (seenHeading) continue;
      seenHeading = true;
      out.push(line);
      continue;
    }
    if (
      seenHeading &&
      (BOLD_ONLY_GENERAL_SUMMARY_LINE.test(line) || UNDERLINE_BOLD_GENERAL_SUMMARY_LINE.test(line))
    ) {
      continue;
    }
    out.push(line);
  }
  const body = out.join('\n').trim();
  const normalized = migrateLegacyGeneralSummaryHeadingToAi(normalizeSummaryMarkdownIterative(body));
  return stripLeadingSummarySectionHeading(normalized);
}
