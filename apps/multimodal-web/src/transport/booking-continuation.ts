/** 班期原详情按已读状态收窄办理入口；不计算份额/有效期、不替代原命令权限或同号恢复。 */
import { z } from "zod";
import { ClientError, type ClientRoute } from "@rental-os/platform-client-contracts";

// 依据来自原booking读取器生成的actionBasis；不解析展示文字或URL状态。
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().positive(),
  state: z.enum(["submitted", "offered", "accepted", "pending_external", "unknown", "confirmed", "rejected", "cancel_requested", "cancelled", "allocated"]),
  offerVersion: z.number().int().positive().nullable(), railwayBulk: z.boolean().optional() }).strict();
const descriptions = {
  submitted: "申请已提交，等待企业提供明确班次与可供量；提交不表示已订妥。",
  offered: "请核对本版本班次、可供量、余量和条件，再接受或拒绝本次提议。",
  accepted: "您已接受本版本提议；实际订妥结果仍须核对原外部确认凭据。",
  pending_external: "原外部申请正在处理中；继续核对同一申请，不重复预订。",
  unknown: "原外部结果未知；继续核对同一申请，不能据此认定已失败或份额已释放。",
  confirmed: "原预订已登记确认份额；运单安排、运输和最终交付仍分别核对。",
  rejected: "本申请已拒绝，原结果保留；关联运输合同及退款按各自原业务办理。",
  cancel_requested: "原取消申请已记录，外部取消结果仍待核；不能据此认定已取消或份额已释放。",
  cancelled: "本申请已取消，原申请与办理记录保留；关联运输合同及退款按各自原业务办理。",
  allocated: "原预订已安排运单；后续变更沿原合同与运单责任办理，不重复取消本申请。"
} as const;

export function bookingWithCurrentActions(load: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    let raw: unknown;
    try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
    const basis = Basis.parse(raw);
    if (basis.id !== request.params.id) throw new ClientError("unavailable");
    const actions = basis.railwayBulk ? [] : [
      ...(basis.state === "offered" && basis.offerVersion !== null ? ["accept-booking", "decline-booking"] : []),
      ...(["allocated", "cancelled", "rejected", "cancel_requested"].includes(basis.state) ? [] : ["cancel-booking"])
    ];
    return { ...page, description: basis.railwayBulk ? page.description
      : basis.state === "offered" && basis.offerVersion === null ? "原提议版本暂不可核，请刷新原申请后再办理。" : descriptions[basis.state],
      availableActionIds: actions.filter(id => page.availableActionIds?.includes(id) !== false),
      items: page.items.map(item => !basis.railwayBulk && basis.state !== "offered" && item.id === "offer"
        ? { ...item, title: `原提议版本 ${basis.offerVersion}` }
        : !basis.railwayBulk && basis.state !== "offered" && item.id === "terms" ? { ...item, title: "原提议条件" } : item) };
  };
}
