export type PaperEmailOptions = {
  preheader?: string;
  eyebrow?: string;
  title: string;
  intro?: string;
  bodyHtml?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footnote?: string;
  /** Trusted HTML after the footnote (e.g. preference / unsubscribe links). Escape any user text. */
  footerHtml?: string;
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderPaperEmail(options: PaperEmailOptions): string {
  const preheader = options.preheader ?? options.intro ?? options.title;
  const eyebrowHtml = options.eyebrow
    ? `<p style="margin:0 0 16px 0;color:#737373;font:500 12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(options.eyebrow)}</p>`
    : '';
  const introHtml = options.intro
    ? `<p style="margin:0 0 20px 0;color:#525252;font:400 16px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">${escapeHtml(options.intro)}</p>`
    : '';
  const bodyHtml = options.bodyHtml ?? '';
  const bodySection =
    bodyHtml.trim().length > 0
      ? `<div style="border:1px solid #e5e5e5;border-radius:12px;background:#fafafa;padding:20px 18px;">${bodyHtml}</div>`
      : '';
  const ctaHtml =
    options.ctaLabel && options.ctaUrl
      ? `<div style="margin:28px 0 0;text-align:center;"><a href="${escapeHtml(options.ctaUrl)}" style="display:inline-block;border:1px solid #d4d4d4;border-radius:8px;background:#ffffff;padding:10px 16px;color:#171717;font:500 14px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-decoration:none;">${escapeHtml(options.ctaLabel)}</a></div>`
      : '';
  const footnoteHtml = options.footnote
    ? `<p style="margin:28px 0 0;color:#737373;font:400 13px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">${escapeHtml(options.footnote)}</p>`
    : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title)}</title>
  </head>
  <body style="margin:0;background:#fafafa;color:#171717;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
    <div style="padding:32px 16px;">
      <div style="margin:0 auto;max-width:640px;border:1px solid #e5e5e5;border-radius:16px;background:#ffffff;box-shadow:0 8px 30px rgba(0,0,0,0.04);overflow:hidden;">
        <div style="padding:36px 32px 14px;text-align:center;">
          <div style="margin:0 0 18px;color:#171717;font:600 24px/1.1 Georgia,'Times New Roman',serif;">Paper</div>
          ${eyebrowHtml}
          <h1 style="margin:0;color:#171717;font:700 36px/1.08 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:-0.03em;">${escapeHtml(options.title)}</h1>
          <div style="margin:18px auto 0;max-width:480px;">
            ${introHtml}
          </div>
        </div>
        <div style="padding:0 32px 36px;">
          ${bodySection}
          ${ctaHtml}
          ${footnoteHtml}
          ${options.footerHtml ?? ''}
        </div>
      </div>
    </div>
  </body>
</html>`;
}
