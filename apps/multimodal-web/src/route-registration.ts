/** 官网装配边界的有限名称映射；不新建Runtime、认证或业务路由，原动作及收据仍由原端口处理。 */
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientDestination, type ClientOperationReference,
  type ClientOperationResult, type ClientOperationStore } from "@rental-os/platform-client-contracts";

// 不同入口可处理同一原对象。只比较端口产生的定位，不解析定位授予任何业务权限。
function originalGroup(value: ClientOperationReference) {
  if (/^(?:multimodal\.)?customer-communications-support-(reply|close|reopen)$/u.test(value.routeId)
    && ["reply", "close", "reopen"].includes(value.actionId)) return "support";
  switch (value.actionId) {
    case "confirm-statement": case "dispute-statement": case "decide-statement-lines": return "statement";
    case "request-quote-negotiation": case "accept-quote": return "quote";
    case "authorize-project-coordinator": case "revoke-project-coordinator": return "coordination";
    case "submit-demand": case "withdraw-demand": case "save-demand-lines": case "save-demand-addresses": return "demand";
    case "save-recurring-template": case "activate-recurring-template": case "pause-recurring-template":
    case "end-recurring-template": case "generate-recurring-drafts": return "template";
  }
}

/** 旧业务端口保留原路由/原收据；仅在唯一官网装配边界满足公共Runtime的Core命名空间。 */
export function namespaceMultimodalWebsite(contribution: ClientContribution, access: ClientAccessPort, operations: ClientOperationStore) {
  if (contribution.coreId !== "multimodal" || contribution.audience !== "client") throw new ClientError("unavailable");
  const names = new Map(contribution.routes.map(route => [route.id, route.id.startsWith("multimodal.") ? route.id : `multimodal.${route.id}`]));
  const originals = new Map([...names].map(([original, name]) => [name, original]));
  const routeId = (id: string, outward: boolean) => {
    const value = (outward ? names : originals).get(id); if (!value) throw new ClientError("route_missing"); return value;
  };
  const reference = (value: ClientOperationReference, outward: boolean): ClientOperationReference => {
    if (value.coreId !== contribution.coreId) throw new ClientError("denied");
    return { ...value, routeId: routeId(value.routeId, outward) };
  };
  const result = (value: ClientOperationResult): ClientOperationResult => ({ ...value, reference: reference(value.reference, true) });
  const destination = (value: ClientDestination): ClientDestination => ({ ...value, routeId: routeId(value.routeId, true) });
  return {
    contribution: { ...contribution, routes: contribution.routes.map(route => ({ ...route, id: routeId(route.id, true),
      async load(...args: Parameters<typeof route.load>) { const page = await route.load(...args);
        return { ...page, items: page.items.map(item => ({ ...item, ...(item.destination ? { destination: destination(item.destination) } : {}) })) }; },
      actions: route.actions?.map(action => ({ ...action,
        async prepare(...args: Parameters<typeof action.prepare>) { const prepared = await action.prepare(...args);
          return { reference: reference(prepared.reference, true), execute: async (life: Parameters<typeof prepared.execute>[0]) => result(await prepared.execute(life)) }; },
        async readReceipt(value: ClientOperationReference, ...args: [Parameters<typeof action.readReceipt>[1], Parameters<typeof action.readReceipt>[2]]) {
          return result(await action.readReceipt(reference(value, false), ...args)); }
      })) })), ...(contribution.scan ? { scan: async (...args: Parameters<NonNullable<ClientContribution["scan"]>>) => {
        const value = await contribution.scan!(...args); return value && destination(value); } } : {}) } satisfies ClientContribution,
    access: { async authorize(request, life) {
      life.assertCurrent();
      const originalRoute = routeId(request.routeId, false), originalRequest = { ...request, routeId: originalRoute,
        ...(request.reference ? { reference: reference(request.reference, false) } : {}) };
      if (request.purpose === "original_receipt" && !request.actionId && !request.reference) {
        // 公共pending只携路由；每个原定位仍须交所属业务的原收据准入，不能凭本地缓存授予恢复权。
        const retained = (await operations.read(request.scope)).filter(value => value.coreId === contribution.coreId
          && (value.routeId === originalRoute || value.routeId === request.routeId));
        life.assertCurrent();
        if (!retained.length) return { status: "unavailable" };
        for (const value of retained) {
          const original = value.routeId === originalRoute ? value : reference(value, false);
          const decision = await access.authorize({ ...originalRequest, actionId: original.actionId, reference: original }, life);
          life.assertCurrent();
          if (decision.status !== "allowed") return decision;
        }
        return { status: "allowed" };
      }
      const decision = await access.authorize(originalRequest, life); life.assertCurrent(); return decision;
    } } satisfies ClientAccessPort,
    operations: {
      async read(scope) { const values = await operations.read(scope); return values.map(value => {
        if (value.coreId !== contribution.coreId || originals.has(value.routeId)) return value;
        return names.has(value.routeId) ? reference(value, true) : value;
      }); },
      async save(scope, value) {
        const original = reference(value, false), group = originalGroup(original);
        // 公共 pending 已核当前路由。持久化前再查跨页的相反决定，原号读取和移除不受此限制。
        if (group && (await operations.read(scope)).some(prior => prior.coreId === original.coreId
          && prior.operationKey !== original.operationKey && prior.targetId === original.targetId && originalGroup(prior) === group))
          throw new ClientError("operation_pending");
        await operations.save(scope, original);
      },
      async remove(scope, value) {
        const original = reference(value, false), stored = (await operations.read(scope)).find(candidate => candidate.coreId === value.coreId
          && candidate.operationKey === value.operationKey && candidate.actionId === value.actionId && candidate.targetId === value.targetId
          && (candidate.routeId === original.routeId || candidate.routeId === value.routeId));
        await operations.remove(scope, stored ?? original);
      }
    } satisfies ClientOperationStore
  };
}
