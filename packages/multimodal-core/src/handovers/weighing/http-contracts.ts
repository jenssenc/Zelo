/** 浏览器、Guard与OpenAPI共用的纯声明；两口均只读，正式双磅仍经原交接保存／确认动作提交。 */
import { z } from "zod";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { Id } from "../../enterprise-contracts";
import { HandoverWeighingPreview } from "./contracts";
import { PreviewHandoverWeighing } from "./preview-contracts";

export const HandoverWeighingParams = z.object({ enterpriseId: Id, id: Id }).strict();
export type HandoverWeighingHttpName = "handoverWeighingGet" | "handoverWeighingPreview";
export const MULTIMODAL_HANDOVER_WEIGHING_HTTP: Readonly<Record<HandoverWeighingHttpName, SubdomainHttpRoute>> = {
  handoverWeighingGet: { method: "GET", path: "enterprises/:enterpriseId/handovers/:id/weighing/record", params: HandoverWeighingParams,
    permission: "handovers:read", purpose: "business", startsNewBusiness: false, response: HandoverWeighingPreview, summary: "读取原交接双磅、原件状态与合同容差，不改变数量" },
  handoverWeighingPreview: { method: "POST", path: "enterprises/:enterpriseId/handovers/:id/weighing-preview", params: HandoverWeighingParams,
    permission: "handovers:read", purpose: "business", startsNewBusiness: false, body: PreviewHandoverWeighing,
    response: HandoverWeighingPreview, summary: "接收方只读预览本次复磅；不提交、冻结、认损或签收" }
};
