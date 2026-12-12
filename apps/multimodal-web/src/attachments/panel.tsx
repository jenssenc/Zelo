/** 原CustomerWebsite文件字段。复用Core浏览器服务和原Shell控件，不创建QueryClient或业务账。 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ClientError, clientErrorText, type ClientLifetime, type ClientLocale } from "@rental-os/platform-client-contracts";
import { AttachmentBrowserError, type AttachmentBrowser, type AttachmentOriginalReference, type AttachmentProof } from "@rental-os/multimodal-core/client-attachments";
import { createCustomerAttachmentBrowser, type CustomerAttachmentConnection } from "./runtime";
export interface CustomerAttachmentPanelProps {
  connection: CustomerAttachmentConnection;
  title?: string;
  locale?: ClientLocale;
  disabled?: boolean;
  readOnly?: boolean;
  /** 已在同页原寿命内核对的本人票据文件；打开仍由原browser再次复权。 */
  selectedFile?: AttachmentProof;
  onSelect?: (proof: AttachmentProof, life: ClientLifetime) => Promise<void>;
  onActivityChange(activity: { dirty: boolean; busy: boolean }): void;
}
export function CustomerAttachmentPanel({ connection, ...props }: CustomerAttachmentPanelProps) {
  const state = useSyncExternalStore(connection.view.subscribe, connection.view.getSnapshot, connection.view.getSnapshot);
  if (state.session.status !== "authenticated" || state.session.scope.principal.audience !== "client" || state.generation !== connection.generation || state.destination?.routeId !== connection.routeId) return null;
  return <CurrentPanel key={JSON.stringify([state.generation, connection.locator])} connection={connection} {...props} />;
}
function CurrentPanel({ connection, ...props }: CustomerAttachmentPanelProps) {
  const consumer = useMemo(() => createCustomerAttachmentBrowser(connection), [connection.bridge, connection.view, connection.routeId,
    JSON.stringify(connection.request), JSON.stringify(connection.locator), connection.api, connection.transfer, connection.originals]);
  useLayoutEffect(() => { consumer.activate(); return () => consumer.dispose(); }, [consumer]);
  return <Files key={JSON.stringify([consumer.browser.key, props.selectedFile])} {...props} browser={consumer.browser}
    readOnly={props.readOnly || !["portal_application", "portal_cooperation", "support_case"].includes(connection.locator.target.scene)} />;
}
type Live = () => boolean;
function Files({ browser, title, locale = "zh-CN", disabled, readOnly, selectedFile, onSelect, onActivityChange }:
  Omit<CustomerAttachmentPanelProps, "connection"> & { browser: AttachmentBrowser }) {
  const prefix = useId(), input = useRef<HTMLInputElement>(null), alive = useRef(false), locked = useRef(false), attempt = useRef(0);
  const callback = useRef(onActivityChange), disabledRef = useRef(disabled); callback.current = onActivityChange; disabledRef.current = disabled;
  const [file, setFile] = useState<File>(), [fileId, setFileId] = useState(selectedFile?.fileId ?? ""), [sessionId, setSessionId] = useState("");
  const [proof, setProof] = useState<AttachmentProof | undefined>(selectedFile), [original, setOriginal] = useState<AttachmentOriginalReference>();
  const [ready, setReady] = useState(Boolean(readOnly)), [busy, setBusy] = useState(false), [adopted, setAdopted] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [page, setPage] = useState<Awaited<ReturnType<AttachmentBrowser["list"]>>>(), [offset, setOffset] = useState(0), [loading, setLoading] = useState(false);
  const unsavedSession = Boolean(sessionId && sessionId !== original?.sessionId);
  const dirty = Boolean(file || original || !readOnly && (fileId && fileId !== proof?.fileId || unsavedSession || onSelect && proof && !adopted));
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const t = (cn: string, en: string) => locale === "en-US" ? en : cn;
  useEffect(() => { callback.current({ dirty, busy }); }, [dirty, busy]);
  useLayoutEffect(() => { alive.current = true; return () => {
    alive.current = false; attempt.current++; locked.current = false; callback.current({ dirty: false, busy: false });
  }; }, []);
  const run = async (work: (live: Live) => Promise<void>) => {
    if (disabledRef.current || locked.current || !alive.current) return;
    const token = ++attempt.current, live = () => alive.current && attempt.current === token;
    locked.current = true; setBusy(true); setError(""); callback.current({ dirty: dirtyRef.current, busy: true });
    try { await work(live); }
    catch (failure) { if (live()) setError(failure instanceof AttachmentBrowserError ? failure.message : failure instanceof ClientError ? clientErrorText(failure.code, locale)
      : t("文件办理未完成，输入已保留。请重读原结果或核对当前权限。", "The file action did not finish. Your input is retained; read the original result or check access.")); }
    finally { if (live()) { locked.current = false; setBusy(false); callback.current({ dirty: dirtyRef.current, busy: false }); } }
  };
  const pending = async (live: Live) => { const value = await browser.pending(); if (live()) { setOriginal(value); if (value?.sessionId) setSessionId(value.sessionId); setReady(true); } };
  const show = (value: AttachmentProof, live: Live) => { if (live()) { setProof(value); setFileId(value.fileId); setAdopted(false); } };
  const list = async (live: Live) => {
    if (!browser.capabilities.list) return; setLoading(true); setPage(undefined);
    try { const value = await browser.list(offset, 10); if (live()) setPage(value); }
    finally { if (live()) setLoading(false); }
  };
  useEffect(() => { if (!disabled) void run(async live => { if (!selectedFile) await list(live); if (!readOnly) await pending(live); }); }, [browser, offset, disabled]);
  const inspect = (id: string) => run(async live => show(await browser.inspect(id), live));
  const download = (id: string) => run(async live => { await browser.download(id); if (live()) setNotice(t("已打开原文件。", "The original file has been opened.")); });
  const blocked = disabled || busy;
  return <section aria-labelledby={`${prefix}-title`} aria-busy={busy}>
    <h2 id={`${prefix}-title`}>{title ?? t("原文件附件", "Original attachments")}</h2>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {loading ? <p role="status">{t("正在读取原文件…", "Reading original files…")}</p> : page && <>
      <ul className="zc-items">{page.rows.map(row => <li key={row.id}><div><strong>{row.fileName}</strong><p>{row.mimeType} · {row.sizeBytes} {t("字节", "bytes")}</p>
        <div className="zc-controls"><button type="button" disabled={blocked} onClick={() => { void inspect(row.id); }}>{t("核对文件", "Inspect file")}</button>
          <button type="button" disabled={blocked || !browser.capabilities.download} onClick={() => { void download(row.id); }}>{t("打开文件", "Open file")}</button></div></div></li>)}</ul>
      {!page.rows.length && <p>{t("暂无可读文件。", "No readable files.")}</p>}
      <div className="zc-controls"><button type="button" disabled={blocked || offset === 0} onClick={() => setOffset(Math.max(0, offset - 10))}>{t("上一页", "Previous")}</button>
        <button type="button" disabled={blocked || offset + 10 >= page.total} onClick={() => setOffset(offset + 10)}>{t("下一页", "Next")}</button>
        <button type="button" disabled={blocked} onClick={() => { void run(list); }}>{t("刷新文件", "Refresh files")}</button></div>
    </>}
    {!readOnly && <>
      <label htmlFor={`${prefix}-file`}>{t("已有原文件标识", "Existing original file ID")}<input id={`${prefix}-file`} value={fileId} maxLength={191} disabled={blocked}
        onChange={event => { setFileId(event.target.value); setProof(undefined); setAdopted(false); }} /></label>
      <div className="zc-controls"><button type="button" disabled={blocked || !fileId || !browser.capabilities.inspect} onClick={() => { void inspect(fileId); }}>{t("核对原文件", "Inspect original")}</button>
        <button type="button" disabled={blocked || !fileId || !browser.capabilities.download} onClick={() => { void download(fileId); }}>{t("打开原文件", "Open original")}</button></div>
    </>}
    {proof && <><p>{proof.fileName} · {proof.sizeBytes} {t("字节", "bytes")}<br />{t("版本", "Version")} {proof.version}<br />SHA-256 {proof.sha256}</p>
      {readOnly && <button type="button" disabled={blocked || !browser.capabilities.download} onClick={() => { void download(proof.fileId); }}>{t("打开原文件", "Open original")}</button>}
      {onSelect && !readOnly && <button type="button" disabled={blocked || adopted} onClick={() => { void run(async live => {
        await browser.select(proof, onSelect); if (live()) { setAdopted(true); setFile(undefined); if (input.current) input.current.value = ""; setNotice(t("文件已选入材料，请确认提交申请。", "The file is selected. Confirm the request to save its reference.")); }
      }); }}>{t("选入当前材料", "Select for this material")}</button>}</>}
    {!readOnly && <>
      <label htmlFor={`${prefix}-upload`}>{t("选择材料文件", "Choose a material file")}<input ref={input} id={`${prefix}-upload`} type="file"
        accept={browser.target.scene === "support_case" ? "image/jpeg,image/png,image/webp,application/pdf" : "application/pdf"}
        disabled={blocked || !ready || !!original || !browser.capabilities.upload}
        onChange={event => { setFile(event.target.files?.[0]); setNotice(""); }} /></label>
      <p>{browser.target.scene === "support_case"
        ? t("支持 JPEG、PNG、WebP 或 PDF，最大 20 MiB。上传后核对文件，再选入本次回复。", "JPEG, PNG, WebP, or PDF up to 20 MiB. After upload, inspect and select the file.")
        : t("支持 PDF，最大 20 MiB。上传后核对文件，再选入当前材料。", "PDF files up to 20 MiB. After upload, inspect the file and select it for this material.")}</p>
      <button type="button" disabled={blocked || !file || !ready || !!original || !browser.capabilities.upload} onClick={() => { void run(async live => {
        if (!file) return;
        const allowed = browser.target.scene === "support_case"
          ? ["image/jpeg", "image/png", "image/webp", "application/pdf"] : ["application/pdf"];
        if (!allowed.includes(file.type)) throw new AttachmentBrowserError("invalid", browser.target.scene === "support_case"
          ? t("请选择 JPEG、PNG、WebP 或 PDF 证据文件。", "Choose a JPEG, PNG, WebP, or PDF file.")
          : t("请选择 PDF 材料文件。", "Choose a PDF material file."));
        try { const result = await browser.upload(file); if (result.proof) show(result.proof, live); }
        finally { await pending(live); }
      }); }}>{t("上传并归档", "Upload and archive")}</button>
      {!browser.capabilities.upload && <p role="status">{t("当前上传服务或原定位存储不可用。", "Upload or original reference storage is unavailable.")}</p>}
      {!ready && <button type="button" disabled={blocked} onClick={() => { void run(pending); }}>{t("读取原上传定位", "Read original upload reference")}</button>}
      {original && <div><p>{t("有原上传待核，请先读取原结果后继续。", "An original upload needs checking. Read its result before continuing.")}</p>
        <button type="button" disabled={blocked} onClick={() => { void run(async live => { const value = await browser.recover(original);
          if (live()) { setOriginal(value.reference); if (value.reference.sessionId) setSessionId(value.reference.sessionId); if (value.proof) show(value.proof, live);
            setNotice(value.status === "completed" ? t("原文件已归档。", "The original file is archived.") : value.status === "failed" ? t("原上传已确认失败。", "The original upload has failed.") : t("原上传仍待核。", "The original upload is still unresolved.")); }
        }); }}>{t("读取原上传", "Read original upload")}</button>
        <button type="button" disabled={blocked} onClick={() => { void run(async live => { await browser.releaseOriginal(original); if (live()) { setOriginal(undefined); setSessionId(""); } }); }}>{t("结束已确认上传的跟进", "Finish tracking a confirmed upload")}</button>
      </div>}
      <label htmlFor={`${prefix}-session`}>{t("原上传编号", "Original upload ID")}<input id={`${prefix}-session`} value={sessionId} maxLength={191} disabled={blocked} onChange={event => setSessionId(event.target.value)} /></label>
      <button type="button" disabled={blocked || !sessionId || !browser.capabilities.recover} onClick={() => { void run(async live => { const value = await browser.readSession(sessionId);
        if (value.proof) show(value.proof, live); if (live()) setNotice(value.status === "completed" ? t("原文件已归档。", "The original file is archived.") : value.status === "failed" ? t("原上传已确认失败。", "The original upload has failed.") : t("原上传仍待核。", "The original upload is still unresolved."));
      }); }}>{t("核对原上传编号", "Inspect original upload")}</button>
    </>}
  </section>;
}
