/** 普通Guard/ALS贡献；POST查询无业务写入。唯一写入口仍由原MM20保存其原操作/事件。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { CommunicationReceipt } from "../../communications/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { createCarrierLogisticsManagement } from "./management";
import { OutboundOriginal, OutboundOriginalRequest, OutboundPage, OutboundRequest } from "./outbound-contracts";
import { OutboundCommandOriginal, OutboundCommandOriginalRequest, OutboundCommandPage, OutboundCommandRequest } from "./command-contracts";
import { LogisticsAnchorRequest, LogisticsCatalog, LogisticsChoice, LogisticsChoices, LogisticsChoicesQuery, LogisticsRequest, LogisticsResultRequest, LogisticsPage, LogisticsOriginal,
  ExchangePage, ExchangeQuery, ExchangeReview, ExchangeReviewRequest, ExchangeIntake } from "./contracts";
const params = z.object({ enterpriseId: Id, connectionId: Id }).strict(), path = "enterprises/:enterpriseId/carrier-connections/:connectionId/logistics";
const read = { permission: "carrier-integrations:read", purpose: "business", startsNewBusiness: false, params } as const;
export const MULTIMODAL_CARRIER_LOGISTICS_HTTP = {
  carrierLogisticsCatalog: { ...read, method: "GET", path: `${path}/catalog`, response: LogisticsCatalog, summary: "读取本连接运输能力与原版本" },
  carrierLogisticsChoices: { ...read, method: "GET", path: `${path}/choices`, query: LogisticsChoicesQuery, response: LogisticsChoices, summary: "选择本方合同或真实受托段" },
  carrierLogisticsAnchor: { ...read, method: "POST", path: `${path}/anchor`, body: LogisticsAnchorRequest, response: LogisticsChoice, summary: "按准确原号核定当前合同或真实受托段" },
  carrierLogisticsQuery: { ...read, method: "POST", path: `${path}/query`, body: LogisticsRequest, response: LogisticsPage, summary: "有界读取本方运输执行与原版本" },
  carrierLogisticsOriginal: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/original`, body: LogisticsResultRequest, response: LogisticsOriginal, summary: "只查原运输操作及准确版本" },
  carrierLogisticsExchanges: { ...read, method: "POST", path: `${path}/exchanges`, body: ExchangeQuery, response: ExchangePage, summary: "读取本方已存交换历史" },
  carrierLogisticsReview: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/review`, body: ExchangeReviewRequest, response: ExchangeReview, summary: "核对原交换及原业务收据" },
  carrierLogisticsOutbound: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/outbound`, body: OutboundRequest, response: OutboundPage, summary: "读取原出站事件与作业历史" },
  carrierLogisticsOutboundOriginal: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/outbound-original`, body: OutboundOriginalRequest, response: OutboundOriginal, summary: "核对原出站作业及已存结果" },
  carrierLogisticsOutboundCommands: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/outbound-commands`, body: OutboundCommandRequest, response: OutboundCommandPage, summary: "读取已持久的命令出站结果窗口" },
  carrierLogisticsOutboundCommandOriginal: { ...read, purpose: "original_receipt", method: "POST", path: `${path}/outbound-command-original`, body: OutboundCommandOriginalRequest, response: OutboundCommandOriginal, summary: "核对原命令号及双方业务结果" },
  carrierLogisticsIntake: { ...read, permission: "carrier-integrations:operate", startsNewBusiness: true, method: "POST", path: `${path}/intake`, body: ExchangeIntake, response: CommunicationReceipt, summary: "沿原MM20受理历史交换差异" }
} as const;
export function createCarrierLogisticsHttpHandlers<Native extends CarrierSourceNative>(service: ReturnType<typeof createCarrierLogisticsManagement<Native>>) {
  const call = (method: "query" | "original" | "exchanges" | "review" | "intake" | "outbound" | "outboundOriginal" | "outboundCommands" | "outboundCommandOriginal") => (principal: CorePrincipal, raw: unknown, body: unknown) => {
    const p = params.parse(raw); return service[method](principal, p.enterpriseId, p.connectionId, body);
  };
  return { carrierLogisticsCatalog(principal: CorePrincipal, raw: unknown) { const p = params.parse(raw); return service.catalog(principal, p.enterpriseId, p.connectionId); },
    carrierLogisticsChoices(principal: CorePrincipal, raw: unknown, input: unknown) {
      const p = params.parse(raw), query = input && typeof input === "object" && !Array.isArray(input) ? { ...input } as Record<string, unknown> : input;
      if (query && typeof query === "object") for (const key of ["offset", "limit"]) { const value = query as Record<string, unknown>; if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]); }
      return service.choices(principal, p.enterpriseId, p.connectionId, query);
    }, carrierLogisticsAnchor(principal: CorePrincipal, raw: unknown, body: unknown) {
      const p = params.parse(raw); return service.anchor(principal, p.enterpriseId, p.connectionId, body);
    }, carrierLogisticsQuery: call("query"), carrierLogisticsOriginal: call("original"), carrierLogisticsExchanges: call("exchanges"), carrierLogisticsReview: call("review"), carrierLogisticsIntake: call("intake"),
    carrierLogisticsOutbound: call("outbound"), carrierLogisticsOutboundOriginal: call("outboundOriginal"),
    carrierLogisticsOutboundCommands: call("outboundCommands"), carrierLogisticsOutboundCommandOriginal: call("outboundCommandOriginal") };
}
