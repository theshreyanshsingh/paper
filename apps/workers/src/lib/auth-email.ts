import { escapeHtml, renderPaperEmail } from '@paper/shared';
import { sendResendEmail } from './resend';
import type { PaperBindings } from '../types';

type AuthMailInput =
  | {
      kind: 'otp_code';
      to: string;
      code: string;
    }
  | {
      kind: 'welcome';
      to: string;
      name?: string | null;
    }
  | {
      kind: 'sign_in_activity';
      to: string;
      name?: string | null;
      provider: 'email' | 'google' | 'github';
      occurredAt?: string;
    };

function resolveAppUrl(env: PaperBindings): string {
  return (env.PAPER_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

function providerLabel(provider: 'email' | 'google' | 'github') {
  if (provider === 'email') return 'a one-time email code';
  if (provider === 'google') return 'Google';
  return 'GitHub';
}

export async function sendAuthEmail(env: PaperBindings, input: AuthMailInput) {
  const appUrl = resolveAppUrl(env);

  if (input.kind === 'otp_code') {
    const subject = 'Your Paper sign-in code';
    const html = renderPaperEmail({
      eyebrow: 'Sign in',
      title: 'Your sign-in code',
      intro: 'Use this code to finish signing in to Paper. It expires in 10 minutes.',
      bodyHtml: `
        <p style="margin:0 0 10px;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Enter this code in the Paper sign-in screen:</p>
        <div style="margin:0 0 10px;border:1px solid #d4d4d4;border-radius:10px;background:#ffffff;padding:18px 16px;text-align:center;color:#171717;font:700 32px/1.05 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:0.22em;">${escapeHtml(input.code)}</div>
        <p style="margin:0;color:#737373;font:400 13px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">If you did not request this, you can safely ignore this email.</p>
      `,
      footnote: 'Paper only uses this code to verify that it is really you.',
    });
    const text = `Your Paper sign-in code is ${input.code}. It expires in 10 minutes.\n\nIf you did not request this, ignore this email.`;

    const sent = await sendResendEmail(env, {
      to: input.to,
      subject,
      html,
      text,
    });
    if ('skipped' in sent) {
      console.info(`[auth] OTP for ${input.to}: ${input.code} (RESEND_API_KEY unset — not emailed)`);
    }
    return sent;
  }

  if (input.kind === 'welcome') {
    const firstName = input.name?.trim() || 'there';
    return sendResendEmail(env, {
      to: input.to,
      subject: 'Welcome to Paper',
      html: renderPaperEmail({
        eyebrow: 'Welcome',
        title: `Welcome to Paper, ${firstName}`,
        intro: 'Your account is ready. Paper keeps meetings, recordings, and workspace tools in one careful place.',
        bodyHtml: `
          <p style="margin:0;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">You can now open your dashboard and continue setting up your workspace.</p>
        `,
        ctaLabel: 'Open your dashboard',
        ctaUrl: `${appUrl}/dashboard`,
        footnote: 'If you signed in from the Paper extension, you can return to your meeting tab after setup.',
      }),
      text: `Welcome to Paper.\n\nYour account is ready.\n\nOpen your dashboard: ${appUrl}/dashboard`,
    });
  }

  const when = input.occurredAt
    ? new Date(input.occurredAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
    : new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const via = providerLabel(input.provider);
  return sendResendEmail(env, {
    to: input.to,
    subject: 'New sign-in to your Paper account',
    html: renderPaperEmail({
      eyebrow: 'Security',
      title: 'New sign-in detected',
      intro: 'We noticed a successful sign-in to your Paper account.',
      bodyHtml: `
        <p style="margin:0 0 10px;color:#525252;font:400 15px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">This sign-in used ${escapeHtml(via)}.</p>
        <p style="margin:0;color:#737373;font:400 13px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">Time: ${escapeHtml(when)}</p>
      `,
      ctaLabel: 'Open Paper',
      ctaUrl: `${appUrl}/dashboard`,
      footnote: 'If this was not you, reset access and review your recent sign-ins.',
    }),
    text: `A new sign-in to your Paper account was detected.\n\nMethod: ${via}\nTime: ${when}\n\nOpen Paper: ${appUrl}/dashboard`,
  });
}
