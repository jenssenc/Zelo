/** A bounded local projection of an active original invocation. There is no
 * resume, delivery ledger or authority here. Reads still need the original
 * Task, admission and current lease checks; a different process has no text. */
import { AI_LIVE_TEXT_PREVIEW_MAX_BYTES, AI_LIVE_TEXT_PREVIEW_MAX_REVISION,
  type AiTaskLiveTextPreviewDraft } from '@rental-os/platform-contracts/ai-original-result';

export type TaskModelLiveTextKey = { scopeId: string; actorId: string; taskId: string; runId: string;
  stepId: string; fingerprint: string; holderId: string; fence: string };
const MAX_ACTIVE_PREVIEWS = 64, MAX_CALL_MS = 120_000, MAX_FRESH_MS = 4_000;
type Window = { expiresAt: number; currentAt: number; bytes: number; revision: number; text: string; capped: boolean };
const windows = new Map<string, Window>();
const keyOf = (key: TaskModelLiveTextKey) => JSON.stringify([key.scopeId, key.actorId,
  key.taskId, key.runId, key.stepId, key.fingerprint, key.holderId, key.fence]);

export function openTaskModelLiveText(key: TaskModelLiveTextKey, originalExpiry: Date, signal: AbortSignal) {
  const now = Date.now(), expiresAt = Math.min(originalExpiry.getTime(), now + MAX_CALL_MS), id = keyOf(key);
  if (signal.aborted || !Number.isFinite(expiresAt) || expiresAt <= now) return;
  for (const [candidate, entry] of windows) if (entry.expiresAt <= now) windows.delete(candidate);
  if (windows.has(id) || windows.size >= MAX_ACTIVE_PREVIEWS) return;
  const entry: Window = { expiresAt, currentAt: 0, bytes: 0, revision: 0, text: '', capped: false };
  windows.set(id, entry);
  const close = () => {
    signal.removeEventListener('abort', close);
    if (windows.get(id) === entry) windows.delete(id);
    entry.text = '';
  };
  signal.addEventListener('abort', close, { once: true });
  return { close, append(delta: string) {
    const now = Date.now();
    if (signal.aborted || now >= entry.expiresAt || windows.get(id) !== entry) { close(); return; }
    if (!delta) return;
    entry.currentAt = now;
    if (entry.capped) return;
    const size = Buffer.byteLength(delta);
    if (entry.bytes + size > AI_LIVE_TEXT_PREVIEW_MAX_BYTES || entry.revision >= AI_LIVE_TEXT_PREVIEW_MAX_REVISION) {
      entry.capped = true; return;
    }
    entry.bytes += size;
    entry.text += delta;
    entry.revision++;
  } };
}

export function readTaskModelLiveText(key: TaskModelLiveTextKey): AiTaskLiveTextPreviewDraft | undefined {
  const id = keyOf(key), entry = windows.get(id), now = Date.now();
  if (!entry) return;
  if (entry.expiresAt <= now) { windows.delete(id); return; }
  if (!entry.text || now - entry.currentAt >= MAX_FRESH_MS) return;
  return { taskId: key.taskId, runId: key.runId, text: entry.text, revision: entry.revision, trust: 'provisional_model_text' };
}
