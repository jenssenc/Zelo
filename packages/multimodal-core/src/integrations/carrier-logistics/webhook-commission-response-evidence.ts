/** 将真实Webhook签发与原受托企业首次应答配对，供历史核对内部消费。签发、投递接收、原领域应答及工单关闭各自独立。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { multimodalNative } from "../../postgres";
import { TransportRevision } from "../../transport-resources/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import type { CarrierCommissionResponseLookup, CarrierCommissionResponseLookupEvidence } from "./commission-response-lookup";
import type { CarrierWebhookSourceReceiptEvidence } from "./webhook-source-receipt";

type Issued = Extract<CarrierWebhookSourceReceiptEvidence, { availability: "available" }>;
type Responded = Extract<CarrierCommissionResponseLookupEvidence, { availability: "available" }>;
type PendingReason = "issue_evidence_unavailable" | "reception_unconfirmed" | "response_evidence_unavailable" | "response_not_terminal" | "issued_response_mismatch";
export type CarrierWebhookCommissionResponseEvidence =
  | { availability: "available"; issue: Issued; response: Responded; decision: "accept" | "reject" }
  | { availability: "pending_authority"; reason: PendingReason };
const pending = (reason: PendingReason): CarrierWebhookCommissionResponseEvidence => ({ availability: "pending_authority", reason });
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookCommissionResponseEvidence<Native extends CarrierSourceNative>(options: {
  /** 原Webhooks同Native内部源签发入口。 */
  sourceReceiptIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookSourceReceiptEvidence>;
  /** 原委托序号定位参加者，按唯一原收据读准确版本与应答事件。 */
  responseIn(native: Native, request: CarrierCommissionResponseLookup): Promise<CarrierCommissionResponseLookupEvidence>;
}) {
  const sourceReceiptIn = options.sourceReceiptIn, responseIn = options.responseIn;
  return { async readIn(current: CarrierWebhookOperatorContext<Native>, input: unknown): Promise<CarrierWebhookCommissionResponseEvidence> {
    const request = CarrierWebhookManagementRequest.parse(input);
    const reference = CarrierWebhookResultReference.parse({ deliveryId: request.deliveryId, eventId: request.eventId,
      connectionId: request.connectionId, targetVersion: request.targetVersion });
    const { native, store, access, principal, tenantId } = current, revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "委托签发与应答须参加原工单事务及真实权限复核");
    const query = native.$queryRaw, execute = native.$executeRaw, fixed = snapshot({ input, request, principal, access });
    const assertCurrent = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
        || !Object.is(multimodalNative(store), native) || principal.audience !== "operator" || principal.tenantId !== tenantId
        || access.tenantId !== tenantId || access.userId !== principal.subjectId || access.supervisionRead
        || !access.communicationPermissions.includes("support:read") || access.revalidate !== revalidate
        || options.sourceReceiptIn !== sourceReceiptIn || options.responseIn !== responseIn || snapshot({ input, request, principal, access }) !== fixed)
        fail("denied", "委托应答依据的当前工单身份、权限或Native变化");
    };
    const read = async <T>(work: () => Promise<T>) => { assertCurrent(); const value = await work(); assertCurrent(); return value; };
    const finish = async (value: CarrierWebhookCommissionResponseEvidence) => {
      const proof = snapshot(value);
      await read(() => revalidate.call(access));
      if (snapshot(value) !== proof) return fail("revision_conflict", "委托应答依据在释放前变化");
      return value;
    };
    await read(() => revalidate.call(access));
    const issue = await read(() => sourceReceiptIn.call(options, current, request));
    if (issue.availability !== "available") return finish(pending("issue_evidence_unavailable"));
    const issued = issue.receipt.records[0], object = issue.original.source.object;
    if (snapshot(issue.original.reference) !== snapshot(reference) || issue.original.source.values.orderId !== request.contractId
      || issue.receipt.action !== "issue_commission" || issue.receipt.tenantId !== tenantId || issue.receipt.orderId !== request.contractId
      || issue.receipt.records.length !== 1 || issued.kind !== "commission" || issued.id !== request.commissionId
      || object.id !== issued.id || object.revision !== String(issued.revision) || issued.state !== "pending")
      return finish(pending("issued_response_mismatch"));
    const reception = issue.original.reception;
    if (issue.original.transport.state !== "accepted" || reception.availability !== "available"
      || reception.receipt.deliveryId !== reference.deliveryId || reception.receipt.eventId !== reference.eventId
      || reception.receipt.acceptance !== "accepted" || ["pending", "unknown"].includes(reception.receipt.business))
      return finish(pending("reception_unconfirmed"));
    const issueProof = snapshot(issue), next = TransportRevision.safeParse(issued.revision + 1);
    if (!next.success) return finish(pending("issued_response_mismatch"));
    // 原应答直接读这次签发后的第一修订；后来的拒绝取消也会显示accepted，不能据此冒充首次接受。
    const response = await read(() => responseIn.call(options, native, { enterpriseId: request.enterpriseId,
      contractId: request.contractId, commissionId: request.commissionId, revision: next.data }));
    const responseProof = snapshot(response), fresh = await read(() => sourceReceiptIn.call(options, current, request));
    // 应答读取之后重新取得同一公共连接/租约的原签发数据，撤权或投递事实变化时不释放组合结果。
    if (snapshot(issue) !== issueProof || snapshot(fresh) !== issueProof || snapshot(response) !== responseProof)
      return fail("revision_conflict", "原签发、投递或应答证据在核对期间变化");
    if (response.availability !== "available") return finish(pending("response_evidence_unavailable"));
    const { command, previous, historical, receipt } = response;
    if (previous.id !== issued.id || previous.revision !== issued.revision || previous.state !== "pending" || !previous.issuedAt
      || previous.arrangement !== "delegated" || previous.tenantId !== tenantId || previous.orderId !== request.contractId
      || previous.enterpriseId !== issue.receipt.enterpriseId || previous.updatedBy !== issue.receipt.actorId
      || !previous.supplierEnterpriseId || previous.supplier?.linkedEnterpriseId !== previous.supplierEnterpriseId
      || historical.id !== issued.id || historical.revision !== next.data || historical.orderId !== request.contractId || historical.tenantId !== tenantId
      || historical.supplierEnterpriseId !== previous.supplierEnterpriseId || historical.responseMethod !== "platform" || historical.respondedBy !== receipt.actorId
      || command.expectedRevision !== issued.revision || command.operationId !== response.responseOperationId || receipt.operationId !== response.responseOperationId
      || receipt.operationId === issue.receipt.operationId || receipt.action !== "respond_commission" || receipt.tenantId !== tenantId
      || receipt.orderId !== request.contractId || receipt.enterpriseId !== previous.supplierEnterpriseId || receipt.records.length !== 1
      || receipt.records[0].kind !== "commission" || receipt.records[0].id !== issued.id || receipt.records[0].revision !== next.data
      || receipt.records[0].state !== historical.state) return finish(pending("issued_response_mismatch"));
    if (command.decision !== "accept" && command.decision !== "reject") return finish(pending("response_not_terminal"));
    if (historical.state !== (command.decision === "accept" ? "accepted" : "rejected")) return finish(pending("issued_response_mismatch"));
    // 仅返回两份平台依据和原独立投递观察，仍须 MM20 查工单、修复关联及原财务事实才能关闭。
    return finish({ availability: "available", issue, response, decision: command.decision });
  } };
}
