/** 最终退回静态子域路由；身份和数量仍在原Exceptions Native核对，观察不写入。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "./contracts";
import { ConfirmReverseReturn, RecordReverseReturnHandover, ReverseReturnSending, ReverseReturnSendingQuery, ReverseReturnSendingRecord, ReverseReturnCustomerPreparation } from "./reverse-return-contracts";
import type { MultimodalExceptionsService } from "./service";
const owned = z.object({ enterpriseId: z.string().uuid(), id: z.string().uuid() }).strict(), id = owned.omit({ enterpriseId: true });
const base = { purpose: "business", startsNewBusiness: false } as const;
export const REVERSE_RETURN_HTTP = {
  exceptionsReverseReturnSendingRecord: { ...base, method: "GET", permission: "exceptions:read", path: "enterprises/:enterpriseId/transport-reverse-returns/:id/sending-preparation",
    params: owned, response: ReverseReturnSendingRecord, summary: "实际保管企业读取本份退回交出材料" },
  customerExceptionsReverseReturnPreparation: { ...base, method: "GET", audience: "client", permission: "orders:self", path: "my/transport/dispositions/:id/reverse-return-preparation",
    params: id, response: ReverseReturnCustomerPreparation, summary: "货主核对原最终接收人、本批量和实际交出依据" },
  exceptionsReverseReturnSending: { ...base, method: "GET", permission: "exceptions:read", path: "enterprises/:enterpriseId/transport-reverse-returns/waybills/:id/sending",
    params: owned, query: ReverseReturnSendingQuery, response: ReverseReturnSending, summary: "读取本方逆向运单已接受退回方案的最小交出材料" },
  exceptionsReverseReturnHandover: { ...base, method: "POST", permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-reverse-returns/:id/handover",
    params: owned, body: RecordReverseReturnHandover, response: ExceptionsReceiptSchema, summary: "实际保管企业记录本批交出，待货主核实收回" },
  exceptionsReverseReturnObserve: { ...base, method: "POST", permission: "exceptions:read", purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-reverse-returns/:id/observe",
    params: owned, body: RecordReverseReturnHandover, response: ExceptionsReceiptLookup, summary: "按完整原交出命令只读恢复同号结果" },
  customerExceptionsReverseReturn: { ...base, method: "POST", audience: "client", permission: "orders:self", path: "my/transport/dispositions/:id/confirm-reverse-return",
    params: id, body: ConfirmReverseReturn, response: ExceptionsReceiptSchema, summary: "货主逐行核实指定接收人已收回原逆向货物" }
} as const;
export function createReverseReturnHandlers(service: MultimodalExceptionsService) {
  return {
    exceptionsReverseReturnSendingRecord: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return service.reverseReturnExecution.sendingRecord(principal, value.enterpriseId, value.id); },
    customerExceptionsReverseReturnPreparation: (principal: CorePrincipal, params: unknown) => service.reverseReturnExecution.customerPreparation(principal, id.parse(params).id),
    exceptionsReverseReturnSending: (principal: CorePrincipal, params: unknown, query: unknown) => {
      const value = owned.parse(params), input = z.record(z.unknown()).parse(query ?? {});
      for (const key of ["offset", "limit"]) if (typeof input[key] === "string" && /^\d+$/.test(input[key] as string)) input[key] = Number(input[key]);
      return service.reverseReturnExecution.sending(principal, value.enterpriseId, value.id, input);
    },
    exceptionsReverseReturnHandover: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return service.reverseReturnExecution.handover(principal, value.enterpriseId, value.id, body); },
    exceptionsReverseReturnObserve: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return service.reverseReturnExecution.observeHandover(principal, value.enterpriseId, value.id, body); },
    customerExceptionsReverseReturn: (principal: CorePrincipal, params: unknown, body: unknown) => service.reverseReturnExecution.confirm(principal, id.parse(params).id, body)
  };
}
