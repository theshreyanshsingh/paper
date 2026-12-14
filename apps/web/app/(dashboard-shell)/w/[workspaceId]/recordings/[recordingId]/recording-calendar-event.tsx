'use client';

import type { RecordingCalendarEvent } from '@paper/shared';
import { useState } from 'react';

/** Attendees shown before "+N more". */
const COLLAPSED_COUNT = 8;

/**
 * The Google Calendar event this recording was matched to when it started: its title and who was
 * invited (name, else email). Display only; these people are not given access or emailed.
 */
export function RecordingCalendarEventInfo(props: { event: RecordingCalendarEvent; label: string }) {
  const { event, label } = props;
  const [expanded, setExpanded] = useState(false);
  const people = event.attendees.flatMap((a, i) => {
    const name = a.name?.trim() || a.email?.trim();
    return name ? [{ key: `${i}:${a.email ?? name}`, name, email: a.email }] : [];
  });
  const shown = expanded ? people : people.slice(0, COLLAPSED_COUNT);
  const hidden = people.length - shown.length;

  return (
    <div className="min-w-0 text-xs leading-snug text-neutral-600">
      <p className="min-w-0 truncate">
        <span className="text-neutral-500">{label}:</span>{' '}
        <span className="font-medium text-neutral-800">{event.title?.trim() || '(No title)'}</span>
      </p>
      {people.length > 0 ? (
        <ul aria-label="Invited" className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-neutral-600">
          {shown.map((p, i) => (
            <li key={p.key} title={p.email && p.email !== p.name ? p.email : undefined}>
              {p.name}
              {i < shown.length - 1 || hidden > 0 ? ',' : ''}
            </li>
          ))}
          {hidden > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="rounded-md px-2 py-1 text-xs font-medium text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-900"
              >
                +{hidden} more
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
