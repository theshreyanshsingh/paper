import { z } from 'zod';

/** How the extension captures the meeting: audio-only tab, or video+audio of the tab. */
export const recordingModeSchema = z.enum(['audio', 'video']);
export type RecordingMode = z.infer<typeof recordingModeSchema>;

export const PAPER_SESSION_KEY = 'paper:sessionV1' as const;
export const PAPER_RECORDING_MODE_KEY = 'paper:recordingModeV1' as const;
export const PAPER_WORKSPACE_ID_KEY = 'paper:workspaceIdV1' as const;
export const PAPER_API_BASE_KEY = 'paper:apiBaseUrlV1' as const;

/** Matches `0002_seed_dev.sql` — personal workspace. */
export const PAPER_DEFAULT_WORKSPACE_ID = '00000000-0000-4000-8000-000000000003';
/** Local Wrangler default. */
export const PAPER_DEFAULT_API_BASE = 'http://127.0.0.1:8787';
/** Seeded demo meeting for SSE tests. */
export const PAPER_DEMO_MEETING_ID = '00000000-0000-4000-8000-000000000004';

export const sessionStateSchema = z.object({
  /** True after the user confirms they are signed in on the web app. */
  signedIn: z.boolean(),
  /** Optional future bearer token for API calls from the extension. */
  accessToken: z.string().optional(),
});
export type SessionState = z.infer<typeof sessionStateSchema>;
