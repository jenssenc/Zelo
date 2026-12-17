/** Explicit metadata and download reads for one retained original turn.
 * Admission and Task checks surround each file read. Signed URLs stay in this
 * visible instance and never enter a draft, model input or original receipt. */
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiConversationTurnObservationDraft } from '@rental-os/shared';
import { isAiConversationFileDownloadObservation, isAiConversationOriginalFilesObservation,
  type AiConversationOriginalFilesObservationDraft, type AiConversationFileDownloadObservationDraft } from '@rental-os/platform-contracts/ai-original-result';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { useRentalAssistant } from '../host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';

type FileItem = AiConversationOriginalFilesObservationDraft['files'][number];
type FileMaterial = { observation: AiConversationOriginalFilesObservationDraft; taskBasis: string };
type Download = { file: FileItem; receipt: AiConversationFileDownloadObservationDraft };
export type ConversationOriginalFilesHandle = { read(): Promise<void> };
type View = { owner: string; material: FileMaterial | null; download: Download | null;
  downloadFeedback: { file: FileItem; status: 'retry' | 'expired' } | null;
  busy: boolean; error: 'unavailable' | 'access_denied' | 'changed' | null };
const emptyView = (owner: string): View => ({ owner, material: null, download: null, downloadFeedback: null, busy: false, error: null });

function temporaryDownloadFailure(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } } | null;
  if (!value || [value.code, value.message, value.response?.data?.code].some(code => typeof code === 'string' && code.startsWith('AI_'))) return false;
  const status = value.response?.status;
  return typeof status === 'number' ? status === 408 || status === 429 || status >= 500 && status < 600
    : ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT'].includes(String(value.code));
}

export function ConversationOriginalFiles({ identity, conversationId, turn, observationKey, visible, current,
  onAccessDenied, onAdmissionChanged, ref }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; observationKey?: string;
  visible: boolean; current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void;
  ref?: Ref<ConversationOriginalFilesHandle>;
}) {
  const { aiConversationOriginalFilesApi: api, aiConversationsApi, aiTaskCenterApi,
    currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), session = currentSessionSignal();
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const actorOf = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, epoch]);
  const actor = actorOf(auth), admissionOwner = JSON.stringify([identity, actor, conversationId, turn]);
  const owner = JSON.stringify([admissionOwner, observationKey]);
  const eligible = validateAiConversationTurnDraft(turn) && turn.material === 'retained' && !!turn.task && !('creation' in turn);
  const scope = useRef({ owner, admissionOwner, visible, current, api, onAccessDenied, onAdmissionChanged });
  scope.current = { owner, admissionOwner, visible, current, api, onAccessDenied, onAdmissionChanged };
  const flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const [view, setView] = useState(() => emptyView(owner));
  const latest = useRef(view); latest.current = view;
  const publish = (next: View) => { latest.current = next; setView(next); };
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.admissionOwner === admissionOwner && scope.current.api === api
      && currentSessionEpoch() === epoch && currentSessionSignal() === session && !session.aborted
      && now.sessionVerified && !!now.token && !!now.user && !now.user.isSaasAdmin
      && !!now.tenant?.tenantId && !!now.currentWorkspaceId && actorOf(now) === actor;
  };
  const permitted = () => !!api && eligible && owns() && scope.current.owner === owner
    && scope.current.visible && !document.hidden && scope.current.current();
  const clear = () => { flight.current?.abort(); flight.current = null; publish(emptyView(owner)); };
  const allowed = permitted();
  useLayoutEffect(() => {
    mounted.current = true; clear();
    const revoke = () => { if (!permitted()) clear(); };
    const unsubscribe = useAuthStore.subscribe(revoke);
    session.addEventListener('abort', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      unsubscribe(); session.removeEventListener('abort', clear); document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, session, api, allowed]);

  const originalQuery = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId,
    admissionKey: turn.admissionKey, originalInputRef: turn.original.inputRef };
  const downloadQuery = (file: FileItem) => ({ ...originalQuery, source: 'original' as const, reference: file.reference });
  const read = async (file?: FileItem) => {
    if (!api || !mounted.current || !permitted() || flight.current || !turn.task) throw Error('AI_SCOPE_CHANGED');
    const previous = latest.current;
    if (file && (previous.owner !== owner || !previous.material?.observation.files.includes(file))) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    // Keep the initiating file control mounted while rechecking its access.
    // A previous signed URL is always withdrawn before the new request starts.
    flight.current = controller; publish({ ...emptyView(owner), material: file ? previous.material : null, busy: true });
    const active = () => mounted.current && flight.current === controller && !signal.aborted && permitted();
    const check = () => { if (!active()) throw Error('AI_SCOPE_CHANGED'); };
    let checkingTask = true;
    const verify = async () => {
      checkingTask = true; check();
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const admission = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(admission, query);
      if (verified && admission.result && !displaySame(admission.result, turn)) {
        if (mounted.current && owns()) { clear(); scope.current.onAdmissionChanged(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!admission.result) throw Error('AI_RESULT_UNKNOWN');
      const task = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(turn.task!.taskId, signal), turn.task!.taskId); check();
      const basis = taskCenterSnapshotKey(task);
      if (task.sceneCode !== turn.capabilityCode || task.sceneVersion !== turn.capabilityVersion
        || observationKey !== undefined && observationKey !== basis) throw Error('AI_REVISION_CONFLICT');
      return basis;
    };
    try {
      const basis = await verify();
      if (file && previous.material?.taskBasis !== basis) throw Error('AI_REVISION_CONFLICT');
      checkingTask = false;
      let material: FileMaterial, download: Download | null = null;
      if (file) {
        const query = downloadQuery(file), receipt = await api.download(query, signal); check();
        if (!isAiConversationFileDownloadObservation(receipt, query) || receipt.fileName !== file.fileName) throw Error('AI_RESOURCE_UNAVAILABLE');
        material = previous.material!; download = { file, receipt };
      } else {
        const observation = await api.read(originalQuery, signal); check();
        if (!isAiConversationOriginalFilesObservation(observation, originalQuery)) throw Error('AI_RESOURCE_UNAVAILABLE');
        material = { observation, taskBasis: basis };
      }
      if (await verify() !== basis) throw Error('AI_REVISION_CONFLICT');
      if (download && !isAiConversationFileDownloadObservation(download.receipt, downloadQuery(download.file))) throw Error('AI_RESOURCE_UNAVAILABLE');
      publish({ owner, material, download, downloadFeedback: null, busy: false, error: null });
    } catch (error) {
      // File ACL failures withdraw this file view. An original Admission or
      // Task refusal also withdraws the owning turn, including a late refusal.
      if (mounted.current && owns() && conversationReadAccessDenied(error, active())) {
        if (checkingTask) { clear(); scope.current.onAccessDenied(); }
        else if (active()) publish({ ...emptyView(owner), error: 'access_denied' });
      } else if (active()) {
        if (file && !checkingTask && temporaryDownloadFailure(error)) {
          // Only a transport failure during this file's read can retain its
          // already-verified metadata. Retry stays on the same original file
          // and repeats Admission/Task checks; no signed URL is retained.
          publish({ ...emptyView(owner), material: previous.material, downloadFeedback: { file, status: 'retry' } });
        } else publish({ ...emptyView(owner), error: conversationReceiptUnavailable(error) ? 'changed' : 'unavailable' });
      }
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const forgetDownload = (download: Download, expired = false) => {
    const now = latest.current;
    if (mounted.current && scope.current.owner === owner && now.owner === owner && now.download === download) publish({ ...now, download: null,
      downloadFeedback: expired ? { file: download.file, status: 'expired' } : null });
  };
  const canOpen = (download: Download) => mounted.current && permitted() && !flight.current
    && latest.current.owner === owner && latest.current.download === download
    && latest.current.material?.observation.files.includes(download.file)
    && isAiConversationFileDownloadObservation(download.receipt, downloadQuery(download.file));
  useImperativeHandle(ref, () => ({ read: () => read() }));
  useEffect(() => {
    const download = view.owner === owner ? view.download : null;
    if (!download) return;
    const timer = setTimeout(() => forgetDownload(download, true), Math.max(0, Date.parse(download.receipt.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [owner, view.download]);

  if (!allowed) return null;
  const shown = view.owner === owner ? view : emptyView(owner);
  return <section aria-label={label('本轮附件', 'Files from this turn')} aria-busy={shown.busy}>
    <ActionButton variant="secondary" disabled={shown.busy} onAction={() => read()}
      label={shown.material ? label('重读本轮附件', 'Read these files again') : label('查看本轮附件', 'View files from this turn')} />
    {shown.busy && <p className="operator-caption" role="status">{label('正在核对本轮附件…', 'Checking files from this turn…')}</p>}
    {shown.error && <Alert type="warning" title={shown.error === 'access_denied'
      ? label('当前无权读取本轮附件。', 'Access to these files is unavailable.')
      : shown.error === 'changed' ? label('原轮次或附件依据已变化，请重新读取本轮附件。', 'The turn or file reference changed. Read the files from this turn again.')
        : label('本轮附件暂不可读取，请重新核对。', 'These files are unavailable. Read them again to verify access.')} />}
    {shown.material && (shown.material.observation.files.length ? <>
      <p className="operator-caption">{label('文件内容读取情况尚未核实。', 'Whether the file content was read is unverified.')}</p>
      <ul>{shown.material.observation.files.map(file => {
        const download = shown.download?.file === file ? shown.download : null;
        const feedback = shown.downloadFeedback?.file === file ? shown.downloadFeedback.status : null;
        return <li key={file.reference.uploadSessionId} style={{ overflowWrap: 'anywhere' }}>
          <strong>{safeDisplayText(file.fileName, 180)}</strong>
          <p className="operator-caption">{new Intl.NumberFormat(locale).format(file.sizeBytes)} B · {safeDisplayText(file.mimeType, 127)}</p>
          <div className="panel-toolbar">
            <ActionButton variant="secondary" disabled={shown.busy} onAction={() => read(file)}
              label={feedback === 'retry' ? label('重新核对下载', 'Retry download access')
                : feedback === 'expired' ? label('重新获取下载链接', 'Renew download link') : label('获取下载链接', 'Get download link')}
              successLabel={label('下载链接已就绪', 'Download link ready')} />
            {download && canOpen(download) && <a href={download.receipt.downloadUrl} download={file.fileName} target="_blank"
              rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={event => {
                if (!canOpen(download)) { event.preventDefault(); forgetDownload(download, Date.parse(download.receipt.expiresAt) <= Date.now()); }
                else setTimeout(() => forgetDownload(download), 0);
              }}>{label('下载原附件', 'Download original attachment')}</a>}
          </div>
          {feedback && <p className="operator-caption" role="status">{feedback === 'retry'
            ? label('下载读取暂未完成，可按同一原文件重新核对。', 'The download read did not complete. Retry using the same original file.')
            : label('下载链接已过期，请重新核对权限并获取链接。', 'The download link expired. Verify access again to obtain a new link.')}</p>}
        </li>;
      })}</ul>
    </> : <p role="status">{label('本轮没有已关联附件。', 'No files are attached to this turn.')}</p>)}
  </section>;
}
