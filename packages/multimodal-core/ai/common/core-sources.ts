/** 原Core读取参加者：服务仍走原方法和权限，不开第二事务、不写原操作账。生命周期由原Native持有者控制。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../src/contracts";
import { withMultimodalNative, type MultimodalSqlTransaction } from "../../src/postgres";
import type { ExecutionRequest, MultimodalAccess, MultimodalExecution, MultimodalRepository, MultimodalService } from "../../src/service";
import type { CommonCoreSources } from "./ports";
import { boundedMemberReadsIn } from "./bounded-members";

export function commonCoreSources(service: MultimodalService, exceptions?: CommonCoreSources["exceptions"]): CommonCoreSources {
  return { enterprise: { page: service.page.bind(service), get: service.get.bind(service), members: service.members.bind(service),
    receipt: service.receipt.bind(service), customerOrderReceipt: service.customerOrderReceipt.bind(service) },
    directory: { page: service.directory.page.bind(service.directory), get: service.directory.get.bind(service.directory), customerMembers: service.directory.customerMembers.bind(service.directory) },
    settlements: { receipt: service.settlements.customer.receipt.bind(service.settlements.customer) },
    invoices: { receipt: service.invoices.customer.receipt.bind(service.invoices.customer) }, benefits: { selfReceipt: service.benefits.selfReceipt.bind(service.benefits) },
    profile: { originalReceipt: service.customerProfile.originalReceipt.bind(service.customerProfile) },
    messages: { receipt: service.customerCommunications.receipt.bind(service.customerCommunications) }, portal: { receipt: service.portal.receipt.bind(service.portal) },
    ...(exceptions ? { exceptions } : {}) };
}
export async function withCommonCoreSourcesIn<T>(input: {
  native: MultimodalSqlTransaction; store: MultimodalRepository; principal: CorePrincipal;
  maxMemberRows: number;
  /** 复用composeMultimodalPlatformHost原authorize参加者，逐权限核原身份/Core绑定/当前关系；不能恒真。 */
  authorizeIn(native: MultimodalSqlTransaction, request: ExecutionRequest): Promise<MultimodalAccess & { revalidate(): Promise<void> }>;
  /** 中心以此只读execution构造原MultimodalService，保留其真实依赖；不能传另起连接的原普通单例。 */
  sources(execution: MultimodalExecution): CommonCoreSources;
}, work: (sources: CommonCoreSources) => Promise<T>): Promise<T> {
  return withMultimodalNative(input.store, async actual => {
    if (actual !== input.native) throw new MultimodalError("denied", "共用工具与Core必须参加同一原Native");
    const memberReads = boundedMemberReadsIn(input.store, actual, input.principal.tenantId, input.maxMemberRows);
    let active = true;
    const leases: Array<{ revalidate(): Promise<void> }> = [];
    const execution: MultimodalExecution = { async run(request, callback) {
      if (!active || request.write || request.startsNewBusiness || request.administratorId || request.enablingMember
        || request.principal.audience !== input.principal.audience || request.principal.subjectId !== input.principal.subjectId
        || request.principal.tenantId !== input.principal.tenantId)
        throw new MultimodalError("denied", "共用R0参加者不能写入、换主体或逃离原事务");
      const access = await input.authorizeIn(actual, request);
      if (!active || access.userId !== input.principal.subjectId || access.tenantId !== input.principal.tenantId)
        throw new MultimodalError("denied", "Core原读取授权与当前Task主体不符");
      leases.push(access);
      const store = request.permission === "members:read" || request.permission === "customer-members:read" ? memberReads : input.store;
      const result = await callback(store, { ...access, principal: input.principal });
      await access.revalidate();
      if (!active) throw new MultimodalError("denied", "原读取事务已结束");
      return result;
    } };
    try { const result = await work(input.sources(execution)); for (const lease of leases) await lease.revalidate(); return result; }
    finally { active = false; }
  });
}
