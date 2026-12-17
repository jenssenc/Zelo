/** 每次请求和结果交付复权；选择字段只能收窄真实operator身份，不能构造角色或业务权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { ScopeProof, Selection, denied } from "./contracts";
import type { OperatorIntegration } from "./ports";
export const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
export function operatorIdentity(integration: OperatorIntegration, context: AiExecutionContext) {
  const { principal, authority } = integration.session;
  authority.assertCurrent();
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || authority.audience !== "operator" || principal.audience !== "operator" || context.audience !== "operator"
    || context.actor.kind !== "user" || context.actor.userId !== principal.subjectId || context.scope.kind !== "tenant"
    || context.scope.tenantId !== principal.tenantId) denied();
  return requestFingerprint({ principal, audience: context.audience, actor: context.actor, scope: context.scope,
    access: "access" in context ? context.access : null });
}
export async function withOperator<T>(integration: OperatorIntegration, raw: Selection,
  work: (context: AiExecutionContext, scope: ScopeProof) => Promise<T>, task?: { taskId: string; operation: AiTaskRepositoryOperation }) {
  const selection = Selection.parse(raw), { session, scopes } = integration;
  const read = () => task ? session.authority.actions.resolve(task.taskId, task.operation) : session.authority.identities.resolve();
  const context = await read(), identity = operatorIdentity(integration, context);
  const scope = ScopeProof.parse(await scopes.read(session.principal, selection));
  const check = (value: ScopeProof) => {
    if (!same(value.selection, selection) || value.tenantId !== session.principal.tenantId || value.userId !== session.principal.subjectId
      || value.projection !== (selection.role === "carrier" ? "enterprise_current" : selection.role === "regulator" ? "regulatory_current" : "operations_current")) denied();
  };
  check(scope); const result = await work(context, scope);
  const after = ScopeProof.parse(await scopes.read(session.principal, selection)); check(after);
  if (!same(after, scope) || operatorIdentity(integration, await read()) !== identity) denied();
  return result;
}
