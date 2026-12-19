/** 铁路恢复核原订舱准确历史及同一原号；不重新请车、占货、撤配或要求历史办理人重新入职。 */
import { planConflict } from "../../transport-plans/rules";
import type { WaybillReceipt } from "../contracts";
import type { WaybillsContext } from "../ports";
import { isRailwayRequestAction } from "./facts";

export async function assertRailwayReceiptIn(context: WaybillsContext, receipt: WaybillReceipt) {
  if (!isRailwayRequestAction(receipt.action)) return;
  const reference = receipt.records[0];
  if (reference.kind !== "booking" || receipt.records.filter(value => value.kind === "booking").length !== 1) planConflict("铁路阶段须回链唯一原订舱结果");
  const saved = await context.store.waybills.version("booking", reference.id, reference.revision), current = await context.store.waybills.get("booking", reference.id);
  if (!saved || !current || !saved.railwayRequest || !current.railwayRequest || saved.tenantId !== receipt.tenantId
    || saved.enterpriseId !== receipt.enterpriseId || saved.state !== reference.state || saved.requesterUserId !== receipt.requesterUserId
    || JSON.stringify(current.railwayRequest.source) !== JSON.stringify(saved.railwayRequest.source)) planConflict("原铁路阶段缺少准确历史及办理企业关系");
  const histories = saved.railwayRequest.history.filter(value => value.operationId === receipt.operationId);
  if (histories.length !== 1 || histories[0].action !== receipt.action || histories[0].bookingRevision !== saved.revision
    || histories[0].userId !== saved.updatedBy || histories[0].recordedAt !== saved.updatedAt) planConflict("铁路原操作与保存的订舱历史不符");
  for (const value of receipt.records.slice(1)) {
    const record = await context.store.waybills.version(value.kind, value.id, value.revision);
    if (!record || record.tenantId !== receipt.tenantId || record.state !== value.state) planConflict("铁路原收据缺少准确占用历史");
  }
}
