/** 企业经办使用原租户事务与报表操作收据。认领、转办、内审均不改变政府往返修订。 */
import { MultimodalError, type EnterpriseMember } from "../contracts";
import { ReplyCandidate, SupervisionReplyDesk, type ReplyWorkIndex, type SupervisionCase, type SupervisionReplyDraft } from "./contracts";
import type { ReportingContext } from "./ports";
import type { ReportingWorkflow } from "./governance";
import { reportingConflict } from "./rules";

const denied = (): never => { throw new MultimodalError("denied", "当前账号无权办理该企业的监管说明"); };
export function mayHandleReply({ enterprise, access }: ReportingContext) {
  return !access.supervisionRead && !access.operationsRead && access.reportingPermissions?.includes("reporting:read")
    && access.reportingPermissions.includes("reporting:supervision-reply") && access.tenantId === enterprise.tenantId
    && ["active", "suspended"].includes(enterprise.state) && (access.dataScope === "all"
      || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && !!access.organizationId && access.organizationId === enterprise.organizationId);
}

export async function assertReplyHandler(context: ReportingContext) {
  if (!mayHandleReply(context)) return denied();
  const members = await context.store.members(context.enterprise.id);
  if (!members.some(member => member.active && member.userId === context.access.userId)) return denied();
  return members;
}

export async function replyAssignmentsIn(context: Pick<ReportingContext, "store" | "enterprise"> & { access: { tenantId: string } }, records: readonly SupervisionCase[]) {
  const pending = new Map(records.filter(row => row.state === "awaiting_reply").map(row => [row.id, row.revision]));
  const assignments = new Map<string, ReplyWorkIndex>();
  if (!pending.size) return assignments;
  const rows = await context.store.reporting.replyAssignments(context.enterprise.id, [...pending.keys()]);
  for (const row of rows) {
    const revision = pending.get(row.caseId);
    if (!revision || row.caseRevision > revision || row.tenantId !== context.access.tenantId || row.enterpriseId !== context.enterprise.id)
      reportingConflict("企业说明经办记录与原要求不符");
    // 退补后上一轮的收据仍然可查，原经办不能继续占用本轮。
    if (revision === row.caseRevision) assignments.set(row.caseId, row);
  }
  return assignments;
}

export function assignmentView(value: ReplyWorkIndex | undefined, userId: string) {
  return value ? { mine: value.assigneeId === userId, name: value.assigneeName, revision: value.revision } : null;
}

export async function checkReplyMaterial(workflow: Pick<ReportingWorkflow, "sources" | "reference">, context: ReportingContext,
  draft: Pick<SupervisionReplyDraft, "attachments" | "corrections">, purpose: "detail" | "supervision_reply" = "detail") {
  if (new Set(draft.attachments.map(value => value.attachmentId)).size !== draft.attachments.length) reportingConflict("回复附件不得重复");
  for (const attachment of draft.attachments) {
    const fact = await workflow.sources.attachment?.(context.store, context.access, context.enterprise.id, attachment.attachmentId);
    if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.attachmentId !== attachment.attachmentId
      || fact.sha256 !== attachment.sha256 || fact.fileName !== attachment.fileName) reportingConflict("回复附件尚未通过原公共文件范围和内容核对");
  }
  for (const reference of draft.corrections) {
    if (reference.enterpriseId !== context.enterprise.id) return denied();
    await workflow.reference(context, reference, purpose);
  }
}

/** 名单与转办共用同一投影。目标账号须能按自己的范围读取本轮原件和随附依据。 */
export async function replyCandidate(workflow: ReportingWorkflow, context: ReportingContext, record: SupervisionCase,
  member: EnterpriseMember, draft: SupervisionReplyDraft | null) {
  const reader = workflow.sources.replyOperator;
  if (!reader || !member.active || member.enterpriseId !== context.enterprise.id || member.userId === context.access.userId) return;
  const subject = await reader(context, member.userId);
  if (!subject || subject.access.userId !== member.userId) return;
  const target = { ...context, access: subject.access };
  if (!mayHandleReply(target)) return;
  try {
    await workflow.reference(target, record.reference, "supervision_case");
    if (draft) await checkReplyMaterial(workflow, target, draft);
  } catch (error) {
    if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) return;
    throw error;
  }
  return ReplyCandidate.parse({ userId: member.userId, name: subject.name, memberRevision: member.revision });
}

// 原经办人仍能打开有权读取的旧草稿并移除不宜披露的依据。正式提交按对外用途核对原保存版。
export async function originalReplyWork(workflow: ReportingWorkflow, context: ReportingContext, index: ReplyWorkIndex,
  purpose: "detail" | "supervision_reply" = "detail") {
  if (index.assigneeId !== context.access.userId) return denied();
  const original = await context.store.receipt(index.operationId);
  if (!original || original.reporting?.kind !== "supervision_reply_work" || original.actorId !== index.updatedBy
    || original.enterprise.id !== context.enterprise.id || original.enterprise.tenantId !== context.access.tenantId)
    throw new MultimodalError("state_conflict", "企业说明的原经办收据不可用");
  const work = original.reporting.value;
  if (work.id !== index.id || work.caseId !== index.caseId || work.caseRevision !== index.caseRevision || work.revision !== index.revision
    || work.assigneeId !== index.assigneeId || work.updatedBy !== index.updatedBy || work.assigneeName !== index.assigneeName)
    reportingConflict("企业说明的经办人与原操作版本不一致");
  if (work.draft) await checkReplyMaterial(workflow, context, work.draft, purpose);
  return work;
}

export async function readReplyDesk(workflow: ReportingWorkflow, context: ReportingContext, record: SupervisionCase) {
  const members = await assertReplyHandler(context);
  if (record.state !== "awaiting_reply") reportingConflict("本轮说明已提交，请回看原事项");
  const index = (await replyAssignmentsIn(context, [record])).get(record.id);
  const assignment = assignmentView(index, context.access.userId);
  const candidates = [];
  let draft: SupervisionReplyDraft | null = null;
  if (index && assignment?.mine) {
    draft = (await originalReplyWork(workflow, context, index)).draft;
    for (const member of members) {
      const candidate = await replyCandidate(workflow, context, record, member, draft);
      if (candidate) candidates.push(candidate);
    }
  }
  return SupervisionReplyDesk.parse({ tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
    caseId: record.id, caseRevision: record.revision, assignment, draft, candidates });
}
