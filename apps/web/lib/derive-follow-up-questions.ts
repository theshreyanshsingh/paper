/**
 * Follow-ups anchored to entities in the assistant answer first, then the user’s parsed ask.
 * Uses a skim of opening reply text (`answerLeadSentence`) plus a tidy label for questions like “X in TBATE”.
 */

import { splitTrailingWebSourcesMarkdown, stripInlineSiteCitationLines } from '@/components/dashboard/split-web-sources';

const FALSE_PROPER_FIRST = new Set([
  'The',
  'This',
  'That',
  'These',
  'Those',
  'Some',
  'Most',
  'Many',
  'Both',
  'Neither',
  'Either',
  'When',
  'Where',
  'While',
  'After',
  'Before',
  'During',
  'Which',
  'Also',
  'Though',
  'Despite',
  'However',
  'Because',
  'Therefore',
  'Generally',
  'Typically',
  'Similarly',
  'Meanwhile',
  'Overall',
  'First',
  'Finally',
  'Secondly',
  'Ultimately',
  'Clearly',
  'Certainly',
  'Apparently',
  'Interestingly',
  'There',
  'Here',
  'They',
  'Their',
  'What',
  'Why',
  'How',
  'Who',
  'Where',
  'When',
  'Which',
  'Another',
  'Other',
  'Such',
  'Several',
  'Various',
  'Certain',
  'Important',
  'Likely',
  'Possible',
  'Potential',
  'He',
  'She',
  'It',
  'We',
  'You',
  'His',
  'Her',
  'Our',
  'Your',
]);

function cleanBody(assistantMd: string): string {
  let t = stripInlineSiteCitationLines(assistantMd);
  const { body } = splitTrailingWebSourcesMarkdown(t);
  return body.replace(/\r\n/g, '\n').trim();
}

function uniqShort(items: string[], min = 2, max = 80): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const s = raw.replace(/\s+/g, ' ').trim().replace(/^[''""]+|[''""]+$/g, '');
    if (s.length < min || s.length > max) continue;
    const low = s.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(s);
  }
  return out;
}

function extractBold(md: string): string[] {
  const re = /\*\*((?:\\\*|[^*])+?)\*\*/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const inner = (m[1] ?? '').replace(/\\(.)/g, '$1').trim();
    if (/^sources?:?$/i.test(inner)) continue;
    if (/^site/i.test(inner)) continue;
    if (inner.includes('http') || inner.includes('www.')) continue;
    if (inner.split(/\s+/).length > 12) continue;
    out.push(inner);
  }
  return uniqShort(out, 2, 80);
}

function extractQuoted(text: string): string[] {
  const out: string[] = [];
  const d = /"([^"\n]{3,80})"/g;
  const s = /'([^'\n]{3,80})'/g;
  const curly = /\u201c([^\u201d\n]{3,80})\u201d/g;
  let m: RegExpExecArray | null;
  while ((m = d.exec(text)) !== null) out.push(m[1]!.trim());
  while ((m = s.exec(text)) !== null) out.push(m[1]!.trim());
  while ((m = curly.exec(text)) !== null) out.push(m[1]!.trim());
  return uniqShort(out, 3, 80);
}

function plainish(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/\[(.*?)\]\([^)]+\)/g, '$1')
    .replace(/\*\*((?:\\\*|[^*])+?)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/^#+\s/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractProperNouns(plainText: string): string[] {
  const re = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\b/g;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(plainText)) !== null) {
    const w = m[1]!.trim();
    const first = w.split(/\s+/)[0]!;
    if (FALSE_PROPER_FIRST.has(first)) continue;
    if (/^(The|A|An)\s/.test(w)) continue;
    const parts = w.split(/\s+/);
    if (parts.length === 1 && w.length < 6) continue;
    out.push(w);
  }
  return uniqShort(out, 4, 80);
}

/** Strip noisy lead ("now go for - …") and pull a concrete noun phrase when possible. */
function extractFromUserQuestion(u: string): string[] {
  const t = u.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const out: string[] = [];

  const core = t
    .replace(/^[\s"'“”‘’[\]()]+/, '')
    .replace(/[\s"'“”‘’[\]()]+$/, '')
    .replace(/^now\s+/i, '')
    .replace(/^go\s+for\s+[-–—:\s]+/i, '')
    .replace(/^go\s+[-–—:\s]+/i, '')
    .trim();

  const dq = /"([^"\n]{3,80})"/.exec(core);
  if (dq?.[1]) out.push(dq[1]!.trim());

  const curly = /\u201c([^\u201d\n]{3,80})\u201d/.exec(core);
  if (curly?.[1]) out.push(curly[1]!.trim());

  const ruler =
    /\b(?:king|ruler|queen|leader|monarch|sovereign)\s+(?:of|for|over|in)\s+(.+?)(?:\s*\?|,|$)/i.exec(core);
  if (ruler?.[1]) {
    const rest = ruler[1]!.trim().replace(/^['']|['']$/g, '').replace(/\?+$/, '').trim();
    if (rest.length >= 3) out.push(rest);
  }

  const whoIs =
    /\bwho\s+(?:is|are|was|were)\s+(?:the\s+)?(?:a\s+|an\s+)?(.+?)(?:\s*\?|,|$)/i.exec(core);
  if (whoIs?.[1]) {
    const rest = whoIs[1]!.trim().replace(/^['']|['']$/g, '').replace(/\?+$/, '').trim();
    if (rest.length >= 3 && !/^king\b/i.test(rest)) out.push(rest);
  }

  const whatIs =
    /\bwhat\s+(?:is|are|was|were)\s+(?!the\s+matter\b)(.+?)(?:\s*\?|,|$)/i.exec(core);
  if (whatIs?.[1]) {
    const rest = whatIs[1]!.trim().replace(/^['']|['']$/g, '').replace(/\?+$/, '').trim();
    if (rest.length >= 3) out.push(rest);
  }

  const about =
    /\b(?:tell\s+me\s+about|learn\s+(?:more\s+)?about|explain)\s+(.+?)(?:\s*\?|,|$)/i.exec(core);
  if (about?.[1]) {
    const rest = about[1]!.trim().replace(/\?+$/, '').trim();
    if (rest.length >= 3) out.push(rest);
  }

  return uniqShort(out, 3, 80);
}

function clampPhrase(s: string, max = 54): string {
  const one = s.replace(/\s+/g, ' ').trim();
  if (!one) return '';
  if (one.length <= max) return one;
  const cut = one.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 20 ? cut.slice(0, space) : cut).trim()}…`;
}

/** Raw short phrase tied to what the human actually asked (prioritized over prose in the assistant reply). */
function userSearchAnchor(rawUser: string): string {
  const raw = rawUser.trim();
  if (!raw) return '';
  const extracted = extractFromUserQuestion(raw);
  let core =
    extracted.length > 0
      ? extracted[0]!
      : raw.replace(/^now\s+/i, '').replace(/^go\s+for\s+[-–—:\s]+/gi, '').replace(/^go\s+[-–—:\s]+/gi, '').trim();
  core = core.replace(/^[''"“”‘’[\]()]+|[''"“”‘’[\]()]+$/g, '').trim();
  return clampPhrase(core, 54) || clampPhrase(raw, 54);
}

function titleCaseWords(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/^tbate$/i.test(w)) return 'TBATE';
      if (/^[a-z]{2,8}$/i.test(w) && w.toUpperCase() === w && w.length <= 8) return w.toUpperCase();
      const lower = w.toLowerCase();
      return lower.slice(0, 1).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/** Human-readable query label plus optional place/topic from patterns like “alacrya in tbate”. */
function parseQuerySurface(rawUser: string): { label: string; focusPlace: string | null } {
  const anch = userSearchAnchor(rawUser);
  if (!anch) return { label: '', focusPlace: null };
  const m = anch.match(/^(.+?)\s+in\s+(tbate)\s*$/i);
  if (m) {
    const place = titleCaseWords(m[1] ?? '');
    return { label: `${place} (${m[2]!.toUpperCase()})`, focusPlace: place };
  }
  return { label: titleCaseWords(anch), focusPlace: null };
}

/** Skip headings that don’t sharpen follow-ups when used as anchors. */
const SKIP_H2_SLUG = new Set([
  'introduction',
  'overview',
  'summary',
  'conclusion',
  'notes',
  'see also',
  'references',
  'sources',
  'citations',
  'background',
]);

function slugHeading(s: string): string {
  return s.replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** ## Section titles from markdown — strong anchors for meetings, research answers, tutorials. */
function extractH2Topics(md: string): string[] {
  const re = /^##\s+(.+)$/gm;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    let title = (m[1] ?? '').replace(/#+$/, '').replace(/\s+/g, ' ').trim();
    title = title.replace(/\*\*((?:\\\*|[^*])+?)\*\*/g, '$1').trim();
    if (title.length < 3 || title.length > 72) continue;
    const slug = slugHeading(title);
    if (SKIP_H2_SLUG.has(slug)) continue;
    out.push(title);
  }
  return uniqShort(out, 3, 72);
}

type FollowUpFlavor = 'research' | 'work' | 'technical' | 'narrative' | 'general';

function inferFollowUpFlavor(opts: {
  userRaw: string;
  assistantMdUnclean: string;
  plainAnswer: string;
  hadTrailingWebSources: boolean;
}): FollowUpFlavor {
  const u = opts.userRaw;
  const uLow = u.toLowerCase();
  const plainSnippet = `${opts.userRaw} ${opts.plainAnswer}`.slice(0, 4000).toLowerCase();

  const { focusPlace } = parseQuerySurface(u);
  const fictionCue =
    focusPlace != null ||
    /\b(who\s+(is|was|are|were)\s+the\b|chapter\b|novel\b|\blore\b|\bcanon\b|tbate\b|fantasy\b|fiction\b)\b/i.test(
      u
    );
  if (fictionCue) return 'narrative';

  const workCue =
    /\b(meeting|transcript|the call|our call|attached paper meeting|--- attached paper meeting|captures?\b|from the recording|recording\b|summari[sz]e (this |the )?(meeting|call)|minutes\b|calendar\b|workspace notes?\b)\b/i.test(
      `${u}${opts.plainAnswer.slice(0, 2800)}`
    ) ||
    /\b(decision|action items?|owners?\b|stakeholders?|follow\s*-?\s*ups?\b deadlines?\b|raci\b)/i.test(
      `${u}${opts.plainAnswer.slice(0, 2800)}`
    );
  if (workCue) return 'work';

  if (opts.hadTrailingWebSources) return 'research';

  const techCue =
    /```/.test(opts.assistantMdUnclean) ||
    /\b(api|sdk|cli|http\/|https:\/\/|endpoint|schema|migration|npm|yarn|pnpm|docker|kubernetes|postgres|typescript|javascript|python|gradle|groovy|stack trace|build tool|compiler|runtime|open source|github)\b/i.test(
      plainSnippet
    ) ||
    /\bRFC\s*\d+/i.test(opts.plainAnswer);
  if (techCue) return 'technical';

  return 'general';
}

function composeLeadContinuation(lead: string, continuation: string): string {
  const base = clampPhrase(lead, 118).replace(/\s*[\u2026…]+\s*$/, '');
  const punct = base.includes('…') ? '' : /[.!?]$/.test(base) ? '' : '.';
  return `${lead.includes('…') ? lead.trim() : `${base.trim()}${punct}`} ${continuation}`;
}

/** First sentence or clipped lead — grounds follow-ups to what Paper actually argued. */
function answerLeadSentence(plainBody: string, maxLen = 118): string {
  let s = plainBody.replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const abbrev = /\b(e\.g\.|Dr\.|Mr\.|Ms\.)\b/i;
  let end = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if ((ch === '.' || ch === '!' || ch === '?') && (i >= 40 || s.length < 50)) {
      const next = s[i + 1];
      const prevSlice = s.slice(Math.max(0, i - 6), i);
      if (abbrev.test(prevSlice)) continue;
      if (next && next !== ' ' && next !== '\n') continue;
      end = i + 1;
      break;
    }
  }
  let chunk = end > 48 ? s.slice(0, end).trim() : clampPhrase(s, maxLen).replace(/\s*[\u2026…]+\s*$/, '');
  chunk = clampPhrase(chunk, maxLen).replace(/\s+[.!?]*\s*$/, '').trim();
  return chunk;
}

function fallbackTopicSeed(assistantPlain: string): string | null {
  const s = assistantPlain.replace(/\[[^\]]+\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 420);
  if (!s) return null;
  const words = s.split(/\s+/).filter(Boolean).slice(0, 14);
  if (words.length === 0) return null;
  const clip = words.join(' ').replace(/[,:;.]+$/, '').trim();
  return clip.length >= 12 ? clip : null;
}

function extractLikelyAcronyms(plainText: string): string[] {
  const re = /\b([A-Z]{3,8})\b/g;
  const stop = new Set(
    [
      'THE',
      'AND',
      'BUT',
      'FOR',
      'NOT',
      'ALL',
      'ARE',
      'WAS',
      'WHO',
      'HOW',
      'WHY',
      'ONE',
      'TWO',
      'WAY',
      'DAY',
      'OUT',
      'OUR',
      'ITS',
      'HER',
      'HIS',
      'NEW',
      'OLD',
      'BIG',
      'FEW',
      'NOW',
      'MAY',
      'CAN',
      'USA',
      'UK',
      'EU',
      'UN',
      'PDF',
      'API',
      'URL',
      'CEO',
      'CTO',
    ].map((s) => s.toUpperCase())
  );
  const allowShort = /^(TBATE|LOTR|TBBT|ASOIAF|ACOTAR|MCU|DCU)$/i;

  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(plainText)) !== null) {
    const w = m[1]!;
    if (/^[IVXLCDM]{1,8}$/.test(w)) continue;
    if (stop.has(w) && !allowShort.test(w)) continue;
    if (w.length <= 4 && !allowShort.test(w)) continue;
    out.push(w);
  }
  return uniqShort(out, 3, 12);
}

/** Max follow-up prompts shown beneath a reply (UI + derivation stay aligned). */
export const FOLLOW_UP_MAX = 5;

function takeDistinct(candidateLines: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of candidateLines) {
    const t = q.replace(/\s+/g, ' ').trim();
    if (t.length < 14) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

type TopicPack = { a: string; b: string; c: string; qLabel: string; lead: string; focusPlace: string | null };

function unpackTopics(topics: string[], userRaw: string, plainAnswer: string): TopicPack {
  const { label, focusPlace } = parseQuerySurface(userRaw);
  const qLabel = label || 'my question';
  const a = topics[0]!;
  const bRaw = topics.length > 1 ? topics[1]! : '';
  const cRaw = topics.length > 2 ? topics[2]! : '';
  const b = bRaw.toLowerCase() !== a.toLowerCase() ? bRaw : '';
  const c =
    cRaw && cRaw.toLowerCase() !== a.toLowerCase() && cRaw.toLowerCase() !== bRaw.toLowerCase() ? cRaw : '';
  const lead = answerLeadSentence(plainAnswer, 118);
  return { a, b, c, qLabel, lead, focusPlace };
}

/** Fiction / worldbuilding — original template set. */
function narrativeFollowUps(topics: string[], userRaw: string, plainAnswer: string): string[] {
  const { a, b, c, qLabel, lead, focusPlace } = unpackTopics(topics, userRaw, plainAnswer);
  const setting = focusPlace || 'what you described';

  const pose = (frag: string) => `${frag}?`;

  const lines: string[] = [
    pose(`What drives ${a} in ${setting}`),
    b
      ? pose(`Where do ${a} and ${b} collude, compete, or depend on each other`)
      : pose(`Who pushes back against ${a} most directly`),
    pose(`Which rule or event in ${setting} most constrains ${a}`),
    c
      ? pose(`Where does ${c} change the stakes for ${a}`)
      : lead.length >= 42
        ? composeLeadContinuation(lead, 'What loose end deserves a sharper follow-up?')
        : pose(`Before and after ${a}'s decisive move here, what changes`),
    pose(`If I tighten one factual thread about ${qLabel}, where should I start`),
    pose(`What's still contested or contradictory about ${a} in this answer`),
    pose(`What's the simplest next exploration that respects what I originally asked (${qLabel})`),
  ].filter(Boolean);

  return lines;
}

/** Default: meetings, notes, and general Q&A without fiction or web-only bias. */
function generalFollowUps(topics: string[], userRaw: string, plainAnswer: string): string[] {
  const { a, b, c, qLabel, lead } = unpackTopics(topics, userRaw, plainAnswer);
  const pose = (frag: string) => `${frag}?`;

  const lines: string[] = [
    pose(`What part of this answer about ${qLabel} is most worth stress-testing or verifying`),
    b
      ? pose(`How do ${a} and ${b} connect in practice; where should I dig in first`)
      : pose(`What concrete next step would make this useful for what I asked (${qLabel})`),
    lead.length >= 42
      ? composeLeadContinuation(lead, 'What should we unpack next from that?')
      : pose(`What nuance about ${a} did you leave out for brevity that still matters`),
    pose(`If one claim here about ${a} were wrong, what would break downstream for ${qLabel}`),
    c
      ? pose(`How does ${c} change what I should do or believe about ${a}`)
      : pose(`What's the narrowest follow-up question that still answers my original intent`),
    pose(`What comparison or example would make ${qLabel} land faster`),
    pose(`What's ambiguous or still open-ended after this reply regarding ${qLabel}`),
  ].filter(Boolean);

  return lines;
}

/** Web-backed answers: evidence, disagreement, and targeted re-search. */
function researchFollowUps(topics: string[], userRaw: string, plainAnswer: string): string[] {
  const { a, b, c, qLabel, lead } = unpackTopics(topics, userRaw, plainAnswer);
  const pose = (frag: string) => `${frag}?`;

  const lines: string[] = [
    pose(`Which claims about ${qLabel} should rely on primary or official sources versus secondary write-ups`),
    b
      ? pose(`Where do reputable sources disagree on ${a} versus ${b}, and what's the prudent read`)
      : pose(`What’s the strongest counter-argument or caveat to how ${a} is framed here`),
    lead.length >= 42
      ? composeLeadContinuation(lead, 'What evidence would best confirm or revise that point?')
      : pose(`What changed recently that could make some of this stale for ${qLabel}`),
    pose(`What narrow sub-question about ${qLabel} would justify one more targeted search`),
    c ? pose(`How does ${c} affect which sources you'd trust on ${a}`) : pose(`Which claim here is least well supported by the citations`),
    pose(`How would you summarize residual uncertainty after this research pass`),
    pose(`What's the fairest limitation to state explicitly about coverage of ${qLabel}`),
  ].filter(Boolean);

  return lines;
}

/** Meetings, transcripts, captures — commitments and ambiguity. */
function workFollowUps(topics: string[], userRaw: string, plainAnswer: string): string[] {
  const { a, b, c, qLabel, lead } = unpackTopics(topics, userRaw, plainAnswer);
  const pose = (frag: string) => `${frag}?`;

  const lines: string[] = [
    pose(`What decisions, owners, or deadlines are implicit in this answer but still need to be nailed down`),
    b
      ? pose(`How do ${a} and ${b} interact for stakeholders; what coordination risk matters most`)
      : pose(`What's the clearest risk if we misunderstand ${a} from the meeting or notes`),
    lead.length >= 42
      ? composeLeadContinuation(lead, 'What follow-up should we capture from that?')
      : pose(`What open question about ${qLabel} should go into the next agenda or recap`),
    pose(`What wording from the transcript or summary should we quote back to verify alignment`),
    c
      ? pose(`Does ${c} change who needs to weigh in next on ${a}`)
      : pose(`What assumption about context or attendees could confuse this takeaway`),
    pose(`Draft a concise follow-up note I could send summarizing commitments about ${qLabel}`),
    pose(`What's still unclear about next steps relative to ${a}`),
  ].filter(Boolean);

  return lines;
}

/** Documentation, stacks, tooling — sharper technical follow-through. */
function technicalFollowUps(topics: string[], userRaw: string, plainAnswer: string): string[] {
  const { a, b, c, qLabel, lead } = unpackTopics(topics, userRaw, plainAnswer);
  const pose = (frag: string) => `${frag}?`;

  const lines: string[] = [
    pose(`What migration, compatibility, or version constraint matters most for ${qLabel} after this`),
    b
      ? pose(`How do ${a} and ${b} trade off in real deployments; when would you pick one over the other`)
      : pose(`What’s the minimal repro or checklist to validate the main claim about ${a}`),
    lead.length >= 42
      ? composeLeadContinuation(lead, 'What edge case breaks that reasoning?')
      : pose(`What official doc or changelog should I read next regarding ${qLabel}`),
    pose(`What security, performance, or operational footnote deserved more emphasis here`),
    c ? pose(`How does ${c} affect the recommended setup for ${a}`) : pose(`What misconception about ${a} is common and worth ruling out`),
    pose(`What's the pragmatic default you'd recommend today for ${qLabel}, and what's the escape hatch`),
    pose(`What's still underspecified technically after this explanation`),
  ].filter(Boolean);

  return lines;
}

function anchorOnlyFallback(userRaw: string): string[] {
  const { label } = parseQuerySurface(userRaw);
  const q = label || 'this topic';
  return [
    `What factual detail anchors the clearest answer to ${q}?`,
    `What's easy to get wrong when reading sources about ${q}?`,
    `What comparison makes ${q} click faster?`,
    `What sharper sub-question would you ask yourself about ${q}?`,
    `What should still be verified or cross-checked for ${q}?`,
  ];
}

function buildFollowUpQuestions(
  topicsRaw: string[],
  assistantBodyForHint: string,
  userHint: string,
  flavor: FollowUpFlavor
): string[] {
  let topics = topicsRaw.length > 0 ? [...topicsRaw] : ([] as string[]);
  const seedFallback = fallbackTopicSeed(plainish(assistantBodyForHint));
  if (topics.length === 0 && seedFallback) topics = [seedFallback];

  const t0 = topics[0]?.trim();
  const plainAnswer = plainish(assistantBodyForHint);

  if (!t0) {
    return takeDistinct(anchorOnlyFallback(userHint), FOLLOW_UP_MAX);
  }

  const lines =
    flavor === 'narrative'
      ? narrativeFollowUps(topics, userHint, plainAnswer)
      : flavor === 'work'
        ? workFollowUps(topics, userHint, plainAnswer)
        : flavor === 'research'
          ? researchFollowUps(topics, userHint, plainAnswer)
          : flavor === 'technical'
            ? technicalFollowUps(topics, userHint, plainAnswer)
            : generalFollowUps(topics, userHint, plainAnswer);

  return takeDistinct(lines, FOLLOW_UP_MAX);
}

/** Light-weight gate so “hi”, thanks, tiny talk, etc. skip follow-ups without a Worker round-trip. */
function isTrivialSmallTalk(userRaw: string): boolean {
  const t = userRaw.trim();
  if (t.length === 0) return true;
  const low = t.toLowerCase().replace(/^[\s"'“”‘’[\]()]+|['"“”‘’[\]()]+$/g, '');

  if (low.length <= 40) {
    const onePhrase =
      /^(hi|hello|hey|howdy|yo|good\s+(morning|afternoon|evening))\b([\s,!?.]|$)/i.test(low);
    const thanks = /^thx|^thanks!?|^thank you\b/i.test(low);
    const bye = /^bye\b|^goodbye|^see you\b/i.test(low);
    const polite = /^ok+!?$|^okay!?$|^k!?$|^sure!?$|^cool!?$|^nice!?$|^got it!?$/i.test(low);
    const shortYesNo =
      /^y(es|ep|eah)?!?$/i.test(low) || /^no(p|pe)?!?$/i.test(low) || /^(nah|uh-?uh|sure)\b!?$/i.test(low);
    if (onePhrase && low.replace(/[^\w\s]/gu, '').split(/\s+/).filter(Boolean).length <= 4) return true;
    if (thanks && low.length < 42) return true;
    if (bye && low.length < 42) return true;
    if (polite || shortYesNo) return true;

    const wordCount = low.split(/\s+/).filter(Boolean).length;
    if (wordCount <= 3 && low.length <= 28) return true;
  }
  return false;
}

/** Assistant reply substantive enough that follow-ups are useful. */
function isSubstantiveAssistantReply(assistantMd: string, plain: string): boolean {
  const words = plain.split(/\s+/).filter((w) => w.replace(/[^\w]/g, '').length >= 2);
  const wordCount = words.length;
  const hasBoldTopics = extractBold(assistantMd).length > 0;
  const hasQuotedBits = extractQuoted(assistantMd).length > 0;
  const hasProper = extractProperNouns(plain).length > 0;

  if (wordCount >= 45) return true;
  if (wordCount >= 24 && (hasProper || hasBoldTopics)) return true;
  if (wordCount >= 16 && (hasBoldTopics || hasQuotedBits)) return true;

  const lead = answerLeadSentence(plain, 200).toLowerCase();
  const canned =
    /\bhow can i help\b/.test(lead) ||
    /\bhow may i help\b/.test(lead) ||
    /\bwhat can i do for you\b/.test(lead) ||
    /\bwhat would you like\b/.test(lead) ||
    /\bwhat do you want to\b/.test(lead) ||
    /\bwhat'?s up\b/.test(lead) ||
    /\bgood to (?:meet|see) you\b/.test(lead) ||
    /\b(is there anything|anything else)\b/.test(lead) ||
    /\blet me know (?:if )?what\b/.test(lead) ||
    /\bi'?m here\b/.test(lead) ||
    /\bhere if you want\b/.test(lead) ||
    /\bdig into\b/.test(lead) ||
    /\bprocessing some news\b/.test(lead);
  if (canned && wordCount < 70) return false;

  return wordCount >= 18 && !canned;
}

function shouldSuggestFollowUps(userRaw: string, assistantBodyMd: string, assistantPlain: string): boolean {
  if (!isSubstantiveAssistantReply(assistantBodyMd, assistantPlain)) return false;
  if (!isTrivialSmallTalk(userRaw)) return true;
  const wc = assistantPlain.split(/\s+/).filter((w) => w.replace(/[^\w]/g, '').length >= 2).length;
  return wc >= 55;
}

/** Same lightweight gate as {@link deriveFollowUpQuestions}; use before Worker follow-up fetch. */
export function shouldOfferFollowUpSuggestions(opts: {
  lastUser?: string | null;
  lastAssistant?: string | null;
}): boolean {
  const u = opts.lastUser?.trim() ?? '';
  const aRaw = opts.lastAssistant?.trim() ?? '';
  if (!aRaw) return false;
  const body = cleanBody(aRaw);
  const plain = plainish(body);
  return shouldSuggestFollowUps(u, body, plain);
}

export function deriveFollowUpQuestions(opts: {
  lastUser?: string | null;
  lastAssistant?: string | null;
}): string[] {
  const u = opts.lastUser?.trim() ?? '';
  const aRaw = opts.lastAssistant?.trim() ?? '';
  if (!aRaw) return [];

  const rawTrim = aRaw.trim();
  const strippedForSources = stripInlineSiteCitationLines(rawTrim);
  const { sourcesText } = splitTrailingWebSourcesMarkdown(strippedForSources);
  const hadTrailingWebSources = !!(sourcesText?.trim());

  const body = cleanBody(aRaw);
  const plain = plainish(body);
  if (!shouldSuggestFollowUps(u, body, plain)) return [];

  const flavor = inferFollowUpFlavor({
    userRaw: u,
    assistantMdUnclean: rawTrim,
    plainAnswer: plain,
    hadTrailingWebSources,
  });

  const bold = extractBold(body);
  const quoted = extractQuoted(body);
  const proper = extractProperNouns(plain);
  const acronyms = extractLikelyAcronyms(plain);
  const fromUser = extractFromUserQuestion(u);
  const headings = extractH2Topics(body);

  const ansFirst = uniqShort([...bold, ...quoted, ...proper, ...acronyms], 2, 80);
  const userTokens = uniqShort(fromUser, 2, 80);
  const prioritizeUser = userTokens.length > 0;
  const topics = uniqShort(
    [
      ...headings.slice(0, 3),
      ...(prioritizeUser ? [...userTokens, ...ansFirst] : [...ansFirst, ...userTokens]),
    ],
    2,
    80
  ).slice(0, 10);

  return buildFollowUpQuestions(topics, body, u, flavor);
}
