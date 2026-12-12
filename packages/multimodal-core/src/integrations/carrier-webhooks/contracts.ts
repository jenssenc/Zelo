/** 首片只登记原委托发出事件；授权对象是原合同ID，orderId用于同一合同范围定位。 */
import { CoreServiceOperationScopeSchema, type CoreServiceOperationTarget } from "@rental-os/core-contracts/service-identities";
import { Id } from "../../enterprise-contracts";
import { fail } from "../carriers/rules";
import { CARRIER_WEBHOOK_SUBSCRIPTION, CARRIER_WEBHOOK_OPERATION } from "./subscription";
export { CARRIER_WEBHOOK_CONNECTOR_ID, CARRIER_WEBHOOK_SUBSCRIPTION, CARRIER_WEBHOOK_OPERATION } from "./subscription";

export function carrierWebhookFields(fields: readonly string[]) {
  if (!fields.includes("orderId") || new Set(fields).size !== fields.length
    || fields.some(field => !CARRIER_WEBHOOK_SUBSCRIPTION.fields.includes(field))) return fail("denied", "委托Webhook须保留原合同定位且只选择登记字段");
}
export function carrierWebhookScope(input: unknown) {
  const scope = CoreServiceOperationScopeSchema.parse(input);
  if (scope.coreId !== "multimodal" || scope.operation !== CARRIER_WEBHOOK_OPERATION.id || scope.version !== 1
    || scope.objects.mode !== "selected" || new Set(scope.objects.ids).size !== scope.objects.ids.length) return fail("denied", "委托事件须选定真实合同及静态操作版本");
  carrierWebhookFields(scope.fields); scope.objects.ids.forEach(id => Id.parse(id));
  return { ...scope, objects: scope.objects };
}
export function carrierWebhookTarget(input: { coreId?: string; type: string; version: number; payload: Record<string, unknown> }, fields: readonly string[],
  purpose: CoreServiceOperationTarget["purpose"]): CoreServiceOperationTarget {
  if (input.coreId !== "multimodal" || input.type !== CARRIER_WEBHOOK_OPERATION.id || input.version !== 1
    || !["business", "original_receipt"].includes(purpose)) return fail("denied", "本连接器只提供原委托发出事件");
  carrierWebhookFields(fields);
  return { coreId: "multimodal", operation: CARRIER_WEBHOOK_OPERATION.id, version: 1, objectId: Id.parse(input.payload.orderId), fields: [...fields], purpose };
}
