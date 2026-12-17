/** 静态运输query贡献，仍沿原service-identities与CarrierExchange。window/result为明确的标量封装字段。 */
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CarrierQueryResult, type CarrierCapability, type CarrierQuery } from "../carriers/contracts";
import type { CarrierDomainOperation, CarrierServiceContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { connectionAuthority, fail } from "../carriers/rules";
import { LOGISTICS_FIELDS, WAYBILL_RESULT_FIELDS, LogisticsField, LogisticsQuery, LogisticsOriginalQuery } from "./contracts";
import type { LogisticsAuthority } from "./authority";
import { createLogisticsReader } from "./reads";
import { createLogisticsOriginalReader } from "./results";
import { encodeLogisticsPage, encodeLogisticsOriginal } from "./projections";
export const CARRIER_LOGISTICS_CAPABILITIES: CarrierCapability[] = [
  // 铁路请车独立使用原父来源，并要求显式批准 booking_id。其他预订仍走原操作结果。
  { operation: "logistics.current.read", version: 1, domain: "execution", kind: "query", fields: LOGISTICS_FIELDS.filter(field => field === "booking_id" || field !== "result" && !WAYBILL_RESULT_FIELDS.some(result => result === field)) },
  { operation: "logistics.history.read", version: 1, domain: "execution", kind: "query", fields: LOGISTICS_FIELDS.filter(field => field === "booking_id" || field !== "result" && !WAYBILL_RESULT_FIELDS.some(result => result === field)) },
  { operation: "logistics.result.read", version: 1, domain: "reconciliation", kind: "query", fields: LOGISTICS_FIELDS.filter(field => field !== "window") }
];
export function assertLogisticsFields(connection: import("../carriers/contracts").CarrierConnection, operation: string, fields: readonly string[]) {
  const definition = CARRIER_LOGISTICS_CAPABILITIES.find(cap => cap.operation === operation), enabled = connection.capabilities.find(cap => cap.operation === operation && cap.version === 1 && cap.kind === "query");
  if (!definition || !enabled || fields.some(field => !definition.fields.includes(field) || !enabled.fields.includes(field)
    || !connectionAuthority(connection, definition.domain, operation, field)) || !fields.includes(operation === "logistics.result.read" ? "result" : "window"))
    return fail("denied", "当前连接未获权此运输能力及准确字段");
  return fields.map(field => LogisticsField.parse(field));
}
export function createLogisticsOperations<Native extends CarrierSourceNative>(authority: LogisticsAuthority<Native>): CarrierDomainOperation<Native>[] {
  const read = createLogisticsReader(authority), original = createLogisticsOriginalReader(authority);
  return CARRIER_LOGISTICS_CAPABILITIES.map((capability, index) => {
    const input = index === 2 ? LogisticsOriginalQuery : LogisticsQuery;
    const factsIn = async (context: CarrierServiceContext<Native>, query: CarrierQuery) => {
      const parsed = input.parse(query.payload), anchor = parsed.anchor;
      if (query.object.type !== (anchor.kind === "sale" ? "order" : "commission") || query.object.id !== anchor.id || query.object.expectedRevision !== anchor.revision)
        return fail("denied", "查询须携准确映射的原销售合同或真实委托");
      const facts = await authority.anchorIn(context, context.currentConnection, anchor); assertConnectionScope(context.connection, facts.scope); return facts;
    };
    const queryIn = async (context: CarrierServiceContext<Native>, query: CarrierQuery) => {
      await factsIn(context, query);
      const fields = assertLogisticsFields(context.currentConnection, capability.operation, query.fields);
      assertLogisticsFields(context.connection, capability.operation, query.fields);
      if (fields.some(field => !context.lease.scope.fields.includes(field))) return fail("denied", "运输字段超出当前服务租约");
      if (index === 2) {
        const payload = LogisticsOriginalQuery.parse(query.payload), result = await original(context, [context.connection, context.currentConnection], context.lease.principal.ownerUserId, fields, payload);
        return encodeLogisticsOriginal(result, payload.anchor, (await serviceClock(context.native)).toISOString(), requestFingerprint({ connection: context.connection.id,
          revision: context.currentConnection.revision, service: context.lease.principal.serviceId, serviceRevision: context.lease.principal.revision, fields, payload }));
      }
      const payload = LogisticsQuery.parse(query.payload);
      if (payload.mode !== (index === 0 ? "current" : "history")) return fail("denied", "查询模式与静态能力不符");
      return encodeLogisticsPage(await read(context, [context.connection, context.currentConnection], context.lease.principal.ownerUserId, fields, payload));
    };
    return { capability, title: ["本方运输当前执行", "本方运输版本与有界增量", "运输原操作结果"][index], input, authority: "platform",
      scopeIn: async (context, query) => (await factsIn(context, query as CarrierQuery)).scope,
      assertCurrentIn: async (context, query) => {
        await factsIn(context, query as CarrierQuery);
        // 与普通读取主体使用同一请求领域；不因查询运单而额外要求计划/交接读权。
        if (index === 2) {
          const { family } = LogisticsOriginalQuery.parse(query.payload), kind = family === "waybills" ? "waybill" : ["handovers", "containers"].includes(family) ? "handover" : "plan";
          await authority.memberIn(context, context.currentConnection.enterpriseId, context.lease.principal.ownerUserId, kind, family);
        } else {
          const payload = LogisticsQuery.parse(query.payload);
          await authority.memberIn(context, context.currentConnection.enterpriseId, context.lease.principal.ownerUserId, payload.kind === "railway_booking" ? "booking" : payload.kind);
        }
      }, queryIn, queryResult: CarrierQueryResult,
      async assertQueryResultIn(context, query, result) {
        const next = await queryIn(context, { ...query, payload: index === 2 ? query.payload : { ...LogisticsQuery.parse(query.payload), cutoffAt: result.cutoffAt } });
        if (requestFingerprint({ ...next, cutoffAt: null }) !== requestFingerprint({ ...result, cutoffAt: null })) return fail("revision_conflict", "原运输范围、版本或水位在释放前变化");
      } } satisfies CarrierDomainOperation<Native>;
  });
}
