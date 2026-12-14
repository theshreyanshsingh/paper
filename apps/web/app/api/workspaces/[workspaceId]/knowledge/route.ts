import { workspaceAiSettingsPath, workspaceBillingSettingsPath } from '@paper/shared';
import { auth } from '@/auth';
import { fetchKnowledgeDocuments, uploadKnowledgeDocument } from '@/lib/workspace-api';
import { NextResponse } from 'next/server';
import { workerErrorResponse, workerStatusFromError } from '@/lib/worker-error-response';

type Ctx = { params: Promise<{ workspaceId: string }> };

export async function GET(_req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  try {
    const out = await fetchKnowledgeDocuments({ webUserId: session.user.id, workspaceId });
    return NextResponse.json(out);
  } catch (error) {
    return workerErrorResponse(error, 'Could not load knowledge documents');
  }
}

export async function POST(req: Request, { params }: Ctx): Promise<NextResponse> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { workspaceId } = await params;
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.includes('multipart/form-data')) {
    return NextResponse.json({ error: 'Expected multipart form' }, { status: 400 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid form' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'file required' }, { status: 400 });
  }
  const maxBytes = 12 * 1024 * 1024;
  if (file.size > maxBytes) {
    return NextResponse.json({ error: 'File too large (max 12MB)' }, { status: 400 });
  }
  const buf = Buffer.from(await file.arrayBuffer());
  const dataBase64 = buf.toString('base64');
  try {
    const out = await uploadKnowledgeDocument({
      webUserId: session.user.id,
      workspaceId,
      filename: file.name || 'upload',
      contentType: file.type || 'application/octet-stream',
      dataBase64,
    });
    return NextResponse.json(out);
  } catch (error) {
    if (workerStatusFromError(error) === 400) {
      return NextResponse.json({ error: 'Unsupported or invalid file' }, { status: 400 });
    }
    if (workerStatusFromError(error) === 402) {
      // Paper Cloud enforcement (PAPER_BILLING_REQUIRED): this workspace has no active subscription.
      return NextResponse.json(
        {
          error: 'Uploads are paused until this workspace has an active Paper Cloud subscription.',
          billingUrl: workspaceBillingSettingsPath(workspaceId),
        },
        { status: 402 }
      );
    }
    if (workerStatusFromError(error) === 409) {
      // Paper Cloud: documents are embedded with the workspace's own OpenRouter key, and it has none.
      return NextResponse.json(
        {
          error: 'Add your OpenRouter key in Settings → AI settings before uploading documents.',
          settingsUrl: workspaceAiSettingsPath(workspaceId),
        },
        { status: 409 }
      );
    }
    return workerErrorResponse(error, 'Upload failed');
  }
}
