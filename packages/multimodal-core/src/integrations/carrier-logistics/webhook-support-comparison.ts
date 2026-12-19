/** Webhook 原接收业务证据与原委托结果的同事务比较。只由原接收端结果来源读实际业务事实，不用状态码猜委托应答。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { WebhookReceiptSchema } from "@rental-os/core-contracts/external-webhooks";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import { CommissionSchema } from "../../transport-plans/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import type { CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";
import type { CarrierWebhookSupportEvidence } from "./webhook-support-evidence";
import type { CarrierWebhookSupportResolution } from "./webhook-support-closure";

type Original = Extract<CarrierWebhookSupportEvidence, { availability: "available" }>;
const ReceiverKey = z.object({ delivery: CarrierWebhookResultReference, receiptId: WebhookReceiptSchema.shape.receiptId,
  originalKey: WebhookReceiptSchema.shape.originalKey, resultReference: WebhookReceiptSchema.shape.resultReference.unwrap() }).strict();
const ReceiverOriginal = z.object({ key: ReceiverKey, tenantId: PlatformId, contractId: Id, commissionId: Id, revision: Revision,
  decision: z.enum(["accept", "reject"]) }).strict();
export type CarrierWebhookReceiverOriginal = z.infer<typeof ReceiverOriginal>;
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookSupportComparison<Native extends CarrierSourceNative>(options: {
  /** 沿原工单正式材料与原租约取得已核的同一次投递和源签发收据。 */
  issuedIn(current: CarrierWebhookOperatorContext<Native>, original: Original): Promise<CarrierWebhookSourceReceiptEvidence>;
  /** 只由已批准接收端原收据权威提供。type/id 是定位，不接受用原回执的 succeeded/failed 拼装。 */
  receiverOriginalIn?(current: CarrierWebhookOperatorContext<Native>, key: z.infer<typeof ReceiverKey>): Promise<CarrierWebhookReceiverOriginal | undefined>;
}) {
  const { issuedIn, receiverOriginalIn } = options;
  return { async readIn(current: CarrierWebhookOperatorContext<Native>, original: Original): Promise<CarrierWebhookSupportResolution | undefined> {
    if (!receiverOriginalIn) return;
    const { native, tenantId, store, principal, access } = current, revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "Webhook原结果比较须同Native及当前权限");
    const query = native.$queryRaw, execute = native.$executeRaw, plans = store.transportPlans, get = plans.get, version = plans.version;
    const frame = snapshot({ principal, access, original });
    const assert = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.tenantId !== tenantId || current.store !== store || current.principal !== principal || current.access !== access
        || !Object.is(multimodalNative(store), native) || store.transportPlans !== plans || plans.get !== get || plans.version !== version
        || principal.audience !== "operator" || principal.tenantId !== tenantId || principal.subjectId !== access.userId || access.tenantId !== tenantId
        || access.supervisionRead || !access.communicationPermissions.includes("support:read") || access.revalidate !== revalidate
        || options.issuedIn !== issuedIn || options.receiverOriginalIn !== receiverOriginalIn || snapshot({ principal, access, original }) !== frame)
        return fail("denied", "Webhook原结果比较离开工单权限、Native或原来源");
    };
    const read = async <T>(work: () => Promise<T>) => { assert(); const value = await work(); assert(); return value; };
    const authorize = () => read(() => revalidate.call(access));
    const issueIn = () => read(() => issuedIn.call(options, current, original));
    await authorize();
    const issue = await issueIn();
    if (issue.availability !== "available") return;
    const proof = snapshot(issue), receipt = issue.receipt, originalResult = issue.original, ref = receipt.records[0];
    if (snapshot(originalResult.reference) !== snapshot(original.delivery) || receipt.operationId !== original.commission.issueOperationId
      || receipt.tenantId !== tenantId || receipt.action !== "issue_commission" || receipt.records.length !== 1
      || ref.kind !== "commission" || ref.id !== original.commission.id || originalResult.source.object.id !== ref.id
      || originalResult.source.object.revision !== String(ref.revision) || originalResult.source.values.orderId !== receipt.orderId
      || originalResult.transport.state !== "accepted" || originalResult.reception.availability !== "available") return;
    const observed = originalResult.reception.receipt;
    if (observed.deliveryId !== original.delivery.deliveryId || observed.eventId !== original.delivery.eventId || observed.acceptance !== "accepted"
      || !["succeeded", "failed"].includes(observed.business) || !observed.resultReference) return;
    const key = ReceiverKey.parse({ delivery: original.delivery, receiptId: observed.receiptId, originalKey: observed.originalKey, resultReference: observed.resultReference });
    const keyHash = snapshot(key), commission = original.commission;
    const local = async () => {
      const historical = CommissionSchema.safeParse(await read(() => version.call(plans, "commission", commission.id, commission.revision)));
      const actual = CommissionSchema.safeParse(await read(() => get.call(plans, "commission", commission.id)));
      if (!historical.success || !actual.success || historical.data.tenantId !== tenantId || historical.data.orderId !== receipt.orderId
        || historical.data.id !== commission.id || historical.data.revision !== commission.revision || historical.data.enterpriseId !== receipt.enterpriseId
        || historical.data.supplierEnterpriseId !== original.support.originalEnterpriseId || historical.data.state !== (commission.decision === "accept" ? "accepted" : "rejected")
        || snapshot(historical.data) !== snapshot(actual.data)) return;
      return snapshot(historical.data);
    };
    const localHash = await local();
    if (localHash === undefined || snapshot(issue) !== proof) return;
    const receiverIn = () => read(() => receiverOriginalIn.call(options, current, key));
    const receiver = ReceiverOriginal.safeParse(await receiverIn());
    if (!receiver.success || snapshot(key) !== keyHash || snapshot(receiver.data.key) !== keyHash
      || receiver.data.tenantId !== tenantId || receiver.data.contractId !== receipt.orderId || receiver.data.commissionId !== commission.id
      || receiver.data.revision !== commission.revision || receiver.data.decision !== commission.decision) return;
    if (snapshot(await issueIn()) !== proof || await local() !== localHash || snapshot(await receiverIn()) !== snapshot(receiver.data)
      || snapshot(issue) !== proof || snapshot(key) !== keyHash) return fail("revision_conflict", "双方原结果比较在释放前变化");
    await authorize();
    return { kind: "consistent", original: { supportId: original.support.id, supportRevision: original.support.revision,
      creationOperationId: original.support.creationOperationId, delivery: original.delivery, issueOperationId: commission.issueOperationId,
      responseOperationId: commission.responseOperationId } };
  } };
}
