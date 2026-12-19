import { readMultimodalPlatformEvents } from "../../platform-facts";
/** 同Native保存原准备和不可变观察；header只存固定关联与修订，不写原业务/作业状态。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { fail } from "../carriers/rules";
import { OutboundResultBinding, OutboundResultSnapshot, PreparedOutboundCommand, PreparedOutboundEvent } from "./contracts";
import { Id } from "../../enterprise-contracts";
import type { OutboundResultRepository } from "./ports";
import { multimodalSql as mmSql, multimodalSqlArguments as mmSqlArguments } from "../../postgres-sql";

type Row = { tenantId: string; operationId: string; enterpriseId: string; connectionId: string; executionId: string;
  actionKey: string; outboxId: string | null; revision: number | bigint; binding: unknown; body: unknown;
  observedAttempt: number | bigint; observedFence: number | bigint; recordedAt: Date };
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresCarrierOutboundResultRepository<Native extends AutomationTransaction> implements OutboundResultRepository<Native> {
  constructor(readonly native: Native, readonly tenantId: string, private readonly writable: boolean) {
    if (!native || "$transaction" in native) fail("denied", "出站结果须加入原Native");
  }
  private write(tenantId: string) { if (!this.writable || tenantId !== this.tenantId) fail("denied", "当前事务不能记录出站观察"); }
  async operationForOutbox(outboxId: string, executionId: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(...mmSqlArguments(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_carrier_result_heads"
      WHERE tenant_id=${this.tenantId} AND outbox_id=${outboxId} AND execution_id=${executionId}`));
    if (rows.length > 1) return fail("state_conflict", "原出站结果关联重复");
    return rows[0] && Id.parse(rows[0].operationId);
  }
  async commandOperations(connectionId: string, from: string, cutoffAt: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string; firstRecordedAt: Date }>>(...mmSqlArguments(mmSql`SELECT "operationId","firstRecordedAt" FROM (
      SELECT operation_id AS "operationId",prepared_at AS "firstRecordedAt" FROM "multimodal_carrier_command_requests"
      WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId} AND prepared_at>=${new Date(from)} AND prepared_at<${new Date(cutoffAt)}
      UNION ALL SELECT h.operation_id AS "operationId",v.recorded_at AS "firstRecordedAt"
      FROM "multimodal_carrier_result_heads" h JOIN "multimodal_carrier_result_versions" v ON v.tenant_id=h.tenant_id AND v.operation_id=h.operation_id AND v.revision=1
      WHERE h.tenant_id=${this.tenantId} AND h.connection_id=${connectionId} AND COALESCE((h.binding #>> '{kind}'), jsonb_typeof((h.binding #> '{kind}')))='command'
        AND NOT EXISTS(SELECT 1 FROM "multimodal_carrier_command_requests" r WHERE r.tenant_id=h.tenant_id AND r.operation_id=h.operation_id)
        AND v.recorded_at>=${new Date(from)} AND v.recorded_at<${new Date(cutoffAt)}) commands ORDER BY "firstRecordedAt","operationId" LIMIT 1001`));
    return rows.map(row => ({ operationId: Id.parse(row.operationId), firstRecordedAt: row.firstRecordedAt.toISOString() }));
  }
  async commandRequest(operationId: string, lock = false) {
    type RequestRow = { tenantId: string; operationId: string; enterpriseId: string; connectionId: string; executionId: string; actionKey: string; eventId: string | null; preparedAt: Date; body: unknown };
    const rows = lock ? await this.native.$queryRaw<RequestRow[]>(...mmSqlArguments(mmSql`SELECT tenant_id AS "tenantId",operation_id AS "operationId",enterprise_id AS "enterpriseId",
      connection_id AS "connectionId",execution_id AS "executionId",action_key AS "actionKey",event_id AS "eventId",prepared_at AS "preparedAt",body
      FROM "multimodal_carrier_command_requests" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId} FOR UPDATE`))
      : await this.native.$queryRaw<RequestRow[]>(...mmSqlArguments(mmSql`SELECT tenant_id AS "tenantId",operation_id AS "operationId",enterprise_id AS "enterpriseId",
      connection_id AS "connectionId",execution_id AS "executionId",action_key AS "actionKey",event_id AS "eventId",prepared_at AS "preparedAt",body
      FROM "multimodal_carrier_command_requests" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`));
    if (!rows.length) return undefined;
    if (rows.length !== 1) return fail("state_conflict", "原命令准备索引重复");
    const row = rows[0], value = PreparedOutboundCommand.parse(json(row.body)), b = value.binding;
    if (row.tenantId !== this.tenantId || row.operationId !== operationId || b.tenantId !== row.tenantId || b.operationId !== row.operationId
      || b.enterpriseId !== row.enterpriseId || b.connectionId !== row.connectionId || b.executionId !== row.executionId
      || b.actionKey !== row.actionKey || b.eventId !== row.eventId || !(row.preparedAt instanceof Date) || row.preparedAt.getTime() !== Date.parse(value.preparedAt))
      return fail("state_conflict", "原命令准备记录与索引不符");
    return value;
  }
  async commandOperationsForEvent(connectionId: string, eventId: string, cutoffAt: string) {
    const result: Array<{ operationId: string; firstRecordedAt: string }> = [];
    let cursor: { operationId: string; firstRecordedAt: Date } | undefined;
    for (;;) {
      const rows = await this.native.$queryRaw<Array<{ operationId: string; firstRecordedAt: Date; eventId: string | null }>>(...mmSqlArguments(mmSql`SELECT c."operationId",c."firstRecordedAt",c."eventId" FROM (
        SELECT operation_id AS "operationId",event_id AS "eventId",prepared_at AS "firstRecordedAt"
        FROM "multimodal_carrier_command_requests" WHERE tenant_id=${this.tenantId} AND connection_id=${connectionId}
          AND prepared_at<=${new Date(cutoffAt)}
        UNION ALL SELECT h.operation_id AS "operationId",NULLIF(COALESCE((h.binding #>> '{eventId}'), jsonb_typeof((h.binding #> '{eventId}'))),'null') AS "eventId",v.recorded_at AS "firstRecordedAt"
        FROM "multimodal_carrier_result_heads" h JOIN "multimodal_carrier_result_versions" v ON v.tenant_id=h.tenant_id AND v.operation_id=h.operation_id AND v.revision=1
        WHERE h.tenant_id=${this.tenantId} AND h.connection_id=${connectionId} AND COALESCE((h.binding #>> '{kind}'), jsonb_typeof((h.binding #> '{kind}')))='command'
          AND NOT EXISTS(SELECT 1 FROM "multimodal_carrier_command_requests" r WHERE r.tenant_id=h.tenant_id AND r.operation_id=h.operation_id)
          AND v.recorded_at<=${new Date(cutoffAt)}) c
        WHERE CAST(${cursor?.firstRecordedAt ?? null} AS TIMESTAMP(3)) IS NULL
          OR c."firstRecordedAt">CAST(${cursor?.firstRecordedAt ?? null} AS TIMESTAMP(3))
          OR (c."firstRecordedAt"=CAST(${cursor?.firstRecordedAt ?? null} AS TIMESTAMP(3)) AND c."operationId">${cursor?.operationId ?? ""})
        ORDER BY c."firstRecordedAt",c."operationId" LIMIT 1001`));
      const events = await readMultimodalPlatformEvents(this.native, this.tenantId, rows.flatMap(row => row.eventId ? [row.eventId] : []));
      for (const row of rows) {
        const event = row.eventId ? events.get(row.eventId) : undefined, envelope = event && json(event.envelope);
        const caused = envelope && typeof envelope === "object" && "causeEventId" in envelope && envelope.causeEventId === eventId;
        if (row.eventId === eventId || caused || row.eventId !== null && !event) {
          result.push({ operationId: Id.parse(row.operationId), firstRecordedAt: row.firstRecordedAt.toISOString() });
          if (result.length === 1001) return result;
        }
      }
      if (rows.length < 1001) return result;
      // 平台事件由正式端口读取，按原排序接续，避免在过滤前截断合法原号。
      cursor = rows[rows.length - 1];
    }
  }
  async commandRequestForExecution(executionId: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(...mmSqlArguments(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_carrier_command_requests"
      WHERE tenant_id=${this.tenantId} AND execution_id=${executionId}`));
    if (rows.length > 1) return fail("state_conflict", "原作业命令请求重复");
    const value = rows[0] && await this.commandRequest(Id.parse(rows[0].operationId));
    if (value && value.binding.executionId !== executionId) return fail("state_conflict", "原命令执行索引不符");
    return value;
  }
  async insertCommandRequest(input: PreparedOutboundCommand) {
    const value = PreparedOutboundCommand.parse(input), b = value.binding; this.write(b.tenantId);
    await this.native.$executeRaw(...mmSqlArguments(mmSql`INSERT INTO "multimodal_carrier_command_requests"
      (tenant_id,operation_id,enterprise_id,connection_id,execution_id,action_key,event_id,prepared_at,body)
      VALUES (${b.tenantId},${b.operationId},${b.enterpriseId},${b.connectionId},${b.executionId},${b.actionKey},${b.eventId},${new Date(value.preparedAt)},CAST(${JSON.stringify(value)} AS JSONB))`));
  }
  async firstRecordedAt(operationId: string) {
    const rows = await this.native.$queryRaw<Array<{ recordedAt: Date }>>(...mmSqlArguments(mmSql`SELECT recorded_at AS "recordedAt" FROM "multimodal_carrier_result_versions"
      WHERE tenant_id=${this.tenantId} AND operation_id=${operationId} AND revision=1`));
    if (rows.length > 1) return fail("state_conflict", "原出站首个观察重复");
    return rows[0]?.recordedAt.toISOString();
  }
  async eventRequest(operationId: string, lock = false) {
    type RequestRow = { tenantId: string; operationId: string; enterpriseId: string; connectionId: string; executionId: string; actionKey: string;
      eventId: string; outboxId: string; preparedAt: Date; body: unknown };
    const rows = lock ? await this.native.$queryRaw<RequestRow[]>(...mmSqlArguments(mmSql`SELECT tenant_id AS "tenantId",operation_id AS "operationId",enterprise_id AS "enterpriseId",
      connection_id AS "connectionId",execution_id AS "executionId",action_key AS "actionKey",event_id AS "eventId",outbox_id AS "outboxId",prepared_at AS "preparedAt",body
      FROM "multimodal_carrier_event_requests" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId} FOR UPDATE`))
      : await this.native.$queryRaw<RequestRow[]>(...mmSqlArguments(mmSql`SELECT tenant_id AS "tenantId",operation_id AS "operationId",enterprise_id AS "enterpriseId",
      connection_id AS "connectionId",execution_id AS "executionId",action_key AS "actionKey",event_id AS "eventId",outbox_id AS "outboxId",prepared_at AS "preparedAt",body
      FROM "multimodal_carrier_event_requests" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`));
    if (!rows.length) return undefined;
    if (rows.length !== 1) return fail("state_conflict", "原事件准备索引重复");
    const row = rows[0], value = PreparedOutboundEvent.parse(json(row.body)), b = value.binding;
    if (row.tenantId !== this.tenantId || row.operationId !== operationId || b.tenantId !== row.tenantId || b.operationId !== row.operationId
      || b.enterpriseId !== row.enterpriseId || b.connectionId !== row.connectionId || b.executionId !== row.executionId || b.actionKey !== row.actionKey
      || b.eventId !== row.eventId || b.outboxId !== row.outboxId || !(row.preparedAt instanceof Date) || row.preparedAt.getTime() !== Date.parse(value.preparedAt))
      return fail("state_conflict", "原事件准备记录与索引不符");
    return value;
  }
  async eventRequestForExecution(executionId: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(...mmSqlArguments(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_carrier_event_requests"
      WHERE tenant_id=${this.tenantId} AND execution_id=${executionId}`));
    if (rows.length > 1) return fail("state_conflict", "原作业事件请求重复");
    const value = rows[0] && await this.eventRequest(Id.parse(rows[0].operationId));
    if (value && value.binding.executionId !== executionId) return fail("state_conflict", "原事件执行索引不符");
    return value;
  }
  async insertEventRequest(input: PreparedOutboundEvent) {
    const value = PreparedOutboundEvent.parse(input), b = value.binding; this.write(b.tenantId);
    await this.native.$executeRaw(...mmSqlArguments(mmSql`INSERT INTO "multimodal_carrier_event_requests"
      (tenant_id,operation_id,enterprise_id,connection_id,execution_id,action_key,event_id,outbox_id,prepared_at,body)
      VALUES (${b.tenantId},${b.operationId},${b.enterpriseId},${b.connectionId},${b.executionId},${b.actionKey},${b.eventId},${b.outboxId},${new Date(value.preparedAt)},CAST(${JSON.stringify(value)} AS JSONB))`));
  }
  async retainEvent(eventId: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(...mmSqlArguments(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_carrier_command_requests"
      WHERE tenant_id=${this.tenantId} AND event_id=${eventId} UNION ALL SELECT operation_id AS "operationId" FROM "multimodal_carrier_event_requests"
      WHERE tenant_id=${this.tenantId} AND event_id=${eventId} UNION ALL SELECT operation_id AS "operationId" FROM "multimodal_carrier_result_heads"
      WHERE tenant_id=${this.tenantId} AND COALESCE((binding #>> '{eventId}'), jsonb_typeof((binding #> '{eventId}')))=${eventId} LIMIT 1`));
    return rows.length > 0;
  }
  async retainExecution(executionId: string) {
    const rows = await this.native.$queryRaw<Array<{ operationId: string }>>(...mmSqlArguments(mmSql`SELECT operation_id AS "operationId" FROM "multimodal_carrier_command_requests"
      WHERE tenant_id=${this.tenantId} AND execution_id=${executionId} UNION ALL SELECT operation_id AS "operationId" FROM "multimodal_carrier_event_requests"
      WHERE tenant_id=${this.tenantId} AND execution_id=${executionId} UNION ALL SELECT operation_id AS "operationId" FROM "multimodal_carrier_result_heads"
      WHERE tenant_id=${this.tenantId} AND execution_id=${executionId} LIMIT 1`));
    return rows.length > 0;
  }
  async read(operationId: string, lock = false) {
    const rows = lock ? await this.native.$queryRaw<Row[]>(...mmSqlArguments(mmSql`SELECT h.tenant_id AS "tenantId",h.operation_id AS "operationId",h.enterprise_id AS "enterpriseId",
      h.connection_id AS "connectionId",h.execution_id AS "executionId",h.action_key AS "actionKey",h.outbox_id AS "outboxId",h.revision,h.binding,v.body,v.attempt AS "observedAttempt",v.fence AS "observedFence",v.recorded_at AS "recordedAt"
      FROM "multimodal_carrier_result_heads" h LEFT JOIN "multimodal_carrier_result_versions" v ON v.tenant_id=h.tenant_id AND v.operation_id=h.operation_id AND v.revision=h.revision
      WHERE h.tenant_id=${this.tenantId} AND h.operation_id=${operationId} FOR UPDATE OF h`))
      : await this.native.$queryRaw<Row[]>(...mmSqlArguments(mmSql`SELECT h.tenant_id AS "tenantId",h.operation_id AS "operationId",h.enterprise_id AS "enterpriseId",
      h.connection_id AS "connectionId",h.execution_id AS "executionId",h.action_key AS "actionKey",h.outbox_id AS "outboxId",h.revision,h.binding,v.body,v.attempt AS "observedAttempt",v.fence AS "observedFence",v.recorded_at AS "recordedAt"
      FROM "multimodal_carrier_result_heads" h LEFT JOIN "multimodal_carrier_result_versions" v ON v.tenant_id=h.tenant_id AND v.operation_id=h.operation_id AND v.revision=h.revision
      WHERE h.tenant_id=${this.tenantId} AND h.operation_id=${operationId}`));
    if (!rows.length) return undefined;
    if (rows.length !== 1) return fail("state_conflict", "原出站结果索引重复");
    const row = rows[0], binding = OutboundResultBinding.parse(json(row.binding)), value = OutboundResultSnapshot.parse(json(row.body));
    if (row.tenantId !== this.tenantId || row.operationId !== operationId || binding.tenantId !== row.tenantId || binding.operationId !== row.operationId
      || binding.enterpriseId !== row.enterpriseId || binding.connectionId !== row.connectionId || binding.executionId !== row.executionId
      || binding.actionKey !== row.actionKey || binding.outboxId !== row.outboxId || value.revision !== Number(row.revision)
      || value.attempt !== Number(row.observedAttempt) || value.fence !== Number(row.observedFence) || !(row.recordedAt instanceof Date) || Date.parse(value.recordedAt) !== row.recordedAt.getTime()
      || requestFingerprint(binding) !== requestFingerprint(value.binding)) return fail("state_conflict", "原出站结果版本或索引不符");
    return value;
  }
  async insert(input: OutboundResultBinding) {
    const b = OutboundResultBinding.parse(input); this.write(b.tenantId);
    await this.native.$executeRaw(...mmSqlArguments(mmSql`INSERT INTO "multimodal_carrier_result_heads"
      (tenant_id,operation_id,enterprise_id,connection_id,execution_id,action_key,outbox_id,revision,binding)
      VALUES (${b.tenantId},${b.operationId},${b.enterpriseId},${b.connectionId},${b.executionId},${b.actionKey},${b.outboxId},0,CAST(${JSON.stringify(b)} AS JSONB))`));
  }
  async append(input: OutboundResultSnapshot, expectedRevision: number) {
    const value = OutboundResultSnapshot.parse(input), b = value.binding; this.write(b.tenantId);
    if (value.revision !== expectedRevision + 1) return fail("revision_conflict", "出站观察修订必须连续");
    const count = await this.native.$executeRaw(...mmSqlArguments(mmSql`UPDATE "multimodal_carrier_result_heads" SET revision=${value.revision}
      WHERE tenant_id=${b.tenantId} AND operation_id=${b.operationId} AND revision=${expectedRevision}
        AND execution_id=${b.executionId} AND action_key=${b.actionKey} AND connection_id=${b.connectionId}`));
    if (count !== 1) return fail("revision_conflict", "原出站观察已变化");
    await this.native.$executeRaw(...mmSqlArguments(mmSql`INSERT INTO "multimodal_carrier_result_versions"
      (tenant_id,operation_id,revision,attempt,fence,recorded_at,body)
      VALUES (${b.tenantId},${b.operationId},${value.revision},${value.attempt},${value.fence},${new Date(value.recordedAt)},CAST(${JSON.stringify(value)} AS JSONB))`));
  }
}
