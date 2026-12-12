/** 原公共Webhook表的定点只读投影；不读取签名密钥、不解密接收信封、不写账或访问网络。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { WEBHOOK_DELIVERY_STATES } from "@rental-os/platform-contracts/external-webhooks";
import { CoreEventEnvelopeSchema, CoreEventIdSchema } from "@rental-os/core-contracts/events";
import { WebhookConnectionDefinitionSchema, WebhookIdSchema, WebhookReceiptSchema, type WebhookReceipt } from "@rental-os/core-contracts/external-webhooks";
import { PlatformId } from "../../enterprise-contracts";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { CARRIER_WEBHOOK_CONNECTOR_ID, CARRIER_WEBHOOK_SUBSCRIPTION } from "../carrier-webhooks/contracts";
import type { CarrierWebhookResultGap, CarrierWebhookResultReference } from "./contracts";

const revision = z.number().int().positive().safe(), hash = z.string().regex(/^[a-f0-9]{64}$/), at = z.date();
const Connection = z.object({ id: WebhookIdSchema, tenantId: PlatformId, serviceId: WebhookIdSchema, revision,
  version: revision, enabled: z.union([z.boolean(), z.literal(0), z.literal(1)]), direction: z.enum(["inbound", "outbound"]) }).strip();
const Version = z.object({ tenantId: PlatformId, connectionId: WebhookIdSchema, version: revision,
  definition: z.unknown(), configurationHash: hash }).strip();
const Delivery = z.object({ id: WebhookIdSchema, tenantId: PlatformId, connectionId: WebhookIdSchema, targetVersion: revision,
  eventId: CoreEventIdSchema, state: z.enum(WEBHOOK_DELIVERY_STATES), attempt: z.number().int().min(0).safe(),
  nextAttemptAt: at.nullable(), expiresAt: at, payloadHash: hash.nullable(), lastStatus: z.number().int().min(100).max(599).nullable(),
  originalReceiptId: WebhookIdSchema.nullable(), originalResult: z.unknown().refine(value => value !== undefined, "原结果字段缺失"),
  finishedAt: at.nullable(), createdAt: at }).strip();
const Event = z.object({ envelope: z.unknown(), fingerprint: hash, receiptReference: z.string().nullable(), state: z.string() }).strip();
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
export class PendingCarrierWebhookAuthority extends Error {
  constructor(readonly reason: CarrierWebhookResultGap) { super("原Webhook依据待核"); }
}
const pending = (reason: CarrierWebhookResultGap): never => { throw new PendingCarrierWebhookAuthority(reason); };
function parse<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, value: unknown, gap: CarrierWebhookResultGap): Output {
  const result = schema.safeParse(value); return result.success ? result.data : pending(gap);
}
function decode<Output, Input>(schema: z.ZodType<Output, z.ZodTypeDef, Input>, value: unknown, gap: CarrierWebhookResultGap): Output {
  let decoded: unknown;
  try { decoded = json(value); } catch { return pending(gap); }
  return parse(schema, decoded, gap);
}
export function createCarrierWebhookResultStorage<Native extends CarrierSourceNative>(native: Native, tenantId: string) {
  return {
    async connection(id: string) {
      const rows = await native.$queryRaw<unknown[]>`SELECT id,tenantId,serviceId,revision,version,enabled,direction
        FROM webhook_connections WHERE tenantId=${tenantId} AND id=${id} FOR UPDATE`;
      if (rows.length !== 1) return fail("denied", "当前Webhook连接不存在或不可读");
      const row = parse(Connection, rows[0], "connection_version_invalid");
      if (row.tenantId !== tenantId || row.id !== id || row.direction !== "outbound") return fail("denied", "不是本租户原出站连接");
      return row;
    },
    async version(id: string, number: number, fields: readonly string[]) {
      const rows = await native.$queryRaw<unknown[]>`SELECT tenantId,connectionId,version,definition,configurationHash
        FROM webhook_connection_versions WHERE tenantId=${tenantId} AND connectionId=${id} AND version=${number}`;
      if (!rows.length) return pending("connection_version_missing");
      if (rows.length !== 1) return fail("state_conflict", "原Webhook目标版本重复");
      const row = parse(Version, rows[0], "connection_version_invalid"), definition = decode(WebhookConnectionDefinitionSchema, row.definition, "connection_version_invalid");
      if (row.tenantId !== tenantId || row.connectionId !== id || row.version !== number
        || row.configurationHash !== requestFingerprint(definition)) return pending("connection_version_invalid");
      if (definition.connectorId !== CARRIER_WEBHOOK_CONNECTOR_ID || definition.connectorVersion !== 1 || definition.direction !== "outbound")
        return fail("denied", "历史与当前连接必须使用原委托出站连接器");
      const selections = definition.subscriptions.filter(value => "coreId" in value && value.coreId === "multimodal"
        && value.type === CARRIER_WEBHOOK_SUBSCRIPTION.type && value.version === 1);
      const selection = selections[0];
      if (selections.length !== 1 || !selection || new Set(selection.fields).size !== selection.fields.length
        || !selection.fields.includes("orderId") || selection.fields.some(field => !CARRIER_WEBHOOK_SUBSCRIPTION.fields.includes(field))
        || fields.some(field => !selection.fields.includes(field))) return fail("denied", "原委托字段不在当前及历史连接选择中");
      return { row, definition };
    },
    async delivery(reference: CarrierWebhookResultReference) {
      const rows = await native.$queryRaw<unknown[]>`SELECT id,tenantId,connectionId,targetVersion,eventId,state,attempt,
        nextAttemptAt,expiresAt,payloadHash,lastStatus,originalReceiptId,originalResult,finishedAt,createdAt
        FROM webhook_deliveries WHERE tenantId=${tenantId} AND id=${reference.deliveryId} FOR UPDATE`;
      if (!rows.length) return undefined;
      if (rows.length !== 1) return fail("state_conflict", "原Webhook投递重复");
      const row = parse(Delivery, rows[0], "delivery_invalid");
      if (row.tenantId !== tenantId || row.id !== reference.deliveryId || row.eventId !== reference.eventId
        || row.connectionId !== reference.connectionId || row.targetVersion !== reference.targetVersion)
        return fail("denied", "原投递、事件、连接及目标版本不符");
      return row;
    },
    async event(id: string) {
      const rows = await native.$queryRaw<unknown[]>`SELECT envelope,fingerprint,receiptReference,state
        FROM automation_events WHERE tenantId=${tenantId} AND id=${id}`;
      if (!rows.length) return pending("event_missing");
      if (rows.length !== 1) return fail("state_conflict", "原Webhook源事件重复");
      const row = parse(Event, rows[0], "event_invalid"), envelope = decode(CoreEventEnvelopeSchema, row.envelope, "event_invalid");
      if (row.state !== "recorded" || !row.receiptReference || envelope.tenantId !== tenantId || envelope.id !== id
        || row.fingerprint !== requestFingerprint(envelope)) return pending("event_invalid");
      if (envelope.coreId !== "multimodal" || envelope.type !== CARRIER_WEBHOOK_SUBSCRIPTION.type || envelope.version !== 1
        || envelope.object.objectType !== "commission") return fail("denied", "原事件不在本委托结果读取范围");
      return { row, envelope };
    },
    receipt(row: z.infer<typeof Delivery>): WebhookReceipt | null {
      if (row.originalReceiptId === null && row.originalResult == null) {
        if (["accepted", "rejected"].includes(row.state)) return pending("receipt_missing");
        return null;
      }
      if (!row.originalReceiptId || row.originalResult == null) return pending("receipt_missing");
      const receipt = decode(WebhookReceiptSchema, row.originalResult, "receipt_inconsistent");
      if (receipt.receiptId !== row.originalReceiptId || receipt.deliveryId !== row.id || receipt.eventId !== row.eventId
        || !row.payloadHash || row.state !== (receipt.acceptance === "accepted" ? "accepted" : "rejected")) return pending("receipt_inconsistent");
      return receipt;
    }
  };
}
