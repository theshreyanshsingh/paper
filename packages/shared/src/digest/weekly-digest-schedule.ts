/**
 * Weekly digest schedule: every Saturday 18:00–18:59 in the user's own IANA timezone.
 *
 * Week window (see "Weekly digest" in docs/configuration.md): the digest sent on local Saturday `weekKey`
 * covers recordings whose start time is in [previous Saturday 18:00 local, this Saturday 18:00
 * local). Windows are anchored on the local wall clock, not on the tick that sends, so consecutive
 * weeks are contiguous and never overlap (a DST week is 167 or 169 hours long).
 */

/** 0 = Sunday … 6 = Saturday. */
export const WEEKLY_DIGEST_WEEKDAY = 6;
/** Local hour the digest goes out (the cron picks users during this whole hour). */
export const WEEKLY_DIGEST_HOUR = 18;
/** Used when a user has no stored timezone (or one the runtime no longer accepts). */
export const WEEKLY_DIGEST_DEFAULT_TIME_ZONE = 'UTC';

export type WeeklyDigestSlot = {
  timeZone: string;
  /** Local calendar date (YYYY-MM-DD) of the Saturday the digest is for. */
  weekKey: string;
  /** Unix seconds, inclusive: previous Saturday 18:00 local. */
  windowStartSec: number;
  /** Unix seconds, exclusive: this Saturday 18:00 local. */
  windowEndSec: number;
};

/** Region/City style names ("America/New_York", "UTC", "Etc/GMT+5"); rejects offsets like "+05:30". */
const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,3}$/;
const WEEK_KEY_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partsFormatters.set(timeZone, f);
  }
  return f;
}

/**
 * The runtime's canonical name for an IANA timezone, or null when `Intl` rejects it (or it is not
 * a plain zone name). Use on every write and before every read of a stored value.
 */
export function normalizeIanaTimeZone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const tz = raw.trim();
  if (tz.length === 0 || tz.length > 64 || !TIME_ZONE_SHAPE.test(tz)) return null;
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
    return typeof resolved === 'string' && resolved.length > 0 ? resolved : null;
  } catch {
    return null;
  }
}

/** Stored value → timezone to schedule with (UTC when unknown or invalid). */
export function effectiveDigestTimeZone(stored: string | null | undefined): string {
  return normalizeIanaTimeZone(stored) ?? WEEKLY_DIGEST_DEFAULT_TIME_ZONE;
}

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
};

/** Wall-clock fields of `instantMs` in `timeZone`. */
export function zonedParts(instantMs: number, timeZone: string): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(new Date(instantMs));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour'));
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: hour === 24 ? 0 : hour,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: WEEKDAY_INDEX[get('weekday')] ?? -1,
  };
}

/** Local wall clock minus UTC (ms) at `instantMs`. */
function utcOffsetMs(instantMs: number, timeZone: string): number {
  const p = zonedParts(instantMs, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instantMs / 1000) * 1000;
}

/** Instant (ms) of a local wall-clock time; a time skipped by a DST jump resolves to just after it. */
export function zonedWallTimeToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = utcOffsetMs(asUtc, timeZone);
  const guess = asUtc - first;
  const second = utcOffsetMs(guess, timeZone);
  return second === first ? guess : asUtc - second;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** The digest window for local Saturday `weekKey` in `timeZone`; null if `weekKey` is not a Saturday. */
export function weeklyDigestWindow(weekKey: string, timeZone: string): WeeklyDigestSlot | null {
  const m = WEEK_KEY_SHAPE.exec(weekKey);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const cal = new Date(Date.UTC(y, mo - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== mo - 1 || cal.getUTCDate() !== d) return null;
  if (cal.getUTCDay() !== WEEKLY_DIGEST_WEEKDAY) return null;
  const prev = new Date(Date.UTC(y, mo - 1, d - 7));
  const end = zonedWallTimeToInstant(y, mo, d, WEEKLY_DIGEST_HOUR, 0, timeZone);
  const start = zonedWallTimeToInstant(
    prev.getUTCFullYear(),
    prev.getUTCMonth() + 1,
    prev.getUTCDate(),
    WEEKLY_DIGEST_HOUR,
    0,
    timeZone
  );
  return {
    timeZone,
    weekKey,
    windowStartSec: Math.floor(start / 1000),
    windowEndSec: Math.floor(end / 1000),
  };
}

/** The slot to send now, or null unless `nowMs` is Saturday 18:00–18:59 in `timeZone`. */
export function weeklyDigestSlotAt(nowMs: number, timeZone: string): WeeklyDigestSlot | null {
  const p = zonedParts(nowMs, timeZone);
  if (p.weekday !== WEEKLY_DIGEST_WEEKDAY || p.hour !== WEEKLY_DIGEST_HOUR) return null;
  return weeklyDigestWindow(`${p.year}-${pad2(p.month)}-${pad2(p.day)}`, timeZone);
}

/**
 * Cheap pre-filter for the cron. Real offsets span UTC−12:00…UTC+14:00, so local Saturday
 * 18:00–18:59 somewhere only happens between Saturday 04:00 and Sunday 07:00 UTC (one hour of
 * margin is added on each side). Outside that, a tick can skip the timezone query.
 */
export function weeklyDigestHourPossibleAnywhere(nowMs: number): boolean {
  const d = new Date(nowMs);
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (d.getUTCDay() === 6) return minutes >= 3 * 60;
  if (d.getUTCDay() === 0) return minutes < 8 * 60;
  return false;
}
