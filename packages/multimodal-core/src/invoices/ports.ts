/** 票据参加原企业事务；原费用与主体权威只读消费，原始文件仍经公共文件ACL核实。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { Charge } from "../settlements/contracts";
import type { SettlementRepository, SettlementSources } from "../settlements/ports";
import type { SettlementReadScope } from "../settlements/list-scope/contracts";
import type { InvoiceContext } from "./context";
import type { InvoiceAllocation, InvoiceBasis, InvoiceBook, InvoiceBookQuery, InvoiceCorrection, InvoiceDocument, InvoiceEvent, InvoiceMatch, InvoiceObservation, InvoicePermission, InvoiceQuery, InvoiceRequest, InvoiceResult, InvoiceTranscription, VerifiedInvoiceBasis } from "./contracts";
/** 仅由原领域已核申请、账簿及费用产生；写入引用须持有文件版本至原事务提交。 */
export interface InvoiceAttachmentUse {
  write: boolean;
  targets: readonly { scene: "invoice_business" | "invoice_request" | "invoice_book"; id: string }[];
}
export interface InvoiceRepository {
  verifiedBases(enterpriseId: string, chargeId: string): Promise<VerifiedInvoiceBasis[]>;
  appendVerifiedBasis(value: VerifiedInvoiceBasis): Promise<void>;
  /** 仅回读本企业原采购费用收据的准确修订，用于核对既有来票依据。 */
  basisPayableRevision?(enterpriseId: string, chargeId: string, revision: number): Promise<Charge | undefined>;
  /** 普通列表须提供同事务完整业务范围；无scope仅供已核独立全企业读权的内部投影。 */
  requests(enterpriseId: string, query: InvoiceQuery, scope?: SettlementReadScope): Promise<{ rows: InvoiceRequest[]; total: number }>;
  request(enterpriseId: string, id: string): Promise<InvoiceRequest | undefined>;
  saveRequest(value: InvoiceRequest, expectedRevision: number): Promise<void>;
  chargeRequests(enterpriseId: string, chargeId: string): Promise<InvoiceRequest[]>;
  document(id: string): Promise<InvoiceDocument | undefined>;
  documentByIdentity(identityKey: string): Promise<InvoiceDocument | undefined>;
  documentVoided(id: string, cutoff?: string): Promise<boolean>;
  documentHasRed(id: string): Promise<boolean>;
  documentRedIds(id: string): Promise<string[]>;
  documentRedPending(id: string): Promise<boolean>;
  appendDocument(value: InvoiceDocument): Promise<void>;
  books(enterpriseId: string, query: InvoiceBookQuery, scope?: SettlementReadScope): Promise<{ rows: InvoiceBook[]; total: number }>;
  book(enterpriseId: string, id: string): Promise<InvoiceBook | undefined>;
  bookByDocument(enterpriseId: string, documentId: string): Promise<InvoiceBook | undefined>;
  bookByRequest(enterpriseId: string, requestId: string): Promise<InvoiceBook | undefined>;
  chargeBooks(enterpriseId: string, chargeId: string): Promise<InvoiceBook[]>;
  saveBook(value: InvoiceBook, expectedRevision: number): Promise<void>;
  matches(enterpriseId: string, bookId: string): Promise<InvoiceMatch[]>;
  appendMatch(value: InvoiceMatch): Promise<void>;
  chargeAllocations(enterpriseId: string, chargeId: string): Promise<InvoiceAllocation[]>;
  allocation(enterpriseId: string, id: string): Promise<InvoiceAllocation | undefined>;
  events(enterpriseId: string, bookId: string): Promise<InvoiceEvent[]>;
  appendEvent(value: InvoiceEvent): Promise<void>;
  corrections(enterpriseId: string, bookId: string): Promise<InvoiceCorrection[]>;
  appendCorrection(value: InvoiceCorrection): Promise<void>;
  rawRedRequests(enterpriseId: string, documentId: string): Promise<InvoiceRequest[]>;
  observations(enterpriseId: string, query: InvoiceQuery, scope?: SettlementReadScope): Promise<{ rows: InvoiceObservation[]; total: number }>;
  observation(enterpriseId: string, id: string): Promise<InvoiceObservation | undefined>;
  observationByKey(enterpriseId: string, key: string): Promise<InvoiceObservation | undefined>;
  documentObservations(enterpriseId: string, documentId: string): Promise<InvoiceObservation[]>;
  requestObservations(enterpriseId: string, requestId: string): Promise<InvoiceObservation[]>;
  chargeObservations(enterpriseId: string, chargeId: string): Promise<InvoiceObservation[]>;
  saveObservation(value: InvoiceObservation, expectedRevision: number): Promise<void>;
  transcriptions(enterpriseId: string, bookId: string): Promise<InvoiceTranscription[]>;
  transcription(enterpriseId: string, id: string): Promise<InvoiceTranscription | undefined>;
  appendTranscription(value: InvoiceTranscription): Promise<void>;
}
export type InvoiceAccess = EnterpriseAccess & import("../reporting/operations/access").PlatformOperationsReadAccess & { invoicePermissions?: readonly InvoicePermission[] };
export type InvoiceStoredReceipt = StoredReceipt & { invoice?: InvoiceResult };
export interface InvoiceStore extends EnterpriseRepository {
  invoices: InvoiceRepository; settlements: SettlementRepository;
  receipt(operationId: string): Promise<InvoiceStoredReceipt | undefined>;
  saveReceipt(value: InvoiceStoredReceipt): Promise<void>;
}
export interface InvoiceExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: InvoicePermission }, work: (store: InvoiceStore, access: InvoiceAccess) => Promise<Result>): Promise<Result>;
}
export type InvoiceEnterpriseReader = (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>;
/** 只参加新获权写入；旧收据回放不再观察。前驱费用用于保留被草稿改版移出的原范围。 */
export interface InvoiceChangeParticipant {
  beforeIn?(context: InvoiceContext, change: { permission: InvoicePermission; action: string; input: unknown }): Promise<readonly string[]>;
  afterIn(context: InvoiceContext, change: { permission: InvoicePermission; action: string; receipt: InvoiceStoredReceipt; previousChargeIds: readonly string[] }): Promise<void>;
}
export interface InvoiceSources {
  changes?: InvoiceChangeParticipant;
  /** 复用原财务完整范围来源，分页和总数在数据库内按同一范围计算。 */
  readScope: SettlementSources["readScope"];
  /** 复用原交易关系参数；票据按已保存费用的应收/应付及往来方复权，不以企业成员代替原业务授权。 */
  business: SettlementSources["business"];
  customerBusiness: SettlementSources["customerBusiness"];
  basis(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, chargeId: string): Promise<InvoiceBasis | undefined>;
  attachment(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, attachmentId: string, use?: InvoiceAttachmentUse): Promise<{ attachmentId: string; fileName: string; sha256: string } | undefined>;
  downloadReceipt(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, reference: string): Promise<{
    tenantId: string; enterpriseId: string; userId: string; attachmentId: string; reference: string; completedAt: string; status: "completed"
  } | undefined>;
}
