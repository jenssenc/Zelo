/** 原Task创建/回读源参加者。只在同Native当前主体和原Core锁内确定唯一分析所属人，不另存意图账。 */
import type { Prisma } from "@prisma/client";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiTaskCreationAuthority, AiTaskCreationReceiptAuthority } from "@rental-os/ai-native-server/task-persistence";
import { MultimodalError } from "../../src/contracts";
import { EVENT_SCENES, EventTaskRequest, eventInputHash, eventInputRef, eventTaskLocator, type EventWorkItem } from "./contracts";
import type { EventContext, EventTaskAuthority } from "./ports";
import type { MultimodalEventConsumerService } from "./service";

function identityMatches(context: EventContext, identity: AiExecutionContext) {
  // 已有公共operator/client单任务权威均为真实user/tenant。持久worker委托不可伪装这两种身份。
  if (identity.actor.kind !== "user" || identity.actor.userId !== context.access.userId || identity.audience !== context.principal.audience
    || identity.scope.kind !== "tenant" || identity.scope.tenantId !== context.access.tenantId)
    throw new MultimodalError("denied", "原Task权威与当前Core主体不符");
}
export function createEventTaskSources(service: MultimodalEventConsumerService, authority: EventTaskAuthority) {
  const current = async <T>(request: EventTaskRequest, purpose: "create" | "read_original", native: Prisma.TransactionClient | undefined,
    work: (item: EventWorkItem, context: EventContext, identity: AiExecutionContext) => Promise<T>) => {
    const command = EventTaskRequest.parse(request);
    return authority.withCurrent(native, purpose, command, async (context, identity) => {
      identityMatches(context, identity);
      if (native) await authority.natives.withNative(context, async actual => {
        if (actual !== native) throw new MultimodalError("denied", "Task与Core源复核不在同一原Native");
        if (purpose === "create") {
          const lock = await native.$queryRaw<Array<{ tenant_id: string }>>`SELECT "tenant_id" FROM "multimodal_tenant_locks" WHERE "tenant_id"=${context.access.tenantId} FOR UPDATE`;
          if (lock.length !== 1 || lock[0].tenant_id !== context.access.tenantId) throw new MultimodalError("state_conflict", "原Core事务锁不存在");
        }
      });
      const item = await service.resolveInputIn(context, command.inputRef);
      if (EVENT_SCENES[item.scenario].code !== command.sceneCode || eventInputRef(item) !== command.inputRef)
        throw new MultimodalError("denied", "原事件不能改场景或目标");
      if (purpose === "create" && item.state !== "pending") throw new MultimodalError("revision_conflict", "原事件已经变更或处理，只可读原结果");
      return work(item, context, identity);
    });
  };
  const proof = (item: EventWorkItem, context: AiExecutionContext) => ({ context, sceneCode: EVENT_SCENES[item.scenario].code,
    sceneVersion: EVENT_SCENES[item.scenario].version, inputRef: eventInputRef(item), inputRevision: item.target.revision, inputHash: eventInputHash(item) });
  const creation: AiTaskCreationAuthority = {
    resolve: (sceneCode, inputRef, native) => current(EventTaskRequest.parse({ sceneCode, inputRef }), "create", native,
      async (item, _context, identity) => ({ ...proof(item, identity), creationAllowed: true })),
    assertCreationOpen: (native, command, grant) => current(EventTaskRequest.parse({ sceneCode: command.sceneCode, inputRef: command.inputRef }), "create", native,
      async (item, context, identity) => {
        if (command.creationKey !== item.key || grant.inputHash !== eventInputHash(item) || grant.inputRevision !== item.target.revision
          || grant.sceneVersion !== EVENT_SCENES[item.scenario].version) throw new MultimodalError("operation_conflict", "原Task输入或意图键冲突");
        identityMatches(context, grant.context);
        // 原Task唯一键含owner；在原租户锁下补跨owner核验，所有事件入口都必须经过本参加者。
        const existing = await native.aiTask.findMany({ where: { creationKey: item.key, scope: { is: { tenantId: item.tenantId } } }, take: 2,
          select: { id: true, scopeId: true, scopeKind: true, ownerKind: true, ownerId: true, audience: true, sceneCode: true,
            sceneVersion: true, inputRef: true, inputRevision: true, inputHash: true } });
        if (existing.length > 1 || existing.some(row => row.ownerKind !== "USER" || row.ownerId !== context.access.userId
          || row.audience !== context.principal.audience.toUpperCase() || row.scopeId !== grant.scopeId || row.scopeKind !== "TENANT"
          || row.sceneCode !== command.sceneCode || row.sceneVersion !== grant.sceneVersion || row.inputRef !== command.inputRef
          || row.inputRevision !== grant.inputRevision || row.inputHash !== grant.inputHash))
          throw new MultimodalError("operation_conflict", "同一原对象意图已有其他执行所属人，请读原业务状态");
        await authority.assertAnalysisIn(native, item, identity);
        // 等待原锁期间对象可能被办理；重新读完整来源，不能拿锁前版本创建任务。
        const again = await service.resolveInputIn(context, command.inputRef);
        if (again.state !== "pending" || eventInputHash(again) !== eventInputHash(item) || again.currentRevision !== item.currentRevision)
          throw new MultimodalError("revision_conflict", "原对象在Task创建前已变化");
      }),
    registerActions: authority.registerActions.bind(authority)
  };
  const creationReceipt: AiTaskCreationReceiptAuthority = { resolve: (sceneCode, inputRef) =>
    current(EventTaskRequest.parse({ sceneCode, inputRef }), "read_original", undefined, async (item, _context, identity) => proof(item, identity)) };
  return { creation, creationReceipt, readCurrent: (request: EventTaskRequest) => current(request, "read_original", undefined,
    async item => ({ item, locator: eventTaskLocator(item) })) };
}
