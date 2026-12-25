/** 创建及分派只委托 MM20 原生产者；本参加者仅复权、核原收据，不保存工单或调度事件。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { EnterpriseMemberSchema, MultimodalError } from "../../contracts";
import { CommunicationReceipt, SupportCase } from "../contracts";
import { OperationsCaseAssignee, OperationsCaseDraft, SubmitOperationsCase } from "../../reporting/operations-cases/contracts";
import { assertOperationsCaseDraft } from "../../reporting/operations-cases/postgres";
import type { OperationsCaseContext, OperationsCaseSources } from "../../reporting/operations-cases/ports";
import { assertGovernanceContext, createGovernanceIntakeAuthority, governanceContent } from "./authority";
import type { GovernanceIntakeAuthority } from "./contracts";
import type { GovernanceIntakeDependencies } from "./ports";
export function governanceSubmissionFingerprint(context: Pick<OperationsCaseContext, "principal">, command: SubmitOperationsCase) {
  return requestFingerprint({ principal: context.principal, action: "governance-support-create-assign", command });
}
const conflict = (message: string): never => { throw new MultimodalError("operation_conflict", message); };
export function createGovernanceIntakeSources(input: GovernanceIntakeDependencies): OperationsCaseSources {
  const authority = createGovernanceIntakeAuthority(input), clock = input.clock ?? (() => new Date());
  const assertCaseIn: OperationsCaseSources["assertCaseIn"] = async (context, id) => {
    assertGovernanceContext(context); const value = await context.store.communications.support(id);
    if (!value) throw new MultimodalError("not_found", "原治理事项不存在或不可见");
    await input.communication.assertSupport(context, SupportCase.parse(value));
  };
  const originalIn = async (context: OperationsCaseContext, command: SubmitOperationsCase, draft: OperationsCaseDraft, facts?: GovernanceIntakeAuthority) => {
    const original = await context.store.communications.operation(command.operationId);
    if (original.status === "absent") return undefined;
    if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId
      || original.receipt.fingerprint !== governanceSubmissionFingerprint(context, command)) return conflict("原操作号已有其他请求，不能创建第二工单");
    await input.communication.assertReceipt(context, original.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...body } = original.receipt, receipt = CommunicationReceipt.parse(body);
    if (receipt.operationId !== command.operationId || receipt.tenantId !== context.access.tenantId || receipt.communications.kind !== "support"
      || receipt.communications.action !== "create_assign" || receipt.communications.actorAudience !== "operator" || receipt.communications.targets.length)
      return conflict("原收据并非本次治理事项创建分派结果");
    const value = SupportCase.parse(await context.store.communications.supportVersion(receipt.communications.id, receipt.communications.revision));
    if (value.id !== receipt.communications.id || value.revision !== receipt.communications.revision || value.tenantId !== receipt.tenantId
      || value.enterpriseId !== receipt.enterpriseId || value.requesterUserId !== context.access.userId || value.requesterAudience !== "operator"
      || value.title !== draft.title || value.description !== draft.description || !value.pendingAssignment
      || value.pendingAssignment.enterpriseId !== draft.responsibleEnterpriseId || value.pendingAssignment.assignedUserId !== draft.assigneeUserId
      || value.pendingAssignment.dueAt !== draft.dueAt || value.pendingAssignment.requestedBy !== context.access.userId)
      return conflict("原事项、待接手责任或批准材料不一致");
    if (facts && (value.enterpriseId !== facts.responsibility.current.enterpriseId || value.assignedUserId !== facts.responsibility.current.assignedUserId
      || value.dueAt !== facts.responsibility.current.dueAt)) return conflict("待接手不能提前替换原受理责任");
    return receipt;
  };
  return {
    authority: (store, access) => input.operations.authority(store, access),
    page: (store, access, enterpriseId, query) => input.operations.page(store, access, enterpriseId, query),
    async assertDraftAuthorIn(context) {
      assertGovernanceContext(context, true);
      const assignee = input.communication.sources.assignee;
      if (!assignee) throw new MultimodalError("state_conflict", "原客服岗位与账号权威尚未接入");
      await assignee(context, null, context.access.userId);
    },
    async responsibilityCandidates(context, enterpriseId) {
      assertGovernanceContext(context, true);
      const operations = await input.operations.authority(context.store, context.access);
      const enterprise = await context.store.find(enterpriseId);
      if (operations.tenantId !== context.access.tenantId || operations.userId !== context.access.userId || !operations.enterpriseIds.includes(enterpriseId)
        || !enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active")
        throw new MultimodalError("denied", "目标企业不在当前治理范围");
      const assignee = input.communication.sources.assignee;
      if (!assignee) throw new MultimodalError("state_conflict", "原客服岗位与账号权威尚未接入");
      const members = (await context.store.members(enterpriseId)).map(row => EnterpriseMemberSchema.parse(row));
      if (members.some(row => row.enterpriseId !== enterpriseId) || new Set(members.map(row => row.userId)).size !== members.length)
        throw new MultimodalError("state_conflict", "原企业成员范围或任职版本不一致");
      const rows: Array<ReturnType<typeof OperationsCaseAssignee.parse>> = [];
      for (const member of members) {
        const role = OperationsCaseAssignee.shape.role.safeParse(member.role);
        if (!member.active || !role.success) continue;
        try {
          const person = await assignee(context, enterpriseId, member.userId);
          rows.push(OperationsCaseAssignee.parse({ userId: member.userId, name: person?.displayName.trim() || null,
            role: role.data, memberRevision: member.revision, updatedAt: member.updatedAt }));
        } catch (error) {
          if (error instanceof MultimodalError && error.code === "denied") continue;
          throw error;
        }
      }
      return rows;
    },
    async responsibilityIn(context, content, savedSnapshots) {
      const facts = await authority.resolveIn(context, content, false, savedSnapshots);
      return { tenantId: context.access.tenantId, userId: context.access.userId, enterpriseId: content.responsibleEnterpriseId,
        assigneeUserId: content.assigneeUserId, version: facts.version, sources: content.sources };
    },
    assertCaseIn,
    async submitIn(context, rawCommand, rawDraft) {
      assertGovernanceContext(context, true); const command = SubmitOperationsCase.parse(rawCommand), draft = OperationsCaseDraft.parse(rawDraft);
      assertOperationsCaseDraft(draft);
      if (draft.tenantId !== context.access.tenantId || command.enterpriseId !== draft.enterpriseId || command.draftId !== draft.id
        || command.expectedRevision !== draft.revision || command.draftHash !== requestFingerprint(draft) || command.responsibilityVersion !== draft.responsibilityVersion
        || draft.state !== "draft" || draft.submission !== null) return conflict("原批准命令与治理草稿不一致");
      // 独立调用不能用请求体冒充持久草稿；事务隔离和最终 CAS 仍归原执行器/草稿仓储。
      const saved = await context.store.operationsCases.get(draft.enterpriseId, draft.id);
      if (!saved || requestFingerprint(saved) !== requestFingerprint(draft)) throw new MultimodalError("revision_conflict", "原持久治理草稿已变化");
      const previous = await originalIn(context, command, draft);
      if (previous) { await authority.resolveIn(context, governanceContent(draft), false, draft.sourceSnapshots); return previous; }
      if (Date.parse(draft.dueAt) <= clock().getTime()) throw new MultimodalError("state_conflict", "拟接收响应期限已过，请修订原草稿");
      const facts = await authority.resolveIn(context, governanceContent(draft), true);
      if (facts.version !== command.responsibilityVersion || requestFingerprint(facts.materials.map(value => value.snapshot)) !== requestFingerprint(draft.sourceSnapshots))
        throw new MultimodalError("revision_conflict", "原责任或逐材料释放授权已变化，请重新准备");
      if (!input.producer) throw new MultimodalError("state_conflict", "MM20 createAssignedSupportIn 尚未接入，原草稿保持未提交");
      const receipt = CommunicationReceipt.parse(await input.producer.createAssignedSupportIn(context,
        { command, draft, authority: facts, fingerprint: governanceSubmissionFingerprint(context, command) }));
      const recorded = await originalIn(context, command, draft, facts);
      if (!recorded || requestFingerprint(recorded) !== requestFingerprint(receipt)) return conflict("原生产者未保存匹配工单和唯一操作收据");
      return recorded;
    }
  };
}
