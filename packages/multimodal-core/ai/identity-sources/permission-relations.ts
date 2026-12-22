/** T48读取前沿原MM02服务核企业/客户关系；成员读取有界，超限回原人工页。 */
import { MultimodalService } from "../../src/service";
import { MultimodalError } from "../../src/contracts";
import { commonCoreSources, withCommonCoreSourcesIn } from "../common/core-sources";
import type { PermissionChangeInput } from "../common/contracts";
import type { MultimodalSqlTransaction } from "../../src/postgres";
import type { IdentitySourceBinding } from "./boundary";
import { denied } from "./boundary";

export async function readPermissionRelation<Tx extends MultimodalSqlTransaction>(binding: IdentitySourceBinding<Tx>, query: PermissionChangeInput, maxMemberRows: number) {
  return withCommonCoreSourcesIn({ ...binding, maxMemberRows,
    sources: execution => commonCoreSources(new MultimodalService(execution)) }, async core => {
    const members = query.scope === "enterprise_member" ? await core.enterprise.members(binding.principal, query.enterpriseId)
      : await core.directory.customerMembers(binding.principal, query.enterpriseId, query.customerId);
    if (members.length > maxMemberRows || new Set(members.map(row => row.userId)).size !== members.length
      || members.some(row => row.enterpriseId !== query.enterpriseId || query.scope === "customer_member" && (!("partyId" in row) || row.partyId !== query.customerId))) denied();
    const previous = members.find(row => row.userId === query.targetUserId);
    if ((previous?.revision ?? 0) !== query.expectedRelationRevision) throw new MultimodalError("revision_conflict", "原目标成员关系已变化");
    if (!previous && !query.desired.active) throw new MultimodalError("not_found", "没有可停用的原目标成员");
    return { target: previous ? { userId: previous.userId, revision: previous.revision, active: previous.active, role: previous.role } : null,
      members: members.map(row => ({ userId: row.userId, revision: row.revision, active: row.active, role: row.role })).sort((a, b) => a.userId.localeCompare(b.userId)) };
  });
}
