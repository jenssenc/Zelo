/** MM22工具直接复用运输DTO；风险和编号沿原任务，未接原参加者不注册空执行。 */
import { z } from "zod";
import { Id } from "../../src/enterprise-contracts";
import { OrdersQuery, SaveDemand, SaveQuote, SubmitDemand, AcceptQuote, ReviewQuote } from "../../src/orders/contracts";
import { SaveTransportPlan, ConfirmTransportPlan, IssueCommission, RespondCommission } from "../../src/transport-plans/contracts";
import { SaveProjectPlan, ConfirmProjectPlan } from "../../src/transport-plans/project-contracts";
import { SaveWaybill, AssignWaybill, TripOccurrence } from "../../src/waybills/contracts";
import { TrackingQuery } from "../../src/handovers/containers/contracts";
import { CustomerTransportQuery } from "../../src/orders/customer-transport/contracts";
import { TransportRevision } from "../../src/transport-resources/contracts";
import { PreviewTransportChange, SubmitTransportChange } from "../../src/exceptions/change-contracts";
import { ConfirmDelivery, SaveIncidentDraft, SubmitIncidentDraft } from "../../src/exceptions/contracts";
import { SavePolicy, PolicyCommand, PolicyLocator } from "../../src/optimization/policy-contracts";
import { PreviewRouteSearch } from "../../src/optimization/route-contracts";
import { CapacityObservationQuery } from "../../src/optimization/capacity-contracts";
import { SaveTransportEventDraft, SubmitTransportEventDraft } from "../../src/waybills/event-drafts/contracts";
import { CalculateBilling } from "../../src/billing/contracts";
import { PreviewBenefits } from "../../src/benefits/contracts";
const enterprise = z.object({ enterpriseId: Id }).strict(), selected = enterprise.extend({ id: Id }).strict(), optionalEnterprise = z.object({ enterpriseId: Id.nullable() }).strict();
export const OrderSearchInput = z.object({ query: OrdersQuery }).strict();
const page = { offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) };
export const RouteCompareInput = enterprise.extend({ query: PreviewRouteSearch, ...page }).strict();
/** 企业询价条件按当前规则试算；原报价沿自己的计费版本核优惠，不混接两种金额来源。 */
export const QuotePreviewInput = z.discriminatedUnion("kind", [
  selected.extend({ kind: z.literal("inquiry"), expectedRevision: TransportRevision,
    query: CalculateBilling.extend({ direction: z.literal("sales") }).strict(), couponIds: PreviewBenefits.shape.couponIds.default([]), ...page }).strict(),
  selected.extend({ kind: z.literal("quote"), expectedRevision: TransportRevision,
    couponIds: PreviewBenefits.shape.couponIds.default([]), ...page }).strict()
]);
const explanation = { ...page, section: z.enum(["summary", "cargo", "prices", "plans"]).default("summary") };
export const OrderExplainInput = z.discriminatedUnion("kind", [optionalEnterprise.extend({ kind: z.literal("order"), id: Id, ...explanation }).strict(),
  selected.extend({ kind: z.literal("commission"), ...explanation }).strict(), selected.extend({ kind: z.literal("project"), ...explanation }).strict()]);
export const CustomerProjectExplainInput = z.object({ kind: z.literal("customer_project"), shareId: Id,
  expectedProjectRevision: TransportRevision, ...explanation }).strict();
/** 实物读取显式绑定项目修订；旧 cargo 节仍是合同分配，不能据它认定首接或交付。 */
export const ProjectPhysicalCargoInput = z.object({ section: z.enum(["balances", "positions", "reservations", "holds"]),
  expectedProjectRevision: TransportRevision }).strict();
export const ProjectCargoExplainInput = OrderExplainInput.options[2].extend({ physicalCargo: ProjectPhysicalCargoInput.optional() }).strict();
export const ProjectLedgerOrderExplainInput = z.discriminatedUnion("kind", [OrderExplainInput.options[0], OrderExplainInput.options[1], ProjectCargoExplainInput]);
export const CustomerProjectOrderExplainInput = z.discriminatedUnion("kind", [...OrderExplainInput.options, CustomerProjectExplainInput]);
export const ExtendedOrderExplainInput = z.discriminatedUnion("kind", [...ProjectLedgerOrderExplainInput.options, CustomerProjectExplainInput]);
export function orderExplanationInput(customerProject: boolean, projectCargo = false) {
  return projectCargo ? customerProject ? ExtendedOrderExplainInput : ProjectLedgerOrderExplainInput
    : customerProject ? CustomerProjectOrderExplainInput : OrderExplainInput;
}
export const BaseTransportTrackInput = optionalEnterprise.extend({ query: TrackingQuery }).strict();
export const TransportTrackInput = BaseTransportTrackInput.extend({ eta: z.object({ observationId: Id, ...page }).strict().optional() }).strict();
export const CustomerTransportTrackInput = z.object({ kind: z.literal("customer_order"), orderId: Id, query: CustomerTransportQuery }).strict();
export const CustomerTransportTrackingInput = z.union([BaseTransportTrackInput, CustomerTransportTrackInput]);
export const ExtendedTransportTrackInput = z.union([TransportTrackInput, CustomerTransportTrackInput]);
/** 已发布输入只包含当前Task实际装配的来源；原箱货查询保持兼容。 */
export function transportTrackingInput(options: { customer: boolean; eta: boolean }) {
  return options.customer ? options.eta ? ExtendedTransportTrackInput : CustomerTransportTrackingInput : options.eta ? TransportTrackInput : BaseTransportTrackInput;
}
export const TripCapacityCheckInput = selected.extend(page).strict();
export const ResourceCapacityCheckInput = enterprise.extend({ query: CapacityObservationQuery, ...page }).strict();
export const CapacityCheckInput = z.union([TripCapacityCheckInput, ResourceCapacityCheckInput]);
export const DemandDraftInput = SaveDemand;
// 原save的新版本会撤下旧报价并释放原券。R1仅建首稿或编辑现存草稿，修订正式报价沿人工业务入口。
export const QuoteDraftInput = enterprise.extend({ command: z.union([
  SaveQuote.extend({ id: Id }).strict(), SaveQuote.omit({ id: true }).extend({ baseQuoteId: z.null(), expectedRevision: z.literal(0) }).strict()
]) }).strict();
export const PlanProposalInput = z.discriminatedUnion("kind", [enterprise.extend({ kind: z.literal("legacy"), command: SaveTransportPlan }).strict(),
  enterprise.extend({ kind: z.literal("project"), command: SaveProjectPlan }).strict()]);
export const ChangePreviewInput = optionalEnterprise.extend({ command: PreviewTransportChange }).strict();
export const IncidentDraftInput = optionalEnterprise.extend({ command: SaveIncidentDraft }).strict();
export const IncidentSubmitInput = optionalEnterprise.extend({ id: Id, command: SubmitIncidentDraft }).strict();
export const PrepareIncidentSubmitInput = optionalEnterprise.extend({ id: Id, command: SubmitIncidentDraft.omit({ previewHash: true }).strict() }).strict();
export const PolicyPreviewInput = selected.extend({ sample: PolicyLocator }).strict();
export const PolicyDraftInput = enterprise.extend({ command: SavePolicy }).strict();
export const PolicyReadInput = selected.extend({ ...page, section: z.enum(["summary", "simulation", "usage"]).default("summary") }).strict();
export const PolicyPauseInput = selected.extend({ command: PolicyCommand }).strict();
export const DemandSubmitInput = z.object({ id: Id, command: SubmitDemand }).strict();
export const PlanConfirmInput = z.discriminatedUnion("kind", [selected.extend({ kind: z.literal("legacy"), command: ConfirmTransportPlan }).strict(),
  selected.extend({ kind: z.literal("project"), command: ConfirmProjectPlan }).strict()]);
export const CommissionIssueInput = selected.extend({ command: IssueCommission }).strict();
// T28只创建；原DTO中的编辑能力不因复用schema而成为另一工具权限。
export const WaybillCreateInput = enterprise.extend({ command: z.union([
  SaveWaybill.options[0].omit({ id: true }).extend({ expectedRevision: z.literal(0) }).strict(),
  SaveWaybill.options[1].omit({ id: true }).extend({ expectedRevision: z.literal(0) }).strict()
]) }).strict();
export const QuoteIssueInput = selected.extend({ command: ReviewQuote.extend({ decision: z.literal("approve") }).strict() }).strict();
export const QuoteAcceptInput = z.object({ id: Id, command: AcceptQuote }).strict();
// 平台内接受沿原身份/服务端时间；原DTO只接受省略外部签署字段，不能传null或代录值。
export const CommissionAcceptInput = selected.extend({ command: RespondCommission.omit({ signedBy: true, signedAt: true }).extend({ decision: z.literal("accept") }).strict() }).strict();
export const WaybillAssignInput = selected.extend({ command: AssignWaybill }).strict();
export const ChangeSubmitInput = optionalEnterprise.extend({ id: Id, command: SubmitTransportChange }).strict();
export const DeliveryReceiptInput = z.object({ id: Id, command: ConfirmDelivery }).strict();
export const TransportEventInput = selected.extend({ event: z.enum(["depart", "arrive"]), command: TripOccurrence }).strict();
export const TransportEventDraftInput = enterprise.extend({ command: SaveTransportEventDraft }).strict();
export const TransportEventSubmitInput = selected.extend({ command: SubmitTransportEventDraft }).strict();
export const PrepareTransportEventSubmitInput = selected.extend({ command: SubmitTransportEventDraft.omit({ previewHash: true }).strict() }).strict();
export const TransportDraftResult = z.object({ operationId: Id, recordId: Id, revision: z.number().int().min(1), state: z.literal("draft"),
  tenantId: z.string().min(1), enterpriseId: Id.nullable(), receiptReference: z.string().min(1), businessEffect: z.literal("draft_only") }).strict();
export const OrderSummary = z.object({ kind: z.string().min(1), id: Id, revision: z.number().int().min(1), state: z.string().min(1),
  number: z.string().nullable(), enterpriseId: Id.nullable(), projectId: Id.nullable(), mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]).nullable(), sourceUpdatedAt: z.string().datetime().nullable() }).strict();
export const OrderSearchResult = z.object({ rows: z.array(OrderSummary), total: z.number().int().min(0), offset: z.number().int().min(0), limit: z.number().int().min(1),
  scope: z.enum(["customer", "enterprise"]), observed: z.literal("original_core") }).strict();
export const TRANSPORT_TOOL_DEFINITIONS = [
  { task: "MM-T03", code: "multimodal.order.search", version: "1", risk: "R0", input: OrderSearchInput, sideEffect: "none" },
  { task: "MM-T04", code: "multimodal.order.explain", version: "1", risk: "R0", input: OrderExplainInput, sideEffect: "none" },
  { task: "MM-T05", code: "multimodal.transport.track", version: "1", risk: "R0", input: TransportTrackInput, sideEffect: "none" },
  { task: "MM-T06", code: "multimodal.route.compare", version: "1", risk: "R0", input: RouteCompareInput, sideEffect: "none" },
  { task: "MM-T07", code: "multimodal.capacity.check", version: "1", risk: "R0", input: CapacityCheckInput, sideEffect: "none" },
  { task: "MM-T08", code: "multimodal.quote.preview", version: "1", risk: "R0", input: QuotePreviewInput, sideEffect: "none" },
  { task: "MM-T09", code: "multimodal.demand.draft.save", version: "1", risk: "R1", input: DemandDraftInput, sideEffect: "draft_only" },
  { task: "MM-T10", code: "multimodal.quote.draft.save", version: "1", risk: "R1", input: QuoteDraftInput, sideEffect: "draft_only" },
  { task: "MM-T11", code: "multimodal.transport.plan.propose", version: "1", risk: "R1", input: PlanProposalInput, sideEffect: "draft_only" },
  { task: "MM-T12", code: "multimodal.change.preview", version: "1", risk: "R0", input: ChangePreviewInput, sideEffect: "none" },
  { task: "MM-T13", code: "multimodal.exception.draft.save", version: "1", risk: "R1", input: IncidentDraftInput, sideEffect: "draft_only" },
  { task: "MM-T25", code: "multimodal.demand.submit", version: "1", risk: "R2", input: DemandSubmitInput, sideEffect: "original_action" },
  { task: "MM-T26", code: "multimodal.plan.confirm", version: "1", risk: "R2", input: PlanConfirmInput, sideEffect: "original_action" },
  { task: "MM-T27", code: "multimodal.commission.issue", version: "1", risk: "R2", input: CommissionIssueInput, sideEffect: "original_action" },
  { task: "MM-T28", code: "multimodal.waybill.create", version: "1", risk: "R2", input: WaybillCreateInput, sideEffect: "original_action" },
  { task: "MM-T29", code: "multimodal.exception.submit", version: "1", risk: "R2", input: PrepareIncidentSubmitInput, sideEffect: "original_action" },
  { task: "MM-T31", code: "multimodal.quote.issue", version: "1", risk: "R2", input: QuoteIssueInput, sideEffect: "original_action" },
  { task: "MM-T32", code: "multimodal.quote.accept", version: "1", risk: "R2", input: QuoteAcceptInput, sideEffect: "original_action" },
  { task: "MM-T34", code: "multimodal.commission.accept", version: "1", risk: "R2", input: CommissionAcceptInput, sideEffect: "original_action" },
  { task: "MM-T35", code: "multimodal.waybill.assign", version: "1", risk: "R2", input: WaybillAssignInput, sideEffect: "original_action" },
  { task: "MM-T36", code: "multimodal.change.request.submit", version: "1", risk: "R2", input: ChangeSubmitInput, sideEffect: "original_action" },
  { task: "MM-T44", code: "multimodal.automation.policy.preview", version: "1", risk: "R0", input: PolicyPreviewInput, sideEffect: "none" },
  { task: "MM-T45", code: "multimodal.automation.policy.draft.save", version: "1", risk: "R1", input: PolicyDraftInput, sideEffect: "draft_only" },
  { task: "MM-T46", code: "multimodal.automation.status.read", version: "1", risk: "R0", input: PolicyReadInput, sideEffect: "none" },
  { task: "MM-T47", code: "multimodal.automation.pause", version: "1", risk: "R2", input: PolicyPauseInput, sideEffect: "original_action" },
  { task: "MM-T49", code: "multimodal.transport.event.draft.save", version: "1", risk: "R1", input: TransportEventDraftInput, sideEffect: "draft_only" },
  { task: "MM-T50", code: "multimodal.transport.event.submit", version: "1", risk: "R2", input: PrepareTransportEventSubmitInput, sideEffect: "original_action" },
  { task: "MM-T51", code: "multimodal.delivery.receipt.submit", version: "1", risk: "R2", input: DeliveryReceiptInput, sideEffect: "original_action" }
] as const;
export type TransportToolCode = typeof TRANSPORT_TOOL_DEFINITIONS[number]["code"];
export type TransportConfirmedToolCode = Extract<typeof TRANSPORT_TOOL_DEFINITIONS[number], { risk: "R2" }>["code"];
/** 原业务尚缺完整来源或持久草稿，不假装按名称映射到会产生正式事实的现有动作。 */
export const TRANSPORT_TOOL_GAPS = [
  { task: "MM-T06", code: "multimodal.route.compare", reason: "已提供原确认合同的企业只读线路观察；客户公开销售投影、询价前范围、真实费用源及当前Task装配仍待接" },
  { task: "MM-T08", code: "multimodal.quote.preview", reason: "客户需求草稿的公开销售试价及未保存报价的候选优惠原参加者仍缺；企业原询价／报价在明确装配后可纯读" },
  { task: "MM-T14", code: "multimodal.inspection.draft.extract", reason: "获权附件提取、置信与待核草稿来源待接" },
  { task: "MM-T33", code: "multimodal.order.accept", reason: "原企业询价受理不是客户成交后的接单；须核已有受理结果或补正式原动作，不重复受理" },
  { task: "MM-T49", code: "multimodal.transport.event.draft.save", reason: "已有作者草稿与整趟来源服务；真实仓储、HTTP、Task与普通页面注册仍待中心接入" },
  { task: "MM-T50", code: "multimodal.transport.event.submit", reason: "已有原发到及同Native批准参加者；真实Task来源、批准Runner和持久化验收仍待中心" }
] as const;
