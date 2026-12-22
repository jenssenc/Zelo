/** 公共service-identities与automation的静态接点；joinIn必须复用原事务/租户锁，不能转owner人工身份。 */
import { z } from "zod";
import type { CoreServiceIdentityAuthority, CoreServiceOperationScope, CoreServiceOperationTarget, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import type { ServiceHttpOperation, ServiceIdentityTransaction } from "@rental-os/platform-server/service-identities";
import type { AutomationOutboundHandoff, AutomationEventRetention, AutomationExecutionRetention } from "@rental-os/platform-server/automation";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierCommand, CarrierCommandResult, CarrierQuery, CarrierQueryResult, CarrierReceiptLookup } from "./contracts";
import type { CarrierContext, CarrierOutboundSources } from "./ports";
import { CarrierExchange } from "./exchange";
import { fail } from "./rules";
import type { MultimodalCarrierService } from "./service";
import { appendCarrierEventIn } from "./events";
export const CarrierOriginalQuery = z.object({ connectionId: Id, connectionVersion: Revision, operationId: Id }).strict();
async function joinContextIn<Native>(joinIn: (native: Native, tenantId: string, write: boolean) => Promise<CarrierContext<Native>>,
  native: Native, tenantId: string, write: boolean) {
  const context = await joinIn(native, tenantId, write);
  if (context.native !== native || context.tenantId !== tenantId) fail("denied", "承运商参加者须加入原Native与租户");
  return context;
}
/** OpenAPI沿原service-identities固定路由描述，不注册第二套认证Controller。 */
export const MULTIMODAL_CARRIERS_SERVICE_HTTP = {
  command: { method: "POST", path: "/api/integrations/services/multimodal/carrier.command/v1", body: CarrierCommand, response: CarrierCommandResult },
  query: { method: "POST", path: "/api/integrations/services/multimodal/carrier.query/v1", body: CarrierQuery, response: CarrierQueryResult },
  original: { method: "POST", path: "/api/integrations/services/multimodal/carrier.original/v1", body: CarrierOriginalQuery, response: CarrierReceiptLookup }
} as const;
export function createCarrierServiceParticipants<Native extends ServiceIdentityTransaction>(options: {
  service: MultimodalCarrierService<Native>;
  joinIn(transaction: Native, tenantId: string, write: boolean): Promise<CarrierContext<Native>>;
}): { authority: CoreServiceIdentityAuthority<Native>; operations: ServiceHttpOperation<Native>[] } {
  const { service } = options, exchange = new CarrierExchange(service);
  // 运输原件有独立的 original_receipt 路由，不能借查询租约读取原件专有字段。
  const capabilities = [...service.operations.values()].map(item => item.capability);
  const queryFields = capabilities.filter(cap => cap.kind === "query" && cap.operation !== "logistics.result.read").flatMap(cap => cap.fields);
  const commandFields = capabilities.filter(cap => cap.kind === "command").flatMap(cap => cap.fields);
  const catalog = [
    { id: "carrier.command", version: 1, fields: [...new Set(["connection", "result", ...commandFields])] },
    { id: "carrier.query", version: 1, fields: [...new Set(queryFields)] },
    { id: "carrier.original", version: 1, fields: ["result"] }
  ];
  const registered = (scope: Readonly<CoreServiceOperationScope>) => scope.coreId === "multimodal" && catalog.some(op =>
    op.id === scope.operation && op.version === scope.version && scope.fields.every(field => op.fields.includes(field)));
  const assertCurrent = async (transaction: Native, principal: ServicePrincipal, scope: Readonly<CoreServiceOperationScope>, target: CoreServiceOperationTarget) => {
    if (!registered(scope) || target.coreId !== scope.coreId || target.version !== scope.version
      || target.operation !== scope.operation || !target.objectId || target.fields.some(field => !scope.fields.includes(field)) || scope.objects.mode === "selected" && !scope.objects.ids.includes(target.objectId)) fail("denied", "未登记的承运商服务动作");
    const context = await joinContextIn(options.joinIn, transaction, principal.tenantId, target.purpose === "business" && scope.operation === "carrier.command"), connection = await context.store.carriers.connection(target.objectId!);
    if (!connection || connection.tenantId !== principal.tenantId || connection.serviceIdentityId !== principal.serviceId) return fail("denied", "当前连接不属于服务身份");
    await service.sources.assertServiceIn(context, principal, connection, scope, target);
  };
  const authority: CoreServiceIdentityAuthority<Native> = { coreId: "multimodal", operations: catalog,
    assertGrant: async (transaction, input) => {
      if (!registered(input.scope)) fail("denied", "服务授权不在静态目录");
      await service.sources.assertGrantIn(await joinContextIn(options.joinIn, transaction, input.tenantId, false), input);
    }, assertCurrent };
  const operations: ServiceHttpOperation<Native>[] = [
    { coreId: "multimodal", operation: "carrier.command", version: 1, parse(input) {
      const value = CarrierCommand.parse(input), definition = service.operations.get(`${value.capability.id}:${value.capability.version}`);
      return { target: { objectId: value.connection.id, fields: definition?.capability.fields ?? ["connection"], purpose: "business" }, value };
    }, async invoke(tx, lease, value) { return exchange.commandIn(await joinContextIn(options.joinIn, tx, lease.principal.tenantId, true), lease, value); } },
    { coreId: "multimodal", operation: "carrier.query", version: 1, parse(input) { const value = CarrierQuery.parse(input); return { target: { objectId: value.connection.id, fields: value.fields, purpose: "business" }, value }; },
      async invoke(tx, lease, value) { return exchange.queryIn(await joinContextIn(options.joinIn, tx, lease.principal.tenantId, false), lease, value); } },
    { coreId: "multimodal", operation: "carrier.original", version: 1, parse(input) { const value = CarrierOriginalQuery.parse(input); return { target: { objectId: value.connectionId, fields: ["result"], purpose: "original_receipt" }, value }; },
      async invoke(tx, lease, value) { return exchange.originalIn(await joinContextIn(options.joinIn, tx, lease.principal.tenantId, false), lease, CarrierOriginalQuery.parse(value)); } }
  ];
  return { authority, operations };
}
export function createCarrierEventParticipants<Native extends ServiceIdentityTransaction>(options: {
  joinIn(transaction: Native, tenantId: string, write: boolean): Promise<CarrierContext<Native>>;
  sources: CarrierOutboundSources<Native>; clock?: () => Date;
}): { outbound: AutomationOutboundHandoff<Native>; eventRetention: AutomationEventRetention<Native>; executionRetention: AutomationExecutionRetention<Native> } {
  return {
    outbound: { id: "multimodal-carriers", async append(transaction, event, state) {
      if ("source" in event || event.coreId !== "multimodal") return;
      await appendCarrierEventIn(await joinContextIn(options.joinIn, transaction, event.tenantId, true), event, state, options.sources, options.clock);
    } },
    eventRetention: { id: "multimodal-carriers", async retain(tx, tenantId, eventId) { return (await joinContextIn(options.joinIn, tx, tenantId, false)).store.carriers.retainEvent(eventId); } },
    executionRetention: { id: "multimodal-carriers", async retain(tx, tenantId, executionId) { return (await joinContextIn(options.joinIn, tx, tenantId, false)).store.carriers.retainExecution(executionId); } }
  };
}
