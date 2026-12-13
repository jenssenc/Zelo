/** 运输客户页面贡献；宿主注入原client业务适配，沿公共页面寿命、未保存保护和原操作恢复，不创建身份或HTTP客户端。 */
import { ClientError, type ClientAction, type ClientActionField, type ClientContribution, type ClientOperationReference, type ClientRoute, type ClientText } from "@rental-os/platform-client-contracts";
import { DEMAND_DRAFT_LINES } from "@rental-os/multimodal-core/client-orders";
import { orderWithDeliveryEntry } from "./delivery-progress";
export const TRANSPORT_CLIENT_ROUTES = { demands: "transport-demands", demand: "transport-demand", demandLines: DEMAND_DRAFT_LINES.route, transportDraft: "transport-draft", serviceDraft: "service-draft",
  quotes: "transport-quotes", quote: "transport-quote", orders: "transport-orders", order: "transport-order", delivery: "service-delivery", recurring: "transport-recurring",
  project: "transport-project", projectRoutes: "transport-project-routes", projectConfirm: "transport-project-confirm", projectCoordinator: "transport-project-coordinator",
  addressBooks: "transport-address-books", addressChoices: "transport-address-choices", demandAddresses: "transport-demand-addresses" } as const;
export interface MultimodalTransportClientPort {
  demands: ClientRoute["load"]; demand: ClientRoute["load"]; transportDraft: ClientRoute["load"]; serviceDraft: ClientRoute["load"];
  quotes: ClientRoute["load"]; quote: ClientRoute["load"]; orders: ClientRoute["load"]; order: ClientRoute["load"]; delivery: ClientRoute["load"]; recurring: ClientRoute["load"];
  demandLines: ClientRoute["load"]; prepareDemandLines: ClientAction["prepare"];
  prepareTransportDraft: ClientAction["prepare"]; prepareServiceDraft: ClientAction["prepare"];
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
const draftLines = field(DEMAND_DRAFT_LINES.field, "需求明细", "Request items", false, true, DEMAND_DRAFT_LINES.maxLength);
const evidence = field("evidence", "办理依据与说明", "Evidence and explanation", true, true);
const same = (left: ClientOperationReference, right: ClientOperationReference) => left.coreId === right.coreId && left.routeId === right.routeId && left.actionId === right.actionId
  && left.operationKey === right.operationKey && left.targetId === right.targetId;
export function action(routeId: string, id: string, label: ClientText, fields: readonly ClientActionField[], prepare: ClientAction["prepare"], port: Pick<MultimodalTransportClientPort, "readReceipt">): ClientAction {
  return { id, label, fields, ...(routeId === TRANSPORT_CLIENT_ROUTES.projectConfirm ? { pendingScope: "route-target" as const } : {}), prepare: async (request, values, scope, lifetime) => {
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
    route(ids.demandLines, text("编辑需求明细", "Edit request items"), port.demandLines, false, [
      action(ids.demandLines, DEMAND_DRAFT_LINES.action, text("保存需求明细", "Save request items"), [draftLines, evidence], port.prepareDemandLines, port),
    ]),
    route(ids.transportDraft, text("运输需求草稿", "Transport request draft"), port.transportDraft, false, [action(ids.transportDraft, "save-transport-draft", text("保存需求草稿", "Save request draft"), [
      draftLines,
      field("cargoTitle", "货物名称", "Cargo name"), field("cargoCategory", "货物类别", "Cargo category"), field("quantity", "数量", "Quantity"), field("unit", "单位（吨／千克／立方米／件／箱／车）", "Unit (tonne/kg/m3/piece/container/vehicle)"),
      field("declaredValue", "申报价值（元，可留空待核）", "Declared value (CNY, optional)", false), field("cargoSaleValue", "货物售价（元，可留空）", "Cargo sale value (CNY, optional)", false),
      ...address("origin", "发货"), ...address("destination", "收货"), field("readyFrom", "备货开始（含时区时间）", "Cargo ready from (with timezone)"), field("readyUntil", "备货截止（含时区时间）", "Cargo ready until (with timezone)"),
      field("requestedArrivalAt", "要求到达（含时区时间）", "Requested arrival (with timezone)"), field("dangerousGoods", "危险品（是／否／待核）", "Dangerous goods (yes/no/unknown)"),
      field("coldChain", "冷链（是／否／待核）", "Cold chain (yes/no/unknown)"), field("oversize", "超限（是／否／待核）", "Oversize (yes/no/unknown)"), field("specialRequirements", "特殊要求", "Special requirements", false, true), evidence
    ], port.prepareTransportDraft, port)]),
    route(ids.serviceDraft, text("独立服务需求草稿", "Service request draft"), port.serviceDraft, false, [action(ids.serviceDraft, "save-service-draft", text("保存服务草稿", "Save service draft"), [
      draftLines,
      field("serviceTitle", "服务名称", "Service name"), field("serviceCategory", "服务类型（保险服务／报关／仓储／装卸／其他）", "Service type (insurance/customs/storage/handling/other)"),
      field("quantity", "服务数量", "Quantity"), field("unit", "计量单位", "Unit"), field("description", "服务要求", "Service requirements", true, true), field("completionCondition", "完成条件", "Completion conditions", true, true),
      ...address("contact", "服务"), field("serviceFrom", "服务开始（含时区时间）", "Service starts (with timezone)"), field("serviceUntil", "服务截止（含时区时间）", "Service ends (with timezone)"), evidence
    ], port.prepareServiceDraft, port)]),
    route(ids.quotes, text("我的报价", "My quotations"), port.quotes, true),
    route(ids.quote, text("核对销售报价", "Review quotation"), port.quote, false, [action(ids.quote, "accept-quote", text("确认接受本版本报价", "Accept this quotation version"), [evidence], port.prepareAcceptQuote, port)]),
    route(ids.orders, text("我的合同订单", "My contract orders"), port.orders, true),
    route(ids.order, text("合同与履行", "Contract and fulfillment"), orderWithDeliveryEntry(port.order), false, [action(ids.order, "register-customer-signature", text("登记已有客户签署", "Register customer signature evidence"), [
      field("signedBy", "真实签署人", "Signatory"), field("signedAt", "真实签署时间（含时区）", "Signed at (with timezone)"), field("method", "凭证方式（纸签／外部电子签）", "Evidence method (paper/external electronic)"), evidence
    ], port.prepareCustomerSignature, port)]),
    route(ids.delivery, text("核对独立服务回执", "Review service delivery"), port.delivery, false, [
      action(ids.delivery, "confirm-service", text("确认本次服务完成量", "Confirm delivered services"), [evidence], port.prepareConfirmService, port),
      action(ids.delivery, "dispute-service", text("对本次服务提出争议", "Dispute delivered services"), [evidence], port.prepareDisputeService, port)
    ]),
    route(ids.recurring, text("周期需求模板", "Recurring requests"), port.recurring)
  ];
}
