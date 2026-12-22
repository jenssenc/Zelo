/** 读取原C05行并消费原decide。每张卡只确认一个原动作；这里不调用业务执行器。 */
import type { PrismaClient } from "@prisma/client";
import type { AiProposalPayloadDraft } from "@rental-os/platform-contracts";
import { createAiProposalBinding, type ProposalCatalogue } from "@rental-os/ai-native-server/approval-persistence";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../src/contracts";
import { AssistantId, CustomerBusinessObservation, CustomerConfirmationReview, CustomerDecision, CustomerDecisionReceipt,
  CustomerProposalReference, CustomerReviewCard } from "./contracts";
import { customerDenied, customerIdentity, customerMissing, withCustomer } from "./authority";
import type { CustomerActionReviewSource, CustomerAssistantSession } from "./ports";

type Database = Pick<PrismaClient, "aiTask" | "aiProposal" | "aiProposalVersion" | "aiApproval">;
export function createCustomerProposalConsumer(input: { db: Database; session: CustomerAssistantSession; catalogue: ProposalCatalogue;
  sources: readonly CustomerActionReviewSource[]; assertTask(taskId: string): Promise<unknown>; clock?: () => Date }) {
  const { db, session, sources } = input, clock = input.clock ?? (() => new Date());
  if (new Set(sources.map(source => `${source.toolCode}:${source.toolVersion}`)).size !== sources.length) throw new Error("客户确认来源重复");
  const allowed = { demand_submit: "multimodal.demand.submit", quote_accept: "multimodal.quote.accept", delivery_confirm: "multimodal.delivery.receipt.submit",
    incident_report: "multimodal.exception.submit", change_submit: "multimodal.change.request.submit", invoice_submit: "multimodal.invoice.request.submit",
    refund_submit: "multimodal.refund.request.submit" } as const;
  if (sources.some(source => allowed[source.kind] !== source.toolCode || source.toolVersion !== "1")) throw new Error("客户确认只消费已限定的原申请/合同动作");
  const binding = createAiProposalBinding(input.catalogue);
  const actionSource = (payload: AiProposalPayloadDraft<string, string>) => {
    // 不把多合同打包成一个全有全无承诺，每个原合同各有Proposal/批准/操作号。
    if (payload.atomicity !== "single_action" || payload.actions.length !== 1) return customerMissing("须逐合同或逐申请读取原独立确认卡");
    const action = payload.actions[0], source = sources.find(item => item.toolCode === action.toolCode && item.toolVersion === action.toolVersion);
    if (!source) return customerMissing("该客户动作的原MM22/MM23预览与收据参加者尚未接通");
    return { action, source };
  };
  const owner = async (taskId: string) => {
    await input.assertTask(taskId);
    const context = await session.authority.actions.resolve(taskId, "read_metadata"); customerIdentity(session, context);
    const access = aiTaskAccessFromContext(context, taskId, clock());
    const task = await db.aiTask.findFirst({ where: access.where, select: { id: true, scopeId: true } });
    if (!task) return customerDenied();
    return { context, scopeId: task.scopeId };
  };
  async function record(reference: CustomerProposalReference) {
    const { context, scopeId } = await owner(reference.taskId);
    const head = await db.aiProposal.findFirst({ where: { scopeId, taskId: reference.taskId, id: reference.proposalId },
      select: { status: true, stateRevision: true, currentRevision: true } });
    const version = await db.aiProposalVersion.findFirst({ where: { scopeId, taskId: reference.taskId, proposalId: reference.proposalId, revision: reference.proposalRevision },
      select: { revision: true, payload: true, payloadHash: true, expiresAt: true } });
    if (!head || !version || binding.fingerprintAiProposalDraft(version.payload) !== version.payloadHash) return customerDenied();
    const payload = version.payload as unknown as AiProposalPayloadDraft<string, string>;
    if (payload.taskId !== reference.taskId || payload.proposalId !== reference.proposalId || payload.revision !== reference.proposalRevision
      || payload.audience !== "client" || payload.scope.kind !== "tenant" || payload.scope.tenantId !== session.principal.tenantId
      || !(version.expiresAt instanceof Date) || version.expiresAt.toISOString() !== new Date(payload.expiresAt).toISOString()) return customerDenied();
    const latest = await db.aiProposalVersion.findFirst({ where: { scopeId, taskId: reference.taskId, proposalId: reference.proposalId }, orderBy: { revision: "desc" }, select: { revision: true } });
    const active = latest?.revision === reference.proposalRevision && (head.currentRevision === null || head.currentRevision === reference.proposalRevision);
    const status = z.enum(["pending_confirmation", "confirmed", "superseded", "cancelled", "expired"]).parse(head.status.toLowerCase());
    return { context, scopeId, head, payload, payloadHash: version.payloadHash, active, status, ...actionSource(payload) };
  }
  async function review(reference: CustomerProposalReference) {
    const original = await record(reference), { source, action } = original;
    const material = await source.review(original.context, session.principal, reference.taskId, action);
    const card = CustomerReviewCard.parse(material.card), operationId = z.string().uuid().parse(material.operationId);
    const current = await record(reference);
    if (current.payloadHash !== original.payloadHash || current.head.stateRevision !== original.head.stateRevision) throw new MultimodalError("revision_conflict", "原确认版本已变化");
    return CustomerConfirmationReview.parse({ ...reference, payloadHash: original.payloadHash,
      reviewHash: requestFingerprint({ payloadHash: original.payloadHash, operationId, kind: source.kind, card }),
      proposalStatus: original.status, expiresAt: original.payload.expiresAt, kind: source.kind, operationId, card,
      canDecide: original.active && original.status === "pending_confirmation" && Date.parse(original.payload.expiresAt) > clock().getTime() });
  }
  async function receipt(reference: CustomerProposalReference) {
    const original = await record(reference);
    const decision = await db.aiApproval.findFirst({ where: { scopeId: original.scopeId, taskId: reference.taskId, proposalId: reference.proposalId,
      proposalRevision: reference.proposalRevision, audience: "CLIENT", actorKind: "USER", actorId: session.principal.subjectId },
      select: { id: true, decision: true, payloadHash: true } });
    if (decision && decision.payloadHash !== original.payloadHash) return customerDenied();
    const business = CustomerBusinessObservation.parse(await original.source.observe(original.context, session.principal, reference.taskId, original.action));
    return CustomerDecisionReceipt.parse({ ...reference, status: decision ? "recorded" : "unknown", approvalId: decision?.id ?? null,
      decision: decision?.decision.toLowerCase() ?? null, payloadHash: original.payloadHash, business, businessExecution: false });
  }
  return {
    async list(raw: unknown) {
      const { taskId } = z.object({ taskId: AssistantId }).strict().parse(raw);
      return withCustomer(session, async () => {
        const { scopeId } = await owner(taskId);
        const rows = await db.aiProposal.findMany({ where: { scopeId, taskId }, orderBy: { id: "asc" }, take: 21, select: { id: true } });
        if (rows.length > 20) return customerMissing("单次客户确认超过20项，请按原任务分段读取");
        const references = [];
        for (const row of rows) {
          const version = await db.aiProposalVersion.findFirst({ where: { scopeId, taskId, proposalId: row.id }, orderBy: { revision: "desc" }, select: { revision: true } });
          if (!version) return customerDenied();
          references.push(CustomerProposalReference.parse({ taskId, proposalId: row.id, proposalRevision: version.revision }));
        }
        return references;
      }, { taskId, operation: "read_metadata" });
    },
    /** 原批次不是新Proposal或批量批准；各项独立显示原批准/业务事实，单项不可用不隐去已成立合同。 */
    async observeMany(raw: unknown) {
      const request = z.object({ taskId: AssistantId, proposals: z.array(CustomerProposalReference.omit({ taskId: true })).min(1).max(20) }).strict().parse(raw);
      if (new Set(request.proposals.map(value => `${value.proposalId}:${value.proposalRevision}`)).size !== request.proposals.length) customerDenied();
      return withCustomer(session, async () => {
        await input.assertTask(request.taskId);
        const rows = [];
        for (const item of request.proposals) {
          const reference = { taskId: request.taskId, ...item };
          try { rows.push({ reference, observation: "available" as const, receipt: await receipt(reference) }); }
          catch { rows.push({ reference, observation: "unavailable" as const, receipt: null }); }
        }
        return { rows, contractEffectiveness: "read_each_original_contract" as const };
      }, { taskId: request.taskId, operation: "read_step_terminal" });
    },
    read(raw: unknown) { const reference = CustomerProposalReference.parse(raw); return withCustomer(session, () => review(reference), { taskId: reference.taskId, operation: "read_metadata" }); },
    observe(raw: unknown) { const reference = CustomerProposalReference.parse(raw); return withCustomer(session, () => receipt(reference), { taskId: reference.taskId, operation: "read_step_terminal" }); },
    async decide(raw: unknown) {
      const decision = CustomerDecision.parse(raw), reference = CustomerProposalReference.parse({ taskId: decision.taskId, proposalId: decision.proposalId, proposalRevision: decision.proposalRevision });
      return withCustomer(session, async () => {
        const observed = await receipt(reference);
        if (observed.status === "recorded") {
          if (observed.payloadHash !== decision.reviewedPayloadHash || observed.decision !== decision.decision) throw new MultimodalError("operation_conflict", "原批准已记录其他决定");
          return observed;
        }
        const card = await review(reference);
        if (!card.canDecide || card.payloadHash !== decision.reviewedPayloadHash || card.reviewHash !== decision.reviewedSourceHash)
          throw new MultimodalError("revision_conflict", "已展示的原确认卡已变化，请核对差异后重新确认");
        const original = await record(reference);
        try {
          await session.approvals.decide(session.authority.transaction, { context: original.context, scopeId: original.scopeId, ...reference,
            payload: original.payload, reviewedPayloadHash: decision.reviewedPayloadHash, decision: decision.decision });
        } catch (error) {
          if (error instanceof MultimodalError || error instanceof Error && "code" in error
            && ["INVALID", "FORBIDDEN", "CONFLICT", "AI_ACCESS_DENIED"].includes(String(error.code))) throw error;
          // 原decide结果不明只查同一Proposal/actor唯一批准，绝不换号重批或派发业务。
        }
        return receipt(reference);
      }, { taskId: reference.taskId, operation: "read_metadata" });
    }
  };
}
