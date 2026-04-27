import { postInternalResult } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';

type Meta = {
  email: string;
  workspaceId: string;
  workspaceName: string;
  expiresAt: number | null;
};

export async function POST(req: Request): Promise<NextResponse> {
  let token = '';
  try {
    const raw: unknown = await req.json();
    if (raw && typeof raw === 'object' && typeof (raw as { token?: unknown }).token === 'string') {
      token = (raw as { token: string }).token.trim();
    }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!token) {
    return NextResponse.json({ error: 'Token required' }, { status: 400 });
  }
  const result = await postInternalResult<Meta>('/v1/internal/workspace/invite-meta', { token });
  if (!result.ok) {
    return NextResponse.json({ error: 'Invalid or expired invitation.' }, { status: 404 });
  }
  return NextResponse.json(result.data);
}
