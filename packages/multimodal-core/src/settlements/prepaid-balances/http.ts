/** 预收用途的闭合HTTP贡献；原身份、Guard、执行器与迁移归中心，资金结果仍走原money入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { SettlementId } from "../contracts";
import { SettlementReceiptSchema } from "../receipt-contracts";
import { CustomerSettlementReceiptSchema } from "../customer-contracts";
import { PreparePrepaidCarryover, PreparePrepaidRefund, PrepaidAssessment, PrepaidCarryover, PrepaidCommand, PrepaidEvent,
  PrepaidLookup, PrepaidPage, PrepaidReceipt, PrepaidView, UsePrepaidBalance } from "./contracts";
import { CustomerPrepaidAssessment, CustomerPrepaidHistory, CustomerPrepaidLookup, CustomerPrepaidPage, CustomerPrepaidReceipt, CustomerPrepaidView } from "./customer-contracts";
import type { PrepaidBalanceServicePort } from "./service";

const scope = z.object({ enterpriseId: SettlementId }).strict(), record = scope.extend({ recordId: SettlementId });
const customer = scope.extend({ customerId: SettlementId }), customerRecord = customer.extend({ recordId: SettlementId });
const business = { kind: z.enum(["transport", "service"]), businessId: SettlementId };
const paging = { state: PrepaidCarryover.shape.state.optional(), offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20) };
const surplus = z.object({ ...business, customerId: SettlementId, movementId: SettlementId }).strict();
const clientSurplus = surplus.omit({ customerId: true });
const list = z.object({ ...business, ...paging, customerId: SettlementId }).strict(), clientList = list.omit({ customerId: true });
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const read = { ...base, method: "GET", permission: "settlements:read" } as const;
const prepare = { ...base, method: "POST", permission: "settlements:prepare" } as const;
const execute = { ...base, method: "POST", permission: "settlements:allocate" } as const;
const self = { audience: "client", purpose: "business", startsNewBusiness: false, permission: "settlements:self" } as const;
const root = "enterprises/:enterpriseId/settlements/prepaid-balances", clientRoot = "enterprises/:enterpriseId/customers/:customerId/finance/prepaid-balances";
export const PREPAID_BALANCE_HTTP = {
  prepaidSurplus: { ...read, path: `${root}/surplus`, params: scope, query: surplus, response: PrepaidAssessment },
  prepaidCarryovers: { ...read, path: root, params: scope, query: list, response: PrepaidPage },
  prepaidCarryoverOperation: { ...read, purpose: "original_receipt", path: `${root}/operations/:operationId`, params: scope.extend({ operationId: SettlementId }), response: PrepaidLookup },
  prepaidCarryover: { ...read, path: `${root}/records/:recordId`, params: record, response: PrepaidView },
  prepaidCarryoverHistory: { ...read, path: `${root}/records/:recordId/history`, params: record, response: z.array(PrepaidEvent) },
  preparePrepaidCarryover: { ...prepare, path: root, params: scope, body: PreparePrepaidCarryover, response: PrepaidReceipt },
  confirmPrepaidCarryover: { ...prepare, path: `${root}/:recordId/confirm`, params: record, body: PrepaidCommand, response: PrepaidReceipt },
  cancelPrepaidCarryover: { ...prepare, path: `${root}/:recordId/cancel`, params: record, body: PrepaidCommand, response: PrepaidReceipt },
  carryPrepaidBalance: { ...execute, path: `${root}/:recordId/carry`, params: record, body: PrepaidCommand, response: PrepaidReceipt },
  usePrepaidBalance: { ...execute, path: `${root}/:recordId/use`, params: record, body: UsePrepaidBalance, response: PrepaidReceipt },
  preparePrepaidRefund: { ...prepare, path: `${root}/refund-drafts`, params: scope, body: PreparePrepaidRefund, response: SettlementReceiptSchema },
  customerPrepaidSurplus: { ...self, method: "GET", path: `${clientRoot}/surplus`, params: customer, query: clientSurplus, response: CustomerPrepaidAssessment },
  customerPrepaidCarryovers: { ...self, method: "GET", path: clientRoot, params: customer, query: clientList, response: CustomerPrepaidPage },
  customerPrepaidCarryoverOperation: { ...self, method: "GET", purpose: "original_receipt", path: `${clientRoot}/operations/:operationId`, params: customer.extend({ operationId: SettlementId }), response: CustomerPrepaidLookup },
  customerPrepaidCarryover: { ...self, method: "GET", path: `${clientRoot}/records/:recordId`, params: customerRecord, response: CustomerPrepaidView },
  customerPrepaidCarryoverHistory: { ...self, method: "GET", path: `${clientRoot}/records/:recordId/history`, params: customerRecord, response: CustomerPrepaidHistory },
  prepareCustomerPrepaidCarryover: { ...self, method: "POST", path: clientRoot, params: customer, body: PreparePrepaidCarryover, response: CustomerPrepaidReceipt },
  confirmCustomerPrepaidCarryover: { ...self, method: "POST", path: `${clientRoot}/:recordId/confirm`, params: customerRecord, body: PrepaidCommand, response: CustomerPrepaidReceipt },
  cancelCustomerPrepaidCarryover: { ...self, method: "POST", path: `${clientRoot}/:recordId/cancel`, params: customerRecord, body: PrepaidCommand, response: CustomerPrepaidReceipt },
  prepareCustomerPrepaidRefund: { ...self, method: "POST", path: `${clientRoot}/refund-drafts`, params: customer, body: PreparePrepaidRefund, response: CustomerSettlementReceiptSchema }
} as const;

/** 逐路由绑定路径主体及闭合body；中心无需自行复制这组字段或遗漏path/body一致性核对。 */
export function bindPrepaidHttpHandlers(service: PrepaidBalanceServicePort) {
  const selection = (params: { enterpriseId: string }, query: z.infer<typeof surplus>) => ({ enterpriseId: params.enterpriseId,
    customerId: query.customerId, business: { kind: query.kind, id: query.businessId }, movementId: query.movementId });
  const queryFor = (query: z.infer<typeof list>) => ({ customerId: query.customerId, business: { kind: query.kind, id: query.businessId },
    offset: query.offset, limit: query.limit, ...(query.state ? { state: query.state } : {}) });
  const commandFor = <T extends { enterpriseId: string; customerId: string }>(params: { enterpriseId: string; customerId?: string }, command: T): T => {
    if (params.enterpriseId !== command.enterpriseId || params.customerId && params.customerId !== command.customerId)
      throw new MultimodalError("denied", "预收办理正文与原路径主体不符"); return command;
  };
  return {
    prepaidSurplus: (principal: CorePrincipal, params: unknown, query: unknown) => service.assess(principal, selection(scope.parse(params), surplus.parse(query))),
    prepaidCarryovers: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, scope.parse(params).enterpriseId, queryFor(list.parse(query))),
    prepaidCarryoverOperation: (principal: CorePrincipal, params: unknown) => { const value = scope.extend({ operationId: SettlementId }).parse(params); return service.operation(principal, value.enterpriseId, value.operationId); },
    prepaidCarryover: (principal: CorePrincipal, params: unknown) => { const value = record.parse(params); return service.get(principal, value.enterpriseId, value.recordId); },
    prepaidCarryoverHistory: (principal: CorePrincipal, params: unknown) => { const value = record.parse(params); return service.history(principal, value.enterpriseId, value.recordId); },
    preparePrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => service.prepare(principal, commandFor(scope.parse(params), PreparePrepaidCarryover.parse(body))),
    confirmPrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = record.parse(params); return service.confirm(principal, value.enterpriseId, value.recordId, PrepaidCommand.parse(body)); },
    cancelPrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = record.parse(params); return service.cancel(principal, value.enterpriseId, value.recordId, PrepaidCommand.parse(body)); },
    carryPrepaidBalance: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = record.parse(params); return service.carry(principal, value.enterpriseId, value.recordId, PrepaidCommand.parse(body)); },
    usePrepaidBalance: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = record.parse(params); return service.use(principal, value.enterpriseId, value.recordId, UsePrepaidBalance.parse(body)); },
    preparePrepaidRefund: (principal: CorePrincipal, params: unknown, body: unknown) => service.refundDraft(principal, commandFor(scope.parse(params), PreparePrepaidRefund.parse(body))),
    customerPrepaidSurplus: (principal: CorePrincipal, params: unknown, query: unknown) => { const value = customer.parse(params); return service.customerAssess(principal, value.enterpriseId, value.customerId, selection(value, { ...clientSurplus.parse(query), customerId: value.customerId })); },
    customerPrepaidCarryovers: (principal: CorePrincipal, params: unknown, query: unknown) => { const value = customer.parse(params); return service.customerPage(principal, value.enterpriseId, value.customerId, queryFor({ ...clientList.parse(query), customerId: value.customerId })); },
    customerPrepaidCarryoverOperation: (principal: CorePrincipal, params: unknown) => { const value = customer.extend({ operationId: SettlementId }).parse(params); return service.customerOperation(principal, value.enterpriseId, value.customerId, value.operationId); },
    customerPrepaidCarryover: (principal: CorePrincipal, params: unknown) => { const value = customerRecord.parse(params); return service.customerGet(principal, value.enterpriseId, value.customerId, value.recordId); },
    customerPrepaidCarryoverHistory: (principal: CorePrincipal, params: unknown) => { const value = customerRecord.parse(params); return service.customerHistory(principal, value.enterpriseId, value.customerId, value.recordId); },
    prepareCustomerPrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = customer.parse(params); return service.customerPrepare(principal, value.enterpriseId, value.customerId, commandFor(value, PreparePrepaidCarryover.parse(body))); },
    confirmCustomerPrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = customerRecord.parse(params); return service.customerConfirm(principal, value.enterpriseId, value.customerId, value.recordId, PrepaidCommand.parse(body)); },
    cancelCustomerPrepaidCarryover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = customerRecord.parse(params); return service.customerCancel(principal, value.enterpriseId, value.customerId, value.recordId, PrepaidCommand.parse(body)); },
    prepareCustomerPrepaidRefund: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = customer.parse(params); return service.customerRefundDraft(principal, value.enterpriseId, value.customerId, commandFor(value, PreparePrepaidRefund.parse(body))); }
  };
}
