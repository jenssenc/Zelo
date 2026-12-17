/** 检查、缺陷维修与复核使用原事务和当前授权；解除限制必须有真实动作，不因计划结束或TTL自动恢复。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { qualificationValidity } from "../directory";
import { RESOURCE_MODES, TransportHistoryQuery, type TransportReference } from "../transport-resources/contracts";
import { DecideSafetyRecord, SaveSafetyRecord, SafetyQuery, SafetyRecordSchema, SafetyReadinessQuery, SafetyImpactLookup, safetyTarget,
  type ResourceSafetyPermission, type SafetyAction, type SafetyData, type SafetyReceipt, type SafetyRecord, type SafetyTarget } from "./contracts";
import type { ResourceSafetyAccess, ResourceSafetyExecution, ResourceSafetyStore, SafetyReference } from "./ports";
import { evaluateInspection, validateInspectionStandard } from "./rules";
import { assessResourceSafetyIn } from "./readiness";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { InspectionMaterialDraft } from "./material-contracts";
import { ResourceInspectionMaterialPreparation } from "./material-preparation-contracts";
import { INSPECTION_MATERIAL_DOCUMENT_BINDING, InspectionMaterialDocumentBasis, InspectionMaterialDocumentTarget, inspectionMaterialDocumentBusinessId } from "./material-document-contracts";

type Context = { store: ResourceSafetyStore; access: ResourceSafetyAccess };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const time = (value: string) => Date.parse(value);
const configurable = (kind: SafetyRecord["kind"]) => ["standard", "equipment", "plan", "driver_policy"].includes(kind);
const sameTarget = (left: SafetyTarget | undefined, right: SafetyTarget | undefined) => left?.kind === right?.kind && left?.reference.id === right?.reference.id;
/** 原安全保存和同号读取共用原表达式；保留既有主体、权限、动作及输入顺序。 */
export function resourceSafetyOperationFingerprint(principal: CorePrincipal, permission: ResourceSafetyPermission, action: string, input: unknown) {
  return createHash("sha256").update(JSON.stringify([principal.subjectId, permission, action, input])).digest("hex");
}
export function safetyReferences(data: SafetyData): SafetyReference[] {
  const references: SafetyReference[] = [], target = safetyTarget(data);
  if (target) references.push({ kind: target.kind === "transport" ? "transport" : "safety", reference: target.reference });
  if (data.kind === "plan") references.push({ kind: "safety", reference: data.standard });
  if (data.kind === "inspection") references.push({ kind: "safety", reference: data.plan });
  if (data.kind === "maintenance") {
    if (data.failedInspection) references.push({ kind: "safety", reference: data.failedInspection });
    if (data.reviewInspection) references.push({ kind: "safety", reference: data.reviewInspection });
  }
  return [...new Map(references.map(value => [`${value.kind}:${value.reference.id}:${value.reference.version}`, value])).values()];
}

export class MultimodalResourceSafetyService {
  constructor(private readonly execution: ResourceSafetyExecution, private readonly clock: () => Date = () => new Date()) {}
  private run<Result>(request: Parameters<ResourceSafetyExecution["run"]>[0], work: (store: ResourceSafetyStore, access: ResourceSafetyAccess) => Promise<Result>) {
    return this.execution.run(request, (store, access) => {
      if (request.principal.audience !== "operator" || request.principal.tenantId !== access.tenantId || request.principal.subjectId !== access.userId)
        throw new MultimodalError("denied", "原身份、受众与当前安全资料范围不符");
      return work(store, access);
    });
  }
  private async authorize(context: Context, enterpriseId: string | null, permission: ResourceSafetyPermission, write = false) {
    const { access, store } = context;
    if (!access.resourceSafetyPermissions.includes("resource-safety:read") || !access.resourceSafetyPermissions.includes(permission)) throw new MultimodalError("denied", "缺少当前安全维护权限");
    if (enterpriseId === null) {
      if (access.dataScope !== "all" || !(access.transportPermissions.includes("transport-public:manage") || !write && access.supervisionRead))
        throw new MultimodalError("denied", "公共安全维护须具有明确公共管理授权");
      return;
    }
    if (write && access.supervisionRead) throw new MultimodalError("denied", "监管身份不能代企业维护安全资料");
    const enterprise = await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "安全资料企业不存在或不可见");
    if (!write && access.supervisionRead && access.dataScope === "all") return;
    const scope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && access.organizationId === enterprise.organizationId;
    const member = (await store.members(enterpriseId)).find(value => value.userId === access.userId && value.active);
    if (!scope || !member || write && !["administrator", "dispatch", "operations"].includes(member.role)) throw new MultimodalError("denied", "当前成员或岗位不能办理该企业安全资料");
  }
  private async current(context: Context, id: string) {
    const value = await context.store.resourceSafety.get(Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "安全资料不存在或不可见");
    return value;
  }
  async assertReceipt(context: Context, receipt: SafetyReceipt) {
    if (receipt.safety.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "原安全收据范围不符");
    await this.authorize(context, receipt.safety.enterpriseId, "resource-safety:read");
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = SafetyQuery.parse(input);
    return this.run({ principal, permission: "resource-safety:read", purpose: "business" }, async (store, access) => {
      await this.authorize({ store, access }, query.enterpriseId ?? null, "resource-safety:read"); return store.resourceSafety.page(query);
    });
  }
  get(principal: CorePrincipal, id: string) {
    return this.run({ principal, permission: "resource-safety:read", purpose: "business" }, async (store, access) => {
      const context = { store, access }, value = await this.current(context, id);
      await this.authorize(context, value.enterpriseId, "resource-safety:read");
      if (value.state === "deleted") throw new MultimodalError("not_found", "该草稿已删除"); return value;
    });
  }
  history(principal: CorePrincipal, id: string, input: unknown) {
    const query = TransportHistoryQuery.parse(input);
    return this.run({ principal, permission: "resource-safety:read", purpose: "business" }, async (store, access) => {
      const context = { store, access }, value = await this.current(context, id);
      await this.authorize(context, value.enterpriseId, "resource-safety:read"); return store.resourceSafety.history(id, query.offset, query.limit);
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.run({ principal, permission: "resource-safety:read", purpose: "original_receipt" }, async (store, access) => {
      const previous = await store.resourceSafety.operation(operationId);
      if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId) return { status: "unavailable" } as const;
      await this.assertReceipt({ store, access }, previous.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return { status: "recorded", receipt } as const;
    });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, permission: ResourceSafetyPermission, action: string, input: Input,
    work: (context: Context) => Promise<SafetyReceipt>) {
    const fingerprint = resourceSafetyOperationFingerprint(principal, permission, action, input);
    return this.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { store, access }, previous = await store.resourceSafety.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.authorize(context, previous.receipt.safety.enterpriseId, permission, true);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = await work(context); await store.resourceSafety.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  private expected(value: SafetyRecord | undefined, revision: number) {
    if ((value?.revision ?? 0) !== revision) throw new MultimodalError("revision_conflict", "安全资料版本已变化");
    if (revision >= Number.MAX_SAFE_INTEGER - 1) conflict("安全版本已到上限");
  }
  private async original(context: Context, reference: TransportReference, owner: string | null, kind: SafetyData["kind"], active = false) {
    const record = await context.store.resourceSafety.version(reference), current = await context.store.resourceSafety.get(reference.id);
    if (!record || !current || record.tenantId !== context.access.tenantId || record.kind !== kind || record.enterpriseId !== owner
      || current.state === "deleted" || active && (current.activeVersion !== reference.version || record.state !== "active")) conflict("安全引用须为本归属的有效原版本");
    return record!;
  }
  private async target(context: Context, target: SafetyTarget, owner: string | null, requirePublished: boolean) {
    if (target.kind === "equipment") {
      const equipment = await this.original(context, target.reference, owner, "equipment");
      if (requirePublished && equipment.state !== "active") conflict("安全对象须引用已启用的原设备版本");
      return equipment;
    }
    const value = await context.store.transportResources.version(target.reference), current = await context.store.transportResources.get(target.reference.id);
    if (!value || !current || value.tenantId !== context.access.tenantId || value.enterpriseId !== owner || !["resource", "node"].includes(value.kind)
      || current.state === "deleted" || requirePublished && value.state !== "published") conflict("安全对象须为当前归属的真实资源或公共场站版本");
    return value!;
  }
  private async validate(context: Context, data: SafetyData, owner: string | null, activating: boolean) {
    const now = this.clock().toISOString(), target = safetyTarget(data);
    if ("ownerUserId" in data && data.ownerUserId !== context.access.userId) {
      if (!owner || !(await context.store.members(owner)).some(member => member.active && member.userId === data.ownerUserId)) conflict("负责人须是当前办理人或本企业有效成员");
    }
    if (target && data.kind !== "equipment" && data.kind !== "training") await this.target(context, target, owner, activating);
    if (data.kind === "standard") validateInspectionStandard(data);
    if (data.kind === "driver_policy") {
      if (data.maximumDrivingMinutes24h > data.maximumDutyMinutes24h || data.validUntil && time(data.validUntil) <= time(data.validFrom)) conflict("司机工作规则时限无效");
    }
    if (data.kind === "standard" || data.kind === "driver_policy") {
      if (activating && data.validUntil && time(data.validUntil) <= time(now)) conflict("规则已过有效期");
    }
    if (data.kind === "equipment" || data.kind === "training") {
      const node = await context.store.transportResources.version(data.node), current = await context.store.transportResources.get(data.node.id);
      if (!node || !current || node.kind !== "node" || node.tenantId !== context.access.tenantId || node.state !== "published" || !current.publishedVersion) conflict("场站须引用当前可用的公共节点版本");
    }
    if (data.kind === "training" && (time(data.heldAt) > time(now) || data.validUntil && time(data.validUntil) <= time(data.heldAt)
      || new Set(data.participants).size !== data.participants.length)) conflict("培训时间、有效期或参与人重复");
    if (data.kind === "plan") {
      const standard = await this.original(context, data.standard, owner, "standard", true);
      if (standard.data.kind !== "standard" || standard.data.purpose !== "resource_safety") conflict("资源检查计划须引用安全检查标准");
      const subject = await this.target(context, data.target, owner, activating);
      if (subject.data.kind === "resource" && standard.data.kind === "standard" && !standard.data.modes.includes(RESOURCE_MODES[subject.data.resourceType])) conflict("原检查标准不适用于该运输方式");
      if (activating && time(data.nextDueAt) <= time(now)) conflict("检查计划的下一到期时间须晚于当前时间");
    }
    if (data.kind === "inspection") {
      const plan = await this.original(context, data.plan, owner, "plan", activating);
      if (plan.data.kind !== "plan" || !sameTarget(plan.data.target, data.target) || plan.data.target.reference.version !== data.target.reference.version) conflict("检查对象与原计划不一致");
      if (time(data.performedAt) > time(now)) conflict("不能登记尚未发生的实际检查");
      const standard = await this.original(context, (plan.data as Extract<SafetyData, { kind: "plan" }>).standard, owner, "standard");
      if (standard.data.kind !== "standard" || time(standard.data.validFrom) > time(data.performedAt) || standard.data.validUntil && time(standard.data.validUntil) < time(data.performedAt)) conflict("原检查标准未覆盖实际检查时间");
      if (activating && owner) {
        const resource = await this.target(context, data.target, owner, true);
        const mode = resource.data.kind === "resource" ? RESOURCE_MODES[resource.data.resourceType] : null;
        if (data.responsiblePartyId) {
          const party = await context.store.directory.party(owner, data.responsiblePartyId);
          if (!party || party.kind !== "carrier" || party.state !== "active") conflict("检查责任主体须来自已启用的原承运商档案");
        }
        const qualifications = (await context.store.directory.qualifications(owner, data.responsiblePartyId)).filter(value => qualificationValidity(value, new Date(data.performedAt)) === "valid");
        if (!qualifications.some(value => value.category === "business-license") || mode && !qualifications.some(value => value.scopes.includes(mode))) conflict("检查责任方缺少覆盖实际检查日的有效资格，不能记录为已核实检查");
      }
    }
    if (data.kind === "maintenance") {
      if (time(data.plannedFrom) >= time(data.plannedUntil)) conflict("维修计划时段无效");
      if (data.failedInspection) {
        const inspection = await this.original(context, data.failedInspection, owner, "inspection");
        if (inspection.state !== "recorded" || inspection.data.kind !== "inspection" || inspection.data.evaluation?.outcome !== "failed" || !sameTarget(inspection.data.target, data.target)) conflict("缺陷维修须关联该资源的真实失败检查");
      }
    }
    if (data.kind === "unavailability" && data.plannedUntil && time(data.from) >= time(data.plannedUntil)) conflict("不可用计划时段无效");
    if (data.kind === "driver_work") {
      const resource = await this.target(context, { kind: "transport", reference: data.driver }, owner, activating);
      if (resource.data.kind !== "resource" || resource.data.resourceType !== "road_driver") conflict("工作记录须关联原驾驶员档案");
      if (time(data.from) >= time(data.until) || data.phase === "actual" && time(data.until) > time(now)) conflict("工作时段无效或实际工作尚未结束");
      if (data.verified !== Boolean(data.verifier && data.verificationEvidence)) conflict("已核实记录须同时具有核验人及核验依据");
      if (activating) {
        const previous = await context.store.resourceSafety.targetRecords(data.driver.id, owner);
        if (!previous.coverageComplete) conflict("司机工作记录不完整，不能确认无冲突");
        if (previous.rows.some(record => record.state === "recorded" && record.data.kind === "driver_work" && record.data.phase === data.phase
          && time(record.data.from) < time(data.until) && time(record.data.until) > time(data.from))) conflict("同一驾驶员的同类计划或实际工作时段重叠");
      }
    }
  }
  /** 文件宿主逐次核原企业检查；读取不要求旧模板仍生效，新增文件仍须原未确认草稿及完整准备依据。 */
  async inspectionMaterialDocumentBasisIn(context: Context, input: unknown, write: boolean): Promise<InspectionMaterialDocumentBasis> {
    const target = InspectionMaterialDocumentTarget.parse(input), record = await this.current(context, target.id);
    if (target.kind !== "resource" || record.kind !== "inspection" || record.data.kind !== "inspection"
      || record.enterpriseId !== target.recordedEnterpriseId || record.state === "deleted")
      throw new MultimodalError("denied", "检验文件须绑定真实资源检查与原录入企业");
    await this.authorize(context, target.recordedEnterpriseId, write ? "resource-safety:manage" : "resource-safety:read", write);
    if (write) await this.inspectionMaterialPreparationIn(context, target.recordedEnterpriseId, record.id, record.revision);
    return InspectionMaterialDocumentBasis.parse({ target, record: { id: record.id, revision: record.revision, state: record.state },
      binding: { ...INSPECTION_MATERIAL_DOCUMENT_BINDING, businessId: inspectionMaterialDocumentBusinessId(target) },
      requiresCurrentFileAuthority: true, requiresCurrentModelUseAuthority: true });
  }
  /** 原检查草稿和计划绑定的历史模板；材料用途与模型权限仍由原文件／Gateway参加者核验。 */
  async inspectionMaterialPreparationIn(context: Context, enterpriseId: string, id: string, expectedRevision: number): Promise<ReturnType<typeof ResourceInspectionMaterialPreparation.parse>> {
    const record = await this.current(context, id);
    await this.authorize(context, enterpriseId, "resource-safety:manage", true);
    this.expected(record, expectedRevision);
    if (record.enterpriseId !== enterpriseId || record.kind !== "inspection" || record.data.kind !== "inspection" || record.state !== "draft" || record.data.evaluation !== null)
      return conflict("材料只能填入本企业未确认的原检查草稿");
    await this.validate(context, record.data, enterpriseId, false);
    const plan = await this.original(context, record.data.plan, enterpriseId, "plan");
    if (plan.data.kind !== "plan") return conflict("原检查计划类型不符");
    const standard = await this.original(context, plan.data.standard, enterpriseId, "standard");
    if (standard.data.kind !== "standard" || standard.data.purpose !== "resource_safety") return conflict("原计划缺少资源检查模板");
    return ResourceInspectionMaterialPreparation.parse({ record, plan, standard, basisHash: requestFingerprint([record, plan, standard]) });
  }
  inspectionMaterialPreparation(principal: CorePrincipal, enterpriseId: string, id: string, expectedRevision: number) {
    return this.run({ principal, permission: "resource-safety:manage", purpose: "business", write: false },
      (store, access) => this.inspectionMaterialPreparationIn({ store, access }, enterpriseId, id, expectedRevision));
  }
  save(principal: CorePrincipal, input: unknown) {
    const parsed = SaveSafetyRecord.parse(input);
    return this.change(principal, "resource-safety:manage", "save", parsed, context => this.saveDraftIn(context, parsed));
  }
  /** 只由原T14当前Native消费已核材料元信息；普通HTTP DTO不接受materialDraft，正式检查仍另走record。 */
  saveInspectionMaterial(principal: CorePrincipal, input: unknown, materialInput: unknown) {
    const parsed = SaveSafetyRecord.parse(input), material = InspectionMaterialDraft.parse(materialInput);
    if (!parsed.id || !parsed.enterpriseId || parsed.data.kind !== "inspection") return conflict("须选择本企业已存在的原检查草稿");
    return this.change(principal, "resource-safety:manage", "save", { ...parsed, materialDraft: material }, async context => {
      const basis = await this.inspectionMaterialPreparationIn(context, parsed.enterpriseId!, parsed.id!, parsed.expectedRevision);
      if (material.basisHash !== basis.basisHash || material.template.id !== basis.standard.id || material.template.version !== basis.standard.revision)
        return conflict("原检查草稿或模板已变化，请重新核材料");
      const { observations: _before, ...before } = basis.record.data;
      if (parsed.data.kind !== "inspection") return conflict("材料检查类型不符");
      const { observations: _after, ...after } = parsed.data;
      if (requestFingerprint(before) !== requestFingerprint(after) || parsed.title !== basis.record.title)
        return conflict("材料只可填写检验字段，不能改检查对象、计划、实际采样人或时间");
      return this.saveDraftIn(context, parsed, material);
    });
  }
  private async saveDraftIn(context: Context, parsed: ReturnType<typeof SaveSafetyRecord.parse>, material?: ReturnType<typeof InspectionMaterialDraft.parse>): Promise<SafetyReceipt> {
      await this.authorize(context, parsed.enterpriseId, "resource-safety:manage", true);
      const previous = parsed.id ? await this.current(context, parsed.id) : undefined;
      if (previous && (previous.enterpriseId !== parsed.enterpriseId || previous.kind !== parsed.data.kind)) conflict("安全资料不能变更归属或类别");
      this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.state === "deleted" || !configurable(previous.kind) && previous.state !== "draft")) conflict("已登记的执行事实不能覆盖编辑");
      if (previous && !sameTarget(safetyTarget(previous.data), safetyTarget(parsed.data))) conflict("安全资料不能改挂另一对象");
      let data = parsed.data;
      if (data.kind === "equipment") {
        data = { ...data, registry: data.registry.normalize("NFKC").toUpperCase(), identifier: data.identifier.normalize("NFKC").toUpperCase() };
        if (previous?.data.kind === "equipment" && (data.registry !== previous.data.registry || data.identifier !== previous.data.identifier)) conflict("设备身份不能覆盖修改");
        if (await context.store.resourceSafety.equipmentIdentity(data.registry, data.identifier, previous?.id)) conflict("同一设备已有档案，须引用原对象");
      }
      if (data.kind === "inspection" && data.evaluation !== null) conflict("检查结果由原检验值计算，不能手填通过");
      if (data.kind === "maintenance" && [data.startedAt, data.completedAt, data.completionEvidence, data.reviewedAt, data.reviewedBy, data.reviewInspection, data.reviewEvidence].some(value => value !== null)) conflict("维修事实须通过开始、完成和复核动作登记");
      if (data.kind === "unavailability" && (data.releasedAt !== null || data.releaseEvidence !== null)) conflict("解除限制须经独立复核动作");
      const now = this.clock().toISOString(), source = parsed.source;
      if (time(source.observedAt) > time(now) || source.confirmedAt && time(source.confirmedAt) > time(now)
        || source.confirmation === "confirmed" && !source.confirmedAt || source.confirmation !== "confirmed" && source.confirmedAt) conflict("安全来源或确认时间不合法");
      if (source.confirmation === "confirmed" && source.origin !== "self_owned" && !source.externalReference) conflict("外部检查确认须保留真实凭证或确认号");
      await this.validate(context, data, parsed.enterpriseId, false);
      const value = SafetyRecordSchema.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: parsed.enterpriseId,
        kind: data.kind, title: parsed.title, revision: parsed.expectedRevision + 1, state: "draft", activeVersion: previous?.activeVersion ?? null,
        data, source, connectionStatus: "not_connected", createdBy: previous?.createdBy ?? context.access.userId, updatedBy: context.access.userId,
        createdAt: previous?.createdAt ?? now, updatedAt: now, decisionEvidence: null, ...(material ? { materialDraft: material } : {}) });
      await context.store.resourceSafety.save(value, parsed.expectedRevision, safetyReferences(data)); return { operationId: parsed.operationId, action: "save", safety: value };
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = DecideSafetyRecord.parse(input), permission = ["review", "release"].includes(parsed.action) ? "resource-safety:review" : "resource-safety:manage";
    return this.change(principal, permission, `${parsed.action}:${id}`, parsed, async context => {
      const previous = await this.current(context, id);
      await this.authorize(context, previous.enterpriseId, permission, true); this.expected(previous, parsed.expectedRevision);
      let data = previous.data; const action = parsed.action, now = this.clock().toISOString();
      if (["start", "complete", "review", "release"].includes(action)) {
        if (!parsed.occurredAt || time(parsed.occurredAt) > time(now)) conflict("须填写已真实发生的办理时间");
      } else if (parsed.occurredAt !== null) conflict("该动作不接受实际执行时间");
      if (action !== "review" && parsed.reviewInspection !== null) conflict("只有维修复核可以引用恢复检查");
      const nextStates: Record<SafetyAction, SafetyRecord["state"]> = { activate: "active", record: "recorded", retire: "retired", delete_draft: "deleted", start: "in_progress", complete: "completed", review: "reviewed", release: "released" };
      if (action === "activate" && (previous.state !== "draft" || !configurable(previous.kind) && previous.kind !== "maintenance" && previous.kind !== "unavailability")) conflict("当前草稿不能启用");
      if (action === "record" && (previous.state !== "draft" || !["inspection", "driver_work", "training"].includes(previous.kind))) conflict("只能确认真实执行记录草稿");
      if (action === "retire" && (!configurable(previous.kind) || !previous.activeVersion)) conflict("只有生效配置或计划可以停用");
      if (action === "delete_draft") {
        if (previous.state !== "draft" || previous.activeVersion || await context.store.resourceSafety.referenced(id)) conflict("只能删除未使用且从未生效的草稿");
        for (let offset = 0; offset < previous.revision; offset += 100) {
          const history = await context.store.resourceSafety.history(id, offset, 100);
          if (history.rows.some(value => value.state !== "draft")) conflict("已有生效历史的安全资料只能停用，不能删除");
          if (offset + history.rows.length >= history.total) break;
        }
      }
      if (action === "start" && (data.kind !== "maintenance" || previous.state !== "active")) conflict("维修须先建立计划");
      if (action === "complete" && (data.kind !== "maintenance" || previous.state !== "in_progress")) conflict("只有已开始的维修可以登记完成");
      if (action === "review" && (data.kind !== "maintenance" || previous.state !== "completed")) conflict("维修完成后才可复核恢复");
      if (action === "release" && (data.kind !== "unavailability" || previous.state !== "active")) conflict("只有生效的不可用限制可以解除");
      if (["activate", "record"].includes(action)) await this.validate(context, data, previous.enterpriseId, true);
      if (action === "record" && data.kind === "inspection") {
        if (previous.source.confirmation !== "confirmed") conflict("实际检查须有责任方的真实确认凭证");
        const plan = await this.original(context, data.plan, previous.enterpriseId, "plan", true);
        if (plan.data.kind !== "plan") conflict("原检查计划类型不符");
        const standard = await this.original(context, (plan.data as Extract<SafetyData, { kind: "plan" }>).standard, previous.enterpriseId, "standard");
        data = { ...data, evaluation: evaluateInspection(standard.data, data.observations) };
      }
      if (data.kind === "maintenance") {
        if (action === "start") data = { ...data, startedAt: parsed.occurredAt };
        if (action === "complete") {
          if (!data.startedAt || time(parsed.occurredAt!) < time(data.startedAt)) conflict("维修完成不能早于开始");
          data = { ...data, completedAt: parsed.occurredAt, completionEvidence: parsed.evidence };
        }
        if (action === "review") {
          if (!parsed.reviewInspection || !data.completedAt) conflict("复核恢复须引用维修完成后的真实检查");
          const inspection = await this.original(context, parsed.reviewInspection!, previous.enterpriseId, "inspection");
          if (inspection.state !== "recorded" || inspection.data.kind !== "inspection" || !sameTarget(inspection.data.target, data.target)
            || inspection.data.evaluation?.outcome !== "passed" || time(inspection.data.performedAt) < time(data.completedAt!) || time(parsed.occurredAt!) < time(inspection.data.performedAt))
            conflict("恢复检查须为同一对象、在维修完成后实际检查通过");
          data = { ...data, reviewedAt: parsed.occurredAt, reviewedBy: context.access.userId, reviewInspection: parsed.reviewInspection, reviewEvidence: parsed.evidence };
        }
      }
      if (action === "release" && data.kind === "unavailability") {
        data = { ...data, releasedAt: parsed.occurredAt, releaseEvidence: parsed.evidence };
      }
      const next: SafetyRecord = { ...previous, data, revision: previous.revision + 1, state: nextStates[action],
        activeVersion: ["retire", "delete_draft"].includes(action) ? null : previous.revision + 1, updatedBy: context.access.userId, updatedAt: now, decisionEvidence: parsed.evidence };
      await context.store.resourceSafety.save(next, previous.revision, safetyReferences(data)); return { operationId: parsed.operationId, action, safety: next };
    });
  }
  readiness(principal: CorePrincipal, resourceId: string, input: unknown) {
    Id.parse(resourceId); const query = SafetyReadinessQuery.parse(input);
    return this.run({ principal, permission: "resource-safety:read", purpose: "business" }, async (store, access) => {
      return this.readinessIn(store, access, resourceId, query);
    });
  }
  async readinessIn(store: ResourceSafetyStore, access: ResourceSafetyAccess, resourceId: string, input: unknown) {
    Id.parse(resourceId); const query = SafetyReadinessQuery.parse(input), current = await store.transportResources.get(resourceId);
    if (!current || current.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原资源不存在或不可见");
    await this.authorize({ store, access }, current.enterpriseId, "resource-safety:read");
    return assessResourceSafetyIn(store, { tenantId: access.tenantId, enterpriseId: current.enterpriseId }, { id: resourceId, version: current.publishedVersion ?? current.revision }, query, this.clock);
  }
  impacts(principal: CorePrincipal, resourceId: string) {
    Id.parse(resourceId);
    return this.run({ principal, permission: "resource-safety:read", purpose: "business" }, async (store, access) => {
      const resource = await store.transportResources.get(resourceId);
      if (!resource || resource.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原资源不存在或不可见");
      await this.authorize({ store, access }, resource.enterpriseId, "resource-safety:read");
      return SafetyImpactLookup.parse(store.transportImpacts ? await store.transportImpacts.forResource(resourceId, access) : { status: "not_connected" });
    });
  }
}
