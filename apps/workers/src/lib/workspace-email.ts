import { renderPaperEmail } from '@paper/shared';
import { sendResendEmail } from './resend';
import type { PaperBindings } from '../types';

function resolveAppUrl(env: PaperBindings): string {
  return (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

export async function sendWorkspaceInviteEmail(
  env: PaperBindings,
  input: {
    to: string;
    workspaceName: string;
    inviterName: string;
    acceptUrl: string;
    roleLabel: string;
  }
) {
  const subject = `You're invited to ${input.workspaceName} on Paper`;
  const html = renderPaperEmail({
    eyebrow: 'Workspace',
    title: `Join ${input.workspaceName}`,
    intro: `${input.inviterName} invited you as ${input.roleLabel}.`,
    bodyHtml: `<p style="margin:0;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Use the same email address this invite was sent to when you sign in or create your Paper account. Then open the link below to accept.</p>`,
    ctaLabel: 'Accept invitation',
    ctaUrl: input.acceptUrl,
    footnote: 'This link expires in 30 days. If you did not expect this invite, you can ignore this email.',
  });
  const text = `${input.inviterName} invited you to ${input.workspaceName} on Paper as ${input.roleLabel}.\n\nAccept: ${input.acceptUrl}\n\nUse the invited email when you sign up or sign in.`;
  return sendResendEmail(env, {
    to: input.to,
    subject,
    html,
    text,
  });
}

export function workspaceInviteAcceptUrl(env: PaperBindings, token: string): string {
  return `${resolveAppUrl(env)}/invite/${token}`;
}

export function channelPageUrl(
  env: PaperBindings,
  workspaceId: string,
  channelId: string
): string {
  return `${resolveAppUrl(env)}/w/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}`;
}

export async function sendChannelInviteEmail(
  env: PaperBindings,
  input: {
    to: string;
    workspaceName: string;
    channelName: string;
    channelSlug: string;
    inviterName: string;
    channelUrl: string;
  }
): Promise<void> {
  const { channelSlug, workspaceName, inviterName, channelUrl, to, channelName } = input;
  const subject = `${inviterName} added you to #${channelSlug} · ${workspaceName}`;
  const displayName = channelName.trim() || channelSlug;
  const title = `You've been added to #${channelSlug}`;
  const intro = `${inviterName} invited you to "${displayName}" in ${workspaceName} on Paper.`;
  const html = renderPaperEmail({
    eyebrow: 'Channel',
    title,
    intro,
    bodyHtml: `<p style="margin:0;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Jump into the channel to read messages and catch up. You can mention <span style="font-family:ui-monospace,monospace;">@paper</span> when you want the assistant in the thread.</p>`,
    ctaLabel: 'Open channel',
    ctaUrl: channelUrl,
    footnote:
      'This email was sent because someone on your team added you in Paper. If that sounds wrong, you can ask them or ignore this message.',
  });
  const text = `${inviterName} added you to #${channelSlug} (${displayName}) in ${workspaceName} on Paper.\n\nOpen: ${channelUrl}\n\nSign in with the same email this message was sent to.`;
  await sendResendEmail(env, {
    to,
    subject,
    html,
    text,
  });
}
