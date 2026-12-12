/** 浏览器与Guard共用的纯请车HTTP合同；原企业办理、本人只读和原号观察分别声明。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { WaybillReceiptLookup, WaybillReceiptSchema } from "../contracts";
import { CreateRailRequest, CustomerRailwayRequest, CustomerRailwayRequestsPage, ObserveRailRequest, ObserveRailwayOperation, RecordRailAllocation,
  RecordRailArrival, RecordRailLoading, RecordRailPlan, ReleaseRailRequest, RequestRailCancellation, RailwayExecution, RailwayPreparationView,
  RailwayRequestsPage, RailwayRequestsQuery, RailwayRequestView, SubmitRailRequest } from "./contracts";

export const RailwayEnterpriseParams = z.object({ enterpriseId: Id }).strict();
export const RailwayOwnedParams = RailwayEnterpriseParams.extend({ id: Id }).strict();
export const RailwayIdParams = z.object({ id: Id }).strict();
export const RailwayOperationParams = RailwayEnterpriseParams.extend({ operationId: Id }).strict();
const read = { method: "GET", permission: "waybills:read", purpose: "business", startsNewBusiness: false } as const;
const manage = { method: "POST", permission: "waybills:manage", purpose: "business", startsNewBusiness: false, params: RailwayOwnedParams, response: WaybillReceiptSchema } as const;
const customer = { method: "GET", audience: "client", permission: "waybills:self", purpose: "business", startsNewBusiness: false, params: RailwayIdParams } as const;
export type RailwayHttpRouteName = "railwayPrepare" | "railwayPage" | "railwayGet" | "railwayCreate" | "railwayArrival" | "railwayPlan" | "railwaySubmit"
  | "railwayObserve" | "railwayAllocation" | "railwayLoading" | "railwayCancel" | "railwayRelease" | "railwayOperation" | "railwayReceipt" | "customerRailwayGet" | "customerRailwayPage";
export const MULTIMODAL_RAILWAY_REQUESTS_HTTP: Readonly<Record<RailwayHttpRouteName, SubdomainHttpRoute>> = {
  railwayPrepare: { ...read, method: "POST", path: "enterprises/:enterpriseId/railway-request-sources", params: RailwayEnterpriseParams,
    body: RailwayExecution, response: RailwayPreparationView, summary: "只读原铁路执行范围及真实到场货物，不保存申请" },
  railwayPage: { ...read, path: "enterprises/:enterpriseId/railway-requests", params: RailwayEnterpriseParams, query: RailwayRequestsQuery, response: RailwayRequestsPage, summary: "读取本企业原大宗请车" },
  railwayGet: { ...read, path: "enterprises/:enterpriseId/railway-requests/:id", params: RailwayOwnedParams, response: RailwayRequestView, summary: "读取原请车五阶段、分批配车及实际运单" },
  railwayCreate: { ...manage, startsNewBusiness: true, path: "enterprises/:enterpriseId/railway-requests", params: RailwayEnterpriseParams,
    body: CreateRailRequest, summary: "据原到场货物建立原订舱请车记录，不推定已提报或占用容量" },
  railwayArrival: { ...manage, path: "enterprises/:enterpriseId/railway-requests/:id/arrival", body: RecordRailArrival, summary: "提报前更正本次原实货到场核对" },
  railwayPlan: { ...manage, path: "enterprises/:enterpriseId/railway-requests/:id/internal-plan", body: RecordRailPlan, summary: "记录原企业内部计划号及装车窗口" },
  railwaySubmit: { ...manage, startsNewBusiness: true, path: "enterprises/:enterpriseId/railway-requests/:id/submission", body: SubmitRailRequest, summary: "登记真实95306原申请并保留原货物预留，不调用外部提报" },
  railwayObserve: { ...manage, path: "enterprises/:enterpriseId/railway-requests/:id/external-observation", body: ObserveRailRequest, summary: "沿同一95306原号记录实际外部结果，未知不释放" },
  railwayAllocation: { ...manage, startsNewBusiness: true, path: "enterprises/:enterpriseId/railway-requests/:id/allocations", body: RecordRailAllocation, summary: "记录真实分批配车及本企业已核确认份额" },
  railwayLoading: { ...manage, permission: "waybills:execute", path: "enterprises/:enterpriseId/railway-requests/:id/loading-documents", body: RecordRailLoading, summary: "回链实际运单、装车数和原铁路货票，不代办装载" },
  railwayCancel: { ...manage, path: "enterprises/:enterpriseId/railway-requests/:id/cancellation-request", body: RequestRailCancellation, summary: "登记原外部取消请求，保留实际责任和原预留" },
  railwayRelease: { ...manage, path: "enterprises/:enterpriseId/railway-requests/:id/release", body: ReleaseRailRequest, summary: "原明确失败及实物责任处理后释放保留预留，不写资金退款" },
  railwayOperation: { ...read, method: "POST", purpose: "original_receipt", path: "enterprises/:enterpriseId/railway-request-operations/observe", params: RailwayEnterpriseParams,
    body: ObserveRailwayOperation, response: WaybillReceiptLookup, summary: "只核对同一原请车命令；失应答不重新派发" },
  railwayReceipt: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/railway-request-operations/:operationId", params: RailwayOperationParams,
    response: WaybillReceiptLookup, summary: "本人原号只读恢复，不重新请车、配载或释放" },
  customerRailwayGet: { ...customer, path: "my/transport/railway-requests/:id", response: CustomerRailwayRequest, summary: "只读本人合同请车及实际装车最小进度" },
  customerRailwayPage: { ...customer, path: "my/transport/orders/:id/railway-requests", query: RailwayRequestsQuery, response: CustomerRailwayRequestsPage, summary: "读取本人原合同的铁路请车，隐藏内部来源及预留" }
};
