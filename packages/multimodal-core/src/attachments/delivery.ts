/** 原纸签文件的对象级来源；只核delivery/录入企业、当前签收关系和公共active版本，不确认签收或推断文字原件。 */
import type { StoredFileAsset } from "@rental-os/platform-server/files";
import { MultimodalError } from "../contracts";
import type { Delivery, DeliveryProxy, DeliveryProxyDocumentStatus } from "../exceptions/contracts";
import type { ExceptionsContext } from "../exceptions/ports";
import { createAttachmentAuthority } from "./authority";
import { AttachmentProof, AttachmentTarget, type AttachmentTarget as Target } from "./contracts";
import type { AttachmentContext, AttachmentContexts, AttachmentFiles, AttachmentOwner, DeliveryAttachmentDependencies } from "./ports";
import { attachmentDenied, attachmentSnapshot, attachmentTarget, currentAttachmentActor, frozenAttachmentProof, inspectAttachmentIn } from "./shared";

const mimes: readonly string[] = ["image/jpeg", "image/png", "application/pdf"];
type DeliveryTarget = Extract<Target, { scene: "delivery_receipt" }>;

export function createDeliveryAttachmentParticipants<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>, input: DeliveryAttachmentDependencies<Native>) {
  const workflow = input.workflow;
  function joined(original: AttachmentContext<Native> | ExceptionsContext, write: boolean) {
    const native = input.nativeIn(original), pair = input.contextIn(original, write), context = pair.attachment, domain = pair.delivery;
    const fixed = attachmentSnapshot({ principal: original.principal, access: original.access });
    const repositories = { exceptions: domain.store.exceptions, orders: domain.store.orders, directory: domain.store.directory,
      waybills: domain.store.waybills, plans: domain.store.transportPlans };
    const assert = () => {
      currentAttachmentActor(context);
      if (!native || typeof native !== "object" || "$transaction" in native || input.nativeIn(original) !== native || context.native !== native
        || "native" in original && original.native !== native || context.write !== write
        || !Object.is(context.store, original.store) || !Object.is(domain.store, original.store)
        || !Object.is(context.access, original.access) || !Object.is(domain.access, original.access)
        || !Object.is(context.principal, original.principal) || !Object.is(domain.principal, original.principal)
        || domain.access.tenantId !== context.tenantId || domain.access.userId !== context.principal.subjectId
        || domain.store.exceptions !== repositories.exceptions || domain.store.orders !== repositories.orders || domain.store.directory !== repositories.directory
        || domain.store.waybills !== repositories.waybills || domain.store.transportPlans !== repositories.plans
        || attachmentSnapshot({ principal: original.principal, access: original.access }) !== fixed)
        return attachmentDenied("纸签文件须保留原签收主体、当前权限、仓储及同一Native");
    };
    assert();
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    return { context, domain, read, assert };
  }
  type Joined = ReturnType<typeof joined>;
  const member = async (scope: Joined, enterpriseId: string) => {
    if (!(await scope.read(() => scope.domain.store.members(enterpriseId))).some(value => value.enterpriseId === enterpriseId
      && value.userId === scope.domain.access.userId && value.active)) return attachmentDenied("当前没有该企业的实际成员关系");
  };
  async function basis(scope: Joined, target: DeliveryTarget, write: boolean) {
    const { domain, read } = scope, delivery = await read(() => workflow.get(domain, "delivery", target.id));
    const order = await read(() => workflow.order(domain, delivery.orderId));
    const transport = await read(() => workflow.waybill(domain, delivery.waybillId));
    if (delivery.id !== target.id || delivery.tenantId !== scope.context.tenantId || order.id !== delivery.orderId
      || delivery.enterpriseId !== order.enterpriseId || delivery.customerUserId !== order.customerUserId
      || transport.order.id !== order.id || ![delivery.enterpriseId, delivery.operatorEnterpriseId].includes(target.recordedEnterpriseId))
      return attachmentDenied("纸签目标不是原交付批次及其真实录入企业");
    if (write) {
      if (domain.principal.audience !== "operator" || delivery.state !== "offered" && !(delivery.state === "proxy_disputed"
        && delivery.proxy?.recordedBy === domain.access.userId && delivery.proxy.recordedEnterpriseId === target.recordedEnterpriseId))
        return attachmentDenied("仅原待签批次或本人的争议代录可上传/完成纸签原件");
      await read(() => workflow.enterprise(domain, target.recordedEnterpriseId, "exceptions:manage", true));
      await member(scope, target.recordedEnterpriseId);
      await read(() => workflow.assertReadIn(domain, { kind: "delivery", value: delivery }, target.recordedEnterpriseId));
    } else if (domain.principal.audience === "client") {
      await read(() => workflow.customer(domain, order));
    } else if (domain.principal.audience === "operator") {
      try {
        await member(scope, target.recordedEnterpriseId);
        await read(() => workflow.assertReadIn(domain, { kind: "delivery", value: delivery }, target.recordedEnterpriseId));
      } catch (error) {
        if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error;
        const commission = transport.commission;
        if (!delivery.proxy || delivery.proxy.recordedEnterpriseId !== target.recordedEnterpriseId || target.recordedEnterpriseId !== delivery.operatorEnterpriseId
          || !commission || commission.arrangement !== "delegated" || commission.enterpriseId !== order.enterpriseId
          || commission.supplierEnterpriseId !== target.recordedEnterpriseId || !commission.issuedAt || !commission.respondedAt)
          return attachmentDenied("当前企业不是纸签录入方或本批真实上游委托方");
        await member(scope, commission.enterpriseId);
        await read(() => workflow.owner(domain, order, commission.enterpriseId, "exceptions:read"));
        await read(() => workflow.assertReadIn(domain, { kind: "delivery", value: delivery }, commission.enterpriseId));
      }
    } else return attachmentDenied("纸签文件仅沿原企业或当前客户入口读取");
    return { delivery, order };
  }
  async function authorizeTargetIn(context: AttachmentContext<Native>, target: Target, write: boolean) {
    if (target.scene !== "delivery_receipt") return attachmentDenied();
    const scope = joined(context, write); await basis(scope, target, write); scope.assert();
  }
  async function assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download", _owner?: AttachmentOwner) {
    const target = attachmentTarget(asset);
    if (target.scene !== "delivery_receipt" || asset.tenantId !== context.tenantId || !mimes.includes(asset.mimeType)) return attachmentDenied("原纸签文件格式或绑定不符");
    const scope = joined(context, operation === "complete"), facts = await basis(scope, target, operation === "complete");
    if (operation === "complete" || asset.status !== "active") {
      if (scope.domain.principal.audience !== "operator" || asset.uploadedBy !== scope.domain.access.userId) return attachmentDenied("仅原上传人可观察或完成原会话");
      return;
    }
    const proxy = facts.delivery.proxy;
    if (proxy?.receiptFileId === asset.id && proxy.verification?.decision === "verify" && (!proxy.verification.document
      || attachmentSnapshot(proxy.verification.document) !== attachmentSnapshot(frozenAttachmentProof(asset))))
      return attachmentDenied("原已核纸签文件冻结版本不符");
    if (scope.domain.principal.audience === "operator" && asset.uploadedBy === scope.domain.access.userId) return;
    if (!proxy || proxy.recordedEnterpriseId !== target.recordedEnterpriseId || proxy.receiptFileId !== asset.id)
      return attachmentDenied("纸签文件尚未被该原批次明确引用");
  }
  const domain = { authorizeTargetIn, assertAssetIn }, baseAuthority = createAttachmentAuthority("delivery_receipt", contexts, domain);
  const authority = { ...baseAuthority, async assertUpload(...args: Parameters<typeof baseAuthority.assertUpload>) {
    if (!mimes.includes(args[0].request.mimeType)) return attachmentDenied("纸签回单仅接受JPEG、PNG或PDF原文件");
    return baseAuthority.assertUpload(...args);
  } };
  const documents = { async readIn(original: ExceptionsContext, rawDelivery: Delivery, proxy: DeliveryProxy): Promise<DeliveryProxyDocumentStatus> {
    const scope = joined(original, false), target = AttachmentTarget.parse({ scene: "delivery_receipt", id: rawDelivery.id, recordedEnterpriseId: proxy.recordedEnterpriseId });
    if (target.scene !== "delivery_receipt") return attachmentDenied();
    const current = await scope.read(() => workflow.get(scope.domain, "delivery", rawDelivery.id));
    if (attachmentSnapshot(current) !== attachmentSnapshot(rawDelivery)) return attachmentDenied("原交付批次版本已变化");
    const proposed = attachmentSnapshot(current.proxy ?? null) !== attachmentSnapshot(proxy);
    if (proposed) {
      if (proxy.recordedBy !== scope.domain.access.userId || scope.domain.principal.audience !== "operator") return attachmentDenied("文件来源不能接受他人补造的代录对象");
      await basis(scope, target, true);
    } else await basis(scope, target, false);
    if (!proxy.receiptFileId) return { tenantId: scope.context.tenantId, orderId: current.orderId, deliveryId: current.id,
      status: "unavailable", proof: null, evidence: "原纸签未保存明确receiptFileId；说明文字不能替代原文件引用。" };
    let fileSnapshot: string | undefined;
    const { asset, proof } = await inspectAttachmentIn(files, scope.context, proxy.receiptFileId, async asset => {
      scope.assert();
      const fixed = attachmentSnapshot(asset);
      if (fileSnapshot !== undefined && fileSnapshot !== fixed) return attachmentDenied("原纸签文件版本在读取中变化");
      fileSnapshot = fixed;
      if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target)) return attachmentDenied("原纸签文件绑定不是本次批次/录入企业");
      await assertAssetIn(scope.context, asset, "receipt");
      if (proposed && asset.uploadedBy !== scope.domain.access.userId && current.proxy?.receiptFileId !== asset.id)
        return attachmentDenied("新代录只能引用本人上传或原批次已有的原件");
      if (attachmentSnapshot(asset) !== fixed) return attachmentDenied("原纸签文件在授权复核中变化");
      scope.assert();
    }, true);
    if (attachmentSnapshot(asset) !== fileSnapshot || attachmentSnapshot(frozenAttachmentProof(asset)) !== attachmentSnapshot(proof))
      return attachmentDenied("原纸签文件冻结证明与持有版本不一致");
    const latest = await scope.read(() => workflow.get(scope.domain, "delivery", current.id));
    if (attachmentSnapshot(latest) !== attachmentSnapshot(current)) return attachmentDenied("原纸签批次在文件核对期间变化");
    scope.assert();
    return { tenantId: scope.context.tenantId, orderId: current.orderId, deliveryId: current.id, status: "available", proof: AttachmentProof.parse(proof),
      evidence: "已核本批原active回单文件及冻结版本；签署与实际数量继续由原签收域核验。" };
  } };
  return { ...domain, authority, documents };
}
