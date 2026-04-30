import { unzipSync, strFromU8 } from 'fflate';
import { isLikelyVisionImageMime, mimeBase } from './attachment-allowlist';

const MAX_TEXT_CHARS = 80_000;

/** Best-effort PDF text: extract literal strings before `Tj` operators (works for many simple PDFs). */
export function extractPdfTextNaive(buf: ArrayBuffer): string {
  const s = new TextDecoder('latin1').decode(buf);
  const chunks: string[] = [];
  const re = /\(([^()\n\r]{2,4096}?)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    chunks.push(unescapePdfStringSegment(m[1]));
  }
  const joined = chunks.join(' ');
  const cleaned = joined.replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, MAX_TEXT_CHARS);
}

function unescapePdfStringSegment(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\(\)/g, '()')
    .replace(/\\([\\\\()])/g, '$1');
}

/** Extract plaintext from OOXML (DOCX): `word/document.xml` inside ZIP. */
export function extractDocxPlainText(buf: ArrayBuffer): string {
  let u: Uint8Array;
  try {
    u = new Uint8Array(buf);
    const unzip = unzipSync(u);
    const xmlKey = Object.keys(unzip).find((k) => k.replace(/\\/g, '/').endsWith('word/document.xml'));
    if (!xmlKey) throw new Error('no document.xml');
    const xml = strFromU8(unzip[xmlKey], false);
    const text = xml
      .replace(/<w:tab[^/>]*\/>/g, '\t')
      .replace(/<w:br[^/>]*\/>/g, '\n')
      .replace(/<w:p[^>]*>/g, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ')
      .trim();
    return text.slice(0, MAX_TEXT_CHARS);
  } catch {
    return '';
  }
}

/** Best-effort XLSX: strip tags from shared strings + worksheet XML for searchable text (not a full Excel parser). */
export function extractXlsxPlainText(buf: ArrayBuffer): string {
  try {
    const u = new Uint8Array(buf);
    const unzip = unzipSync(u);
    const parts: string[] = [];
    for (const key of Object.keys(unzip)) {
      const norm = key.replace(/\\/g, '/');
      if (norm.endsWith('sharedStrings.xml') || /\/xl\/worksheets\/sheet\d+\.xml$/i.test(norm)) {
        const raw = strFromU8(unzip[key], false);
        const text = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (text.length) parts.push(text);
      }
    }
    return parts.join('\n').slice(0, MAX_TEXT_CHARS);
  } catch {
    return '';
  }
}

export async function bytesToModelParts(params: {
  mime: string;
  fileName: string;
  bytes: ArrayBuffer;
}): Promise<Array<Record<string, unknown>>> {
  const mb = mimeBase(params.mime);
  const parts: Array<Record<string, unknown>> = [];
  const lower = params.fileName.toLowerCase();

  if (isLikelyVisionImageMime(mb)) {
    const b64 = arrayBufferToBase64(params.bytes);
    const dataUrl = `data:${mb};base64,${b64}`;
    parts.push({
      type: 'image_url',
      image_url: { url: dataUrl },
    });
    return parts;
  }

  if (mb === 'text/html' || lower.endsWith('.html') || lower.endsWith('.htm')) {
    const text = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(params.bytes);
    parts.push({
      type: 'text',
      text: `--- HTML: ${params.fileName} ---\n${text.slice(0, MAX_TEXT_CHARS)}`,
    });
    return parts;
  }

  const isCsvTsv =
    mb === 'text/csv' ||
    mb === 'text/tab-separated-values' ||
    mb === 'application/csv' ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv');
  if (isCsvTsv) {
    const text = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(params.bytes);
    parts.push({
      type: 'text',
      text: `--- Spreadsheet (delimited): ${params.fileName} ---\n${text.slice(0, MAX_TEXT_CHARS)}`,
    });
    return parts;
  }

  const isXlsx =
    mb === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || lower.endsWith('.xlsx');
  if (isXlsx) {
    const extracted = extractXlsxPlainText(params.bytes);
    parts.push({
      type: 'text',
      text:
        extracted.length > 0
          ? `--- Excel (XLSX): ${params.fileName} (extracted text, may be partial) ---\n${extracted}`
          : `--- Excel (XLSX): ${params.fileName} ---\n[Could not extract readable text from this workbook.]`,
    });
    return parts;
  }

  if (mb === 'application/vnd.ms-excel' && lower.endsWith('.xls')) {
    parts.push({
      type: 'text',
      text: `--- Excel (legacy .xls): ${params.fileName} ---\n[Binary .xls is not parsed here; export to .xlsx or CSV and re-upload for full text.]`,
    });
    return parts;
  }

  if (mb === 'application/pdf' || lower.endsWith('.pdf')) {
    const extracted = extractPdfTextNaive(params.bytes);
    parts.push({
      type: 'text',
      text:
        extracted.length > 0
          ? `--- PDF: ${params.fileName} (extracted text, may be partial) ---\n${extracted}`
          : `--- PDF: ${params.fileName} ---\n[Could not extract readable text from this PDF; try a different export or ask about Paper meetings instead.]`,
    });
    return parts;
  }

  if (
    mb === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  ) {
    const extracted = extractDocxPlainText(params.bytes);
    parts.push({
      type: 'text',
      text:
        extracted.length > 0
          ? `--- Word (DOCX): ${params.fileName} ---\n${extracted}`
          : `--- Word (DOCX): ${params.fileName} ---\n[Could not read document text.]`,
    });
    return parts;
  }

  if (mb === 'application/msword' || lower.endsWith('.doc')) {
    parts.push({
      type: 'text',
      text: `--- Word (legacy .doc): ${params.fileName} ---\n[Binary .doc format is not parsed in the browser uploader; save as .docx or PDF and re-upload if you need full text.]`,
    });
    return parts;
  }

  parts.push({
    type: 'text',
    text: `--- File: ${params.fileName} (${mb}) ---\n[Unsupported or empty after processing.]`,
  });
  return parts;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const u8 = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    binary += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(binary);
}
