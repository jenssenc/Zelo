/** 四项R0共用原Task准入/计量和外发门禁；不注册工具、不创建Task/Run/Step/Approval或另一个Runtime。 */
import type { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { MultimodalError } from "../../src/contracts";
import { KnowledgeSearchInput, KnowledgeSearchOutput, PartyResolveInput, PartyResolveOutput, OperationReceiptInput, OperationReceiptOutput,
  PermissionChangeInput, PermissionChangeOutput, type CommonToolCode } from "./contracts";
import type { CommonToolCall, CommonToolIntegration, CommonToolLimits } from "./ports";
import { searchKnowledge } from "./knowledge";
import { resolveParty } from "./parties";
import { readOperationReceipt } from "./receipts";
import { preparePermissionChange } from "./permissions";
const denied = (): never => { throw new MultimodalError("denied", "共用工具缺少当前原Task/主体/范围或可外发的原事实"); };
export function assertCommonContext(call: CommonToolCall) {
  const { context, principal } = call;
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || !["operator", "client"].includes(context.audience) || context.audience !== principal.audience || context.actor.kind !== "user"
    || context.actor.userId !== principal.subjectId || context.scope.kind !== "tenant" || context.scope.tenantId !== principal.tenantId
    || !call.native || typeof call.native.$queryRaw !== "function" || typeof call.revalidate !== "function" || typeof call.release !== "function") return denied();
  if (context.audience === "operator" && "access" in context && (context.access.locationScope.mode !== "all"
    || context.access.dataScope === "store" || context.access.dataScope === "organization" && !context.access.organizationId)) return denied();
}
export class MultimodalCommonTools {
  private readonly limits: CommonToolLimits;
  constructor(private readonly integration: CommonToolIntegration) {
    const limits = integration.limits;
    if (typeof integration.authority?.withCall !== "function" || !Number.isSafeInteger(limits?.maxSourceRows) || limits.maxSourceRows < 1 || limits.maxSourceRows > 50
      || !Number.isSafeInteger(limits.timeoutMs) || limits.timeoutMs < 1 || limits.timeoutMs > 120000
      || !Number.isSafeInteger(limits.maxResultBytes) || limits.maxResultBytes < 2048 || limits.maxResultBytes > 262144) throw new Error("共用工具缺少原动作权威或有界发布限额");
    this.limits = Object.freeze({ ...limits });
  }
  private call<I, O>(tool: CommonToolCode, schema: z.ZodType<I, z.ZodTypeDef, unknown>, output: z.ZodType<O>, raw: unknown,
    run: (input: I, call: CommonToolCall, limits: CommonToolLimits) => Promise<O>) {
    const input = schema.parse(raw);
    return this.integration.authority.withCall({ tool, version: "1", risk: "R0", input: structuredClone(input), limits: this.limits }, async call => {
      assertCommonContext(call); call.signal.throwIfAborted();
      const identity = structuredClone({ principal: call.principal, context: call.context }), native = call.native;
      const check = async () => {
        call.signal.throwIfAborted(); await call.revalidate(); assertCommonContext(call);
        if (call.native !== native || !isDeepStrictEqual(identity, { principal: call.principal, context: call.context })) denied();
      };
      await check();
      const result = output.parse(await run(input, call, this.limits));
      if (Buffer.byteLength(JSON.stringify(result), "utf8") > this.limits.maxResultBytes) denied();
      await check();
      const frozenFacts = structuredClone(result), released = await call.release(structuredClone(result));
      await check();
      // 事实已由本工具最小投影。外发不允许悄悄换操作号、金额、版本或成功状态。
      if (!isDeepStrictEqual(frozenFacts, released)) denied();
      return output.parse(released);
    });
  }
  knowledgeSearch(raw: unknown) { return this.call("multimodal.knowledge.search", KnowledgeSearchInput, KnowledgeSearchOutput, raw, searchKnowledge); }
  partyResolve(raw: unknown) { return this.call("multimodal.party.resolve", PartyResolveInput, PartyResolveOutput, raw, resolveParty); }
  operationReceipt(raw: unknown) { return this.call("multimodal.operation.receipt", OperationReceiptInput, OperationReceiptOutput, raw, readOperationReceipt); }
  permissionChangePrepare(raw: unknown) { return this.call("multimodal.permission.change.prepare", PermissionChangeInput, PermissionChangeOutput, raw, preparePermissionChange); }
}
