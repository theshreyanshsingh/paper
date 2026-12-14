import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWeekInReviewInput,
  generateWeekInReviewLlm,
  parseWeekInReview,
  WEEK_IN_REVIEW_MAX_INPUT_CHARS,
  type WeekInReviewMeeting,
} from './openrouter-weekly-digest';

function meeting(i: number, size: number): WeekInReviewMeeting {
  return {
    title: `Meeting ${i}`,
    dateLabel: `Mon, Dec ${i}`,
    sections: { general: `General ${i} `.repeat(size), topics: `Topic ${i}\n`.repeat(size), actions: '', decisions: '' },
    actions: [{ owner: 'Ana', task: `Task ${i}` }],
    decisions: [`Decision ${i}`],
  };
}

describe('buildWeekInReviewInput', () => {
  it('passes a small week through whole', () => {
    const input = buildWeekInReviewInput([meeting(1, 2), meeting(2, 2)]);
    expect(input).toContain('Notes on 2 meetings');
    expect(input).toContain('### 2. Meeting 2 (Mon, Dec 2)');
    expect(input).toContain('Action items: Ana: Task 1');
    expect(input).toContain('Decisions: Decision 2');
  });

  it('never exceeds the cap and keeps every meeting when the week is large', () => {
    const many = Array.from({ length: 50 }, (_, i) => meeting(i + 1, 400));
    const input = buildWeekInReviewInput(many);
    expect(input.length).toBeLessThanOrEqual(WEEK_IN_REVIEW_MAX_INPUT_CHARS);
    for (let i = 1; i <= 50; i++) expect(input).toContain(`### ${i}. Meeting ${i} `);
  });
});

describe('parseWeekInReview', () => {
  it('accepts fenced JSON, trims lists to their limits and drops non-strings', () => {
    const r = parseWeekInReview(
      '```json\n{"themes":["A","B","C","D","E"],"unresolved":["**x**", 3],"nextSteps":["1","2","3","4"]}\n```'
    );
    expect(r).toEqual({ themes: ['A', 'B', 'C', 'D'], unresolved: ['x'], nextSteps: ['1', '2', '3'] });
  });

  it('returns null for prose, broken JSON, or all-empty lists', () => {
    expect(parseWeekInReview('Here is your week!')).toBeNull();
    expect(parseWeekInReview('{"themes": [')).toBeNull();
    expect(parseWeekInReview('{"themes": [], "unresolved": [], "nextSteps": []}')).toBeNull();
  });
});

describe('generateWeekInReviewLlm', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    process.env.OPENROUTER_SUMMARY_MODEL = 'test/summary-model';
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.unstubAllGlobals();
  });

  it('makes one chat call with the summary model, the shared headers and an anti-invention prompt', async () => {
    const f = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: '{"themes":["Launch"],"unresolved":[],"nextSteps":["Ship"]}' } }] })
    );
    vi.stubGlobal('fetch', f);
    const r = await generateWeekInReviewLlm('x'.repeat(WEEK_IN_REVIEW_MAX_INPUT_CHARS + 5_000));
    expect(r).toEqual({ themes: ['Launch'], unresolved: [], nextSteps: ['Ship'] });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/chat\/completions$/);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer or-test');
    expect(headers['X-Title']).toBeTruthy();
    const body = JSON.parse(String(init.body)) as { model: string; messages: Array<{ role: string; content: string }> };
    expect(body.model).toBe('test/summary-model');
    expect(body.messages[0]!.content).toMatch(/Never invent/);
    expect(body.messages[1]!.content.length).toBe(WEEK_IN_REVIEW_MAX_INPUT_CHARS);
  });

  it('skips without a key and throws on an unusable reply', async () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(await generateWeekInReviewLlm('notes')).toBeUndefined();
    process.env.OPENROUTER_API_KEY = 'or-test';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ choices: [{ message: { content: 'sorry' } }] })));
    await expect(generateWeekInReviewLlm('notes')).rejects.toThrow(/no usable JSON/);
  });
});
