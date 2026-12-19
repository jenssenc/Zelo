/** 原T14检验草稿参加者；只读已完成模型结果，加入调用方原Task Native，不调用模型、不记录正式检验或动货物账。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../../contracts";
import { withMultimodalNative } from "../../postgres";
import type { MultimodalRepository, MultimodalAccess } from "../../service";
import { InspectionObservation, SaveSafetyRecord } from "../../resource-safety/contracts";
import { InspectionMaterialDraft } from "../../resource-safety/material-contracts";
import { resourceSafetyOperationFingerprint, type MultimodalResourceSafetyService } from "../../resource-safety/service";
import { SaveQuality, type Quality } from "../../handovers/contracts";
import { handoversOperationFingerprint } from "../../handovers/context";
import type { MultimodalHandoversService } from "../../handovers/service";
import { TransportDraftResult } from "./contracts";
import type { TransportDraftEvidenceRequest, TransportDraftObservation } from "./task-draft-evidence";
import { INSPECTION_EXTRACT_TOOL_CODE, InspectionDraftExtractInput, PreparedInspectionExtraction } from "./inspection-contracts";

type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
export interface InspectionDraftCore {
  principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess;
  services: { safety: Pick<MultimodalResourceSafetyService, "inspectionMaterialPreparationIn" | "saveInspectionMaterial" | "assertReceipt">;
    handovers: Pick<MultimodalHandoversService, "workflow" | "quality"> };
  /** 原当前Task actionOn和Core范围分别重核；read用于原结果，write用于原R1步骤，不能用恒真回调。 */
  revalidate(purpose: "read" | "write"): Promise<void>;
}
export interface InspectionExtractionBasis {
  kind: "resource" | "cargo"; enterpriseId: string; id: string; revision: number; basisHash: string;
  template: { id: string; version: number }; criteria: readonly { code: string; title: string; valueType: "decimal" | "pass_fail";
    unit: string; samplesRequired: number; method: string }[];
}
export interface InspectionExtractionSource {
  /** 必须读同scope/owner/audience原完成模型步骤及完整计量；核当前附件绑定、版本、用途及原图像模型能力。不重跑Gateway。 */
  readPreparedIn(tx: Tx, context: AiExecutionContext, request: Readonly<TransportDraftEvidenceRequest>, basis: InspectionExtractionBasis): Promise<
    { status: "recorded"; prepared: z.infer<typeof PreparedInspectionExtraction> } | { status: "unknown" | "unavailable" }>;
  /** 只复核原模型/文件结果和当前用途；业务写后的新修订由本参加者核，不能因此重跑模型或换准备号。 */
  assertSourcesIn(tx: Tx, context: AiExecutionContext, prepared: z.infer<typeof PreparedInspectionExtraction>): Promise<void>;
}
const denied = (): never => { throw new MultimodalError("denied", "当前检验Task、原输入或同事务业务范围不可用"); };
const conflict = (message: string): never => { throw new MultimodalError("operation_conflict", message); };
const inputRecord = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, toolCode: z.string(), toolVersion: z.string(),
  fingerprint: z.string(), payload: z.unknown() }).strict();
type Parsed = z.infer<typeof InspectionDraftExtractInput>;
type Material = z.infer<typeof InspectionMaterialDraft>;
export type InspectionDraftObservation = Extract<TransportDraftObservation, { status: "recorded" }> | { status: "unknown" };
export type InspectionDraftPreparationResult = { status: "ready"; kind: Parsed["kind"]; enterpriseId: string; id: string; revision: number;
  materialDraft: Material; observations: z.infer<typeof InspectionObservation>[] } | { status: "unknown" | "unavailable" };
export interface TransportInspectionDraftParticipant {
  prepareIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest): Promise<InspectionDraftPreparationResult>;
  executeIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest): Promise<z.infer<typeof TransportDraftResult>>;
  observeIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest): Promise<InspectionDraftObservation>;
}
function current(core: InspectionDraftCore, context: AiExecutionContext) {
  if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
    || context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user" || !("access" in context)
    || core.principal.audience !== "operator" || core.principal.tenantId !== context.scope.tenantId || core.principal.subjectId !== context.actor.userId
    || core.access.tenantId !== core.principal.tenantId || core.access.userId !== core.principal.subjectId || core.access.supervisionRead
    || typeof core.revalidate !== "function") return denied();
  if (context.access.dataScope === "store" || context.access.dataScope !== core.access.dataScope
    || (context.access.organizationId ?? null) !== core.access.organizationId
    || context.access.dataScope === "organization" && !context.access.organizationId
    || context.access.locationScope.mode !== "all" && !(context.access.locationScope.mode === "selected" && context.access.locationScope.locationIds.length === 0))
    return denied();
}
async function originalInput(tx: Tx, request: TransportDraftEvidenceRequest): Promise<Parsed> {
  const value = InspectionDraftExtractInput.parse(request.input);
  if (request.toolCode !== INSPECTION_EXTRACT_TOOL_CODE || request.toolVersion !== "1" || !request.inputRef
    || requestFingerprint([INSPECTION_EXTRACT_TOOL_CODE, "1", value]) !== request.requestFingerprint
    || value.enterpriseId !== request.enterpriseId || value.command.operationId !== request.operationId
    || value.command.id !== request.recordId || value.command.expectedRevision !== request.expectedRevision) return denied();
  const model = (tx as unknown as { aiTaskActionInput?: { findFirst(query: object): Promise<unknown> } }).aiTaskActionInput;
  if (typeof model?.findFirst !== "function") return denied();
  const where = { id: request.inputRef, scopeId: request.scopeId, taskId: request.taskId, runId: request.runId, toolCode: request.toolCode,
    toolVersion: request.toolVersion, fingerprint: request.requestFingerprint };
  const row = inputRecord.safeParse(await model.findFirst({ where, select: { ...Object.fromEntries(Object.keys(where).map(key => [key, true])), payload: true } }));
  if (!row.success || Object.entries(where).some(([key, expected]) => row.data[key as keyof typeof where] !== expected)
    || requestFingerprint(InspectionDraftExtractInput.parse(row.data.payload)) !== requestFingerprint(value)) return denied();
  return value;
}
function qualityInput(operationId: string, expectedRevision: number, record: Quality) {
  return SaveQuality.parse({ operationId, id: record.id, expectedRevision, expectedPositionRevision: record.positionRevision,
    orderId: record.orderId, positionId: record.positionId, quantity: record.quantity, mode: record.mode, standard: record.standard,
    observations: record.observations, performedAt: record.performedAt, performedBy: record.performedBy, evidence: record.evidence,
    previousQualityId: record.previousQualityId, sourceHoldId: record.sourceHoldId });
}
function result(core: InspectionDraftCore, value: Parsed, revision: number) {
  return TransportDraftResult.parse({ operationId: value.command.operationId, recordId: value.command.id, revision, state: "draft",
    tenantId: core.access.tenantId, enterpriseId: value.enterpriseId, receiptReference: "multimodal:operation:" + value.command.operationId, businessEffect: "draft_only" });
}
function checkedMaterial(material: Material | undefined, request: TransportDraftEvidenceRequest, value: Parsed) {
  if (!material || material.preparationId !== value.command.preparationId || material.taskInputHash !== request.requestFingerprint
    || !material.requiresHumanReview) return conflict("原检验保存缺少同一Task输入及材料准备号");
  return material;
}
async function observe(core: InspectionDraftCore, request: TransportDraftEvidenceRequest, value: Parsed): Promise<InspectionDraftObservation> {
  const revision = value.command.expectedRevision + 1; let updatedAt: string;
  if (value.kind === "resource") {
    const original = await core.store.resourceSafety.operation(value.command.operationId);
    if (original.status === "absent") return { status: "unknown" };
    if (original.status !== "recorded" || original.receipt.actorId !== core.access.userId) return conflict("原操作号不是本人的检验字段保存");
    const saved = original.receipt.safety, material = checkedMaterial(saved.materialDraft, request, value);
    if (original.receipt.action !== "save" || saved.tenantId !== core.access.tenantId || saved.enterpriseId !== value.enterpriseId
      || saved.kind !== "inspection" || saved.data.kind !== "inspection" || saved.state !== "draft" || saved.data.evaluation !== null
      || saved.id !== value.command.id || saved.revision !== revision) return conflict("原检查草稿保存范围或历史不符");
    const command = SaveSafetyRecord.parse({ operationId: value.command.operationId, id: saved.id, expectedRevision: value.command.expectedRevision,
      enterpriseId: saved.enterpriseId, title: saved.title, data: saved.data, source: saved.source });
    if (original.receipt.fingerprint !== resourceSafetyOperationFingerprint(core.principal, "resource-safety:manage", "save", { ...command, materialDraft: material }))
      return conflict("原检查保存指纹不符");
    await core.services.safety.assertReceipt(core, original.receipt);
    const history = await core.store.resourceSafety.version({ id: saved.id, version: saved.revision });
    if (!history || requestFingerprint(history) !== requestFingerprint(saved)) return conflict("原检查保存缺少完整历史");
    updatedAt = history.updatedAt;
  } else {
    const original = await core.store.handovers.operation(value.command.operationId);
    if (original.status === "absent") return { status: "unknown" };
    if (original.status !== "recorded" || original.receipt.actorId !== core.access.userId) return conflict("原操作号不是本人的货物检验字段保存");
    const receipt = original.receipt, reference = receipt.records[0];
    if (receipt.action !== "save_quality" || receipt.enterpriseId !== value.enterpriseId || receipt.records.length !== 1 || reference.kind !== "quality"
      || reference.id !== value.command.id || reference.revision !== revision || reference.state !== "draft") return conflict("原货物检验草稿收据不符");
    const saved = await core.store.handovers.version("quality", reference.id, reference.revision);
    if (!saved || saved.tenantId !== core.access.tenantId || saved.operatorEnterpriseId !== value.enterpriseId || saved.state !== "draft"
      || saved.evaluation !== null || saved.holdId !== null || saved.recordedAt !== null) return conflict("原检验历史不是待核草稿");
    const material = checkedMaterial(saved.materialDraft, request, value), command = qualityInput(value.command.operationId, value.command.expectedRevision, saved);
    if (original.receipt.fingerprint !== handoversOperationFingerprint(core.principal, value.enterpriseId, "handovers:inspect", "save_quality", saved.id,
      { ...command, materialDraft: material })) return conflict("原货物检验保存指纹不符");
    await core.services.handovers.workflow.assertReceipt(core.services.handovers.workflow.context(core.principal, core), receipt);
    updatedAt = saved.updatedAt;
  }
  return { status: "recorded", result: result(core, value, revision), fact: { scope: { kind: "tenant", tenantId: core.access.tenantId },
    resourceType: "core:multimodal:inspection-draft", resourceId: value.command.id, basis: { kind: "snapshot", version: String(revision) }, observedAt: updatedAt } };
}

export function createTransportInspectionDraftParticipant(sources?: InspectionExtractionSource, clock: () => Date = () => new Date()): TransportInspectionDraftParticipant {
  if (sources && (typeof sources.readPreparedIn !== "function" || typeof sources.assertSourcesIn !== "function")) return denied();
  async function within<Result>(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, purpose: "read" | "write", work: () => Promise<Result>) {
    return withMultimodalNative(core.store, async native => {
      if (native !== tx) return denied();
      current(core, context); await core.revalidate(purpose);
      const value = await work();
      await core.revalidate(purpose); current(core, context); return value;
    });
  }
  async function prepare(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest, value: Parsed) {
    if (!sources) return { status: "unavailable" as const };
    const basis = value.kind === "resource"
      ? await core.services.safety.inspectionMaterialPreparationIn(core, value.enterpriseId, value.command.id, value.command.expectedRevision)
      : await core.services.handovers.quality.materialPreparationIn(core.services.handovers.workflow.context(core.principal, core), value.enterpriseId, value.command.id, value.command.expectedRevision);
    const template = { id: basis.standard.id, version: basis.standard.revision }, target: InspectionExtractionBasis = { kind: value.kind,
      enterpriseId: value.enterpriseId, id: value.command.id, revision: value.command.expectedRevision, basisHash: basis.basisHash, template,
      criteria: basis.standard.data.criteria.map(({ code, title, valueType, unit, samplesRequired, method }) => ({ code, title, valueType, unit, samplesRequired, method })) };
    const read = await sources.readPreparedIn(tx, context, request, target);
    if (read.status !== "recorded") return read;
    const prepared = PreparedInspectionExtraction.parse(read.prepared);
    if (prepared.scopeId !== request.scopeId || prepared.taskId !== request.taskId || prepared.tenantId !== core.access.tenantId || prepared.actorId !== core.access.userId
      || prepared.enterpriseId !== value.enterpriseId || prepared.kind !== value.kind || prepared.targetId !== value.command.id
      || prepared.targetRevision !== value.command.expectedRevision || prepared.preparationId !== value.command.preparationId
      || prepared.basisHash !== basis.basisHash || requestFingerprint(prepared.template) !== requestFingerprint(template)
      || Date.parse(prepared.observedAt) > clock().getTime()) return conflict("原模型材料不属于本Task、检验草稿或模板版本");
    if (new Set(prepared.files.map(file => file.fileId)).size !== prepared.files.length || new Set(prepared.fields.map(field => field.code)).size !== prepared.fields.length)
      return conflict("材料字段或文件定位重复");
    for (const field of prepared.fields) {
      const criterion = target.criteria.find(value => value.code === field.code);
      if (!criterion || criterion.unit !== field.unit || field.values.some(value => value !== null && (criterion.valueType === "pass_fail"
        ? !["pass", "fail"].includes(value) : ["pass", "fail"].includes(value)))) return conflict("提取字段必须沿原模板及单位，不转换或猜测检验值");
      for (const location of field.locations) if (!prepared.files.some(file => file.fileId === location.fileId) || location.sampleIndex >= field.values.length
        || location.box && (location.box.left + location.box.width > 1 || location.box.top + location.box.height > 1)) return conflict("字段位置不属于原获权材料或样本");
    }
    await sources.assertSourcesIn(tx, context, prepared);
    const material = InspectionMaterialDraft.parse({ format: "multimodal-inspection-material-v1", preparationId: prepared.preparationId,
      originalResultRef: prepared.originalResultRef, taskInputHash: request.requestFingerprint, basisHash: basis.basisHash,
      preparedHash: requestFingerprint(prepared), template, observedAt: prepared.observedAt,
      files: prepared.files.map(({ fileId, version, sha256 }) => ({ fileId, version, sha256 })),
      fields: prepared.fields.map(({ code, confidence, locations }) => ({ code, confidence, locations })), requiresHumanReview: true });
    const proposals = prepared.fields.map(({ code, unit, values, evidence }) => InspectionObservation.parse({ code, unit, values, evidence })),
      before = "data" in basis.record ? basis.record.data.observations : basis.record.observations,
      observations = [...before.filter(field => !proposals.some(value => value.code === field.code)), ...proposals];
    return { status: "ready" as const, basis, prepared, material, observations };
  }
  return Object.freeze({
    /** 外层必须是原已准入R1 Task；返回模板字段及已完成模型结果，不另派模型。 */
    prepareIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest) {
      return within(tx, context, core, "write", async () => {
        const value = await originalInput(tx, request), prepared = await prepare(tx, context, core, request, value);
        return prepared.status === "ready" ? { status: "ready" as const, kind: value.kind, enterpriseId: value.enterpriseId,
          id: value.command.id, revision: value.command.expectedRevision, materialDraft: prepared.material, observations: prepared.observations } : prepared;
      });
    },
    executeIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest) {
      return within(tx, context, core, "read", async () => {
        const value = await originalInput(tx, request), original = await observe(core, request, value);
        if (original.status === "recorded") return original.result;
        await core.revalidate("write");
        const ready = await prepare(tx, context, core, request, value);
        if (ready.status !== "ready") throw new MultimodalError("state_conflict", "当前材料提取待核，沿原检验页人工填写；不重新调用模型");
        if (value.kind === "resource" && "data" in ready.basis.record) {
          const old = ready.basis.record;
          const command = SaveSafetyRecord.parse({ operationId: value.command.operationId, id: old.id, expectedRevision: value.command.expectedRevision,
            enterpriseId: value.enterpriseId, title: old.title, data: { ...old.data, observations: ready.observations, evaluation: null },
            source: { ...old.source, method: "document_import", confirmation: "unconfirmed", confirmedAt: null } });
          await core.services.safety.saveInspectionMaterial(core.principal, command, ready.material);
        } else if (value.kind === "cargo" && "observations" in ready.basis.record) {
          const command = { ...qualityInput(value.command.operationId, value.command.expectedRevision, ready.basis.record), observations: ready.observations };
          await core.services.handovers.quality.saveMaterial(core.principal, value.enterpriseId, command, ready.material);
        } else return conflict("材料草稿领域不符");
        await sources!.assertSourcesIn(tx, context, ready.prepared); await core.revalidate("write");
        const saved = await observe(core, request, value);
        if (saved.status !== "recorded") return conflict("原检验草稿未形成同号收据");
        return saved.result;
      });
    },
    observeIn(tx: Tx, context: AiExecutionContext, core: InspectionDraftCore, request: TransportDraftEvidenceRequest) {
      return within(tx, context, core, "read", async () => observe(core, request, await originalInput(tx, request)));
    }
  });
}
