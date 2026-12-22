import { readMultimodalPlatformFact } from "../../platform-facts";
/** 正式公共身份、MM02成员及原订单范围的实际适配；所有写入仅为原Native限流，业务能力只读。 */
import { ServiceOperationScopeSchema, type CoreServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import { serviceClock, SERVICE_IDENTITY_POLICY } from "@rental-os/platform-server/service-identities";
import { consumeRateLimitBucket, PLATFORM_API_RATE_LIMIT_TABLE } from "@rental-os/platform-server/public-rate-limit";
import { CarrierCatalog, type CarrierConnection } from "../carriers/contracts";
import type { CarrierContext, CarrierSources } from "../carriers/ports";
import { capabilityKey, fail, unavailable, validateDefinition } from "../carriers/rules";
import { createCarrierIdentitySource, coversConnection } from "./identity";
import { createCarrierObjectSource, assertConnectionScope } from "./objects";
import { carrierRepositoriesIn, type CarrierSourceNative, type CarrierSourceOptions } from "./ports";
import { createCarrierReadOperations } from "./queries";
import { createCarrierResultSource } from "./results";
import { readCarrierSwitchingIn } from "./switching";

export function createCarrierSources<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>) {
  const identity = createCarrierIdentitySource(options), objects = createCarrierObjectSource(options), results = createCarrierResultSource(options, identity, objects),
    operations = createCarrierReadOperations(identity, objects, results), registered = new Map(operations.map(value => [capabilityKey(value.capability), value]));
  const selectedIn = async (context: CarrierContext<Native>, connection: CarrierConnection) => {
    const source = await carrierRepositoriesIn(options, context);
    if (connection.scope.mode === "selected" && !connection.scope.customers.length && !connection.scope.projects.length && !connection.scope.contracts.length)
      return fail("denied", "选定范围为空，不能启用业务读取");
    for (const id of connection.scope.customers) {
      const customer = await source.directory.party(connection.enterpriseId, id);
      if (!customer || customer.id !== id || customer.tenantId !== context.tenantId || customer.enterpriseId !== connection.enterpriseId
        || customer.kind !== "customer" || customer.state === "deleted") return fail("denied", "连接客户不属于本企业原目录");
    }
    for (const id of connection.scope.contracts) await objects.orderIn(context, connection.enterpriseId, id);
    for (const id of connection.scope.projects) await objects.projectIn(context, connection.enterpriseId, id);
  };
  const fieldsIn = (connection: CarrierConnection, scope: CoreServiceOperationScope) => {
    if (scope.operation === "carrier.command") return unavailable("原领域service主体写入参加者，本组仅提供受控只读");
    if (scope.operation !== "carrier.query" && scope.operation !== "carrier.original") return fail("denied", "未登记的承运商服务动作");
    const fields = new Set([...(scope.operation === "carrier.original" ? ["result"] : []), ...connection.capabilities.filter(value => value.kind === "query").flatMap(value => {
      const operation = registered.get(capabilityKey(value)); return operation ? value.fields.filter(field => operation.capability.fields.includes(field)) : [];
    })]);
    if (scope.fields.some(field => !fields.has(field))) return fail("denied", "服务授权字段超出当前连接已接能力");
  };
  const sources: CarrierSources<Native> = {
    ...options.external,
    assertOwnerIn: identity.ownerIn,
    async assertDraftIn(context, connection) {
      await identity.ownerIn(context, connection.enterpriseId, connection.ownerUserId);
      if (connection.scope.customers.length) await identity.memberIn(context, connection.enterpriseId, context.access.userId, "parties:read");
      if (connection.scope.contracts.length || connection.scope.projects.length) await identity.memberIn(context, connection.enterpriseId, context.access.userId, "orders:read");
      // 尚未选择业务范围的空草稿允许保存；已填任何对象必须核其真实归属。
      if (connection.scope.customers.length || connection.scope.projects.length || connection.scope.contracts.length) await selectedIn(context, connection);
      if (connection.serviceIdentityId) {
        const { row } = await identity.identityIn(context, connection.serviceIdentityId);
        if (row.ownerUserId !== connection.ownerUserId) fail("denied", "原服务身份负责人不是当前连接责任人");
      }
    },
    async catalogIn(context, enterpriseId) {
      await identity.memberIn(context, enterpriseId, context.access.userId, "carrier-integrations:read");
      // 仅枚举原服务身份ID；每个候选仍交正式行读口/当前账号/本企业成员核定，不读取凭据表。
      const rows = await readMultimodalPlatformFact<Array<{ id: string }>>(context.native, "integrations.carrier_sources.source.1", [context.tenantId]);
      if (rows.length > SERVICE_IDENTITY_POLICY.maxPerTenant) return fail("state_conflict", "原服务身份目录超出正式租户上限");
      const serviceIdentities: { id: string; name: string }[] = [];
      for (const candidate of rows) {
        const { row, scopes } = await identity.identityIn(context, candidate.id);
        if (!(await context.store.members(enterpriseId)).some(member => member.userId === row.ownerUserId && member.active)) continue;
        try { await identity.ownerIn(context, enterpriseId, row.ownerUserId); }
        catch (error) { if (error instanceof Error && "code" in error && error.code === "denied") continue; throw error; }
        if (scopes.some(scope => !("source" in scope) && scope.coreId === "multimodal" && ["carrier.query", "carrier.original", "carrier.logistics.original"].includes(scope.operation))) serviceIdentities.push({ id: row.id, name: row.name });
      }
      return CarrierCatalog.parse({ capabilities: operations.map(value => ({ ...value.capability, title: value.title, available: true })), serviceIdentities,
        targets: [], credentials: [], callbackPolicies: [] });
    },
    async assertGrantIn(context, input) {
      await identity.managerIn(context, input.managerUserId);
      const scope = ServiceOperationScopeSchema.parse(input.scope);
      if ("source" in scope || scope.coreId !== "multimodal" || scope.version !== 1 || scope.objects.mode !== "selected") return fail("denied", "承运商身份须明确选定原连接");
      for (const id of scope.objects.ids) {
        const connection = await context.store.carriers.connection(id);
        if (!connection || connection.tenantId !== context.tenantId || connection.ownerUserId !== input.ownerUserId) return fail("denied", "所选原连接及责任人不符");
        await identity.memberIn(context, connection.enterpriseId, input.managerUserId, "carrier-integrations:manage", true);
        await identity.ownerIn(context, connection.enterpriseId, input.ownerUserId);
        await identity.memberIn(context, connection.enterpriseId, input.ownerUserId, "orders:read");
        fieldsIn(connection, scope); await selectedIn(context, connection);
      }
    },
    async assertServiceIn(context, principal, connection, scope, target) {
      if (principal.kind !== "service" || principal.audience !== "service" || principal.tenantId !== context.tenantId || connection.tenantId !== context.tenantId
        || connection.serviceIdentityId !== principal.serviceId || principal.ownerUserId !== connection.ownerUserId || target.objectId !== connection.id
        || target.coreId !== "multimodal" || target.operation !== scope.operation || target.version !== 1 || !coversConnection(scope, connection.id, target.operation, target.fields))
        return fail("denied", "当前服务身份、连接或静态范围不符");
      const { row, scopes, now } = await identity.identityIn(context, principal.serviceId), expiresAt = Date.parse(principal.expiresAt);
      // 公共租约到期取身份与凭据的较早者，不能要求等于身份到期而拒绝正常短凭据。
      if (row.revision !== principal.revision || row.ownerUserId !== principal.ownerUserId || !Number.isFinite(expiresAt) || expiresAt <= now.getTime() || expiresAt > row.expiresAt.getTime()
        || !scopes.some(value => !("source" in value) && coversConnection(value, connection.id, target.operation, scope.fields))) return fail("denied", "原服务身份版本或字段授权已变化");
      await identity.ownerIn(context, connection.enterpriseId, principal.ownerUserId);
      await identity.memberIn(context, connection.enterpriseId, principal.ownerUserId, "orders:read");
      fieldsIn(connection, scope);
      if (target.purpose === "business" && (connection.state !== "active" || connection.direction !== "inbound")) return fail("denied", "当前连接未启用本组入站只读能力");
      // 原结果不要求旧对象再次满足新增业务资格；当前租约和原对象读权仍逐次核验。
    },
    async assertConnectionIn(context, connection, purpose) {
      validateDefinition(connection);
      if (connection.tenantId !== context.tenantId) return fail("denied", "连接租户不符");
      if (purpose === "original_receipt") return;
      await identity.ownerIn(context, connection.enterpriseId, connection.ownerUserId);
      await identity.memberIn(context, connection.enterpriseId, connection.ownerUserId, "orders:read");
      const enterprise = await context.store.find(connection.enterpriseId);
      if (enterprise?.state !== "active") return fail("denied", "原企业未启用业务读取");
      if (connection.direction !== "inbound" || connection.target || connection.credentialReference || connection.callbackPolicy) return unavailable("本企业静态厂商目标/凭据/回调策略；本组使用原service凭据入口");
      if (!connection.serviceIdentityId) return unavailable("原服务身份");
      const { row, scopes } = await identity.identityIn(context, connection.serviceIdentityId);
      if (row.ownerUserId !== connection.ownerUserId) return fail("denied", "原服务身份责任人不符");
      for (const cap of connection.capabilities) {
        const operation = registered.get(capabilityKey(cap));
        if (!operation || cap.kind !== "query" || cap.domain !== operation.capability.domain || cap.fields.some(field => !operation.capability.fields.includes(field))) return unavailable("此原领域能力");
        if (!scopes.some(scope => !("source" in scope) && coversConnection(scope, connection.id, "carrier.query", cap.fields))) return fail("denied", "原服务身份未授权准确连接及字段");
      }
      await selectedIn(context, connection);
    },
    async assertEnvelopeIn(context, input) {
      if ("operationId" in input) return unavailable("原领域写入及回调安全策略");
      if (context.connection.callbackPolicy !== null) return unavailable("原回调策略");
      const now = await serviceClock(context.native);
      // 回调桥直接执行公共限流原SQL在已打开Native，无根事务或新计数账。
      const count = await consumeRateLimitBucket({ $transaction: work => work(context.native) }, { code: "multimodal_carrier", windowSeconds: 60 },
        `${context.tenantId}:${context.connection.id}`, now.getTime(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
      if (count > context.connection.perMinute) fail("state_conflict", "当前连接已达到原公共限流额度");
    },
    async assertMappingIn(context, connection, mapping) {
      await identity.memberIn(context, connection.enterpriseId, context.access.userId, "orders:read");
      if (mapping.objectType === "order") assertConnectionScope(connection, (await objects.orderIn(context, connection.enterpriseId, mapping.localId, mapping.localRevision)).scope);
      else if (mapping.objectType === "project") {
        const facts = await objects.projectIn(context, connection.enterpriseId, mapping.localId, mapping.localRevision);
        if (!facts.contracts.some(value => { try { assertConnectionScope(connection, value.scope); return true; } catch { return false; } })) return fail("denied", "此项目没有当前连接范围内的本方合同");
      } else return unavailable("此原对象类型的映射权威");
    },
    async assertManualAuthorityIn(context, connection) {
      await identity.memberIn(context, connection.enterpriseId, context.access.userId, "carrier-integrations:operate", true);
      for (const cap of connection.capabilities) if (!registered.has(capabilityKey(cap)) || cap.kind !== "query") return unavailable("此领域人工主办管理权威");
      const { member } = await identity.memberIn(context, connection.enterpriseId, context.access.userId, "orders:manage");
      if (!["administrator", "business"].includes(member.role)) return fail("denied", "当前成员没有原合同经营岗位");
    },
    switchingIn: (context, connection) => readCarrierSwitchingIn(context, connection, async (originalContext, originalConnection, inbox, receipt) => {
      const facts = await results.ordersIn(originalContext, originalConnection, inbox.operationId);
      if (receipt.actor.kind !== "service" || receipt.actor.id !== originalConnection.serviceIdentityId || facts.stored.actorId !== receipt.actor.id)
        return fail("denied", "原领域收据服务主体与持久收件不符");
      return { operationId: inbox.operationId, action: facts.receipt.action, records: facts.references, recordedAt: facts.at };
    }),
    readBusinessResultIn: results.readBusinessResultIn
  };
  return { sources, operations, identity, objects, results };
}
