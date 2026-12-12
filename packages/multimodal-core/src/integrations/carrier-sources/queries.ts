/** 第一组静态只读能力：准确合同、该合同项目摘要和原动作结果。不调用operator入口或构造替身。 */
import { z } from "zod";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierQueryResult, type CarrierCapability, type CarrierQuery } from "../carriers/contracts";
import type { CarrierDomainOperation, CarrierServiceContext } from "../carriers/ports";
import { connectionAuthority, fail } from "../carriers/rules";
import type { CarrierIdentitySource } from "./identity";
import { assertConnectionScope, type CarrierObjectSource } from "./objects";
import type { CarrierSourceNative } from "./ports";
import type { CarrierResultSource } from "./results";

const empty = z.object({}).strict(), projectInput = z.object({ contractId: Id, contractRevision: Revision }).strict(), resultInput = z.object({ operationId: Id }).strict();
/** 静态服务HTTP说明与原查询共用输入，不能把通用信封的unknown载荷发布成任意业务命令。 */
export const CARRIER_READ_INPUT_SCHEMAS = Object.freeze({
  "orders.contract.read": empty, "orders.project.read": projectInput, "orders.result.read": resultInput
});
export const CARRIER_READ_CAPABILITIES = [
  { operation: "orders.contract.read", version: 1, domain: "contracts", kind: "query", fields: ["number", "state", "kind", "customer_id", "project_id", "mode", "scope_id", "scope_revision", "currency", "accepted_at", "updated_at"] },
  { operation: "orders.project.read", version: 1, domain: "contracts", kind: "query", fields: ["number", "state", "mode", "configuration_revision", "scope_id", "scope_revision", "service_title", "updated_at"] },
  { operation: "orders.result.read", version: 1, domain: "contracts", kind: "query", fields: ["operation_id", "action", "state", "record_revision", "record_id", "record_type", "recorded_at"] }
] as const;
export function createCarrierReadOperations<Native extends CarrierSourceNative>(identity: CarrierIdentitySource<Native>, objects: CarrierObjectSource<Native>, results: CarrierResultSource<Native>): CarrierDomainOperation<Native>[] {
  return CARRIER_READ_CAPABILITIES.map((definition, index) => {
    const capability: CarrierCapability = { ...definition, fields: [...definition.fields] }, input = CARRIER_READ_INPUT_SCHEMAS[definition.operation];
    const factsIn = async (context: CarrierServiceContext<Native>, raw: CarrierQuery) => {
      const parsed = input.parse(raw.payload);
      if (raw.capability.id !== capability.operation || raw.capability.version !== 1 || raw.object.id === null || raw.object.expectedRevision === null
        || raw.object.type !== (index === 1 ? "project" : "order")) return fail("denied", "须读取准确映射的原合同或项目");
      const anchor = index === 1 ? projectInput.parse(parsed) : null;
      const facts = await objects.orderIn(context, context.connection.enterpriseId, anchor?.contractId ?? raw.object.id, anchor?.contractRevision ?? raw.object.expectedRevision);
      if (index === 1 && (facts.project?.id !== raw.object.id || facts.project.revision !== raw.object.expectedRevision)) return fail("revision_conflict", "原合同与项目版本不一致");
      for (const connection of [context.connection, context.currentConnection]) assertConnectionScope(connection, facts.scope);
      return facts;
    };
    const authorize = async (context: CarrierServiceContext<Native>, raw: CarrierQuery) => {
      await identity.memberIn(context, context.connection.enterpriseId, context.lease.principal.ownerUserId, "orders:read");
      for (const connection of [context.connection, context.currentConnection]) {
        const cap = connection.capabilities.find(value => value.operation === capability.operation && value.version === 1 && value.kind === "query");
        if (!cap || raw.fields.some(field => !cap.fields.includes(field) || !capability.fields.includes(field)
          || !context.lease.scope.fields.includes(field) || !connectionAuthority(connection, "contracts", capability.operation, field))) return fail("denied", "原查询字段未获当前双方范围授权");
      }
      return factsIn(context, raw);
    };
    const queryIn = async (context: CarrierServiceContext<Native>, query: CarrierQuery) => {
      const facts = await authorize(context, query), now = await serviceClock(context.native);
      let records: { type: string; id: string; revision: number; values: Record<string, string | number | boolean | null> }[];
      const pick = (values: Record<string, string | number | boolean | null>) => Object.fromEntries(query.fields.map(field => {
        if (!Object.hasOwn(values, field)) return fail("denied", "字段不属于原查询投影"); return [field, values[field]];
      }));
      if (index === 2) {
        const saved = await results.ordersIn(context, context.connection, resultInput.parse(query.payload).operationId, facts.order.id);
        for (const connection of [context.connection, context.currentConnection]) if (connection.historyFrom && Date.parse(saved.at) < Date.parse(connection.historyFrom))
          return fail("denied", "原结果早于当前获准历史起点");
        records = saved.references.map(record => ({ type: record.type, id: record.id, revision: record.revision, values: pick({ operation_id: saved.receipt.operationId,
          action: saved.receipt.action, state: record.state, record_revision: record.revision, record_id: record.id, record_type: record.type, recorded_at: saved.at }) }));
      } else if (index === 1) {
        const project = facts.project!;
        records = [{ type: "project", id: project.id, revision: project.revision, values: pick({ number: project.number, state: project.state, mode: project.mode,
          configuration_revision: project.configurationRevision, scope_id: facts.order.projectScope!.scopeId, scope_revision: facts.order.projectScope!.scopeRevision,
          service_title: facts.order.projectScope!.service.title, updated_at: project.updatedAt }) }];
      } else {
        const order = facts.order;
        records = [{ type: "order", id: order.id, revision: order.revision, values: pick({ number: order.internalNumber, state: order.state, kind: order.kind,
          customer_id: order.customerId, project_id: facts.scope.projectId, mode: facts.scope.transactionMode, scope_id: facts.scope.serviceScopeId,
          scope_revision: order.projectScope?.scopeRevision ?? null, currency: order.currency, accepted_at: order.acceptedAt, updated_at: order.updatedAt }) }];
      }
      return CarrierQueryResult.parse({ records, total: records.length, cursor: null, cutoffAt: now.toISOString(), scopeDigest: requestFingerprint({ scope: facts.scope,
        connection: { id: context.connection.id, revision: context.connection.revision }, current: context.currentConnection.revision, service: context.lease.principal.serviceId,
        serviceRevision: context.lease.principal.revision, fields: query.fields, payload: query.payload }) });
    };
    return { capability, title: ["本企业合同摘要", "本方合同项目及服务范围", "本企业原合同办理结果"][index], input, authority: "platform" as const,
      async scopeIn(context, raw) { return (await factsIn(context, raw as CarrierQuery)).scope; },
      async assertCurrentIn(context, raw) { await authorize(context, raw as CarrierQuery); },
      queryIn, queryResult: CarrierQueryResult,
      async assertQueryResultIn(context, query, result) {
        const current = await queryIn(context, query);
        if (requestFingerprint({ ...current, cutoffAt: null }) !== requestFingerprint({ ...result, cutoffAt: null })) fail("revision_conflict", "原对象、范围或结果在释放前已变化");
      }
    };
  });
}
