/** 原领域执行/收据与双方观察同事务提交；重复终态回读原结果，unknown不产生新操作或尝试。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationEventRetention, AutomationExecutionRetention, AutomationTransaction } from "@rental-os/platform-server/automation";
import { CarrierBusinessOutcome } from "../carriers/contracts";
import { CarrierRemoteResult, type CarrierOutboundAuthority } from "../carriers/outbound";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { OutboundDomainResult, OutboundResultSnapshot } from "./contracts";
import type { OutboundResultOptions } from "./ports";
import { PostgresCarrierOutboundResultRepository } from "./postgres";
import { outboundResultBasisIn } from "./basis";
import { originalReceiptIndexIn } from "./receipts";
import { createOutboundRequests } from "./requests";
import { createCarrierOutboundResultReader } from "./reader";
const terminal = (state: string) => state === "completed" || state === "rejected";
export function createCarrierOutboundResults<Native extends AutomationTransaction>(options: OutboundResultOptions<Native>) {
  const repository = (context: CarrierContext<Native>, write: boolean) => {
    const result = options.repositoryIn?.(context, write) ?? new PostgresCarrierOutboundResultRepository(context.native, context.tenantId, write);
    if (result.native !== context.native || result.tenantId !== context.tenantId || "$transaction" in context.native) return fail("denied", "出站结果仓储必须属于同一原Native");
    return result;
  };
  const requests = createOutboundRequests(options, repository);
  const reader = createCarrierOutboundResultReader<Native>({ repositoryIn: repository });
  const applyResultIn: CarrierOutboundAuthority<Native>["applyResultIn"] = async (native, original, invocation, raw, observation) => {
    const context = await options.joinIn(native, invocation.actor.tenantId, true);
    if (context.native !== native || context.tenantId !== invocation.actor.tenantId) return fail("denied", "原出站结果不能另开事务或更换租户");
    const basis = await outboundResultBasisIn(context, original, invocation, observation, { id: options.actionId, version: options.version }), b = basis.binding,
      remote = CarrierRemoteResult.parse(raw), store = repository(context, true), previous = await store.read(b.operationId, true);
    if (remote.operationId !== b.operationId || remote.business && remote.business.originalOperationId !== b.operationId) return fail("operation_conflict", "远端结果不是原操作");
    if (previous && (requestFingerprint(previous.binding) !== requestFingerprint(b) || basis.attempt < previous.attempt || basis.fence < previous.fence))
      return fail("operation_conflict", "原操作、原目标或作业关联不能替换");
    if (previous && basis.attempt > previous.attempt && (previous.remote.technical !== "not_received" || !["rejected", "unavailable"].includes(previous.local.state)))
      return fail("state_conflict", "已发生或未知的原外发只能核对原尝试");
    {
      const request = b.kind === "command" ? await store.commandRequest(b.operationId) : await store.eventRequest(b.operationId);
      if (!request && !previous || request && requestFingerprint(request.binding) !== requestFingerprint(b))
        return fail("state_conflict", "原出站准备来源缺失或与本次结果不符");
    }
    const readDomain = async () => {
      const raw = await options.domain.readOriginalIn(native, original, invocation);
      if (!raw) return undefined;
      const value = OutboundDomainResult.parse(raw), r = value.receipt;
      if (r.tenantId !== b.tenantId || r.enterpriseId !== b.enterpriseId || r.operationId !== b.operationId || r.actorId !== b.actorId
        || value.outcome.originalOperationId !== b.operationId) return fail("state_conflict", "原领域收据的主体或操作不符");
      const index = await originalReceiptIndexIn(native, b.tenantId, b.operationId);
      if (!index || requestFingerprint(index) !== requestFingerprint(r)) return fail("state_conflict", "业务结果没有准确的原operations收据");
      return value;
    };
    let domain = await readDomain();
    // 已有原业务终态只观察；远端迟来或重复回执不能重办同号业务。
    const local = domain && terminal(domain.outcome.state) ? domain.outcome
      : CarrierBusinessOutcome.parse(await options.domain.applyResultIn(native, original, invocation, remote, observation));
    if (local.originalOperationId !== b.operationId) return fail("operation_conflict", "原领域返回其他操作结果");
    domain = await readDomain();
    if (domain ? requestFingerprint(domain.outcome) !== requestFingerprint(local) : !["unknown", "unavailable"].includes(local.state))
      return fail("state_conflict", "业务结果缺少对应的原领域收据");
    // 外部查询和领域回调完成后再核原领取围栏，失效必须让整个事务失败。
    const refreshed = await outboundResultBasisIn(context, original, invocation, observation, { id: options.actionId, version: options.version });
    if (refreshed.fence !== basis.fence || requestFingerprint(refreshed.binding) !== requestFingerprint(b)) return fail("state_conflict", "记录结果前原派发围栏已变化");
    const same = previous && previous.attempt === basis.attempt && previous.fence === basis.fence && previous.purpose === observation.purpose
      && requestFingerprint({ remote: previous.remote, local: previous.local, receipt: previous.domainReceipt }) === requestFingerprint({ remote, local, receipt: domain?.receipt ?? null });
    if (same) return previous.local;
    const snapshot = OutboundResultSnapshot.parse({ ...refreshed, revision: (previous?.revision ?? 0) + 1, purpose: observation.purpose,
      remote, local, domainReceipt: domain?.receipt ?? null });
    if (!previous) await store.insert(b);
    await store.append(snapshot, previous?.revision ?? 0);
    return local;
  };
  const retainedIn = async (native: Native, tenantId: string) => {
    const context = await options.joinIn(native, tenantId, false);
    if (context.native !== native || context.tenantId !== tenantId) return fail("denied", "原结果保留检查须加入同一Native");
    return repository(context, false);
  };
  const eventRetention: AutomationEventRetention<Native> = { id: "multimodal-carrier-results",
    async retain(native, tenantId, eventId) { return (await retainedIn(native, tenantId)).retainEvent(eventId); } };
  const executionRetention: AutomationExecutionRetention<Native> = { id: "multimodal-carrier-results",
    async retain(native, tenantId, executionId) { return (await retainedIn(native, tenantId)).retainExecution(executionId); } };
  const composeAuthority = (authority: Pick<CarrierOutboundAuthority<Native>, "withCurrentAuthority" | "loadIn">): CarrierOutboundAuthority<Native> => ({
    withCurrentAuthority: authority.withCurrentAuthority.bind(authority), loadIn: authority.loadIn.bind(authority),
    recordPreparedIn: requests.recordPreparedIn, applyResultIn });
  return { ...reader, recordPreparedIn: requests.recordPreparedIn, applyResultIn, composeAuthority, eventRetention, executionRetention };
}
