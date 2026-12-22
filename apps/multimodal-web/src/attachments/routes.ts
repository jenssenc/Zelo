/** 正式Client只读贡献：当前对象文件/准确冻结证明/原session。二进制上传用可嵌入组件，不塞入文本动作。 */
import { ClientError, type ClientContribution, type ClientItem, type ClientLifetime, type ClientScope } from "@rental-os/platform-client-contracts";
import type { AttachmentBrowserApi, AttachmentLocator, AttachmentProof } from "@rental-os/multimodal-core/client-attachments";
import type { AttachmentClientBridge } from "./bridge";
import { attachmentClientParams, customerAttachmentLocator } from "./runtime";
export const ATTACHMENT_CLIENT_ROUTES = { list: "multimodal.attachment-files", file: "multimodal.attachment-file", session: "multimodal.attachment-upload" } as const;
export interface AttachmentClientSource {
  /** 只消费原客户HTTP，禁止传运营HTTP或按enterpriseId构造主体。 */
  api(scope: ClientScope, locator: AttachmentLocator): AttachmentBrowserApi;
}
const text = (cn: string, en: string) => ({ "zh-CN": cn, "en-US": en });
const facts = (proof: AttachmentProof): ClientItem[] => [
  { id: "file", title: proof.fileName, detail: proof.fileId }, { id: "version", title: "冻结版本", detail: proof.version },
  { id: "hash", title: "原摘要 SHA-256", detail: proof.sha256 }, { id: "type", title: "文件类型与字节数", detail: `${proof.mimeType} / ${proof.sizeBytes}` }
];
export function attachmentClientRoutes(source: AttachmentClientSource, bridge: AttachmentClientBridge): ClientContribution["routes"] {
  const consumer = (scope: ClientScope, locator: AttachmentLocator, life: ClientLifetime) => {
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    return bridge.createBrowser({ locator, api: source.api(scope, locator), boundary: { key: JSON.stringify([scope, locator]), async run(_task, work) {
      life.assertCurrent(); const value = await work(life); life.assertCurrent(); return value;
    } } });
  };
  return [
    { id: ATTACHMENT_CLIENT_ROUTES.list, label: text("当前对象附件", "Object attachments"), navigation: false,
      async load(request, scope, life) {
        const locator = customerAttachmentLocator(request, bridge), offset = request.params.offset ? Number(request.params.offset) : 0;
        const value = await consumer(scope, locator, life).list(offset, 10), params = attachmentClientParams(locator);
        return { title: "当前对象附件", description: "只列出当前本人或正式公开可读文件。文件上传与下载办理由本页公共附件组件提供。", emptyText: "暂无可读原文件。",
          items: [...value.rows.map(row => ({ id: row.id, title: row.fileName, detail: `${row.mimeType} / ${row.sizeBytes} 字节`,
            destination: { routeId: ATTACHMENT_CLIENT_ROUTES.file, params: { ...params, fileId: row.id } } })),
            ...(offset > 0 ? [{ id: "previous", title: "上一页", destination: { routeId: ATTACHMENT_CLIENT_ROUTES.list, params: { ...params, offset: String(Math.max(0, offset - 10)) } } }] : []),
            ...(offset + 10 < value.total ? [{ id: "next", title: "下一页", destination: { routeId: ATTACHMENT_CLIENT_ROUTES.list, params: { ...params, offset: String(offset + 10) } } }] : [])] };
      } },
    { id: ATTACHMENT_CLIENT_ROUTES.file, label: text("原文件证明", "Original file proof"), navigation: false,
      async load(request, scope, life) { const locator = customerAttachmentLocator(request, bridge), proof = await consumer(scope, locator, life).inspect(request.params.fileId);
        return { title: "原文件证明", description: "原文件版本与摘要来自当前对象权限核对；下载打开不等于传输完成。", emptyText: "", items: facts(proof) }; } },
    { id: ATTACHMENT_CLIENT_ROUTES.session, label: text("原上传状态", "Original upload status"), navigation: false,
      async load(request, scope, life) { const locator = customerAttachmentLocator(request, bridge), observed = await consumer(scope, locator, life).readSession(request.params.sessionId);
        const states: Record<string, string> = { pending_upload: "原上传待核", freeze_pending: "原文件冻结中", completed: "原文件已归档", failed: "原上传确定失败" };
        return { title: "原上传状态", description: "只读取原 session，未重传或创建新上传。", emptyText: "", items: [
          { id: "session", title: "原 session", detail: observed.sessionId, status: states[observed.status] ?? "原结果待核" },
          ...(observed.proof ? facts(observed.proof) : [{ id: "file", title: "待核原文件", detail: observed.fileId }])] }; } }
  ];
}
