/** T24只读唯一原操作及领域当前复权。不可见/缺失/超限均不证明未执行，不补新操作号或重试指令。 */
import type { z } from "zod";
import { MultimodalError } from "../../src/contracts";
import { CommonOriginalReceipt, OperationReceiptOutput, type OperationReceiptInput } from "./contracts";
import type { CommonToolCall, CommonToolLimits } from "./ports";
import { originalTaskEntry } from "./navigation";
export async function readOperationReceipt(input: z.infer<typeof OperationReceiptInput>, call: CommonToolCall, limits: CommonToolLimits) {
  const base = { operationId: input.operationId, retry: "read_original_reference_only", manualEntry: originalTaskEntry(call.principal) };
  const unavailable = (missing: "domain_receipt_source" | "bounded_result_projection" | "original_receipt_not_available") => OperationReceiptOutput.parse({
    ...base, status: "unavailable", original: { status: "unavailable" }, evidence: "unresolved", missing: [missing] });
  const { principal, core } = call;
  let value: unknown;
  if (input.domain === "core") {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "客户原收据须使用所属领域的本人入口");
    value = await core.enterprise.receipt(principal, input.operationId);
  } else if (input.domain === "exceptions") {
    if (principal.audience === "client" && input.enterpriseId !== null || principal.audience === "operator" && input.enterpriseId === null)
      throw new MultimodalError("denied", "异常原收据入口与当前受众不符");
    if (!core.exceptions) return unavailable("domain_receipt_source");
    value = await core.exceptions.readReceipt(principal, input.enterpriseId, input.operationId);
  } else if (input.domain === "address" || input.domain === "account") {
    if (input.domain === "account" && principal.audience !== "client") throw new MultimodalError("denied", "后台不能代读本人账户结果");
    value = await core.profile.originalReceipt(principal, input.operationId, input.domain);
  } else if (input.domain === "portal") value = await core.portal.receipt(principal, input.operationId);
  else {
    if (principal.audience !== "client") throw new MultimodalError("denied", "此原结果投影仅供client本人使用；后台沿core入口复权");
    switch (input.domain) {
      case "orders": value = await core.enterprise.customerOrderReceipt(principal, input.operationId); break;
      case "settlements": value = await core.settlements.receipt(principal, input.enterpriseId, input.customerId, input.operationId); break;
      case "invoices": value = await core.invoices.receipt(principal, input.enterpriseId, input.customerId, input.operationId); break;
      case "benefits": value = await core.benefits.selfReceipt(principal, input.enterpriseId, input.customerId, input.operationId); break;
      case "messages": case "support": case "subscription": value = await core.messages.receipt(principal, input.operationId, input.domain); break;
    }
  }
  const original = CommonOriginalReceipt.parse(value);
  if (original.status !== "recorded") return unavailable("original_receipt_not_available");
  if (original.receipt.operationId !== input.operationId) throw new MultimodalError("operation_conflict", "原收据返回了不同操作引用");
  if (Buffer.byteLength(JSON.stringify(original), "utf8") > limits.maxResultBytes - 1024) return unavailable("bounded_result_projection");
  return OperationReceiptOutput.parse({ ...base, status: "recorded", original, evidence: "original_record", missing: [] });
}
