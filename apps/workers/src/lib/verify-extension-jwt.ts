import { jwtVerify } from 'jose';

import { paperExtensionTokenPayloadSchema, type PaperExtensionTokenPayload } from '@paper/shared';

export async function verifyExtensionJwt(
  token: string,
  secret: string
): Promise<PaperExtensionTokenPayload> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const wuid = payload.wuid;
  const email = payload.email;
  const wid = payload.wid;
  const typ = payload.typ;
  return paperExtensionTokenPayloadSchema.parse({ sub, wuid, email, wid, typ });
}
