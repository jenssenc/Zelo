/** 原工单首版的不可变投递材料，参加原MM20 Native；不自建操作账，不允许旧工单补挂或改挂。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { multimodalNative } from "../../postgres";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { fail } from "../carriers/rules";
import { CarrierWebhookSupportBinding, type CarrierWebhookSupportIntakeBinding } from "./webhook-support-contracts";
import { multimodalSql as mmSql } from "../../postgres-sql";


type Row = { operationId: string; supportId: string; initialRevision: bigint | number; fingerprint: string; body: unknown };
export function createCarrierWebhookSupportMaterials<Native extends CarrierSourceNative>(writable: boolean) {
  const assert = (current: CarrierWebhookOperatorContext<Native>, write = false) => {
    const { native, store, access, principal, tenantId } = current;
    if ("$transaction" in native || !Object.is(multimodalNative(store), native) || access.tenantId !== tenantId
      || principal.tenantId !== tenantId || principal.subjectId !== access.userId || principal.audience !== "operator"
      || access.supervisionRead || !access.communicationPermissions.includes("support:read")
      || write && (!writable || !access.communicationPermissions.includes("support:create")))
      return fail("denied", "工单材料须沿原人工权限与同一事务");
  };
  const decode = (row: Row) => {
    const value = CarrierWebhookSupportBinding.parse(row.body);
    if (value.creationOperationId !== row.operationId || value.supportId !== row.supportId || Number(row.initialRevision) !== 1
      || row.fingerprint !== requestFingerprint(value)) return fail("state_conflict", "原工单材料与唯一索引不符");
    return value;
  };
  return {
    async readIn(current: CarrierWebhookOperatorContext<Native>, operationId: string) {
      assert(current);
      const rows = await current.native.$queryRaw<Row[]>(mmSql`SELECT creation_operation_id AS "operationId",support_id AS "supportId",
        initial_revision AS "initialRevision",request_sha256 AS fingerprint,body FROM "multimodal_carrier_webhook_support_materials"
        WHERE tenant_id=${current.tenantId} AND creation_operation_id=${operationId} LIMIT 2`);
      assert(current);
      if (rows.length > 1) return fail("state_conflict", "原工单材料创建号不唯一");
      return rows[0] && decode(rows[0]);
    },
    async recordIn(current: CarrierWebhookOperatorContext<Native>, input: CarrierWebhookSupportIntakeBinding) {
      assert(current, true);
      const value = CarrierWebhookSupportBinding.parse(input), fingerprint = requestFingerprint(value);
      const initial = await current.store.communications.supportVersion(value.supportId, 1);
      const original = await current.store.communications.operation(value.creationOperationId);
      assert(current, true);
      if (!initial || initial.tenantId !== current.tenantId || initial.id !== value.supportId || initial.revision !== 1
        || initial.enterpriseId !== value.request.enterpriseId || initial.source?.kind !== "order" || initial.source.id !== value.request.contractId
        || initial.requesterUserId !== current.principal.subjectId || initial.requesterAudience !== "operator"
        || original.status !== "recorded" || original.receipt.actorId !== initial.requesterUserId
        || original.receipt.communications.kind !== "support" || original.receipt.communications.action !== "create"
        || original.receipt.communications.id !== initial.id || original.receipt.communications.revision !== 1
        || original.receipt.enterpriseId !== initial.enterpriseId)
        return fail("operation_conflict", "正式材料只能随原工单唯一创建收据保存");
      const changed = await current.native.$executeRaw(mmSql`INSERT INTO "multimodal_carrier_webhook_support_materials"
        (tenant_id,creation_operation_id,support_id,initial_revision,request_sha256,body)
        VALUES (${current.tenantId},${value.creationOperationId},${value.supportId},${1},${fingerprint},CAST(${JSON.stringify(value)} AS JSONB))`);
      assert(current, true);
      if (changed !== 1) return fail("state_conflict", "原工单材料未完整保存");
    }
  };
}
