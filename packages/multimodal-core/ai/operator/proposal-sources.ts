/** 从MM22/MM23原快照和prepare/observe生成C05预览；不调用execute、不重新计算领域事实。 */
import type { AiProposalPayloadDraft, AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { supervisionMetricDescription, supervisionSelectionFromCommand } from "../../src/reporting/supervision-submissions/contracts";
import { OriginalNotificationInput, createFinanceNotificationProposal } from "../finance-supervision/proposal";
import type { createFinanceNotificationParticipant } from "../finance-supervision/notifications";
import { OriginalSupervisionSubmission, createSupervisionSubmissionProposal, type createSupervisionSubmissionParticipant } from "../finance-supervision/supervision-submission";
import { OriginalOperationsCaseSubmission, createOperationsCaseSubmissionProposal, type createOperationsCaseSubmissionParticipant } from "../finance-supervision/operations-case-submission";
import { OriginalIncidentSubmission, createIncidentSubmissionProposal, type IncidentSubmissionParticipant } from "../transport/incident-submission";
import { OriginalInvoiceSubmission, createInvoiceSubmissionProposal, type createInvoiceSubmissionParticipant } from "../finance-supervision/invoice-submission";
import { OriginalRefundSubmission, createRefundSubmissionProposal, type createRefundSubmissionParticipant } from "../finance-supervision/refund-submission";
import { denied, OperatorAssistantError, type ScopeProof } from "./contracts";
import { same } from "./authority";
import { OperatorBusinessReceipt, OperatorProposalCard } from "./proposal-contracts";
import type { OperatorProposalSource } from "./proposals";

export interface OperatorProposalSnapshots {
  /** 原Task/Proposal持久快照；当前源对象、字段/用途及角色投影均复权，不接受浏览器传原材料。 */
  read(context: AiExecutionContext, scope: ScopeProof, taskId: string, reference: AiProposalSnapshotRefDraft): Promise<unknown>;
  /** 原字段外发门禁，允许时返回同一事实；需要删字段则拒绝，不能批准被截断的卡片。 */
  release(context: AiExecutionContext, scope: ScopeProof, value: OperatorProposalCard | OperatorBusinessReceipt): Promise<unknown>;
}
type ReadParticipant<Factory extends (...args: never[]) => unknown> = Pick<ReturnType<Factory>, Extract<keyof ReturnType<Factory>, "prepare" | "observe">>;
export interface OperatorProposalParticipants {
  notifications?: ReadParticipant<typeof createFinanceNotificationParticipant>;
  supervision?: ReadParticipant<typeof createSupervisionSubmissionParticipant>;
  operations?: ReadParticipant<typeof createOperationsCaseSubmissionParticipant>;
  incidents?: Pick<IncidentSubmissionParticipant, "prepare" | "observe">;
  invoices?: ReadParticipant<typeof createInvoiceSubmissionParticipant>;
  refunds?: ReadParticipant<typeof createRefundSubmissionParticipant>;
}
const fixed = (payload: AiProposalPayloadDraft<string, string>) => ({ source: payload.actions[0].input, scope: payload.scope,
  taskId: payload.taskId, proposalId: payload.proposalId, proposalRevision: payload.revision, actionId: payload.actions[0].actionId, expiresAt: payload.expiresAt });
function exact(left: unknown, right: unknown) { if (!same(left, right)) throw new OperatorAssistantError("changed", "原业务材料、版本或确认摘要已变化"); }
const text = (value: unknown) => value === null || value === undefined ? "未提供" : typeof value === "string" ? value : JSON.stringify(value);
function card(title: string, evidence: string, meaning: string, values: Array<[string, unknown]>): OperatorProposalCard {
  return OperatorProposalCard.parse({ title, evidence, meaning, changes: values.map(([label, value]) => ({ label, before: "原已保存材料", after: text(value) })) });
}
function result(operationId: string, value: { status: string; operationId?: string; receiptReference?: string; state?: string }): OperatorBusinessReceipt {
  if (value.status === "recorded" && value.operationId !== operationId) denied();
  return OperatorBusinessReceipt.parse({ operationId, status: value.status === "recorded" ? "recorded" : "unknown",
    receiptReference: value.status === "recorded" ? value.receiptReference : null, state: value.status === "recorded" ? value.state : null });
}
export function createOperatorProposalSources(snapshots: OperatorProposalSnapshots, participants: OperatorProposalParticipants): readonly OperatorProposalSource[] {
  const sources: OperatorProposalSource[] = [];
  async function original(context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) {
    const action = payload.actions[0];
    if (payload.atomicity !== "single_action" || payload.actions.length !== 1 || payload.audience !== "operator"
      || !same(action.input, action.preview)) denied();
    const raw = await snapshots.read(context, scope, payload.taskId, action.input);
    if (requestFingerprint(raw) !== action.input.contentHash) denied(); return raw;
  }
  if (participants.notifications) {
    const participant = participants.notifications;
    const read: (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => Promise<ReturnType<typeof OriginalNotificationInput.parse>> = async (context, scope, payload) => {
      const value = OriginalNotificationInput.parse(await original(context, scope, payload));
      if (scope.selection.role === "regulator" || scope.selection.role === "carrier" && value.command.enterpriseId !== scope.selection.enterpriseId) denied();
      exact(createFinanceNotificationProposal({ ...fixed(payload), original: value }), payload); return value;
    };
    sources.push({ toolCode: "multimodal.notification.send", toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { preview: p, command } = value;
        exact((await participant.prepare(principal, command)).original, value);
        return { operationId: command.operationId, card: card("确认投递原已审核通知", `模板 ${p.templateId}@${p.templateRevision}；来源 ${p.sourceVersion}`,
          "批准后由原Runner投递有限受众的站内消息；外部渠道未接不能视为送达。",
          [["通知版本", p.revision], ["渠道", p.channel], ["渠道状态", p.channelStatus], ["接收人", p.recipientIds], ["标题", p.title], ["正文", p.text]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload); return result(value.command.operationId, await participant.observe(principal, value.command));
      }
    });
  }
  if (participants.supervision) {
    const participant = participants.supervision;
    const read = async (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => {
      if (scope.selection.role !== "regulator") denied();
      const value = OriginalSupervisionSubmission.parse(await original(context, scope, payload));
      exact(createSupervisionSubmissionProposal({ ...fixed(payload), original: value }), payload); return value;
    };
    for (const toolCode of ["multimodal.supervision.request.submit", "multimodal.supervision.review.submit"]) sources.push({ toolCode, toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { preview: p, command } = value;
        exact((await participant.prepare(principal, supervisionSelectionFromCommand(command))).original, value);
        const issuance: Array<[string, unknown]> = p.issuance ? [
          ["签发人所属单位", p.issuance.signer.organizationName], ["签发人", p.issuance.signer.name],
          ["核查用途", p.issuance.requirements.purpose], ["所需最少材料", p.issuance.requirements.materials]
        ] : [];
        const metric = p.issuance?.metric;
        if (metric) {
          const description = supervisionMetricDescription(metric);
          issuance.push(["核查指标", description.label], ["统计范围", description.scope],
            ["统计期间", metric.from + " 至 " + metric.until + "（不含） · " + metric.timeZone], ["数据截止", metric.cutoff],
            ["统计口径", metric.timeBasis], ["口径版本", metric.definitionVersion]);
          if (metric.comparison) issuance.push(["对比期间", metric.comparison.from + " 至 " + metric.comparison.until + "（不含） · " + metric.comparison.timeZone]);
          if (metric.report) issuance.push(["原报告", metric.report.id + " · 第 " + metric.report.revision + " 版"]);
        }
        return { operationId: command.operationId, card: card(command.kind === "request" ? "确认发出监管说明要求" : "确认复核原企业回复", p.evidence,
          "只提交说明事项或复核原回复；不代企业更正业务、不执行资金或行政处罚。",
          [["责任企业", p.responsibleEnterprise], ...issuance, ["来源", p.reference], ["来源版本", p.sourceVersion], ["期限", p.dueAt], ["原问题", p.question],
            ["原回复", p.replyText], ["回复证据", p.replyEvidence], ["回复附件数", p.replyAttachmentCount], ["业务更正数", p.correctionCount], ["本次决定", p.decision], ["本次内容", p.text]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload), observed = await participant.observe(principal, value);
        return result(value.command.operationId, observed.status === "recorded" ? { status: observed.status, ...observed.receipt } : observed);
      }
    });
  }
  if (participants.operations) {
    const participant = participants.operations;
    const read = async (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => {
      if (scope.selection.role !== "operator") denied();
      const value = OriginalOperationsCaseSubmission.parse(await original(context, scope, payload));
      exact(createOperationsCaseSubmissionProposal({ ...fixed(payload), original: value }), payload); return value;
    };
    sources.push({ toolCode: "multimodal.operations.case.submit", toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { command, draft } = value, { draftHash: _hash, responsibilityVersion: _version, ...selection } = command;
        exact((await participant.prepare(principal, selection)).original, value);
        return { operationId: command.operationId, card: card("确认移交运营治理事项", draft.evidence,
          "原消息域创建待接手事项；接收方须以自己的当前身份接手，不继承本任务的经营、资金或权限能力。",
          [["事项", draft.title], ["问题", draft.description], ["办理要求", draft.requirement], ["责任企业", draft.responsibleEnterpriseId],
            ["待接手用户", draft.assigneeUserId], ["期限", draft.dueAt], ["来源版本", draft.sources], ["责任授权版本", draft.responsibilityVersion]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload), observed = await participant.observe(principal, value);
        return result(value.command.operationId, observed.status === "recorded" ? { status: observed.status, ...observed.receipt } : observed);
      }
    });
  }
  if (participants.incidents) {
    const participant = participants.incidents;
    const read = async (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => {
      const value = OriginalIncidentSubmission.parse(await original(context, scope, payload));
      if (scope.selection.role !== "carrier" || value.input.enterpriseId !== scope.selection.enterpriseId) denied();
      exact(createIncidentSubmissionProposal({ ...fixed(payload), original: value, audience: "operator" }), payload); return value;
    };
    sources.push({ toolCode: "multimodal.exception.submit", toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { input, preview: { draft } } = value, { previewHash: _hash, ...command } = input.command;
        exact((await participant.prepare(principal, { ...input, command })).original, value);
        return { operationId: command.operationId, card: card("确认提交原异常报告", draft.evidence,
          "只提交异常事实，责任保持待核；不代表货物已处置、客户已同意或资金已发生。",
          [["订单", draft.orderId], ["运单", draft.waybillId], ["异常类别", draft.category], ["发生时间", draft.occurredAt], ["事实描述", draft.description],
            ["来源版本", draft.source], ["责任结论", "待核"]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload), observed = await participant.observe(principal, value), operationId = value.input.command.operationId;
        if (observed.status !== "recorded") return result(operationId, observed);
        const incident = observed.receipt.records.find(row => row.kind === "incident");
        if (!incident) denied();
        return result(operationId, { status: "recorded", operationId: observed.receipt.operationId, state: incident.state, receiptReference: `multimodal:operation:${operationId}` });
      }
    });
  }
  if (participants.invoices) {
    const participant = participants.invoices;
    const read = async (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => {
      const value = OriginalInvoiceSubmission.parse(await original(context, scope, payload));
      if (scope.selection.role !== "carrier" || value.command.enterpriseId !== scope.selection.enterpriseId || value.command.customerId !== null) denied();
      exact(createInvoiceSubmissionProposal({ ...fixed(payload), original: value, audience: "operator" }), payload); return value;
    };
    sources.push({ toolCode: "multimodal.invoice.request.submit", toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { command, preview: p } = value, { draftHash: _hash, ...selection } = command;
        exact((await participant.prepare(principal, selection)).original, value);
        return { operationId: command.operationId, card: card("确认提交原开票申请", command.evidence,
          "只将原开票草稿提交审核；原金额由发票服务决定，批准不代表已开票或执行资金。",
          [["申请版本", p.revision], ["申请抬头", p.header], ["申请方向", p.purpose], ["票据颜色", p.colour], ["申请明细", p.lines], ["原申请金额", p.amounts], ["来源时间", p.updatedAt]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload), observed = await participant.observe(principal, value);
        return result(value.command.operationId, observed.status === "recorded" ? { status: observed.status, ...observed.receipt } : observed);
      }
    });
  }
  if (participants.refunds) {
    const participant = participants.refunds;
    const read = async (context: AiExecutionContext, scope: ScopeProof, payload: AiProposalPayloadDraft<string, string>) => {
      const value = OriginalRefundSubmission.parse(await original(context, scope, payload));
      if (scope.selection.role !== "carrier" || value.command.enterpriseId !== scope.selection.enterpriseId || value.command.customerId !== null) denied();
      exact(createRefundSubmissionProposal({ ...fixed(payload), original: value, audience: "operator" }), payload); return value;
    };
    sources.push({ toolCode: "multimodal.refund.request.submit", toolVersion: "1",
      async review(context, principal, scope, payload) {
        const value = await read(context, scope, payload), { command, preview: p } = value, { draftHash: _hash, ...selection } = command;
        exact((await participant.prepare(principal, selection)).original, value);
        return { operationId: command.operationId, card: card("确认提交原退款申请", command.evidence, p.application.meaning,
          [["原退款草稿", command.refundId], ["草稿版本", command.expectedRevision], ["原流水", p.application.movementId], ["原流水状态", p.movementState],
            ["申请金额", p.application.requestedAmount], ["申请原因", p.application.reason], ["来源时间", p.sourceUpdatedAt]]) };
      }, async observe(context, principal, scope, payload) {
        const value = await read(context, scope, payload), observed = await participant.observe(principal, value);
        return result(value.command.operationId, observed.status === "recorded"
          ? { status: observed.status, operationId: observed.receipt.operationId, receiptReference: observed.receipt.receiptReference, state: observed.receipt.application.state } : observed);
      }
    });
  }
  return sources.map(source => ({ ...source,
    async review(context, principal, scope, payload) {
      const before = await original(context, scope, payload), value = await source.review(context, principal, scope, payload);
      exact(value.card, await snapshots.release(context, scope, value.card)); exact(before, await original(context, scope, payload)); return value;
    }, async observe(context, principal, scope, payload) {
      const before = await original(context, scope, payload), value = await source.observe(context, principal, scope, payload);
      exact(value, await snapshots.release(context, scope, value)); exact(before, await original(context, scope, payload)); return value;
    }
  }));
}
