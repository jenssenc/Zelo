import { CARRIER_PERMISSIONS } from "./integrations/carriers/contracts";
import { PAYMENT_INTEGRATION_PERMISSIONS } from "./integrations/payments/contracts";
import { PUBLISHING_PERMISSIONS } from "./communications/publishing/contracts";
import { PORTAL_PERMISSIONS } from "./portal/contracts";
import { SETTLEMENT_PERMISSIONS } from "./settlements/contracts";
import { INVOICE_PERMISSIONS } from "./invoices/contracts";
import { REPORTING_PERMISSIONS } from "./reporting/contracts";
import { MULTIMODAL_SUBDOMAIN_ASSETS, MULTIMODAL_SUBDOMAIN_PERMISSIONS } from "./subdomains/registry";
/** 仅声明已实现入口；打包方注入固定Git来源，不声明客户/Agent执行能力已接通。 */
import { CoreManifestSchema, type CoreManifest } from "@rental-os/core-contracts";
import { MULTIMODAL_CORE_ID, MULTIMODAL_CORE_VERSION, MULTIMODAL_DATA_VERSION, MULTIMODAL_DATA_READABLE } from "./contracts";
import { MULTIMODAL_MIGRATIONS } from "./migrations";
export { MULTIMODAL_MIGRATION, MULTIMODAL_MIGRATIONS } from "./migrations";
const transportAgentModules = ["ai/transport/contracts","ai/transport/contribution","ai/transport/delivery-submission","ai/transport/event-submission","ai/transport/incident-submission","ai/transport/index","ai/transport/inspection-contracts","ai/transport/inspection-document-authority","ai/transport/inspection-drafts","ai/transport/navigation","ai/transport/ports","ai/transport/schema","ai/transport/service","optimization/capacity-contracts","optimization/capacity-service","optimization/contracts","optimization/eta-contracts","optimization/eta-observe","optimization/eta-ports","optimization/eta-prepare","optimization/eta-service","optimization/eta-source","optimization/forecast-contracts","optimization/forecast-demand-source","optimization/forecast-ports","optimization/forecast-scope","optimization/forecast-source-access","optimization/forecast-source-ports","optimization/forecast-source-utils","optimization/observe","optimization/policy-contracts","optimization/policy-intervention-contracts","optimization/policy-interventions","optimization/policy-ports","optimization/policy-rules","optimization/policy-service","optimization/ports","optimization/route-contracts","optimization/route-leg","optimization/route-observe","optimization/route-ports","optimization/route-preference-contracts","optimization/route-preference-ports","optimization/route-ranking","optimization/route-service","optimization/route-sources","optimization/rules","optimization/service","ai/transport/customer-project","ai/transport/quote-preview","ai/transport/project-cargo","ai/transport/commission-acceptance","ai/transport/quote-issuance","ai/transport/waybill-assignment","ai/transport/change-submission","ai/transport/demand-submission","ai/transport/plan-confirmation","ai/transport/commission-issuance","ai/transport/waybill-creation","ai/transport/quote-acceptance","ai/transport/policy-pause","ai/transport/task-tools","ai/transport/task-plan","ai/transport/task-draft-evidence","ai/transport/task-runner","ai/transport/draft-receipts","operator-transport-native"];
const subdomainModules = ["contracts", "http", "http-runtime", "registry", "service-openapi", "services", "invoice-split-communications"].map(name => `subdomains/${name}`);
const carrierLogisticsModules = ["authority", "closure", "closure-contracts", "command-closure", "command-contracts", "command-reads", "contracts", "differences", "http", "index", "intake", "management", "module", "postgres", "nest", "outbound-closure", "outbound-contracts", "outbound-evidence", "outbound-original-assembly", "outbound-original-context", "outbound-original-dispatch", "outbound-original-phase-load", "outbound-original-readers", "outbound-original-resolvers", "outbound-reads", "participants", "ports", "projections", "queries", "railway-result-relations", "reads", "record-access", "records", "results", "services", "source", "support-closure", "support-creation", "support-creation-lookup", "support-participants", "support-sources", "tracking", "webhook-commission-successor-evidence", "webhook-repair-locator", "webhook-repair-operation", "webhook-support-access", "webhook-support-closure", "webhook-support-comparison", "webhook-support-evidence"].map(name => `integrations/carrier-logistics/${name}`);
const carrierOutboundModules = ["assembly", "basis", "contracts", "event-original", "index", "postgres", "original-domain", "ports", "reader", "receipts", "relations", "requests", "service"].map(name => `integrations/carrier-outbound-results/${name}`);
const carrierModules = ["carrier-management", "integrations/carriers/authority", "integrations/carriers/contracts", "integrations/carriers/domain", "integrations/carriers/events", "integrations/carriers/exchange", "integrations/carriers/http", "integrations/carriers/index", "integrations/carriers/postgres", "integrations/carriers/outbound", "integrations/carriers/participants", "integrations/carriers/ports", "integrations/carriers/rules", "integrations/carriers/service", "integrations/carrier-sources/contracts", "integrations/carrier-sources/http", "integrations/carrier-sources/identity", "integrations/carrier-sources/index", "integrations/carrier-sources/management", "integrations/carrier-sources/objects", "integrations/carrier-sources/ports", "integrations/carrier-sources/queries", "integrations/carrier-sources/results", "integrations/carrier-sources/source", "integrations/carrier-sources/switching"];
const paymentIntegrationModules = ["integrations/payments/callbacks", "integrations/payments/configuration", "integrations/payments/contracts", "integrations/payments/dispatch", "integrations/payments/http", "integrations/payments/index", "integrations/payments/postgres", "integrations/payments/observations", "integrations/payments/participants", "integrations/payments/ports", "integrations/payments/rules", "integrations/payments/service", "integrations/payments/sources", "integrations/payments/transport", "integrations/merchant-verification/binding", "integrations/merchant-verification/configuration", "integrations/merchant-verification/contracts", "integrations/merchant-verification/files", "integrations/merchant-verification/http", "integrations/merchant-verification/identity", "integrations/merchant-verification/index", "integrations/merchant-verification/postgres", "integrations/merchant-verification/payments", "integrations/merchant-verification/ports", "integrations/merchant-verification/rules", "integrations/merchant-verification/service"];
const attachmentModules = ["media", "media-http", "contracts", "ports", "shared", "merchant", "finance", "portal", "authority", "application", "ledger", "cleanup", "participants", "index", "http", "client", "client-routes", "browser"].map(name => `attachments/${name}`);
const portalModules = ["channel", "client", "community", "content", "contracts", "cooperation", "http", "http-contracts", "index", "postgres", "ports", "public", "public-handler-contracts", "public-media-source", "public-tracking", "runtime", "service"].map(name => `portal/${name}`);
const profileModules = ["client", "contracts", "http", "index", "postgres", "openapi", "platform", "ports", "rules", "service"].map(name => `customer-profile/${name}`);
const transportModules = ["contracts", "ports", "service", "postgres", "http", "index"].map(name => `transport-resources/${name}`);
const billingModules = ["contract-line-pricing", "contracts", "ports", "service", "postgres", "http", "index", "receipts", "calculation", "decimal", "retirement", "openapi"].map(name => `billing/${name}`);
const safetyModules = ["contracts", "material-contracts", "material-document-contracts", "material-preparation-contracts", "ports", "service", "postgres", "http", "index", "rules", "readiness"].map(name => `resource-safety/${name}`);
const supportDraftModules = ["contracts", "consumers", "ports", "service", "rules", "http", "postgres", "index"].map(name => `communications/support-drafts/${name}`);
const customerCommunicationModules = ["contracts", "service", "sources", "http", "client-common", "client-inbox", "client-support", "client", "index"].map(name => `communications/customer/${name}`);
const communicationModules = ["contracts", "ports", "service", "postgres", "http", "events", "event-declarations", "railway-events", "platform", "index"].map(name => `communications/${name}`);
const smsDeliveryModules = ["sources", "contracts", "ports", "service", "rules", "postgres", "platform", "http", "index", "operations", "services", "storage"].map(name => `communications/delivery/${name}`);
const benefitsModules = ["contracts", "ports", "service", "postgres", "http", "index", "receipts", "context", "transactions", "calculation", "contract-reduction", "measured-allocation-contracts", "measured-allocation", "order-snapshot", "openapi", "client", "customer-contracts", "order-sources", "read-authority", "return-allocation", "trunk-failure-source"].map(name => `benefits/${name}`);
const ordersModules = ["contracts", "ports", "service", "postgres", "http", "index", "rules", "context", "demands", "quotes", "fulfillment", "recurring", "sources", "projections", "openapi", "client", "address-client", "address-contracts", "address-openapi", "address-selection", "addresses", "project-client", "project-directory-contracts", "project-coordination", "project-coordination-rules", "project-coordination-receipts", "contract-adjustment-contracts", "contract-obligations", "measurement-tolerance-contracts", "measurement-tolerances", "trunk-formation-contracts", "trunk-formation", "project-postgres", "project-rules", "projects", "contract-adjustments", "project-contract-release", "quote-retirement", "customer-transport/contracts", "customer-transport/service", "customer-transport/http", "customer-transport/client", "customer-transport/agent-artifact", "customer-transport/project-progress", "customer-transport/project-progress-http", "customer-transport/project-progress-contracts", "customer-transport/project-progress-client", "customer-transport/task-contracts", "customer-transport/task-tracking", "customer-transport/task-client", "customer-transport/agent", "customer-transport/agent-plan", "customer-transport/agent-runner", "customer-transport/agent-entry", "customer-transport/project-explain-contracts", "customer-transport/project-explain-source"].map(name => `orders/${name}`);
const planModules = ["contracts", "ports", "service", "postgres", "http", "index", "rules", "context", "plans", "cargo", "commissions", "execution", "projections", "openapi", "project-allocation", "project-cargo", "project-commission", "project-context", "project-continuation", "project-contracts", "project-execution-contracts", "project-execution-scope", "project-execution", "project-handover-contracts", "project-handover", "project-http", "project-postgres", "project-plans", "project-ports", "project-preparation", "project-rules", "project-service", "reverse-cargo", "reverse-execution-contracts", "reverse-execution-scope", "reverse-execution", "reverse-plans", "reverse-commissions", "reverse-commission-custody-contracts", "reverse-commission-custody", "reverse-plan-basis", "contract-reverse-custody"].map(name => `transport-plans/${name}`);
const waybillModules = ["contracts", "ports", "service", "postgres", "http", "index", "rules", "context", "lifecycle", "trips", "resources", "documents", "facts", "commission-custody-facts", "booking-contracts", "booking-contract-source", "booking-http", "bookings", "client-bookings", "unloaded-cargo", "openapi"].map(name => `waybills/${name}`);
const handoverModules = ["execution-contracts", "material-preparation-contracts", "reverse-ledger", "container-contracts", "container-rules", "context", "contracts", "departure", "handover", "http", "index", "ledger", "postgres", "openapi", "ports", "quality", "service", "station-contracts", "station-http", "station-rules", "station-safety", "station-tasks", "stations", "reverse-station-continuation"].map(name => `handovers/${name}`);
const containerModules = ["client", "context", "contracts", "custody", "facts", "http", "index", "loading", "postgres", "packing", "ports", "registry", "service", "tracking"].map(name => `handovers/containers/${name}`);
const paymentModules = ["closeout", "observations", "binding", "allocations", "client", "contracts", "funding", "http", "integration", "list-scope", "postgres", "ports", "read-authority", "rules", "service"].map(name => `settlements/payment-orders/${name}`);
const settlementsModules = ["claim-finance/authority", "claim-finance/index", "order-charge-pricing", "charge-quantity-changes", "closeout-reduction-review", "charge-history", "statement-amounts", "closeout-costs", "closeout-obligations", "closeout-details/index", "closeout-details/invoices", "closeout-details/ports", "closeout-details/service-contract", "closeout-details/service", "closeout-details/transport", "delegated-closure/index", "delegated-closure/ports", "delegated-closure/refunds", "delegated-closure/service", "closeout-refunds/ports", "closeout-refunds/postgres", "closeout-refunds/service", "closeout-cost-bases/ports", "closeout-cost-bases/postgres", "closeout-cost-bases/service", "closeout-claims/ports", "closeout-claims/service", "list-scope/contracts", "list-scope/service", "list-scope/postgres", "read-authority/index", "receipt-authority/index", "charge-import/contracts", "charge-import/service", "charge-import/http", "charge-import/index", "customer-source", "charges", "client", "client-shared", "closeout", "context", "contracts", "customer", "customer-contracts", "customer-http", "http", "index", "ledger", "money", "postgres", "openapi", "payments", "ports", "receipt-contracts", "receipts", "reconciliation", "service", "service-performance", "service-fulfillment", "statements"].map(name => `settlements/${name}`);
const invoicesModules = ["external-import/contracts", "external-import/http", "external-import/index", "external-import/preparation", "external-import/service", "read-authority", "list-scope", "submissions", "submission-contracts", "customer-maintenance-http", "basis", "basis-scope", "client", "context", "contracts", "corrected-match", "corrections", "customer", "customer-contracts", "customer-http", "documents", "http", "index", "ledger", "matching", "postgres", "ports", "receipts", "registry", "requests", "service", "transcriptions"].map(name => `invoices/${name}`);
const publishingParticipantModules = ["contracts", "ports", "service", "events", "client", "consumers", "http", "index", "postgres", "portal", "approval", "approved-call", "notice-recipients"].map(name => `communications/publishing/${name}`);
const reportingModules = ["freight-publications", "transport-facts", "trip-capacity", "trip-performance", "statistics-scope", "granularity", "subscriptions", "aggregates", "contracts", "finance", "governance", "http", "index", "postgres", "ports", "receipts", "references", "rules", "service", "sources", "time-window"].map(name => `reporting/${name}`);
const operationsModules = ["access", "contracts", "enterprise-directory", "finance", "http", "index", "service"].map(name => `reporting/operations/${name}`);
const operationsCaseModules = ["contracts", "http", "index", "postgres", "ports", "receipts", "service"].map(name => `reporting/operations-cases/${name}`);
const governanceModules = ["contracts", "ports", "authority", "participant", "reports", "index"].map(name => `communications/governance-intake/${name}`);
const checkpointExtensionModules = [
  ...["forecast-bookings", "forecast-capacity-source", "forecast-numbers", "forecast-outcome", "forecast-postgres",
    "forecast-railway", "forecast-rules", "forecast-service", "forecast-source-postgres", "forecast-sources",
    "policy-intervention-postgres", "policy-operations", "policy-postgres", "postgres", "route-plan-contracts", "route-plan-ports",
    "route-plan-postgres", "route-plan-prepare", "route-plan-service", "route-postgres", "route-preference-postgres",
    "route-preference-service", "route-procurement", "services"].map(name => `optimization/${name}`),
  "communications/customer/evaluation-client", "communications/customer/evaluation-contracts",
  "communications/customer/evaluation-ports", "communications/customer/evaluation-postgres", "communications/customer/evaluation-source",
  "customer-profile/closure-impact", "customer-profile/transfer-reference",
  "customer-verification/client", "customer-verification/contracts", "customer-verification/postgres", "customer-verification/service",
  "employee-applications/contracts", "employee-applications/member-change", "employee-applications/postgres", "employee-handoffs/station-contracts",
  "enterprise-organization/contracts", "enterprise-organization/postgres", "enterprise-organization/service",
  "handovers/container-usage/contracts", "handovers/container-usage/customer-contracts", "handovers/container-usage/ports", "handovers/container-usage/postgres",
  "handovers/delivered-unpacking/contracts", "handovers/delivered-unpacking/ports", "handovers/delivered-unpacking/postgres",
  "handovers/whole-box-contracts", "handovers/whole-box-transfer",
  "invoices/reissue", "orders/recurring-client",
  "portal/account-applications/applicant", "portal/account-applications/contracts",
  "portal/account-applications/customer-accounts", "portal/account-applications/customer-contracts",
  "portal/account-applications/http", "portal/account-applications/link-client",
  "portal/account-applications/link-contracts", "portal/account-applications/link-store",
  "portal/account-applications/member-links", "portal/account-applications/opening",
  "portal/account-applications/organization-client", "portal/account-applications/organization-contracts",
  "portal/account-applications/organization-members", "portal/account-applications/postgres",
  "portal/account-applications/registration", "portal/account-applications/service", "portal/account-applications/services",
  "reporting/financial-pages", "reporting/financial-references", "reporting/period-review", "reporting/receivables", "reporting/route-adoptions", "reporting/list-scope", "reporting/receipt-contracts",
  "reporting/history", "reporting/station-activity", "reporting/reply-work", "reporting/supervision-events",
  "reporting/supervision-submissions/contracts", "reporting/supervision-submissions/ports", "reporting/supervision-submissions/postgres",
  "settlements/charge-due", "settlements/cost-periods/contracts", "settlements/cost-periods/integrity",
  "settlements/cost-periods/operations", "settlements/cost-periods/ports", "settlements/cost-periods/postgres", "settlements/cost-periods/reporting",
  "waybills/box-capacity-source", "waybills/box-capacity"
];
const checkpointExtensionAdminAssets = [
  "admin/customer-applications.tsx", "admin/invoices/payable-trace.tsx", "admin/member-stations.tsx",
  "admin/reporting/period-import.ts", "admin/reporting/period-history.tsx", "admin/reporting/financial-dashboard.tsx",
  "admin/reporting/station-activity.tsx", "admin/reporting/operations-records.tsx",
  "admin/reporting/operations-assignees.tsx", "admin/reporting/reply-work.tsx", "admin/reporting/reply-correction.tsx",
  "admin/settlements/allocation-correction.tsx", "admin/settlements/cost-periods.tsx",
  "admin/settlements/deductible-evidence.tsx", "admin/settlements/movement-select.tsx", "admin/settlements/movement-verification.tsx",
  "admin/settlements/payment-charge.tsx", "admin/settlements/payment-movement.tsx", "admin/settlements/payment-receipt.tsx",
  "admin/settlements/payment-statement.tsx", "admin/settlements/revenue-reversal.tsx", "admin/settlements/statement-review.tsx",
  "admin/settlements/statement-select.tsx", "admin/settlements/statement-selection.ts", "admin/staff-names.ts",
  "admin/waybills/packed-box-source.ts"
];
const financePermissionNames: Record<string, string> = {
  "settlements:read": "读取获权费用收付与结单", "settlements:prepare": "准备原业务费用", "settlements:confirm": "确认原费用及调整", "settlements:money": "登记并核实真实收付款",
  "settlements:allocate": "按原款项办理核销", "settlements:refund": "办理经核实的原退款", "settlements:reconcile": "办理本企业对账", "settlements:revenue": "按履约依据确认收入",
  "settlements:cost": "分摊真实直接成本", "settlements:close": "保存结单与确认财务结清", "settlements:self": "客户办理本人受权账务",
  "invoices:read": "读取获权票据及开票依据", "invoices:prepare": "准备开票与红冲申请", "invoices:review": "人工核实开票依据及审核申请", "invoices:register": "登记真实外部税票",
  "invoices:match": "匹配原票费用及更正录入", "invoices:tax-facts": "登记经核实的税务事实", "invoices:self": "客户办理本人受权开票申请",
  "reporting:read": "读取获权经营财务报告", "reporting:period": "登记期间经营财务事实", "reporting:reports": "保存原期间报告", "reporting:supervision-note": "政府办理监管说明",
  "reporting:supervision-reply": "企业答复本方监管说明", "reporting:performance-configure": "配置本企业绩效权重版本", "reporting:performance-confirm": "确认绩效奖励与改进依据"
};
export function createMultimodalManifest(source: CoreManifest["source"]): CoreManifest {
  return CoreManifestSchema.parse({ manifestVersion: 1, id: MULTIMODAL_CORE_ID, version: MULTIMODAL_CORE_VERSION,
    name: "多式联运", description: "市级多式联运平台的企业入驻、运输与财务业务Core", author: "Zelo contributors", source, license: "MIT",
    compatibility: { platform: { minInclusive: "0.3.0", maxExclusive: "0.4.0" }, contract: { minInclusive: "0.1.1", maxExclusive: "0.2.0" } },
    runtime: { node: { minInclusive: "22.12.0", maxExclusive: "25.0.0" } },
    entries: { server: "dist/index.js", admin: "admin/index.tsx", openapi: "openapi.json" },
    permissions: [
      ...MULTIMODAL_SUBDOMAIN_PERMISSIONS,
      ...CARRIER_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: ({ read: "读取获权承运商连接及原结果", manage: "维护本企业承运商连接和映射", operate: "核验启停及切换本企业接口主办" } as Record<string, string>)[action] }; }),
      ...PAYMENT_INTEGRATION_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: ({ read: "读取获权企业商户与原号", manage: "维护企业商户核验和绑定草稿", verify: "人工核验及启停本企业商户", recover: "申请查询本企业原支付结果" } as Record<string, string>)[action] }; }),
      ...PUBLISHING_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: ({ read: "读取获权通知草稿", manage: "准备有限受众通知", publish: "审核并人工确认原通知", public: "办理公共通知发布" } as Record<string, string>)[action] }; }),
      ...PORTAL_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: ({ "portal:read": "读取获权官网管理资料", "portal:manage": "维护公共内容草稿与分类", "portal:review": "审核内容发布版本", "portal:publish": "发布撤回归档已审内容", "portal-enterprise:manage": "维护本企业展示与服务", "portal-moderation:manage": "办理评论审核及举报", "portal-cooperation:manage": "受理合作与实施反馈", "portal:self": "客户办理本人内容评论与合作" } as Record<string, string>)[permission] }; }),
      { resource: "addresses", action: "read", name: "读取当前获权地址簿" }, { resource: "addresses", action: "manage", name: "维护当前获权地址簿" },
      { resource: "profile", action: "read", name: "读取本人原账户资料" }, { resource: "profile", action: "manage", name: "申请修改本人允许字段" },
      ...SETTLEMENT_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: financePermissionNames[permission] }; }),
      ...INVOICE_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: financePermissionNames[permission] }; }),
      ...REPORTING_PERMISSIONS.map(permission => { const [resource, action] = permission.split(":"); return { resource, action, name: financePermissionNames[permission] }; }),

      ...[{ resource: "parties", name: "客户与承运商" }, { resource: "qualifications", name: "主体资格" },
        { resource: "accounts", name: "主体账户" }, { resource: "customer-members", name: "客户成员" }].flatMap(({ resource, name }) => [
          { resource, action: "read", name: `读取获权${name}` }, { resource, action: "manage", name: `办理本企业${name}` }]),
      { resource: "enterprise", action: "read", name: "读取本人及获权企业入驻资料" },
      { resource: "enterprise", action: "submit", name: "提交企业入驻资料" },
      { resource: "members", action: "read", name: "读取获权企业成员关系" },
      { resource: "members", action: "manage", name: "企业管理员办理本企业成员关系" },
      { resource: "operations", action: "read", name: "核对本人受权原操作结果" },
      { resource: "platform-operations", action: "read", name: "独立运营读取本平台业务与治理材料" },
      ...[{ action: "read", name: "读取获权企业询价报价与合同" }, { action: "manage", name: "办理本企业询价报价与合同" },
        { action: "review", name: "审核本企业报价版本" }, { action: "self", name: "客户办理本人需求及合同" }].map(value => ({ resource: "orders", ...value })),
      { resource: "inquiries", action: "assign", name: "平台按真实需求份额分派询价企业" },
      ...[{ action: "read", name: "读取获权运输计划及双边委托" }, { action: "manage", name: "办理本企业计划及货物位置" },
        { action: "confirm", name: "确认本企业运输计划及发出委托" }].map(value => ({ resource: "plans", ...value })),
      { resource: "commissions", action: "respond", name: "受托企业答复原双边承运委托" },
      ...[{ action: "read", name: "读取获权运单及趟次原资料" }, { action: "manage", name: "办理本企业运单分派及预订" },
        { action: "execute", name: "办理真实装载发运和承运原单" }, { action: "self", name: "客户办理本人班期预订" }].map(value => ({ resource: "waybills", ...value })),
      { resource: "transport", action: "read", name: "读取获权线路资源及班期" },
      { resource: "transport", action: "manage", name: "维护本企业线路资源及班期" },
      { resource: "transport", action: "publish", name: "发布本企业服务与班期" },
      { resource: "transport-public", action: "manage", name: "维护公共节点及参考线路" },
      { resource: "transport-public", action: "review", name: "审核企业公开服务信息" },
      { resource: "billing", action: "read", name: "读取获权企业计费资料" },
      { resource: "billing", action: "manage", name: "维护本企业收费项与规则草稿" },
      { resource: "billing", action: "publish", name: "发布本企业计费与税务版本" },
      { resource: "billing", action: "calculate", name: "按发布版本试算销售及采购费用" },
      { resource: "resource-safety", action: "read", name: "读取获权检查维护及当前安全依据" },
      { resource: "resource-safety", action: "manage", name: "办理本企业或获权公共安全维护" },
      { resource: "resource-safety", action: "review", name: "复核真实检查维修结果及安全限制" },
      { resource: "messages", action: "read", name: "读取本人当前获权业务消息与订阅" },
      { resource: "messages", action: "manage", name: "维护本人消息状态与订阅" },
      { resource: "support", action: "read", name: "读取获权客服咨询与投诉" },
      { resource: "support", action: "create", name: "发起并回复本人咨询投诉与建议" },
      { resource: "support", action: "manage", name: "办理责任范围客服投诉及真实回访" },
      { resource: "support", action: "assign", name: "公共运营转交客服责任及响应期限" },
      ...[{ action: "read", name: "读取获权企业券、积分与奖励" }, { action: "manage", name: "维护权益草稿及到期登记" },
        { action: "publish", name: "发布或停用本企业权益规则" }, { action: "issue", name: "办理本企业优惠券发行与撤回" },
        { action: "reward", name: "按真实建议结果发放或撤回奖励" }, { action: "preview", name: "按原报价试算优惠" },
        { action: "self", name: "客户办理本人券与积分" }].map(value => ({ resource: "benefits", ...value })),
      ...[{ action: "read", name: "读取获权交接检验和场站作业" }, { action: "manage", name: "办理本企业交接与场站作业" },
        { action: "confirm", name: "确认本企业实收与交接更正" }, { action: "inspect", name: "按原标准登记货物检验与隔离" }].map(value => ({ resource: "handovers", ...value })),
      { resource: "onboarding", action: "review", name: "政府审核企业资料" },
      { resource: "onboarding", action: "activate", name: "政府开通企业成员关系" },
      { resource: "onboarding", action: "suspend", name: "政府停用或恢复企业新增业务" },
      { resource: "supervision", action: "read", name: "政府读取本平台全部企业资料" }
    ], scope: { kind: "tenant" }, data: { version: MULTIMODAL_DATA_VERSION, readable: MULTIMODAL_DATA_READABLE,
      migrations: MULTIMODAL_MIGRATIONS }, requires: [],
    assets: [...new Set([...MULTIMODAL_SUBDOMAIN_ASSETS, "src/ai/transport/README.md", ...transportAgentModules.flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]), "src/handovers/README.md", "admin/transport-plans/reverse-commission-custody.tsx", "admin/transport-plans/commission-operation.ts", "admin/list-ui.tsx", "admin/list-ui.module.css", "admin/subdomains.ts", "admin/navigation.ts", "src/integrations/carrier-logistics/README.md", "src/integrations/carrier-outbound-results/README.md", "admin/integrations/carriers/logistics/README.md",
      ...["index", "outbound", "query", "review", "shared"].map(name => `admin/integrations/carriers/logistics/${name}.tsx`),
      ...["integrations/carrier-communications", "integrations/carrier-outbound-retention", ...subdomainModules, ...carrierLogisticsModules, ...carrierOutboundModules].flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]),
      "src/benefits/README.md", "src/billing/README.md", "src/attachments/README.md", "admin/attachments/README.md", "admin/invoices/attachment-targets.ts", "admin/invoices/attachments.tsx", "admin/settlements/attachments.tsx", ...["connection.ts", "originals.ts", "panel.tsx", "runtime.tsx", "field.tsx", "scenes.tsx", "portal-media.tsx", "index.ts"].map(name => `admin/attachments/${name}`),
      ...["attachment-platform", ...attachmentModules].flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]),
      "src/integrations/carriers/README.md", "src/integrations/carrier-sources/README.md", "admin/integrations/carriers/detail.tsx", "admin/integrations/carriers/editor.tsx", "admin/integrations/carriers/fields.tsx", "admin/integrations/carriers/index.tsx", "admin/integrations/carriers/mapping.tsx", "admin/integrations/carriers/README.md", "admin/integrations/carriers/shared.tsx", "admin/integrations/carriers/sources.tsx",
      "src/integrations/payments/README.md","admin/integrations/payments/README.md","admin/integrations/payments/detail.tsx","admin/integrations/payments/editor.tsx","admin/integrations/payments/index.tsx","admin/integrations/payments/recovery.tsx","admin/integrations/payments/shared.tsx","src/integrations/merchant-verification/README.md","admin/integrations/merchant-verification/README.md","admin/integrations/merchant-verification/detail.tsx","admin/integrations/merchant-verification/editor.tsx","admin/integrations/merchant-verification/index.tsx","admin/integrations/merchant-verification/shared.tsx","src/communications/governance-intake/README.md", "admin/reporting/operations.tsx", "admin/reporting/operations-cases.tsx", "src/communications/support-drafts/README.md", "src/communications/customer/README.md",
      ...["index", "shared", "pages"].map(name => `admin/communications/drafts/${name}.tsx`), "admin/communications/delivery/index.tsx",
      ...smsDeliveryModules.flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]),
      "admin/settlements/payments.tsx", "src/communications/publishing/README.md",
      ...["index", "shared", "notifications", "reports", "news", "controls", "deliveries", "history", "plan", "receipt", "calendar"].map(name => `admin/communications/publishing/${name}.tsx`),"src/portal/README.md", "admin/portal/README.md", "admin/handovers/README.md",
      ...["channel", "index", "shared", "records", "fields", "editor"].map(name => `admin/portal/${name}.tsx`),
      ...["index", "editor", "detail", "actions", "choices", "fields", "facts", "shared", "project-receiving", "project-facts", "project-task"].map(name => `admin/handovers/${name}.tsx`),
      ...["project-selection", "project-sending"].map(name => `admin/handovers/${name}.ts`),
      "admin/settlements/claim-movement.tsx", "admin/settlements/claim-movement-source.ts", "admin/settlements/statement-payment.tsx",
      "src/customer-profile/README.md", ...["index", "shared", "addresses"].map(name => `admin/customer-profile/${name}.tsx`),"src/handovers/containers/README.md","admin/settlements/detail.tsx", "admin/settlements/form-definition.ts", "admin/settlements/form.tsx", "admin/settlements/charge-basis.tsx", "admin/settlements/statement-replacement.ts", "admin/settlements/commission-source.tsx", "admin/settlements/commission-selection.ts", "admin/settlements/charge-origin.ts", "admin/settlements/charge-origin-picker.tsx", "admin/invoices/request-line-quota.tsx", "admin/invoices/request-review.tsx", "admin/invoices/charge-flow.ts", "admin/invoices/statement-request.ts", "admin/invoices/request-registration.ts", "admin/invoices/payable-registration.ts", "admin/invoices/statement-registration.ts", "admin/invoices/match-line.tsx", "admin/invoices/red-match-allocation.tsx", "admin/invoices/red-request.ts", "admin/invoices/red-request-line.tsx", "admin/invoices/red-registration.tsx", "admin/invoices/corrected-match-line.tsx", "admin/invoices/correction-request-source.ts", "admin/invoices/correction-request-line.tsx", "admin/invoices/correction-red-select.tsx", "admin/settlements/charge-source.tsx", "admin/settlements/charge-select.tsx", "admin/settlements/source-selection.ts", "admin/settlements/closeout-review.tsx", "admin/settlements/index.tsx", "admin/settlements/shared.tsx", "src/invoices/README.md", "src/settlements/README.md", "src/settlements/payment-orders/README.md", "src/settlements/closeout-details/README.md", "src/orders/README.md", "src/transport-plans/README.md", "src/waybills/README.md", "src/invoices/external-import/README.md", "src/settlements/list-scope/README.md", "src/settlements/read-authority/README.md", "src/settlements/receipt-authority/README.md", "admin/invoices/external-import.tsx", "admin/invoices/external-import-csv.ts", "admin/invoices/external-import-save.ts", "admin/invoices/basis.tsx", "admin/invoices/detail.tsx", "admin/invoices/form.tsx", "admin/invoices/index.tsx", "admin/invoices/shared.tsx", "admin/reporting/charts.tsx", "admin/reporting/governance.tsx", "admin/reporting/index.tsx", "admin/reporting/period.tsx", "admin/reporting/reference.tsx", "admin/reporting/shared.tsx", "admin/reporting/view.tsx", "admin/reporting/workspace.tsx",
      "package.json", "admin/agent-preview.ts", "admin/operations.ts", "admin/members.tsx", "admin/directory.tsx", "admin/directory-form.tsx", "admin/directory-shared.tsx",
      ...["index", "editor", "detail", "fields", "shared"].map(name => `admin/transport-resources/${name}.tsx`), "admin/transport-resources/operation.ts",
      ...["index", "editor", "decision", "preview", "shared"].map(name => `admin/billing/${name}.tsx`),
      ...["index", "editor", "detail", "fields", "inspection-materials", "shared"].map(name => `admin/resource-safety/${name}.tsx`),
      ...["index", "messages", "support", "governance-progress", "governance-reports", "shared", "work-items"].map(name => `admin/communications/${name}.tsx`),
      "admin/assistant/enterprise-guide.tsx", "admin/assistant/enterprise-review.tsx", "admin/assistant/event-work-items.tsx", "admin/assistant/event-work-items-view.ts",
      ...["index", "editor", "actions", "shared"].map(name => `admin/benefits/${name}.tsx`),
      ...["index", "editor", "detail", "shared", "measurement-tolerances"].map(name => `admin/orders/${name}.tsx`),
      ...["index", "editor", "detail", "commission-editor", "commission-waybills", "commission-receiving", "cargo", "shared", "project-directory", "project-distribution", "project-editor", "project", "project-coordination", "reverse"].map(name => `admin/transport-plans/${name}.tsx`),
      ...["index", "editor", "detail", "shared", "bookings", "handover-results"].map(name => `admin/waybills/${name}.tsx`), "admin/waybills/receiving-source.ts", "admin/waybills/commission-origin.ts",
      ...["index", "shared", "editor", "detail", "packing"].map(name => `admin/handovers/containers/${name}.tsx`), ...checkpointExtensionAdminAssets,
      ...[...carrierModules, "payment-management", "merchant-verification-storage", ...paymentIntegrationModules, "operations-sources", "operations-storage", "operations-http", "governance-sources", "communications/governance-contracts", ...operationsModules, ...operationsCaseModules, ...governanceModules, "support-http", "support-reply", "support-draft-storage", "support-closure", ...supportDraftModules, ...customerCommunicationModules, "payment-http", "finance-payment-sources", "orders/project-contracts", ...paymentModules, "publishing-sources", "publishing-storage", "publishing-http", "portal-sources", "portal-communications", ...portalModules, "profile-sources", "profile-http", ...profileModules, ...transportModules, ...billingModules, ...safetyModules, ...communicationModules, ...benefitsModules, ...ordersModules, ...planModules, ...waybillModules, ...handoverModules, ...containerModules, ...settlementsModules, ...invoicesModules, ...reportingModules, ...publishingParticipantModules, ...checkpointExtensionModules].flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]),
      ...["index", "contracts", "enterprise-contracts", "directory-contracts", "directory", "directory-postgres", "directory-http", "service", "business-sources", "finance-http", "finance-sources", "finance-procurement-sources", "finance-procurement-scope", "finance-procurement-receivable-source", "finance-closeout-sources", "finance-read-scope", "finance-reporting-sources", "customer-center", "invoice-split-communications", "exception-communications", "order-communications", "plan-communications", "project-communications", "route-plan-communications", "project-handover-contracts", "project-handover-sources", "waybill-communications", "railway-communications", "handover-communications", "container-communications", "report-jobs-host", "operation-index", "postgres", "postgres-sql", "postgres-errors", "data-contracts", "migrations", "platform-facts", "data", "server", "platform-host", "manifest", "http", "nest", "openapi", "package", "metadata"]
      .flatMap(name => [`src/${name}.ts`, ...(name === "index" ? [] : [`dist/${name}.js`]), `dist/${name}.d.ts`])])]
  });
}
