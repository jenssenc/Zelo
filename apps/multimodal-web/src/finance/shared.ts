/** 财务客户贡献复用原Client Lifetime与稳定操作引用，不自行建立网络、会话或执行通道。 */
import { ClientError, type ClientAction, type ClientActionField, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientRoute, type ClientText } from "@rental-os/platform-client-contracts";
export const financeText = (zh: string, en: string): ClientText => ({ "zh-CN": zh, "en-US": en });
export const financeField = (name: string, zh: string, en: string, kind: "text" | "textarea" = "text", maxLength = 191): ClientActionField =>
  ({ name, label: financeText(zh, en), kind, maxLength, required: true });
function sameReference(value: ClientOperationReference, expected: ClientOperationReference) {
  return value.operationKey === expected.operationKey && value.coreId === expected.coreId && value.routeId === expected.routeId
    && value.actionId === expected.actionId && value.targetId === expected.targetId;
}
function originalResult(value: ClientOperationResult, reference: ClientOperationReference, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (!sameReference(value.reference, reference)) throw new ClientError("unavailable"); return value;
}
export function financeAction(routeId: string, id: string, label: ClientText, fields: readonly ClientActionField[], prepare: ClientAction["prepare"], readReceipt: ClientAction["readReceipt"]): ClientAction {
  return { id, label, fields,
    prepare: async (request, values, scope, lifetime) => {
      lifetime.assertCurrent();
      const prepared = await prepare({ ...request, params: { ...request.params } }, { ...values }, scope, lifetime);
      lifetime.assertCurrent();
      const reference = Object.freeze({ ...prepared.reference });
      if (reference.coreId !== "multimodal" || reference.routeId !== routeId || reference.actionId !== id || !reference.operationKey || !reference.targetId)
        throw new ClientError("unavailable");
      return { reference, execute: async current => { current.assertCurrent(); return originalResult(await prepared.execute(current), reference, current); } };
    },
    readReceipt: async (reference, scope, lifetime) => {
      lifetime.assertCurrent();
      if (reference.coreId !== "multimodal" || reference.routeId !== routeId || reference.actionId !== id) throw new ClientError("unavailable");
      return originalResult(await readReceipt(reference, scope, lifetime), reference, lifetime);
    }
  };
}
export function financeRoute(id: string, label: ClientText, load: ClientRoute["load"], actions: ClientAction[] = []): ClientRoute {
  return { id, label, navigation: false, searchable: false, actions, load: async (request, scope, lifetime) => {
    lifetime.assertCurrent(); const data = await load(request, scope, lifetime); lifetime.assertCurrent(); return data;
  } };
}
