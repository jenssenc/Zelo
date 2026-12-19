/** 只加入调用方已有Native和Auth/站点上下文；不创建身份、文件账、审批或事务运行器。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { FileAssetQuery, FileAssetSummary } from "@rental-os/platform-contracts/files";
import type { FileActivationTransaction, FileStorageApplication, FileStorageApplicationTransaction, FileStorageOwner, StoredFileAsset } from "@rental-os/platform-server/files";
import type { InvoiceAccess, InvoiceStore } from "../invoices/ports";
import type { SettlementAccess, SettlementStore } from "../settlements/ports";
import type { PortalAccess, PortalReadContext, PortalStore } from "../portal/ports";
import type { OrdersRepository } from "../orders/ports";
import type { MerchantVerificationAccess, MerchantVerificationRepository } from "../integrations/merchant-verification/ports";
import type { AttachmentTarget } from "./contracts";
import type { ExceptionsContext } from "../exceptions/ports";
import type { ExceptionsWorkflow } from "../exceptions/context";
import type { HandoversContext } from "../handovers/ports";
import type { HandoversWorkflow } from "../handovers/context";
import type { CommunicationContext } from "../communications/ports";
import type { MultimodalCommunicationService } from "../communications/service";
export interface AttachmentOwner extends FileStorageOwner {
  /** 选择对象仍须原账核关联，不能仅凭此字段获权。 */
  merchantRecordId?: string; invoiceBookId?: string; cooperationId?: string;
}
export type AttachmentStore = InvoiceStore & SettlementStore & PortalStore & { orders: OrdersRepository; merchantVerifications: MerchantVerificationRepository };
export type AttachmentAccess = InvoiceAccess & SettlementAccess & PortalAccess & MerchantVerificationAccess;
export interface AttachmentContext<Native> {
  native: Native; tenantId: string; write: boolean; principal: CorePrincipal; access: AttachmentAccess; store: AttachmentStore;
  /** 原领域调用闭包给出当前使用对象。HTTP参数须先经过原领域对象核验。 */
  use?: AttachmentTarget;
  /** 原调用所选资料，仍逐件查原引用；不能把整个企业视作文件授权。 */
  selection?: Pick<AttachmentOwner, "merchantRecordId" | "invoiceBookId" | "cooperationId">;
}
export interface AttachmentPortalContext<Native> { native: Native; read: PortalReadContext }
export interface AttachmentContexts<Native> {
  authorityKey(tenantId: string): string;
  withActor<T>(native: Native | undefined, write: boolean, work: (context: AttachmentContext<Native>) => Promise<T>, startsNewBusiness?: boolean): Promise<T>;
}
export interface AttachmentFiles<Native> {
  transaction(native: Native): Pick<FileActivationTransaction, "fileAsset">;
  /** 独立平台文件只读窄端口；L2/L3 分库宿主可注入远端桥接实现，避免 Core 事务直查平台 FileAsset 表。 */
  readFileAssetIn?(native: Native, tenantId: string, fileId: string): Promise<StoredFileAsset | null>;
  scanFilesIn?(native: Native, tenantId: string, query: FileAssetQuery, afterId?: string): Promise<FileAssetSummary[]>;
  /** 公共拥有者须实现准确active版本原锁序持有，直至原Native提交；禁止传无操作或同值UPDATE。 */
  holdActiveFileVersionIn?(native: Native, tenantId: string, expected: StoredFileAsset): Promise<void>;
}
export type AttachmentFileApplication = Pick<FileStorageApplication<AttachmentOwner, FileStorageApplicationTransaction>, "createUploadSession" | "observeUpload" | "completeUpload" | "downloadUrl">;

/** 原签收服务和原执行上下文由宿主供给；两份窄视图保留同一主体、store/access和Native，不补角色或事务。 */
export interface DeliveryAttachmentDependencies<Native> {
  workflow: Pick<ExceptionsWorkflow, "get" | "order" | "waybill" | "assertReadIn" | "enterprise" | "owner" | "customer">;
  nativeIn(original: AttachmentContext<Native> | ExceptionsContext): Native;
  contextIn(original: AttachmentContext<Native> | ExceptionsContext, write: boolean): {
    attachment: AttachmentContext<Native>; delivery: ExceptionsContext;
  };
}

/** 双磅沿原交接身份、仓储与Native取窄视图；不创建跨企业身份或新事务。 */
export interface WeighingAttachmentDependencies<Native> {
  workflow: Pick<HandoversWorkflow, "get" | "waybill" | "cargoFacts" | "enterprise" | "assertReadIn">;
  nativeIn(original: AttachmentContext<Native> | HandoversContext): Native;
  contextIn(original: AttachmentContext<Native> | HandoversContext, write: boolean): {
    attachment: AttachmentContext<Native>; handovers: HandoversContext;
  };
}

/** 客服附件沿原工单主体、仓储与同一Native复权；不绕过客服权限或泄漏内部意见附件。 */
export interface SupportAttachmentDependencies<Native> {
  communications: Pick<MultimodalCommunicationService, "assertSupport">;
  nativeIn(original: AttachmentContext<Native> | CommunicationContext): Native;
  contextIn(original: AttachmentContext<Native> | CommunicationContext, write: boolean): {
    attachment: AttachmentContext<Native>; communication: CommunicationContext;
  };
}
