/** 原派发表是客户/线索的唯一频控与结果账。调用方须持CRM设置/控制及主关联锁，未知占用不按TTL释放。 */
import { sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmTimeZoneSchema } from "./contracts";
import { CrmOutreachControlsSchema, CrmOutreachDeliverySchema, type CrmOutreachControls, type CrmOutreachDelivery } from "./outreach-delivery-contracts";
import { crmDefaultOutreachControls } from "./outreach-delivery-service";
import { CrmLeadOutreachDeliverySchema, type CrmLeadOutreachDelivery } from "./lead-outreach-delivery-contracts";
import type { CrmOutreachTransportSnapshot } from "./outreach-dispatch";

export interface CrmOutreachDeliveryAudit { actorId: string; targetId: string; operationId: string; revision: number; fingerprint: string; state: string }
export type CrmOutreachDeliveryRow = { tenantId: string; intentId: string; customerId: string; contactId: string | null; ownerId: string; operationId: string;
  dispatchKey: string; destinationKey: string; purpose: string; contentHash: string; state: string; fencedAt: Date; value: unknown };
export type CrmLeadOutreachDeliveryRow = Omit<CrmOutreachDeliveryRow, "customerId"> & { customerId: null; leadId: string };
export type CrmOutreachDispatchFact = CrmOutreachDelivery | CrmLeadOutreachDelivery;
export const crmOutreachDeliveryColumns = sql`"tenant_id" AS "tenantId","intent_id" AS "intentId","customer_id" AS "customerId","contact_id" AS "contactId","owner_id" AS "ownerId","operation_id" AS "operationId",
  "dispatch_key" AS "dispatchKey","destination_key" AS "destinationKey",purpose,"content_hash" AS "contentHash",state,"fenced_at" AS "fencedAt",value`;
export const crmLeadOutreachDeliveryColumns = sql`${crmOutreachDeliveryColumns},"lead_id" AS "leadId"`;
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const schema = (value: CrmOutreachDispatchFact) => "leadId" in value ? CrmLeadOutreachDeliverySchema : CrmOutreachDeliverySchema;
const immutable = (value: CrmOutreachDispatchFact) => requestFingerprint({ ...value, state: "dispatch_fenced", finishedAt: null, evidence: "dispatch_committed" });

function decode(row: CrmOutreachDeliveryRow | CrmLeadOutreachDeliveryRow, lead: boolean): CrmOutreachDispatchFact {
  const value = (lead ? CrmLeadOutreachDeliverySchema : CrmOutreachDeliverySchema).parse(json(row.value));
  const association = "leadId" in value ? "leadId" in row && value.leadId === row.leadId && row.customerId === null && row.contactId === null
    : value.customerId === row.customerId && value.contactId === (row.contactId ?? undefined);
  if (!association || value.tenantId !== row.tenantId || value.intentId !== row.intentId || value.ownerId !== row.ownerId
    || value.operationId !== row.operationId || value.dispatchKey !== row.dispatchKey || value.contentHash !== row.contentHash
    || value.state !== row.state || value.fencedAt !== row.fencedAt.toISOString() || value.messageId !== `${value.dispatchKey}@crm.invalid`
    || value.dispatchKey !== requestFingerprint([value.tenantId, "crm.outreach", value.intentId])
    || value.state === "dispatch_fenced" && (value.finishedAt || value.evidence !== "dispatch_committed")
    || value.state !== "dispatch_fenced" && (!value.finishedAt || Date.parse(value.finishedAt) < Date.parse(value.fencedAt)
      || value.evidence !== ({ accepted: "smtp_accepted", not_accepted: "smtp_not_accepted", unknown: "result_unknown" } as const)[value.state]))
    throw new CrmError("state_conflict", "原外发围栏与主关联、键或运输事实不一致");
  return value;
}
export const decodeCrmOutreachDelivery = (row: CrmOutreachDeliveryRow) => CrmOutreachDeliverySchema.parse(decode(row, false));
export const decodeCrmLeadOutreachDelivery = (row: CrmLeadOutreachDeliveryRow) => CrmLeadOutreachDeliverySchema.parse(decode(row, true));

export async function readCrmOutreachControls(tx: CoreHostSqlTransaction, tenantId: string) {
  const rows = await tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>`SELECT revision,value FROM "crm_outreach_controls"
    WHERE "tenant_id"=${tenantId} FOR UPDATE`;
  if (!rows.length) return crmDefaultOutreachControls();
  const value = CrmOutreachControlsSchema.parse(json(rows[0].value));
  if (rows.length !== 1 || value.revision !== Number(rows[0].revision) || !value.revision || !value.updatedAt || !value.updatedBy)
    throw new CrmError("state_conflict", "CRM触达控制与原修订不一致");
  return value;
}
export async function readCrmOutreachTimeZone(tx: CoreHostSqlTransaction, tenantId: string) {
  const [row] = await tx.$queryRaw<Array<{ timeZone: string }>>`SELECT "time_zone" AS "timeZone" FROM "crm_settings" WHERE "tenant_id"=${tenantId}`;
  if (!row) throw new CrmError("not_initialized", "CRM时区尚未初始化");
  return CrmTimeZoneSchema.parse(row.timeZone);
}

export async function reserveCrmOutreachDispatch<Tx extends CoreHostSqlTransaction>(tx: Tx, tenantId: string,
  value: CrmOutreachDispatchFact, snapshot: CrmOutreachTransportSnapshot, controls: CrmOutreachControls) {
  schema(value).parse(value);
  const targetMatches = "leadId" in value ? "leadId" in snapshot && value.leadId === snapshot.leadId
    : "customerId" in snapshot && value.customerId === snapshot.customerId && value.contactId === snapshot.contactId;
  if (!targetMatches || value.tenantId !== tenantId || value.state !== "dispatch_fenced" || value.finishedAt || value.evidence !== "dispatch_committed"
    || controls.settings.paused || !controls.revision || value.controlsRevision !== controls.revision || value.contentHash !== requestFingerprint(snapshot)
    || value.dispatchKey !== requestFingerprint([tenantId, "crm.outreach", value.intentId]) || value.messageId !== `${value.dispatchKey}@crm.invalid`)
    throw new CrmError("state_conflict", "当前派发不符合原主关联、固定内容或频控修订");
  const now = new Date(value.fencedAt), since = new Date(now.getTime() - 24 * 3600000);
  // 同一个查询跨客户、线索、规则和负责人计数；未决围栏/unknown一直占用，确认受理按原发生时间进入滚动窗口。
  const [count] = await tx.$queryRaw<Array<{ tenantCount: bigint | number; destinationCount: bigint | number | null }>>`SELECT COUNT(*)::int AS "tenantCount",
    COUNT(*) FILTER (WHERE "destination_key"=${snapshot.destinationKey} AND purpose=${snapshot.purpose})::int AS "destinationCount" FROM "crm_outreach_deliveries"
    WHERE "tenant_id"=${tenantId} AND (state IN ('dispatch_fenced','unknown') OR state='accepted' AND "fenced_at">(CAST(${since} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'))`;
  const total = Number(count?.tenantCount), destinationCount = Number(count?.destinationCount ?? 0);
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(destinationCount) || destinationCount < 0)
    throw new CrmError("state_conflict", "触达频控占用无法核定");
  const [last] = await tx.$queryRaw<Array<{ at: Date | null }>>`SELECT MAX("fenced_at") AS at FROM "crm_outreach_deliveries"
    WHERE "tenant_id"=${tenantId} AND "destination_key"=${snapshot.destinationKey} AND purpose=${snapshot.purpose} AND state<>'not_accepted'`;
  if (!last || last.at !== null && !(last.at instanceof Date)) throw new CrmError("state_conflict", "原联系间隔无法核定");
  if (total >= controls.settings.tenant24HourLimit || destinationCount >= controls.settings.destination24HourLimit
    || last.at && now.getTime() - last.at.getTime() < controls.settings.minimumIntervalHours * 3600000)
    throw new CrmError("state_conflict", "已达到租户或该联系目的的频控限制");
  // 旧客户写入不查询新增lead列，保留旧绑定的客户路径；线索调用方先核0.3.0数据门禁。
  const written = "leadId" in value ? await tx.$executeRaw`INSERT INTO "crm_outreach_deliveries"
    ("tenant_id","intent_id","customer_id","contact_id","lead_id","owner_id","operation_id","dispatch_key","destination_key",purpose,"content_hash",state,"fenced_at",value)
    VALUES (${tenantId},${value.intentId},NULL,NULL,${value.leadId},${value.ownerId},${value.operationId},${value.dispatchKey},${snapshot.destinationKey},
      ${snapshot.purpose},${value.contentHash},${value.state},(CAST(${now} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`
    : await tx.$executeRaw`INSERT INTO "crm_outreach_deliveries"
      ("tenant_id","intent_id","customer_id","contact_id","owner_id","operation_id","dispatch_key","destination_key",purpose,"content_hash",state,"fenced_at",value)
      VALUES (${tenantId},${value.intentId},${value.customerId},${value.contactId ?? null},${value.ownerId},${value.operationId},${value.dispatchKey},
        ${snapshot.destinationKey},${snapshot.purpose},${value.contentHash},${value.state},(CAST(${now} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
  if (written !== 1) throw new CrmError("state_conflict", "原派发围栏未保存");
}

/** 原已提交围栏是回写能力；记录运输结果不恢复账号授权或取得新发送权。 */
export async function completeCrmOutreachDispatch<Tx extends CoreHostSqlTransaction>(input: {
  database: CoreHostSqlClient<Tx>; audit(tx: Tx, tenantId: string, value: CrmOutreachDeliveryAudit): Promise<void>;
}, inputValue: CrmOutreachDispatchFact, outcome: "accepted" | "not_accepted" | "unknown", at: string) {
  const value = schema(inputValue).parse(inputValue);
  if (!["accepted", "not_accepted", "unknown"].includes(outcome) || value.state !== "dispatch_fenced" || value.finishedAt)
    throw new CrmError("state_conflict", "原通道结果无法核定");
  return input.database.$transaction(async tx => {
    const lead = "leadId" in value;
    const [row] = await tx.$queryRaw<Array<CrmOutreachDeliveryRow | CrmLeadOutreachDeliveryRow>>(sql`SELECT ${lead ? crmLeadOutreachDeliveryColumns : crmOutreachDeliveryColumns}
      FROM "crm_outreach_deliveries" WHERE "tenant_id"=${value.tenantId} AND "intent_id"=${value.intentId} FOR UPDATE`);
    if (!row) throw new CrmError("state_conflict", "运输结果缺少原已提交派发围栏");
    const previous = decode(row, lead);
    if (immutable(previous) !== immutable(value)) throw new CrmError("state_conflict", "运输结果与原发送键或账户不一致");
    if (previous.state !== "dispatch_fenced") {
      if (previous.state !== outcome) throw new CrmError("state_conflict", "已核定原结果不能被其他证据覆盖");
      return;
    }
    const next = schema(previous).parse({ ...previous, state: outcome, finishedAt: at,
      evidence: ({ accepted: "smtp_accepted", not_accepted: "smtp_not_accepted", unknown: "result_unknown" } as const)[outcome] });
    if (Date.parse(next.finishedAt!) < Date.parse(value.fencedAt)) throw new CrmError("state_conflict", "原运输结果时间早于派发围栏");
    const written = await tx.$executeRaw`UPDATE "crm_outreach_deliveries" SET state=${next.state},value=CAST(${JSON.stringify(next)} AS JSONB)
      WHERE "tenant_id"=${value.tenantId} AND "intent_id"=${value.intentId} AND "dispatch_key"=${value.dispatchKey} AND state='dispatch_fenced'`;
    if (written !== 1) throw new CrmError("state_conflict", "原运输结果未写入");
    const key = requestFingerprint(["crm.outreach.transport-result", value.tenantId, value.dispatchKey]);
    const operationId = `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-a${key.slice(17, 20)}-${key.slice(20, 32)}`;
    await input.audit(tx, value.tenantId, { actorId: value.ownerId, targetId: value.intentId, operationId, revision: 2,
      fingerprint: requestFingerprint(next), state: next.state });
  }, { isolationLevel: "ReadCommitted" });
}
