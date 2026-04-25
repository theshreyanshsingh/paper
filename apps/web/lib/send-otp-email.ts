const RESEND_API = 'https://api.resend.com/emails';

export async function sendOtpEmail(to: string, code: string): Promise<{ sent: boolean; skipped?: boolean }> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? 'Paper <notifications@example.com>';
  const subject = 'Your Paper sign-in code';

  if (!key) {
    if (process.env.NODE_ENV === 'development') {
      console.info(`[auth] OTP for ${to}: ${code} (RESEND_API_KEY unset — not emailed)`);
    }
    return { sent: false, skipped: true };
  }

  const res = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text: `Your sign-in code is ${code}. It expires in 10 minutes.\n\nIf you did not request this, ignore this email.`,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend error ${res.status}: ${body}`);
  }
  return { sent: true };
}
