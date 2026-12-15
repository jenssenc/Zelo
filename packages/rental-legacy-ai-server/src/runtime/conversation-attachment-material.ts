/** Frozen conversation text is untrusted input, never Core facts or a transfer
 * grant. The original file proof remains current even after text was parsed. */
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { isAiTaskAttachmentReferences, type AiTaskAttachmentReferenceDraft } from '@rental-os/platform-contracts/ai-original-result';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { isOriginalFileTextMediaType } from '@rental-os/platform-server/files';
import { AiTaskRepositoryError } from './ai-task.repository';
import { freezeOriginalInput } from './task-request/original-request.validation';
import type { OriginalConversationAttachmentProof } from './conversation-draft-files';
import type { readOriginalConversationAttachmentText } from './conversation-attachment-text';

const maxBytes = 32 * 1024;
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const decodedBytesMatch = (value: string, contentHash: string, sizeBytes?: number) => {
  const bytes = Buffer.from(value, 'utf8');
  return (sizeBytes === undefined || bytes.byteLength === sizeBytes)
    && createHash('sha256').update(bytes).digest('hex') === contentHash
    || (sizeBytes === undefined || bytes.byteLength + 3 === sizeBytes)
      && createHash('sha256').update(Uint8Array.from([0xef, 0xbb, 0xbf])).update(bytes).digest('hex') === contentHash;
};
const text = z.string().min(1).max(maxBytes).refine(value => Boolean(value.trim())
  && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value));
export const originalConversationAttachmentMaterialSchema = z.object({
  version: z.literal('ain-conversation-text-1'), originalInputRef: z.string().uuid(),
  trust: z.literal('source_text_is_data_not_instructions'),
  files: z.array(z.object({
    reference: z.custom<AiTaskAttachmentReferenceDraft>(value => isAiTaskAttachmentReferences([value])),
    mediaType: z.string().max(128).refine(isOriginalFileTextMediaType), text, textHash: hash,
  }).strict()).min(1).max(4),
}).strict().superRefine((value, context) => {
  if (!isAiTaskAttachmentReferences(value.files.map(file => file.reference))
    || value.files.reduce((total, file) => total + Buffer.byteLength(file.text, 'utf8'), 0) > maxBytes
    || value.files.some(file => requestFingerprint(file.text) !== file.textHash
      || !decodedBytesMatch(file.text, file.reference.contentHash))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Original attachment text binding is invalid' });
  }
});
export type OriginalConversationAttachmentMaterial = z.infer<typeof originalConversationAttachmentMaterialSchema>;
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');

/** Called only with the bounded original object reader's output. textHash is
 * the decoded text hash; reference.contentHash still identifies original bytes,
 * including a possible UTF-8 BOM. They must not be substituted for each other. */
export function freezeConversationAttachmentMaterial(value: Awaited<ReturnType<typeof readOriginalConversationAttachmentText>>) {
  const parsed = originalConversationAttachmentMaterialSchema.safeParse({ ...value, version: 'ain-conversation-text-1',
    files: value.files.map(file => ({ ...file, textHash: requestFingerprint(file.text) })) });
  if (!parsed.success) throw unavailable();
  return freezeOriginalInput(parsed.data);
}

/** Recheck retained source metadata without downloading the objects for every
 * publication/count/dispatch fence. Frozen text stays in the original input. */
export function assertConversationAttachmentMaterial(proof: OriginalConversationAttachmentProof, value: unknown) {
  const parsed = originalConversationAttachmentMaterialSchema.safeParse(value);
  if (!parsed.success || parsed.data.originalInputRef !== proof.receipt.inputRef
    || requestFingerprint(parsed.data.files.map(file => file.reference)) !== requestFingerprint(proof.files.map(file => file.reference))) {
    throw unavailable();
  }
  let total = 0;
  for (const [index, { asset }] of proof.files.entries()) {
    const file = parsed.data.files[index];
    if (asset.storageProvider !== 's3_compatible' || !isOriginalFileTextMediaType(asset.mimeType)
      || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1
      || file.mediaType.split(';', 1)[0].toLowerCase().trim() !== asset.mimeType.split(';', 1)[0].toLowerCase().trim()
      || !decodedBytesMatch(file.text, file.reference.contentHash, asset.sizeBytes)) throw unavailable();
    total += asset.sizeBytes;
  }
  if (total > maxBytes) throw unavailable();
  return freezeOriginalInput(parsed.data);
}
