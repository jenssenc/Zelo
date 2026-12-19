/** 批准版本不可变、当前指针有版本围栏；唯一号及独立收据同Native，不更新旧operations宽表。 */
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../../../operation-index";
import { fail } from "../../carriers/rules";
import type { CarrierSourceNative } from "../../carrier-sources/ports";
import { CARRIER_CONNECTION_SCOPE_STORAGE, CarrierConnectionScopeRecord, CarrierConnectionScopeReceipt } from "./contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { PlatformId } from "../../../enterprise-contracts";
import type { z } from "zod";
import { multimodalSql as mmSql } from "../../../postgres-sql";


const decode = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
function stored<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, value: unknown): Output {
  let body: unknown;
  try { body = decode(value); } catch { return fail("state_conflict", "原企业范围持久内容损坏"); }
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : fail("state_conflict", "原企业范围持久内容不完整");
}
export function assertCarrierConnectionScopeReceipt(record: CarrierConnectionScopeRecord, receipt: CarrierConnectionScopeReceipt): void {
  if (record.tenantId !== receipt.tenantId || record.connectionId !== receipt.connectionId || record.targetVersion !== receipt.targetVersion
    || record.revision !== receipt.revision || record.state !== receipt.state || record.change.operationId !== receipt.operationId
    || record.change.userId !== receipt.actorId || record.approval.operationId !== receipt.approvalOperationId
    || (receipt.action === "confirm" ? record.state !== "confirmed" || requestFingerprint(record.approval) !== requestFingerprint(record.change)
      : record.state !== "revoked" || record.approval.operationId === record.change.operationId))
    return fail("state_conflict", "企业范围批准版本与原操作收据不一致");
}
export function createCarrierConnectionScopeStorage<Native extends CarrierSourceNative>(native: Native, tenantId: string, writable = false) {
  PlatformId.parse(tenantId);
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    return fail("denied", "企业范围仓储只能参加原Native");
  const query = native.$queryRaw, execute = native.$executeRaw;
  const assert = () => {
    if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute)
      return fail("denied", "企业范围仓储的原Native变化");
  };
  const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
  const write = () => {
    if (!writable) return fail("denied", "原事务没有企业范围写入权");
    const domain = MultimodalOperationStorage.safeParse(CARRIER_CONNECTION_SCOPE_STORAGE);
    if (!domain.success) return fail("state_conflict", "中心尚未登记企业范围独立操作域与正式迁移");
    return domain.data;
  };
  return {
    assertWritable: write,
    async current(connectionId: string, targetVersion: number) {
      const rows = await read(() => native.$queryRaw<Array<{ body: unknown; bodySha256: string; revision: number | bigint; serviceId: string; operationId: string; state: string }>>(mmSql`
        SELECT v.body,v.body_sha256 AS "bodySha256",c.revision,v.service_id AS "serviceId",v.operation_id AS "operationId",v.state FROM "multimodal_carrier_scope_current" c
        LEFT JOIN "multimodal_carrier_scope_versions" v ON v.tenant_id=c.tenant_id AND v.connection_id=c.connection_id
          AND v.target_version=c.target_version AND v.revision=c.revision
        WHERE c.tenant_id=${tenantId} AND c.connection_id=${connectionId} AND c.target_version=${targetVersion} FOR UPDATE`));
      if (!rows.length) return undefined;
      if (rows.length !== 1) return fail("state_conflict", "当前企业范围指针重复");
      const value = stored(CarrierConnectionScopeRecord, rows[0].body);
      if (value.tenantId !== tenantId || value.connectionId !== connectionId || value.targetVersion !== targetVersion
        || !Number.isSafeInteger(Number(rows[0].revision)) || value.revision !== Number(rows[0].revision)
        || value.serviceId !== rows[0].serviceId || value.change.operationId !== rows[0].operationId || value.state !== rows[0].state
        || requestFingerprint(value) !== rows[0].bodySha256)
        return fail("state_conflict", "企业范围当前指针与原版本不一致");
      return value;
    },
    async version(connectionId: string, targetVersion: number, revision: number) {
      const rows = await read(() => native.$queryRaw<Array<{ body: unknown; bodySha256: string; serviceId: string; operationId: string; state: string }>>(mmSql`
        SELECT body,body_sha256 AS "bodySha256",service_id AS "serviceId",operation_id AS "operationId",state FROM "multimodal_carrier_scope_versions"
        WHERE tenant_id=${tenantId} AND connection_id=${connectionId} AND target_version=${targetVersion} AND revision=${revision}`));
      if (!rows.length) return undefined;
      if (rows.length !== 1) return fail("state_conflict", "原企业范围批准版本重复");
      const value = stored(CarrierConnectionScopeRecord, rows[0].body);
      if (value.tenantId !== tenantId || value.connectionId !== connectionId || value.targetVersion !== targetVersion || value.revision !== revision
        || value.serviceId !== rows[0].serviceId || value.change.operationId !== rows[0].operationId || value.state !== rows[0].state
        || requestFingerprint(value) !== rows[0].bodySha256)
        return fail("state_conflict", "原企业范围版本不符");
      return value;
    },
    async operation(operationId: string) {
      const index = await read(() => findMultimodalOperationIndex(native, tenantId, operationId));
      const rows = await read(() => native.$queryRaw<Array<{ body: unknown; bodySha256: string; connectionId: string; targetVersion: number; revision: number | bigint }>>(mmSql`
        SELECT body,body_sha256 AS "bodySha256",connection_id AS "connectionId",target_version AS "targetVersion",revision FROM "multimodal_carrier_scope_operations"
        WHERE tenant_id=${tenantId} AND operation_id=${operationId}`));
      if (!index) {
        if (rows.length) return fail("state_conflict", "企业范围原收据存在但统一索引缺失");
        return { status: "absent" as const };
      }
      if (String(index.storageKind) !== CARRIER_CONNECTION_SCOPE_STORAGE) {
        if (rows.length) return fail("state_conflict", "企业范围原收据与其他领域索引冲突");
        return { status: "other" as const };
      }
      if (rows.length !== 1) return fail("state_conflict", "企业范围索引存在但原收据缺失或重复");
      const receipt = stored(CarrierConnectionScopeReceipt, rows[0].body);
      if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.actorId !== index.actorId
        || receipt.fingerprint !== index.fingerprint || index.enterpriseId !== null || index.result !== null
        || receipt.connectionId !== rows[0].connectionId || receipt.targetVersion !== rows[0].targetVersion
        || !Number.isSafeInteger(Number(rows[0].revision)) || receipt.revision !== Number(rows[0].revision)
        || requestFingerprint(receipt) !== rows[0].bodySha256)
        return fail("state_conflict", "企业范围原收据与统一索引不一致");
      return { status: "recorded" as const, receipt };
    },
    async save(record: CarrierConnectionScopeRecord, receipt: CarrierConnectionScopeReceipt, expectedRevision: number) {
      const domain = write(), value = CarrierConnectionScopeRecord.parse(record), original = CarrierConnectionScopeReceipt.parse(receipt);
      assertCarrierConnectionScopeReceipt(value, original);
      if (value.tenantId !== tenantId || value.revision !== expectedRevision + 1) return fail("state_conflict", "企业范围保存与原版本门槛不一致");
      await read(() => saveMultimodalOperationIndex(native, tenantId, domain, { operationId: original.operationId, actorId: original.actorId,
        fingerprint: original.fingerprint, enterpriseId: null, enterprise: null }));
      const body = JSON.stringify(value), digest = requestFingerprint(value);
      const changed = await read(() => native.$executeRaw(mmSql`INSERT INTO "multimodal_carrier_scope_versions"
        (tenant_id,connection_id,target_version,revision,service_id,operation_id,state,body,body_sha256)
        VALUES (${tenantId},${value.connectionId},${value.targetVersion},${value.revision},${value.serviceId},${original.operationId},${value.state},CAST(${body} AS JSONB),${digest})`));
      if (changed !== 1) return fail("state_conflict", "企业范围原批准版本未保存");
      const pointer = expectedRevision === 0 ? await read(() => native.$executeRaw(mmSql`INSERT INTO "multimodal_carrier_scope_current"
        (tenant_id,connection_id,target_version,revision) VALUES (${tenantId},${value.connectionId},${value.targetVersion},${value.revision})`))
        : await read(() => native.$executeRaw(mmSql`UPDATE "multimodal_carrier_scope_current" SET revision=${value.revision}
          WHERE tenant_id=${tenantId} AND connection_id=${value.connectionId} AND target_version=${value.targetVersion} AND revision=${expectedRevision}`));
      if (pointer !== 1) return fail("revision_conflict", "企业范围当前版本已经变化");
      const saved = await read(() => native.$executeRaw(mmSql`INSERT INTO "multimodal_carrier_scope_operations"
        (tenant_id,operation_id,connection_id,target_version,revision,body,body_sha256)
        VALUES (${tenantId},${original.operationId},${value.connectionId},${value.targetVersion},${value.revision},CAST(${JSON.stringify(original)} AS JSONB),${requestFingerprint(original)})`));
      if (saved !== 1) return fail("state_conflict", "企业范围独立原收据未保存");
    }
  };
}
