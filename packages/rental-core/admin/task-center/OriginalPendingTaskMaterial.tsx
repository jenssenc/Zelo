/** Show a current, exact pending record through the supplied read port only.
 * The selected original observation owns its content and finite lifetime. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useOriginalTaskReadExpiry } from '@rental-os/platform-admin/core';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { useRentalTaskCenter } from './runtime';

type Material<T> = { value: T; until: number };
type ReadView<T> = { observation: object } & ({ state: 'reading' | 'denied' | 'unavailable' }
  | { state: 'ready'; material: Material<T> });

export function OriginalPendingTaskMaterial<T>({ observation, current, pageSignal, labels, readMaterial, renderMaterial, onChanged }: {
  observation: object; current(): boolean; pageSignal: AbortSignal;
  labels: { title: string; read: string; reread: string; denied: string; unavailable: string };
  readMaterial(signal: AbortSignal, current: () => boolean): Promise<Material<T>>;
  renderMaterial(value: T): ReactNode; onChanged(): void;
}) {
  const { session } = useRentalTaskCenter();
  const flight = useRef<AbortController | undefined>(undefined);
  const [read, setRead] = useState<ReadView<T>>();
  useLayoutEffect(() => () => {
    const pending = flight.current;
    flight.current = undefined;
    pending?.abort();
  }, [observation, session, pageSignal]);
  const visible = read?.observation === observation && !pageSignal.aborted && current() ? read : undefined;
  const material = visible?.state === 'ready' ? visible.material : undefined;
  const fresh = material && material.until > performance.now() ? material : undefined;
  useOriginalTaskReadExpiry(fresh?.until ?? Infinity, deadline => {
    if (material?.until === deadline) setRead(previous => previous === visible ? undefined : previous);
  });
  const check = async () => {
    if (flight.current || pageSignal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const active = AbortSignal.any([controller.signal, session.currentSessionSignal(), pageSignal]);
    const live = () => flight.current === controller && !active.aborted && current();
    setRead({ observation, state: 'reading' });
    try {
      const material = await readMaterial(active, live);
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      if (!Number.isFinite(material.until) || material.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
      setRead({ observation, state: 'ready', material });
    } catch (error) {
      if (live()) {
        setRead({ observation, state: conversationReadAccessDenied(error, false) ? 'denied' : 'unavailable' });
        const fault = error as { code?: unknown; message?: unknown; response?: { data?: { code?: unknown } } } | null;
        if ([fault?.code, fault?.message, fault?.response?.data?.code].includes('AI_REVISION_CONFLICT')) onChanged();
      }
      throw error;
    } finally {
      if (flight.current === controller) flight.current = undefined;
    }
  };
  return <section className={styles.section} aria-label={labels.title} aria-busy={visible?.state === 'reading'}>
    <ActionButton variant="secondary" label={fresh ? labels.reread : labels.read}
      disabled={visible?.state === 'reading'} onAction={check} />
    {(visible?.state === 'denied' || visible?.state === 'unavailable') && <Alert type="warning"
      title={visible.state === 'denied' ? labels.denied : labels.unavailable} />}
    {fresh && renderMaterial(fresh.value)}
  </section>;
}
