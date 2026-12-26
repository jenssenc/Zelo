/** Original draft upload controls and retained receipt recovery. Local edits
 * stay with their task draft. Downloads recheck the same completed receipt;
 * signed links belong only to the visible instance. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AI_TASK_ATTACHMENT_LIMIT, type AiConversationFileDownloadObservationDraft } from '@rental-os/platform-contracts/ai-original-result';
import { ActionButton, Alert, Button, FileUpload } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { canUploadDraftAttachment, draftAttachmentMaxBytes, draftAttachmentNeedsReconciliation,
  type DraftAttachment, type DraftAttachmentAction } from '../ai-native/conversation-draft-attachments';
import { useOperator } from './OperatorContext';

const observations: Record<NonNullable<DraftAttachment['observed']>, [string, string]> = {
  completed: ['原上传已确认，仅保存在草稿中', 'Upload confirmed, held in the draft only'],
  pending_upload: ['原文件会话等待上传', 'The original file session is awaiting upload'],
  upload_unavailable: ['原上传暂不可继续，已保留上传记录', 'This upload cannot continue right now. Its reference is retained'],
  freeze_pending: ['原文件正在冻结，待确认完成', 'Original file freeze needs confirmation'],
  not_observed: ['原上传暂未观察到，保留操作定位', 'Original upload is unobserved. Its reference is retained'],
  expired: ['原上传已过期', 'Original upload expired'],
  failed: ['原上传失败', 'Original upload failed'],
};

function attachmentStatus(item: DraftAttachment, action?: DraftAttachmentAction | 'download'): [string, string] {
  if (action === 'download') return ['正在核对下载权限', 'Checking download access'];
  if (action === 'check') return ['正在核对原上传', 'Checking the original upload'];
  if (action === 'recover' || action === 'upload' && item.attempt === 'complete') return ['正在确认原文件', 'Confirming the original file'];
  if (action === 'upload') return item.attempt === 'put' ? ['正在上传文件', 'Uploading the file'] : ['正在准备原上传', 'Preparing the original upload'];
  if (item.observed === 'pending_upload' && item.attempt !== 'begin')
    return ['已尝试上传，尚未取得完成回执。请稍后核对原上传。', 'Upload attempted. Check the original receipt again later.'];
  if (item.observed) return observations[item.observed];
  return item.attempt ? ['附件状态待核对', 'File status needs verification'] : ['已选择，待上传', 'Selected, awaiting upload'];
}

export function ConversationDraftAttachments() {
  const operator = useOperator(), { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const owner = operator.draftFileLocation;
  const [picker, setPicker] = useState<{ owner: typeof owner; open: boolean; error?: string } | null>(null);
  const [download, setDownload] = useState<{ owner: typeof owner; item: DraftAttachment;
    receipt: AiConversationFileDownloadObservationDraft | null; feedback?: 'retry' | 'expired' } | null>(null);
  const mounted = useRef(false), request = useRef<object | null>(null);
  const scope = useRef({ owner, operator }); scope.current = { owner, operator };
  const canPrepare = operator.canPrepareDraftFiles();
  const currentPicker = canPrepare && picker?.owner === owner ? picker : null;
  const pickerRef = useRef(currentPicker);
  pickerRef.current = currentPicker;
  useLayoutEffect(() => {
    if (!currentPicker && picker) setPicker(null);
  }, [picker, currentPicker]);
  const shownDownload = download?.owner === owner && operator.current() && operator.canDownloadDraftFile(download.item) ? download : null;
  const currentDownload = shownDownload?.receipt && operator.canOpenDraftFileDownload(shownDownload.item, shownDownload.receipt)
    ? { item: shownDownload.item, receipt: shownDownload.receipt } : null;
  const pickerId = useId();
  const ownsFile = (item: DraftAttachment) => mounted.current && scope.current.owner === owner
    && scope.current.operator.current() && scope.current.operator.canDownloadDraftFile(item);
  const forgetDownload = (value: NonNullable<typeof download>, expired = false) => {
    setDownload(previous => previous !== value ? previous : expired && ownsFile(value.item)
      ? { owner, item: value.item, receipt: null, feedback: 'expired' } : null);
  };
  useLayoutEffect(() => {
    mounted.current = true;
    request.current = null;
    setDownload(null);
    const hide = () => {
      if (document.hidden) { request.current = null; pickerRef.current = null; setDownload(null); setPicker(null); }
    };
    document.addEventListener('visibilitychange', hide);
    return () => { mounted.current = false; request.current = null; document.removeEventListener('visibilitychange', hide); };
  }, [owner]);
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
  const items = operator.draftFiles?.items ?? [], editable = operator.canEditDraftFiles();
  if (!items.length && !canPrepare) return null;
  const retained = items.length > 0 && !canPrepare && !operator.draftFileWork && !operator.active.running;
  const canReadOriginal = Boolean(operator.active.native || operator.active.hasOriginal || operator.draftFiles?.scope);
  const labelSelect = label('选择草稿附件', 'Choose draft files');
  return <section aria-label={label('草稿附件', 'Draft files')}>
    {retained && <Alert type="info" title={label('草稿附件已保留', 'Draft files retained')}
      description={label('先核对原对话和上传状态，再继续处理这些附件。',
        'Check the original conversation and upload status before continuing with these files.')}
      action={canReadOriginal && !operator.pendingSubmissionCount ? <ActionButton type="button" variant="secondary"
        disabled={operator.active.running || operator.readingOriginal}
        pending={operator.readingOriginal} pendingLabel={label('正在核对原对话…', 'Checking the original conversation…')}
        label={label('核对附件所属对话', 'Check the files’ original conversation')}
        successLabel={label('已读取原对话', 'Original conversation read')}
        onAction={() => operator.readOriginal()} /> : undefined} />}
    <Button htmlType="button" size="small" variant="outlined" disabled={!canPrepare || items.length >= AI_TASK_ATTACHMENT_LIMIT}
      aria-expanded={Boolean(currentPicker?.open)} aria-controls={currentPicker?.open ? pickerId : undefined}
      onClick={() => {
        pickerRef.current = null;
        setPicker(currentPicker?.open ? null : { owner, open: true });
      }}>
      {labelSelect}
    </Button>
    {currentPicker?.open && <div id={pickerId}><FileUpload value={[]} disabled={!canPrepare} multiple maxSize={draftAttachmentMaxBytes}
      label={labelSelect} description={label(`原草稿最多 ${AI_TASK_ATTACHMENT_LIMIT} 个文件。单个文件上限 20 MiB。`,
        `Up to ${AI_TASK_ATTACHMENT_LIMIT} files per draft. Each file is limited to 20 MiB.`)} onChange={files => {
        if (!files.length || !mounted.current || document.hidden || pickerRef.current !== currentPicker
          || scope.current.owner !== owner || !scope.current.operator.canPrepareDraftFiles()) return;
        pickerRef.current = null;
        try {
          scope.current.operator.addDraftFiles(files.map(item => item.file));
          setPicker(previous => previous === currentPicker ? null : previous);
        }
        catch (error) {
          if (error instanceof Error && error.message === 'AI_SCOPE_CHANGED') {
            setPicker(previous => previous === currentPicker ? null : previous);
            return;
          }
          const message = error instanceof Error && error.message === 'AI_DRAFT_FILE_LIMIT'
            ? label('此次选择超过原草稿文件上限。', 'This selection exceeds the draft file limit.')
            : label('请选择有明确类型的非空文件，并核对文件名和大小。', 'Choose nonempty files with a known type, and check their names and sizes.');
          setPicker(previous => previous === currentPicker ? { ...currentPicker, error: message } : previous);
        }
      }} /></div>}
    {currentPicker?.error && <p role="alert" className="operator-caption">{currentPicker.error}</p>}
    {items.length > 0 && <>
      <p className="operator-caption">{label('当前会话仅支持草稿上传和核对，模型无法读取附件。发送文字前请移除附件，原文件仍保留。',
        'Files stay in the draft and are unavailable to the model. Remove them before sending text. Uploaded originals are retained.')}</p>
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
            {(uploadAllowed || busy && operator.draftFileAction === 'upload') && <ActionButton type="button" variant="secondary" disabled={!canPrepare}
              label={item.attempt ? label('继续原上传', 'Continue the original upload') : label('上传文件', 'Upload file')}
              successLabel={label('原上传已确认', 'Original upload confirmed')} onAction={() => operator.actOnDraftFile(item.uploadKey, 'upload')} />}
            {item.attempt && <ActionButton type="button" variant="secondary" disabled={!operator.canCheckDraftFile(item)}
              label={label('核对原上传', 'Check the original upload')} successLabel={label('已读取原上传状态', 'Original upload status read')}
              onAction={() => operator.actOnDraftFile(item.uploadKey, 'check')} />}
            {(item.observed === 'freeze_pending' || busy && operator.draftFileAction === 'recover') && <ActionButton type="button" variant="secondary" disabled={!canPrepare}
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
            {label('先完成或核对原上传，再从草稿移除；返回后仍使用同一上传定位。',
              'Complete or check the original upload before removing it. Its original reference is retained when you return.')}</p>}
        </li>;
      })}</ul>
    </>}
  </section>;
}
