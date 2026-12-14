import { describe, expect, it } from 'vitest';
import { meetingFacts, splitSummarySections, stripInlineMarkdown } from './summary-sections';

const AI_SUMMARY = `## General summary

The team reviewed the Q1 launch plan for the mobile app and agreed to move the beta to March 3. Priya will own the rollout checklist.

## Main topics

### Launch timeline
- Beta moves from Feb 24 to **March 3** (12:40)
- QA needs one more week for payments

### Pricing
- Discussed a [starter tier](https://example.com)

## Action items

| Owner | Task |
| --- | --- |
| Priya | Draft the rollout checklist by Friday |
| Unassigned | Confirm the App Store review timeline |

## Key decisions

- Beta launch moves to March 3.
- Payments QA gets one extra week.
`;

describe('meetingFacts', () => {
  it('reads the gist, action items and decisions from the generated summary format', () => {
    expect(meetingFacts(AI_SUMMARY)).toEqual({
      gist: 'The team reviewed the Q1 launch plan for the mobile app and agreed to move the beta to March 3.',
      actions: [
        { owner: 'Priya', task: 'Draft the rollout checklist by Friday' },
        { owner: null, task: 'Confirm the App Store review timeline' },
      ],
      decisions: ['Beta launch moves to March 3.', 'Payments QA gets one extra week.'],
    });
  });

  it('drops the "nothing found" placeholders the summary prompt emits', () => {
    const md = `## General summary

Short sync.

## Action items

| Owner | Task |
| --- | --- |
| — | *No follow-ups were identified* |

## Key decisions

*No explicit decisions were captured.*
`;
    expect(meetingFacts(md)).toEqual({ gist: 'Short sync.', actions: [], decisions: [] });
  });

  it('handles user-edited summaries: bullets, checked boxes are done, prose decisions', () => {
    const md = `## General summary

**Hiring** sync for the design role. We compared two finalists.

## Action items

- [x] Send the offer to Sam
- [ ] Schedule onsite for Lee
- Update the job post

## Key decisions

We will hire Sam.
`;
    expect(meetingFacts(md)).toEqual({
      gist: 'Hiring sync for the design role.',
      actions: [
        { owner: null, task: 'Schedule onsite for Lee' },
        { owner: null, task: 'Update the job post' },
      ],
      decisions: ['We will hire Sam.'],
    });
  });

  it('uses text without headings as the gist and copes with empty input', () => {
    expect(meetingFacts('Just some notes about the roadmap. More text follows here.').gist).toBe(
      'Just some notes about the roadmap.'
    );
    expect(meetingFacts(null)).toEqual({ gist: null, actions: [], decisions: [] });
    expect(meetingFacts('   ')).toEqual({ gist: null, actions: [], decisions: [] });
  });

  it('caps a very long gist on a word boundary', () => {
    const gist = meetingFacts(`## General summary\n\n${'word '.repeat(200)}`).gist!;
    expect(gist.length).toBeLessThanOrEqual(220);
    expect(gist.endsWith('…')).toBe(true);
  });
});

describe('splitSummarySections', () => {
  it('keeps ### sub-headings inside their section and ignores unknown top-level sections', () => {
    const s = splitSummarySections(`${AI_SUMMARY}\n## Attendees\n\n- Priya\n`);
    expect(s.topics).toContain('### Pricing');
    expect(s.decisions).not.toContain('Attendees');
    expect(s.decisions).not.toContain('Priya\n');
  });
});

describe('stripInlineMarkdown', () => {
  it('removes emphasis, links, code and timestamps', () => {
    expect(stripInlineMarkdown('Beta moves **to** [March 3](https://x.test) `now` (12:40) _soon_.')).toBe(
      'Beta moves to March 3 now soon.'
    );
  });
});
