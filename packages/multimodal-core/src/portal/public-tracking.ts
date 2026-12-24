/** 官网公开匿名运踪摘要；须同时命中单号与收货人手机后 4 位，只输出脱敏地域与公开状态。 */
import { z } from "zod";
import { MultimodalError } from "../contracts";
import { multimodalNative, multimodalSql as sql } from "../postgres";
import type { MultimodalRepository } from "../service";
import { OrderSchema, type Order } from "../orders/contracts";
import { WaybillSchema, type Waybill } from "../waybills/contracts";
import type { PortalReadContext } from "./ports";

export const PublicTrackingQueryInput = z.object({
  orderNo: z.string().trim().min(3).max(80),
  code: z.string().trim().min(4).max(32)
}).strict();
export type PublicTrackingQueryInput = z.infer<typeof PublicTrackingQueryInput>;

export const PublicTrackingNode = z.object({
  id: z.string().min(1).max(191),
  occurredAt: z.string().min(1).max(64),
  updatedAt: z.string().min(1).max(64).optional(),
  mode: z.string().min(1).max(32).optional(),
  location: z.string().min(1).max(160),
  statusLabel: z.string().min(1).max(80),
  sourceLabel: z.string().min(1).max(80),
  detail: z.string().min(1).max(240).optional(),
  isException: z.boolean().optional()
}).strict();

export const PublicTrackingOutput = z.object({
  orderNo: z.string().min(1).max(80),
  tradeMode: z.string().min(1).max(40).optional(),
  origin: z.string().min(1).max(160),
  destination: z.string().min(1).max(160),
  currentStatus: z.string().min(1).max(60),
  etaLabel: z.string().min(1).max(80).optional(),
  etaStatus: z.string().min(1).max(60).optional(),
  updatedAt: z.string().min(1).max(64).optional(),
  nodes: z.array(PublicTrackingNode).max(100)
}).strict();
export type PublicTrackingOutput = z.infer<typeof PublicTrackingOutput>;

const ORDER_STATE_LABELS: Record<Order["state"], string> = {
  received: "已受理待确认",
  customer_confirmed: "合同生效履约中",
  cancelled: "已取消"
};
const WAYBILL_STATE_LABELS: Record<Waybill["state"], string> = {
  draft: "运单草稿",
  planned: "待装运",
  loaded: "已装车待发运",
  departed: "运输途中",
  arrived: "已到达待交接",
  handover: "交接签收中",
  completed: "已签收完成",
  cancelled: "已取消",
  deleted: "已作废"
};
const OCCURRENCE_LABELS: Record<"load" | "unload" | "depart" | "arrive", string> = {
  load: "已完成装运",
  unload: "已完成卸货",
  depart: "已发运在途",
  arrive: "已抵达目的站点"
};
const MODE_LABELS: Record<Waybill["mode"], string> = {
  road: "公路",
  rail: "铁路",
  water: "水运",
  air: "航空"
};

function unwrapBody(raw: unknown): unknown {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  return parsed && typeof parsed === "object" && "value" in parsed
    ? (parsed as { value: unknown }).value
    : parsed;
}

function lastFourDigits(phone: string | undefined | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D+/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

function matchesVerificationCode(inputCode: string, phones: ReadonlyArray<string | undefined | null>): boolean {
  const normalized = inputCode.replace(/\D+/g, "");
  if (normalized.length < 4) return false;
  const suffix = normalized.slice(-4);
  return phones.some(phone => {
    const tail = lastFourDigits(phone);
    return tail !== null && tail === suffix;
  });
}

function notFound(): never {
  throw new MultimodalError("not_found", "未查询到匹配的公开运踪记录");
}

export async function readPublicTrackingIn(context: PortalReadContext, raw: unknown): Promise<PublicTrackingOutput> {
  if (context.actor) throw new MultimodalError("denied", "公开匿名运踪不能携带业务身份");
  const query = PublicTrackingQueryInput.parse(raw);
  const tx = multimodalNative(context.store as MultimodalRepository);
  const tenantId = context.tenantId;

  // 优先按合同内部单号精确匹配；未命中时按未作废运单号反查原合同。
  const orderRows = await tx.$queryRaw<Array<{ body: unknown }>>(sql`
    SELECT v.body
    FROM "multimodal_order_records" r
    JOIN "multimodal_order_versions" v
      ON v.tenant_id = r.tenant_id AND v.id = r.id AND v.revision = r.revision
    WHERE r.tenant_id = ${tenantId} AND r.kind = 'order'
      AND (v.body #>> '{value,internalNumber}') = ${query.orderNo}
    ORDER BY r.updated_at DESC
    LIMIT 1
  `);

  let matchedOrder: Order | undefined;
  let matchedWaybill: Waybill | undefined;

  if (orderRows.length === 1) {
    matchedOrder = OrderSchema.parse(unwrapBody(orderRows[0].body));
  } else {
    const waybillRows = await tx.$queryRaw<Array<{ body: unknown }>>(sql`
      SELECT v.body
      FROM "multimodal_waybill_records" r
      JOIN "multimodal_waybill_versions" v
        ON v.tenant_id = r.tenant_id AND v.id = r.id AND v.revision = r.revision
      WHERE r.tenant_id = ${tenantId} AND r.kind = 'waybill'
        AND r.state NOT IN ('draft', 'deleted') AND r.live_number = ${query.orderNo}
      ORDER BY r.updated_at DESC
      LIMIT 1
    `);
    if (waybillRows.length !== 1) return notFound();
    matchedWaybill = WaybillSchema.parse(unwrapBody(waybillRows[0].body));
    const parentRows = await tx.$queryRaw<Array<{ body: unknown }>>(sql`
      SELECT v.body
      FROM "multimodal_order_records" r
      JOIN "multimodal_order_versions" v
        ON v.tenant_id = r.tenant_id AND v.id = r.id AND v.revision = r.revision
      WHERE r.tenant_id = ${tenantId} AND r.kind = 'order' AND r.id = ${matchedWaybill.orderId}
      LIMIT 1
    `);
    if (parentRows.length === 1) matchedOrder = OrderSchema.parse(unwrapBody(parentRows[0].body));
  }

  if (!matchedOrder && !matchedWaybill) return notFound();

  const orderId = matchedOrder?.id ?? matchedWaybill!.orderId;
  const waybillVersionRows = await tx.$queryRaw<Array<{ body: unknown }>>(sql`
    SELECT v.body
    FROM "multimodal_waybill_records" r
    JOIN "multimodal_waybill_versions" v
      ON v.tenant_id = r.tenant_id AND v.id = r.id AND v.revision = r.revision
    WHERE r.tenant_id = ${tenantId} AND r.kind = 'waybill'
      AND r.state NOT IN ('draft', 'deleted') AND r.order_id = ${orderId}
    ORDER BY r.updated_at DESC
    LIMIT 50
  `);
  const waybills = waybillVersionRows.map(row => WaybillSchema.parse(unwrapBody(row.body)));

  const candidatePhones: Array<string | undefined | null> = [];
  if (matchedOrder) {
    if (matchedOrder.payload.kind === "transport") {
      candidatePhones.push(matchedOrder.payload.destination.contactPhone);
    } else {
      candidatePhones.push(matchedOrder.payload.contact.contactPhone);
    }
  }
  if (matchedWaybill) candidatePhones.push(matchedWaybill.receiver.contactPhone);
  for (const wb of waybills) candidatePhones.push(wb.receiver.contactPhone);

  if (!matchesVerificationCode(query.code, candidatePhones)) return notFound();

  // 脱敏地域与状态摘要，绝不输出联系人姓名、详细街道、手机号或金额。
  const originRegion = matchedOrder
    ? (matchedOrder.payload.kind === "transport" ? matchedOrder.payload.origin.region : matchedOrder.payload.contact.region)
    : matchedWaybill!.sender.region;
  const destinationRegion = matchedOrder
    ? (matchedOrder.payload.kind === "transport" ? matchedOrder.payload.destination.region : matchedOrder.payload.contact.region)
    : matchedWaybill!.receiver.region;

  const nodes: Array<z.infer<typeof PublicTrackingNode>> = [];
  for (const wb of waybills) {
    const modeLabel = MODE_LABELS[wb.mode];
    for (let index = 0; index < wb.occurrences.length; index += 1) {
      const occ = wb.occurrences[index];
      const location = occ.action === "arrive" || occ.action === "unload" ? wb.receiver.region : wb.sender.region;
      nodes.push({
        id: `wb-${wb.id}-occ-${index}`,
        occurredAt: occ.occurredAt,
        updatedAt: occ.recordedAt,
        mode: modeLabel,
        location,
        statusLabel: OCCURRENCE_LABELS[occ.action],
        sourceLabel: occ.source === "external_evidence" ? "外部回传凭证" : "平台执行登记",
        detail: `运单 ${wb.number}（${modeLabel}段）${OCCURRENCE_LABELS[occ.action]}`
      });
    }
    if (wb.occurrences.length === 0) {
      nodes.push({
        id: `wb-${wb.id}-state`,
        occurredAt: wb.arrivedAt ?? wb.departedAt ?? wb.loadedAt ?? wb.updatedAt,
        updatedAt: wb.updatedAt,
        mode: modeLabel,
        location: wb.state === "arrived" || wb.state === "handover" || wb.state === "completed" ? wb.receiver.region : wb.sender.region,
        statusLabel: WAYBILL_STATE_LABELS[wb.state],
        sourceLabel: "平台执行登记",
        detail: `运单 ${wb.number}（${modeLabel}段）当前状态：${WAYBILL_STATE_LABELS[wb.state]}`
      });
    }
  }

  if (matchedOrder && nodes.length === 0) {
    nodes.push({
      id: `order-${matchedOrder.id}-state`,
      occurredAt: matchedOrder.acceptedAt ?? matchedOrder.updatedAt,
      updatedAt: matchedOrder.updatedAt,
      location: originRegion,
      statusLabel: ORDER_STATE_LABELS[matchedOrder.state],
      sourceLabel: "合同状态登记",
      detail: `订单 ${matchedOrder.internalNumber} 当前处于${ORDER_STATE_LABELS[matchedOrder.state]}`
    });
  }

  nodes.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const limitedNodes = nodes.slice(0, 100);

  const activeWaybill = waybills.find(wb => wb.state !== "cancelled" && wb.state !== "deleted");
  const currentStatus = activeWaybill
    ? WAYBILL_STATE_LABELS[activeWaybill.state]
    : matchedOrder ? ORDER_STATE_LABELS[matchedOrder.state] : WAYBILL_STATE_LABELS[matchedWaybill!.state];

  const tradeMode = matchedOrder?.projectScope
    ? (matchedOrder.projectScope.mode === "MULTI_DIRECT" ? "多方直签模式" : "单主承运模式")
    : undefined;
  const promisedAt = matchedOrder?.acceptedQuote?.promisedArrivalAt
    ?? (matchedOrder?.payload.kind === "transport" ? matchedOrder.payload.requestedArrivalAt : undefined);
  const latestUpdatedAt = limitedNodes[0]?.updatedAt ?? limitedNodes[0]?.occurredAt ?? matchedOrder?.updatedAt ?? matchedWaybill?.updatedAt;

  return PublicTrackingOutput.parse({
    orderNo: matchedOrder?.internalNumber ?? matchedWaybill!.number,
    ...(tradeMode ? { tradeMode } : {}),
    origin: originRegion,
    destination: destinationRegion,
    currentStatus,
    ...(promisedAt ? { etaLabel: promisedAt, etaStatus: "按合同约定窗口" } : {}),
    ...(latestUpdatedAt ? { updatedAt: latestUpdatedAt } : {}),
    nodes: limitedNodes
  });
}
