/** T26调用原普通/项目计划确认；批准、原版本及收据同Native，仅确认本企业合同，不替他方确认。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { TransportPlanSchema, type PlansReceipt } from "../../transport-plans/contracts";
import { ProjectPlanSchema, type ProjectPlansReceipt } from "../../transport-plans/project-contracts";
import type { PlansContext, PlansExecution } from "../../transport-plans/ports";
import { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalRepository } from "../../service";
import { withMultimodalNative } from "../../postgres";
import { PlanConfirmInput } from "./contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const OriginalPlanConfirmation = z.object({ version: z.literal("multimodal-plan-confirm-1"), input: PlanConfirmInput,
  preview: z.discriminatedUnion("kind", [z.object({ kind: z.literal("legacy"), plan: TransportPlanSchema, basePlan: TransportPlanSchema.nullable(),
    contractBasis: z.object({ id: Id, enterpriseId: Id, revision: TransportRevision, quoteId: Id.nullable(), quoteVersion: TransportRevision.nullable() }).strict(), sourceHash: hash }).strict(),
  z.object({ kind: z.literal("project"), visibility: z.enum(["coordination", "contract"]), plan: ProjectPlanSchema,
    projectBasis: z.object({ id: Id, revision: TransportRevision, configurationRevision: TransportRevision, mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]) }).strict(),
    ownOrderIds: z.array(Id).max(1000), completeOnCommit: z.boolean(), sourceHash: hash }).strict()]) }).strict();
export type OriginalPlanConfirmation = z.infer<typeof OriginalPlanConfirmation>;
export type PlanConfirmationReceipt = PlansReceipt | ProjectPlansReceipt;
export interface PlanConfirmationBinding { principal: CorePrincipal; input: z.infer<typeof PlanConfirmInput>; inputHash: string }
export interface PlanConfirmationApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalPlanConfirmation;
}
export interface PlanConfirmationParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalPlanConfirmation; fingerprint: string }>;
  execute(principal: CorePrincipal, call: PlanConfirmationApprovedCall): Promise<PlanConfirmationReceipt>;
  observe(principal: CorePrincipal, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: PlanConfirmationReceipt }>;
}
const code = "multimodal.plan.confirm", resourceType = "multimodal-plan";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput, source: ApprovalEffectSource<PlanConfirmationBinding>) {
  return persistence.attachEffect(held, code, source);
}
const effects = new WeakMap<PlanConfirmationApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
function checkOriginal(original: OriginalPlanConfirmation) {
  const { input, preview } = original;
  if (input.kind !== preview.kind || input.id !== preview.plan.id || input.command.expectedRevision !== preview.plan.revision || preview.plan.state !== "draft")
    throw new MultimodalError("state_conflict", "原计划预览与本次确认对象、种类或修订不符");
  if (input.kind === "legacy" && preview.kind === "legacy" && (preview.plan.enterpriseId !== input.enterpriseId
    || preview.contractBasis.id !== preview.plan.orderId || preview.contractBasis.enterpriseId !== input.enterpriseId)) return denied("普通计划不属于本企业原合同");
  if (input.kind === "project" && preview.kind === "project" && (preview.projectBasis.id !== preview.plan.projectId
    || new Set(input.command.orderIds).size !== input.command.orderIds.length
    || input.command.orderIds.some(id => !preview.ownOrderIds.includes(id) || !preview.plan.bindings.some(binding => binding.orderId === id))))
    return denied("本次项目确认必须逐合同属于本企业已获权范围");
}
/** 仅原持久批准attachEffect产生此调用；JSON和模型自报确认不能替代批准。 */
export function createPlanConfirmationApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>; held: HeldApprovalConsumptionInput;
  source: ApprovalEffectSource<PlanConfirmationBinding>; proposal: AiProposalPayloadDraft<string, string>; original: unknown }): PlanConfirmationApprovedCall {
  const original = OriginalPlanConfirmation.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId) return denied("原持久批准不属于本次计划确认");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createPlanConfirmationProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalPlanConfirmation.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: hash }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.preview.plan.tenantId || input.source.contentHash !== requestFingerprint(original)) return denied("原计划提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision, audience: "operator", scope: input.scope,
    actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType, resourceId: original.input.id, version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
export function createPlanConfirmationParticipant(service: MultimodalTransportPlansService, clock: () => Date = service.workflow.clock): PlanConfirmationParticipant {
  function inContext(context: PlansContext) {
    service.workflow.context(context.principal, context); let dispatched = false;
    const execution: PlansExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.purpose !== "business" || !["plans:read", "plans:confirm"].includes(request.permission)
        || request.write && (request.permission !== "plans:confirm" || request.startsNewBusiness !== true || dispatched)) return denied("计划参加者只能加入原读取与本次唯一确认事务");
      if (request.write) dispatched = true; return work(context.store, context.access);
    } }; return new MultimodalTransportPlansService(execution, service.workflow.dependencies, clock);
  }
  const prepare = (selected: z.infer<typeof PlanConfirmInput>, original: MultimodalTransportPlansService, principal: CorePrincipal) => selected.kind === "legacy"
    ? original.plans.prepareConfirmation(principal, selected.enterpriseId, selected.id, selected.command)
    : original.projects.plans.prepareConfirmation(principal, selected.enterpriseId, selected.id, selected.command);
  const observe = (selected: z.infer<typeof PlanConfirmInput>, original: MultimodalTransportPlansService, principal: CorePrincipal) => selected.kind === "legacy"
    ? original.plans.observeConfirmation(principal, selected.enterpriseId, selected.id, selected.command)
    : original.projects.plans.observeConfirmation(principal, selected.enterpriseId, selected.id, selected.command);
  return {
    async prepare(principal, input) {
      const selected = PlanConfirmInput.parse(input), preview = await prepare(selected, service, principal);
      const original = OriginalPlanConfirmation.parse({ version: "multimodal-plan-confirm-1", input: selected, preview }); checkOriginal(original);
      return { original, fingerprint: requestFingerprint(original) };
    },
    async execute(principal, call) {
      const bound = effects.get(call), original = OriginalPlanConfirmation.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0]; checkOriginal(original);
      const selected = original.input, fingerprint = requestFingerprint(original);
      if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
        || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
        || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.preview.plan.tenantId !== principal.tenantId
        || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
        || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1 || a.toolCode !== code || a.toolVersion !== "1"
        || a.input.contentHash !== fingerprint || requestFingerprint(a.input) !== requestFingerprint(a.preview)
        || a.target.resourceType !== resourceType || a.target.resourceId !== selected.id || a.target.version !== String(selected.command.expectedRevision)
        || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
        || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId))
        return denied("原计划批准与当前身份、对象、来源或范围不一致");
      const { effect } = bound, binding = { principal, input: selected, inputHash: fingerprint }, expectedRef = `multimodal:operation:${selected.command.operationId}`;
      await effect.authorize(binding); const recovered = await effect.recover(binding);
      return service.workflow.execution.run({ principal, permission: "plans:confirm", purpose: "business", write: true, startsNewBusiness: recovered === null },
        (store, access) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
          const context = service.workflow.context(principal, { store, access }), current = inContext(context);
          if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId)) return denied("原批准的数据范围已变化");
          const existing = await observe(selected, current, principal);
          if (recovered !== null) {
            if (recovered !== expectedRef || existing.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与计划确认收据不一致");
            await effect.replay(binding, expectedRef); return existing.receipt;
          }
          if (existing.status === "recorded") throw new MultimodalError("operation_conflict", "原计划已有结果但缺匹配批准消费，请核对原号");
          if (original.preview.kind === "project") await store.orders.lockProject(original.preview.projectBasis.id);
          const preview = await prepare(selected, current, principal);
          if (requestFingerprint(preview) !== requestFingerprint(original.preview)) throw new MultimodalError("revision_conflict", "原计划、合同、前版或本企业范围已变化，请重新预览确认");
          const tx = native as Parameters<typeof effect.prepare>[0]; await effect.prepare(tx, binding);
          const receipt = selected.kind === "legacy" ? await current.plans.confirm(principal, selected.enterpriseId, selected.id, selected.command)
            : await current.projects.plans.confirm(principal, selected.enterpriseId, selected.id, selected.command);
          const expectedState = original.preview.kind === "legacy" || original.preview.completeOnCommit ? "confirmed" : "draft";
          if (receipt.operationId !== selected.command.operationId || receipt.action !== (selected.kind === "legacy" ? "confirm_plan" : "confirm_project_plan")
            || receipt.records[0].id !== selected.id || receipt.records[0].revision !== selected.command.expectedRevision + 1 || receipt.records[0].state !== expectedState)
            throw new MultimodalError("operation_conflict", "原计划确认结果与本次准确范围不符");
          await effect.commit(tx, binding, expectedRef); return receipt;
        }));
    },
    observe(principal, input) { const original = OriginalPlanConfirmation.parse(input); checkOriginal(original); return observe(original.input, service, principal); }
  };
}
