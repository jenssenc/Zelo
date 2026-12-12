/** 未提交动作的原人工接管；与政策暂停和唯一操作收据同事务，不建立执行队列。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { optimizationHash } from "./observe";
import type { CarrierPolicy, PolicyEvaluation, PolicyLocator } from "./policy-contracts";
import { AcknowledgePolicyIntervention, PolicyIntervention, PolicyInterventionQuery, PolicyInterventionReceipt, type PolicyInterventionReason } from "./policy-intervention-contracts";
import type { PolicyContext, PolicyExecutionIdentity } from "./policy-ports";
import type { MultimodalCarrierPolicyService } from "./policy-service";

export type PolicyManualOutcome = { status: "manual_required"; intervention: PolicyIntervention; receipt: PolicyInterventionReceipt };
export type PolicyCandidate = { policy: CarrierPolicy; evaluation: PolicyEvaluation };
type Reason = typeof PolicyInterventionReason._type;
function reason(code: string): Reason {
  if (code === "quota_exceeded") return "quota_exceeded";
  if (["not_connected", "unavailable", "cost_unknown", "original_pending", "source_unresolved", "hosting", "action_unavailable"].includes(code)) return "source_unavailable";
  if (["original_safety", "original_qualifications"].includes(code)) return "safety_changed";
  if (["original_authority", "authority_revoked", "responsibility_revoked", "invalid_approval"].includes(code)) return "authority_revoked";
  if (code === "policy_conflict") return "policy_conflict";
  return "scope_changed";
}
/** 只把已核原字段和批准范围投影为差异，不让模型生成拒绝理由或推断业务事实。 */
function differences({ policy, evaluation }: PolicyCandidate) {
  const d = policy.definition, f = evaluation.facts;
  const fields: Record<string, [unknown, unknown]> = {
    counterparty: [d.counterparties, f?.counterpart], route_scope: [{ routes: d.routes, nodes: d.nodes, modes: d.modes }, f && { route: f.route, nodes: f.nodes, mode: f.mode }],
    cargo_scope: [{ classes: d.cargoClasses, unit: d.quantityUnit, min: d.minimumQuantity, max: d.maximumQuantity }, f && { classes: f.cargoClasses, unit: f.quantityUnit, quantity: f.quantity }],
    service_window: [{ from: d.serviceFrom, until: d.serviceUntil, minutes: d.maximumTransitMinutes }, f && { from: f.from, until: f.until }],
    price_range: [{ min: d.pricing.minimumAmount, max: d.pricing.maximumAmount }, f?.amount],
    price_rule_version: [d.pricing.rules, f?.rules], cost_unknown: [d.pricing.margin, f?.cost], margin: [d.pricing.margin, f && { amount: f.amount, cost: f.cost }],
    quota_exceeded: [{ business: d.businessPerPeriod, action: d.perAction }, { used: evaluation.usage, remaining: evaluation.remaining }],
    resource_scope: [d.resources, f && { resources: f.resources, personnel: f.personnel, schedules: f.schedules }], hosting: [d.hosting, f?.hosting]
  };
  const text = (value: unknown) => value === undefined ? "原来源未提供" : JSON.stringify(value).slice(0, 1999);
  return evaluation.issues.map(issue => {
    const gate = issue.code.startsWith("original_") ? issue.code.slice(9) : undefined;
    const pair = fields[issue.code] ?? (gate && f && gate in f.gates ? [true, f.gates[gate as keyof typeof f.gates]] : ["须满足当前原授权及批准范围", issue.message]);
    return { field: issue.code, expected: text(pair[0]), actual: text(pair[1]) };
  });
}
export class PolicyInterventions {
  constructor(private readonly service: MultimodalCarrierPolicyService) {}
  private fingerprint(context: PolicyContext, enterpriseId: string, locator: PolicyLocator, original: PolicyExecutionIdentity) {
    return optimizationHash(["policy-manual-1", context.access.tenantId, context.access.userId, enterpriseId, locator, original]);
  }
  async assertReadIn(context: PolicyContext, value: PolicyIntervention) {
    if (value.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "接管事项不属于当前租户");
    await this.service.authorizeIn(context, value.enterpriseId, "optimization:policy-read");
    if (!this.service.dependencies.sources) planConflict("原业务读取权威未接入，接管详情不可释放");
    await this.service.dependencies.sources.assertReadIn(context, value.enterpriseId, value.locator);
  }
  async assertReceipt(context: PolicyContext, receipt: PolicyInterventionReceipt) {
    const value = await context.store.carrierPolicies.interventionVersion(receipt.interventionId, receipt.revision);
    if (!value || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId || value.state !== receipt.state
      || receipt.action === "refer_policy" && value.operationId !== receipt.operationId) planConflict("原接管收据缺少准确版本");
    await this.assertReadIn(context, value); return value;
  }
  async recoverIn(context: PolicyContext, enterpriseId: string, locator: PolicyLocator, original: PolicyExecutionIdentity): Promise<PolicyManualOutcome | undefined> {
    const stored = await context.store.carrierPolicies.interventionOperation(original.operationId);
    if (stored.status === "absent") return undefined;
    if (stored.status !== "recorded" || stored.receipt.action !== "refer_policy" || stored.receipt.actorId !== context.access.userId
      || stored.receipt.fingerprint !== this.fingerprint(context, enterpriseId, locator, original)) throw new MultimodalError("operation_conflict", "原操作已用于其他办理，不能执行自动动作");
    const { actorId: _actor, fingerprint: _hash, ...receipt } = stored.receipt;
    return { status: "manual_required", intervention: await this.assertReceipt(context, receipt), receipt };
  }
  async referIn(context: PolicyContext, enterpriseId: string, locator: PolicyLocator, original: PolicyExecutionIdentity, candidates: PolicyCandidate[]): Promise<PolicyManualOutcome> {
    await this.service.authorizeIn(context, enterpriseId, "optimization:policy-read", true);
    if (!candidates.length) planConflict("当前无可指定原接管人的适用政策；自动能力不可执行");
    const now = this.service.clock().toISOString(), members = await context.store.members(enterpriseId), rows: PolicyIntervention["candidates"] = [];
    const originalFacts = candidates.map(item => item.evaluation.facts).filter(item => item !== null);
    if (new Set(originalFacts.map(item => optimizationHash([item.intentKey, item.inputHash, item.businessKey]))).size > 1) planConflict("同一原对象的业务意图或事实来源不一致，不能生成接管依据");
    for (const entry of candidates) {
      const { policy, evaluation } = entry, reasons = [...new Set(evaluation.issues.map(issue => reason(issue.code)))];
      if (!reasons.length) throw new Error("接管必须有真实拒因");
      const triggers = reasons.map(item => item === "policy_conflict" ? "scope_changed" as const : item);
      const escalation = triggers.some(item => policy.definition.escalation.on.includes(item));
      const assignedUserId = escalation ? policy.definition.escalation.userId : policy.definition.responsibleUserId;
      let stoppedRevision: number | null = null;
      if (policy.state === "enabled" && triggers.some(item => item === "authority_revoked" || policy.definition.escalation.pauseOn.includes(item))) {
        stoppedRevision = policy.revision + 1;
        await context.store.carrierPolicies.save({ ...policy, revision: stoppedRevision, state: "paused", updatedAt: now, updatedBy: context.access.userId,
          evidence: `原政策暂停并转指定人接管：${reasons.join("、")}` }, policy.revision);
      }
      rows.push({ policyId: policy.id, revision: policy.revision, definition: policy.definition, evaluation, reasons, differences: differences(entry), assignedUserId,
        assignment: escalation ? "escalation" : "responsible", assignmentActive: members.some(member => member.active && member.userId === assignedUserId
          && (escalation || member.role === policy.definition.responsibilityRole)), stoppedRevision });
    }
    const originalProcessAvailable = candidates.every(item => item.evaluation.facts !== null && !item.evaluation.issues.some(issue =>
      ["not_connected", "unavailable", "original_pending", "source_unresolved", "action_unavailable"].includes(issue.code)));
    const { operationId, ...execution } = original, value = PolicyIntervention.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, operationId,
      revision: 1, locator, intentKey: originalFacts[0]?.intentKey ?? null, execution, state: "open", candidates: rows, createdAt: now, createdBy: context.access.userId, updatedAt: now, acknowledgement: null,
      allowedActions: ["acknowledge", "inspect_original", "revise_policy", ...(originalProcessAvailable ? ["use_original_process"] : [])] });
    await context.store.carrierPolicies.saveIntervention(value, 0);
    const receipt = PolicyInterventionReceipt.parse({ operationId, tenantId: value.tenantId, enterpriseId, interventionId: value.id, revision: 1, state: value.state, action: "refer_policy" });
    await context.store.carrierPolicies.saveInterventionReceipt({ ...receipt, actorId: context.access.userId, fingerprint: this.fingerprint(context, enterpriseId, locator, original) });
    return { status: "manual_required", intervention: value, receipt };
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PolicyInterventionQuery.parse(input);
    return this.service.execution.run({ principal, permission: "optimization:policy-read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.service.authorizeIn(context, enterpriseId, "optimization:policy-read");
      const visible: PolicyIntervention[] = [];
      for (const row of await store.carrierPolicies.interventions(enterpriseId)) {
        try { await this.assertReadIn(context, row); visible.push(row); }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      return { rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length };
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.service.execution.run({ principal, permission: "optimization:policy-read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.service.authorizeIn(context, enterpriseId, "optimization:policy-read");
      const value = await store.carrierPolicies.intervention(id);
      if (!value || value.enterpriseId !== enterpriseId || value.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原接管事项不存在或不可见");
      await this.assertReadIn(context, value); return value;
    });
  }
  acknowledge(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = AcknowledgePolicyIntervention.parse(input), fingerprint = optimizationHash([principal.tenantId, principal.subjectId, enterpriseId, id, command]);
    return this.service.execution.run({ principal, permission: "optimization:policy-manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.service.authorizeIn(context, enterpriseId, "optimization:policy-manage", true);
      const previous = await store.carrierPolicies.interventionOperation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作已用于其他办理");
        await this.assertReceipt(context, previous.receipt);
        const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return PolicyInterventionReceipt.parse(receipt);
      }
      const value = await store.carrierPolicies.intervention(id);
      if (!value || value.enterpriseId !== enterpriseId || value.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原接管事项不存在或不可见");
      await this.assertReadIn(context, value); expectPlanRevision(value, command.expectedRevision);
      if (value.state !== "open" || value.acknowledgement) planConflict("原接管事项已确认，不能重写责任事实");
      if (!value.candidates.some(item => item.assignedUserId === access.userId)) throw new MultimodalError("denied", "仅原指定且当前有权的责任人可以接管");
      const now = this.service.clock().toISOString(), next = PolicyIntervention.parse({ ...value, revision: value.revision + 1, state: "acknowledged", updatedAt: now,
        allowedActions: value.allowedActions.filter(action => action !== "acknowledge"),
        acknowledgement: { userId: access.userId, at: now, evidence: command.evidence } });
      await store.carrierPolicies.saveIntervention(next, value.revision);
      const receipt = PolicyInterventionReceipt.parse({ operationId: command.operationId, tenantId: access.tenantId, enterpriseId, interventionId: id, revision: next.revision, state: next.state, action: "acknowledge_policy_intervention" });
      await store.carrierPolicies.saveInterventionReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
}
