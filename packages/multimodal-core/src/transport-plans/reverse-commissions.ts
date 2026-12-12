/** 原双边委托的逆向依据与承诺量；只核原确认计划/收据，不授委托方成员权或转移实际保管。 */
import { add, compare, decimal } from "../billing/decimal";
import { CommissionSchema, RespondCommission, type Commission, type ReverseTransportPlan } from "./contracts";
import { createHash } from "node:crypto";
import type { PlansContext } from "./ports";
import { confirmedReversePlanIn } from "./reverse-plan-basis";
import { assertCargoAgainst, planConflict, sumQuantity } from "./rules";

type Binding = Pick<Commission, "tenantId" | "enterpriseId" | "orderId" | "planId" | "segmentId" | "projectScope" | "reverseExecution" | "arrangement" | "supplierEnterpriseId" | "cargo" | "segment">;
export async function reverseCommissionBasisIn(context: PlansContext, value: Binding, currentRequired: boolean) {
  if (!value.reverseExecution || value.reverseExecution.commission || value.projectScope || value.arrangement !== "delegated" || !value.supplierEnterpriseId
    || value.supplierEnterpriseId === value.enterpriseId) planConflict("逆向委托须绑定原逆向批次及真实入驻受托企业，不能冒用正向或自营依据");
  const basis = await confirmedReversePlanIn(context, value.reverseExecution, currentRequired), { plan, flow, segment } = basis;
  if (value.tenantId !== context.access.tenantId || plan.enterpriseId !== value.enterpriseId || plan.orderId !== value.orderId
    || plan.id !== value.planId || segment.id !== value.segmentId || JSON.stringify(segment) !== JSON.stringify(value.segment)
    || plan.source.enterpriseId !== plan.enterpriseId || plan.source.carrier.enterpriseId !== plan.enterpriseId)
    planConflict("逆向委托须保留原接回责任企业、计划确认版本及准确运输段");
  const order = await context.store.orders.get("order", value.orderId);
  if (!order || order.tenantId !== plan.tenantId || order.enterpriseId !== plan.enterpriseId || order.kind !== "transport"
    || order.payload.kind !== "transport" || !["customer_confirmed", "cancelled"].includes(order.state) || !order.acceptedQuote
    || (order.projectScope?.projectId ?? null) !== plan.source.projectId) planConflict("逆向委托缺少原成交合同及项目责任关系");
  if (currentRequired) {
    const owner = await context.store.find(value.enterpriseId);
    if (!owner || owner.tenantId !== plan.tenantId || owner.state !== "active") planConflict("原逆向责任企业当前不能新增委托承诺");
  }
  assertCargoAgainst(flow.cargo, value.cargo);
  return { ...basis, order };
}

/** 同次接回同一批次的已发委托共同占承诺量，不能通过后继计划或另建草稿再承诺一份。 */
export async function reverseCommittedCommissionsIn(context: PlansContext, plan: ReverseTransportPlan, flowId: string, excludedId?: string) {
  const commissions = (await context.store.transportPlans.records(plan.orderId, "commission")).filter(value => value.id !== excludedId
    && value.reverseExecution?.pickupId === plan.source.pickupId && value.reverseExecution.flowId === flowId
    && ["pending", "accepted", "cancel_pending"].includes(value.state));
  for (const value of commissions) {
    if (!value.issuedAt || value.tenantId !== plan.tenantId || value.enterpriseId !== plan.enterpriseId
      || value.reverseExecution?.sourceHash !== plan.source.sourceHash) planConflict("原逆向委托承诺缺少相符来源或已发事实");
    await reverseCommissionBasisIn(context, value, false);
  }
  return commissions;
}
export async function reverseCommittedCargoIn(context: PlansContext, plan: ReverseTransportPlan, flowId: string, excludedId?: string) {
  return (await reverseCommittedCommissionsIn(context, plan, flowId, excludedId)).flatMap(value => value.cargo);
}
export async function reverseCommissionCapacityIn(context: PlansContext, value: Commission, lockProject = true) {
  const basis = await reverseCommissionBasisIn(context, value, true), { plan, flow, order } = basis;
  if (lockProject && plan.source.projectId) await context.store.orders.lockProject(plan.source.projectId);
  const commitments = await reverseCommittedCommissionsIn(context, plan, flow.id, value.id);
  const reservations = plan.source.projectId ? await context.store.transportPlans.projects.records(plan.source.projectId, "reservation")
    : await context.store.transportPlans.records(order.id, "reservation"),
    occupied = reservations.filter(item => item.reverseExecution?.pickupId === plan.source.pickupId
      && item.reverseExecution.flowId === flow.id && item.state !== "released"
      && !commitments.some(commission => commission.id === item.reverseExecution?.commission?.id));
  const other = commitments.flatMap(commission => commission.cargo);
  for (const line of value.cargo) {
    const limit = flow.cargo.find(item => item.lineId === line.lineId && item.unit === line.unit),
      assigned = sumQuantity([...other, ...occupied].filter(item => item.lineId === line.lineId && item.unit === line.unit), item => item.quantity);
    if (!limit || compare(add(assigned, decimal(line.quantity)), decimal(limit.quantity)) > 0)
      planConflict("逆向批次的原预留、装载及已发委托合计超过已确认量");
  }
  // 只读计划历史不取得其所有企业读取权；采购双方当前资格仍由唯一委托服务复核。
  return basis;
}

/** 后继执行只认受托方原接受收据；取消待确认保留历史，新增运输另核当前accepted。 */
export async function acceptedReverseCommissionIn(context: PlansContext, commission: Commission, currentRequired: boolean) {
  const basis = await reverseCommissionBasisIn(context, commission, currentRequired), acceptance = commission.reverseAcceptance;
  if (!acceptance || currentRequired && commission.state !== "accepted") planConflict("原逆向委托尚无受托方明确接受或当前已停止新执行");
  const raw = await context.store.transportPlans.version("commission", commission.id, acceptance.revision);
  if (!raw) planConflict("原逆向接受历史缺失");
  const saved = CommissionSchema.parse(raw), original = await context.store.transportPlans.operation(acceptance.operationId);
  const commitment = (value: Commission) => [value.planId, value.segmentId, value.supplier, value.pricingLines, value.calculation,
    value.evidenceRequirements, value.responsibility, value.baseCommissionId, value.issuedAt, value.createdBy, value.createdAt, value.reverseCustodyContinuation, value.reverseCustodyHandover];
  if (saved.state !== "accepted" || saved.responseMethod !== "platform" || !saved.respondedBy || !saved.respondedAt || !saved.responseEvidence
    || saved.updatedBy !== saved.respondedBy || saved.updatedAt !== saved.respondedAt || saved.externalResponse !== null
    || saved.id !== commission.id || saved.tenantId !== commission.tenantId || saved.enterpriseId !== commission.enterpriseId
    || saved.supplierEnterpriseId !== commission.supplierEnterpriseId || saved.orderId !== commission.orderId || saved.version !== commission.version
    || saved.revision !== acceptance.revision || JSON.stringify(saved.reverseAcceptance) !== JSON.stringify(acceptance)
    || JSON.stringify(saved.reverseExecution) !== JSON.stringify(commission.reverseExecution)
    || JSON.stringify(saved.cargo) !== JSON.stringify(commission.cargo) || JSON.stringify(saved.segment) !== JSON.stringify(commission.segment)
    || JSON.stringify(commitment(saved)) !== JSON.stringify(commitment(commission)))
    planConflict("逆向受托接受历史与当前原委托版本不符");
  const command = RespondCommission.parse({ operationId: acceptance.operationId, expectedRevision: acceptance.revision - 1, decision: "accept", evidence: saved.responseEvidence }),
    fingerprint = createHash("sha256").update(JSON.stringify([saved.tenantId, saved.respondedBy, "operator", saved.supplierEnterpriseId,
      "commissions:respond", "respond_commission", saved.id, command])).digest("hex");
  if (original.status !== "recorded" || original.receipt.operationId !== acceptance.operationId || original.receipt.tenantId !== saved.tenantId
    || original.receipt.enterpriseId !== saved.supplierEnterpriseId || original.receipt.orderId !== saved.orderId
    || original.receipt.actorId !== saved.respondedBy || original.receipt.fingerprint !== fingerprint || original.receipt.action !== "respond_commission"
    || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "commission" || original.receipt.records[0].id !== saved.id
    || original.receipt.records[0].revision !== saved.revision || original.receipt.records[0].state !== "accepted")
    planConflict("逆向受托接受缺少原唯一收据，状态字段不能代替双方办理");
  return { ...basis, commission, acceptedCommission: saved };
}
