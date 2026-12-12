/** 将当前独立运营读权、MM02 受理岗位和逐材料释放证明收敛成可比较版本；不授予新的业务权限。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { OperationsCaseContent } from "../../reporting/operations-cases/contracts";
import type { OperationsCaseContext } from "../../reporting/operations-cases/ports";
import { assertOperationsFields, OperationsSourcePage } from "../../reporting/operations/contracts";
import { GovernanceMaterialRelease, GovernanceReleaseAudience, GovernanceResponsibilityDecision,
  type GovernanceContent, type GovernanceIntakeAuthority, type GovernanceResponsibility } from "./contracts";
import type { GovernanceIntakeDependencies } from "./ports";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
export const governanceSourceKey = (value: { dataset: string; enterpriseId: string; id: string }) => `${value.dataset}:${value.enterpriseId}:${value.id}`;
export function assertGovernanceContext(context: OperationsCaseContext, write = false) {
  const { principal, access } = context;
  if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || !access.operationsRead || access.dataScope !== "all" || !access.operationsPermissions?.includes("platform-operations:read")
    || !access.communicationPermissions.includes("support:read")
    || write && (!access.communicationPermissions.includes("support:manage") || !access.communicationPermissions.includes("support:assign")))
    denied("缺少当前独立运营读权或原事项办理权限");
}
export function governanceContent(value: GovernanceContent): GovernanceContent {
  return OperationsCaseContent.parse(Object.fromEntries(Object.keys(OperationsCaseContent.shape).map(key => [key, value[key as keyof GovernanceContent]])));
}
export function createGovernanceIntakeAuthority(input: GovernanceIntakeDependencies) {
  const assigneeIn = async (context: OperationsCaseContext, value: GovernanceResponsibility, target: boolean) => {
    if (!input.communication.sources.assignee) throw new MultimodalError("state_conflict", "原客服岗位与账号权威尚未接入");
    await input.communication.sources.assignee(context, value.enterpriseId, value.assignedUserId);
    if (value.enterpriseId === null) return null; // 平台岗位由上方原 Auth/Guard 权威核实，不能制造企业成员。
    const enterprise = await context.store.find(value.enterpriseId), members = await context.store.members(value.enterpriseId);
    const member = members.find(row => row.userId === value.assignedUserId && row.active);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || !(target ? ["active"] : ["active", "suspended"]).includes(enterprise.state)
      || !member || !["administrator", "business", "operations"].includes(member.role)) return denied("原责任人或拟接收人已无当前企业受理关系");
    return { enterpriseId: enterprise.id, enterpriseRevision: enterprise.revision, member };
  };
  return {
    async resolveIn(context: OperationsCaseContext, raw: GovernanceContent, fresh = false, savedSnapshots?: readonly import("../../reporting/operations/contracts").OperationsRow[]): Promise<GovernanceIntakeAuthority> {
      assertGovernanceContext(context); const content = governanceContent(raw), { store, access } = context;
      if (new Set(content.sources.map(governanceSourceKey)).size !== content.sources.length) return denied("治理来源不得重复");
      const operations = await input.operations.authority(store, access);
      if (operations.tenantId !== access.tenantId || operations.userId !== access.userId || !operations.version || operations.version.length > 191
        || new Set(operations.enterpriseIds).size !== operations.enterpriseIds.length || !operations.enterpriseIds.includes(content.responsibleEnterpriseId))
        return denied("当前运营企业范围或授权版本不可用");
      const rawDecision = await input.authorities.responsibilityIn(context, content);
      if (!rawDecision) throw new MultimodalError("state_conflict", "原治理责任来源未提供当前受理和分派依据");
      const decision = GovernanceResponsibilityDecision.parse(rawDecision), contentHash = requestFingerprint(content);
      if (decision.tenantId !== access.tenantId || decision.userId !== access.userId || decision.contentHash !== contentHash
        || requestFingerprint(decision.sources) !== requestFingerprint(content.sources) || decision.target.enterpriseId !== content.responsibleEnterpriseId
        || decision.target.assignedUserId !== content.assigneeUserId || decision.target.dueAt !== content.dueAt
        || decision.current.enterpriseId && !operations.enterpriseIds.includes(decision.current.enterpriseId)) return denied("原责任证明与当前材料或接收范围不符");
      const current = await assigneeIn(context, decision.current, false), target = await assigneeIn(context, decision.target, true);
      const audience = GovernanceReleaseAudience.parse({ visibility: "support_shared", requesterUserId: access.userId,
        currentEnterpriseId: decision.current.enterpriseId, currentAssigneeUserId: decision.current.assignedUserId,
        pendingEnterpriseId: decision.target.enterpriseId, pendingAssigneeUserId: decision.target.assignedUserId });
      const materials: GovernanceMaterialRelease[] = [];
      for (const source of content.sources) {
        if (!operations.enterpriseIds.includes(source.enterpriseId) || !operations.datasets.includes(source.dataset)) return denied("材料超出当前独立运营范围");
        const enterprise = await store.find(source.enterpriseId);
        if (!enterprise || enterprise.tenantId !== access.tenantId) return denied("原材料企业归属已失效");
        const page = OperationsSourcePage.parse(await input.operations.page(store, { ...access, operationsEnterpriseIds: operations.enterpriseIds }, source.enterpriseId,
          { dataset: source.dataset, enterpriseId: source.enterpriseId, recordId: source.id, offset: 0, limit: 1 }));
        if (page.total !== 1 || page.rows.length !== 1 || page.missing.length || governanceSourceKey(page.rows[0]) !== governanceSourceKey(source))
          return denied("原材料当前对象不可见或来源不完整");
        assertOperationsFields(page.rows[0]);
        const rawMaterial = await input.authorities.materialIn(context, { content, source, responsibility: decision, audience,
          snapshot: !fresh ? savedSnapshots?.find(row => governanceSourceKey(row) === governanceSourceKey(source)) : undefined });
        if (!rawMaterial) return denied("该项原材料尚无向责任方释放的当前许可");
        const material = GovernanceMaterialRelease.parse(rawMaterial), row = material.snapshot;
        assertOperationsFields(row);
        if (material.tenantId !== access.tenantId || material.userId !== access.userId || material.contentHash !== contentHash
          || requestFingerprint(material.audience) !== requestFingerprint(audience) || requestFingerprint(material.source) !== requestFingerprint(source)
          || governanceSourceKey(row) !== governanceSourceKey(source) || row.revision !== source.revision || row.sourceVersion !== source.sourceVersion
          || row.fields.some(field => !operations.fields.includes(field.code))) return denied("材料原版本、字段或共享受众释放证明不匹配");
        const currentRow = { ...page.rows[0], fields: page.rows[0].fields.filter(field => operations.fields.includes(field.code)) };
        if (fresh && requestFingerprint(currentRow) !== requestFingerprint(row))
          throw new MultimodalError("revision_conflict", "原治理材料已变化，请重新读取并准备");
        materials.push(material);
      }
      const facts = { operationsVersion: operations.version, responsibility: decision, audience, materials };
      return { ...facts, version: requestFingerprint({ ...facts, current, target }) };
    }
  };
}
