/** 评论和附件沿原ACL/文件应用。失应答保存原键，重开仅查原结果，不自动重发评论或文件PUT。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BusinessDescriptor } from "@rental-os/core-contracts/business-components";
import type { FileUploadSessionSummary } from "@rental-os/platform-contracts/files";
import { ActionButton, Alert, Button, ConfirmAction, FileUpload, Input, ListSection, Table, type FileUploadItem } from "../components/ui";
import { Space } from "antd";
import { useAdminSession } from "../runtime";
import { isBusinessRejection, useBusinessRequest, useBusinessReferenceKey } from "./client";
import { useBusinessOperation, validBusinessOperation } from "./operation-reference";

type Comment = { id: string; revision: number; ownerId: string; updatedAt: string; value: { objectId: string; text: string; mentions: string[]; deleted: boolean } };
type Attachment = { id: string; revision: number; value: { name: string; size: number; state: string } };
type CommentRef = { id: string; operationId: string; revision: number };
function validCommentReference(raw: string) {
  try { const value = JSON.parse(raw) as CommentRef;
    return validBusinessOperation(value.id) && validBusinessOperation(value.operationId) && Number.isSafeInteger(value.revision) && value.revision > 0;
  } catch { return false; }
}
function fileUrl(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.hash || url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    throw new Error("文件引用需要HTTPS或本机独占开发入口");
  return url.href;
}
export function BusinessDiscussion({ objectType, objectId, descriptor }: { objectType: string; objectId: string; descriptor: BusinessDescriptor }) {
  const { call, queryKey } = useBusinessRequest(objectType), [text, setText] = useState(""), [editing, setEditing] = useState<Comment>();
  const [history, setHistory] = useState<Comment[]>(), [error, setError] = useState<unknown>(), [files, setFiles] = useState<FileUploadItem[]>([]);
  const file = files[0]?.error ? undefined : files[0]?.file;
  const [uploadState, setUpload] = useState<{ key: string; value: FileUploadSessionSummary }>();
  const [mentions, setMentions] = useState(""), session = useAdminSession();
  const storage = useBusinessReferenceKey(objectType, "discussion", objectId), uploadStorage = `${storage}:upload`, commentStorage = `${storage}:comment`;
  const commentOperation = useBusinessOperation(commentStorage, validCommentReference), uploadOperation = useBusinessOperation(uploadStorage);
  const commentRaw = commentOperation.reference, commentRef = commentRaw ? JSON.parse(commentRaw) as CommentRef : undefined;
  const uploadKey = uploadOperation.reference, upload = uploadState?.key === uploadKey ? uploadState?.value : undefined;
  // 能力关闭只隐藏新写入口；本机保留的原操作仍须可核对，不能随开关丢失。
  const showComments = descriptor.comments || Boolean(commentRef), showAttachments = descriptor.attachments || Boolean(uploadKey);
  const comments = useQuery({ queryKey: [...queryKey, "comments", objectId], enabled: showComments,
    queryFn: ({ signal }) => call<Comment[]>("comments", { objectId }, signal) });
  const attachments = useQuery({ queryKey: [...queryKey, "attachments", objectId], enabled: showAttachments,
    queryFn: ({ signal }) => call<Attachment[]>("attachments", { objectId }, signal) });
  const clearComment = () => { setEditing(undefined); setText(""); setMentions(""); setError(undefined); };
  const save = async (comment?: Comment, deleted = false) => commentOperation.run(async scope => {
    const target = comment ?? editing, ref = { id: target?.id ?? crypto.randomUUID(), operationId: crypto.randomUUID(), revision: (target?.revision ?? 0) + 1 };
    const raw = JSON.stringify(ref); await scope.claim(raw); scope.assertCurrent();
    try {
      await call("save-comment", { id: ref.id, operationId: ref.operationId, objectId, expectedRevision: ref.revision - 1,
        comment: { text: deleted ? target!.value.text : text, mentions: deleted ? [] : mentions.split(",").map(value => value.trim()).filter(Boolean) }, deleted });
    } catch (failure) { if (isBusinessRejection(failure)) await scope.release(raw); throw failure; }
    if (await scope.release(raw, clearComment)) await comments.refetch();
  });
  const completed = () => { setUpload(undefined); setFiles([]); setError(undefined); };
  return <>
    {Boolean(error) && <Alert type="error" title={error instanceof Error ? error.message : "操作未完成"} />}
    {(commentOperation.unavailable || uploadOperation.unavailable) && <Alert type="warning" title="原操作存储或安全锁尚不可用，暂不能提交" />}
    {[commentOperation.error, uploadOperation.error].filter(Boolean).map((failure, index) => <Alert key={index} type="error" title={failure instanceof Error ? failure.message : "原操作未完成"} />)}
    {showComments && <ListSection title={descriptor.comments ? "评论" : "原评论核对"}>
      {comments.error ? <Alert type="error" title="评论读取失败" action={<Button onClick={() => { void comments.refetch(); }}>重新读取</Button>} />
        : <Table<Comment> rowKey="id" dataSource={comments.data} loading={comments.isFetching} pagination={false} columns={[
          { key: "text", title: "内容", render: (_, row) => row.value.deleted ? "已删除" : row.value.text },
          { key: "revision", title: "版本", dataIndex: "revision" },
          { key: "actions", title: "操作", render: (_, row) => <Space wrap>
            {descriptor.permissions.comment && !row.value.deleted && (row.ownerId === session.user?.id || descriptor.permissions.moderate) && <>
              {descriptor.comments && <Button disabled={commentOperation.blocked} onClick={() => { setEditing(row); setText(row.value.text); setMentions(row.value.mentions.join(",")); }}>编辑</Button>}
              <ConfirmAction label="删除" tone="danger" prompt="删除后保留受权审计历史，确认删除？" disabled={commentOperation.blocked} onConfirm={() => save(row, true)} /></>}
            {(row.ownerId === session.user?.id || descriptor.permissions.moderate) && <Button onClick={() => { void call<Comment[]>("comment-history", { objectId, id: row.id }).then(setHistory).catch(setError); }}>历史</Button>}
          </Space> }
        ]} />}
      {descriptor.comments && descriptor.permissions.comment && <><Input.TextArea aria-label="评论内容" maxLength={4000} value={text} disabled={commentOperation.blocked} onChange={event => setText(event.target.value)} />
        <Input aria-label="受权提及成员编号" placeholder="提及成员编号，以逗号分隔；服务端复验读取权" maxLength={650} value={mentions}
          disabled={commentOperation.blocked} onChange={event => setMentions(event.target.value)} />
        <ActionButton label={editing ? "保存评论" : "发布评论"} disabled={!text.trim() || commentOperation.blocked} onAction={() => save()} />
        {editing && !commentRef && <Button onClick={() => { setEditing(undefined); setText(""); }}>取消编辑</Button>}</>}
      {commentRef && <Alert type="warning" title="原评论结果待核对" description={commentRef.operationId}
        action={<ActionButton label="核对原评论" disabled={commentOperation.busy} onAction={() => commentOperation.run(async scope => {
          await scope.accept(commentRaw!, () => {}); scope.assertCurrent();
          const result = await call<{ status: string; operationId: string }>("comment-receipt", { objectId, ...commentRef });
          if (result.status !== "recorded" || result.operationId !== commentRef.operationId) throw new Error("原结果尚未确认，请保留原键");
          if (await scope.release(commentRaw!, clearComment)) await comments.refetch();
        })} />} />}
      {history && <Table<Comment> rowKey="revision" dataSource={history} pagination={false} columns={[{ title: "版本", dataIndex: "revision" },
        { title: "历史内容", render: (_, row) => row.value.deleted ? "已删除" : row.value.text }]} />}
    </ListSection>}
    {showAttachments && <ListSection title={descriptor.attachments ? "附件" : "原上传核对"}>
      {attachments.error && <Alert type="error" title="附件读取失败" />}
      <Table<Attachment> rowKey="id" dataSource={attachments.data} loading={attachments.isFetching} pagination={false}
        columns={[{ title: "文件", render: (_, row) => row.value.name }, { title: "状态", render: (_, row) => row.value.state === "bound" ? "已绑定" : "已解除绑定" },
          { key: "actions", title: "操作", render: (_, row) => row.value.state === "bound" ? <Space>
            <ActionButton label="下载" intent="download" onAction={async () => { const result = await call<{ downloadUrl: string }>("download-attachment", { objectId, id: row.id });
              const anchor = document.createElement("a"); anchor.href = fileUrl(result.downloadUrl); anchor.rel = "noreferrer noopener"; anchor.target = "_blank"; anchor.click(); }} />
            {descriptor.permissions.attach && <ConfirmAction label="解除绑定" prompt="解除后当前对象不能再下载此附件，确认解除？" onConfirm={async () => {
              await call("unbind-attachment", { objectId, id: row.id, expectedRevision: row.revision }); await attachments.refetch(); }} />}
          </Space> : descriptor.permissions.attach && <ConfirmAction label="回收原文件" prompt="确认沿原清理结果回收已解绑文件？历史绑定仍保留。"
            onConfirm={() => call("recycle-attachment", { objectId, id: row.id })} /> }]} />
      {descriptor.attachments && descriptor.permissions.attach && <><FileUpload label="选择对象附件" description="单个文件最多20MiB，确认后上传并绑定到当前记录。"
        multiple={false} maxSize={20 * 1024 * 1024} value={files} disabled={uploadOperation.blocked} onChange={setFiles} />
        <ActionButton label="上传并绑定" disabled={!file || uploadOperation.blocked} onAction={() => uploadOperation.run(async scope => {
          if (!file) throw new Error("当前上传不可用");
          const operationId = crypto.randomUUID(), signal = scope.signal;
          await scope.claim(operationId); scope.assertCurrent();
          const original = await call<FileUploadSessionSummary>("create-upload", { objectId, operationId, fileName: file.name,
            mimeType: file.type || "application/octet-stream", sizeBytes: file.size });
          await scope.accept(operationId, () => setUpload({ key: operationId, value: original })); scope.assertCurrent();
          if (!original.uploadUrl || original.mode !== "provider") throw new Error("原上传准备尚未确认");
          const response = await fetch(fileUrl(original.uploadUrl), { method: "PUT", headers: original.uploadHeaders, body: file, signal, credentials: "omit", redirect: "error" });
          scope.assertCurrent();
          if (!response.ok) throw new Error("上传结果待核对，请保留原会话");
          await scope.accept(operationId, () => {}); scope.assertCurrent();
          await call("complete-upload", { objectId, sessionId: original.sessionId });
          if (await scope.release(operationId, completed)) await attachments.refetch();
        })} /></>}
      {uploadKey && <Alert type="warning" title="原上传结果待核对" description={upload?.sessionId ?? uploadKey} />}
      {uploadKey && <ActionButton label="核对原上传" disabled={uploadOperation.busy} onAction={() => uploadOperation.run(async scope => {
          await scope.accept(uploadKey, () => {}); scope.assertCurrent();
          const current = await call<FileUploadSessionSummary>("upload-key", { objectId, operationId: uploadKey });
          await scope.accept(uploadKey, () => setUpload({ key: uploadKey, value: current }));
          if (current.status === "completed" && await scope.release(uploadKey, completed)) await attachments.refetch();
        })} />}
      {descriptor.permissions.attach && uploadKey && upload && upload.status !== "completed" && <ConfirmAction label="确认原文件完成" disabled={uploadOperation.busy} prompt="只冻结原会话已有文件，不重新上传。确认继续？"
          onConfirm={() => uploadOperation.run(async scope => {
            await scope.accept(uploadKey, () => {}); scope.assertCurrent();
            await call("complete-upload", { objectId, sessionId: upload.sessionId });
            if (await scope.release(uploadKey, completed)) await attachments.refetch();
          })} />}
    </ListSection>}
  </>;
}
