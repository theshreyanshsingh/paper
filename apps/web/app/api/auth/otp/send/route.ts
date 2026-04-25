import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createOtpChallenge, generateOtpCode } from '@/lib/auth-otp';
import { allowOtpSend } from '@/lib/otp-send-rate-limit';
import { sendOtpEmail } from '@/lib/send-auth-email';

const bodySchema = z.object({
  email: z.string().email(),
});

export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid email' }, { status: 400 });
  }
  const email = parsed.data.email.trim().toLowerCase();
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  const rl = allowOtpSend(`${ip}:${email}`);
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Too many requests', retryAfterMs: rl.retryAfterMs },
      { status: 429 },
    );
  }
  try {
    const code = generateOtpCode();
    await createOtpChallenge(email, code);
    await sendOtpEmail(email, code);
  } catch (e) {
    console.error('[auth/otp/send]', e);
    return NextResponse.json({ error: 'Failed to send code' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
