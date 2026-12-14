import { NextResponse, type NextRequest } from 'next/server';
import { unsubscribeWeeklyDigest } from '@/lib/workspace-api';

export const dynamic = 'force-dynamic';

const PAGE = '/unsubscribe/weekly-digest';
const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Relative `Location`: right behind any proxy, whatever host the request came in on. */
function seeOther(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

function linkParams(req: NextRequest): { userId: string; token: string } | null {
  const userId = req.nextUrl.searchParams.get('u') ?? '';
  const token = req.nextUrl.searchParams.get('t') ?? '';
  if (!userId || userId.length > 128 || !TOKEN_RE.test(token)) return null;
  return { userId, token };
}

/**
 * Signed unsubscribe for the weekly digest, no session needed (the Worker checks the HMAC token).
 * - RFC 8058 one-click: mail clients POST `List-Unsubscribe=One-Click` here → 200.
 * - The confirm page's form POSTs with `from=page` → 303 back to the page with a status.
 */
export async function POST(req: NextRequest) {
  let fromPage = false;
  try {
    const form = await req.formData();
    fromPage = form.get('from') === 'page';
  } catch {
    // One-click bodies are form-encoded, but tolerate an empty or other body.
  }
  const params = linkParams(req);
  if (!params) {
    return fromPage ? seeOther(`${PAGE}?status=invalid`) : NextResponse.json({ error: 'Invalid link' }, { status: 400 });
  }
  try {
    const r = await unsubscribeWeeklyDigest(params);
    if (r.ok) {
      return fromPage ? seeOther(`${PAGE}?status=done`) : NextResponse.json({ ok: true });
    }
    if (r.status === 400) {
      return fromPage ? seeOther(`${PAGE}?status=invalid`) : NextResponse.json({ error: 'Invalid link' }, { status: 400 });
    }
    console.error('[unsubscribe] weekly digest: worker returned', r.status);
  } catch (e) {
    console.error('[unsubscribe] weekly digest:', e instanceof Error ? e.message : e);
  }
  return fromPage ? seeOther(`${PAGE}?status=error`) : NextResponse.json({ error: 'Try again later' }, { status: 502 });
}

/** A GET (link opened in a browser or prefetched by a scanner) never unsubscribes: show the confirm page. */
export function GET(req: NextRequest) {
  const params = linkParams(req);
  if (!params) return seeOther(`${PAGE}?status=invalid`);
  return seeOther(`${PAGE}?${new URLSearchParams({ u: params.userId, t: params.token }).toString()}`);
}
