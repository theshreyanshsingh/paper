import { describe, expect, test } from 'bun:test';
import { createSegmenter, type RecorderLike } from '../src/offscreen/segmenter';

/**
 * A MediaRecorder stand-in on a shared clock. Every recorder that is `recording` at a tick "hears"
 * that tick, so the test can check that each moment of the capture lands in exactly one part.
 */
class FakeRecorder implements RecorderLike {
  state: RecordingState = 'inactive';
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: ((event: Event) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  heard: number[] = [];
  /** `stop()` fires `onstop` only when the test calls `flush()` (MediaRecorder stops asynchronously). */
  stopPending = false;
  constructor(
    readonly id: number,
    private readonly opts: { failStart?: boolean } = {}
  ) {}
  timeslice: number | undefined;
  /** Ticks already handed over by `emitChunk`. */
  private delivered = 0;
  start(timeslice?: number): void {
    if (this.opts.failStart) throw new Error('NotSupportedError');
    this.timeslice = timeslice;
    this.state = 'recording';
  }
  pause(): void {
    if (this.state === 'recording') this.state = 'paused';
  }
  resume(): void {
    if (this.state === 'paused') this.state = 'recording';
  }
  /** A timeslice elapsed: hand over what was heard since the last chunk. */
  emitChunk(): void {
    const fresh = this.heard.slice(this.delivered);
    if (fresh.length === 0) return;
    this.delivered = this.heard.length;
    this.ondataavailable?.({ data: new Blob([JSON.stringify(fresh)], { type: 'video/webm' }) } as BlobEvent);
  }
  stop(): void {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.stopPending = true;
  }
  /** Deliver the recorded data and fire `stop`, like the encoder finishing. */
  flush(): void {
    if (!this.stopPending) return;
    this.stopPending = false;
    if (this.heard.length > 0) {
      const blob = new Blob([JSON.stringify(this.heard)], { type: 'video/webm' });
      this.ondataavailable?.({ data: blob } as BlobEvent);
    }
    this.onstop?.(new Event('stop'));
  }
  /** The recorder stops on its own (encoder error, track change). */
  crash(): void {
    this.state = 'inactive';
    this.stopPending = true;
    this.flush();
  }
}

/** Manual timers: `advance(ms)` runs due callbacks in order. */
function manualTimers() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = ++seq;
        timers.set(id, { at: now + ms, fn });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (id: ReturnType<typeof setTimeout>) => {
        timers.delete(id as unknown as number);
      },
    },
    advance(ms: number, onTick?: (t: number) => void) {
      const end = now + ms;
      while (now < end) {
        now += 1;
        for (const [id, t] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
          if (t.at <= now) {
            timers.delete(id);
            t.fn();
          }
        }
        onTick?.(now);
      }
    },
    get now() {
      return now;
    },
  };
}

async function partsOf(blobs: Blob[]): Promise<number[][]> {
  return Promise.all(blobs.map(async (b) => JSON.parse(await b.text()) as number[]));
}

describe('createSegmenter', () => {
  test('starts the next part before stopping the previous one, so every tick lands in exactly one part', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 100,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => {
        throw new Error('unexpected fatal');
      },
      log: () => undefined,
    });
    seg.start();
    const hear = (t: number) => {
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
      // Encoders finish a few ticks after stop() (out of order on purpose for the first ones).
      for (const r of recorders) if (r.stopPending && t % 7 === 0) r.flush();
    };
    clock.advance(350, hear);
    const done = seg.stop();
    for (const r of recorders) r.flush();
    await done;

    expect(recorders.length).toBe(4);
    const heard = (await partsOf(parts)).flat();
    // No tick lost, none duplicated, all in order.
    expect(heard).toEqual(Array.from({ length: 350 }, (_, i) => i + 1));
    // Each part is its own recorder (its own WebM header).
    expect(parts.length).toBe(4);
  });

  test('with overlapMs, the previous part keeps recording that long: nothing lost, only the overlap heard twice', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 100,
      overlapMs: 8,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => {
        throw new Error('unexpected fatal');
      },
      log: () => undefined,
    });
    seg.start();
    const hear = (t: number) => {
      // Never more than two recorders at once.
      expect(recorders.filter((r) => r.state === 'recording').length).toBeLessThanOrEqual(2);
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
      for (const r of recorders) if (r.stopPending && t % 7 === 0) r.flush();
    };
    clock.advance(350, hear);
    const done = seg.stop();
    for (const r of recorders) r.flush();
    await done;

    const heardParts = await partsOf(parts);
    expect(heardParts.length).toBe(4);
    // Every tick is in some part, in order.
    expect([...new Set(heardParts.flat())]).toEqual(Array.from({ length: 350 }, (_, i) => i + 1));
    // Each part runs on 8 ticks past the next part's start, and no further.
    for (let i = 0; i < heardParts.length - 1; i++) {
      const tail = heardParts[i]!.filter((t) => heardParts[i + 1]!.includes(t));
      expect(tail.length).toBe(8);
    }
  });

  test('stop() during the overlap stops both recorders at once', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 100,
      overlapMs: 50,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg.start();
    clock.advance(120, (t) => {
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
    });
    expect(recorders.map((r) => r.state)).toEqual(['recording', 'recording']);
    const done = seg.stop();
    expect(recorders.map((r) => r.state)).toEqual(['inactive', 'inactive']);
    for (const r of recorders) r.flush();
    await done;
    expect(parts.length).toBe(2);
  });

  test('hands parts over in capture order even when an older recorder stops last', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 10,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg.start();
    clock.advance(25, (t) => {
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
    });
    const done = seg.stop();
    // Finish newest first.
    for (const r of [...recorders].reverse()) r.flush();
    await done;
    const heard = await partsOf(parts);
    // A cut at t happens before t is heard: parts start at 1, 10 and 20.
    expect(heard.map((p) => p[0])).toEqual([1, 10, 20]);
  });

  test('keeps recording in the current part when the next recorder cannot start, then retries', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    let failNext = false;
    const seg = createSegmenter({
      partMs: 10,
      retryMs: 3,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length, { failStart: failNext });
        if (failNext) {
          failNext = false;
          throw new Error('cannot create');
        }
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg.start();
    failNext = true;
    clock.advance(20, (t) => {
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
      for (const r of recorders) r.flush();
    });
    const done = seg.stop();
    for (const r of recorders) r.flush();
    await done;
    const heard = await partsOf(parts);
    // The cut at t=10 failed and was retried at t=13: the first part kept recording until then.
    expect(heard[0]).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(heard.flat()).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  test('a recorder that stops on its own is replaced; repeated failures end the recording', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    let fatal: unknown = null;
    let creatable = true;
    const seg = createSegmenter({
      partMs: 1_000,
      timers: clock.timers,
      createRecorder: () => {
        if (!creatable) throw new Error('stream ended');
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: (e) => {
        fatal = e;
      },
      log: () => undefined,
    });
    seg.start();
    clock.advance(5, (t) => recorders[0]!.heard.push(t));
    recorders[0]!.crash();
    expect(recorders.length).toBe(2);
    expect(recorders[1]!.state).toBe('recording');
    expect(fatal).toBeNull();

    creatable = false;
    recorders[1]!.heard.push(6);
    recorders[1]!.crash();
    expect(fatal).toBeInstanceOf(Error);
    expect(seg.stopped).toBe(true);
    await seg.stop();
    expect((await partsOf(parts)).flat()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('closing the meeting tab: everything recorded up to the close is handed over once, nothing after', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 1_000,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg.start();
    clock.advance(1_500, (t) => {
      // A part boundary stopped the previous recorder: its encoder hands the part over.
      recorders.forEach((r) => r.flush());
      recorders.filter((r) => r.state === 'recording').forEach((r) => r.heard.push(t));
    });
    // The tab closes: its tracks end, so Chrome stops the recorder on its own (its last data comes
    // a moment later), and the track-ended handler stops the segmenter (finishRecording).
    const live = recorders[recorders.length - 1]!;
    live.state = 'inactive';
    live.stopPending = true;
    const done = seg.stop();
    live.flush();
    await done;
    const heard = (await partsOf(parts)).flat();
    expect(heard).toEqual(Array.from({ length: 1_500 }, (_, i) => i + 1));
    // No new part was started on the dead capture.
    expect(recorders.length).toBe(2);
  });

  test('closing the meeting tab when the recorder reports its stop first: the last part still arrives', async () => {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    let captureEnded = false;
    let finished: Promise<void> | null = null;
    const seg = createSegmenter({
      partMs: 1_000,
      timers: clock.timers,
      createRecorder: () => {
        // A recorder on an ended capture cannot start.
        if (captureEnded) throw new Error('NotSupportedError: the stream is inactive');
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      // Like the recorder: on a fatal error, finish the recording (stop and wait for the parts).
      onFatal: () => {
        finished = seg.stop();
      },
      log: () => undefined,
    });
    seg.start();
    clock.advance(700, (t) => recorders[0]!.heard.push(t));
    captureEnded = true;
    recorders[0]!.crash();
    expect(finished).not.toBeNull();
    await finished;
    expect((await partsOf(parts)).flat()).toEqual(Array.from({ length: 700 }, (_, i) => i + 1));
    // The track-ended handler's stop afterwards changes nothing.
    await seg.stop();
    expect(parts.length).toBe(1);
  });

  test('stop() settles even if a recorder never fires stop, keeping the data it delivered', async () => {
    const clock = manualTimers();
    const parts: Blob[] = [];
    let rec: FakeRecorder | null = null;
    const seg = createSegmenter({
      partMs: 1_000,
      stopTimeoutMs: 50,
      timers: clock.timers,
      createRecorder: () => (rec = new FakeRecorder(0)),
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg.start();
    // Data arrived, but the stop event never will.
    rec!.ondataavailable?.({ data: new Blob(['[1]'], { type: 'video/webm' }) } as BlobEvent);
    const done = seg.stop();
    let settled = false;
    void done.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    clock.advance(50);
    await done;
    expect(parts.length).toBe(1);
  });

  test('skips empty parts and throws if the first recorder cannot start', async () => {
    const clock = manualTimers();
    const parts: Blob[] = [];
    const seg = createSegmenter({
      partMs: 10,
      timers: clock.timers,
      createRecorder: () => new FakeRecorder(0, { failStart: true }),
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    expect(() => seg.start()).toThrow();

    const recs: FakeRecorder[] = [];
    const seg2 = createSegmenter({
      partMs: 10,
      timers: clock.timers,
      createRecorder: () => {
        const r = new FakeRecorder(recs.length);
        recs.push(r);
        return r;
      },
      onPart: (b) => parts.push(b),
      onFatal: () => undefined,
      log: () => undefined,
    });
    seg2.start();
    const done = seg2.stop();
    for (const r of recs) r.flush();
    await done;
    expect(parts.length).toBe(0);
  });
});


describe('pause and resume', () => {
  function setup(partMs = 100) {
    const clock = manualTimers();
    const recorders: FakeRecorder[] = [];
    const parts: Blob[] = [];
    const ordinals: number[] = [];
    const chunks: Array<{ ordinal: number; blob: Blob }> = [];
    const seg = createSegmenter({
      partMs,
      timesliceMs: 25,
      timers: clock.timers,
      now: () => clock.now,
      createRecorder: () => {
        const r = new FakeRecorder(recorders.length);
        recorders.push(r);
        return r;
      },
      onPart: (b, ordinal) => {
        parts.push(b);
        ordinals.push(ordinal);
      },
      onChunk: (ordinal, blob) => chunks.push({ ordinal, blob }),
      onFatal: () => {
        throw new Error('unexpected fatal');
      },
      log: () => undefined,
    });
    const hear = (t: number) => {
      for (const r of recorders) if (r.state === 'recording') r.heard.push(t);
      for (const r of recorders) if (r.stopPending) r.flush();
    };
    return { clock, recorders, parts, ordinals, chunks, seg, hear };
  }

  test('a pause keeps nothing and does not end the part early: every part holds partMs of recorded time', async () => {
    const { clock, parts, ordinals, seg, hear } = setup();
    seg.start();
    clock.advance(50, hear);
    expect(seg.pause()).toBe(true);
    expect(seg.paused).toBe(true);
    clock.advance(500, hear); // paused: no tick is kept and no cut happens
    expect(parts).toHaveLength(0);
    expect(seg.resume()).toBe(true);
    clock.advance(149, hear);
    const done = seg.stop();
    clock.advance(5, hear);
    await done;
    const got = await partsOf(parts);
    expect(got).toHaveLength(2);
    // Same length as an unpaused first part (ticks 1..99 here: the cut at 100 lands before tick 100).
    expect(got[0]).toHaveLength(99);
    expect(got[0]![49]).toBe(50);
    expect(got[0]![50]).toBe(551);
    expect(got[1]![0]).toBe(600);
    expect(got[1]).toHaveLength(100);
    expect(ordinals).toEqual([0, 1]);
    // Nothing heard while paused, nothing lost around it.
    expect(got.flat().some((t) => t > 50 && t <= 550)).toBe(false);
  });

  test('stop while paused still delivers the part', async () => {
    const { clock, parts, seg, hear } = setup();
    seg.start();
    clock.advance(30, hear);
    seg.pause();
    clock.advance(30, hear);
    const done = seg.stop();
    expect(seg.paused).toBe(false);
    clock.advance(2, hear);
    await done;
    expect((await partsOf(parts))[0]).toHaveLength(30);
  });

  test('pause and resume refuse when they do not apply', () => {
    const { seg } = setup();
    expect(seg.pause()).toBe(false); // not started
    expect(seg.resume()).toBe(false);
    seg.start();
    expect(seg.resume()).toBe(false); // not paused
    expect(seg.pause()).toBe(true);
    expect(seg.pause()).toBe(false); // already paused
    void seg.stop();
    expect(seg.resume()).toBe(false); // stopped
  });

  test('recorders run with the timeslice and hand over chunks tagged with their part', async () => {
    const { clock, recorders, chunks, seg, hear } = setup();
    seg.start();
    expect(recorders[0]!.timeslice).toBe(25);
    clock.advance(25, hear);
    recorders[0]!.emitChunk();
    clock.advance(85, hear); // cut at 100: recorder 1 runs
    recorders[1]!.emitChunk();
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1]);
    expect(JSON.parse(await chunks[0]!.blob.text())).toHaveLength(25);
    const done = seg.stop();
    clock.advance(2, hear);
    await done;
    // The data delivered at stop goes to onPart only, not to onChunk again.
    expect(chunks).toHaveLength(2);
  });
});
