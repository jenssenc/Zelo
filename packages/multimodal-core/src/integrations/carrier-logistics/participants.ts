/** 合并唯一Core服务权威，不注册重复multimodal authority。停用连接只能按原授权读取历史操作。 */
import { z } from "zod";
import type { CoreServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { ServiceHttpOperation } from "@rental-os/platform-server/service-identities";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierQueryResult } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { MultimodalCarrierService } from "../carriers/service";
import { createCarrierServiceParticipants } from "../carriers/participants";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { LogisticsField, LogisticsOriginalQuery, LogisticsResultRequest } from "./contracts";
import type { LogisticsAuthority } from "./authority";
import { createLogisticsOriginalReader } from "./results";
import { assertLogisticsFields } from "./queries";
import { encodeLogisticsOriginal } from "./projections";
import { OutboundOriginal, OutboundOriginalQuery, OutboundPage, OutboundQuery } from "./outbound-contracts";
import { createCarrierOutboundReader } from "./outbound-reads";
import { createCarrierCommandReader } from "./command-reads";
import { OutboundCommandOriginal, OutboundCommandOriginalQuery, OutboundCommandPage, OutboundCommandQuery } from "./command-contracts";
import type { CarrierLogisticsOptions } from "./ports";
export const CarrierLogisticsOriginalRequest = z.object({ connectionId: Id, connectionVersion: Revision,
  fields: LogisticsResultRequest.shape.fields, query: LogisticsOriginalQuery }).strict();
export const CARRIER_LOGISTICS_SERVICE_HTTP = { method: "POST", path: "/api/integrations/services/multimodal/carrier.logistics.original/v1",
  body: CarrierLogisticsOriginalRequest, response: CarrierQueryResult } as const;
export const CarrierOutboundServiceRequest = z.object({ connectionId: Id, connectionVersion: Revision,
  request: z.discriminatedUnion("kind", [z.object({ kind: z.literal("history"), query: OutboundQuery }).strict(), z.object({ kind: z.literal("original"), query: OutboundOriginalQuery }).strict(),
    z.object({ kind: z.literal("command_history"), query: OutboundCommandQuery }).strict(), z.object({ kind: z.literal("command_original"), query: OutboundCommandOriginalQuery }).strict()]) }).strict();
export const CARRIER_LOGISTICS_OUTBOUND_SERVICE_HTTP = { method: "POST", path: "/api/integrations/services/multimodal/carrier.logistics.outbound/v1",
  body: CarrierOutboundServiceRequest, response: z.union([OutboundPage, OutboundOriginal, OutboundCommandPage, OutboundCommandOriginal]) } as const;
export function createCarrierLogisticsParticipants<Native extends CarrierSourceNative>(options: {
  service: MultimodalCarrierService<Native>; authority: LogisticsAuthority<Native>;
  logistics?: CarrierLogisticsOptions<Native>;
  joinIn(native: Native, tenantId: string, write: boolean): Promise<CarrierContext<Native>>;
}) {
  const base = createCarrierServiceParticipants(options), operation = "carrier.logistics.original", read = createLogisticsOriginalReader(options.authority);
  const join = async (native: Native, tenantId: string) => {
    const context = await options.joinIn(native, tenantId, false);
    if (context.native !== native || context.tenantId !== tenantId) return fail("denied", "原结果须加入同一Native"); return context;
  };
  const queryOperations = base.operations.filter(value => value.operation === "carrier.query");
  const outboundOperation = "carrier.logistics.outbound", outbound = options.logistics && createCarrierOutboundReader(options.logistics, options.authority);
  const commands = options.logistics && createCarrierCommandReader(options.logistics, options.authority);
  const authority: CoreServiceIdentityAuthority<Native> = { ...base.authority,
    operations: [...base.authority.operations.filter(value => value.id === "carrier.query"), { id: operation, version: 1, fields: [...LogisticsField.options].filter(field => field !== "window") },
      ...(outbound ? [{ id: outboundOperation, version: 1, fields: ["result"] }] : [])],
    assertGrant: async (tx, input) => [operation, ...(outbound ? [outboundOperation] : [])].includes(input.scope.operation) ? options.service.sources.assertGrantIn(await join(tx, input.tenantId), input) : base.authority.assertGrant(tx, input),
    async assertCurrent(tx, principal, scope, target) {
      if (scope.operation !== operation && !(outbound && scope.operation === outboundOperation)) return base.authority.assertCurrent(tx, principal, scope, target);
      if (target.purpose !== "original_receipt") return fail("denied", "此能力只能观察原动作");
      const context = await join(tx, principal.tenantId), connection = target.objectId && await context.store.carriers.connection(target.objectId);
      if (!connection) return fail("denied", "原连接不可见");
      await options.service.sources.assertServiceIn(context, principal, connection, scope, target);
    }
  };
  const original: ServiceHttpOperation<Native> = { coreId: "multimodal", operation, version: 1,
    parse(input) { const value = CarrierLogisticsOriginalRequest.parse(input); return { value, target: { objectId: value.connectionId, fields: value.fields, purpose: "original_receipt" } }; },
    async invoke(tx, lease, raw) {
      const input = CarrierLogisticsOriginalRequest.parse(raw), context = await join(tx, lease.principal.tenantId), current = await context.store.carriers.connection(input.connectionId),
        saved = await context.store.carriers.version(input.connectionId, input.connectionVersion);
      if (!current || !saved || "source" in lease.scope || lease.scope.coreId !== "multimodal" || lease.scope.version !== 1 || lease.scope.operation !== operation || current.serviceIdentityId !== lease.principal.serviceId || saved.serviceIdentityId !== lease.principal.serviceId
        || current.enterpriseId !== saved.enterpriseId) return fail("denied", "原连接版本不属于当前服务身份");
      await options.service.sources.assertServiceIn(context, lease.principal, current, lease.scope as import("@rental-os/core-contracts/service-identities").CoreServiceOperationScope,
        { coreId: "multimodal", operation, version: 1, objectId: current.id, fields: input.fields, purpose: "original_receipt" });
      const fields = assertLogisticsFields(current, "logistics.result.read", input.fields); assertLogisticsFields(saved, "logistics.result.read", fields);
      await lease.revalidate();
      const result = await read(context, [saved, current], lease.principal.ownerUserId, fields, input.query);
      await lease.revalidate();
      return encodeLogisticsOriginal(result, input.query.anchor, (await serviceClock(tx)).toISOString(), requestFingerprint({ input, current: current.revision, service: lease.principal.serviceId, revision: lease.principal.revision }));
    } };
  const outgoing: ServiceHttpOperation<Native> = { coreId: "multimodal", operation: outboundOperation, version: 1,
    parse(input) { const value = CarrierOutboundServiceRequest.parse(input); return { value, target: { objectId: value.connectionId, fields: ["result"], purpose: "original_receipt" } }; },
    async invoke(tx, lease, raw) {
      if (!outbound || !commands) return fail("denied", "出站只读来源尚未装配");
      const input = CarrierOutboundServiceRequest.parse(raw), context = await join(tx, lease.principal.tenantId), connection = await context.store.carriers.connection(input.connectionId);
      if (!connection || connection.revision !== input.connectionVersion || "source" in lease.scope || lease.scope.coreId !== "multimodal"
        || lease.scope.operation !== outboundOperation || lease.scope.version !== 1 || connection.serviceIdentityId !== lease.principal.serviceId)
        return fail("denied", "当前服务身份或原出站连接已变化");
      await options.service.sources.assertServiceIn(context, lease.principal, connection, lease.scope,
        { coreId: "multimodal", operation: outboundOperation, version: 1, objectId: connection.id, fields: ["result"], purpose: "original_receipt" });
      await lease.revalidate();
      const result = input.request.kind === "history" ? await outbound.pageIn(context, connection, lease.principal.ownerUserId, input.request.query, lease.principal.serviceId)
        : input.request.kind === "original" ? await outbound.originalIn(context, connection, lease.principal.ownerUserId, input.request.query, lease.principal.serviceId)
        : input.request.kind === "command_history" ? await commands.pageIn(context, connection, lease.principal.ownerUserId, input.request.query, lease.principal.serviceId)
        : await commands.originalIn(context, connection, lease.principal.ownerUserId, input.request.query, lease.principal.serviceId);
      await lease.revalidate(); return result;
    } };
  return { authority, operations: [...queryOperations, original, ...(outbound ? [outgoing] : [])] };
}
