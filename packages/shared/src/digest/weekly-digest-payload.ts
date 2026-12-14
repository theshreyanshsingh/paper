import { z } from 'zod';

/** Worker `POST /v1/internal/weekly-digest/claim` response (jobs validates it with this schema). */
export const weeklyDigestMeetingSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  title: z.string(),
  /** Unix seconds (`COALESCE(started_at, created_at)`). */
  recordedAt: z.number(),
  durationSec: z.number().nullable(),
  /** Recording page in the web app. */
  url: z.string(),
  /** User-edited summary when present, else the AI summary (capped); null if neither exists. */
  summaryMarkdown: z.string().nullable(),
});

export const weeklyDigestPayloadSchema = z.object({
  userId: z.string(),
  weekKey: z.string(),
  timeZone: z.string(),
  windowStartSec: z.number(),
  windowEndSec: z.number(),
  user: z.object({ email: z.string(), name: z.string().nullable() }),
  /** Every meeting in the window (the list below may be capped). */
  totals: z.object({ meetings: z.number(), durationSec: z.number() }),
  /** Oldest first. */
  meetings: z.array(weeklyDigestMeetingSchema),
  appUrl: z.string(),
  settingsUrl: z.string(),
  /** Page with a one-button confirm (safe against link scanners that GET every URL). */
  unsubscribeUrl: z.string(),
  /** RFC 8058 target for `List-Unsubscribe` + `List-Unsubscribe-Post` (a POST unsubscribes at once). */
  oneClickUnsubscribeUrl: z.string(),
});

export const weeklyDigestClaimSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ok'), leaseUntil: z.number(), digest: weeklyDigestPayloadSchema }),
  /** Another job holds a live lease on this (user, week). */
  z.object({ state: z.literal('busy'), retryAfterSec: z.number() }),
  /** Already sent / skipped / failed: nothing to do. */
  z.object({ state: z.literal('done'), status: z.string() }),
  /** Not sent and closed now (opted out, no meetings left, no user, never claimed). */
  z.object({ state: z.literal('skipped'), reason: z.string() }),
]);

export type WeeklyDigestMeeting = z.infer<typeof weeklyDigestMeetingSchema>;
export type WeeklyDigestPayload = z.infer<typeof weeklyDigestPayloadSchema>;
export type WeeklyDigestClaim = z.infer<typeof weeklyDigestClaimSchema>;
