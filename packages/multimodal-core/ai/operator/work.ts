/** 原C05与已保存业务动作的导航消费者；不批准、不执行业务、不接受模型href。 */
import type { PrismaClient } from "@prisma/client";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiProposalActionDraft, AiProposalPayloadDraft } from "@rental-os/platform-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { createAiProposalBinding, type ProposalCatalogue } from "@rental-os/ai-native-server/approval-persistence";
import { FINANCE_SUPERVISION_TOOLS, type FinanceToolCode } from "../finance-supervision/contracts";
import { financeManualEntry } from "../finance-supervision/navigation";
import { TRANSPORT_TOOL_DEFINITIONS, type TransportToolCode } from "../transport/contracts";
import { transportManualEntry } from "../transport/navigation";
import { PartyResolveInput, PermissionChangeInput } from "../common/contracts";
import { partyManualEntry, permissionManualEntry } from "../common/navigation";
import { definitionTools } from "../catalog/tools";
import { OPERATOR_SCENES } from "./contribution";
import { same } from "./authority";
import { WorkEntry, denied, type ScopeProof, type TaskQuery } from "./contracts";
import type { OperatorWorkEntries } from "./ports";

export interface OperatorOriginalWorkSources {
  /** 从原Task/Step已登记动作取参数/原结果；此口还须复核其对象与当前字段用途，不能读模型文本猜单号。 */
  actions(context: AiExecutionContext, scope: ScopeProof, taskId: string): Promise<readonly {
    reference: string; toolCode: string; toolVersion: "1"; input: unknown; result: unknown;
  }[]>;
  /** 原批准页必须已注册，逐项预览由所属MM22/MM23参加者复权；无页面返回null，不能猜通用URL。 */
  approval(context: AiExecutionContext, scope: ScopeProof, reference: {
    taskId: string; proposalId: string; proposalRevision: number; payloadHash: string;
  }, actions: readonly AiProposalActionDraft<string, string>[]): Promise<WorkEntry | null>;
  /** 原事件/治理/监管待办，只返回此Task绑定对象与当前受众的登记页。 */
  todos(context: AiExecutionContext, scope: ScopeProof, taskId: string): Promise<readonly WorkEntry[]>;
  /** 当前对象/字段/页面及原待办收件人复权；entry定位不是授权。 */
  authorizeEntry(context: AiExecutionContext, scope: ScopeProof, entry: WorkEntry): Promise<void>;
}
function manual(principal: CorePrincipal, action: { toolCode: string; input: unknown; result: unknown }) {
  if (FINANCE_SUPERVISION_TOOLS.some(value => value.code === action.toolCode)) {
    const value = financeManualEntry(action.toolCode as FinanceToolCode, principal, action.input, action.result);
    return value.audience === "operator" ? value.location : null;
  }
  if (TRANSPORT_TOOL_DEFINITIONS.some(value => value.code === action.toolCode && value.risk !== "R2")) {
    const value = transportManualEntry(action.toolCode as TransportToolCode, principal, action.input, action.result);
    return value.audience === "operator" ? value.location : null;
  }
  if (action.toolCode === "multimodal.party.resolve") {
    const value = partyManualEntry(principal, PartyResolveInput.parse(action.input));
    return value.kind === "core_page" ? { coreId: value.coreId, pageId: value.pageId, params: value.params } : null;
  }
  if (action.toolCode === "multimodal.permission.change.prepare") {
    const value = permissionManualEntry(PermissionChangeInput.parse(action.input));
    return value.kind === "core_page" ? { coreId: value.coreId, pageId: value.pageId, params: value.params } : null;
  }
  return null;
}
export function createOperatorWorkEntries(input: {
  db: Pick<PrismaClient, "aiTask" | "aiProposal" | "aiProposalVersion">; principal: CorePrincipal;
  catalogue: ProposalCatalogue; sources: OperatorOriginalWorkSources; clock?: () => Date;
}): OperatorWorkEntries {
  const binding = createAiProposalBinding(input.catalogue), clock = input.clock ?? (() => new Date());
  async function read(context: AiExecutionContext, scope: ScopeProof, query: TaskQuery) {
    if (input.principal.audience !== "operator" || context.audience !== "operator" || context.actor.kind !== "user"
      || context.actor.userId !== scope.userId || input.principal.subjectId !== scope.userId || input.principal.tenantId !== scope.tenantId) denied();
    const access = aiTaskAccessFromContext(context, query.taskId, clock());
    const task = await input.db.aiTask.findFirst({ where: access.where, select: { id: true, scopeId: true, sceneCode: true } });
    if (!task || task.sceneCode !== OPERATOR_SCENES[scope.selection.role].sceneCode) denied();
    const allowed = definitionTools(OPERATOR_SCENES[scope.selection.role].ownerCode);
    const result: WorkEntry[] = [], actions = await input.sources.actions(context, scope, query.taskId);
    if (actions.length > 20) denied();
    for (const action of actions) {
      if (action.toolVersion !== "1" || !allowed.some(tool => tool.code === action.toolCode)) denied();
      const location = manual(input.principal, action);
      if (location) result.push(WorkEntry.parse({ reference: action.reference, kind: "business", label: "打开原业务记录", location }));
    }
    const proposals = await input.db.aiProposal.findMany({ where: { scopeId: task.scopeId, taskId: query.taskId },
      take: 21, orderBy: { id: "asc" }, select: { id: true, currentRevision: true } });
    if (proposals.length > 20) denied();
    for (const proposal of proposals) {
      const version = await input.db.aiProposalVersion.findFirst({ where: { scopeId: task.scopeId, taskId: query.taskId, proposalId: proposal.id,
        ...(proposal.currentRevision ? { revision: proposal.currentRevision } : {}) }, orderBy: { revision: "desc" },
        select: { revision: true, payload: true, payloadHash: true } });
      if (!version || binding.fingerprintAiProposalDraft(version.payload) !== version.payloadHash) denied();
      const payload = version.payload as unknown as AiProposalPayloadDraft<string, string>;
      if (payload.taskId !== query.taskId || payload.proposalId !== proposal.id || payload.revision !== version.revision
        || payload.audience !== "operator" || payload.scope.kind !== "tenant" || payload.scope.tenantId !== scope.tenantId
        || payload.actions.some(action => !allowed.some(tool => tool.code === action.toolCode && tool.version === action.toolVersion))) denied();
      const entry = await input.sources.approval(context, scope, { taskId: query.taskId, proposalId: proposal.id,
        proposalRevision: version.revision, payloadHash: version.payloadHash }, payload.actions);
      if (entry) {
        const value = WorkEntry.parse(entry); if (value.kind !== "approval") denied(); result.push(value);
      }
    }
    const todos = await input.sources.todos(context, scope, query.taskId);
    if (todos.some(value => value.kind !== "todo") || result.length + todos.length > 40) denied();
    return [...result, ...todos.map(value => WorkEntry.parse(value))];
  }
  return { read, async authorize(context, scope, entry) {
    if (!same(entry, WorkEntry.parse(entry))) denied();
    if (context.audience !== "operator" || input.principal.subjectId !== scope.userId) denied();
    await input.sources.authorizeEntry(context, scope, entry);
  } };
}
