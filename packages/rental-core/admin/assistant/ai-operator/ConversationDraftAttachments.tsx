/** Original draft upload controls and retained receipt recovery. Local edits
 * stay with their task draft. Downloads recheck the same completed receipt;
 * signed links belong only to the visible instance. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AI_TASK_ATTACHMENT_LIMIT, type AiConversationFileDownloadObservationDraft } from '@rental-os/platform-contracts/ai-original-result';
import { ActionButton, Alert, Button, FileUpload } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { canPrepareFailedDraftAttachment, canRecoverDraftAttachment, canUploadDraftAttachment, draftAttachmentMaxBytes, draftAttachmentNeedsReconciliation, draftAttachmentReceiptWithdrawn,
  type DraftAttachment, type DraftAttachmentAction } from '../ai-native/conversation-draft-attachments';
import { useOperator } from './OperatorContext';

const observations = {
  completed: ['原上传已确认，等待绑定和读取', 'Original upload confirmed, awaiting binding and reading'],
  pending_upload: ['原文件会话等待上传', 'The original file session is awaiting upload'],
  upload_unavailable: ['原上传暂不可继续，已保留上传记录', 'This upload cannot continue right now. Its reference is retained'],
  freeze_pending: ['原文件正在冻结，待确认完成', 'Original file freeze needs confirmation'],
  not_observed: ['原上传暂未观察到，保留操作定位', 'Original upload is unobserved. Its reference is retained'],
  expired: ['原上传已过期', 'Original upload expired'],
  failed: ['原上传失败', 'Original upload failed'],
} satisfies Record<NonNullable<DraftAttachment['observed']> | 'upload_unavailable', [string, string]>;

function attachmentStatus(item: DraftAttachment, action?: DraftAttachmentAction | 'download'): [string, string] {
  if (action === 'download') return ['正在核对下载权限', 'Checking download access'];
  if (action === 'check') return ['正在核对原上传', 'Checking the original upload'];
  if (action === 'recover' || action === 'upload' && item.attempt === 'complete') return ['正在确认原文件', 'Confirming the original file'];
  if (action === 'upload') return item.attempt === 'put' ? ['正在上传文件', 'Uploading the file'] : ['正在准备原上传', 'Preparing the original upload'];
  if (draftAttachmentReceiptWithdrawn(item)) return ['附件读权待重新核对', 'File access needs verification again'];
  if (item.boundToOriginal && item.observed === 'completed') return ['已关联原轮次，文件内容尚未核读', 'Attached to the original turn. File contents are unverified'];
  if (item.reference && (item.observed === 'failed' || item.observed === 'expired'
    || item.observed === 'pending_upload' || item.observed === 'freeze_pending'))
    return ['原文件回执待复核', 'The original file receipt needs verification'];
  if (item.observed) return observations[item.observed];
  return item.attempt ? ['附件状态待核对', 'File status needs verification'] : ['已选择，待上传', 'Selected, awaiting upload'];
}

export type DraftFilesTurnIssue = 'unobserved' | 'erased' | 'unmatched';

export function ConversationDraftAttachments({ onOpenOriginalFiles, onCheckOriginalTurn, originalTurnIssue }: {
  onOpenOriginalFiles?(origin: Element): void; onCheckOriginalTurn?(): Promise<void>;
  originalTurnIssue?: DraftFilesTurnIssue;
}) {
  const operator = useOperator(), { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const owner = operator.draftFileLocation;
  const [picker, setPicker] = useState<{ owner: typeof owner; open: boolean; error?: string } | null>(null);
  const [download, setDownload] = useState<{ owner: typeof owner; item: DraftAttachment;
    receipt: AiConversationFileDownloadObservationDraft | null; feedback?: 'retry' | 'expired' } | null>(null);
  const mounted = useRef(false), request = useRef<object | null>(null);
  const access = operator.draftFileAccess, uploadsAvailable = Boolean(access);
  const scope = useRef({ owner, operator, access }); scope.current = { owner, operator, access };
  const currentPicker = uploadsAvailable && picker?.owner === owner ? picker : null;
  const pickerRef = useRef(currentPicker);
  pickerRef.current = currentPicker;
  const shownDownload = download?.owner === owner && operator.current() && operator.canDownloadDraftFile(download.item) ? download : null;
  const currentDownload = shownDownload?.receipt && operator.canOpenDraftFileDownload(shownDownload.item, shownDownload.receipt)
    ? { item: shownDownload.item, receipt: shownDownload.receipt } : null;
  const pickerId = useId();
  const ownsFile = (item: DraftAttachment) => mounted.current && scope.current.owner === owner && scope.current.access === access
    && scope.current.operator.current() && scope.current.operator.canDownloadDraftFile(item);
  const forgetDownload = (value: NonNullable<typeof download>, expired = false) => {
    if (!mounted.current || scope.current.owner !== owner) return;
    setDownload(previous => previous !== value ? previous : expired && ownsFile(value.item)
      ? { owner, item: value.item, receipt: null, feedback: 'expired' } : null);
  };
  useLayoutEffect(() => {
    mounted.current = true;
    request.current = null;
    setDownload(null);
    setPicker(null);
    const hide = () => {
      if (document.hidden) { request.current = null; setDownload(null); setPicker(null); }
    };
    document.addEventListener('visibilitychange', hide);
    return () => { mounted.current = false; request.current = null; document.removeEventListener('visibilitychange', hide); };
  }, [owner, access]);
  useEffect(() => {
    if (!download) return;
    if (!shownDownload) { forgetDownload(download); return; }
    if (!download.receipt) return;
    const remaining = Date.parse(download.receipt.expiresAt) - Date.now();
    if (!currentDownload) { forgetDownload(download, remaining <= 0); return; }
    const timer = setTimeout(() => forgetDownload(download, true), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [download, shownDownload, Boolean(currentDownload)]);
  const readDownload = async (item: DraftAttachment) => {
    if (!ownsFile(item) || request.current || !scope.current.operator.canEditDraftFiles()) throw Error('AI_SCOPE_CHANGED');
    const pending = {};
    request.current = pending;
    setDownload(null);
    const selected = () => request.current === pending && ownsFile(item);
    try {
      const receipt = await operator.readDraftFileDownload(item);
      if (!selected() || !scope.current.operator.canOpenDraftFileDownload(item, receipt)) throw Error('AI_SCOPE_CHANGED');
      setDownload({ owner, item, receipt });
    } catch (error) {
      // The original port withdraws refused receipts. Only the still-current
      // attachment can offer another explicit read after an unsuccessful one.
      if (selected()) setDownload({ owner, item, receipt: null, feedback: 'retry' });
      throw error;
    } finally { if (request.current === pending) request.current = null; }
  };
  if (!operator.draftFilesEnabled || !operator.current()) return null;
  const items = operator.draftFiles?.items ?? [], editable = operator.canEditDraftFiles(), canPrepare = operator.canPrepareDraftFiles();
  const canSelect = operator.canSelectDraftFiles();
  if (!items.length && !canSelect) return null;
  const retained = items.length > 0 && !canPrepare && !operator.draftFileWork && !operator.active.running;
  const olderRevision = retained && operator.draftFileScopeChanged();
  const canReadOriginal = Boolean(operator.active.native || operator.active.hasOriginal || operator.draftFiles?.scope);
  const labelSelect = label('选择草稿附件', 'Choose draft files');
  const openOriginalFiles = !originalTurnIssue && items.some(item => item.boundToOriginal && !draftAttachmentReceiptWithdrawn(item))
    ? onOpenOriginalFiles : undefined;
  const unresolved = items.filter(item => item.attempt && draftAttachmentNeedsReconciliation(item));
  // Check only the explicitly selected original keys. Never resume a PUT,
  // complete a freeze or allocate a replacement upload on this path.
  const checkRemaining = async () => {
    for (const item of unresolved) {
      const live = scope.current;
      if (!mounted.current || live.owner !== owner || live.access !== access || !live.operator.current()
        || !live.operator.canCheckDraftFile(item)) throw Error('AI_SCOPE_CHANGED');
      await live.operator.checkDraftFile(item);
    }
  };
  const checkOriginalTurn = olderRevision && originalTurnIssue !== 'erased' && onCheckOriginalTurn ? <ActionButton type="button" variant="secondary"
    disabled={operator.active.running || operator.readingOriginal}
    label={openOriginalFiles ? label('核对已关联附件', 'Check attached files')
      : label('核对并打开草稿所属轮次', 'Check and open the original draft turn')}
    pendingLabel={label('正在核对原附件…', 'Checking original files…')}
    successLabel={label('已核对原轮次', 'Original turn verified')} onAction={onCheckOriginalTurn} /> : undefined;
  return <section aria-label={label('草稿附件', 'Draft files')}>
    {retained && <Alert type={olderRevision ? 'warning' : 'info'} title={olderRevision
      ? label('附件仍属于原草稿版本', 'Files belong to the original draft revision') : label('草稿附件已保留', 'Draft files retained')}
      description={olderRevision
        ? label('当前对话修订已变化。未核实的上传仍保留在原草稿。',
          'The conversation revision changed. Unverified uploads stay with the original draft.')
        : !uploadsAvailable ? label('当前原上传入口不可用。本地文件和原上传定位仍保留。',
          'The original upload entry is unavailable. Local files and original upload references are retained.')
          : label('先核对原对话和上传状态，再继续处理这些附件。',
            'Check the original conversation and upload status before continuing with these files.')}
      action={openOriginalFiles ? <div className="panel-toolbar"><Button htmlType="button" size="small" variant="outlined"
        onClick={event => openOriginalFiles(event.currentTarget)}>{label('查看原轮次附件', 'View files from the original turn')}</Button>
        {checkOriginalTurn}</div>
        : checkOriginalTurn ?? (!olderRevision && canReadOriginal && !operator.pendingSubmissionCount ? <ActionButton type="button" variant="secondary"
        disabled={operator.active.running || operator.readingOriginal}
        pending={operator.readingOriginal} pendingLabel={label('正在核对原对话…', 'Checking the original conversation…')}
        label={label('核对附件所属对话', 'Check the files’ original conversation')}
        successLabel={label('已读取原对话', 'Original conversation read')}
        onAction={() => operator.readOriginal()} /> : undefined)} />}
    {retained && originalTurnIssue && <p className="operator-caption" role="status">{originalTurnIssue === 'unmatched'
      ? label('原轮次没有匹配的附件回执。请核对原上传，不会跳转到其他文件。',
        'No attachment receipt matched this draft. Check the original uploads. No other files will open.')
      : originalTurnIssue === 'unobserved'
      ? label('尚未观察到这一轮次的受理记录。请按每个文件的原上传定位核对。',
        'Admission for this turn has not been observed. Check each file using its original upload reference.')
      : label('原轮次的材料已清理。原上传定位已保留。',
        'Material for this turn was erased. The original upload references are retained.')}</p>}
    {uploadsAvailable && <Button htmlType="button" size="small" variant="outlined" disabled={!canSelect || items.length >= AI_TASK_ATTACHMENT_LIMIT}
      aria-expanded={Boolean(currentPicker?.open)} aria-controls={currentPicker?.open ? pickerId : undefined}
      onClick={() => setPicker({ owner, open: !currentPicker?.open })}>
      {labelSelect}
    </Button>}
    {canSelect && !canPrepare && <p className="operator-caption">{label('可先把本地文件放入本 Task 的未发送草稿。核对下一轮后，再手动上传。',
      'Choose local files for this task’s unsent draft. Upload explicitly after verifying the next turn.')}</p>}
    {currentPicker?.open && <div id={pickerId}><FileUpload value={[]} disabled={!canSelect} multiple maxSize={draftAttachmentMaxBytes}
      label={labelSelect} description={label(`原草稿最多 ${AI_TASK_ATTACHMENT_LIMIT} 个文件。单个文件上限 20 MiB。`,
        `Up to ${AI_TASK_ATTACHMENT_LIMIT} files per draft. Each file is limited to 20 MiB.`)} onChange={files => {
        if (!files.length || !mounted.current || document.hidden || pickerRef.current !== currentPicker
          || scope.current.owner !== owner || scope.current.access !== access || !scope.current.operator.canSelectDraftFiles()) return;
        try {
          scope.current.operator.addDraftFiles(files.map(item => item.file));
          setPicker(previous => previous === currentPicker ? null : previous);
        }
        catch (error) {
          if (error instanceof Error && error.message === 'AI_SCOPE_CHANGED') return;
          const message = error instanceof Error && error.message === 'AI_DRAFT_FILE_LIMIT'
            ? label('此次选择超过原草稿文件上限。', 'This selection exceeds the draft file limit.')
            : label('请选择有明确类型的非空文件，并核对文件名和大小。', 'Choose nonempty files with a known type, and check their names and sizes.');
          setPicker(previous => previous === currentPicker ? { ...currentPicker, error: message } : previous);
        }
      }} /></div>}
    {currentPicker?.error && <p role="alert" className="operator-caption">{currentPicker.error}</p>}
    {items.length > 0 && <>
      {uploadsAvailable && unresolved.length > 1 && <ActionButton type="button" variant="secondary"
        disabled={!unresolved.every(operator.canCheckDraftFile)}
        label={label(`核对待确认的原上传（${unresolved.length}）`, `Check outstanding uploads (${unresolved.length})`)}
        pendingLabel={label('正在逐项核对…', 'Checking each upload…')}
        successLabel={label('已读取原上传状态，请逐项查看', 'Upload states read. Review each file.')} onAction={checkRemaining} />}
      {items.some(item => !item.boundToOriginal) && <p className="operator-caption">{label('当前只支持准备草稿附件。发送文字前请从草稿移除文件。',
        'You can prepare draft files here. Remove the files before sending the text.')}</p>}
      <ul>{items.map(item => {
        const busy = operator.draftFileWork === item.uploadKey;
        const uploadAllowed = canUploadDraftAttachment(item);
        const needsReconciliation = draftAttachmentNeedsReconciliation(item);
        const removalHint = `${pickerId}-${item.uploadKey}-removal`;
        const feedback = shownDownload?.item === item ? shownDownload.feedback : undefined;
        const downloadHint = `${pickerId}-${item.uploadKey}-download`;
        return <li key={item.uploadKey} style={{ overflowWrap: 'anywhere' }}>
          <strong>{safeDisplayText(item.fileName, 180)}</strong>
          <p className="operator-caption">{new Intl.NumberFormat(locale).format(item.sizeBytes)} B · {safeDisplayText(item.mimeType, 127)}</p>
          <p className="operator-caption" role="status">{label(...attachmentStatus(item, busy ? operator.draftFileAction : undefined))}</p>
          <div className="panel-toolbar">
            {uploadsAvailable && (uploadAllowed || busy && operator.draftFileAction === 'upload') && <ActionButton type="button" variant="secondary" disabled={!canPrepare}
              label={item.attempt ? label('继续原上传', 'Continue the original upload') : label('上传文件', 'Upload file')}
              successLabel={label('原上传已确认', 'Original upload confirmed')} onAction={() => operator.actOnDraftFile(item.uploadKey, 'upload')} />}
            {uploadsAvailable && canPrepareFailedDraftAttachment(item) && <Button htmlType="button" size="small" variant="outlined"
              disabled={!operator.canPrepareFailedDraftFile(item)} onClick={() => operator.prepareFailedDraftFile(item)}>
              {label('重新准备此文件', 'Prepare this file again')}
            </Button>}
            {uploadsAvailable && item.attempt && <ActionButton type="button" variant="secondary" disabled={!operator.canCheckDraftFile(item)}
              label={label('核对原上传', 'Check the original upload')} successLabel={label('已读取原上传状态', 'Original upload status read')}
              onAction={() => operator.checkDraftFile(item)} />}
            {uploadsAvailable && (canRecoverDraftAttachment(item) || busy && operator.draftFileAction === 'recover')
              && <ActionButton type="button" variant="secondary" disabled={!canPrepare}
              label={label('确认原文件冻结', 'Confirm the original file freeze')}
              successLabel={label('原上传已确认', 'Original upload confirmed')} onAction={() => operator.actOnDraftFile(item.uploadKey, 'recover')} />}
            {operator.canDownloadDraftFile(item) && <ActionButton type="button" variant="secondary" disabled={!editable}
              aria-describedby={feedback ? downloadHint : undefined}
              label={feedback === 'retry' ? label('重新核对下载', 'Retry download access')
                : feedback === 'expired' ? label('重新获取下载链接', 'Renew download link') : label('获取下载链接', 'Get download link')}
              successLabel={label('下载链接已就绪', 'Download link ready')}
              onAction={() => readDownload(item)} />}
            {currentDownload?.item === item && <a href={currentDownload.receipt.downloadUrl} download={item.fileName}
              target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={event => {
                if (!download) { event.preventDefault(); return; }
                if (!ownsFile(item) || !scope.current.operator.canOpenDraftFileDownload(item, currentDownload.receipt)) {
                  event.preventDefault();
                  forgetDownload(download, Date.parse(currentDownload.receipt.expiresAt) <= Date.now());
                } else {
                  // Let the browser follow the authorized link before removing it.
                  setTimeout(() => forgetDownload(download), 0);
                }
              }}>{label('下载原附件', 'Download original attachment')}</a>}
            <Button htmlType="button" size="small" variant="outlined" disabled={!operator.canRemoveDraftFile(item)}
              aria-describedby={needsReconciliation ? removalHint : undefined}
              onClick={() => operator.removeDraftFile(item)}>{label('从草稿移除', 'Remove from draft')}</Button>
          </div>
          {feedback && <p id={downloadHint} className="operator-caption" role="status">{feedback === 'retry'
            ? label('本次未取得可用下载链接，可按原文件回执重新核对。', 'No usable download link was retrieved. Check access again using the original file receipt.')
            : label('下载链接已过期，请重新核对权限并获取链接。', 'The download link expired. Verify access again to obtain a new link.')}</p>}
          {needsReconciliation && <p id={removalHint} className="operator-caption">
            {item.reference ? label('已保留原文件回执。请核对同一次上传，核实前暂不能移除此文件。',
              'The original file receipt is retained. Check that upload before removing this file.')
              : olderRevision ? label('此文件的原上传尚未核实。旧修订已关闭上传操作，原定位仍保留。',
              'The original upload is unverified. Upload operations are closed for this revision and its original reference is retained.')
              : label('先完成或核对原上传，再从草稿移除；返回后仍使用同一上传定位。',
                'Complete or check the original upload before removing it. Its original reference is retained when you return.')}</p>}
        </li>;
      })}</ul>
    </>}
  </section>;
}
