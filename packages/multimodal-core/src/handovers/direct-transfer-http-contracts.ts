/** 浏览器、Nest 与 OpenAPI 共用直接过驳的纯路由声明。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { WaybillReceiptSchema } from "../waybills/contracts";
import { HandoversReceiptSchema, SaveDirectHandoverSource } from "./contracts";
import { ConfirmProjectDirectTransfer, DirectTransferPending, DirectTransferTargets, DirectTransferTargetsQuery, PrepareProjectDirectTransfer, ProjectDirectTransferPreparation } from "./direct-transfer-contracts";

export const DirectTransferEnterpriseParams = z.object({ enterpriseId: Id }).strict();
export const DirectTransferWaybillParams = DirectTransferEnterpriseParams.extend({ id: Id }).strict();
type Name = "directTransferTargets" | "directTransferPending" | "directTransferPreview" | "directTransferSaveSource" | "directTransferConfirm";
const base = "enterprises/:enterpriseId/direct-transfers", common = { purpose: "business", startsNewBusiness: false } as const;
export const MULTIMODAL_DIRECT_TRANSFER_HTTP: Readonly<Record<Name, SubdomainHttpRoute>> = {
  directTransferTargets: { ...common, method: "GET", path: `${base}/source/:id/targets`, params: DirectTransferWaybillParams, query: DirectTransferTargetsQuery,
    permission: "handovers:read", response: DirectTransferTargets, summary: "读取本方已到达的可交量及原下段运单选择" },
  directTransferPending: { ...common, method: "GET", path: `${base}/target/:id/sources`, params: DirectTransferWaybillParams,
    permission: "handovers:read", response: DirectTransferPending, summary: "读取本方下段草稿待收的原双边过驳" },
  directTransferPreview: { ...common, method: "POST", path: `${base}/prepare`, params: DirectTransferEnterpriseParams, body: PrepareProjectDirectTransfer,
    permission: "handovers:read", response: ProjectDirectTransferPreparation, summary: "只读核对拟过驳的实际到达货量和承载资源" },
  directTransferSaveSource: { ...common, method: "POST", path: `${base}/source`, params: DirectTransferEnterpriseParams, body: SaveDirectHandoverSource,
    permission: "handovers:manage", response: HandoversReceiptSchema, summary: "保存本方实际交出草稿，不占用货物或资源" },
  directTransferConfirm: { ...common, method: "POST", path: `${base}/confirm`, params: DirectTransferEnterpriseParams, body: ConfirmProjectDirectTransfer,
    startsNewBusiness: true, permission: "handovers:confirm", response: WaybillReceiptSchema, summary: "接收方异人确认过驳、实装下段并取得原装载收据" }
};
