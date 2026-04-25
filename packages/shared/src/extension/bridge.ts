import { z } from 'zod';

export const PAPER_EXTENSION_BRIDGE = 'PAPER_EXTENSION_BRIDGE' as const;

export const paperExtensionTokenPayloadSchema = z.object({
  sub: z.string().min(1),
  wuid: z.string().min(1),
  email: z.string().email(),
  wid: z.string().min(1),
  typ: z.literal('paper_ext_v1'),
});
export type PaperExtensionTokenPayload = z.infer<typeof paperExtensionTokenPayloadSchema>;

export const paperExtensionTokenResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.string().datetime(),
  user: z.object({
    id: z.string(),
    d1UserId: z.string(),
    email: z.string().email().nullable(),
    name: z.string().nullable().optional(),
  }),
  workspaceId: z.string().min(1),
});
export type PaperExtensionTokenResponse = z.infer<typeof paperExtensionTokenResponseSchema>;

const bridgeOk = z.object({
  type: z.literal('PAPER_EXTENSION_BRIDGE'),
  event: z.literal('token'),
  state: z.string().min(8),
  payload: paperExtensionTokenResponseSchema,
});

const bridgeError = z.object({
  type: z.literal('PAPER_EXTENSION_BRIDGE'),
  event: z.literal('error'),
  state: z.string().min(8),
  error: z.string().min(1),
});

export const paperExtensionExternalMessageSchema = z.discriminatedUnion('event', [bridgeOk, bridgeError]);
export type PaperExtensionExternalMessage = z.infer<typeof paperExtensionExternalMessageSchema>;
