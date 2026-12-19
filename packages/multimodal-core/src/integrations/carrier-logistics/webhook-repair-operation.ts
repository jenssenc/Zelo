/** 原应答的同事务修复关联参加者：先核准本次原差异，原收据和事件落账后才保存关联。不执行应答或关闭工单。 */
import { z } from "zod";
import { CoreEventIdSchema } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, RespondCommission, type Commission } from "../../transport-plans/contracts";
import { plansOperationFingerprint } from "../../transport-plans/context";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import { readOriginalCommissionResponseIn } from "./commission-response-original";
import { CarrierWebhookRepairBinding } from "./webhook-repair-locator";
import type { CarrierWebhookSupportResolution } from "./webhook-support-closure";
import type { CarrierWebhookReceiverOriginal } from "./webhook-support-comparison";
import type { CarrierWebhookSupportEvidence } from "./webhook-support-evidence";
import type { CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";

export const CarrierWebhookRepairOperation = z.object({ supportId: Id, commissionId: Id, delivery: CarrierWebhookResultReference,
  response: RespondCommission }).strict();
type Original = Extract<CarrierWebhookSupportEvidence, { availability: "available" }>;
type Difference = { original: CarrierWebhookSupportResolution["original"]; receiver: CarrierWebhookReceiverOriginal };
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookRepairOperation<Native extends CarrierSourceNative>(options: {
  supportIn(current: CarrierWebhookOperatorContext<Native>, input: { supportId: string }): Promise<CarrierWebhookSupportEvidence>;
  originalDifferenceIn(current: CarrierWebhookOperatorContext<Native>, original: Original): Promise<Difference | undefined>;
  sourceReceiptIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookSourceReceiptEvidence>;
  /** 由已经办理本次应答的原运输域，核实际受托企业与正式前后版本。 */
  assertCommissionIn(current: CarrierWebhookOperatorContext<Native>, value: Commission, enterpriseId: string): Promise<void>;
  /** 由正式宿主提供不可变关联写入，只按本次修复操作追加；旧操作不能补挂。 */
  recordBindingIn(current: CarrierWebhookOperatorContext<Native>, binding: CarrierWebhookRepairBinding): Promise<void>;
  readBindingIn(current: CarrierWebhookOperatorContext<Native>, repairOperationId: string): Promise<CarrierWebhookRepairBinding | undefined>;
}) {
  const { supportIn, originalDifferenceIn, sourceReceiptIn, assertCommissionIn, recordBindingIn, readBindingIn } = options;
  return { async prepareIn(current: CarrierWebhookOperatorContext<Native>, input: unknown) {
    const request = CarrierWebhookRepairOperation.parse(input), { native, tenantId, store, principal, access } = current;
    const command = request.response, revalidate = access.revalidate;
    if (command.decision !== "accept" || command.signedBy || command.signedAt) return fail("state_conflict", "标准修复关联只参加原实际受托方接受后继委托");
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "修复关联须参加原应答Native及当前权限");
    const query = native.$queryRaw, execute = native.$executeRaw, plans = store.transportPlans, get = plans.get, version = plans.version, operation = plans.operation;
    const communications = store.communications, loadSupport = communications.support, fixedFrame = snapshot({ input, request, principal, access });
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.tenantId !== tenantId || current.store !== store || current.principal !== principal || current.access !== access
        || !Object.is(multimodalNative(store), native) || store.communications !== communications || communications.support !== loadSupport
        || store.transportPlans !== plans || plans.get !== get || plans.version !== version || plans.operation !== operation
        || principal.audience !== "operator" || principal.tenantId !== tenantId || access.tenantId !== tenantId || access.userId !== principal.subjectId
        || access.supervisionRead || !access.communicationPermissions.includes("support:read") || !access.carrierPermissions.includes("carrier-integrations:read")
        || !access.planPermissions.includes("commissions:respond") || access.revalidate !== revalidate
        || options.supportIn !== supportIn || options.originalDifferenceIn !== originalDifferenceIn || options.sourceReceiptIn !== sourceReceiptIn
        || options.assertCommissionIn !== assertCommissionIn || options.recordBindingIn !== recordBindingIn || options.readBindingIn !== readBindingIn
        || snapshot({ input, request, principal, access }) !== fixedFrame) return fail("denied", "修复关联离开原应答权限、输入或Native");
    };
    const read = async <T>(work: () => PromiseLike<T>) => { assert(); const result = await work(); assert(); return result; };
    const authorize = () => read(() => revalidate.call(access));
    const operationIn = () => read(() => operation.call(plans, command.operationId));
    const savedBinding = () => read(() => readBindingIn.call(options, current, command.operationId));
    const supportEvidence = () => read(() => supportIn.call(options, current, { supportId: request.supportId }));
    const supportCase = () => read(() => loadSupport.call(communications, request.supportId));
    await authorize();
    // 已存在的应答只走原号恢复。不能将事后选到的真实收据补挂为本工单的修复。
    if ((await operationIn()).status !== "absent" || await savedBinding()) return fail("operation_conflict", "既有操作不能补挂标准Webhook修复");
    const original = await supportEvidence(), support = await supportCase();
    if (original.availability !== "available" || !support || support.id !== request.supportId || original.support.id !== request.supportId
      || support.tenantId !== tenantId || support.revision !== original.support.revision || support.enterpriseId !== original.support.currentEnterpriseId
      || support.source?.kind !== "order" || support.state === "closed" || original.commission.decision !== "reject"
      || request.commissionId === original.commission.id || request.delivery.connectionId !== original.delivery.connectionId
      || request.delivery.deliveryId === original.delivery.deliveryId || request.delivery.eventId === original.delivery.eventId)
      return fail("state_conflict", "缺同一在办工单、原委托拒绝或本次独立修复投递");
    const contractId = support.source.id, enterpriseId = original.support.originalEnterpriseId, originalHash = snapshot(original), supportHash = snapshot(support);
    const differenceIn = () => read(() => originalDifferenceIn.call(options, current, original));
    const difference = await differenceIn();
    const expected = { supportId: support.id, supportRevision: support.revision, creationOperationId: original.support.creationOperationId,
      delivery: original.delivery, issueOperationId: original.commission.issueOperationId, responseOperationId: original.commission.responseOperationId };
    const receiver = difference?.receiver;
    if (!difference || !receiver?.key?.receiptId || !receiver.key.originalKey || !receiver.key.resultReference
      || snapshot(difference.original) !== snapshot(expected) || snapshot(receiver.key.delivery) !== snapshot(original.delivery)
      || receiver.tenantId !== tenantId || receiver.contractId !== contractId || receiver.commissionId !== original.commission.id
      || receiver.revision !== original.commission.revision || receiver.decision !== "accept" || snapshot(original) !== originalHash)
      return fail("state_conflict", "无本次工单双方已核且不一致的原决定");
    const proof = snapshot(difference);
    const sourceRequest = CarrierWebhookManagementRequest.parse({ ...request.delivery, enterpriseId, contractId, commissionId: request.commissionId, fields: ["orderId"] });
    const sourceHash = snapshot(sourceRequest);
    const issuedIn = () => read(() => sourceReceiptIn.call(options, current, sourceRequest));
    const issueProof = (source: CarrierWebhookSourceReceiptEvidence) => source.availability === "available" ? snapshot({
      receipt: source.receipt, reference: source.original.reference, object: source.original.source.object, contractId: source.original.source.values.orderId }) : undefined;
    const issued = await issuedIn();
    if (issued.availability !== "available" || snapshot(issued.original.reference) !== snapshot(request.delivery)
      || issued.original.source.values.orderId !== contractId || issued.original.source.object.id !== request.commissionId
      || issued.original.source.object.revision !== String(command.expectedRevision)
      || issued.receipt.action !== "issue_commission" || issued.receipt.tenantId !== tenantId || issued.receipt.orderId !== contractId
      || issued.receipt.records.length !== 1 || issued.receipt.records[0].kind !== "commission" || issued.receipt.records[0].id !== request.commissionId
      || issued.receipt.records[0].revision !== command.expectedRevision || issued.receipt.records[0].state !== "pending"
      || new Set([command.operationId, issued.receipt.operationId, expected.creationOperationId, expected.issueOperationId, expected.responseOperationId]).size !== 5)
      return fail("state_conflict", "修复缺本次后继的正式签发投递及原收据");
    const issueHash = issueProof(issued), issueOperationId = issued.receipt.operationId;
    const base = CommissionSchema.safeParse(await read(() => version.call(plans, "commission", original.commission.id, original.commission.revision)));
    const before = CommissionSchema.safeParse(await read(() => get.call(plans, "commission", request.commissionId)));
    if (!base.success || !before.success || base.data.id !== original.commission.id || base.data.revision !== original.commission.revision
      || base.data.tenantId !== tenantId || base.data.orderId !== contractId || base.data.supplierEnterpriseId !== enterpriseId || base.data.state !== "rejected"
      || before.data.id !== request.commissionId || before.data.revision !== command.expectedRevision || before.data.state !== "pending" || !before.data.issuedAt
      || before.data.tenantId !== tenantId || before.data.orderId !== contractId || before.data.arrangement !== "delegated"
      || before.data.supplierEnterpriseId !== enterpriseId || before.data.enterpriseId !== base.data.enterpriseId || before.data.enterpriseId !== issued.receipt.enterpriseId
      || before.data.baseCommissionId !== base.data.id || before.data.version !== base.data.version + 1)
      return fail("state_conflict", "本次待应答委托缺同合同、同受托方的真实直系后继");
    const beforeHash = snapshot(before.data), checkCommission = (value: Commission) => read(() => assertCommissionIn.call(options, current, value, enterpriseId));
    await checkCommission(base.data); await checkCommission(before.data); await authorize();
    if ((await operationIn()).status !== "absent" || snapshot(sourceRequest) !== sourceHash || issueProof(issued) !== issueHash)
      return fail("operation_conflict", "修复准备时原应答或签发身份已变化");
    const expectedFingerprint = plansOperationFingerprint(principal, enterpriseId, "commissions:respond", "respond_commission", request.commissionId, command);
    let used = false;
    return { async recordIn(transaction: Native, persistedEventId: string): Promise<CarrierWebhookRepairBinding> {
      if (used || transaction !== native) return fail("denied", "修复关联须在本次原事件写入后同Native登记一次");
      used = true;
      const eventId = CoreEventIdSchema.parse(persistedEventId);
      await authorize();
      const evidence = await readOriginalCommissionResponseIn({ native, store, tenantId, reference: { contractId, commissionId: request.commissionId, operationId: command.operationId },
        assertCurrent: assert, async authorizeVersionsIn(previous, historical) {
          if (snapshot(previous) !== beforeHash || historical.supplierEnterpriseId !== enterpriseId) return fail("revision_conflict", "修复应答的前后版本不属于本次准备");
          await checkCommission(previous); await checkCommission(historical);
        } });
      if (evidence.availability !== "available" || evidence.event.id !== eventId || evidence.event.id === request.delivery.eventId
        || evidence.event.id === original.delivery.eventId || evidence.receipt.actorId !== principal.subjectId || evidence.receipt.enterpriseId !== enterpriseId
        || evidence.receipt.fingerprint !== expectedFingerprint || snapshot(evidence.command) !== snapshot(command)
        || evidence.historical.state !== "accepted" || snapshot(await read(() => get.call(plans, "commission", request.commissionId))) !== snapshot(evidence.historical))
        return fail("operation_conflict", "未找到同一原办理人、完整命令、业务收据和已保存应答事件");
      if (snapshot(await supportEvidence()) !== originalHash || snapshot(await supportCase()) !== supportHash || snapshot(await differenceIn()) !== proof
        || issueProof(await issuedIn()) !== issueHash || snapshot(sourceRequest) !== sourceHash || snapshot(original) !== originalHash || await savedBinding())
        return fail("revision_conflict", "保存前原工单、差异、签发或修复关联已经变化");
      const binding = CarrierWebhookRepairBinding.parse({ tenantId, supportId: request.supportId, creationOperationId: expected.creationOperationId,
        originalDelivery: original.delivery, originalIssueOperationId: expected.issueOperationId, originalResponseOperationId: expected.responseOperationId,
        contractId, supplierEnterpriseId: enterpriseId, repair: { commissionId: request.commissionId, revision: evidence.historical.revision,
          operationId: command.operationId, eventId, issueOperationId, issueEventId: request.delivery.eventId, targetVersion: request.delivery.targetVersion } });
      const hash = snapshot(binding);
      await read(() => recordBindingIn.call(options, current, binding));
      if (snapshot(await savedBinding()) !== hash || snapshot(binding) !== hash) return fail("state_conflict", "修复关联未按原号持久登记，本次不可提交");
      await authorize();
      return binding;
    } };
  } };
}
