/** 按原委托索引、签发与应答收据核历史后继。只证明运输领域承接关系，关闭仍需本次交流的真实修复因果与原工单依据。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { multimodalNative } from "../../postgres";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import type { CarrierWebhookResultReference } from "../carrier-webhook-results/contracts";
import { fail } from "../carriers/rules";
import type { CarrierWebhookCommissionResponseEvidence } from "./webhook-commission-response-evidence";
import { multimodalSql as mmSql } from "../../postgres-sql";


const Request = z.object({ original: CarrierWebhookManagementRequest, successor: CarrierWebhookManagementRequest }).strict();
type Pair = Extract<CarrierWebhookCommissionResponseEvidence, { availability: "available" }>;
type RecordRef = { commissionId: string; revision: number; issueOperationId: string; responseOperationId: string; delivery: CarrierWebhookResultReference };
type Reason = "original_rejection_unavailable" | "successor_acceptance_unavailable" | "recorded_successor_unavailable" | "current_commission_changed";
export type CarrierWebhookCommissionSuccessorEvidence =
  | { availability: "available"; relation: "recorded_domain_successor"; original: RecordRef; successor: RecordRef }
  | { availability: "pending_authority"; reason: Reason };
const pending = (reason: Reason): CarrierWebhookCommissionSuccessorEvidence => ({ availability: "pending_authority", reason });
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const ref = (value: Pair): RecordRef => ({ commissionId: value.response.historical.id, revision: value.response.historical.revision,
  issueOperationId: value.issue.receipt.operationId, responseOperationId: value.response.receipt.operationId, delivery: value.issue.original.reference });

export function createCarrierWebhookCommissionSuccessorEvidence<Native extends CarrierSourceNative>(options: {
  /** 由同一工单事务给出原公共投递、计划历史、统一索引及当前/历史租约的已核原依据。 */
  commissionResponseIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest): Promise<CarrierWebhookCommissionResponseEvidence>;
}) {
  const pairedIn = options.commissionResponseIn;
  return { async readIn(current: CarrierWebhookOperatorContext<Native>, input: unknown): Promise<CarrierWebhookCommissionSuccessorEvidence> {
    const request = Request.parse(input), { original, successor } = request;
    if (original.contractId !== successor.contractId || original.enterpriseId !== successor.enterpriseId
      || original.connectionId !== successor.connectionId || original.commissionId === successor.commissionId
      || original.deliveryId === successor.deliveryId || original.eventId === successor.eventId)
      return fail("denied", "核对委托后继只接受同一合同、办理企业及连接的两份独立原投递");
    const { native, tenantId, store, principal, access } = current, revalidate = access.revalidate;
    if (!native || "$transaction" in native || typeof revalidate !== "function") return fail("denied", "委托后继核对需要原工单事务与当前复权");
    const query = native.$queryRaw, execute = native.$executeRaw, frame = snapshot({ input, request, principal, access });
    const assertCurrent = () => {
      if ("$transaction" in native || typeof query !== "function" || typeof execute !== "function" || native.$queryRaw !== query || native.$executeRaw !== execute
        || current.native !== native || current.store !== store || current.access !== access || current.principal !== principal || current.tenantId !== tenantId
        || !Object.is(multimodalNative(store), native) || principal.audience !== "operator" || principal.tenantId !== tenantId
        || access.tenantId !== tenantId || access.userId !== principal.subjectId || access.supervisionRead || !access.communicationPermissions.includes("support:read")
        || access.revalidate !== revalidate || options.commissionResponseIn !== pairedIn || snapshot({ input, request, principal, access }) !== frame)
        return fail("denied", "委托后继核对离开原工单权限或Native");
    };
    const read = async <T>(work: () => Promise<T>) => { assertCurrent(); const data = await work(); assertCurrent(); return data; };
    const authorize = () => read(() => revalidate.call(access));
    const finish = async (value: CarrierWebhookCommissionSuccessorEvidence) => {
      const output = snapshot(value); await authorize();
      if (snapshot(value) !== output) return fail("revision_conflict", "原委托后继依据在释放前变化");
      return value;
    };
    const paired = (selected: CarrierWebhookManagementRequest) => read(() => pairedIn.call(options, current, selected));
    await authorize();
    const base = await paired(original);
    if (base.availability !== "available" || base.decision !== "reject") return finish(pending("original_rejection_unavailable"));
    const baseHash = snapshot(base), next = await paired(successor);
    if (next.availability !== "available" || next.decision !== "accept") return finish(pending("successor_acceptance_unavailable"));
    const nextHash = snapshot(next), old = base.response.historical, saved = next.response.historical;
    const matches = (pair: Pair, selection: CarrierWebhookManagementRequest) => {
      const value = pair.response.historical, delivery = pair.issue.original.reference;
      return value.id === selection.commissionId && value.tenantId === tenantId && value.orderId === selection.contractId
        && (value.enterpriseId === selection.enterpriseId || value.supplierEnterpriseId === selection.enterpriseId)
        && delivery.deliveryId === selection.deliveryId && delivery.eventId === selection.eventId
        && delivery.connectionId === selection.connectionId && delivery.targetVersion === selection.targetVersion;
    };
    if (snapshot(base) !== baseHash) return fail("revision_conflict", "原拒绝依据在读取后继时变化");
    if (!matches(base, original) || !matches(next, successor) || old.state !== "rejected" || saved.state !== "accepted"
      || saved.baseCommissionId !== old.id || next.response.previous.baseCommissionId !== old.id || saved.version !== old.version + 1
      || saved.enterpriseId !== old.enterpriseId || !old.supplierEnterpriseId || saved.supplierEnterpriseId !== old.supplierEnterpriseId)
      return finish(pending("recorded_successor_unavailable"));
    if (snapshot(base.response.current) !== snapshot(old) || snapshot(next.response.current) !== snapshot(saved))
      return finish(pending("current_commission_changed"));
    // 查原唯一索引而非文本或时间最近的委托。两方已获权之后才按租户与原后继键定位。
    const indexed = () => read(async () => (await native.$queryRaw<Array<{ id: string; revision: number | bigint; orderId: string; enterpriseId: string; supplierEnterpriseId: string | null }>>(mmSql`
      SELECT id, revision, order_id AS "orderId", enterprise_id AS "enterpriseId", supplier_enterprise_id AS "supplierEnterpriseId"
      FROM "multimodal_plan_records" WHERE tenant_id=${tenantId} AND commission_predecessor=${old.id} AND kind='commission' LIMIT 2`))
      .map(row => ({ ...row, revision: Number(row.revision) })));
    const rows = await indexed();
    if (rows.length > 1) return fail("state_conflict", "原委托存在多个后继索引");
    if (rows.length !== 1 || snapshot(rows[0]) !== snapshot({ id: saved.id, revision: saved.revision, orderId: saved.orderId,
      enterpriseId: saved.enterpriseId, supplierEnterpriseId: saved.supplierEnterpriseId })) return finish(pending("recorded_successor_unavailable"));
    const rowsHash = snapshot(rows), freshBase = await paired(original), freshNext = await paired(successor), freshRows = await indexed();
    if (snapshot(base) !== baseHash || snapshot(next) !== nextHash || snapshot(freshBase) !== baseHash || snapshot(freshNext) !== nextHash
      || snapshot(freshRows) !== rowsHash) return fail("revision_conflict", "原回执、受托方或真实后继索引在释放前变化");
    return finish({ availability: "available", relation: "recorded_domain_successor", original: ref(base), successor: ref(next) });
  } };
}
