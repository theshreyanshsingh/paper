import { describe, expect, it } from 'vitest';
import {
  effectiveDigestTimeZone,
  normalizeIanaTimeZone,
  weeklyDigestHourPossibleAnywhere,
  weeklyDigestSlotAt,
  weeklyDigestWindow,
} from './weekly-digest-schedule';

const at = (iso: string) => Date.parse(iso);
const sec = (iso: string) => Date.parse(iso) / 1000;
const HOUR = 3600;

describe('normalizeIanaTimeZone', () => {
  it('accepts IANA names and returns the runtime canonical form', () => {
    expect(normalizeIanaTimeZone('America/New_York')).toBe('America/New_York');
    expect(normalizeIanaTimeZone(' UTC ')).toBe('UTC');
    expect(normalizeIanaTimeZone('Etc/GMT+5')).toBe('Etc/GMT+5');
  });

  it('rejects unknown zones, offsets, junk and oversize input', () => {
    for (const bad of ['Mars/Olympus_Mons', '+05:30', 'UTC+5', '', '   ', '../etc/passwd', 'a'.repeat(65), 42, null]) {
      expect(normalizeIanaTimeZone(bad)).toBeNull();
    }
  });

  it('falls back to UTC for unknown or invalid stored values', () => {
    expect(effectiveDigestTimeZone(null)).toBe('UTC');
    expect(effectiveDigestTimeZone('Nope/Nowhere')).toBe('UTC');
    expect(effectiveDigestTimeZone('Europe/Berlin')).toBe('Europe/Berlin');
  });
});

describe('weeklyDigestSlotAt (Saturday 18:00–18:59 local)', () => {
  const NY = 'America/New_York'; // EST (UTC−5) in December

  it('fires for the whole 18:00 hour on Saturday and nowhere else', () => {
    expect(weeklyDigestSlotAt(at('2026-12-19T23:00:00Z'), NY)).not.toBeNull(); // Sat 18:00
    expect(weeklyDigestSlotAt(at('2026-12-19T23:59:59Z'), NY)).not.toBeNull(); // Sat 18:59:59
    expect(weeklyDigestSlotAt(at('2026-12-19T22:59:59Z'), NY)).toBeNull(); // Sat 17:59:59
    expect(weeklyDigestSlotAt(at('2026-12-20T00:00:00Z'), NY)).toBeNull(); // Sat 19:00
    expect(weeklyDigestSlotAt(at('2026-12-18T23:30:00Z'), NY)).toBeNull(); // Fri 18:30
    expect(weeklyDigestSlotAt(at('2026-12-20T23:30:00Z'), NY)).toBeNull(); // Sun 18:30
  });

  it('keys the week by the local Saturday and covers [previous Sat 18:00, this Sat 18:00)', () => {
    expect(weeklyDigestSlotAt(at('2026-12-19T23:40:00Z'), NY)).toEqual({
      timeZone: NY,
      weekKey: '2026-12-19',
      windowStartSec: sec('2026-12-12T23:00:00Z'),
      windowEndSec: sec('2026-12-19T23:00:00Z'),
    });
  });

  it('handles half-hour offsets', () => {
    // Asia/Kolkata is UTC+05:30: Saturday 18:45 local = 13:15 UTC.
    const slot = weeklyDigestSlotAt(at('2026-12-19T13:15:00Z'), 'Asia/Kolkata');
    expect(slot?.weekKey).toBe('2026-12-19');
    expect(slot?.windowEndSec).toBe(sec('2026-12-19T12:30:00Z'));
    expect(weeklyDigestSlotAt(at('2026-12-19T12:29:00Z'), 'Asia/Kolkata')).toBeNull();
  });

  it('uses the local date even when UTC is on a different day', () => {
    // UTC+14: Saturday 18:00 local is Saturday 04:00 UTC.
    expect(weeklyDigestSlotAt(at('2026-12-19T04:10:00Z'), 'Pacific/Kiritimati')?.weekKey).toBe('2026-12-19');
    // UTC−12: Saturday 18:00 local is Sunday 06:00 UTC.
    expect(weeklyDigestSlotAt(at('2026-12-20T06:10:00Z'), 'Etc/GMT+12')?.weekKey).toBe('2026-12-19');
    // Same instant, UTC: Sunday 06:10, not a slot.
    expect(weeklyDigestSlotAt(at('2026-12-20T06:10:00Z'), 'UTC')).toBeNull();
  });
});

describe('weeklyDigestWindow (week range)', () => {
  it('is 7 × 24 h in a normal week', () => {
    const w = weeklyDigestWindow('2026-12-19', 'Europe/Berlin')!;
    expect(w.windowEndSec - w.windowStartSec).toBe(168 * HOUR);
    expect(w.windowEndSec).toBe(sec('2026-12-19T17:00:00Z')); // CET = UTC+1
  });

  it('follows the local wall clock across DST changes (169 h in fall, 167 h in spring)', () => {
    // US DST ends Sunday 2026-11-01: previous Saturday 18:00 is EDT, this one EST.
    const fall = weeklyDigestWindow('2026-11-07', 'America/New_York')!;
    expect(fall.windowStartSec).toBe(sec('2026-10-31T22:00:00Z'));
    expect(fall.windowEndSec).toBe(sec('2026-11-07T23:00:00Z'));
    expect(fall.windowEndSec - fall.windowStartSec).toBe(169 * HOUR);
    // US DST starts Sunday 2026-03-08.
    const spring = weeklyDigestWindow('2026-03-14', 'America/New_York')!;
    expect(spring.windowStartSec).toBe(sec('2026-03-07T23:00:00Z'));
    expect(spring.windowEndSec).toBe(sec('2026-03-14T22:00:00Z'));
    expect(spring.windowEndSec - spring.windowStartSec).toBe(167 * HOUR);
  });

  it('chains weeks with no gaps or overlaps for a whole year', () => {
    for (const tz of ['UTC', 'America/New_York', 'Europe/London', 'Australia/Sydney', 'Asia/Kathmandu']) {
      let key = '2026-01-03';
      let prev = weeklyDigestWindow(key, tz)!;
      for (let i = 0; i < 53; i++) {
        const d = new Date(Date.parse(`${key}T00:00:00Z`) + 7 * 86_400_000);
        key = d.toISOString().slice(0, 10);
        const next = weeklyDigestWindow(key, tz)!;
        expect(next.windowStartSec).toBe(prev.windowEndSec);
        prev = next;
      }
    }
  });

  it('rejects keys that are not a real Saturday', () => {
    expect(weeklyDigestWindow('2026-12-18', 'UTC')).toBeNull(); // Friday
    expect(weeklyDigestWindow('2026-02-30', 'UTC')).toBeNull();
    expect(weeklyDigestWindow('2026-12-19T00:00', 'UTC')).toBeNull();
  });

  it('matches the slot computed at send time', () => {
    const tz = 'America/Los_Angeles';
    const slot = weeklyDigestSlotAt(at('2026-12-20T02:05:00Z'), tz)!; // Sat 18:05 PST
    expect(weeklyDigestWindow(slot.weekKey, tz)).toEqual(slot);
  });
});

describe('weeklyDigestHourPossibleAnywhere', () => {
  it('is never false while some timezone is in its Saturday 18:00 hour', () => {
    const zones = [
      'Pacific/Kiritimati',
      'Pacific/Auckland',
      'Asia/Kathmandu',
      'Asia/Kolkata',
      'Europe/London',
      'UTC',
      'America/St_Johns',
      'America/New_York',
      'America/Los_Angeles',
      'Pacific/Honolulu',
      'Pacific/Pago_Pago',
      'Etc/GMT+12',
    ];
    const start = at('2026-12-14T00:00:00Z'); // Monday
    let hits = 0;
    for (let t = start; t < start + 7 * 86_400_000; t += 10 * 60_000) {
      const anyone = zones.some((z) => weeklyDigestSlotAt(t, z) !== null);
      if (anyone) {
        hits++;
        expect(weeklyDigestHourPossibleAnywhere(t)).toBe(true);
      }
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('skips most of the week', () => {
    expect(weeklyDigestHourPossibleAnywhere(at('2026-12-16T12:00:00Z'))).toBe(false); // Wednesday
    expect(weeklyDigestHourPossibleAnywhere(at('2026-12-19T02:59:00Z'))).toBe(false); // Sat 02:59 UTC
    expect(weeklyDigestHourPossibleAnywhere(at('2026-12-19T03:00:00Z'))).toBe(true);
    expect(weeklyDigestHourPossibleAnywhere(at('2026-12-20T07:59:00Z'))).toBe(true);
    expect(weeklyDigestHourPossibleAnywhere(at('2026-12-20T08:00:00Z'))).toBe(false);
  });
});
