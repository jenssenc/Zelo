/** 纯HTTP声明与处理适配；浏览器导入不加载SQL、Nest或写服务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { ContainerUsagePage, ContainerUsageQuery, ContainerUsageReceipt, ContainerUsageReceiptLookup, ContainerUsageSchema,
  DecideContainerReturn, IssueContainerUsage, PresentContainerReturn } from "./contracts";
import type { ContainerUsagePort } from "./services";

const enterprise = z.object({ enterpriseId: Id }).strict();
const target = enterprise.extend({ usageId: Id }).strict(), operation = enterprise.extend({ operationId: Id }).strict();
const base = "enterprises/:enterpriseId/container-usage";
const read = { method: "GET", audience: "operator", permission: "handovers:read", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", audience: "operator", permission: "handovers:manage", purpose: "business", startsNewBusiness: false } as const;
export const CONTAINER_USAGE_HTTP = {
  containerUsagePage: { ...read, path: base, params: enterprise, query: ContainerUsageQuery, response: ContainerUsagePage, summary: "查询本企业负责或接收的用箱周期" },
  containerUsageGet: { ...read, path: `${base}/records/:usageId`, params: target, response: ContainerUsageSchema, summary: "读取原提用、待归还和实际接收" },
  containerUsageReceipt: { ...read, purpose: "original_receipt", path: `${base}/operations/:operationId`, params: operation,
    response: ContainerUsageReceiptLookup, summary: "只读原用箱操作结果" },
  containerUsageIssue: { ...write, path: `${base}/issue`, params: enterprise, body: IssueContainerUsage, response: ContainerUsageReceipt, summary: "登记原箱的实际提用" },
  containerUsagePresent: { ...write, path: `${base}/records/:usageId/present-return`, params: target,
    body: PresentContainerReturn, response: ContainerUsageReceipt, summary: "责任使用方呈交待验的还箱凭证" },
  containerUsageDecide: { ...write, path: `${base}/records/:usageId/decide-return`, params: target,
    body: DecideContainerReturn, response: ContainerUsageReceipt, summary: "指定场站确认实际接收或登记拒收" },
} as const;
export function createContainerUsageHandlers(service: ContainerUsagePort) {
  return {
    list(who: CorePrincipal, params: unknown, input: unknown) {
      const query = Object.fromEntries(Object.entries(z.record(z.unknown()).parse(input ?? {}))
        .map(([key, value]) => [key, (key === "limit" || key === "offset") && typeof value === "string" && /^\d{1,8}$/u.test(value) ? Number(value) : value]));
      return service.list(who, enterprise.parse(params).enterpriseId, ContainerUsageQuery.parse(query));
    },
    read(who: CorePrincipal, params: unknown) {
      const scope = target.parse(params); return service.read(who, scope.enterpriseId, scope.usageId);
    },
    receipt(who: CorePrincipal, params: unknown) {
      const scope = operation.parse(params); return service.receipt(who, scope.enterpriseId, scope.operationId);
    },
    issue(who: CorePrincipal, params: unknown, body: unknown) { return service.issue(who, enterprise.parse(params).enterpriseId, IssueContainerUsage.parse(body)); },
    present(who: CorePrincipal, params: unknown, body: unknown) {
      const scope = target.parse(params); return service.present(who, scope.enterpriseId, scope.usageId, PresentContainerReturn.parse(body));
    },
    decide(who: CorePrincipal, params: unknown, body: unknown) {
      const scope = target.parse(params); return service.decide(who, scope.enterpriseId, scope.usageId, DecideContainerReturn.parse(body));
    },
  };
}
