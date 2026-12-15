/** 签收异常显式路由合同；客户仅本人入口，企业外部凭据代录与客户平台确认分开，响应保持原闭合schema。 */
import { z } from "zod";
import { ConfirmOriginReturn } from "./origin-return-contracts";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmDelivery, DecideDisposition, DeliveryOptionsSchema, DeliveryPreparationSchema, DeliveryProxyObservation, DeliveryProxyVerificationPreview, DispositionOptionsSchema, DispositionPreparationSchema, ExceptionAction, ExceptionRecordKind, ExceptionRecordSchema, ExceptionsPage,
  ExceptionsQuery, ExceptionsReceiptLookup, ExceptionsReceiptSchema, ExecuteDisposition, FulfillmentStatusSchema, GrantReceiptAuthority, IssueDeliveryRelease,
  OfferDelivery, OperatorExceptionsQuery, ProposeDisposition, RecordDeliveryProxy, ReportIncident, ReportOperatorIncident, VerifyDeliveryPickup, VerifyDeliveryProxy, type ExceptionPermission, type ExceptionsReceipt } from "./contracts";
import { NonCollectionSupervisionPreparation, RequestNonCollectionSupervision, TakeNonCollectionSupervision } from "./contracts";
import { UncollectedCustodyWork } from "./contracts";
import type { MultimodalExceptionsService } from "./service";
import { TRANSPORT_CHANGES_HTTP, createTransportChangesHandlers, type TransportChangesHttp } from "./change-http";
import { TRANSPORT_INSURANCE_HTTP, createTransportInsuranceHandlers, type TransportInsuranceHttp } from "./insurance-http";
import { TRANSPORT_CLAIMS_HTTP, createTransportClaimsHandlers, type TransportClaimsHttp } from "./claim-http";
import { TRANSPORT_EMERGENCY_HTTP, createTransportEmergencyHandlers, type TransportEmergencyHttp } from "./emergency-http";
import { TRANSPORT_INCIDENT_DRAFT_HTTP, createIncidentDraftHandlers, type IncidentDraftHttp } from "./incident-draft-http";
import { ReverseReturnPreparation, ReverseReturnPreparationQuery } from "./reverse-return-contracts";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape),
  record = id.extend({ kind: ExceptionRecordKind }), ownedRecord = enterprise.extend(record.shape), order = z.object({ orderId: z.string().uuid() }).strict(),
  deliveryOptions = order.extend({ waybillId: z.string().uuid().optional() }),
  operation = z.object({ operationId: z.string().uuid() }).strict(), ownedOperation = enterprise.extend(operation.shape);
type Endpoint<Response extends z.ZodTypeAny> = { method: "GET" | "POST"; path: string; permission: ExceptionPermission | "orders:self";
  purpose: "business" | "original_receipt"; startsNewBusiness: false; summary: string; response: Response };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof ExceptionsReceiptSchema> & { body: Body };
type Client = { audience: "client" };
interface ExceptionsHttp extends TransportChangesHttp, TransportInsuranceHttp, TransportClaimsHttp, TransportEmergencyHttp, IncidentDraftHttp {
  exceptionsPage: Endpoint<typeof ExceptionsPage> & { params: typeof enterprise; query: typeof OperatorExceptionsQuery };
  exceptionsGet: Endpoint<typeof ExceptionRecordSchema> & { params: typeof ownedRecord };
  exceptionsDeliveryOptions: Endpoint<typeof DeliveryOptionsSchema> & { params: typeof enterprise; query: typeof deliveryOptions };
  exceptionsDeliveryPreparation: Endpoint<typeof DeliveryPreparationSchema> & { params: typeof owned };
  exceptionsDispositionPreparation: Endpoint<typeof DispositionPreparationSchema> & { params: typeof owned };
  exceptionsDispositionOptions: Endpoint<typeof DispositionOptionsSchema> & { params: typeof owned };
  exceptionsReverseReturnPreparation: Endpoint<typeof ReverseReturnPreparation> & { params: typeof owned; query: typeof ReverseReturnPreparationQuery };
  exceptionsFulfillment: Endpoint<typeof FulfillmentStatusSchema> & { params: typeof enterprise; query: typeof order };
  exceptionsAuthorityGrant: Write<typeof GrantReceiptAuthority> & { params: typeof enterprise };
  exceptionsAuthorityRevoke: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsOfferDelivery: Write<typeof OfferDelivery> & { params: typeof enterprise };
  exceptionsIssueDeliveryRelease: Write<typeof IssueDeliveryRelease> & { params: typeof owned };
  exceptionsVerifyDeliveryPickup: Write<typeof VerifyDeliveryPickup> & { params: typeof owned };
  exceptionsConfirmDelivery: Write<typeof ConfirmDelivery> & { params: typeof owned };
  exceptionsRecordDeliveryProxy: Write<typeof RecordDeliveryProxy> & { params: typeof owned };
  exceptionsDeliveryProxyPreview: Endpoint<typeof DeliveryProxyVerificationPreview> & { params: typeof owned };
  exceptionsVerifyDeliveryProxy: Write<typeof VerifyDeliveryProxy> & { params: typeof owned };
  exceptionsDeliveryProxyObserve: Endpoint<typeof DeliveryProxyObservation> & { params: typeof owned; body: typeof VerifyDeliveryProxy };
  exceptionsCancelDelivery: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsReport: Write<typeof ReportOperatorIncident> & { params: typeof enterprise };
  exceptionsNonCollectionSupervision: Endpoint<typeof NonCollectionSupervisionPreparation> & { params: typeof owned };
  exceptionsRequestNonCollectionSupervision: Write<typeof RequestNonCollectionSupervision> & { params: typeof owned };
  exceptionsTakeNonCollectionSupervision: Write<typeof TakeNonCollectionSupervision> & { params: typeof owned };
  exceptionsPropose: Write<typeof ProposeDisposition> & { params: typeof enterprise };
  exceptionsProposeObserve: Endpoint<typeof ExceptionsReceiptLookup> & { params: typeof enterprise; body: typeof ProposeDisposition };
  exceptionsDispositionWithdraw: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsExecute: Write<typeof ExecuteDisposition> & { params: typeof owned };
  exceptionsUncollectedWork: Endpoint<typeof UncollectedCustodyWork> & { params: typeof owned };
  exceptionsUncollectedUnload: Write<typeof ExecuteDisposition> & { params: typeof owned };
  exceptionsResolve: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsReceipt: Endpoint<typeof ExceptionsReceiptLookup> & { params: typeof ownedOperation };
  customerExceptionsPage: Client & Endpoint<typeof ExceptionsPage> & { query: typeof ExceptionsQuery };
  customerExceptionsGet: Client & Endpoint<typeof ExceptionRecordSchema> & { params: typeof record };
  customerExceptionsFulfillment: Client & Endpoint<typeof FulfillmentStatusSchema> & { query: typeof order };
  customerExceptionsAuthority: Client & Write<typeof GrantReceiptAuthority>;
  customerExceptionsRevoke: Client & Write<typeof ExceptionAction> & { params: typeof id };
  customerExceptionsConfirm: Client & Write<typeof ConfirmDelivery> & { params: typeof id };
  customerExceptionsDeliveryProxyPreview: Client & Endpoint<typeof DeliveryProxyVerificationPreview> & { params: typeof id };
  customerExceptionsVerifyDeliveryProxy: Client & Write<typeof VerifyDeliveryProxy> & { params: typeof id };
  customerExceptionsDeliveryProxyObserve: Client & Endpoint<typeof DeliveryProxyObservation> & { params: typeof id; body: typeof VerifyDeliveryProxy };
  customerExceptionsDeliveryPreparation: Client & Endpoint<typeof DeliveryPreparationSchema> & { params: typeof id };
  customerExceptionsDispositionPreparation: Client & Endpoint<typeof DispositionPreparationSchema> & { params: typeof id };
  customerExceptionsReport: Client & Write<typeof ReportIncident>;
  customerExceptionsDecide: Client & Write<typeof DecideDisposition> & { params: typeof id };
  customerExceptionsOriginReturn: Client & Write<typeof ConfirmOriginReturn> & { params: typeof id };
  customerExceptionsReceipt: Client & Endpoint<typeof ExceptionsReceiptLookup> & { params: typeof operation };
}
const base = { purpose: "business", startsNewBusiness: false } as const,
  read = { ...base, method: "GET", permission: "exceptions:read" } as const,
  manage = { ...base, method: "POST", permission: "exceptions:manage", response: ExceptionsReceiptSchema } as const,
  confirm = { ...manage, permission: "exceptions:confirm" } as const,
  clientRead = { ...read, audience: "client", permission: "orders:self" } as const,
  clientWrite = { ...manage, audience: "client", permission: "orders:self" } as const;
export const MULTIMODAL_EXCEPTIONS_HTTP: ExceptionsHttp = {
  ...TRANSPORT_INCIDENT_DRAFT_HTTP,
  ...TRANSPORT_EMERGENCY_HTTP,
  ...TRANSPORT_CHANGES_HTTP,
  ...TRANSPORT_INSURANCE_HTTP,
  ...TRANSPORT_CLAIMS_HTTP,
  exceptionsPage: { ...read, path: "enterprises/:enterpriseId/transport-exceptions", params: enterprise, query: OperatorExceptionsQuery, response: ExceptionsPage, summary: "读取获权合同签收与异常，签收可按原运单筛选" },
  exceptionsGet: { ...read, path: "enterprises/:enterpriseId/transport-exceptions/:kind/:id", params: ownedRecord, response: ExceptionRecordSchema, summary: "读取本方原签收异常对象" },
  exceptionsDeliveryOptions: { ...read, path: "enterprises/:enterpriseId/transport-delivery-options", params: enterprise, query: deliveryOptions, response: DeliveryOptionsSchema, summary: "读取正向最终段可交付原保管量，可指定原运单" },
  exceptionsDeliveryPreparation: { ...read, path: "enterprises/:enterpriseId/transport-deliveries/:id/preparation", params: owned, response: DeliveryPreparationSchema, summary: "读取原批次货物口径与当前可用收货授权" },
  exceptionsDispositionPreparation: { ...read, path: "enterprises/:enterpriseId/transport-dispositions/:id/preparation", params: owned, response: DispositionPreparationSchema, summary: "读取原处置方案逐行货物口径" },
  exceptionsDispositionOptions: { ...read, path: "enterprises/:enterpriseId/transport-incidents/:id/disposition-options", params: owned, response: DispositionOptionsSchema, summary: "读取本异常可提出处置的原合同货物与冻结" },
  exceptionsReverseReturnPreparation: { ...read, path: "enterprises/:enterpriseId/transport-reverse-returns/:id/preparation", params: owned,
    query: ReverseReturnPreparationQuery, response: ReverseReturnPreparation, summary: "从原实际接回读取最终逆向运单及准确实到数量" },
  exceptionsFulfillment: { ...read, path: "enterprises/:enterpriseId/transport-fulfillment", params: enterprise, query: order, response: FulfillmentStatusSchema, summary: "核原合同余量与未决异常" },
  exceptionsAuthorityGrant: { ...confirm, path: "enterprises/:enterpriseId/receipt-authorities", params: enterprise, body: GrantReceiptAuthority, summary: "登记原客户书面收货授权" },
  exceptionsAuthorityRevoke: { ...confirm, path: "enterprises/:enterpriseId/receipt-authorities/:id/revoke", params: owned, body: ExceptionAction, summary: "留据撤销原收货授权" },
  exceptionsOfferDelivery: { ...manage, path: "enterprises/:enterpriseId/transport-deliveries", params: enterprise, body: OfferDelivery, summary: "登记本批待放货并冻结原保管量" },
  exceptionsIssueDeliveryRelease: { ...confirm, path: "enterprises/:enterpriseId/transport-deliveries/:id/release", params: owned, body: IssueDeliveryRelease, summary: "责任企业沿本批原收货授权签发放货指令" },
  exceptionsVerifyDeliveryPickup: { ...manage, path: "enterprises/:enterpriseId/transport-deliveries/:id/pickup-check", params: owned, body: VerifyDeliveryPickup, summary: "实际保管企业核对原自提批次的现场提货人和车辆" },
  exceptionsConfirmDelivery: { ...confirm, path: "enterprises/:enterpriseId/transport-deliveries/:id/confirm-external", params: owned, body: ConfirmDelivery, summary: "原外部回单入口仅代录待核，不直接计入交付" },
  exceptionsRecordDeliveryProxy: { ...manage, path: "enterprises/:enterpriseId/transport-deliveries/:id/proxy", params: owned, body: RecordDeliveryProxy, summary: "代录真实纸签及逐行量，等待货主或上游异体核验" },
  exceptionsDeliveryProxyPreview: { ...read, path: "enterprises/:enterpriseId/transport-deliveries/:id/proxy-verification", params: owned, response: DeliveryProxyVerificationPreview, summary: "原上游委托方核对纸签及当前授权数量来源" },
  exceptionsVerifyDeliveryProxy: { ...confirm, path: "enterprises/:enterpriseId/transport-deliveries/:id/proxy-verification/decide", params: owned, body: VerifyDeliveryProxy, summary: "上游异体核验纸签或退回补证，禁止同企业自审" },
  exceptionsDeliveryProxyObserve: { ...read, method: "POST", purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-deliveries/:id/proxy-verification/observe", params: owned, body: VerifyDeliveryProxy, response: DeliveryProxyObservation, summary: "按原命令及历史收据只读核对纸签核验结果" },
  exceptionsCancelDelivery: { ...manage, path: "enterprises/:enterpriseId/transport-deliveries/:id/cancel", params: owned, body: ExceptionAction, summary: "撤回尚未签收原批次" },
  exceptionsReport: { ...manage, path: "enterprises/:enterpriseId/transport-incidents", params: enterprise, body: ReportOperatorIncident, summary: "报告本方运输异常或登记本批未提货" },
  exceptionsNonCollectionSupervision: { ...read, path: "enterprises/:enterpriseId/transport-incidents/:id/supervision", params: owned, response: NonCollectionSupervisionPreparation, summary: "读取当前未提货主管待办的办理依据" },
  exceptionsRequestNonCollectionSupervision: { ...manage, path: "enterprises/:enterpriseId/transport-incidents/:id/supervision/request", params: owned, body: RequestNonCollectionSupervision, summary: "原合同责任企业登记待主管接续" },
  exceptionsTakeNonCollectionSupervision: { ...confirm, path: "enterprises/:enterpriseId/transport-incidents/:id/supervision/take", params: owned, body: TakeNonCollectionSupervision, summary: "当前企业管理员接手或登记跟进" },
  exceptionsPropose: { ...confirm, path: "enterprises/:enterpriseId/transport-dispositions", params: enterprise, body: ProposeDisposition, summary: "提出原数量处置待客户确认" },
  exceptionsProposeObserve: { ...read, method: "POST", purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-dispositions/observe", params: enterprise, body: ProposeDisposition, response: ExceptionsReceiptLookup, summary: "按完整原提案及唯一收据只读核对处置结果" },
  exceptionsDispositionWithdraw: { ...confirm, path: "enterprises/:enterpriseId/transport-dispositions/:id/withdraw", params: owned, body: ExceptionAction, summary: "留据撤回尚未由客户决定的原处置提案，不移动货物" },
  exceptionsExecute: { ...confirm, path: "enterprises/:enterpriseId/transport-dispositions/:id/execute", params: owned, body: ExecuteDisposition, summary: "按已确认方案登记原数量处置" },
  exceptionsUncollectedWork: { ...read, path: "enterprises/:enterpriseId/transport-deliveries/:id/uncollected-work", params: owned, response: UncollectedCustodyWork, summary: "读取本运单受托方未提货退运待办" },
  exceptionsUncollectedUnload: { ...confirm, path: "enterprises/:enterpriseId/transport-dispositions/:id/uncollected-unload", params: owned, body: ExecuteDisposition, summary: "原保管受托方实际卸货，保管不变" },
  exceptionsResolve: { ...confirm, path: "enterprises/:enterpriseId/transport-incidents/:id/resolve", params: owned, body: ExceptionAction, summary: "核原冻结与处置后办结异常" },
  exceptionsReceipt: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-exceptions/operations/:operationId/receipt", params: ownedOperation, response: ExceptionsReceiptLookup, summary: "读取本人企业原签收异常操作结果" },
  customerExceptionsPage: { ...clientRead, path: "my/transport/exceptions", query: ExceptionsQuery, response: ExceptionsPage, summary: "读取本人原合同签收与异常" },
  customerExceptionsGet: { ...clientRead, path: "my/transport/exceptions/:kind/:id", params: record, response: ExceptionRecordSchema, summary: "读取本人原签收异常对象" },
  customerExceptionsFulfillment: { ...clientRead, path: "my/transport/fulfillment", query: order, response: FulfillmentStatusSchema, summary: "本人原合同已交付与待运余量" },
  customerExceptionsAuthority: { ...clientWrite, path: "my/transport/receipt-authorities", body: GrantReceiptAuthority, summary: "原客户确认逐行收货或代签授权" },
  customerExceptionsRevoke: { ...clientWrite, path: "my/transport/receipt-authorities/:id/revoke", params: id, body: ExceptionAction, summary: "本人撤销原收货授权" },
  customerExceptionsConfirm: { ...clientWrite, path: "my/transport/deliveries/:id/confirm-receipt", params: id, body: ConfirmDelivery, summary: "获权本人逐批确认实收、拒收和差异" },
  customerExceptionsDeliveryProxyPreview: { ...clientRead, path: "my/transport/deliveries/:id/proxy-verification", params: id, response: DeliveryProxyVerificationPreview, summary: "货主核对原代录纸签及准确授权货物来源" },
  customerExceptionsVerifyDeliveryProxy: { ...clientWrite, path: "my/transport/deliveries/:id/proxy-verification/decide", params: id, body: VerifyDeliveryProxy, summary: "原货主确认纸签或提出争议，核验通过才计交付" },
  customerExceptionsDeliveryProxyObserve: { ...clientRead, method: "POST", purpose: "original_receipt", path: "my/transport/deliveries/:id/proxy-verification/observe", params: id, body: VerifyDeliveryProxy, response: DeliveryProxyObservation, summary: "本人按原命令只读核对纸签核验结果" },
  customerExceptionsDeliveryPreparation: { ...clientRead, path: "my/transport/deliveries/:id/preparation", params: id, response: DeliveryPreparationSchema, summary: "读取本人本批货物与本人收货授权" },
  customerExceptionsDispositionPreparation: { ...clientRead, path: "my/transport/dispositions/:id/preparation", params: id, response: DispositionPreparationSchema, summary: "读取本人原处置方案逐行货物口径" },
  customerExceptionsReport: { ...clientWrite, path: "my/transport/incidents", body: ReportIncident, summary: "向原合同企业提出运输异常" },
  customerExceptionsOriginReturn: { ...clientWrite, path: "my/transport/dispositions/:id/confirm-origin-return", params: id, body: ConfirmOriginReturn, summary: "原货主本人逐行确认起点未发货物已实际收回" },
  customerExceptionsDecide: { ...clientWrite, path: "my/transport/dispositions/:id/decide", params: id, body: DecideDisposition, summary: "本人确认或拒绝原数量处置方案" },
  customerExceptionsReceipt: { ...clientRead, purpose: "original_receipt", path: "my/transport/exception-operations/:operationId", params: operation, response: ExceptionsReceiptLookup, summary: "读取本人客户原异常操作结果" }
};
function query(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]); return value;
}
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type ExceptionsHttpHandlers = { [K in keyof ExceptionsHttp]: Handler };
export function createExceptionsHttpHandlers(service: MultimodalExceptionsService): ExceptionsHttpHandlers {
  const action = (method: (principal: CorePrincipal, enterpriseId: string, id: string, body: unknown) => Promise<ExceptionsReceipt>): Handler =>
    (principal, params, body) => { const value = owned.parse(params); return method(principal, value.enterpriseId, value.id, body); };
  const create = (method: (principal: CorePrincipal, enterpriseId: string, body: unknown) => Promise<ExceptionsReceipt>): Handler =>
    (principal, params, body) => method(principal, enterprise.parse(params).enterpriseId, body);
  return {
    ...createIncidentDraftHandlers(service),
    ...createTransportChangesHandlers(service),
    ...createTransportInsuranceHandlers(service),
    ...createTransportClaimsHandlers(service),
    ...createTransportEmergencyHandlers(service),
    exceptionsPage: (principal, params, input) => service.page(principal, enterprise.parse(params).enterpriseId, query(input)),
    exceptionsGet: (principal, params) => { const value = ownedRecord.parse(params); return service.get(principal, value.enterpriseId, value.kind, value.id); },
    exceptionsDeliveryOptions: (principal, params, input) => {
      const query = deliveryOptions.parse(input);
      return service.deliveryOptions(principal, enterprise.parse(params).enterpriseId, query.orderId, query.waybillId);
    },
    exceptionsDeliveryPreparation: (principal, params) => { const value = owned.parse(params); return service.deliveryPreparation(principal, value.enterpriseId, value.id); },
    exceptionsDispositionPreparation: (principal, params) => { const value = owned.parse(params); return service.dispositionPreparation(principal, value.enterpriseId, value.id); },
    exceptionsDispositionOptions: (principal, params) => { const value = owned.parse(params); return service.dispositionOptions(principal, value.enterpriseId, value.id); },
    exceptionsReverseReturnPreparation: (principal, params, input) => { const value = owned.parse(params); return service.reverseReturns.preparation(principal, value.enterpriseId, value.id, query(input)); },
    exceptionsFulfillment: (principal, params, input) => service.fulfillment(principal, enterprise.parse(params).enterpriseId, order.parse(input).orderId),
    exceptionsAuthorityGrant: create(service.deliveries.grantAuthority.bind(service.deliveries)), exceptionsAuthorityRevoke: action(service.deliveries.revokeAuthority.bind(service.deliveries)),
    exceptionsOfferDelivery: create(service.deliveries.offer.bind(service.deliveries)), exceptionsConfirmDelivery: action(service.deliveries.confirm.bind(service.deliveries)),
    exceptionsIssueDeliveryRelease: action(service.deliveries.issueRelease.bind(service.deliveries)),
    exceptionsVerifyDeliveryPickup: action(service.deliveries.verifyPickup.bind(service.deliveries)),
    exceptionsRecordDeliveryProxy: action(service.deliveries.proxies.record.bind(service.deliveries.proxies)),
    exceptionsDeliveryProxyPreview: (principal, params) => { const value = owned.parse(params); return service.deliveries.proxies.preview(principal, value.enterpriseId, value.id); },
    exceptionsVerifyDeliveryProxy: action(service.deliveries.proxies.decide.bind(service.deliveries.proxies)),
    exceptionsDeliveryProxyObserve: (principal, params, body) => { const value = owned.parse(params); return service.deliveries.proxies.observe(principal, value.enterpriseId, value.id, body); },
    exceptionsCancelDelivery: action(service.deliveries.cancel.bind(service.deliveries)), exceptionsReport: create(service.incidents.report.bind(service.incidents)),
    exceptionsNonCollectionSupervision: (principal, params) => {
      const value = owned.parse(params); return service.incidents.supervision.preparation(principal, value.enterpriseId, value.id);
    },
    exceptionsRequestNonCollectionSupervision: action(service.incidents.supervision.request.bind(service.incidents.supervision)),
    exceptionsTakeNonCollectionSupervision: action(service.incidents.supervision.takeOver.bind(service.incidents.supervision)),
    exceptionsPropose: create(service.incidents.propose.bind(service.incidents)), exceptionsExecute: action(service.incidents.execute.bind(service.incidents)), exceptionsResolve: action(service.incidents.resolve.bind(service.incidents)),
    exceptionsUncollectedWork: (principal, params) => { const value = owned.parse(params); return service.incidents.uncollectedWork(principal, value.enterpriseId, value.id); },
    exceptionsUncollectedUnload: action(service.incidents.executeUncollectedUnload.bind(service.incidents)),
    exceptionsProposeObserve: (principal, params, body) => service.incidents.observeProposal(principal, enterprise.parse(params).enterpriseId, body),
    exceptionsDispositionWithdraw: action(service.incidents.withdraw.bind(service.incidents)),
    exceptionsReceipt: (principal, params) => { const value = ownedOperation.parse(params); return service.readReceipt(principal, value.enterpriseId, value.operationId); },
    customerExceptionsPage: (principal, input) => service.page(principal, null, query(input)),
    customerExceptionsGet: (principal, params) => { const value = record.parse(params); return service.get(principal, null, value.kind, value.id); },
    customerExceptionsFulfillment: (principal, input) => service.fulfillment(principal, null, order.parse(input).orderId),
    customerExceptionsAuthority: (principal, body) => service.deliveries.grantAuthority(principal, null, body),
    customerExceptionsRevoke: (principal, params, body) => service.deliveries.revokeAuthority(principal, null, id.parse(params).id, body),
    customerExceptionsConfirm: (principal, params, body) => service.deliveries.confirm(principal, null, id.parse(params).id, body),
    customerExceptionsDeliveryProxyPreview: (principal, params) => service.deliveries.proxies.preview(principal, null, id.parse(params).id),
    customerExceptionsVerifyDeliveryProxy: (principal, params, body) => service.deliveries.proxies.decide(principal, null, id.parse(params).id, body),
    customerExceptionsDeliveryProxyObserve: (principal, params, body) => service.deliveries.proxies.observe(principal, null, id.parse(params).id, body),
    customerExceptionsDeliveryPreparation: (principal, params) => service.deliveryPreparation(principal, null, id.parse(params).id),
    customerExceptionsDispositionPreparation: (principal, params) => service.dispositionPreparation(principal, null, id.parse(params).id),
    customerExceptionsReport: (principal, body) => service.incidents.report(principal, null, body),
    customerExceptionsOriginReturn: (principal, params, body) => service.originReturns.confirm(principal, id.parse(params).id, body),
    customerExceptionsDecide: (principal, params, body) => service.incidents.decide(principal, id.parse(params).id, body),
    customerExceptionsReceipt: (principal, params) => service.readReceipt(principal, null, operation.parse(params).operationId)
  };
}
