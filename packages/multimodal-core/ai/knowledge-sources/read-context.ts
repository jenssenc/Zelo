/** 原知识读取的主体与Native围栏；复权不创建身份、事务或新的知识范围。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import type { CommonReadContext } from "../common/ports";
import { multimodalNative, type MultimodalSqlTransaction } from "../../src/postgres";
import type { KnowledgeBinding } from "../../src/knowledge-bindings/contracts";
import type { BindingContext } from "../../src/knowledge-bindings/ports";
import { denied, same } from "../../src/knowledge-bindings/source";

export function knowledgeReadGuard(context: BindingContext, native: MultimodalSqlTransaction,
  active: () => boolean, projection?: KnowledgeBinding["projection"]) {
  const store = context.store, knowledge = context.knowledge, access = context.access, bindings = context.bindings, portal = context.portal;
  const ports = knowledge?.ports, provenance = knowledge?.provenance;
  const principalHash = requestFingerprint(context.principal), contextHash = requestFingerprint(knowledge?.context);
  const accessHash = requestFingerprint(access);
  const current = (call: CommonReadContext) => {
    if (!active()) denied("原知识读取参加者已结束");
    call.signal.throwIfAborted();
    if (!knowledge || context.knowledge !== knowledge || context.store !== store || context.access !== access
      || context.bindings !== bindings || context.portal !== portal || knowledge.ports !== ports || knowledge.provenance !== provenance
      || multimodalNative(store) !== native || context.native !== native || call.native !== native
      || principalHash !== requestFingerprint(context.principal) || accessHash !== requestFingerprint(context.access)
      || contextHash !== requestFingerprint(knowledge.context) || !same(call.principal, context.principal)
      || !same(call.context, knowledge.context)
      || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, call.context, AI_EXECUTION_CONTEXT_SCHEMAS)
      || call.context.actor.kind !== "user" || call.context.actor.userId !== call.principal.subjectId
      || call.context.audience !== call.principal.audience || call.context.scope.kind !== "tenant"
      || call.context.scope.tenantId !== call.principal.tenantId || access.tenantId !== call.principal.tenantId
      || access.userId !== call.principal.subjectId || access.principal && !same(access.principal, call.principal)) denied();
    if (call.principal.audience === "client"
      ? projection !== undefined && !["public", "client"].includes(projection)
      : call.principal.audience !== "operator" || projection === "client") denied();
    if (!("access" in call.context)) denied();
    const scope = call.context.access;
    if (call.principal.audience === "operator" ? scope.locationScope.mode !== "all" || scope.dataScope !== access.dataScope
      || scope.dataScope === "organization" && scope.organizationId !== access.organizationId
      : scope.dataScope !== "own" || scope.locationScope.mode !== "selected" || scope.locationScope.locationIds.length !== 0) denied();
  };
  return async (call: CommonReadContext) => {
    current(call);
    await context.revalidate(); current(call);
    await call.revalidate(); current(call);
  };
}
