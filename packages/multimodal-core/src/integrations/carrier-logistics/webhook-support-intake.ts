/** 把已核原WebHook签发与原MM20工单创建收据在现有写事务内绑定。正式材料持久化和当前案例保护采用宿主原约定。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { multimodalNative } from "../../postgres";
import { CommunicationReceipt, CreateSupportCase } from "../../communications/contracts";
import { MultimodalCommunicationService } from "../../communications/service";
import type { CommunicationSources, StoredCommunicationReceipt } from "../../communications/ports";
import { CommissionSchema } from "../../transport-plans/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import { exchangeMaterial } from "./closure-contracts";
import type { CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";

import { CarrierWebhookSupportCommand as Intake, CarrierWebhookSupportBinding as Binding, type CarrierWebhookSupportIntakeBinding } from "./webhook-support-contracts";
export type { CarrierWebhookSupportIntakeBinding } from "./webhook-support-contracts";
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
function hasPendingFence(description: string) {
  if (exchangeMaterial(description)) return false;
  try {
    const schema = JSON.parse(description)?.schema;
    return typeof schema === "string" && schema.startsWith("carrier-exchange-review-");
  } catch { return false; }
}

export function createCarrierWebhookSupportIntake<Native extends CarrierSourceNative>(options: {
  sources: CommunicationSources;
  /** 中心批准的受理标记须被原普通MM20识为待核；仅用于防止误关单，不作为原业务依据。 */
  pendingDescription: string;
  sourceReceiptIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookSourceReceiptEvidence>;
  materials: {
    readIn(current: CarrierWebhookOperatorContext<Native>, operationId: string): Promise<CarrierWebhookSupportIntakeBinding | undefined>;
    /** 只在原MM20写事务首次绑定唯一创建号，不能覆盖或转挂其他工单；失败须向原执行边界抛出。 */
    recordIn(current: CarrierWebhookOperatorContext<Native>, material: CarrierWebhookSupportIntakeBinding): Promise<void>;
  };
}) {
  const { sources, pendingDescription, sourceReceiptIn, materials } = options;
  const originalBusiness = sources.business, materialRead = materials.readIn, materialWrite = materials.recordIn;
  return { async acceptIn(current: CarrierWebhookOperatorContext<Native>, input: unknown): Promise<CommunicationReceipt> {
    const { operationId, request } = Intake.parse(input), { native, tenantId, store, principal, access } = current, revalidate = access.revalidate;
    if (!originalBusiness || !hasPendingFence(pendingDescription)) return fail("state_conflict", "原工单来源或正式待核保护未接通，不能受理此次Webhook差异");
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "受理须参加原人工写事务与复权");
    const frame = snapshot({ input, request, principal, access }), query = native.$queryRaw, execute = native.$executeRaw;
    const communications = store.communications, operationIn = communications.operation, plans = store.transportPlans, versionIn = plans.version;
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
        || !Object.is(multimodalNative(store), native) || principal.audience !== "operator" || principal.tenantId !== tenantId
        || access.tenantId !== tenantId || access.userId !== principal.subjectId || access.supervisionRead || revalidate !== access.revalidate
        || !access.communicationPermissions.includes("support:create") || !access.communicationPermissions.includes("support:read")
        || store.communications !== communications || communications.operation !== operationIn || store.transportPlans !== plans || plans.version !== versionIn
        || options.sources !== sources || sources.business !== originalBusiness || options.sourceReceiptIn !== sourceReceiptIn
        || options.pendingDescription !== pendingDescription || options.materials !== materials || materials.readIn !== materialRead || materials.recordIn !== materialWrite
        || snapshot({ input, request, principal, access }) !== frame) return fail("denied", "原Webhook受理权限、仓储或Native变化");
    };
    const read = async <T>(work: () => Promise<T>) => { assert(); const value = await work(); assert(); return value; };
    const authorize = () => read(() => revalidate.call(access));
    const operation = () => read(() => operationIn.call(communications, operationId));
    const originalMaterial = () => read(() => materialRead.call(materials, current, operationId));
    const readIssue = () => read(() => sourceReceiptIn.call(options, current, request));
    await authorize();
    const issue = await readIssue();
    if (issue.availability !== "available") return fail("state_conflict", "原签发收据尚未核齐，不能生成正式工单材料");
    const issueHash = snapshot(issue), ref = issue.receipt.records[0];
    const delivery = CarrierWebhookResultReference.parse({ deliveryId: request.deliveryId, eventId: request.eventId, connectionId: request.connectionId, targetVersion: request.targetVersion });
    if (issue.receipt.tenantId !== tenantId || issue.receipt.orderId !== request.contractId || issue.receipt.action !== "issue_commission"
      || issue.receipt.records.length !== 1 || ref.kind !== "commission" || ref.id !== request.commissionId || ref.state !== "pending"
      || issue.original.source.object.id !== ref.id || issue.original.source.object.revision !== String(ref.revision)
      || snapshot(issue.original.reference) !== snapshot(delivery)) return fail("denied", "原签发与本次合同、委托或投递不符");
    const raw = await read(() => versionIn.call(plans, "commission", ref.id, ref.revision)), historical = CommissionSchema.safeParse(raw);
    if (snapshot(issue) !== issueHash || !historical.success || historical.data.id !== ref.id || historical.data.revision !== ref.revision
      || historical.data.tenantId !== tenantId || historical.data.orderId !== request.contractId || historical.data.state !== ref.state
      || historical.data.arrangement !== "delegated" || historical.data.supplierEnterpriseId !== request.enterpriseId
      || historical.data.enterpriseId !== issue.receipt.enterpriseId || historical.data.updatedBy !== issue.receipt.actorId)
      return fail("denied", "正式受理只允许原真实受托企业及准确签发版本");
    const command = CreateSupportCase.parse({ operationId, enterpriseId: historical.data.supplierEnterpriseId, customerId: null,
      source: { kind: "order", id: historical.data.orderId }, category: "complaint", severity: "ordinary", title: "承运接口历史差异核对", description: pendingDescription });
    const before = await operation(), saved = await originalMaterial();
    if (before.status === "other" || (before.status === "absent") !== (saved === undefined))
      return fail("operation_conflict", "原创建号已占用或正式材料不全，不能事后挂接");
    const now = await read(() => serviceClock(native));
    const service = new MultimodalCommunicationService({ async run(request, work) {
      assert();
      if (!request.write || request.permission !== "support:create" || request.principal !== principal)
        return fail("denied", "承运受理只能在本次原MM20写事务创建工单");
      return read(() => work(store, access));
    } }, sources, () => now);
    const publicReceipt = async (stored: StoredCommunicationReceipt) => {
      if (stored.tenantId !== tenantId || stored.actorId !== access.userId || stored.operationId !== operationId || stored.enterpriseId !== command.enterpriseId
        || stored.communications.kind !== "support" || stored.communications.action !== "create" || stored.communications.revision !== 1
        || stored.communications.actorAudience !== "operator" || stored.communications.targets.length)
        return fail("operation_conflict", "原工单创建收据与当前受理不符");
      await read(() => service.assertReceipt(current, stored));
      const { actorId: _actorId, fingerprint: _fingerprint, ...value } = stored;
      return CommunicationReceipt.parse(value);
    };
    const link = (receipt: CommunicationReceipt) => Binding.parse({ supportId: receipt.communications.id, creationOperationId: operationId,
      initialRevision: 1, request, issueOperationId: issue.receipt.operationId, issueRevision: ref.revision });
    let result: CommunicationReceipt;
    if (before.status === "recorded") {
      result = await publicReceipt(before.receipt);
      if (snapshot(Binding.parse(saved)) !== snapshot(link(result))) return fail("operation_conflict", "同一原创建号对应不同的原投递或签发依据");
    } else {
      await authorize();
      const accepted = CommunicationReceipt.parse(await read(() => service.createSupport(principal, command)));
      const recorded = await operation();
      if (recorded.status !== "recorded") return fail("state_conflict", "原MM20未保存创建收据，不写正式材料");
      result = await publicReceipt(recorded.receipt);
      if (snapshot(result) !== snapshot(accepted)) return fail("revision_conflict", "原MM20返回和正式创建收据不一致");
      await read(() => materialWrite.call(materials, current, link(result)));
    }
    if (snapshot(await originalMaterial()) !== snapshot(link(result)) || snapshot(await readIssue()) !== issueHash || snapshot(issue) !== issueHash)
      return fail("revision_conflict", "原材料或签发依据在受理返回前变化");
    await authorize();
    return result;
  } };
}
