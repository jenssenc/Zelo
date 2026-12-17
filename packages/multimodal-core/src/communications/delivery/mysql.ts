/** 原 NotificationSendLog 保存本Core有限业务投递；只写当前Native，无新表、连接或运行器。通用日志只含加密载荷及脱敏索引。 */
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import type { MultimodalSqlTransaction } from "../../mysql";
import { EnterpriseSchema, MultimodalError } from "../../contracts";
import type { CommunicationOperationRow } from "../mysql";
import { SmsBinding, SmsOutcome, SmsReceipt, SmsRecipient, type SmsRecord } from "./contracts";
import type { SmsOperations, SmsRepository, StoredSmsReceipt } from "./ports";
import { assertSmsRecord } from "./rules";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { id: string; businessId: string | null; provider: string; status: string; requestJson: unknown; responseJson: unknown };
export function decodeSmsReceipt(tenantId: string, operationId: string, row: CommunicationOperationRow): StoredSmsReceipt | undefined {
  const parsed = SmsReceipt.safeParse(row.communicationResult); if (!parsed.success) return;
  const receipt = parsed.data;
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint))
    throw new Error("短信原收据与操作索引不符");
  if (receipt.enterpriseId === null) { if (row.result !== null) throw new Error("公共短信不能伪造企业快照"); }
  else { const value = EnterpriseSchema.parse(row.result); if (value.id !== receipt.enterpriseId || value.tenantId !== tenantId) throw new Error("短信原收据企业不符"); }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class MysqlSmsRepository implements SmsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, private readonly original: SmsOperations) {}
  private write(tenantId: string) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改短信投递"); }
  private decode(row: Row): SmsRecord {
    const binding = SmsBinding.parse(json(row.requestJson)), outcome = SmsOutcome.parse(json(row.responseJson));
    assertSmsRecord({ binding, outcome });
    if (binding.tenantId !== this.tenantId || binding.id !== row.id || binding.eventId !== row.businessId || outcome.status !== row.status
      || row.provider !== (binding.basis?.configuration.provider ?? "unconfigured")) throw new Error("原短信日志索引与业务绑定不符");
    return { binding, outcome };
  }
  async event(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ envelope: unknown; state: string; receiptReference: string | null }>>`
      SELECT envelope,state,receiptReference FROM automation_events WHERE tenantId=${this.tenantId} AND id=${id} AND coreId='multimodal'`;
    if (!rows[0]) return;
    const event = CoreEventEnvelopeSchema.parse(json(rows[0].envelope));
    if (event.tenantId !== this.tenantId || event.id !== id || event.coreId !== "multimodal") throw new Error("短信原事件索引不符");
    return { ...rows[0], event };
  }
  async template(code: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; code: string; name: string; category: string; trigger: string; channels: unknown;
      content: string; enabled: boolean | number; updatedAt: Date }>>`SELECT id,code,name,category,\`trigger\`,channels,content,enabled,updatedAt
        FROM NotificationTemplate WHERE tenantId=${this.tenantId} AND code=${code}`;
    const row = rows[0]; if (!row) return;
    const channels: unknown = json(row.channels);
    if (!Array.isArray(channels) || !channels.every(item => typeof item === "string")) throw new Error("公共模板渠道结构无效");
    return { ...row, channels: channels as string[], enabled: row.enabled === true || row.enabled === 1, updatedAt: row.updatedAt.toISOString() };
  }
  async read(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,businessId,provider,status,requestJson,responseJson FROM NotificationSendLog
      WHERE tenantId=${this.tenantId} AND id=${id} AND businessType='multimodal.sms'`;
    return rows[0] && this.decode(rows[0]);
  }
  async recipients(eventId: string) {
    const rows = await this.tx.$queryRaw<Array<{ userId: string; audience: string }>>`SELECT user_id AS userId,audience
      FROM multimodal_message_recipients WHERE tenant_id=${this.tenantId} AND event_id=${eventId} ORDER BY user_id,audience LIMIT 101`;
    if (rows.length > 100) throw new MultimodalError("state_conflict", "原事件收件范围超过本次短信上限");
    return rows.map(row => SmsRecipient.parse(row));
  }
  async forEvent(eventId: string) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,businessId,provider,status,requestJson,responseJson FROM NotificationSendLog
      WHERE tenantId=${this.tenantId} AND businessType='multimodal.sms' AND businessId=${eventId} ORDER BY id LIMIT 101`;
    if (rows.length > 100) throw new MultimodalError("state_conflict", "原事件短信接收范围超出可核上限");
    return rows.map(row => this.decode(row));
  }
  async insert(record: SmsRecord) {
    assertSmsRecord(record); const { binding: b, outcome: o } = record; this.write(b.tenantId);
    if (o.revision !== 1 || o.dispatchedAt) throw new Error("首次短信准备不能携带派发事实");
    await this.tx.$executeRaw`INSERT INTO NotificationSendLog
      (id,tenantId,templateCode,businessType,businessId,targetType,targetMasked,channels,provider,status,requestJson,responseJson,createdAt)
      VALUES (${b.id},${b.tenantId},${b.basis?.template.code ?? null},'multimodal.sms',${b.eventId},${b.recipient.audience},${b.targetMasked},
        '["SMS"]',${b.basis?.configuration.provider ?? "unconfigured"},${o.status},${JSON.stringify(b)},${JSON.stringify(o)},${new Date(b.createdAt)})`;
  }
  async update(binding: SmsBinding, outcome: SmsOutcome, expectedRevision: number) {
    this.write(binding.tenantId); assertSmsRecord({ binding, outcome });
    if (outcome.revision !== expectedRevision + 1) throw new Error("短信观察版本不连续");
    const changed = await this.tx.$executeRaw`UPDATE NotificationSendLog SET status=${outcome.status},responseJson=${JSON.stringify(outcome)},sentAt=${outcome.acceptedAt ? new Date(outcome.acceptedAt) : null}
      WHERE tenantId=${this.tenantId} AND id=${binding.id} AND businessType='multimodal.sms'
        AND JSON_UNQUOTE(JSON_EXTRACT(requestJson,'$.preparedHash'))=${binding.preparedHash}
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(responseJson,'$.revision')) AS UNSIGNED)=${expectedRevision}`;
    if (changed !== 1) throw new MultimodalError("revision_conflict", "短信原投递结果已变化，请核对原记录");
  }
  async replacePreparation(record: SmsRecord, previous: SmsRecord) {
    const { binding: b, outcome: o } = record; this.write(b.tenantId); assertSmsRecord(record);
    if (b.id !== previous.binding.id || o.revision !== previous.outcome.revision + 1 || o.dispatchedAt || previous.outcome.dispatchedAt) throw new Error("已派发短信不能改写准备依据");
    const changed = await this.tx.$executeRaw`UPDATE NotificationSendLog SET templateCode=${b.basis?.template.code ?? null},provider=${b.basis?.configuration.provider ?? "unconfigured"},
      targetMasked=${b.targetMasked},status=${o.status},requestJson=${JSON.stringify(b)},responseJson=${JSON.stringify(o)}
      WHERE tenantId=${this.tenantId} AND id=${b.id} AND businessType='multimodal.sms'
        AND JSON_UNQUOTE(JSON_EXTRACT(requestJson,'$.preparedHash'))=${previous.binding.preparedHash}
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(responseJson,'$.revision')) AS UNSIGNED)=${previous.outcome.revision}
        AND JSON_UNQUOTE(JSON_EXTRACT(responseJson,'$.dispatchedAt'))='null'`;
    if (changed !== 1) throw new MultimodalError("revision_conflict", "原短信已派发或准备依据已变化");
  }
  operation(id: string) { return this.original.operation(id); }
  saveReceipt(receipt: StoredSmsReceipt) { this.write(receipt.tenantId); return this.original.saveReceipt(receipt); }
}
