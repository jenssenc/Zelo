/** 真正可供当前public Task消费的operator窄适配；不新建发布/任务/批准或Runner。
 * 多Agent原权威缺件时拒绝，不能把有限DAG投成一个单Task或把client转operator。 */
import { z } from "zod";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AiTaskCreationAuthority, AiTaskCreationReceiptAuthority } from "@rental-os/ai-native-server/task-persistence";
import type { TaskRunPlanAuthority } from "@rental-os/ai-native-server/task-runner-resources";
import { CatalogError, Hash, Key, OriginalInput, OwnerCode, Subject } from "./contracts";
import { OWNER_PROJECTIONS } from "./definitions";
import { businessScene } from "./scenes";
import { assertOriginalIntents, projectSingleTaskPlan, validateCatalogPlan } from "./validation";
import type { CatalogOriginalSources, OriginalTaskParticipants } from "./ports";

const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
const denied = (): never => { throw new CatalogError("denied", "当前任务、主体或原场景不可用"); };
export function assertCatalogIdentity(context: AiExecutionContext, raw: Subject, owner: OwnerCode) {
  const subject = Subject.parse(raw);
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || context.scope.kind !== "tenant" || context.actor.kind !== "user" || context.scope.tenantId !== subject.tenantId
    || context.actor.userId !== subject.userId || context.audience !== subject.audience
    || subject.audience !== (owner === "multimodal.agent.shipper" ? "client" : "operator")
    || subject.businessScope.projection !== OWNER_PROJECTIONS[owner]) denied();
  return requestFingerprint({ subject, context: { audience: context.audience, actor: context.actor, scope: context.scope,
    access: "access" in context ? context.access : null } });
}
export function createOperatorCatalogParticipants(original: OriginalTaskParticipants, sources: CatalogOriginalSources, clock = () => new Date()) {
  if (!original || original.authority.audience !== "operator" || !original.creation?.resolve || !original.creationReceipt?.resolve
    || !original.planAuthority?.authorize || !original.planAuthority.authorizePreparation
    || !sources?.input || !sources.plan || !sources.publication || !sources.revalidate || !sources.inspectRun)
    throw new CatalogError("not_connected", "缺原operator任务权威或持久场景/计划/发布参加者");
  const proofSchema = z.object({ authorityHash: Hash, policyVersion: Key.max(64), expiresAt: z.string().datetime({ offset: true }) }).strict();
  const proof = (raw: unknown, live: boolean) => { const value = proofSchema.parse(raw);
    if (live && Date.parse(value.expiresAt) <= clock().getTime()) denied(); return value; };
  const context = async (subject: Subject, owner: OwnerCode, nativeContext?: AiExecutionContext) => {
    // 已在Native内时沿sources的同事务当前身份；不另起根连接争用原主体锁。
    original.authority.assertCurrent(); const value = nativeContext ?? await original.authority.identities.resolve();
    if (value.audience !== "operator") denied(); assertCatalogIdentity(value, subject, owner); return value;
  };
  const readInput = async (sceneCode: string, inputRef: string, purpose: "create" | "read_original", tx?: Parameters<CatalogOriginalSources["input"]>[3]) => {
    const value = await sources.input(sceneCode, inputRef, purpose, tx), scene = businessScene(sceneCode, value.sceneVersion);
    OwnerCode.parse(value.ownerCode); OriginalInput.parse({ inputRef: value.inputRef, inputRevision: value.inputRevision, inputHash: value.inputHash });
    if (!scene || value.sceneCode !== sceneCode || value.inputRef !== inputRef || !scene.ownerCodes.includes(value.ownerCode)) denied();
    const current = await context(value.subject, value.ownerCode, tx ? value.context : undefined);
    if (assertCatalogIdentity(value.context, value.subject, value.ownerCode) !== assertCatalogIdentity(current, value.subject, value.ownerCode)) denied();
    await sources.revalidate(current, value.subject, tx);
    const publication = proof(await sources.publication(current, { sceneCode, sceneVersion: value.sceneVersion, ownerCode: value.ownerCode,
      subject: value.subject, inputRef, planHash: null }, purpose, tx), purpose === "create");
    return { value, publication, identity: assertCatalogIdentity(current, value.subject, value.ownerCode) };
  };
  const assertGrant = (value: Awaited<ReturnType<CatalogOriginalSources["input"]>>, grant: Awaited<ReturnType<AiTaskCreationReceiptAuthority["resolve"]>>) => {
    if (!same({ sceneCode: grant.sceneCode, sceneVersion: grant.sceneVersion, inputRef: grant.inputRef, inputRevision: grant.inputRevision, inputHash: grant.inputHash },
      { sceneCode: value.sceneCode, sceneVersion: value.sceneVersion, inputRef: value.inputRef, inputRevision: value.inputRevision, inputHash: value.inputHash })
      || assertCatalogIdentity(grant.context, value.subject, value.ownerCode) !== assertCatalogIdentity(value.context, value.subject, value.ownerCode)) denied();
  };
  const creation: AiTaskCreationAuthority = {
    ...(original.creation.assertCreationOpen ? { assertCreationOpen: original.creation.assertCreationOpen.bind(original.creation) } : {}),
    ...(original.creation.registerActions ? { registerActions: original.creation.registerActions.bind(original.creation) } : {}),
    async resolve(sceneCode, inputRef, tx) {
    const before = await readInput(sceneCode, inputRef, "create", tx), grant = await original.creation.resolve(sceneCode, inputRef, tx);
    assertGrant(before.value, grant); if (grant.creationAllowed !== true) denied();
    const after = await readInput(sceneCode, inputRef, "create", tx);
    if (before.identity !== after.identity || !same(before.publication, after.publication)) denied(); assertGrant(after.value, grant); return grant;
  } };
  const creationReceipt: AiTaskCreationReceiptAuthority = { async resolve(sceneCode, inputRef) {
    const before = await readInput(sceneCode, inputRef, "read_original"), grant = await original.creationReceipt.resolve(sceneCode, inputRef);
    assertGrant(before.value, grant); const after = await readInput(sceneCode, inputRef, "read_original");
    if (before.identity !== after.identity || !same(before.publication, after.publication)) denied(); assertGrant(after.value, grant); return grant;
  } };
  async function validateRun(plan: Parameters<TaskRunPlanAuthority["authorize"]>[0], lease: Parameters<TaskRunPlanAuthority["authorize"]>[1],
    tx?: Parameters<TaskRunPlanAuthority["authorize"]>[2]) {
    const saved = await sources.plan(plan.taskId, plan.runId, tx), checked = validateCatalogPlan(saved.plan, saved.sceneCode, saved.sceneVersion);
    if (saved.previous) assertOriginalIntents(saved.previous, checked.plan);
    if (plan.taskId !== lease.taskId || plan.runId !== lease.runId || !same(saved.original, plan)) denied();
    if (!same(projectSingleTaskPlan(saved.plan, saved.sceneCode, { runId: plan.runId, taskRevision: plan.taskRevision }), plan)) denied();
    const owner = checked.template.ownerCode, current = await context(checked.plan.subject, owner, tx ? saved.context : undefined);
    if (assertCatalogIdentity(saved.context, checked.plan.subject, owner) !== assertCatalogIdentity(current, checked.plan.subject, owner)) denied();
    await sources.revalidate(current, checked.plan.subject, tx); await sources.inspectRun(current, checked.plan, tx);
    const publication = proof(await sources.publication(current, { sceneCode: saved.sceneCode, sceneVersion: saved.sceneVersion, ownerCode: owner,
      subject: checked.plan.subject, inputRef: checked.plan.input.inputRef, planHash: checked.planHash }, "run", tx), true);
    return { saved, checked, publication, identity: assertCatalogIdentity(current, checked.plan.subject, owner) };
  }
  const planAuthority: OriginalTaskParticipants["planAuthority"] = {
    async authorize(plan, lease, tx) {
      const before = await validateRun(plan, lease, tx), granted = await original.planAuthority.authorize(plan, lease, tx);
      const after = await validateRun(plan, lease, tx);
      if (before.identity !== after.identity || !same(before.publication, after.publication) || before.checked.planHash !== after.checked.planHash) denied();
      proof(granted, true); return granted;
    },
    async authorizePreparation(definition, lease, tx) {
      const saved = await sources.plan(definition.taskId, definition.runId, tx);
      const { bindingHash: _binding, ...prepared } = definition;
      if (!same({ ...prepared, taskRevision: saved.original.taskRevision }, saved.original)) denied();
      const before = await validateRun(saved.original, lease, tx);
      const granted = await original.planAuthority.authorizePreparation(definition, lease, tx), after = await validateRun(saved.original, lease, tx);
      if (before.identity !== after.identity || !same(before.publication, after.publication) || before.checked.planHash !== after.checked.planHash) denied();
      proof(granted, true); return granted;
    }
  };
  return Object.freeze({ creation, creationReceipt, planAuthority, collaboration: "not_connected" as const });
}
