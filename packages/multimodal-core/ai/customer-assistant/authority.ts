/** 公共client Task权威和原Core身份只作一致性核对；业务成员/岗位仍由每个原服务复权。 */
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import type { CustomerAssistantSession } from "./ports";
export const customerDenied = (): never => { throw new MultimodalError("denied", "当前本人任务或业务来源不可访问"); };
export const customerMissing = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function customerIdentity(session: CustomerAssistantSession, context: AiExecutionContext) {
  const principal = session.principal;
  if (session.authority.audience !== "client" || principal.audience !== "client" || context.audience !== "client"
    || context.actor.kind !== "user" || context.actor.userId !== principal.subjectId || context.scope.kind !== "tenant"
    || context.scope.tenantId !== principal.tenantId) customerDenied();
  session.authority.assertCurrent();
  return requestFingerprint({ audience: context.audience, actor: context.actor, scope: context.scope,
    access: "access" in context ? context.access : null, principal });
}
export async function withCustomer<Result>(session: CustomerAssistantSession, work: (context: AiExecutionContext) => Promise<Result>,
  task?: { taskId: string; operation: AiTaskRepositoryOperation }) {
  const read = () => task ? session.authority.actions.resolve(task.taskId, task.operation) : session.authority.identities.resolve();
  const context = await read(), before = customerIdentity(session, context), result = await work(context);
  if (customerIdentity(session, await read()) !== before) customerDenied();
  return result;
}
