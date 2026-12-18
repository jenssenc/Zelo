/** 可嵌入原表单的附件字段组；不另建Form/Router/QueryClient，不替原业务保存或发布。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { Alert, CoreList, Input } from "@rental-os/platform-admin/core";
import { ActionButton, ConfirmAction, FileUpload, FormSection, RecordFacts, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { attachmentProof, type AttachmentBrowser, type AttachmentFileRow, type AttachmentOriginalReference, type AttachmentProof, type AttachmentUploadObservation } from "../../src/attachments/client";

export interface AttachmentActivity { dirty: boolean; busy: boolean }
export interface AttachmentPanelProps {
  browser: AttachmentBrowser;
  title?: string;
  /** 父表单接收原proof后标脏，仍沿原保存/审核动作。抛错时保留选择与输入。 */
  onSelect?: (proof: AttachmentProof, life: ClientLifetime) => Promise<void>;
  onActivityChange: (activity: AttachmentActivity) => void;
  disabled?: boolean;
  readOnly?: boolean;
}
const labels: Record<string, string> = { pending_upload: "原上传待核", freeze_pending: "原文件冻结中", completed: "原文件已归档", failed: "原上传已确定失败", unknown: "原结果待核" };
const safeError = (error: unknown) => error instanceof Error && error.name === "AttachmentBrowserError" ? error.message : "原文件办理未完成，已保留输入。请核对当前权限、配置或原会话。";
export function AttachmentPanel(props: AttachmentPanelProps) { return <Panel key={props.browser.key} {...props} />; }
function Panel({ browser, title = "原文件附件", onSelect, onActivityChange, disabled, readOnly }: AttachmentPanelProps) {
  const [files, setFiles] = useState<FileUploadItem[]>([]), [fileId, setFileId] = useState(""), [sessionId, setSessionId] = useState("");
  const [proof, setProof] = useState<AttachmentProof>(), [adopted, setAdopted] = useState("");
  const [original, setOriginal] = useState<AttachmentOriginalReference>(), [observed, setObserved] = useState<AttachmentUploadObservation["status"]>();
  const [sessionStatus, setSessionStatus] = useState<string>(), [ready, setReady] = useState(false), [error, setError] = useState<string>(), [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false), locked = useRef(false), alive = useRef(false);
  const [page, setPage] = useState({ offset: 0, limit: 10 });
  const list = useQuery({ queryKey: ["multimodal-attachment-files", browser.key, page.offset, page.limit], enabled: browser.capabilities.list,
    retry: false, meta: { liveRefresh: false }, queryFn: () => browser.list(page.offset, page.limit) });
  const activity = useRef(onActivityChange); activity.current = onActivityChange;
  const dirty = Boolean(files.length || original || onSelect && !readOnly && proof && adopted !== JSON.stringify(proof));
  useEffect(() => { activity.current({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; activity.current({ dirty: false, busy: false }); }; }, []);
  const showProof = (value: AttachmentProof) => { const next = attachmentProof(value); setProof(next); setFileId(next.fileId); setAdopted(""); };
  const run = async (work: () => Promise<void>) => {
    if (locked.current || disabled) throw new Error("当前附件正在办理或已失效");
    locked.current = true; setBusy(true); setError(undefined); setNotice(undefined);
    try { await work(); }
    catch (failure) { if (alive.current) setError(safeError(failure)); throw failure; }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  const pending = async () => {
    const value = await browser.pending(); if (!alive.current) return;
    setOriginal(value); setReady(true); if (value?.sessionId) setSessionId(value.sessionId);
  };
  useEffect(() => { void pending().catch(failure => { if (alive.current) { setReady(false); setError(safeError(failure)); } }); }, [browser]);
  const inspect = (id: string) => run(async () => { const value = await browser.inspect(id); if (alive.current) showProof(value); });
  const download = (id: string) => run(async () => { await browser.download(id); if (alive.current) setNotice("已交给公共文件传输打开；这不代表下载完成或票据已签收。"); });
  const blocked = Boolean(disabled || busy);
  return <FormSection title={title} description="文件关联到当前已保存对象。选择和上传完成后，仍须在原业务表单保存引用。">
    {error && <Alert type="error" title="附件办理未完成" description={error} />}
    {notice && <Alert type="info" title={notice} />}
    {browser.capabilities.list ? <CoreList<AttachmentFileRow> query={list}
      queryKey={[browser.key, page.offset, page.limit]} rowKey="id" pagination={{ ...page, onChange: (offset, limit) => setPage({ offset, limit }) }}
      columns={[{ title: "文件", dataIndex: "fileName", key: "name" }, { title: "类型", dataIndex: "mimeType", key: "mime" },
        { title: "大小（字节）", dataIndex: "sizeBytes", key: "size" }, { title: "办理", key: "actions", render: (_: unknown, row: AttachmentFileRow) => <>
          <ActionButton label="核对文件" successLabel="已核对" variant="secondary" disabled={blocked || !browser.capabilities.inspect} onAction={() => inspect(row.id)} />
          <ActionButton label="打开下载" successLabel="已打开传输" variant="secondary" disabled={blocked || !browser.capabilities.download} onAction={() => download(row.id)} />
        </> }]} /> : <Alert type="warning" title="当前对象的公共文件列表尚未接入" description="已有真实文件引用可通过下方原ID核对。" />}
    <FormSection title="核对原文件">
      <Input aria-label="原文件 ID" value={fileId} maxLength={191} disabled={blocked} placeholder="file_…" onChange={event => { setFileId(event.target.value); setProof(undefined); setAdopted(""); }} />
      <ActionButton label="核对原文件" successLabel="已核对" variant="secondary" disabled={blocked || !fileId || !browser.capabilities.inspect} onAction={() => inspect(fileId)} />
      <ActionButton label="打开原文件下载" successLabel="已打开传输" variant="secondary" disabled={blocked || !fileId || !browser.capabilities.download} onAction={() => download(fileId)} />
      {!browser.capabilities.download && <Alert type="warning" title={browser.target.scene === "portal_content" ? "门户当前受众文件传输尚未接入" : "公共下载传输尚未接入"} />}
      {proof && <>
        <RecordFacts items={[{ key: "name", label: "文件", value: proof.fileName }, { key: "file", label: "原 ID", value: proof.fileId }, { key: "version", label: "冻结版本", value: proof.version },
          { key: "hash", label: "摘要 SHA-256", value: proof.sha256 }, { key: "type", label: "类型 / 字节", value: `${proof.mimeType} / ${proof.sizeBytes}` }]} />
        {onSelect && !readOnly && <ActionButton label="选入当前表单" successLabel="已选入，待保存" disabled={blocked || adopted === JSON.stringify(proof)} onAction={() => run(async () => {
          await browser.select(proof, async (current, life) => {
            if (!alive.current) throw new Error("原附件字段已关闭"); life.assertCurrent(); await onSelect(current, life);
          });
          if (alive.current) { setAdopted(JSON.stringify(proof)); setFiles([]); setNotice("文件引用已选入表单，尚未保存业务资料。"); }
        })} />}
      </>}
    </FormSection>
    {!readOnly && <FormSection title="上传到当前对象" description="一次选择一个文件，最大20MiB。未知结果保留原输入，只查询原上传。">
      <FileUpload multiple={false} maxSize={20 * 1024 * 1024} value={files} disabled={blocked || Boolean(original) || !ready || !browser.capabilities.upload}
        onChange={value => { if (blocked || original || !ready || !browser.capabilities.upload) return; setFiles(value.slice(-1)); }} />
      {!browser.capabilities.upload && <Alert type="warning" title="公共上传运输或原定位存储尚未接入" description="原文件核对及已接通的只读入口仍可使用。" />}
      {!ready && <ActionButton label="读取本机原上传定位" successLabel="已读取" variant="secondary" disabled={blocked} onAction={() => run(pending)} />}
      <ActionButton label="上传并归档原文件" successLabel="已归档，待选入" disabled={blocked || !ready || Boolean(original) || files.length !== 1 || Boolean(files[0]?.error) || !browser.capabilities.upload}
        onAction={() => run(async () => {
          try { const value = await browser.upload(files[0].file); if (alive.current) { setOriginal(value.reference); setObserved(value.status); setSessionId(value.reference.sessionId ?? ""); if (value.proof) showProof(value.proof); } }
          finally { await pending(); }
        })} />
    </FormSection>}
    <FormSection title="原上传恢复" description="这里只查询原 session；不重传、不重新归档，也不把过期或超时当成失败。">
      {original && <>
        <RecordFacts items={[{ key: "key", label: "原创建键", value: original.uploadKey }, { key: "session", label: "原 session", value: original.sessionId ?? "创建响应未返回" },
          { key: "file", label: "原文件", value: original.fileId ?? "等待原会话核对" }, { key: "status", label: "状态", value: labels[observed ?? "unknown"] }]} />
        <ActionButton label="核对原上传" successLabel="已读取原状态" variant="secondary" disabled={blocked} onAction={() => run(async () => {
          const value = await browser.recover(original); if (alive.current) { setOriginal(value.reference); setObserved(value.status); if (value.proof) showProof(value.proof); }
        })} />
        {(observed === "completed" || observed === "failed") && <ConfirmAction label="结束本机原上传跟进" confirmLabel="确认结束跟进" doneLabel="已结束本机跟进" disabled={blocked}
          onConfirm={() => run(async () => { await browser.releaseOriginal(original); if (alive.current) { setOriginal(undefined); setObserved(undefined); setSessionId(""); } })} />}
      </>}
      <Input aria-label="原上传 session" value={sessionId} maxLength={191} disabled={blocked} onChange={event => { setSessionId(event.target.value); setSessionStatus(undefined); }} />
      <ActionButton label="读取填写的原 session" successLabel="已读取原状态" variant="secondary" disabled={blocked || !sessionId || !browser.capabilities.recover}
        onAction={() => run(async () => { const value = await browser.readSession(sessionId); if (alive.current) { setSessionStatus(labels[value.status] ?? "原结果待核"); if (value.proof) showProof(value.proof); } })} />
      {sessionStatus && <Alert type="info" title={sessionStatus} />}
    </FormSection>
  </FormSection>;
}
