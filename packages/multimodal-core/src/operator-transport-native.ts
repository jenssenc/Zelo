/** 承运商原Task的Core事务桥；只绑定原持有的Native，业务动作、发布及成果释放仍由各自原参加者决定。 */
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { OperatorTransportTaskLocation } from "./ai/transport/task-tools";
import type { TransportCoreScope, TransportToolServices } from "./ai/transport/ports";
import { TRANSPORT_TOOL_DEFINITIONS, type TransportToolCode } from "./ai/transport/contracts";
import { MultimodalError, type Permission } from "./contracts";
import { createPostgresMultimodalExecution, createPostgresMultimodalRepository, lockMultimodalTenant } from "./postgres";
import type { MultimodalAccess, MultimodalRepository, MultimodalService } from "./service";

export interface OperatorTransportCoreContext {
  principal: CorePrincipal; context: AiExecutionContext; store: MultimodalRepository; access: MultimodalAccess;
  services: MultimodalService;
  /** 仅当前宿主已有的原服务；在本回调Native内调用，缺政策／线路等来源不补adapter。 */
  toolServices: Readonly<TransportToolServices>;
  /** 从当前原Core授权取得；Task的空地点投影不授予业务数据范围。 */
  coreScope: Readonly<TransportCoreScope>;
  revalidate(): Promise<void>;
}
const denied = (): never => { throw new MultimodalError("denied", "原承运Task与当前Core主体、范围或Native不一致"); };
const subjectKey = ({ requestId: _id, authorizedAt: _at, ...context }: AiExecutionContext) => requestFingerprint(context);
const coreScope = (access: MultimodalAccess): TransportCoreScope => ({ tenantId: access.tenantId, userId: access.userId,
  dataScope: access.dataScope, organizationId: access.organizationId });

export function createOperatorTransportNativeSource<Native extends PlatformCoreTransaction>(input: {
  principals: { current(): CorePrincipal };
  authorize: Parameters<typeof createPostgresMultimodalExecution<Native>>[1]["authorize"];
  withNativeIn<T>(native: Native, work: () => Promise<T>): Promise<T>;
  services: MultimodalService;
}) {
  const service = input.services;
  const toolServices: Readonly<TransportToolServices> = Object.freeze({ orders: service.orders, plans: service.transportPlans,
    waybills: service.waybills, containers: service.containers, exceptions: service.exceptions, safety: service.resourceSafety,
    billing: service.billing, benefits: service.benefits, eventDrafts: service.transportEventDrafts, etas: service.planEtas });
  return (authority: PublicAccountTaskAuthority) => {
    if (authority?.audience !== "operator" || typeof authority.actionOn !== "function" || typeof authority.assertCurrent !== "function") return denied();
    return Object.freeze({ async withCoreIn<Result>(transaction: Parameters<PublicAccountTaskAuthority["actionOn"]>[0],
      taskContext: AiExecutionContext, request: { tool: TransportToolCode; version: "1"; location: OperatorTransportTaskLocation; permission: Permission },
      work: (context: OperatorTransportCoreContext) => Promise<Result>): Promise<Result> {
      const fixed = structuredClone(request), context = structuredClone(taskContext);
      const definition = TRANSPORT_TOOL_DEFINITIONS.find(tool => tool.code === fixed.tool && tool.version === fixed.version);
      if (!definition || definition.risk === "R2" || definition.code === "multimodal.demand.draft.save") return denied();
      const identity = subjectKey(context), native = transaction as unknown as Native;
      let active = true;
      const current = async () => {
        if (!active || subjectKey(context) !== identity) return denied();
        authority.assertCurrent();
        const actual = await authority.actionOn(transaction, fixed.location.taskId, "transition_task"), principal = input.principals.current();
        if (actual.audience !== "operator" || actual.scope.kind !== "tenant" || actual.actor.kind !== "user"
          || subjectKey(actual) !== identity || principal.audience !== "operator"
          || principal.tenantId !== actual.scope.tenantId || principal.subjectId !== actual.actor.userId) return denied();
        return principal;
      };
      try {
        const principal = await current(), writable = definition.risk === "R1";
        const authorize = async () => {
          await current();
          const access = await input.authorize(native, { principal, permission: fixed.permission, purpose: "business", write: writable });
          if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || access.supervisionRead) return denied();
          return access;
        };
        const access = await authorize(), scope = Object.freeze(coreScope(access)), scopeHash = requestFingerprint(scope);
        await lockMultimodalTenant(native, principal.tenantId, writable);
        const store = createPostgresMultimodalRepository(native, principal.tenantId, writable);
        const revalidate = async () => {
          if (requestFingerprint(coreScope(await authorize())) !== scopeHash) return denied();
          await access.revalidate(); await current();
        };
        return await input.withNativeIn(native, async () => {
          await revalidate();
          const result = await work({ principal, context, store, access, services: input.services, toolServices, coreScope: scope, revalidate });
          await revalidate(); return result;
        });
      } finally { active = false; }
    } });
  };
}
