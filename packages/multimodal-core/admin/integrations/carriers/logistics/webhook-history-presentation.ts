/** 普通获权历史的浏览器投影；服务合同仅作类型，待核不补总数/水位或借入窗委托替换历史原号。 */
import type { CarrierWebhookOperatorHistoryRead, CarrierWebhookOperatorHistoryRequest } from "../../../../src/integrations/carrier-logistics/webhook-history-operator";
import type { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import { carrierWebhookPresentation, type CarrierWebhookFact, type CarrierWebhookPresentation } from "./webhook-presentation";

export interface CarrierWebhookHistoryRow {
  id: string; eventId: string; connectionId: string; targetVersion: number; object: string;
  transport: string; reception: string; platform: string; original?: CarrierWebhookManagementRequest;
  facts?: CarrierWebhookPresentation;
}
export interface CarrierWebhookHistoryPresentation {
  title: string; description: string; complete: boolean; facts: CarrierWebhookFact[]; rows: CarrierWebhookHistoryRow[];
  recovery: CarrierWebhookOperatorHistoryRequest; next?: CarrierWebhookOperatorHistoryRequest;
}
const pendingLabels = { connection_scope_unavailable: "原连接读取范围待核", connection_scope_invalid: "原连接版本依据待核",
  plan_read_authority_unavailable: "原委托读取依据待核" } as const;
const sha = (value: string) => /^[a-f0-9]{64}$/.test(value);
const copy = (request: CarrierWebhookOperatorHistoryRequest) => ({ ...request, fields: [...request.fields] });

export function carrierWebhookHistoryPresentation(request: CarrierWebhookOperatorHistoryRequest, result: CarrierWebhookOperatorHistoryRead): CarrierWebhookHistoryPresentation {
  const recovery = copy(request);
  if (result.availability === "pending_authority") {
    if ("page" in result) throw new Error("待核结果不能附带历史页面或总数");
    return { title: pendingLabels[result.reason], description: "保留原查询范围，取得当前读取依据后再核对。", complete: false, facts: [], rows: [], recovery };
  }
  const page = result.page, window = page.window;
  if (window.from !== new Date(request.from).toISOString() || window.cutoffAt !== new Date(request.cutoffAt).toISOString()
    || window.sourceLimit !== 1000 || typeof window.complete !== "boolean" || page.rows.length > request.limit || page.rows.length > 99 || !sha(window.scopeDigest))
    throw new Error("返回历史不是本次原窗口或分页范围");
  if (window.complete ? page.gaps.length !== 0 || window.total === null || !Number.isSafeInteger(window.total) || window.total < page.rows.length
    || window.total > window.sourceLimit || window.watermark === null || !sha(window.watermark)
    : window.total !== null || window.watermark !== null || window.nextCursor !== null)
    throw new Error("返回历史的完整性与原总数或水位不符");
  if (window.nextCursor !== null && !/^oh1\.[A-Za-z0-9_-]{131}$/.test(window.nextCursor)) throw new Error("返回不是原普通历史游标");
  const seen = new Set<string>(), rows = page.rows.map(result => {
    const reference = result.availability === "available" ? result.reference : result.requested;
    if (reference.connectionId !== request.connectionId || seen.has(reference.deliveryId)) throw new Error("返回历史连接或原投递重复");
    seen.add(reference.deliveryId);
    const row: CarrierWebhookHistoryRow = { id: reference.deliveryId, eventId: reference.eventId, connectionId: reference.connectionId,
      targetVersion: reference.targetVersion, object: "原对象待核", transport: "原结果待核", reception: "原回执待核", platform: "原业务依据待核" };
    if (result.availability !== "available") {
      if (result.availability === "unavailable") row.transport = "原投递尚未取得";
      // 没有准确源委托号时只重读原历史窗口，不能拿入窗commissionId组成另一笔原结果请求。
      return row;
    }
    const original: CarrierWebhookManagementRequest = { deliveryId: reference.deliveryId, eventId: reference.eventId,
      connectionId: reference.connectionId, targetVersion: reference.targetVersion, contractId: request.contractId,
      enterpriseId: request.enterpriseId, commissionId: result.source.object.id, fields: [...request.fields] };
    const facts = carrierWebhookPresentation(original, result);
    return { ...row, original, facts, object: `${result.source.object.id} · r${result.source.object.revision}`,
      transport: facts.transport.find(value => value.key === "transportState")!.value,
      reception: facts.reception.find(value => value.key === "remoteBusiness")?.value ?? "原回执尚未取得",
      platform: facts.source.find(value => value.key === "source:state")?.value ?? "本次未选择状态字段" };
  });
  return { title: window.complete ? "原历史窗口完整" : "原历史来源未核齐", description: window.complete
    ? "传输、接收方处理与平台原委托分别核对。" : "仅显示已获权原结果，总数和水位待核；不能据此关闭业务差异。",
    complete: window.complete, facts: [{ key: "from", label: "原开始时间", value: window.from }, { key: "cutoffAt", label: "原截止时间", value: window.cutoffAt },
      { key: "total", label: "获权历史记录", value: window.total === null ? "待核" : String(window.total) },
      { key: "watermark", label: "原水位", value: window.watermark ?? "未取得" }], rows, recovery,
    next: window.nextCursor ? { ...copy(request), cursor: window.nextCursor } : undefined };
}
