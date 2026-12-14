import { describe, expect, test } from 'bun:test';
import { singleFlight } from '../src/lib/single-flight';

describe('singleFlight', () => {
  test('a double click runs the action once', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const f = singleFlight(async () => {
      calls++;
      await new Promise<void>((r) => {
        release = r;
      });
    });
    expect(f.run()).toBe(true);
    // Second click in the same task, before the action's first await resolved.
    expect(f.run()).toBe(false);
    expect(f.busy).toBe(true);
    expect(calls).toBe(1);
    release();
    await f.done;
    expect(f.busy).toBe(false);
    expect(f.run()).toBe(true);
    expect(calls).toBe(2);
    release();
    await f.done;
  });

  test('a failing action frees the guard and leaves no unhandled rejection', async () => {
    const original = console.warn;
    console.warn = () => undefined;
    try {
      const f = singleFlight(async () => {
        throw new Error('boom');
      });
      expect(f.run()).toBe(true);
      await f.done;
      expect(f.busy).toBe(false);
      expect(f.run()).toBe(true);
      await f.done;
    } finally {
      console.warn = original;
    }
  });
});
