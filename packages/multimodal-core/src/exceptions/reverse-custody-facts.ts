/** 保管答复只认原变更历史和唯一收据；不复写货物位置、不要求历史经办人继续在职。 */
import { createHash } from "node:crypto";
import type { TransportChangeRequest } from "./change-contracts";
import { TransportChangeAgreementSchema, TransportChangeRequestSchema } from "./change-contracts";
import type { ExceptionsContext } from "./ports";
import type { ExceptionsReceipt } from "./contracts";
import { RespondReverseCustody, ReverseCustodyPreparation, type ReverseCustodyDecision } from "./reverse-custody-contracts";
import { planConflict } from "../transport-plans/rules";
/** 只读历史事实所需的租户及原仓储；不承接当前办理授权。 */
type ReverseCustodyFactsContext = { store: Pick<ExceptionsContext["store"], "exceptions">; access: Pick<ExceptionsContext["access"], "tenantId"> };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function reverseCustodyTerms(request: TransportChangeRequest, enterpriseId: string) {
  const agreement = request.agreement, proposal = request.proposal.reversePlan, impact = agreement?.impact.reversePlan;
  if (request.state !== "agreement_accepted" || agreement?.customerDecision?.decision !== "accept" || !proposal || !impact
    || !same(impact.sourcePlan, proposal.sourcePlan)) planConflict("保管接续须有原双方已确认的逆向方案");
  const positions = impact.positions.filter(position => position.custodianEnterpriseId === enterpriseId
    && impact.requiredCustodyContinuations.includes(position.id));
  if (!positions.length || new Set(positions.map(value => value.id)).size !== positions.length)
    planConflict("本企业没有该方案中的原实际保管待接续量");
  const allocations = proposal.roots.flatMap(root => {
    const selected = root.positions.filter(position => positions.some(value => value.id === position.positionId));
    if (!selected.length) return [];
    const flow = proposal.flows.find(value => value.id === root.flowId), segment = proposal.segments.find(value => value.id === flow?.segmentId);
    if (!flow || flow.sources.length || !segment) planConflict("原保管位置缺少准确后继节点分配");
    return [{ flowId: root.flowId, segment, positions: selected }];
  });
  const terms = { requestId: request.id, orderId: request.orderId, enterpriseId, contractEnterpriseId: request.enterpriseId,
    sourcePlan: proposal.sourcePlan, agreementHash: agreement.previewHash, sourceBasisHash: impact.basisHash,
    positions, allocations, businessEffect: "continue_original_custody_only" as const };
  return { ...terms, preparationHash: createHash("sha256").update(JSON.stringify(terms)).digest("hex") };
}
export async function assertReverseCustodyDecisionIn(context: ReverseCustodyFactsContext, request: TransportChangeRequest, decision: ReverseCustodyDecision) {
  const raw = await context.store.exceptions.version("change_request", request.id, decision.requestRevision),
    prior = await context.store.exceptions.version("change_request", request.id, decision.requestRevision - 1),
    saved = raw ? TransportChangeRequestSchema.parse(raw) : null,
    receipt = await context.store.exceptions.operation(decision.operationId), terms = reverseCustodyTerms(request, decision.enterpriseId);
  if (!saved || !prior || request.tenantId !== context.access.tenantId || saved.tenantId !== request.tenantId
    || decision.requestRevision > request.revision || saved.updatedBy !== decision.by || saved.updatedAt !== decision.at
    || decision.agreementHash !== terms.agreementHash || decision.preparationHash !== terms.preparationHash
    || !same(decision.positionIds, terms.positions.map(value => value.id))
    || !same(saved.reverseCustodyDecisions, [...prior.reverseCustodyDecisions ?? [], decision])
    || prior.reverseCustodyDecisions?.some(value => value.enterpriseId === decision.enterpriseId)
    || !request.reverseCustodyDecisions?.some(value => same(value, decision))) planConflict("原保管答复缺少准确双方方案及追加历史");
  const body = (value: TransportChangeRequest) => { const { revision: _revision, updatedBy: _by, updatedAt: _at, reverseCustodyDecisions: _decisions, ...rest } = value; return rest; };
  const agreementTerms = TransportChangeAgreementSchema.omit({ executionStatus: true, contractExecution: true, commissionExecutions: true }).strip();
  if (!same(body(saved), body(prior)) || !same(saved.proposal, request.proposal) || !same(agreementTerms.parse(saved.agreement), agreementTerms.parse(request.agreement)))
    planConflict("保管答复不能改写原合同方案、客户决定或其他处置结果");
  const command = RespondReverseCustody.parse({ operationId: decision.operationId, expectedRevision: decision.requestRevision - 1,
    expectedPreparationHash: decision.preparationHash, decision: decision.decision, evidence: decision.evidence }),
    fingerprint = createHash("sha256").update(JSON.stringify([request.tenantId, decision.by, "operator", decision.enterpriseId,
      "exceptions:confirm", "respond_reverse_custody", request.id, command])).digest("hex");
  if (receipt.status !== "recorded" || receipt.receipt.operationId !== decision.operationId || receipt.receipt.action !== "respond_reverse_custody"
    || receipt.receipt.fingerprint !== fingerprint || receipt.receipt.actorId !== decision.by || receipt.receipt.actorEnterpriseId !== decision.enterpriseId
    || receipt.receipt.tenantId !== request.tenantId || receipt.receipt.enterpriseId !== request.enterpriseId || receipt.receipt.orderId !== request.orderId
    || receipt.receipt.requesterUserId !== request.customerUserId || receipt.receipt.records.length !== 1 || receipt.receipt.records[0].kind !== "change_request"
    || receipt.receipt.records[0].id !== request.id || receipt.receipt.records[0].revision !== decision.requestRevision
    || receipt.receipt.records[0].state !== "agreement_accepted") planConflict("保管答复缺少同号原结果，状态和说明不能代替明确接受");
}
export async function reverseCustodyDecisionsIn(context: ExceptionsContext, request: TransportChangeRequest) {
  const decisions = request.reverseCustodyDecisions ?? [];
  if (new Set(decisions.map(value => value.enterpriseId)).size !== decisions.length
    || new Set(decisions.map(value => value.operationId)).size !== decisions.length) planConflict("同一方案保管答复企业或原操作不能重复");
  for (const decision of decisions) await assertReverseCustodyDecisionIn(context, request, decision);
  return decisions;
}
export async function assertReverseCustodyReceiptIn(context: ReverseCustodyFactsContext, receipt: ExceptionsReceipt) {
  if (receipt.action !== "respond_reverse_custody") return;
  const record = receipt.records[0], raw = record?.kind === "change_request" ? await context.store.exceptions.version("change_request", record.id, record.revision) : null;
  if (!raw || receipt.records.length !== 1 || !receipt.actorEnterpriseId) planConflict("原保管答复收据缺少本企业申请历史");
  const request = TransportChangeRequestSchema.parse(raw), decision = request.reverseCustodyDecisions?.at(-1);
  if (!decision || decision.operationId !== receipt.operationId || decision.enterpriseId !== receipt.actorEnterpriseId)
    planConflict("保管答复收据未指向本次明确决定");
  await assertReverseCustodyDecisionIn(context, request, decision);
}
export function reverseCustodyPreparation(request: TransportChangeRequest, enterpriseId: string) {
  return ReverseCustodyPreparation.parse({ ...reverseCustodyTerms(request, enterpriseId), requestRevision: request.revision,
    decision: request.reverseCustodyDecisions?.find(value => value.enterpriseId === enterpriseId) ?? null });
}
