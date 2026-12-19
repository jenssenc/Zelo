/** 目标只选择当前来源规格和本人分群；连接、名单、知识及外发仍由原领域另行核权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { createCrmSegmentAuthority } from "./segment-platform";
import { PostgresCrmSegments } from "./segment-postgres";
import { requireCrmDiscoverySource, type CrmAcquisitionDiscoverySource } from "./acquisition-discovery-source";
import type { CrmAgentGoalBoundary } from "./agent-goal-contracts";

export function createCrmAgentGoalBoundary<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
  sources?: readonly CrmAcquisitionDiscoverySource<Tx>[];
}) {
  const sources = (input.sources ?? []).map(requireCrmDiscoverySource), authority = createCrmSegmentAuthority(input);
  if (sources.length > 20 || new Set(sources.map(source => source.descriptor.id)).size !== sources.length)
    throw new Error("crm_agent_goal_sources_must_be_unique_and_bounded");
  return Object.freeze({ descriptors: () => sources.map(source => source.descriptor),
    async observe(tx: Tx, who: CorePrincipal, boundary: CrmAgentGoalBoundary) {
      for (const selected of boundary.sources) {
        const source = sources.find(value => value.descriptor.id === selected.id);
        if (!source || source.descriptor.version !== selected.version
          || selected.fields.some(field => !source.descriptor.fields.includes(field)))
          throw new CrmError("denied", "目标所选来源规格已失效，请重新选择当前来源");
      }
      if (boundary.scope.kind === "segment") {
        const lease = await authority.human(tx, who, "read"), store = new PostgresCrmSegments(tx, who.tenantId, who.subjectId);
        const segment = await store.read(boundary.scope.segmentId);
        if (!segment || segment.state !== "active") throw new CrmError("not_found", "目标维护分群不在本人当前已发布范围");
        if (!segment.publication || requestFingerprint(segment.publication) !== requestFingerprint(await store.version(segment.id, segment.publication.version)))
          throw new CrmError("state_conflict", "目标分群的原发布版本不一致");
        if (segment.revision !== boundary.scope.expectedRevision || segment.definitionHash !== boundary.scope.definitionHash
          || boundary.scope.maxCustomers > segment.definition.maxCustomers)
          throw new CrmError("revision_conflict", "目标分群修订或人数边界已变化");
        // 条件可能额外要求活动/邮件读取权。目标引用不授名单、联系点或旧版本读取权。
        const criteria = await authority.human(tx, who, "read", "business", segment.definition.criteria);
        await criteria.revalidate(); await lease.revalidate();
      }
    }
  });
}
