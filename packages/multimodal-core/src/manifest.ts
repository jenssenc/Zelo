import { PUBLISHING_PERMISSIONS } from "./communications/publishing/contracts";
import { PORTAL_PERMISSIONS } from "./portal/contracts";
import { SETTLEMENT_PERMISSIONS } from "./settlements/contracts";
import { INVOICE_PERMISSIONS } from "./invoices/contracts";
import { REPORTING_PERMISSIONS } from "./reporting/contracts";
/** 仅声明已实现入口；打包方注入固定Git来源，不声明客户/Agent执行能力已接通。 */
import { CoreManifestSchema, type CoreManifest } from "@rental-os/core-contracts";
import { MULTIMODAL_CORE_ID, MULTIMODAL_CORE_VERSION, MULTIMODAL_DATA_VERSION, MULTIMODAL_DATA_READABLE } from "./contracts";
export const MULTIMODAL_MIGRATION = { id: "multimodal.initial", file: "migrations/001-enterprises.sql",
  sha256: "871beba4cf57437215ee92fe72b758e09551aae2824191133a140d68d809cf1b" } as const;
export const MULTIMODAL_MIGRATIONS = [MULTIMODAL_MIGRATION, { id: "multimodal.members", file: "migrations/002-members.sql",
  sha256: "297a69d8bf62b1276e7c527f1125b56b2f16842b04227fc421e7f85a0acb9ffe" },
  { id: "multimodal.w0003-directory", file: "migrations/003-directory.sql", sha256: "1b59f0366748f4abc9e387b6c61975098893f4eca9554c5b0ab7574f5ccb8c27" },
  { id: "multimodal.w0004-transport-resources", file: "migrations/004-transport-resources.sql", sha256: "0ac0aad0eaefbeae7a570bce5a746b5fad2b1741d01a6541e55983513eb3d565" },
  { id: "multimodal.w0005-billing", file: "migrations/005-billing.sql", sha256: "3b7ee1188985b87b85a61184ee7e4e8cb03ec012ac2d3e245232b3a01e122667" },
  { id: "multimodal.w0006-platform-identifiers", file: "migrations/006-transport-platform-identifiers.sql", sha256: "3b9f5b759b34eb4bc2c6ea32cae533bbed5755b6110aae4cfe39284ea163edfb" },
  { id: "multimodal.w0007-resource-safety", file: "migrations/007-resource-safety.sql", sha256: "439dc12a1fbb06a16717a1cc4bea41edc5d35b32dac78c18d42783288bafdfd9" },
  { id: "multimodal.w0008-communications", file: "migrations/008-communications.sql", sha256: "a1ca76b66324710a99e1735e1ea2ea502ebd949a199eb959725423be8f99db77" },
  { id: "multimodal.w0009-benefits", file: "migrations/009-benefits.sql", sha256: "621ad92f0929d54db1c38a7a820481b41af9fe9e6d5331ca54f995ab24af29ea" },
  { id: "multimodal.w0010-orders", file: "migrations/010-orders.sql", sha256: "024778688a46db86348f35080bf55a86e43b75da5033caf548f7be070749228c" },
  { id: "multimodal.w0011-transport-plans", file: "migrations/011-transport-plans.sql", sha256: "354eaf11e1121a96ad2d8825dc043d839d73cbd3562f74912c01b50f04660982" },
  { id: "multimodal.w0012-waybills", file: "migrations/012-waybills.sql", sha256: "cdd8fb5d74444209360a440990023e3e7413b6236a2a463e3592b328339bb3c9" },
  { id: "multimodal.w0013-settlements", file: "migrations/013-settlements.sql", sha256: "5655d1169c05916095f8638fcc3090d4d2ceb13bb2a21eca7e8d71761413ce92" },
  { id: "multimodal.w0014-invoices", file: "migrations/014-invoices.sql", sha256: "cb63ad229d51fa607ada83a79d3b8d4799163fa260fcbbf66067f149d8a721a0" },
  { id: "multimodal.w0015-reporting", file: "migrations/015-reporting.sql", sha256: "d6741d6374351e34ab2ed344804f3e4c19dd12aef39b1dcf89d12c5455629d16" },
  { id: "multimodal.w0016-handovers", file: "migrations/016-handovers.sql", sha256: "1cc7074c0b608a191e42d2de7326f2f6d50b2ade8694d89f4ddcdf28aedd6295" },
  { id: "multimodal.w0017-invoice-basis", file: "migrations/017-invoice-basis.sql", sha256: "6bb8b48846098182a899f1378b42fc537d2b8236d387f2c8633335a179c2ea60" },
  { id: "multimodal.w0018-containers", file: "migrations/018-containers.sql", sha256: "ad01bf074647c0c235e43c6e3cef04d321de8b1d80a0c10ad1b620a7c0997252" },
  { id: "multimodal.w0019-customer-profile", file: "migrations/019-customer-profile.sql", sha256: "0f2840fd7a28fc1d30da4c235c43fd68d52aab87c38486955cdc5cbafa17b8f0" },
  { id: "multimodal.w0020-portal", file: "migrations/020-portal.sql", sha256: "90f09e207d1e6ddf3cae2ad1cc5e9dbecab0a494889e7b92549890d23bb34a1a" },
  { id: "multimodal.w0021-publishing", file: "migrations/021-publishing.sql", sha256: "293a3b7e874df259273cebdf255f2e77cf1bf820c3ec6e05ee62bfd0d3c4860f" },
  { id: "multimodal.w0022-payment-orders", file: "migrations/022-payment-orders.sql", sha256: "f74ce1760d956ce52ed711dc0c636b761e91abee9a0facc147a48235c6807515" },
  { id: "multimodal.w0023-support-reply-drafts", file: "migrations/023-support-reply-drafts.sql", sha256: "cb56ec562f80ef223a181646b2d90fe8db9eeb4fca5ce1bae13f15aa4f709868" },
  { id: "multimodal.w0024-support-responsibility", file: "migrations/024-support-responsibility.sql", sha256: "fb9ee486f165244c4fb01d5c51c330b9fd78c431fb010d473f7d8be268575dde" },
  { id: "multimodal.w0025-operations-cases", file: "migrations/025-operations-cases.sql", sha256: "73f3d37f64e1f446e3bd448cf3186e758439a90e94c5131d5df8823e595ae395" },
  { id: "multimodal.w0026-transport-projects", file: "migrations/026-transport-projects.sql", sha256: "e4213e513dba06fb5f1c674857f66d0e3eee492aa7ae7196646968f53f1d2514" },
  { id: "multimodal.w0027-project-plans", file: "migrations/027-project-plans.sql", sha256: "6493dcf670a53d0e292b756403388fc363376eee46a75e8c0d4f7af25e805ff7" },
  { id: "multimodal.w0028-project-waybills", file: "migrations/028-project-waybills.sql", sha256: "86094b1af9f9ac7dedc4228951112266219ece2ab3f92e5c95d852e19a943e63" },
  { id: "multimodal.w0029-project-handovers", file: "migrations/029-project-handovers.sql", sha256: "3043cfb42594ca00be4ffc34165c4c4aac8066bdd217ab15557953c5ca2f4544" },
  { id: "multimodal.w0030-canonical-checks", file: "migrations/030-canonical-checks.sql", sha256: "7d633af7b3e43e607c4283e9865dc74f776e81bea44e82f0cd15834481ddd545" }] as const;
const portalModules = ["client", "community", "content", "contracts", "cooperation", "http", "index", "mysql", "ports", "public", "runtime", "service"].map(name => `portal/${name}`);
const profileModules = ["client", "contracts", "http", "index", "mysql", "openapi", "platform", "ports", "rules", "service"].map(name => `customer-profile/${name}`);
const transportModules = ["contracts", "ports", "service", "mysql", "http", "index"].map(name => `transport-resources/${name}`);
const billingModules = ["contracts", "ports", "service", "mysql", "http", "index", "receipts", "calculation", "decimal", "openapi"].map(name => `billing/${name}`);
const safetyModules = ["contracts", "ports", "service", "mysql", "http", "index", "rules", "readiness"].map(name => `resource-safety/${name}`);
const supportDraftModules = ["contracts", "ports", "service", "rules", "http", "mysql", "index"].map(name => `communications/support-drafts/${name}`);
const customerCommunicationModules = ["contracts", "service", "sources", "http", "client-common", "client-inbox", "client-support", "client", "index"].map(name => `communications/customer/${name}`);
const communicationModules = ["contracts", "ports", "service", "mysql", "http", "events", "platform", "index"].map(name => `communications/${name}`);
const benefitsModules = ["contracts", "ports", "service", "mysql", "http", "index", "receipts", "context", "transactions", "calculation", "openapi", "client", "customer-contracts"].map(name => `benefits/${name}`);
const ordersModules = ["contracts", "ports", "service", "mysql", "http", "index", "rules", "context", "demands", "quotes", "fulfillment", "recurring", "sources", "projections", "openapi", "client", "address-client", "address-contracts", "address-openapi", "address-selection", "addresses", "project-client", "project-directory-contracts", "project-mysql", "project-rules", "projects", "quote-retirement"].map(name => `orders/${name}`);
const planModules = ["contracts", "ports", "service", "mysql", "http", "index", "rules", "context", "plans", "cargo", "commissions", "execution", "projections", "openapi", "project-cargo", "project-commission", "project-context", "project-continuation", "project-contracts", "project-execution-contracts", "project-execution-scope", "project-execution", "project-handover-contracts", "project-handover", "project-http", "project-mysql", "project-plans", "project-ports", "project-preparation", "project-rules", "project-service"].map(name => `transport-plans/${name}`);
const waybillModules = ["contracts", "ports", "service", "mysql", "http", "index", "rules", "context", "lifecycle", "trips", "resources", "documents", "facts", "booking-contracts", "booking-http", "bookings", "client-bookings", "openapi"].map(name => `waybills/${name}`);
const handoverModules = ["container-contracts", "container-rules", "context", "contracts", "departure", "handover", "http", "index", "ledger", "mysql", "openapi", "ports", "quality", "service", "station-contracts", "station-http", "station-rules", "station-safety", "station-tasks", "stations"].map(name => `handovers/${name}`);
const containerModules = ["client", "context", "contracts", "custody", "facts", "http", "index", "loading", "mysql", "packing", "ports", "registry", "service", "tracking"].map(name => `handovers/containers/${name}`);
const paymentModules = ["binding", "allocations", "client", "contracts", "funding", "http", "integration", "mysql", "ports", "rules", "service"].map(name => `settlements/payment-orders/${name}`);
const settlementsModules = ["customer-source", "charges", "client", "client-shared", "closeout", "context", "contracts", "customer", "customer-contracts", "customer-http", "http", "index", "ledger", "money", "mysql", "openapi", "payments", "ports", "receipt-contracts", "receipts", "reconciliation", "service", "statements"].map(name => `settlements/${name}`);
const invoicesModules = ["basis", "basis-scope", "client", "context", "contracts", "corrected-match", "corrections", "customer", "customer-contracts", "customer-http", "documents", "http", "index", "ledger", "matching", "mysql", "ports", "receipts", "registry", "requests", "service", "transcriptions"].map(name => `invoices/${name}`);
const publishingParticipantModules = ["contracts", "ports", "service", "events", "client", "consumers", "http", "index", "mysql", "portal"].map(name => `communications/publishing/${name}`);
const reportingModules = ["granularity", "subscriptions", "aggregates", "contracts", "finance", "governance", "http", "index", "mysql", "ports", "receipts", "rules", "service", "sources", "time-window"].map(name => `reporting/${name}`);
const operationsModules = ["access", "contracts", "finance", "http", "index", "service"].map(name => `reporting/operations/${name}`);
const operationsCaseModules = ["contracts", "http", "index", "mysql", "ports", "receipts", "service"].map(name => `reporting/operations-cases/${name}`);
const governanceModules = ["contracts", "ports", "authority", "participant", "index"].map(name => `communications/governance-intake/${name}`);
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
    assets: ["src/communications/governance-intake/README.md", "admin/reporting/operations.tsx", "admin/reporting/operations-cases.tsx", "src/communications/support-drafts/README.md", "src/communications/customer/README.md",
      ...["index", "shared", "pages"].map(name => `admin/communications/drafts/${name}.tsx`),"admin/settlements/payments.tsx", "src/communications/publishing/README.md",
      ...["index", "shared", "notifications", "reports", "news"].map(name => `admin/communications/publishing/${name}.tsx`),"src/portal/README.md", "admin/portal/README.md", "admin/handovers/README.md",
      ...["index", "shared", "records", "fields", "editor"].map(name => `admin/portal/${name}.tsx`),
      ...["index", "editor", "detail", "actions", "choices", "fields", "facts", "shared", "project-receiving"].map(name => `admin/handovers/${name}.tsx`),"src/customer-profile/README.md", ...["index", "shared", "addresses"].map(name => `admin/customer-profile/${name}.tsx`),"src/handovers/containers/README.md","admin/settlements/detail.tsx", "admin/settlements/form-definition.ts", "admin/settlements/form.tsx", "admin/settlements/index.tsx", "admin/settlements/shared.tsx", "admin/invoices/basis.tsx", "admin/invoices/detail.tsx", "admin/invoices/form.tsx", "admin/invoices/index.tsx", "admin/invoices/shared.tsx", "admin/reporting/charts.tsx", "admin/reporting/governance.tsx", "admin/reporting/index.tsx", "admin/reporting/period.tsx", "admin/reporting/reference.tsx", "admin/reporting/shared.tsx", "admin/reporting/view.tsx", "admin/reporting/workspace.tsx",
      "package.json", "admin/operations.ts", "admin/members.tsx", "admin/directory.tsx", "admin/directory-form.tsx", "admin/directory-shared.tsx",
      ...["index", "editor", "detail", "fields", "shared"].map(name => `admin/transport-resources/${name}.tsx`), "admin/transport-resources/operation.ts",
      ...["index", "editor", "decision", "preview", "shared"].map(name => `admin/billing/${name}.tsx`),
      ...["index", "editor", "detail", "fields", "shared"].map(name => `admin/resource-safety/${name}.tsx`),
      ...["index", "messages", "support", "shared"].map(name => `admin/communications/${name}.tsx`),
      ...["index", "editor", "actions", "shared"].map(name => `admin/benefits/${name}.tsx`),
      ...["index", "editor", "detail", "shared"].map(name => `admin/orders/${name}.tsx`),
      ...["index", "editor", "detail", "commission-editor", "cargo", "shared", "project-directory", "project-editor", "project"].map(name => `admin/transport-plans/${name}.tsx`),
      ...["index", "editor", "detail", "shared", "bookings"].map(name => `admin/waybills/${name}.tsx`),
      ...["index", "shared", "editor", "detail", "packing"].map(name => `admin/handovers/containers/${name}.tsx`),
      ...["operations-sources", "operations-storage", "operations-http", "governance-sources", "communications/governance-contracts", ...operationsModules, ...operationsCaseModules, ...governanceModules, "support-http", "support-reply", "support-draft-storage", "support-closure", ...supportDraftModules, ...customerCommunicationModules, "payment-http", "finance-payment-sources", "orders/project-contracts", ...paymentModules, "publishing-sources", "publishing-storage", "publishing-http", "portal-sources", "portal-communications", ...portalModules, "profile-sources", "profile-http", ...profileModules, ...transportModules, ...billingModules, ...safetyModules, ...communicationModules, ...benefitsModules, ...ordersModules, ...planModules, ...waybillModules, ...handoverModules, ...containerModules, ...settlementsModules, ...invoicesModules, ...reportingModules, ...publishingParticipantModules].flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`]),
      ...["index", "contracts", "enterprise-contracts", "directory-contracts", "directory", "directory-mysql", "directory-http", "service", "business-sources", "finance-http", "finance-sources", "finance-reporting-sources", "customer-center", "order-communications", "plan-communications", "project-communications", "project-handover-contracts", "project-handover-sources", "waybill-communications", "handover-communications", "container-communications", "mysql", "data", "server", "platform-host", "manifest", "http", "nest", "openapi", "package", "metadata"]
      .flatMap(name => [`src/${name}.ts`, ...(name === "index" ? [] : [`dist/${name}.js`]), `dist/${name}.d.ts`])]
  });
}
