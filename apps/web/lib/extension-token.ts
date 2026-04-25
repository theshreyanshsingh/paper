import { SignJWT } from 'jose';

import { paperExtensionTokenPayloadSchema, type PaperExtensionTokenPayload } from '@paper/shared';

const JWT_TTL_SEC = 60 * 60 * 24 * 7;

export async function mintExtensionToken(input: {
  d1UserId: string;
  webUserId: string;
  email: string;
  workspaceId: string;
}): Promise<{ token: string; expiresAt: Date; payload: PaperExtensionTokenPayload }> {
  const secret = process.env.PAPER_EXTENSION_JWT_SECRET;
  if (!secret) {
    throw new Error('PAPER_EXTENSION_JWT_SECRET is not set');
  }
  const key = new TextEncoder().encode(secret);
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + JWT_TTL_SEC;
  const token = await new SignJWT({
    wuid: input.webUserId,
    email: input.email,
    wid: input.workspaceId,
    typ: 'paper_ext_v1',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(input.d1UserId)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(key);
  const fullPayload = {
    sub: input.d1UserId,
    wuid: input.webUserId,
    email: input.email,
    wid: input.workspaceId,
    typ: 'paper_ext_v1' as const,
  };
  return { token, expiresAt: new Date(exp * 1000), payload: paperExtensionTokenPayloadSchema.parse(fullPayload) };
}
