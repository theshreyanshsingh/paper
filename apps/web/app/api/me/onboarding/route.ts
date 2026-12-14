import { auth } from '@/auth';
import { completeOnboarding, isOnboardingComplete, type OnboardingAnswers } from '@/lib/web-user-onboarding';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const bodySchema = z.object({
  displayName: z.string().min(1).max(200).trim(),
  heardAbout: z.string().min(1).max(64),
  primaryUse: z.string().min(1).max(64),
  companySize: z.string().min(1).max(64),
});

export async function GET(): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const complete = await isOnboardingComplete(session.user.id);
  return NextResponse.json({ complete });
}

export async function POST(req: Request): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const already = await isOnboardingComplete(session.user.id);
  if (already) {
    return NextResponse.json({ ok: true, alreadyComplete: true });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const p = bodySchema.safeParse(raw);
  if (!p.success) {
    return NextResponse.json({ error: p.error.flatten() }, { status: 400 });
  }
  const b = p.data;
  const answers: OnboardingAnswers = {
    heardAbout: b.heardAbout,
    primaryUse: b.primaryUse,
    companySize: b.companySize,
  };
  try {
    await completeOnboarding({
      webUserId: session.user.id,
      displayName: b.displayName,
      answers,
    });
  } catch (e) {
    console.error('[me/onboarding]', e);
    return NextResponse.json({ error: 'Could not save onboarding' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
