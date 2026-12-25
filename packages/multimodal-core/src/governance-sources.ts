/** 运营治理材料沿原对象读权释放；平台受理和企业接手分别核岗位，不因工单分派取得财务或跨企业权限。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository, MultimodalService } from "./service";
import type { CommunicationContext, CommunicationSources } from "./communications/ports";
import type { SupportCase } from "./communications/contracts";
import { GovernanceReportPage, GovernanceReview, GovernanceSupportReference, GovernanceSupportView } from "./communications/governance-contracts";
import { governanceReportLinks } from "./communications/governance-intake/reports";
import { createGovernanceIntakeAuthority, governanceContent, governanceSourceKey } from "./communications/governance-intake/authority";
import { governanceSubmissionFingerprint } from "./communications/governance-intake/participant";
import type { GovernanceIntakeAuthorities } from "./communications/governance-intake/ports";
import type { GovernanceContent } from "./communications/governance-intake/contracts";
import type { OperationsAuthority, OperationsSources } from "./reporting/operations/service";
import { assertOperationsFields, OperationsSourcePage, type OperationsRow } from "./reporting/operations/contracts";
import type { OperationsCaseContext } from "./reporting/operations-cases/ports";
import { OperationsCaseDraft, SubmitOperationsCase } from "./reporting/operations-cases/contracts";
import { assertOperationsCaseDraft } from "./reporting/operations-cases/postgres";
import { FINANCE_OPERATIONS_DATASETS } from "./reporting/operations/finance";
import { requirePlatformOperations } from "./operations-sources";
type Source = GovernanceContent["sources"][number];
export type GovernanceSubjectAuthority = (context: CommunicationContext, userId: string) => Promise<{ principal: CorePrincipal; access: MultimodalAccess } | undefined>;
type Context = { principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess };
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const bind = (context: CommunicationContext): Context => ({ ...context, store: context.store as MultimodalRepository,
  access: { ...context.access, principal: context.principal } as MultimodalAccess });
export function createGovernanceSources(input: {
  operations: OperationsSources;
  services(): Pick<MultimodalService, "communications" | "reporting" | "orders" | "transportPlans" | "waybills" | "exceptions" | "carrierPolicies" | "directory" | "assertEnterpriseReadIn">;
  connectionRead?(context: Context, enterpriseId: string, id: string): Promise<void>;
  subject?: GovernanceSubjectAuthority;
  /** 只调用原领域ContextRunner.context/authorize；不进入第二次execution，不复制财务岗位规则。 */
  financeRead(context: Context, enterpriseId: string, domain: "settlements" | "invoices"): Promise<void>;
}) {
  async function currentSource(context: Context, authority: OperationsAuthority, source: Source) {
    const { store, access } = context;
    if (authority.tenantId !== access.tenantId || authority.userId !== access.userId || !authority.enterpriseIds.includes(source.enterpriseId)
      || !authority.datasets.includes(source.dataset)) return denied("治理来源不在当前运营范围");
    const page = OperationsSourcePage.parse(await input.operations.page(store, { ...access, operationsEnterpriseIds: authority.enterpriseIds },
      source.enterpriseId, { enterpriseId: source.enterpriseId, dataset: source.dataset, recordId: source.id, offset: 0, limit: 1 }));
    if (page.total !== 1 || page.rows.length !== 1 || page.missing.length || governanceSourceKey(page.rows[0]) !== governanceSourceKey(source))
      return denied("治理材料的当前原对象已不可见");
    const row = page.rows[0];
    assertOperationsFields(row);
    return { ...row, fields: row.fields.filter(field => authority.fields.includes(field.code)) };
  }
  async function reader(context: Context, source: Source) {
    const { principal, store, access } = context;
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !access.communicationPermissions.includes("support:read")) return denied("治理材料只向当前获权后台受理身份开放");
    if (access.operationsRead) {
      const authority = await input.operations.authority(store, access);
      await currentSource(context, authority, source);
      return authority.version;
    }
    if (access.supervisionRead) return denied("监管读权不能代替运营治理权限");
    const enterprise = await store.find(source.enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) return denied("治理原企业不可见");
    const service = input.services();
    if ((FINANCE_OPERATIONS_DATASETS as readonly string[]).includes(source.dataset)) {
      await input.financeRead(context, source.enterpriseId, source.dataset.startsWith("invoice_") ? "invoices" : "settlements");
      const current = source.dataset === "charges" ? await store.settlements.charge(source.enterpriseId, source.id)
        : source.dataset === "movements" ? await store.settlements.movement(source.enterpriseId, source.id)
        : source.dataset === "refunds" ? await store.settlements.refund(source.enterpriseId, source.id)
        : source.dataset === "invoice_requests" ? await store.invoices.request(source.enterpriseId, source.id)
        : source.dataset === "invoice_books" ? await store.invoices.book(source.enterpriseId, source.id)
        : source.dataset === "payment_orders" ? await store.settlements.paymentOrders.order(source.enterpriseId, source.id)
        : await store.settlements.paymentOrders.plan(source.enterpriseId, source.id);
      if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== source.enterpriseId) return denied("原财务对象已不在当前材料范围");
      // 总单可能包含其他销售方；共享本企业事项不能顺带释放整张跨商户总单。
      if (source.dataset === "payment_orders") {
        const order = await store.settlements.paymentOrders.order(source.enterpriseId, source.id);
        if (!order || order.items.some(item => item.enterpriseId !== source.enterpriseId)) return denied("跨主体付款材料须按获权原子单另行处理");
      }
    } else if (source.dataset === "projects") {
      const workflow = service.transportPlans.projects.workflow;
      await workflow.original.enterprise(context, source.enterpriseId, "plans:read");
      await workflow.authority(context, source.enterpriseId, source.id, false, true);
    } else if (source.dataset === "cargo") {
      const position = await store.transportPlans.get("position", source.id);
      if (position) await service.transportPlans.assertReadIn(context, { kind: "position", value: position }, source.enterpriseId, "owner");
      else await service.transportPlans.projects.assertPositionReadIn(context, source.enterpriseId, source.id);
    } else if (source.dataset === "exceptions") {
      const incident = await store.exceptions.get("incident", source.id);
      if (!incident) return denied("原异常不可见");
      await service.exceptions.assertReadIn(context, { kind: "incident", value: incident }, source.enterpriseId);
    } else if (source.dataset === "integrations") {
      if (!input.connectionRead) return denied("原承运接口读权尚未装配");
      await input.connectionRead(context, source.enterpriseId, source.id);
    } else if (source.dataset === "automation") {
      const policy = await store.carrierPolicies.get(source.id);
      if (!policy || policy.enterpriseId !== source.enterpriseId) return denied("原自动经营政策不可见");
      await service.carrierPolicies.assertReadIn(context, policy);
    } else if (source.dataset === "contracts") {
      const order = await store.orders.get("order", source.id); if (!order) return denied("原合同不可见");
      await service.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", source.enterpriseId);
    } else if (source.dataset === "waybills") {
      const waybill = await store.waybills.get("waybill", source.id); if (!waybill || waybill.state === "deleted") return denied("原运单不可见");
      await service.waybills.assertReadIn(context, source.enterpriseId, { kind: "waybill", value: waybill });
    } else if (source.dataset === "support") {
      const value = await store.communications.support(source.id);
      if (!value || value.governance) return denied("治理材料须引用原业务，不能递归释放其他治理材料");
      await service.communications.assertSupport(context, value);
    } else {
      if (source.dataset !== "enterprises" && source.dataset !== "customers" && source.dataset !== "relationships") return denied("原领域材料读取参加者尚未登记");
      if (source.dataset === "enterprises") {
        if (source.id !== enterprise.id) return denied("企业材料原对象不符");
        await service.assertEnterpriseReadIn(store, access, enterprise.id);
      } else {
        await service.directory.assertReadIn(store, access, enterprise.id, "parties:read");
        const party = await store.directory.party(enterprise.id, source.id);
        if (!party || party.state === "deleted" || party.kind !== (source.dataset === "customers" ? "customer" : "carrier")) return denied("原关系档案已不可见");
      }
    }
    const member = (await store.members(source.enterpriseId)).find(value => value.active && value.userId === access.userId);
    return requestFingerprint({ principal, enterprise: { id: enterprise.id, revision: enterprise.revision }, member,
      scope: [access.dataScope, access.organizationId], permissions: [access.enterpriseRead, access.directoryPermissions,
        access.settlementPermissions, access.invoicePermissions, access.orderPermissions, access.waybillPermissions, access.communicationPermissions] });
  }
  async function subject(context: CommunicationContext, userId: string): Promise<Context> {
    if (userId === context.access.userId) return bind(context);
    const value = await input.subject?.(context, userId);
    if (!value || value.principal.subjectId !== userId || value.access.userId !== userId || value.access.tenantId !== context.access.tenantId)
      return denied("原材料接收人的当前身份权威不可用");
    return { ...value, store: context.store as MultimodalRepository };
  }
  const authorities: GovernanceIntakeAuthorities = {
    async responsibilityIn(context, content) {
      requirePlatformOperations(context.access);
      if (!context.access.communicationPermissions.includes("support:manage") || !context.access.communicationPermissions.includes("support:assign")) return denied("缺少原公共事项受理和分派权限");
      const assignee = input.services().communications.sources.assignee;
      if (!assignee) throw new MultimodalError("state_conflict", "原受理人员权威尚未装配");
      // 这是新事项受理：当前获权运营人员在此原操作中承担平台责任，随后才请求企业接手。
      await assignee(context, null, context.access.userId); await assignee(context, content.responsibleEnterpriseId, content.assigneeUserId);
      const enterprise = await context.store.find(content.responsibleEnterpriseId), members = await context.store.members(content.responsibleEnterpriseId);
      if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active") return denied("拟责任企业尚未具备受理关系");
      const current = { enterpriseId: null, assignedUserId: context.access.userId, dueAt: null },
        target = { enterpriseId: enterprise.id, assignedUserId: content.assigneeUserId, dueAt: content.dueAt };
      return { tenantId: context.access.tenantId, userId: context.access.userId, reference: "multimodal:governance-public-intake:v1",
        version: requestFingerprint({ current, target, enterprise: [enterprise.id, enterprise.revision], member: members.find(value => value.userId === content.assigneeUserId),
          permissions: context.access.communicationPermissions, operations: context.access.operationsPermissions }),
        contentHash: requestFingerprint(content), sources: content.sources, current, target };
    },
    async materialIn(context, { content, source, audience, snapshot }) {
      const authority = await input.operations.authority(context.store, context.access);
      const page = await input.operations.page(context.store, { ...context.access, operationsEnterpriseIds: authority.enterpriseIds }, source.enterpriseId,
        { enterpriseId: source.enterpriseId, dataset: source.dataset, recordId: source.id, offset: 0, limit: 1 });
      if (page.total !== 1 || page.rows.length !== 1 || page.missing.length) return denied("原材料当前来源不完整");
      const current = page.rows[0], value = snapshot ?? current;
      if (governanceSourceKey(value) !== governanceSourceKey(source) || value.revision !== source.revision || value.sourceVersion !== source.sourceVersion
        || value.fields.some(field => !authority.fields.includes(field.code))) return denied("原材料版本或当前字段许可不符");
      const permissions = [];
      for (const userId of new Set([audience.requesterUserId, audience.currentAssigneeUserId, audience.pendingAssigneeUserId]))
        permissions.push({ userId, version: await reader(await subject(context, userId), source) });
      // support_shared始终再过reader，不向同企业的所有客服人员无条件释放上述字段。
      return { tenantId: context.access.tenantId, userId: context.access.userId, purpose: "operations_case_support", reference: "multimodal:governance-source-access:v1",
        version: requestFingerprint({ source, snapshot: value, audience, permissions }), source, snapshot: value, contentHash: requestFingerprint(content), audience };
    }
  };
  const authority = () => createGovernanceIntakeAuthority({ operations: input.operations, authorities, communication: input.services().communications });
  const saved = async (context: CommunicationContext, value: SupportCase) => {
    const reference = GovernanceSupportReference.parse(value.governance), store = context.store as MultimodalRepository;
    const draft = OperationsCaseDraft.parse(await store.operationsCases.get(reference.enterpriseId, reference.draftId));
    assertOperationsCaseDraft(draft);
    if (draft.tenantId !== context.access.tenantId || draft.contentHash !== reference.contentHash || draft.responsibilityVersion !== reference.authorityVersion
      || draft.sources.length !== reference.releases.length || draft.sources.some((source, i) => requestFingerprint(source) !== requestFingerprint(reference.releases[i].source))
      || draft.state === "submitted" && (draft.revision !== reference.draftRevision + 1 || draft.submission?.operationId !== reference.operationId
        || draft.submission.originalReceipt.communications.id !== value.id)
      || draft.state === "draft" && draft.revision !== reference.draftRevision) return denied("原治理工单与冻结材料不符");
    const original = await store.communications.operation(reference.operationId);
    if (original.status !== "recorded" || original.receipt.communications.action !== "create_assign" || original.receipt.communications.id !== value.id)
      return denied("治理材料缺少唯一原创建收据");
    return draft;
  };
  async function reportAccess(context: Context, value: SupportCase, enterpriseId: string) {
    const { access, store } = context;
    if (!access.reportingPermissions.includes("reporting:read") || !value.governance?.releases.some(row => row.source.enterpriseId === enterpriseId))
      return denied("缺少治理材料对应的企业报表读权");
    if (!access.operationsRead) {
      if (access.supervisionRead) return denied("监管权限不能代替治理报告读权");
      return access;
    }
    const authority = await input.operations.authority(store, access);
    if (!authority.enterpriseIds.includes(enterpriseId)) return denied("关联报告超出当前运营范围");
    return { ...access, supervisionRead: false, operationsEnterpriseIds: authority.enterpriseIds };
  }
  const governance: NonNullable<CommunicationSources["governance"]> = {
    async prepareIn(context, inputValue) {
      const contextWithStore = bind(context) as OperationsCaseContext, command = SubmitOperationsCase.parse(inputValue.command), draft = OperationsCaseDraft.parse(inputValue.draft);
      assertOperationsCaseDraft(draft);
      const persisted = await contextWithStore.store.operationsCases.get(command.enterpriseId, command.draftId);
      if (!persisted || requestFingerprint(persisted) !== requestFingerprint(draft) || requestFingerprint(draft) !== command.draftHash
        || draft.revision !== command.expectedRevision || draft.state !== "draft" || draft.submission !== null
        || governanceSubmissionFingerprint(contextWithStore, command) !== inputValue.fingerprint) throw new MultimodalError("operation_conflict", "原治理命令或持久材料已变化");
      const facts = await authority().resolveIn(contextWithStore, governanceContent(draft), true);
      if (requestFingerprint(facts) !== requestFingerprint(inputValue.authority) || facts.version !== command.responsibilityVersion
        || requestFingerprint(facts.materials.map(value => value.snapshot)) !== requestFingerprint(draft.sourceSnapshots)) throw new MultimodalError("revision_conflict", "原治理材料或责任授权已变化");
      return GovernanceSupportReference.parse({ enterpriseId: draft.enterpriseId, draftId: draft.id, draftRevision: draft.revision, operationId: command.operationId,
        contentHash: draft.contentHash, authorityVersion: facts.version, responsibilityReference: facts.responsibility.reference,
        responsibilityVersion: facts.responsibility.version, audience: facts.audience,
        releases: facts.materials.map(value => ({ source: value.source, reference: value.reference, version: value.version })) });
    },
    async readIn(context, value) {
      const draft = await saved(context, value);
      const current = bind(context);
      if (current.access.operationsRead) {
        const authority = await input.operations.authority(current.store, current.access);
        for (const source of draft.sourceSnapshots) {
          if (source.fields.some(field => !authority.fields.includes(field.code))) return denied("原治理材料字段许可已变化");
          await currentSource(current, authority, source);
        }
      } else {
        for (const source of draft.sources) await reader(current, source);
      }
      return GovernanceSupportView.parse({ category: draft.category, requirement: draft.requirement, evidence: draft.evidence, sources: draft.sourceSnapshots });
    },
    async reviewIn(context, value) {
      const current = bind(context), { access, store } = current;
      if (!access.operationsRead || !access.communicationPermissions.includes("support:manage")
        || !access.communicationPermissions.includes("support:assign") || !access.communicationPermissions.includes("support:read")
        || !value.governance || value.tenantId !== access.tenantId || !value.enterpriseId || value.pendingAssignment
        || !["resolved", "closed"].includes(value.state) || !value.resolution) return;
      requirePlatformOperations(access);
      const draft = await saved(context, value);
      const authority = await input.operations.authority(store, access);
      if (!authority.enterpriseIds.includes(value.enterpriseId) || draft.state !== "submitted") return denied("治理责任范围已变化");
      const sources: OperationsRow[] = [];
      for (const source of draft.sources) sources.push(await currentSource(current, authority, source));
      // 已关联的参考记录可以没有改动。数据质量问题至少要有原方的新版本，最终仍由运营逐项核对。
      const correctionRequired = draft.category === "data_quality" && sources.every((row, index) => {
        const source = draft.sources[index];
        return row.revision === source.revision && row.sourceVersion === source.sourceVersion;
      });
      const version = requestFingerprint({ authority: authority.version, reviewer: access.userId, tenantId: access.tenantId,
        caseId: value.id, revision: value.revision, contentHash: draft.contentHash, sources });
      return GovernanceReview.parse({ version, sources, correctionRequired });
    },
    async reportsIn(context, value, query) {
      const current = bind(context), { enterpriseId, offset, limit } = query;
      const access = await reportAccess(current, value, enterpriseId);
      const links = governanceReportLinks(value, await current.store.communications.entries(value.id));
      const result = await input.services().reporting.relatedReportsIn(current.store, access, current.principal, enterpriseId,
        { offset, limit }, report => links.matches(report).length > 0);
      const rows = result.rows.map(report => links.describe(report).row);
      return GovernanceReportPage.parse({ caseId: value.id, caseRevision: value.revision, enterpriseId, rows, total: result.total });
    },
    async noticeIn(context, value, review, target) {
      const { communications, reporting } = input.services();
      if (!value.assignedUserId || value.enterpriseId !== target.enterpriseId || !communications.sources.assignee)
        return denied("请核对原报告和当前企业责任人");
      const current = bind(context), access = await reportAccess(current, value, target.enterpriseId);
      const report = await reporting.readReportIn(current.store, access, current.principal, target.enterpriseId, target.id);
      const links = governanceReportLinks(value, await current.store.communications.entries(value.id));
      if (report.revision !== target.revision || !links.stillReviewed(review))
        throw new MultimodalError("revision_conflict", "报告或原业务已变化，请重新核对关闭依据");
      const { row, key } = links.describe(report);
      if (row.notifiedAt) throw new MultimodalError("state_conflict", "本轮已通知责任企业核对这份报告");
      if (!row.canNotify) throw new MultimodalError("state_conflict", "报告与本轮已更正的业务来源不符");
      await communications.sources.assignee(context, target.enterpriseId, value.assignedUserId);
      const assigned = await subject(context, value.assignedUserId);
      await communications.assertSupport(assigned, value);
      const recipientAccess = await reportAccess(assigned, value, target.enterpriseId);
      await reporting.readReportIn(current.store, recipientAccess, assigned.principal, target.enterpriseId, target.id);
      return key;
    },
    async assignmentIn(context, value, target) {
      if (!target.assignedUserId) return denied("治理材料转交须明确真实接手人");
      const draft = await saved(context, value), recipient = await subject(context, target.assignedUserId);
      for (const source of draft.sources) await reader(recipient, source);
    }
  };
  return { authorities, governance };
}
