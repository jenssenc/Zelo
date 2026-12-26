/** 运输客户页面贡献；宿主注入原client业务适配，沿公共页面寿命、未保存保护和原操作恢复，不创建身份或HTTP客户端。 */
import { ClientError, type ClientAction, type ClientActionField, type ClientContribution, type ClientOperationReference, type ClientRoute, type ClientText } from "@rental-os/platform-client-contracts";
import { DEMAND_DRAFT_LINES, DEMAND_SHARE_SPLIT, ORDER_RECURRING, ORDER_REPEAT_ACTIONS, ORDER_REPEAT_ROUTE } from "@rental-os/multimodal-core/client-orders";
import { orderWithDeliveryEntry } from "./delivery-progress";
export const TRANSPORT_CLIENT_ROUTES = { demands: "transport-demands", demand: "transport-demand", transportDraft: "transport-draft", serviceDraft: "service-draft",
  demandLines: DEMAND_DRAFT_LINES.route, demandShare: DEMAND_SHARE_SPLIT.route,
  quotes: "transport-quotes", quote: "transport-quote", orders: "transport-orders", order: "transport-order", repeatOrder: ORDER_REPEAT_ROUTE, delivery: "service-delivery", recurring: ORDER_RECURRING.route,
  project: "transport-project", projectRoutes: "transport-project-routes", projectConfirm: "transport-project-confirm", projectCoordinator: "transport-project-coordinator",
  addressBooks: "transport-address-books", addressChoices: "transport-address-choices", demandAddresses: "transport-demand-addresses" } as const;
export interface MultimodalTransportClientPort {
  demands: ClientRoute["load"]; demand: ClientRoute["load"]; transportDraft: ClientRoute["load"]; serviceDraft: ClientRoute["load"];
  quotes: ClientRoute["load"]; quote: ClientRoute["load"]; orders: ClientRoute["load"]; order: ClientRoute["load"]; delivery: ClientRoute["load"]; recurring: ClientRoute["load"];
  prepareTransportDraft: ClientAction["prepare"]; prepareServiceDraft: ClientAction["prepare"];
  demandLines: ClientRoute["load"]; prepareDemandLines: ClientAction["prepare"];
  demandShare: ClientRoute["load"]; prepareDemandSplit: ClientAction["prepare"];
  prepareRecurringSave: ClientAction["prepare"]; prepareRecurringActivate: ClientAction["prepare"]; prepareRecurringPause: ClientAction["prepare"];
  prepareRecurringEnd: ClientAction["prepare"]; prepareRecurringGenerate: ClientAction["prepare"];
  repeatOrder: ClientRoute["load"]; prepareRepeatTransport: ClientAction["prepare"]; prepareRepeatService: ClientAction["prepare"];
  prepareSubmitDemand: ClientAction["prepare"]; prepareWithdrawDemand: ClientAction["prepare"]; prepareAcceptQuote: ClientAction["prepare"];
  prepareCustomerSignature: ClientAction["prepare"]; prepareConfirmService: ClientAction["prepare"]; prepareDisputeService: ClientAction["prepare"];
  readReceipt: ClientAction["readReceipt"];
  project: ClientRoute["load"]; projectRoutes: ClientRoute["load"]; projectConfirm: ClientRoute["load"];
  prepareSingleLeadProject: ClientAction["prepare"]; prepareMultiDirectProject: ClientAction["prepare"];
  projectCoordinator: ClientRoute["load"]; prepareProjectCoordinator: ClientAction["prepare"]; prepareRevokeProjectCoordinator: ClientAction["prepare"];
  addressBooks: ClientRoute["load"]; addressChoices: ClientRoute["load"]; demandAddresses: ClientRoute["load"]; prepareDemandAddresses: ClientAction["prepare"];
}
export const text = (zh: string, en: string): ClientText => ({ "zh-CN": zh, "en-US": en });
export const field = (name: string, label: string, english: string, required = true, multiline = false, maxLength = 2000): ClientActionField => ({
  name, label: text(label, english), required, kind: multiline ? "textarea" : "text", maxLength
});
const evidence = field("evidence", "办理依据与说明", "Evidence and explanation", true, true);
const draftLineField = field(DEMAND_DRAFT_LINES.field, "本需求的明细", "Request lines", true, true, DEMAND_DRAFT_LINES.maxLength);
const same = (left: ClientOperationReference, right: ClientOperationReference) => left.coreId === right.coreId && left.routeId === right.routeId && left.actionId === right.actionId
  && left.operationKey === right.operationKey && left.targetId === right.targetId;
export function action(routeId: string, id: string, label: ClientText, fields: readonly ClientActionField[], prepare: ClientAction["prepare"], port: Pick<MultimodalTransportClientPort, "readReceipt">): ClientAction {
  // 同一对象有方向相反的决定。提交结果未知时，不允许从另一动作发起撤回或争议。
  const exclusive = routeId === TRANSPORT_CLIENT_ROUTES.projectConfirm || routeId === TRANSPORT_CLIENT_ROUTES.demand
    || routeId === TRANSPORT_CLIENT_ROUTES.delivery;
  return { id, label, fields, ...(exclusive ? { pendingScope: "route-target" as const } : {}), prepare: async (request, values, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const prepared = await prepare(request, values, scope, lifetime); lifetime.assertCurrent();
    const reference = Object.freeze({ ...prepared.reference });
    if (reference.coreId !== "multimodal" || reference.routeId !== routeId || reference.actionId !== id || !reference.operationKey || !reference.targetId) throw new ClientError("unavailable");
    return { reference, execute: async current => {
      current.assertCurrent(); const result = await prepared.execute(current); current.assertCurrent();
      if (!same(result.reference, reference)) throw new ClientError("unavailable"); return result;
    } };
  }, readReceipt: async (reference, scope, lifetime) => {
    lifetime.assertCurrent(); if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || reference.routeId !== routeId || reference.actionId !== id) throw new ClientError("denied");
    const result = await port.readReceipt(reference, scope, lifetime); lifetime.assertCurrent();
    if (!same(result.reference, reference)) throw new ClientError("unavailable"); return result;
  } };
}
export function route(id: string, label: ClientText, load: ClientRoute["load"], navigation = false, actions: ClientAction[] = []): ClientRoute {
  return { id, label, navigation, searchable: false, actions, load: async (request, scope, lifetime) => {
    lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied");
    const result = await load(request, scope, lifetime); lifetime.assertCurrent(); return result;
  } };
}
const address = (prefix: string, label: string): ClientActionField[] => [field(`${prefix}Mode`, `${label}地址来源（手填／已选，留空沿当前选择）`, `${label} address source (manual/selected, optional)`, false),
  field(`${prefix}Region`, `${label}地区（手填时必填）`, `${label} region (required for manual address)`, false), field(`${prefix}Address`, `${label}详细地址（手填时必填）`, `${label} address (required for manual address)`, false),
  field(`${prefix}ContactName`, `${label}联系人（手填时必填）`, `${label} contact (required for manual address)`, false), field(`${prefix}ContactPhone`, `${label}联系电话（手填时必填）`, `${label} phone (required for manual address)`, false)];
export function transportClientRoutes(port: MultimodalTransportClientPort): ClientContribution["routes"] {
  const ids = TRANSPORT_CLIENT_ROUTES;
  return [
    route(ids.demands, text("我的需求", "My requests"), port.demands, true),
    route(ids.addressBooks, text("选择地址簿", "Choose address book"), port.addressBooks),
    route(ids.addressChoices, text("选择下单地址", "Choose request address"), port.addressChoices),
    route(ids.demandAddresses, text("修改草稿地址", "Edit draft addresses"), port.demandAddresses, false, [
      action(ids.demandAddresses, "save-demand-addresses", text("保存本次草稿地址", "Save draft addresses"), [...address("origin", "发货"), ...address("destination", "收货"), ...address("contact", "服务"), evidence], port.prepareDemandAddresses, port)
    ]),
    route(ids.project, text("运输项目", "Transport project"), port.project),
    route(ids.projectCoordinator, text("项目协调授权", "Project coordination authorization"), port.projectCoordinator, false, [
      action(ids.projectCoordinator, "authorize-project-coordinator", text("授权该企业协调计划与进度", "Authorize plan coordination"), [
        field("validFrom", "授权开始（含时区时间）", "Authorization starts (with timezone)"), field("validUntil", "授权截止（含时区时间）", "Authorization ends (with timezone)"), evidence
      ], port.prepareProjectCoordinator, port),
      action(ids.projectCoordinator, "revoke-project-coordinator", text("撤销项目协调授权", "Revoke project coordination"), [evidence], port.prepareRevokeProjectCoordinator, port)
    ]),
    route(ids.projectRoutes, text("选择公共参考线路", "Choose reference route"), port.projectRoutes),
    route(ids.projectConfirm, text("确认项目模式与范围", "Confirm project mode and scope"), port.projectConfirm, false, [
      action(ids.projectConfirm, "configure-single-lead", text("确认单主承运：一个全程主合同", "Confirm one lead contract"), [
        field("schedule", "逐段时间（每行：出发时间 | 到达时间，均含时区）", "Leg schedule: one start | arrival per line, with timezone", true, true), evidence
      ], port.prepareSingleLeadProject, port),
      action(ids.projectConfirm, "configure-multi-direct", text("确认多直接合同：各段独立签约", "Confirm separate direct contracts"), [
        field("schedule", "逐段时间（每行：出发时间 | 到达时间，均含时区）", "Leg schedule: one start | arrival per line, with timezone", true, true), evidence
      ], port.prepareMultiDirectProject, port)
    ]),
    route(ids.demand, text("需求与询价", "Request and inquiry"), port.demand, false, [
      action(ids.demand, "submit-demand", text("确认向所选企业或平台提交询价", "Confirm inquiry to selected enterprise or intake pool"), [evidence], port.prepareSubmitDemand, port),
      action(ids.demand, "withdraw-demand", text("撤回未成交需求", "Withdraw unaccepted request"), [evidence], port.prepareWithdrawDemand, port)
    ]),
    route(ids.demandLines, text("编辑草稿明细", "Edit draft lines"), port.demandLines, false, [
      action(ids.demandLines, DEMAND_DRAFT_LINES.action, text("保存明细", "Save lines"), [draftLineField, evidence], port.prepareDemandLines, port)
    ]),
    route(ids.demandShare, text("需求份额", "Request share"), port.demandShare, false, [
      action(ids.demandShare, DEMAND_SHARE_SPLIT.action, text("拆分份额", "Split share"),
        [field(DEMAND_SHARE_SPLIT.field, "逐行分配", "Allocate by line", true, true, DEMAND_SHARE_SPLIT.maxLength), evidence], port.prepareDemandSplit, port)
    ]),
    route(ids.transportDraft, text("运输需求草稿", "Transport request draft"), port.transportDraft, false, [action(ids.transportDraft, "save-transport-draft", text("保存需求草稿", "Save request draft"), [
      draftLineField,
      ...address("origin", "发货"), ...address("destination", "收货"), field("readyFrom", "备货开始（含时区时间）", "Cargo ready from (with timezone)"), field("readyUntil", "备货截止（含时区时间）", "Cargo ready until (with timezone)"),
      field("requestedArrivalAt", "要求到达（含时区时间）", "Requested arrival (with timezone)"), evidence
    ], port.prepareTransportDraft, port)]),
    route(ids.serviceDraft, text("独立服务需求草稿", "Service request draft"), port.serviceDraft, false, [action(ids.serviceDraft, "save-service-draft", text("保存服务草稿", "Save service draft"), [
      draftLineField,
      ...address("contact", "服务"), field("serviceFrom", "服务开始（含时区时间）", "Service starts (with timezone)"), field("serviceUntil", "服务截止（含时区时间）", "Service ends (with timezone)"), evidence
    ], port.prepareServiceDraft, port)]),
    route(ids.quotes, text("我的报价", "My quotations"), port.quotes, true),
    route(ids.quote, text("核对销售报价", "Review quotation"), port.quote, false, [action(ids.quote, "accept-quote", text("确认接受本版本报价", "Accept this quotation version"), [evidence], port.prepareAcceptQuote, port)]),
    route(ids.orders, text("我的合同订单", "My contract orders"), port.orders, true),
    route(ids.order, text("合同与履行", "Contract and fulfillment"), orderWithDeliveryEntry(port.order), false, [action(ids.order, "register-customer-signature", text("登记已有客户签署", "Register customer signature evidence"), [
      field("signedBy", "真实签署人", "Signatory"), field("signedAt", "真实签署时间（含时区）", "Signed at (with timezone)"), field("method", "凭证方式（纸签／外部电子签）", "Evidence method (paper/external electronic)"), evidence
    ], port.prepareCustomerSignature, port)]),
    route(ids.repeatOrder, text("复制为新需求", "Copy as new request"), port.repeatOrder, false, [
      action(ids.repeatOrder, ORDER_REPEAT_ACTIONS.transport, text("保存新运输需求草稿", "Save new transport draft"), [
        field("readyFrom", "新备货开始（含时区时间）", "New ready time (with timezone)"),
        field("readyUntil", "新备货截止（含时区时间）", "New pickup deadline (with timezone)"),
        field("requestedArrivalAt", "新要求到达（含时区时间）", "New requested arrival (with timezone)"), evidence
      ], port.prepareRepeatTransport, port),
      action(ids.repeatOrder, ORDER_REPEAT_ACTIONS.service, text("保存新独立服务草稿", "Save new service draft"), [
        field("serviceFrom", "新服务开始（含时区时间）", "New service start (with timezone)"),
        field("serviceUntil", "新服务截止（含时区时间）", "New service end (with timezone)"), evidence
      ], port.prepareRepeatService, port)
    ]),
    route(ids.delivery, text("核对独立服务回执", "Review service delivery"), port.delivery, false, [
      action(ids.delivery, "confirm-service", text("确认本次服务完成量", "Confirm delivered services"), [evidence], port.prepareConfirmService, port),
      action(ids.delivery, "dispute-service", text("对本次服务提出争议", "Dispute delivered services"), [evidence], port.prepareDisputeService, port)
    ]),
    route(ids.recurring, text("周期需求模板", "Recurring requests"), port.recurring, true, [
      action(ids.recurring, ORDER_RECURRING.save, text("保存周期模板", "Save recurring template"), [
        field("title", "模板名称（新建必填）", "Template name (required for new templates)", false, false, 160),
        field("cycle", "周期：每日／每周／每月（新建必填）", "Cycle: daily, weekly or monthly (required for new templates)", false, false, 8),
        field("batchCount", "计划批数（新建必填）", "Number of batches (required for new templates)", false, false, 4),
        field(ORDER_RECURRING.defaults, "参考时间和每批数量", "Default window and quantities", false, true, ORDER_RECURRING.maxLength), evidence
      ], port.prepareRecurringSave, port),
      action(ids.recurring, ORDER_RECURRING.activate, text("启用模板", "Activate template"), [evidence], port.prepareRecurringActivate, port),
      action(ids.recurring, ORDER_RECURRING.pause, text("暂停生成草稿", "Pause generation"), [evidence], port.prepareRecurringPause, port),
      action(ids.recurring, ORDER_RECURRING.end, text("结束模板", "End template"), [evidence], port.prepareRecurringEnd, port),
      action(ids.recurring, ORDER_RECURRING.generate, text("批量生成需求草稿", "Generate request drafts"), [
        field(ORDER_RECURRING.batches, "选择批次并确认每批时间、数量", "Batches, windows and quantities", true, true, ORDER_RECURRING.maxLength), evidence
      ], port.prepareRecurringGenerate, port)
    ])
  ];
}
