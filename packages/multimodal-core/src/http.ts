import { MULTIMODAL_MEDIA_HTTP } from "./attachments/media-http";
import { MULTIMODAL_ATTACHMENT_HTTP } from "./attachments/http";
import { MULTIMODAL_CARRIERS_HTTP } from "./integrations/carriers/http";
import { MULTIMODAL_CARRIER_SOURCES_HTTP } from "./integrations/carrier-sources/http";
import { MULTIMODAL_SUBDOMAIN_HTTP } from "./subdomains/http";
import { MULTIMODAL_PAYMENT_INTEGRATIONS_HTTP } from "./integrations/payments/http";
import { MERCHANT_VERIFICATION_HTTP } from "./integrations/merchant-verification/http";
import { MULTIMODAL_SETTLEMENT_HTTP } from "./settlements/http";
import { MULTIMODAL_SETTLEMENT_CLIENT_HTTP } from "./settlements/customer-http";
import { MULTIMODAL_INVOICE_HTTP } from "./invoices/http";
import { INVOICE_IMPORT_HTTP } from "./invoices/external-import/http";
import { MULTIMODAL_INVOICE_CLIENT_HTTP } from "./invoices/customer-http";
import { MULTIMODAL_REPORTING_HTTP } from "./reporting/http";
import { MULTIMODAL_OPERATIONS_HTTP } from "./operations-http";
/** API、原Guard登记和OpenAPI的唯一请求映射；不注册未实现的客户或Agent接口。 */
import { MULTIMODAL_CONTAINERS_HTTP } from "./handovers/containers/http";
import { MULTIMODAL_PUBLISHING_HTTP } from "./publishing-http";
import { MULTIMODAL_SUPPORT_HTTP } from "./support-http";
import { MULTIMODAL_PAYMENT_HTTP } from "./payment-http";
import { MULTIMODAL_PORTAL_HTTP } from "./portal/http-contracts";
import { MULTIMODAL_PROFILE_HTTP } from "./profile-http";
import { z } from "zod";
import { CoreHttpContributionSchema } from "@rental-os/core-contracts";
import { ActivateEnterprise, EnterprisePage, EnterpriseQuery, EnterpriseSchema, Id, MULTIMODAL_CORE_ID,
  MULTIMODAL_CORE_VERSION, OperationReceiptLookup, ReceiptSchema, ResubmitEnterprise, ReviewEnterprise, SetEnterpriseAvailability, SubmitEnterprise,
  EnterpriseMembers, SetEnterpriseMember, type Permission } from "./contracts";
import { MULTIMODAL_DIRECTORY_HTTP } from "./directory-http";
import { MULTIMODAL_TRANSPORT_HTTP } from "./transport-resources/http";
import { MULTIMODAL_BILLING_HTTP } from "./billing/http";
import { MULTIMODAL_RESOURCE_SAFETY_HTTP } from "./resource-safety/http";
import { MULTIMODAL_COMMUNICATION_HTTP } from "./communications/http";
import { MULTIMODAL_BENEFITS_HTTP, MULTIMODAL_BENEFITS_CLIENT_HTTP } from "./benefits/http";
import { MULTIMODAL_ORDERS_HTTP } from "./orders/http";
import { OrdersReceiptLookup } from "./orders/contracts";
import { MULTIMODAL_PLANS_HTTP } from "./transport-plans/http";
import { MULTIMODAL_PROJECT_PLANS_HTTP } from "./transport-plans/project-http";
import { MULTIMODAL_PROJECT_HANDOVER_HTTP } from "./project-handover-contracts";
import { MULTIMODAL_WAYBILLS_HTTP } from "./waybills/http";
import { MULTIMODAL_BOOKINGS_HTTP } from "./waybills/booking-http";
import { MULTIMODAL_HANDOVERS_HTTP } from "./handovers/http";
import { MULTIMODAL_STATIONS_HTTP } from "./handovers/station-http";
const params = z.object({ enterpriseId: Id }).strict();
const business = { purpose: "business", startsNewBusiness: false } as const;
const operationParams = z.object({ operationId: Id }).strict();
type Endpoint<Response extends z.ZodTypeAny> = { readonly method: "GET" | "POST"; readonly path: string;
  readonly permission: Permission; readonly purpose: "business" | "original_receipt"; readonly startsNewBusiness: boolean;
  readonly summary: string; readonly response: Response };
type EnterpriseHttp = {
  page: Endpoint<typeof EnterprisePage> & { query: typeof EnterpriseQuery };
  get: Endpoint<typeof EnterpriseSchema> & { params: typeof params };
  receipt: Endpoint<typeof OperationReceiptLookup> & { params: typeof operationParams };
  submit: Endpoint<typeof ReceiptSchema> & { body: typeof SubmitEnterprise };
  review: Endpoint<typeof ReceiptSchema> & { params: typeof params; body: typeof ReviewEnterprise };
  resubmit: Endpoint<typeof ReceiptSchema> & { params: typeof params; body: typeof ResubmitEnterprise };
  activate: Endpoint<typeof ReceiptSchema> & { params: typeof params; body: typeof ActivateEnterprise };
  availability: Endpoint<typeof ReceiptSchema> & { params: typeof params; body: typeof SetEnterpriseAvailability };
  members: Endpoint<typeof EnterpriseMembers> & { params: typeof params };
  setMember: Endpoint<typeof ReceiptSchema> & { params: typeof params; body: typeof SetEnterpriseMember };
};
const enterpriseHttp: EnterpriseHttp = {
  page: { ...business, method: "GET", path: "enterprise-pages", permission: "enterprise:read", summary: "读取当前获权企业申请", query: EnterpriseQuery, response: EnterprisePage },
  get: { ...business, method: "GET", path: "enterprises/:enterpriseId", permission: "enterprise:read", summary: "读取企业资料与开通状态", params, response: EnterpriseSchema },
  receipt: { method: "GET", path: "operations/:operationId", permission: "operations:read", purpose: "original_receipt", startsNewBusiness: false,
    summary: "核对本人原操作结果", params: operationParams, response: OperationReceiptLookup },
  submit: { ...business, method: "POST", path: "enterprises", permission: "enterprise:submit", startsNewBusiness: true,
    summary: "登记企业申请及材料来源", body: SubmitEnterprise, response: ReceiptSchema },
  review: { ...business, method: "POST", path: "enterprises/:enterpriseId/review", permission: "onboarding:review",
    summary: "政府审核企业资料", params, body: ReviewEnterprise, response: ReceiptSchema },
  resubmit: { ...business, method: "POST", path: "enterprises/:enterpriseId/resubmit", permission: "enterprise:submit", startsNewBusiness: true,
    summary: "原申请人补充审核未通过资料并重新提交", params, body: ResubmitEnterprise, response: ReceiptSchema },
  activate: { ...business, method: "POST", path: "enterprises/:enterpriseId/activate", permission: "onboarding:activate", startsNewBusiness: true,
    summary: "核原账号授权后开通企业成员关系", params, body: ActivateEnterprise, response: ReceiptSchema },
  availability: { ...business, method: "POST", path: "enterprises/:enterpriseId/availability", permission: "onboarding:suspend",
    summary: "停用或恢复企业新增业务，保留原责任与记录", params, body: SetEnterpriseAvailability, response: ReceiptSchema },
  members: { ...business, method: "GET", path: "enterprises/:enterpriseId/members", permission: "members:read",
    summary: "读取获权企业成员及原委托依据", params, response: EnterpriseMembers },
  setMember: { ...business, method: "POST", path: "enterprises/:enterpriseId/members", permission: "members:manage",
    summary: "按当前公共授权办理企业成员角色及撤销，保留历史", params, body: SetEnterpriseMember, response: ReceiptSchema }
} as const;
// 用原模块类型保留schema输入/输出；避免声明生成重复展开整棵业务schema而超过编译器上限。
const customerOrderReceipt = { method: "GET", path: "my/transport/operations/:operationId", audience: "client", permission: "orders:self",
  purpose: "original_receipt", startsNewBusiness: false, summary: "核对本人需求及订单原操作", params: operationParams, response: OrdersReceiptLookup } as const;
const legacyHttp: typeof MULTIMODAL_MEDIA_HTTP & typeof MULTIMODAL_ATTACHMENT_HTTP & typeof MULTIMODAL_CARRIERS_HTTP & typeof MULTIMODAL_CARRIER_SOURCES_HTTP & typeof MULTIMODAL_PAYMENT_INTEGRATIONS_HTTP & typeof MERCHANT_VERIFICATION_HTTP & EnterpriseHttp & typeof MULTIMODAL_OPERATIONS_HTTP & typeof MULTIMODAL_SUPPORT_HTTP & typeof MULTIMODAL_PAYMENT_HTTP & typeof MULTIMODAL_PUBLISHING_HTTP & typeof MULTIMODAL_PORTAL_HTTP & typeof MULTIMODAL_PROFILE_HTTP & typeof MULTIMODAL_DIRECTORY_HTTP & typeof MULTIMODAL_TRANSPORT_HTTP & typeof MULTIMODAL_BILLING_HTTP & typeof MULTIMODAL_RESOURCE_SAFETY_HTTP & typeof MULTIMODAL_COMMUNICATION_HTTP & typeof MULTIMODAL_BENEFITS_HTTP & typeof MULTIMODAL_BENEFITS_CLIENT_HTTP & typeof MULTIMODAL_ORDERS_HTTP & typeof MULTIMODAL_PLANS_HTTP & typeof MULTIMODAL_PROJECT_PLANS_HTTP & typeof MULTIMODAL_PROJECT_HANDOVER_HTTP & typeof MULTIMODAL_WAYBILLS_HTTP & typeof MULTIMODAL_BOOKINGS_HTTP & typeof MULTIMODAL_SETTLEMENT_HTTP & typeof MULTIMODAL_SETTLEMENT_CLIENT_HTTP & typeof MULTIMODAL_INVOICE_HTTP & typeof INVOICE_IMPORT_HTTP & typeof MULTIMODAL_INVOICE_CLIENT_HTTP & typeof MULTIMODAL_REPORTING_HTTP & typeof MULTIMODAL_HANDOVERS_HTTP & typeof MULTIMODAL_STATIONS_HTTP & typeof MULTIMODAL_CONTAINERS_HTTP & { customerOrderReceipt: typeof customerOrderReceipt } = {
  ...MULTIMODAL_MEDIA_HTTP, ...MULTIMODAL_ATTACHMENT_HTTP, ...MULTIMODAL_CARRIERS_HTTP, ...MULTIMODAL_CARRIER_SOURCES_HTTP, ...MULTIMODAL_PAYMENT_INTEGRATIONS_HTTP, ...MERCHANT_VERIFICATION_HTTP, ...MULTIMODAL_OPERATIONS_HTTP, ...MULTIMODAL_SUPPORT_HTTP, ...MULTIMODAL_PAYMENT_HTTP, ...MULTIMODAL_PUBLISHING_HTTP, ...MULTIMODAL_PORTAL_HTTP, ...MULTIMODAL_PROFILE_HTTP,
  ...enterpriseHttp, ...MULTIMODAL_CONTAINERS_HTTP, ...MULTIMODAL_HANDOVERS_HTTP, ...MULTIMODAL_STATIONS_HTTP, ...MULTIMODAL_SETTLEMENT_HTTP, ...MULTIMODAL_SETTLEMENT_CLIENT_HTTP, ...MULTIMODAL_INVOICE_HTTP, ...INVOICE_IMPORT_HTTP, ...MULTIMODAL_INVOICE_CLIENT_HTTP, ...MULTIMODAL_REPORTING_HTTP, ...MULTIMODAL_DIRECTORY_HTTP, ...MULTIMODAL_TRANSPORT_HTTP, ...MULTIMODAL_BILLING_HTTP, ...MULTIMODAL_RESOURCE_SAFETY_HTTP, ...MULTIMODAL_COMMUNICATION_HTTP, ...MULTIMODAL_BENEFITS_HTTP, ...MULTIMODAL_BENEFITS_CLIENT_HTTP,
  ...MULTIMODAL_ORDERS_HTTP, ...MULTIMODAL_PLANS_HTTP, ...MULTIMODAL_PROJECT_PLANS_HTTP, ...MULTIMODAL_PROJECT_HANDOVER_HTTP, ...MULTIMODAL_WAYBILLS_HTTP, ...MULTIMODAL_BOOKINGS_HTTP, customerOrderReceipt
};
export const MULTIMODAL_HTTP: Omit<typeof legacyHttp, keyof typeof MULTIMODAL_SUBDOMAIN_HTTP> & typeof MULTIMODAL_SUBDOMAIN_HTTP = { ...legacyHttp, ...MULTIMODAL_SUBDOMAIN_HTTP };
/** HTTP登记与OpenAPI共用规范操作名，避免不同命名使真实宿主拒绝固定包。 */
export const multimodalHttpRouteId = (id: string) => id.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
export function createMultimodalHttpContribution() {
  return CoreHttpContributionSchema.parse({ coreId: MULTIMODAL_CORE_ID, implementationVersion: MULTIMODAL_CORE_VERSION,
    routes: Object.entries(MULTIMODAL_HTTP).map(([id, route]) => { const [resource, action] = route.permission.split(":");
      return { id: multimodalHttpRouteId(id), method: route.method, path: `/${route.path}`, audiences: ["audience" in route ? route.audience : "operator"], permissions: [{ resource, action }],
        purpose: route.purpose, startsNewBusiness: route.startsNewBusiness }; }) });
}
