/** 双磅原件绑定原交接、货物位置及实际录入企业；持有公共active版本，不代办计量、接收或认损。 */
import type { StoredFileAsset } from "@rental-os/platform-server/files";
import { MultimodalError } from "../contracts";
import type { Handover } from "../handovers/contracts";
import type { HandoversContext } from "../handovers/ports";
import type { HandoverWeighingDocuments } from "../handovers/weighing/ports";
import { WeighingDocumentLocator, WeighingDocumentStatus } from "../handovers/weighing/contracts";
import { createAttachmentAuthority } from "./authority";
import { AttachmentTarget, type AttachmentTarget as Target } from "./contracts";
import type { AttachmentContext, AttachmentContexts, AttachmentFiles, WeighingAttachmentDependencies } from "./ports";
import { attachmentDenied, attachmentSnapshot, attachmentTarget, currentAttachmentActor, frozenAttachmentProof, inspectAttachmentIn } from "./shared";

type WeighingTarget = Extract<Target, { scene: "handover_weighing" }>;
const mimes: readonly string[] = ["image/jpeg", "image/png", "application/pdf"];
export function createWeighingAttachmentParticipants<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>, input: WeighingAttachmentDependencies<Native>) {
  const workflow = input.workflow;
  function joined(original: AttachmentContext<Native> | HandoversContext, write: boolean) {
    const native = input.nativeIn(original), pair = input.contextIn(original, write), context = pair.attachment, domain = pair.handovers;
    const fixed = attachmentSnapshot({ principal: original.principal, access: original.access }),
      repositories = [domain.store.handovers, domain.store.orders, domain.store.waybills, domain.store.transportPlans];
    const assert = () => {
      currentAttachmentActor(context);
      if (!native || typeof native !== "object" || "$transaction" in native || input.nativeIn(original) !== native || context.native !== native
        || "native" in original && original.native !== native || context.write !== write
        || !Object.is(context.store, original.store) || !Object.is(domain.store, original.store)
        || !Object.is(context.access, original.access) || !Object.is(domain.access, original.access)
        || !Object.is(context.principal, original.principal) || !Object.is(domain.principal, original.principal)
        || domain.access.tenantId !== context.tenantId || domain.access.userId !== context.principal.subjectId
        || [domain.store.handovers, domain.store.orders, domain.store.waybills, domain.store.transportPlans].some((value, index) => value !== repositories[index])
        || attachmentSnapshot({ principal: original.principal, access: original.access }) !== fixed)
        return attachmentDenied("双磅文件须保留原交接主体、当前权限、仓储及同一Native");
    };
    assert();
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    return { context, domain, read, assert };
  }
  type Joined = ReturnType<typeof joined>;
  async function member(scope: Joined, enterpriseId: string) {
    return (await scope.read(() => scope.domain.store.members(enterpriseId))).some(value => value.enterpriseId === enterpriseId
      && value.userId === scope.domain.access.userId && value.active);
  }
  async function basis(scope: Joined, target: WeighingTarget, write: boolean) {
    const { domain, read } = scope;
    if (domain.principal.audience !== "operator") return attachmentDenied("双磅原件仅沿原企业交接入口办理");
    const handover = await read(() => workflow.get(domain, "handover", target.id)), source = await read(() => workflow.waybill(domain, handover.waybillId)),
      facts = await read(() => workflow.cargoFacts(domain, handover.orderId)), line = handover.lines.find(value => value.positionId === target.positionId),
      position = facts.positions.find(value => value.id === target.positionId), enterpriseId = target.stage === "origin" ? handover.operatorEnterpriseId : handover.receiverEnterpriseId;
    if (handover.tenantId !== scope.context.tenantId || handover.id !== target.id || handover.orderId !== source.order.id
      || handover.enterpriseId !== source.order.enterpriseId || handover.operatorEnterpriseId !== source.waybill.operatorEnterpriseId
      || source.segment.to.id !== handover.node.id || source.segment.to.version !== handover.node.version
      || enterpriseId !== target.recordedEnterpriseId || !line || !position || !source.waybill.cargo.some(value => value.lineId === position.lineId))
      return attachmentDenied("磅单须属于原交接、原运单货物位置及本阶段实际录入企业");
    if (write) {
      if (target.stage === "origin" ? handover.state !== "draft" : handover.state !== "submitted")
        return attachmentDenied("原发文件仅可在交出草稿办理，复磅文件仅可在本方待接收阶段办理");
      await read(() => workflow.enterprise(domain, enterpriseId, target.stage === "origin" ? "handovers:manage" : "handovers:confirm", true));
      if (!await member(scope, enterpriseId)) return attachmentDenied("当前没有原录入企业成员关系");
      await read(() => workflow.assertReadIn(domain, { kind: "handover", value: handover }, enterpriseId));
    } else {
      let allowed = false;
      for (const reader of new Set([handover.operatorEnterpriseId, handover.receiverEnterpriseId, handover.enterpriseId])) {
        if (!await member(scope, reader)) continue;
        try { await read(() => workflow.assertReadIn(domain, { kind: "handover", value: handover }, reader)); allowed = true; break; }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      if (!allowed) return attachmentDenied("当前没有该原交接的实际企业读取关系");
    }
    return { handover, line, position };
  }
  async function authorizeTargetIn(context: AttachmentContext<Native>, target: Target, write: boolean) {
    if (target.scene !== "handover_weighing") return attachmentDenied();
    const scope = joined(context, write); await basis(scope, target, write); scope.assert();
  }
  async function assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download") {
    const target = attachmentTarget(asset);
    if (target.scene !== "handover_weighing" || asset.tenantId !== context.tenantId || !mimes.includes(asset.mimeType)) return attachmentDenied("磅单原件格式或绑定不符");
    const scope = joined(context, operation === "complete"), current = await basis(scope, target, operation === "complete");
    if (operation === "complete" || asset.status !== "active") {
      if (asset.uploadedBy !== scope.domain.access.userId || !await member(scope, target.recordedEnterpriseId)) return attachmentDenied("仅原上传人可观察或完成本阶段会话");
      return;
    }
    const ticket = target.stage === "origin" ? current.line.originWeighing
      : current.handover.weighingComparisons?.find(value => value.positionId === target.positionId)?.arrival;
    if (ticket?.receiptFileId === asset.id) {
      if (attachmentSnapshot(ticket.document) !== attachmentSnapshot(frozenAttachmentProof(asset))) return attachmentDenied("原磅单内容与已保存版本不符");
      return;
    }
    if (asset.uploadedBy !== scope.domain.access.userId || !await member(scope, target.recordedEnterpriseId))
      return attachmentDenied("未被原交接明确引用的磅单仅供本企业原上传人读取");
  }
  const domain = { authorizeTargetIn, assertAssetIn }, baseAuthority = createAttachmentAuthority("handover_weighing", contexts, domain);
  const authority = { ...baseAuthority, async assertUpload(...args: Parameters<typeof baseAuthority.assertUpload>) {
    if (!mimes.includes(args[0].request.mimeType)) return attachmentDenied("磅单仅接受JPEG、PNG或PDF原文件");
    return baseAuthority.assertUpload(...args);
  } };
  const documents: HandoverWeighingDocuments = { async readIn(original, rawHandover: Handover, rawLocator) {
    const locator = WeighingDocumentLocator.parse(rawLocator), scope = joined(original, false), target = AttachmentTarget.parse({
      scene: "handover_weighing", id: locator.handoverId, positionId: locator.positionId, recordedEnterpriseId: locator.recordedEnterpriseId, stage: locator.stage });
    if (target.scene !== "handover_weighing") return attachmentDenied();
    const before = await basis(scope, target, false), current = before.handover, currentSnapshot = attachmentSnapshot(current);
    if (locator.tenantId !== scope.context.tenantId || locator.orderId !== current.orderId || locator.waybillId !== current.waybillId
      || locator.lineId !== before.position.lineId || rawHandover.id !== current.id || rawHandover.tenantId !== current.tenantId
      || rawHandover.orderId !== current.orderId || rawHandover.waybillId !== current.waybillId
      || rawHandover.operatorEnterpriseId !== current.operatorEnterpriseId || rawHandover.receiverEnterpriseId !== current.receiverEnterpriseId
      || !(rawHandover.revision === current.revision || current.state === "draft" && rawHandover.state === "draft"
        && rawHandover.revision === current.revision + 1 && rawHandover.updatedBy === scope.domain.access.userId)
      || !rawHandover.lines.some(value => value.positionId === target.positionId)) return attachmentDenied("磅单来源不是原交接本行准确关系");
    const unavailable = (evidence: string) => WeighingDocumentStatus.parse({ locator, status: "unavailable", proof: null, evidence });
    if (!locator.receiptFileId) return unavailable("原交接本阶段没有明确磅单文件引用");
    let proof;
    try {
      ({ proof } = await inspectAttachmentIn(files, scope.context, locator.receiptFileId, async asset => {
        scope.assert();
        if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target)) return attachmentDenied("磅单不属于本交接、位置、企业和阶段");
        await assertAssetIn(scope.context, asset, "receipt"); scope.assert();
      }, true));
    } catch (error) {
      scope.assert();
      if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error;
      return unavailable("原磅单文件不存在、当前不可见或内容版本已变化；不能用于确认");
    }
    const after = await basis(scope, target, false);
    if (attachmentSnapshot(after.handover) !== currentSnapshot || after.position.lineId !== locator.lineId)
      return attachmentDenied("原交接或货物来源在磅单核对期间变化");
    scope.assert();
    return WeighingDocumentStatus.parse({ locator, status: "available", proof, evidence: "已核本交接本行本阶段原active文件，并由同一Native持有准确版本。" });
  } };
  return { ...domain, authority, documents };
}
