/** 浏览器文件办理：复用公共原会话与宿主运输，只保存安全原定位；不导入服务器、签名或凭据。 */
import type { FileAssetSummary, FileDownloadUrlSummary, FileUploadSessionSummary } from "@rental-os/platform-contracts/files";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import type { AttachmentProof, AttachmentTarget } from "./contracts";
export type { AttachmentProof, AttachmentTarget } from "./contracts";

export type AttachmentSelection = { merchantRecordId?: string; invoiceBookId?: string; cooperationId?: string };
export type AttachmentLocator = { target: AttachmentTarget; selection?: AttachmentSelection };
export type AttachmentTask = "list" | "inspect" | "upload" | "recover" | "download";
export type AttachmentReceiptLocator = { readonly target: AttachmentTarget; readonly sessionId?: string; readonly uploadKey?: string };
export interface AttachmentBoundary {
  /** 原会话、受众、空间、授权及页面代次的键，仅隔离展示。 */
  readonly key: string;
  run<T>(task: AttachmentTask, work: (life: ClientLifetime) => Promise<T>, original?: AttachmentReceiptLocator): Promise<T>;
}
export interface AttachmentOriginalReference {
  readonly target: AttachmentTarget;
  readonly uploadKey: string;
  readonly sessionId?: string;
  readonly fileId?: string;
}
/** 仅为原上传定位的持久化，不是文件账。实现必须按原主体/受众/空间分区，写后回读。 */
export interface AttachmentReferenceStore {
  read(target: AttachmentTarget): Promise<AttachmentOriginalReference | undefined>;
  save(reference: AttachmentOriginalReference): Promise<void>;
  remove(reference: AttachmentOriginalReference): Promise<void>;
}
export interface AttachmentFilePage { target: AttachmentTarget; rows: FileAssetSummary[]; total: number; offset: number; limit: number }
export interface AttachmentBrowserApi {
  list?(input: AttachmentLocator & { offset: number; limit: number }, life: ClientLifetime): Promise<AttachmentFilePage>;
  createUpload?(input: { target: AttachmentTarget; fileName: string; mimeType: string; sizeBytes: number; idempotencyKey: string }, life: ClientLifetime): Promise<FileUploadSessionSummary>;
  readUpload?(input: { target: AttachmentTarget; sessionId: string }, life: ClientLifetime): Promise<FileUploadSessionSummary>;
  /** 创建响应丢失时只观察原键。不能在此重放create；缺口由宿主原上传生产者提供。 */
  readUploadKey?(input: { target: AttachmentTarget; idempotencyKey: string }, life: ClientLifetime): Promise<FileUploadSessionSummary | undefined>;
  completeUpload?(input: { target: AttachmentTarget; sessionId: string }, life: ClientLifetime): Promise<{ status: "active"; proof: AttachmentProof }>;
  inspect?(input: AttachmentLocator & { fileId: string }, life: ClientLifetime): Promise<AttachmentProof>;
  download?(input: AttachmentLocator & { fileId: string }, life: ClientLifetime): Promise<FileDownloadUrlSummary>;
}
export interface AttachmentBrowserTransfer {
  /** 宿主正式公共运输一次发送原PUT；不得重试、换会话或自行刷新配置。 */
  putOriginal?(session: FileUploadSessionSummary, file: File, life: ClientLifetime): Promise<void>;
  /** 沿公共下载运输打开已获权引用；返回不证明下载完成。不能持久化URL。 */
  openPrivate?(reference: FileDownloadUrlSummary, life: ClientLifetime): Promise<void>;
  /** 每次传输重新核当前发布/受众与proof，不能改用私有对象签名地址。 */
  openPortal?(input: AttachmentLocator & { proof: AttachmentProof }, life: ClientLifetime): Promise<void>;
}
export class AttachmentBrowserError extends Error {
  constructor(readonly code: "unavailable" | "invalid" | "unknown" | "stale" | "busy", message: string) { super(message); this.name = "AttachmentBrowserError"; }
}
const unavailable = (name: string): never => { throw new AttachmentBrowserError("unavailable", `${name}尚未接入`); };
const invalid = (message = "原文件引用与当前对象不一致"): never => { throw new AttachmentBrowserError("invalid", message); };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scenes = ["merchant", "invoice_business", "invoice_request", "invoice_book", "closeout_business", "delivery_receipt", "handover_weighing", "portal_content", "portal_cooperation", "portal_application", "support_case", "customer_verification"] as const;
export function attachmentTargetKey(raw: AttachmentTarget): string {
  if (!raw || !scenes.includes(raw.scene) || !uuid.test(raw.id)) return invalid("须先保存原业务对象，再办理附件");
  if (raw.scene === "handover_weighing") {
    if (!uuid.test(raw.recordedEnterpriseId) || !uuid.test(raw.positionId) || !["origin", "arrival"].includes(raw.stage) || "enterpriseId" in raw)
      return invalid("磅单须明确原交接、货物位置、实际录入企业及阶段");
    return JSON.stringify([raw.scene, raw.id, raw.positionId, raw.recordedEnterpriseId, raw.stage]);
  }
  if (raw.scene === "delivery_receipt") {
    if (!uuid.test(raw.recordedEnterpriseId) || "enterpriseId" in raw) return invalid("纸签须明确原录入企业，不能使用合同企业代替");
    return JSON.stringify([raw.scene, raw.id, raw.recordedEnterpriseId]);
  }
  const enterprise = ["invoice_business", "invoice_request", "invoice_book", "closeout_business", "customer_verification"].includes(raw.scene);
  if (enterprise !== ("enterpriseId" in raw) || enterprise && !("enterpriseId" in raw && uuid.test(raw.enterpriseId))) return invalid();
  return JSON.stringify([raw.scene, raw.id, "enterpriseId" in raw ? raw.enterpriseId : null]);
}
export function attachmentFileId(value: string): string {
  // 公共文件原ID，不将UUID、URL或业务ID变成文件别名。
  if (typeof value !== "string" || !/^file_[a-f0-9]{32}$/i.test(value)) return invalid("请选择真实 file_* 原文件");
  return value;
}
export function attachmentProof(raw: AttachmentProof, expectedId?: string): AttachmentProof {
  if (!raw || attachmentFileId(raw.fileId) !== (expectedId ?? raw.fileId) || typeof raw.fileName !== "string" || !raw.fileName || raw.fileName.length > 255
    || typeof raw.mimeType !== "string" || !raw.mimeType || !Number.isSafeInteger(raw.sizeBytes) || raw.sizeBytes <= 0
    || typeof raw.version !== "string" || !/^\d{4}-\d\d-\d\dT/.test(raw.version) || !Number.isFinite(Date.parse(raw.version))
    || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256)) return invalid("原文件冻结证明不完整");
  return { fileId: raw.fileId, fileName: raw.fileName, mimeType: raw.mimeType, sizeBytes: raw.sizeBytes, version: raw.version, sha256: raw.sha256 };
}
export function attachmentReference(raw: AttachmentOriginalReference, target: AttachmentTarget): AttachmentOriginalReference {
  if (!raw || attachmentTargetKey(raw.target) !== attachmentTargetKey(target)
    || typeof raw.uploadKey !== "string" || !raw.uploadKey || raw.uploadKey.length > 191 || /[\u0000-\u0020]/.test(raw.uploadKey)
    || raw.sessionId !== undefined && (typeof raw.sessionId !== "string" || !raw.sessionId || raw.sessionId.length > 191 || /[\u0000-\u0020]/.test(raw.sessionId))
    || (raw.sessionId === undefined) !== (raw.fileId === undefined)) return invalid("原上传定位不完整，请保留原输入核对");
  return { target: { ...target }, uploadKey: raw.uploadKey, ...(raw.sessionId ? { sessionId: raw.sessionId, fileId: attachmentFileId(raw.fileId!) } : {}) };
}
const session = (value: FileUploadSessionSummary, original?: AttachmentOriginalReference): FileUploadSessionSummary => {
  if (!value || value.mode !== "provider" || value.provider === "local_mock" || !value.provider
    || typeof value.sessionId !== "string" || !value.sessionId || value.sessionId.length > 191 || /[\u0000-\u0020]/.test(value.sessionId)
    || !["pending_upload", "freeze_pending", "completed", "failed"].includes(value.status)
    || original?.sessionId && (value.sessionId !== original.sessionId || value.fileAssetId !== original.fileId)) return invalid("原上传会话不可确认");
  attachmentFileId(value.fileAssetId);
  return value;
};
export type AttachmentUploadObservation = {
  reference: AttachmentOriginalReference; status: "unknown" | "pending_upload" | "freeze_pending" | "failed" | "completed"; proof?: AttachmentProof;
};
export interface AttachmentBrowserOptions {
  locator: AttachmentLocator; boundary: AttachmentBoundary; api: AttachmentBrowserApi;
  transfer?: AttachmentBrowserTransfer; originals?: AttachmentReferenceStore;
}
export function createAttachmentBrowser(options: AttachmentBrowserOptions) {
  const target = Object.freeze({ ...options.locator.target }), targetKey = attachmentTargetKey(target);
  const locator = { target, ...(options.locator.selection ? { selection: { ...options.locator.selection } } : {}) };
  if (locator.selection && Object.values(locator.selection).some(value => value !== undefined && !uuid.test(value))) invalid();
  const { api, boundary, transfer, originals } = options;
  let busy = false;
  const exclusive = async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy) throw new AttachmentBrowserError("busy", "正在办理原文件，请稍候");
    busy = true; try { return await work(); } finally { busy = false; }
  };
  async function saved(reference: AttachmentOriginalReference, life: ClientLifetime) {
    if (!originals) return unavailable("原上传定位存储");
    life.assertCurrent(); await originals.save(reference);
    const read = await originals.read(target); life.assertCurrent();
    if (!read || JSON.stringify(attachmentReference(read, target)) !== JSON.stringify(reference)) return invalid("原上传定位保存失败，未继续发送");
  }
  async function inspect(fileId: string, life: ClientLifetime) {
    if (!api.inspect) return unavailable("原文件版本核对");
    const value = await api.inspect({ ...locator, fileId: attachmentFileId(fileId) }, life); life.assertCurrent();
    return attachmentProof(value, fileId);
  }
  const capabilities = {
    list: Boolean(api.list), inspect: Boolean(api.inspect),
    upload: Boolean(api.createUpload && api.readUpload && api.completeUpload && api.inspect && transfer?.putOriginal && originals),
    recover: Boolean(api.readUpload),
    download: Boolean(api.inspect && (target.scene === "portal_content" ? transfer?.openPortal : api.download && transfer?.openPrivate))
  };
  return {
    key: JSON.stringify([boundary.key, targetKey, locator.selection]), target, capabilities,
    async pending() {
      return boundary.run("recover", async life => { if (!originals) return undefined;
        const value = await originals.read(target); life.assertCurrent(); return value && attachmentReference(value, target); });
    },
    async list(offset = 0, limit = 10) {
      if (!api.list) return unavailable("当前对象的公共文件列表");
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return invalid();
      return boundary.run("list", async life => {
        const value = await api.list!({ ...locator, offset, limit }, life); life.assertCurrent();
        if (!value || attachmentTargetKey(value.target) !== targetKey || value.offset !== offset || value.limit !== limit
          || !Number.isSafeInteger(value.total) || value.total < 0 || !Array.isArray(value.rows) || value.rows.length > limit
          || value.rows.length > Math.max(0, value.total - offset)) return invalid("原文件列表范围不一致");
        const businessType = target.scene === "merchant" ? "merchant_verification" : target.scene;
        const businessId = target.scene === "handover_weighing" ? `${target.recordedEnterpriseId}/${target.id}/${target.positionId}/${target.stage}`
          : target.scene === "delivery_receipt" ? `${target.recordedEnterpriseId}/${target.id}`
          : "enterpriseId" in target ? `${target.enterpriseId}/${target.id}` : target.id;
        const ids = new Set<string>();
        const rows = value.rows.map(row => {
          attachmentFileId(row.id);
          const uploadScene = target.scene === "merchant" ? "merchant_verification_evidence" : target.scene.startsWith("invoice_") ? "invoice_evidence"
            : target.scene === "closeout_business" ? "closeout_evidence" : target.scene === "delivery_receipt" ? "delivery_receipt"
            : target.scene === "handover_weighing" ? "handover_weighing" : target.scene === "support_case" ? "support_evidence"
            : target.scene === "customer_verification" ? "customer_identity" : target.scene === "portal_content" ? "portal_media" : "portal_material";
          if (ids.has(row.id) || row.businessModule !== "multimodal" || row.businessType !== businessType || row.businessId !== businessId || row.uploadScene !== uploadScene || row.status !== "active"
            || typeof row.fileName !== "string" || !row.fileName || typeof row.mimeType !== "string" || !row.mimeType || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes < 1) return invalid();
          ids.add(row.id);
          // 剥离storageKey/publicUrl；UI没有原私有地址展示或执行入口。
          return { id: row.id, fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, createdAt: row.createdAt };
        });
        return { rows, total: value.total };
      });
    },
    inspect(fileId: string) { return boundary.run("inspect", life => inspect(fileId, life)); },
    select<T>(raw: AttachmentProof, accept: (proof: AttachmentProof, life: ClientLifetime) => Promise<T>) {
      const expected = attachmentProof(raw);
      return boundary.run("inspect", async life => {
        const current = await inspect(expected.fileId, life);
        if (JSON.stringify(current) !== JSON.stringify(expected)) return invalid("原文件版本已变化，请重新核对");
        life.assertCurrent(); const value = await accept(current, life); life.assertCurrent(); return value;
      });
    },
    upload(file: File) {
      return exclusive(async () => {
        if (!capabilities.upload) return unavailable("公共上传运输、配置或原定位存储");
        if (!file || !file.name.trim() || file.name.trim().length > 180 || !file.type || file.type.length > 127
          || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20 * 1024 * 1024
          || /(?:html|svg|javascript)/i.test(file.type)) return invalid("请选择有效文件（非 HTML、SVG 或脚本，最大20MiB）");
        if (["delivery_receipt", "handover_weighing", "customer_verification"].includes(target.scene) && !["image/jpeg", "image/png", "application/pdf"].includes(file.type))
          return invalid("请使用 JPEG、PNG 或 PDF 原文件");
        if (target.scene === "support_case" && !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type))
          return invalid("客服附件仅接受 JPEG、PNG、WebP 或 PDF 原文件");
        return boundary.run("upload", async life => {
          const previous = await originals!.read(target); life.assertCurrent();
          if (previous) throw new AttachmentBrowserError("unknown", "请先核对并处理原上传会话");
          let reference: AttachmentOriginalReference = { target, uploadKey: crypto.randomUUID() };
          await saved(reference, life); // 创建请求之前持久化，响应丢失也不能换号重建。
          try {
            const value = session(await api.createUpload!({ target, fileName: file.name.trim(), mimeType: file.type, sizeBytes: file.size, idempotencyKey: reference.uploadKey }, life));
            life.assertCurrent();
            reference = attachmentReference({ ...reference, sessionId: value.sessionId, fileId: value.fileAssetId }, target);
            await saved(reference, life);
            if (value.status !== "pending_upload" || !value.uploadUrl || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now())
              throw new AttachmentBrowserError("unknown", "原会话已派发、已过期或状态待核，请查询原会话");
            const url = new URL(value.uploadUrl);
            if (url.protocol !== "https:" || url.username || url.password || url.hash || /[\u0000-\u0020\u007f\\]/.test(value.uploadUrl)) return invalid("公共上传地址不可用");
            await transfer!.putOriginal!(value, file, life); life.assertCurrent();
            const completed = await api.completeUpload!({ target, sessionId: value.sessionId }, life); life.assertCurrent();
            if (completed.status !== "active") return invalid();
            const proof = attachmentProof(completed.proof, value.fileAssetId);
            if (proof.fileName !== file.name.trim() || proof.mimeType !== file.type || proof.sizeBytes !== file.size) return invalid("冻结文件与所选文件不一致");
            return { reference, status: "completed" as const, proof };
          } catch {
            life.assertCurrent();
            throw new AttachmentBrowserError("unknown", "上传结果待核；已保留原输入与原定位，仅可查询原会话");
          }
        });
      });
    },
    recover(original: AttachmentOriginalReference): Promise<AttachmentUploadObservation> {
      const reference = attachmentReference(original, target);
      return exclusive(() => boundary.run("recover", async life => {
        let value: FileUploadSessionSummary | undefined;
        if (reference.sessionId) {
          if (!api.readUpload) return unavailable("原上传会话观察");
          value = await api.readUpload({ target, sessionId: reference.sessionId }, life);
        } else {
          if (!api.readUploadKey) return unavailable("按原创建键观察上传会话");
          value = await api.readUploadKey({ target, idempotencyKey: reference.uploadKey }, life);
        }
        life.assertCurrent();
        if (!value) return { reference, status: "unknown" };
        const current = session(value, reference), resolved = attachmentReference({ ...reference, sessionId: current.sessionId, fileId: current.fileAssetId }, target);
        if (originals) await saved(resolved, life);
        // 恢复永远只读，不PUT、不complete、不由过期推导失败。
        return current.status === "completed"
          ? { reference: resolved, status: "completed", proof: await inspect(current.fileAssetId, life) }
          : { reference: resolved, status: current.status as "pending_upload" | "freeze_pending" | "failed" };
      }, reference));
    },
    readSession(sessionId: string) {
      // 人工原session入口不编造uploadKey，也不改变持久化原定位。
      if (!sessionId || sessionId.length > 191 || /[\u0000-\u0020]/.test(sessionId)) return Promise.reject(new AttachmentBrowserError("invalid", "请输入原上传 session"));
      return boundary.run("recover", async life => {
        if (!api.readUpload) return unavailable("原上传会话观察");
        const current = session(await api.readUpload({ target, sessionId }, life)); life.assertCurrent();
        if (current.sessionId !== sessionId) return invalid();
        return { sessionId, fileId: current.fileAssetId, status: current.status,
          ...(current.status === "completed" ? { proof: await inspect(current.fileAssetId, life) } : {}) };
      }, { target, sessionId });
    },
    async releaseOriginal(original: AttachmentOriginalReference) {
      // 仅已确认完成/确定失败才能释放本地定位；超时或缺收据不得清掉后另号重试。
      const observation = await this.recover(original);
      if (!["completed", "failed"].includes(observation.status)) throw new AttachmentBrowserError("unknown", "原结果尚未确定，不能开始另一上传");
      return boundary.run("recover", async life => { if (!originals) return unavailable("原上传定位存储");
        life.assertCurrent(); await originals.remove(observation.reference); life.assertCurrent(); });
    },
    download(fileId: string) {
      return exclusive(() => boundary.run("download", async life => {
        if (!capabilities.download) return unavailable(target.scene === "portal_content" ? "门户当前受众文件传输" : "公共文件下载运输");
        const proof = await inspect(fileId, life);
        if (target.scene === "portal_content") await transfer!.openPortal!({ ...locator, proof }, life);
        else {
          const value = await api.download!({ ...locator, fileId }, life); life.assertCurrent();
          if (!value || value.fileAssetId !== proof.fileId || value.mode !== "provider" || value.provider === "local_mock"
            || !value.expiresAt || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now()) return invalid("原下载引用已失效");
          const url = new URL(value.downloadUrl);
          if (url.protocol !== "https:" || url.username || url.password || url.hash || /[\u0000-\u0020\u007f\\]/.test(value.downloadUrl)) return invalid("公共下载引用不可用");
          const current = await inspect(fileId, life);
          if (JSON.stringify(current) !== JSON.stringify(proof)) return invalid("原文件版本已变化");
          await transfer!.openPrivate!(value, life);
        }
        life.assertCurrent(); return { status: "opened" as const, proof }; // 不产出下载完成或票据回执。
      }));
    }
  };
}
export type AttachmentBrowser = ReturnType<typeof createAttachmentBrowser>;
export type AttachmentFileRow = Awaited<ReturnType<AttachmentBrowser["list"]>>["rows"][number];

/** 固定Core内路由由中心注册后供给，不猜路径、不接任意URL。原HTTP负责身份、信封与禁止写重试。 */
export type AttachmentHttpEndpoint = { path: string; method: "get" | "post" };
export type AttachmentHttpRoutes = Partial<Record<keyof AttachmentBrowserApi, AttachmentHttpEndpoint>>;
export interface AttachmentHttpRequest { send<T>(endpoint: AttachmentHttpEndpoint, input: unknown, life: ClientLifetime): Promise<T> }
export function createAttachmentHttpApi(http: AttachmentHttpRequest, routes: AttachmentHttpRoutes): AttachmentBrowserApi {
  const result: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(routes)) {
    if (!raw || !["list", "createUpload", "readUpload", "readUploadKey", "completeUpload", "inspect", "download"].includes(name)
      || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(raw.path) || !["get", "post"].includes(raw.method)
      || ["createUpload", "completeUpload", "download"].includes(name) && raw.method !== "post") return invalid("附件HTTP映射必须使用中心登记的本Core固定路由");
    const endpoint = Object.freeze({ ...raw });
    result[name] = async (input: unknown, life: ClientLifetime) => { life.assertCurrent(); const value = await http.send(endpoint, input, life); life.assertCurrent(); return value; };
  }
  return result as AttachmentBrowserApi;
}
