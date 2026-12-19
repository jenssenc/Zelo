/** Copy only the displayed model text after its original reader reauthorizes
 * the same result. A clipboard action never starts a model or a business step. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { AiTaskModelObservationDraft } from '@rental-os/shared';
import { ActionButton } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { useRentalAssistant } from '../host';

export function ConversationModelCopy({ identity, result, current, read, onUnavailable }: {
  identity: string;
  result: AiTaskModelObservationDraft;
  current(): boolean;
  read(signal: AbortSignal, check: () => void): Promise<AiTaskModelObservationDraft>;
  onUnavailable(error: unknown): void;
}) {
  const { currentSessionSignal, currentSessionEpoch } = useRentalAssistant();
  const { locale, t } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const session = currentSessionSignal(), epoch = currentSessionEpoch();
  const owner = JSON.stringify([identity, epoch, result.taskId, result.runId, result.resultId]);
  const scope = useRef({ owner, result, current, read, onUnavailable });
  scope.current = { owner, result, current, read, onUnavailable };
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false), [copyError, setCopyError] = useState(false);
  const owns = () => mounted.current && scope.current.owner === owner && scope.current.result === result
    && currentSessionSignal() === session && currentSessionEpoch() === epoch && !session.aborted;
  const active = () => owns() && !document.hidden && scope.current.current();
  useLayoutEffect(() => {
    mounted.current = true;
    const clear = () => { flight.current?.abort(); flight.current = null; setBusy(false); setCopyError(false); };
    clear(); session.addEventListener('abort', clear); document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      session.removeEventListener('abort', clear); document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, result, session]);
  const copy = async () => {
    if (!active() || flight.current || result.status !== 'available' || !result.text) throw Error('AI_SCOPE_CHANGED');
    setCopyError(false);
    // Do not fall back to a hidden DOM selection or a local download when the
    // browser denies clipboard access; the original text remains readable.
    if (!navigator.clipboard?.writeText) throw Error('AI_CLIPBOARD_UNAVAILABLE');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    flight.current = controller; setBusy(true);
    const reading = () => active() && flight.current === controller && !signal.aborted;
    const check = () => { if (!reading()) throw Error('AI_SCOPE_CHANGED'); };
    let sourceVerified = false;
    try {
      const verified = await scope.current.read(signal, check); check();
      if (verified.taskId !== result.taskId || verified.runId !== result.runId || verified.resultId !== result.resultId
        || verified.sceneCode !== result.sceneCode || verified.status !== 'available' || !verified.text
        || verified.text.trust !== 'unverified_model_text_not_execution_evidence' || verified.text.value !== result.text.value)
        throw Error('AI_REVISION_CONFLICT');
      sourceVerified = true;
      await navigator.clipboard.writeText(verified.text.value); check();
    } catch (error) {
      if (!sourceVerified && reading()) scope.current.onUnavailable(error);
      throw error;
    } finally {
      if (flight.current === controller) { flight.current = null; if (mounted.current) setBusy(false); }
    }
  };
  return <><ActionButton type="button" variant="secondary" disabled={busy || session.aborted || document.hidden || !current()}
    label={label('复制原模型文本', 'Copy original model text')} pendingLabel={label('正在核对并复制', 'Checking and copying')}
    successLabel={label('已复制原模型文本', 'Original model text copied')}
    onActionError={() => { if (active()) setCopyError(true); }} onAction={copy} />
    {copyError && <p className="operator-caption" role="status">
      {label('未能复制，请重新核对或检查浏览器权限。', 'Could not copy. Check the result and browser permission.')}
    </p>}</>;
}
