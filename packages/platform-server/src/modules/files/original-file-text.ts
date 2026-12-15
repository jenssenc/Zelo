/** Extract bounded text from an authorized frozen file. This is a data reader,
 * not a renderer or a grant to send the file to a model or another recipient. */
import { readWorkspaceFrozenFileContent } from './original-file-content';
import type { WorkspaceFrozenFileReadParticipants, WorkspaceFrozenFileReference } from './original-file-content';

export type OriginalFileTextFailure = 'unsupported_media_type' | 'invalid_utf8' | 'invalid_text';

export class OriginalFileTextError extends Error {
  constructor(readonly reason: OriginalFileTextFailure) {
    super(`Original file text unavailable: ${reason}`);
    this.name = 'OriginalFileTextError';
  }
}

/** Accept only explicit plain text/Markdown, with no encoding other than UTF-8.
 * Unknown or duplicate MIME parameters must not change how bytes are decoded. */
export function isOriginalFileTextMediaType(value: string): boolean {
  return /^\s*text\/(?:plain|markdown)\s*(?:;\s*charset\s*=\s*(?:utf-8|"utf-8")\s*)?$/iu.test(value);
}

export async function readWorkspaceFrozenFileText(reference: WorkspaceFrozenFileReference, maxBytes: number,
  participants: WorkspaceFrozenFileReadParticipants, signal?: AbortSignal) {
  const content = await readWorkspaceFrozenFileContent(reference, maxBytes, {
    ...participants,
    observe: async (ref, window) => {
      const evidence = await participants.observe(ref, window);
      // Reject unsupported originals before opening their storage object, and
      // check the authoritative metadata again on the underlying final read.
      if (!isOriginalFileTextMediaType(evidence.asset.mimeType)) throw new OriginalFileTextError('unsupported_media_type');
      return evidence;
    },
    acceptsMediaType: value => isOriginalFileTextMediaType(value) && participants.acceptsMediaType?.(value) !== false,
  }, signal);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(content.bytes); }
  catch { throw new OriginalFileTextError('invalid_utf8'); }
  if (!text.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) {
    throw new OriginalFileTextError('invalid_text');
  }
  signal?.throwIfAborted();
  return Object.freeze({ mediaType: content.mediaType, contentHash: content.contentHash,
    sizeBytes: content.bytes.byteLength, text });
}
