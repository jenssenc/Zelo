/** 合成冻结合同查询与本组运输能力的权威目录。只扩静态读取，不伪造服务主体或放行未知能力。 */
import { ServiceOperationScopeSchema, type CoreServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import { createCarrierSources } from "../carrier-sources/source";
import { coversConnection } from "../carrier-sources/identity";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierContext, CarrierSources } from "../carriers/ports";
import type { CarrierConnection } from "../carriers/contracts";
import { capabilityKey, fail, unavailable, validateDefinition } from "../carriers/rules";
import { createLogisticsAuthority } from "./authority";
import { createLogisticsOperations } from "./queries";
import { logisticsRepositoriesIn, type CarrierLogisticsOptions } from "./ports";
export function createCarrierLogisticsSources<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>) {
  const base = createCarrierSources(options), authority = createLogisticsAuthority(options, base), operations = [...base.operations, ...createLogisticsOperations(authority)],
    registry = new Map(operations.map(operation => [capabilityKey(operation.capability), operation]));
  const permissionsIn = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string) => {
    await base.identity.ownerIn(context, connection.enterpriseId, userId);
    if (connection.capabilities.some(cap => cap.operation.startsWith("orders."))) await base.identity.memberIn(context, connection.enterpriseId, userId, "orders:read");
    if (connection.capabilities.some(cap => cap.operation.startsWith("logistics."))) for (const permission of ["plans:read", "waybills:read", "handovers:read"])
      await base.identity.memberIn(context, connection.enterpriseId, userId, permission);
  };
  const selectedIn = async (context: CarrierContext<Native>, connection: CarrierConnection) => {
    const source = await logisticsRepositoriesIn(options, context);
    if (connection.scope.mode === "selected" && !connection.scope.contracts.length && !connection.scope.projects.length && !connection.scope.customers.length) return fail("denied", "选定连接范围为空");
    for (const id of connection.scope.customers) {
      const party = await source.directory.party(connection.enterpriseId, id);
      if (!party || party.tenantId !== context.tenantId || party.enterpriseId !== connection.enterpriseId || party.kind !== "customer" || party.state === "deleted") return fail("denied", "当前连接客户不属于本企业");
    }
    for (const id of connection.scope.contracts) {
      const order = await source.orders.get("order", id);
      if (!order || order.tenantId !== context.tenantId) return fail("denied", "所选原合同不存在或不可见");
      if (order.enterpriseId === connection.enterpriseId) await base.objects.orderIn(context, connection.enterpriseId, id);
      else {
        const page = await source.plans.page(connection.enterpriseId, { kind: "commission", orderId: id, offset: 0, limit: 100 }, "supplier");
        let visible = false;
        for (const row of page.rows) if (row.kind === "commission" && row.value.state !== "draft") {
          await authority.anchorIn(context, connection, { kind: "commission", id: row.value.id, revision: row.value.revision }); visible = true; break;
        }
        if (!visible) return fail("denied", "所选合同缺少本企业真实受托段，不能借项目读取");
      }
    }
    for (const id of connection.scope.projects) {
      const project = await source.orders.project(id);
      if (!project || project.tenantId !== context.tenantId) return fail("denied", "所选原项目不可见");
      if (connection.scope.contracts.length) {
        const contracts = await Promise.all(connection.scope.contracts.map(id => source.orders.get("order", id)));
        if (contracts.some(order => order?.projectScope?.projectId === id)) continue;
      }
      await base.objects.projectIn(context, connection.enterpriseId, id);
    }
  };
  const fieldsIn = (connection: CarrierConnection, scope: CoreServiceOperationScope) => {
    if (!["carrier.query", "carrier.original", "carrier.logistics.original", "carrier.logistics.outbound"].includes(scope.operation)) return unavailable("本阶段只读领域能力");
    const original = scope.operation === "carrier.logistics.original" || scope.operation === "carrier.logistics.outbound";
    const caps = connection.capabilities.filter(cap => cap.kind === "query" && (cap.operation === "logistics.result.read") === original);
    const fields = new Set(caps.flatMap(cap => {
      const registered = registry.get(capabilityKey(cap))?.capability;
      return registered && registered.domain === cap.domain ? cap.fields.filter(field => registered.fields.includes(field)) : [];
    }));
    if (scope.operation === "carrier.original") fields.add("result");
    if (scope.fields.some(field => !fields.has(field))) return fail("denied", "服务身份字段超出已登记原能力");
    if (scope.operation === "carrier.logistics.original" && !scope.fields.includes("result")) return fail("denied", "原结果授权必须保留result语义");
    if (scope.operation === "carrier.logistics.outbound" && (scope.fields.length !== 1 || scope.fields[0] !== "result")) return fail("denied", "出站结果只发布result投影");
  };
  const sources: CarrierSources<Native> = { ...base.sources,
    async assertDraftIn(context, connection) {
      await base.identity.ownerIn(context, connection.enterpriseId, connection.ownerUserId);
      if (connection.scope.customers.length || connection.scope.contracts.length || connection.scope.projects.length) await selectedIn(context, connection);
      if (connection.serviceIdentityId && (await base.identity.identityIn(context, connection.serviceIdentityId)).row.ownerUserId !== connection.ownerUserId) return fail("denied", "原服务身份负责人不符");
    },
    async assertGrantIn(context, input) {
      await base.identity.managerIn(context, input.managerUserId); const scope = ServiceOperationScopeSchema.parse(input.scope);
      if ("source" in scope || scope.coreId !== "multimodal" || scope.version !== 1 || scope.objects.mode !== "selected") return fail("denied", "服务身份须明确授权原连接");
      for (const id of scope.objects.ids) {
        const connection = await context.store.carriers.connection(id);
        if (!connection || connection.tenantId !== context.tenantId || connection.ownerUserId !== input.ownerUserId) return fail("denied", "原连接和责任人不符");
        await base.identity.memberIn(context, connection.enterpriseId, input.managerUserId, "carrier-integrations:manage", true);
        await permissionsIn(context, connection, input.ownerUserId); fieldsIn(connection, scope); await selectedIn(context, connection);
      }
    },
    async assertServiceIn(context, principal, connection, scope, target) {
      if (principal.kind !== "service" || principal.audience !== "service" || principal.tenantId !== context.tenantId || connection.tenantId !== context.tenantId
        || connection.serviceIdentityId !== principal.serviceId || connection.ownerUserId !== principal.ownerUserId || target.coreId !== "multimodal"
        || target.objectId !== connection.id || target.version !== 1 || target.operation !== scope.operation || !coversConnection(scope, connection.id, target.operation, target.fields))
        return fail("denied", "原服务身份、连接或静态授权不符");
      const { row, scopes, now } = await base.identity.identityIn(context, principal.serviceId), expires = Date.parse(principal.expiresAt);
      if (row.revision !== principal.revision || row.ownerUserId !== principal.ownerUserId || !Number.isFinite(expires) || expires <= now.getTime() || expires > row.expiresAt.getTime()
        || !scopes.some(value => !("source" in value) && coversConnection(value, connection.id, target.operation, scope.fields))) return fail("denied", "当前身份、凭据期限或字段已变化");
      await permissionsIn(context, connection, principal.ownerUserId); fieldsIn(connection, scope);
      if (target.purpose === "business" && (connection.state !== "active" || connection.direction !== "inbound")) return fail("denied", "连接未启用本组入站读取");
    },
    async assertConnectionIn(context, connection, purpose) {
      validateDefinition(connection);
      if (connection.tenantId !== context.tenantId) return fail("denied", "连接租户不符");
      if (purpose === "original_receipt") return;
      await permissionsIn(context, connection, connection.ownerUserId);
      if ((await context.store.find(connection.enterpriseId))?.state !== "active") return fail("denied", "原企业未启用");
      if (connection.direction !== "inbound" || connection.target || connection.credentialReference || connection.callbackPolicy) return unavailable("本企业外发目标/签名/作业能力");
      if (!connection.serviceIdentityId) return unavailable("原企业服务身份");
      const { row, scopes } = await base.identity.identityIn(context, connection.serviceIdentityId);
      if (row.ownerUserId !== connection.ownerUserId) return fail("denied", "原身份负责人不符");
      for (const cap of connection.capabilities) {
        const registered = registry.get(capabilityKey(cap));
        if (!registered || cap.kind !== "query" || cap.domain !== registered.capability.domain || cap.fields.some(field => !registered.capability.fields.includes(field))) return unavailable("此原领域能力");
        const operation = cap.operation === "logistics.result.read" ? "carrier.logistics.original" : "carrier.query";
        if (!scopes.some(scope => !("source" in scope) && coversConnection(scope, connection.id, operation, cap.fields))) return fail("denied", "原服务身份未授权准确字段");
      }
      await selectedIn(context, connection);
    },
    async assertMappingIn(context, connection, mapping) {
      if (mapping.objectType !== "commission") return base.sources.assertMappingIn!(context, connection, mapping);
      await authority.memberIn(context, connection.enterpriseId, context.access.userId, "commission");
      await authority.anchorIn(context, connection, { kind: "commission", id: mapping.localId, revision: mapping.localRevision });
    }
  };
  return { ...base, sources, operations, logisticsAuthority: authority };
}
