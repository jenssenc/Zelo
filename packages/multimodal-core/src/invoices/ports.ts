/** 票据参加原企业事务；原费用与主体权威只读消费，原始文件仍经公共文件ACL核实。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { SettlementRepository, SettlementSources } from "../settlements/ports";
import type { InvoiceAllocation, InvoiceBasis, InvoiceBook, InvoiceCorrection, InvoiceDocument, InvoiceEvent, InvoiceMatch, InvoiceObservation, InvoicePermission, InvoiceQuery, InvoiceRequest, InvoiceResult, InvoiceTranscription, VerifiedInvoiceBasis } from "./contracts";
export interface InvoiceRepository {
  verifiedBases(enterpriseId: string, chargeId: string): Promise<VerifiedInvoiceBasis[]>;
  appendVerifiedBasis(value: VerifiedInvoiceBasis): Promise<void>;
  requests(enterpriseId: string, query: InvoiceQuery): Promise<{ rows: InvoiceRequest[]; total: number }>;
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
  books(enterpriseId: string, query: InvoiceQuery): Promise<{ rows: InvoiceBook[]; total: number }>;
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
  observations(enterpriseId: string, query: InvoiceQuery): Promise<{ rows: InvoiceObservation[]; total: number }>;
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
export interface InvoiceSources {
  customerBusiness: SettlementSources["customerBusiness"];
  basis(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, chargeId: string): Promise<InvoiceBasis | undefined>;
  attachment(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, attachmentId: string): Promise<{ attachmentId: string; fileName: string; sha256: string } | undefined>;
  downloadReceipt(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, reference: string): Promise<{
    tenantId: string; enterpriseId: string; userId: string; attachmentId: string; reference: string; completedAt: string; status: "completed"
  } | undefined>;
}
