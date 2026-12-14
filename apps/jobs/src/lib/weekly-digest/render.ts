import { escapeHtml, renderPaperEmail, type WeeklyDigestMeeting, type WeeklyDigestPayload } from '@paper/shared';
import type { WeekInReview } from '../openrouter-weekly-digest';
import type { MeetingFacts } from './summary-sections';

/** Totals across the email (the per-meeting lists are already capped by the parser). */
const MAX_ACTION_ITEMS = 30;
const MAX_DECISIONS = 20;

export type DigestMeetingEntry = { meeting: WeeklyDigestMeeting } & MeetingFacts;

const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
const S = {
  h2: `margin:0 0 12px;color:#171717;font:600 12px/1.4 ${SANS};letter-spacing:0.08em;text-transform:uppercase;`,
  rule: 'margin:22px 0;border:0;border-top:1px solid #e5e5e5;',
  item: 'margin:0 0 14px;',
  title: `color:#171717;font:600 15px/1.5 ${SANS};text-decoration:underline;`,
  meta: `margin:2px 0 0;color:#737373;font:400 13px/1.5 ${SANS};`,
  body: `margin:4px 0 0;color:#525252;font:400 14px/1.6 ${SANS};`,
  li: `margin:0 0 8px;color:#525252;font:400 14px/1.6 ${SANS};`,
  muted: `margin:0;color:#737373;font:400 13px/1.6 ${SANS};`,
  sub: `margin:14px 0 6px;color:#171717;font:600 14px/1.5 ${SANS};`,
  link: 'color:#171717;text-decoration:underline;',
  footer: `margin:16px 0 0;color:#737373;font:400 12px/1.6 ${SANS};`,
} as const;

function formatter(timeZone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, ...opts });
  } catch {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts });
  }
}

/** "Mon, Dec 14, 10:00 AM" in the user's timezone. */
export function meetingDateLabel(recordedAtSec: number, timeZone: string): string {
  return formatter(timeZone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(
    recordedAtSec * 1000
  );
}

/** "45 min", "3 hr 20 min", "2 hr". */
export function formatDigestDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return s === 0 ? '0 min' : `${s} sec`;
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

type FlatAction = { owner: string | null; task: string; meeting: WeeklyDigestMeeting };
type FlatDecision = { text: string; meeting: WeeklyDigestMeeting };

function flatten(entries: DigestMeetingEntry[]): { actions: FlatAction[]; decisions: FlatDecision[] } {
  return {
    actions: entries.flatMap((e) => e.actions.map((a) => ({ ...a, meeting: e.meeting }))),
    decisions: entries.flatMap((e) => e.decisions.map((text) => ({ text, meeting: e.meeting }))),
  };
}

export function renderWeeklyDigestEmail(input: {
  digest: WeeklyDigestPayload;
  entries: DigestMeetingEntry[];
  review: WeekInReview | null;
}): { subject: string; html: string; text: string } {
  const { digest, entries, review } = input;
  const tz = digest.timeZone;
  const meetingsLabel = plural(digest.totals.meetings, 'meeting');
  const durationLabel = formatDigestDuration(digest.totals.durationSec);
  // The window ends at Saturday 18:00; label the week by that Saturday.
  const weekEnding = formatter(tz, { weekday: 'long', month: 'short', day: 'numeric' }).format(digest.windowEndSec * 1000);
  const subject = `Your week in Paper: ${meetingsLabel}, ${durationLabel}`;
  const intro = `${meetingsLabel}, ${durationLabel} recorded in the week ending ${weekEnding}.`;
  const more = digest.totals.meetings - entries.length;
  const { actions, decisions } = flatten(entries);
  const shownActions = actions.slice(0, MAX_ACTION_ITEMS);
  const shownDecisions = decisions.slice(0, MAX_DECISIONS);
  const dashboardUrl = `${digest.appUrl}/dashboard`;

  // HTML ------------------------------------------------------------------------------------------
  const from = (m: WeeklyDigestMeeting) =>
    ` <span style="color:#737373;">· <a href="${escapeHtml(m.url)}" style="color:#737373;text-decoration:underline;">${escapeHtml(m.title)}</a></span>`;
  const sections: string[] = [];
  sections.push(
    `<h2 style="${S.h2}">Meetings</h2>` +
      entries
        .map((e) => {
          const meta = [meetingDateLabel(e.meeting.recordedAt, tz), e.meeting.durationSec ? formatDigestDuration(e.meeting.durationSec) : null]
            .filter(Boolean)
            .join(' · ');
          return (
            `<div style="${S.item}"><a href="${escapeHtml(e.meeting.url)}" style="${S.title}">${escapeHtml(e.meeting.title)}</a>` +
            `<p style="${S.meta}">${escapeHtml(meta)}</p>` +
            `<p style="${S.body}">${escapeHtml(e.gist ?? 'No summary yet.')}</p></div>`
          );
        })
        .join('') +
      (more > 0
        ? `<p style="${S.muted}">And ${escapeHtml(plural(more, 'more meeting'))} in <a href="${escapeHtml(dashboardUrl)}" style="${S.link}">Paper</a>.</p>`
        : '')
  );
  if (shownActions.length > 0) {
    sections.push(
      `<h2 style="${S.h2}">Open action items</h2>` +
        shownActions
          .map(
            (a) =>
              `<p style="${S.li}">${escapeHtml(a.task)}${a.owner ? ` <span style="color:#171717;">(${escapeHtml(a.owner)})</span>` : ''}${from(a.meeting)}</p>`
          )
          .join('') +
        (actions.length > shownActions.length
          ? `<p style="${S.muted}">And ${escapeHtml(plural(actions.length - shownActions.length, 'more item'))} in your meeting summaries.</p>`
          : '')
    );
  }
  if (shownDecisions.length > 0) {
    sections.push(
      `<h2 style="${S.h2}">Key decisions</h2>` +
        shownDecisions.map((d) => `<p style="${S.li}">${escapeHtml(d.text)}${from(d.meeting)}</p>`).join('') +
        (decisions.length > shownDecisions.length
          ? `<p style="${S.muted}">And ${escapeHtml(plural(decisions.length - shownDecisions.length, 'more decision'))} in your meeting summaries.</p>`
          : '')
    );
  }
  if (review) {
    const list = (label: string, items: string[]) =>
      items.length === 0 ? '' : `<p style="${S.sub}">${escapeHtml(label)}</p>` + items.map((x) => `<p style="${S.li}">${escapeHtml(x)}</p>`).join('');
    sections.push(
      `<h2 style="${S.h2}">Week in review</h2>` +
        `<p style="${S.muted}">Written by AI from your meeting summaries. Check before acting on it.</p>` +
        list('Recurring themes', review.themes) +
        list('Looks unresolved', review.unresolved) +
        list('Suggested next steps', review.nextSteps.map((s, i) => `${i + 1}. ${s}`))
    );
  }
  const html = renderPaperEmail({
    preheader: intro,
    eyebrow: 'Weekly digest',
    title: 'Your week in meetings',
    intro,
    bodyHtml: sections.join(`<hr style="${S.rule}" />`),
    ctaLabel: 'Open Paper',
    ctaUrl: dashboardUrl,
    footnote: `Sent on Saturdays at 6 PM (${tz}) when you recorded meetings that week.`,
    footerHtml:
      `<p style="${S.footer}"><a href="${escapeHtml(digest.settingsUrl)}" style="color:#737373;text-decoration:underline;">Email settings</a>` +
      ` · <a href="${escapeHtml(digest.unsubscribeUrl)}" style="color:#737373;text-decoration:underline;">Unsubscribe from the weekly digest</a></p>`,
  });

  // Plain text ------------------------------------------------------------------------------------
  const t: string[] = ['Your week in meetings', intro, '', 'MEETINGS'];
  for (const e of entries) {
    const meta = [meetingDateLabel(e.meeting.recordedAt, tz), e.meeting.durationSec ? formatDigestDuration(e.meeting.durationSec) : null]
      .filter(Boolean)
      .join(' · ');
    t.push(`- ${e.meeting.title} (${meta})`, `  ${e.gist ?? 'No summary yet.'}`, `  ${e.meeting.url}`);
  }
  if (more > 0) t.push(`And ${plural(more, 'more meeting')} in Paper: ${dashboardUrl}`);
  if (shownActions.length > 0) {
    t.push('', 'OPEN ACTION ITEMS');
    for (const a of shownActions) t.push(`- ${a.task}${a.owner ? ` (${a.owner})` : ''} · ${a.meeting.title}`);
    if (actions.length > shownActions.length) t.push(`And ${plural(actions.length - shownActions.length, 'more item')}.`);
  }
  if (shownDecisions.length > 0) {
    t.push('', 'KEY DECISIONS');
    for (const d of shownDecisions) t.push(`- ${d.text} · ${d.meeting.title}`);
    if (decisions.length > shownDecisions.length) t.push(`And ${plural(decisions.length - shownDecisions.length, 'more decision')}.`);
  }
  if (review) {
    t.push('', 'WEEK IN REVIEW (written by AI from your meeting summaries; check before acting on it)');
    if (review.themes.length) t.push('Recurring themes:', ...review.themes.map((x) => `- ${x}`));
    if (review.unresolved.length) t.push('Looks unresolved:', ...review.unresolved.map((x) => `- ${x}`));
    if (review.nextSteps.length) t.push('Suggested next steps:', ...review.nextSteps.map((x, i) => `${i + 1}. ${x}`));
  }
  t.push(
    '',
    `Open Paper: ${dashboardUrl}`,
    '',
    `Sent on Saturdays at 6 PM (${tz}) when you recorded meetings that week.`,
    `Email settings: ${digest.settingsUrl}`,
    `Unsubscribe from the weekly digest: ${digest.unsubscribeUrl}`
  );
  return { subject, html, text: `${t.join('\n')}\n` };
}
