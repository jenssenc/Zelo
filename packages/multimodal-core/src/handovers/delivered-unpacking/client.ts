/** 官网沿正式客户会话和通用操作恢复；箱与作业企业均从原签收服务选择。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientLifetime, type ClientOperationReference, type ClientOperationResult, type ClientRoute, type ClientScope,
  type ClientText } from "@rental-os/platform-client-contracts";
import { Id } from "../../enterprise-contracts";
import type { OrdersClientRequest } from "../../orders/client";
import { AuthorizeDeliveredUnpacking, DeliveredUnpackingPreparation, DeliveredUnpackingReceipt, DeliveredUnpackingReceiptLookup, RevokeDeliveredUnpacking } from "./contracts";

const routeId = "transport-delivered-unpacking", authorizeId = "authorize-delivered-unpacking", revokeId = "revoke-delivered-unpacking";
export const deliveredUnpackingDestination = (deliveryId: string) => ({ routeId, params: { deliveryId: Id.parse(deliveryId) } });
const base = (id: string) => `/my/transport/deliveries/${id}/unpacking`;
const text = (zh: string, en: string): ClientText => ({ "zh-CN": zh, "en-US": en });
const states = { authorized: "已授权，待实际作业", expired: "授权已过期", revoked: "已撤回", unpacked: "已实际开箱" };
const conditions = { intact: "货况外观完好", damaged: "发现货损", needs_review: "货况待核" };
const choice = z.object({ deliveryId: Id, revision: z.number().int().positive(), boxId: Id, workerId: Id }).strict();
const revocation = z.object({ deliveryId: Id, id: Id, revision: z.number().int().positive() }).strict();
const validAt = (value: string) => {
  const raw = value.trim();
  const match = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)$/u.exec(raw);
  if (!match) throw new ClientError("unavailable");
  const date = new Date(raw.replace(" ", "T"));
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) throw new ClientError("unavailable");
  return date.toISOString();
};

export function deliveredUnpackingClientRoutes(http: OrdersClientRequest): readonly ClientRoute[] {
  const requireCustomer = (scope: ClientScope, lifetime: ClientLifetime) => {
    lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied");
  };
  async function load(id: string, lifetime: ClientLifetime) {
    const value = DeliveredUnpackingPreparation.parse(await http.request(base(id), { method: "get" }, lifetime));
    lifetime.assertCurrent(); if (value.delivery.id !== id) throw new ClientError("unavailable"); return value;
  }
  function recorded(ref: ClientOperationReference, scope: ClientScope, receipt: DeliveredUnpackingReceipt): ClientOperationResult {
    if (ref.operationKey !== receipt.operationId || ref.targetId !== receipt.delivery.id || scope.principal.tenantId !== receipt.tenantId
      || (ref.actionId === authorizeId ? "authorize" : "revoke") !== receipt.action) throw new ClientError("unavailable");
    return { status: "recorded", reference: ref, message: receipt.action === "authorize" ? "已授权原作业方，开箱实绩待确认。" : "原开箱授权已撤回。" };
  }
  const readReceipt: ClientAction["readReceipt"] = async (ref, scope, lifetime) => {
    requireCustomer(scope, lifetime);
    if (ref.coreId !== "multimodal" || ref.routeId !== routeId || ![authorizeId, revokeId].includes(ref.actionId)) throw new ClientError("denied");
    const result = DeliveredUnpackingReceiptLookup.parse(await http.request(`/my/transport/delivered-unpacking/operations/${Id.parse(ref.operationKey)}`, { method: "get" }, lifetime));
    lifetime.assertCurrent(); return result.status === "recorded" ? recorded(ref, scope, result.receipt) : { status: "unknown", reference: ref };
  };
  const evidence = { name: "evidence", label: text("授权／撤回依据", "Reason and evidence"), kind: "textarea", required: true, maxLength: 2000 } as const;
  const action = (isRevoke: boolean): ClientAction => ({ id: isRevoke ? revokeId : authorizeId,
    label: isRevoke ? text("撤回本次授权", "Revoke authorization") : text("确认一次开箱授权", "Authorize unpacking"),
    fields: isRevoke ? [evidence] : [{ name: "validUntil", label: text("到期时间（本地 YYYY-MM-DD HH:mm）", "Expiry (local YYYY-MM-DD HH:mm)"), kind: "text", required: true, maxLength: 16 }, evidence],
    async prepare(request, fields, scope, lifetime) {
      requireCustomer(scope, lifetime); const id = Id.parse(request.params.deliveryId), operationId = crypto.randomUUID(), current = await load(id, lifetime);
      let path: string, body: unknown;
      if (isRevoke) {
        const original = revocation.parse(JSON.parse(request.actionBasis ?? "null")), row = current.rows.find(value => value.id === original.id);
        if (original.deliveryId !== id || request.params.revokeId !== original.id || !row || row.revision !== original.revision || !["authorized", "expired"].includes(row.status))
          throw new ClientError("unavailable");
        path = `${base(id)}/${row.id}/revoke`; body = RevokeDeliveredUnpacking.parse({ operationId, expectedRevision: row.revision, evidence: fields.evidence });
      } else {
        const chosen = choice.parse(JSON.parse(request.actionBasis ?? "null")), selected = current.options.find(value => value.box.id === chosen.boxId);
        if (chosen.deliveryId !== id || request.params.boxId !== chosen.boxId || request.params.workerId !== chosen.workerId || chosen.revision !== current.delivery.version
          || !selected || !selected.workers.some(worker => worker.enterpriseId === chosen.workerId)) throw new ClientError("unavailable");
        path = `${base(id)}/authorize`; body = AuthorizeDeliveredUnpacking.parse({ operationId, expectedDeliveryRevision: current.delivery.version,
          box: { id: selected.box.id, version: selected.box.version }, workerEnterpriseId: chosen.workerId, validUntil: validAt(fields.validUntil), evidence: fields.evidence });
      }
      const reference = Object.freeze({ operationKey: operationId, targetId: id, coreId: "multimodal", routeId, actionId: isRevoke ? revokeId : authorizeId });
      let dispatched = false;
      return { reference, async execute(active) {
        requireCustomer(scope, active);
        if (dispatched) return readReceipt(reference, scope, active);
        dispatched = true;
        try {
          const receipt = DeliveredUnpackingReceipt.parse(await http.request(path, { method: "post", body, retryAuthentication: false }, active));
          active.assertCurrent(); return recorded(reference, scope, receipt);
        } catch (error) {
          active.assertCurrent();
          if (error instanceof ClientError && error.code === "denied")
            return { status: "rejected", reference, message: "当前授权或办理依据不符合要求。" };
          return { status: "unknown", reference };
        }
      } };
    }, readReceipt,
  });
  return [{ id: routeId, label: text("签收后开箱", "Unpack after delivery"), actions: [action(false), action(true)], async load(request, scope, lifetime) {
    requireCustomer(scope, lifetime); const id = Id.parse(request.params.deliveryId), value = await load(id, lifetime);
    const original = value.rows.find(row => row.id === request.params.revokeId && ["authorized", "expired"].includes(row.status)), box = value.options.find(item => item.box.id === request.params.boxId),
      worker = box?.workers.find(item => item.enterpriseId === request.params.workerId);
    return { title: "签收后开箱", description: "指定的作业企业须凭本次授权记录实际开箱。开箱不改变签收，也不等于归还。",
      emptyText: "当前原签收没有可办理的箱或授权记录。",
      actionBasis: original ? JSON.stringify({ deliveryId: id, id: original.id, revision: original.revision })
        : box && worker ? JSON.stringify({ deliveryId: id, revision: value.delivery.version, boxId: box.box.id, workerId: worker.enterpriseId }) : undefined,
      availableActionIds: original ? [revokeId] : box && worker ? [authorizeId] : [],
      items: [...(box && worker ? [{ id: "selected", title: `${box.box.registry} ${box.box.identifier} · ${worker.legalName}` }] : []),
        ...value.options.flatMap(item => item.workers.map(enterprise => ({ id: `${item.box.id}:${enterprise.enterpriseId}`, title: `${item.box.registry} ${item.box.identifier} · ${enterprise.legalName}`,
          status: "选择作业方", destination: { routeId, params: { deliveryId: id, boxId: item.box.id, workerId: enterprise.enterpriseId } } }))),
        ...value.rows.map(row => ({ id: row.id, title: `${row.box.registry} ${row.box.identifier} · ${row.workerName}`, status: states[row.status],
          detail: [row.validUntil, row.condition && conditions[row.condition], row.resultEvidence].filter(Boolean).join(" · "),
          ...(["authorized", "expired"].includes(row.status) ? { destination: { routeId, params: { deliveryId: id, revokeId: row.id } } } : {}) })),
        { id: "back", title: "返回原签收", destination: { routeId: "transport-exception", params: { id, kind: "delivery" } } }] };
  } }];
}
