import { z } from 'zod';

/**
 * Attachment keys already stored in R2 under `agent-attachments/{workspaceId}/…` (Worker upload route).
 * No raw bytes in chat JSON — only object keys + metadata.
 */
export const agentAttachmentRefSchema = z.object({
  objectKey: z.string().min(1).max(768),
  mimeType: z.string().min(1).max(256),
  fileName: z.string().max(512).optional(),
});

export type AgentAttachmentRef = z.infer<typeof agentAttachmentRefSchema>;

/** Matches Worker allowlist (`apps/workers/src/agent/attachment-allowlist.ts`). Document for clients. */
export const AGENT_ATTACHMENT_ALLOWED_SUMMARY =
  'Images, HTML, PDF, Word (.doc/.docx), spreadsheets (CSV, TSV, .xlsx; legacy .xls not parsed as text). No video or generic zip archives. Up to 5 files per send, 5 MB each. Uploaded to R2, then loaded into the chat model (images → vision; other types → extracted text where supported) alongside your prompt and Paper tools.';

export const agentUploadAttachmentBodySchema = z.object({
  webUserId: z.string().min(1),
  workspaceId: z.string().min(1),
  fileName: z.string().min(1).max(512),
  contentType: z.string().min(1).max(256),
  /** Base64 (standard) of file body; Worker enforces size + MIME allowlist (~5 MiB decoded max). */
  dataBase64: z.string().min(1).max(9_000_000),
});

export type AgentUploadAttachmentBody = z.infer<typeof agentUploadAttachmentBodySchema>;
