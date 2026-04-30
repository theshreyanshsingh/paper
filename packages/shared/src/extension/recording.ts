import { z } from 'zod';

/** How the extension captures: audio-only tab, or video+audio. */
export const recordingModeSchema = z.enum(['audio', 'video']);
export type RecordingMode = z.infer<typeof recordingModeSchema>;

export const PAPER_SESSION_KEY = 'paper:sessionV1' as const;
export const PAPER_RECORDING_MODE_KEY = 'paper:recordingModeV1' as const;
/** When true, request the device microphone and mix with tab/system audio (user can toggle in the capture UI). */
export const PAPER_INCLUDE_MIC_KEY = 'paper:includeMicV1' as const;
/**
 * Set when the user completed extension-origin gUM (in-panel `app/mic-grant/embed.html` iframe) so
 * the offscreen recorder reuses the same `chrome-extension://` mic permission; offscreen gUM has no
 * user gesture.
 */
export const PAPER_EXT_MIC_PRIMER_KEY = 'paper:extMicPrimerV1' as const;
export const PAPER_WORKSPACE_ID_KEY = 'paper:workspaceIdV1' as const;
export const PAPER_API_BASE_KEY = 'paper:apiBaseUrlV1' as const;
export const PAPER_APP_BASE_KEY = 'paper:appBaseUrlV1' as const;
export const PAPER_OAUTH_STATE_KEY = 'paper:oauthStateV1' as const;

/** Matches `0002_seed_dev.sql` — personal workspace. */
export const PAPER_DEFAULT_WORKSPACE_ID = '00000000-0000-4000-8000-000000000003';
/** Production Paper web app (Nearzero). Override via extension popup → Advanced for local dev. */
export const PAPER_DEFAULT_APP_BASE = 'https://paper.nearzero.dev';
/** Production Worker API (`paper-api`). Override via extension popup → Advanced for local dev. */
export const PAPER_DEFAULT_API_BASE = 'https://papi.nearzero.dev';
/** Local Wrangler — use Advanced URLs in the popup when developing against `apps/workers`. */
export const PAPER_LOCAL_DEV_API_BASE = 'http://127.0.0.1:8787';
/** Seeded demo meeting for SSE tests. */
export const PAPER_DEMO_MEETING_ID = '00000000-0000-4000-8000-000000000004';

/** JWT session for Worker API calls. Issued by `/api/extension/token` after web login. */
export const sessionStateSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().datetime(),
  d1UserId: z.string().min(1),
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  email: z.string().email().optional(),
  name: z.string().optional().nullable(),
});
export type SessionState = z.infer<typeof sessionStateSchema>;
