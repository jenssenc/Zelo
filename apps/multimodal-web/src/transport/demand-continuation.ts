/** 本人需求提交/撤回后的当前办理入口；状态与原号均来自原订单客户端，不重新提交或推断成交结果。 */
import { z } from "zod";
import { ClientError, type ClientItem } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
const Id = z.string().uuid(), Revision = z.number().int().positive();
// 原客户端已解码完整需求，只提取同次展示所需字段；原份额和项目仍由其读取并展示。
const DemandSource = z.object({ kind: z.literal("demand"), value: z.object({ id: Id, tenantId: z.string(), revision: Revision,
  requesterUserId: z.string(), state: z.enum(["draft", "submitted", "assigned", "partially_accepted", "accepted", "withdrawn"]),
  submittedAt: z.string().datetime().nullable(), evidence: z.string() }) });
const Basis = z.object({ id: Id, revision: Revision }).strict();

export function withCustomerDemandContinuation(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    return { ...port, async demand(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id);
      let raw: unknown, demandReads = 0;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || input.method !== "get") throw new ClientError("denied");
        if (path === `/my/transport/records/demand/${id}`) {
          if (++demandReads !== 1) throw new ClientError("unavailable");
          raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
        }
        if (path !== `/my/transport/demands/${id}/shares`) throw new ClientError("denied");
        const value = await http.request(path, input, life); lifetime.assertCurrent(); return value;
      } }, options).demand(request, scope, lifetime);
      lifetime.assertCurrent();
      const { value } = DemandSource.parse(raw);
      let rawBasis: unknown;
      try { rawBasis = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = Basis.parse(rawBasis);
      if (demandReads !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId
        || value.requesterUserId !== scope.principal.subjectId || basis.id !== id || basis.revision !== value.revision)
        throw new ClientError("unavailable");
      const actions = value.state === "draft" ? ["submit-demand", "withdraw-demand"]
        : value.state === "submitted" || value.state === "assigned" ? ["withdraw-demand"] : [];
      const descriptions = {
        draft: page.description,
        submitted: "需求已提交，等待受理；未成交范围可按原规则撤回。",
        assigned: "需求已进入询价分派；取得报价及确认成交仍分别办理。",
        partially_accepted: "本需求已有部分成交；已成立合同的变更和履行须沿各原合同继续办理。",
        accepted: "本需求已有成交；请沿原项目或合同核对签署、履行及款项结果。",
        withdrawn: "本需求已撤回；原需求和办理记录保留，不再提交或重复撤回。"
      } as const;
      const progress: ClientItem[] = value.state === "draft" ? [] : [
        { id: "demand-submitted-time", title: "原需求提交时间", detail: value.submittedAt ?? "原记录未提供提交时间" },
        { id: "demand-current-evidence", title: "当前需求的原办理说明", detail: value.evidence }
      ];
      // 这里只收起原状态已不允许的动作；提交/撤回时的份额、当前权限和版本仍由原服务核对。
      return { ...page, description: descriptions[value.state],
        availableActionIds: actions.filter(action => page.availableActionIds?.includes(action) !== false),
        items: [...page.items, ...progress] };
    } };
  };
}
