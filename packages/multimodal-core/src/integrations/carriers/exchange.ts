/** 服务身份调用参加同一Native和原业务收据；入站去重只关联原操作，不缓存或重做业务事实。 */
import { randomUUID } from "node:crypto";
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { CarrierBusinessOutcome, CarrierCommand, CarrierConflict, CarrierInbox, CarrierMapping, CarrierQuery, CarrierQueryResult, CarrierReceipt, type CarrierConnection } from "./contracts";
import type { CarrierContext, CarrierServiceContext } from "./ports";
import { MultimodalCarrierService, publicCarrierReceipt } from "./service";
import { capabilityKey, commandDigest, connectionAuthority, fail, unavailable } from "./rules";
import { assertCarrierDomainScopeIn, assertCarrierOutcomeFields } from "./domain";
export class CarrierExchange<Native> {
  constructor(readonly service: MultimodalCarrierService<Native>) {}
  async context(context: CarrierContext<Native>, lease: ServiceIdentityLease, id: string, version: number, purpose: "business" | "original_receipt") {
    const { principal, scope } = lease;
    if (principal.kind !== "service" || principal.audience !== "service" || principal.tenantId !== context.tenantId || "source" in scope || scope.coreId !== "multimodal") return fail("denied", "须沿原服务身份租约调用");
    const current = await context.store.carriers.connection(id), original = await context.store.carriers.version(id, version);
    if (!current || !original || current.tenantId !== context.tenantId || original.tenantId !== context.tenantId || current.enterpriseId !== original.enterpriseId
      || original.serviceIdentityId !== principal.serviceId || purpose === "business" && current.ownerUserId !== principal.ownerUserId || current.serviceIdentityId !== principal.serviceId) return fail("denied", "连接与当前服务身份不符");
    if (purpose === "business" && (current.state !== "active" || current.revision !== version || current.direction === "outbound")) fail("state_conflict", "连接未启用入站或版本已变化");
    if (purpose === "business") {
      const enterprise = await context.store.find(current.enterpriseId);
      if (!enterprise || enterprise.tenantId !== context.tenantId || enterprise.state !== "active") fail("denied", "当前企业未启用业务交换");
      await this.service.sources.assertOwnerIn(context, current.enterpriseId, current.ownerUserId);
    }
    if (scope.objects.mode === "selected" && !scope.objects.ids.includes(id)) fail("denied", "服务身份未授权当前连接");
    const target = { coreId: "multimodal", operation: scope.operation, version: scope.version, objectId: id, fields: scope.fields, purpose };
    await this.service.sources.assertServiceIn(context, principal, current, scope, target);
    if (!this.service.sources.assertConnectionIn) return unavailable("原连接复权");
    await this.service.sources.assertConnectionIn(context, purpose === "business" ? current : original, purpose);
    await lease.revalidate(); return { ...context, lease, currentConnection: current, connection: purpose === "business" ? current : original } satisfies CarrierServiceContext<Native>;
  }
  private operation(connection: CarrierConnection, input: CarrierCommand | CarrierQuery, kind: "command" | "query") {
    const enabled = connection.capabilities.find(cap => cap.operation === input.capability.id && cap.version === input.capability.version && cap.kind === kind), operation = enabled && this.service.operations.get(capabilityKey(enabled));
    if (!enabled || !operation || operation.capability.kind !== kind || operation.capability.domain !== enabled.domain) return unavailable("当前连接的原领域能力");
    if (input.mappingVersion !== connection.mappingVersion) fail("revision_conflict", "原映射版本已变化");
    if (kind === "command" && operation.capability.fields.some(field => !enabled.fields.includes(field))) fail("denied", "原动作所需字段未授权");
    return operation;
  }
  private async mappingIssue(context: CarrierServiceContext<Native>, input: CarrierCommand | CarrierQuery) {
    const mapping = await context.store.carriers.external(context.connection.id, input.mappingVersion, input.object.type, input.object.externalId);
    if (input.object.id === null) {
      if (mapping || input.object.expectedRevision !== null) return "object-mapping-conflict";
      if (await context.store.carriers.creation(context.connection.id, input.mappingVersion, input.object.type, input.object.externalId)) return "original-creation-unresolved";
    } else if (!mapping || mapping.state !== "active" || mapping.localId !== input.object.id || input.object.expectedRevision === null) return "object-mapping-conflict";
    return null;
  }
  async commandIn(original: CarrierContext<Native>, lease: ServiceIdentityLease, input: unknown) {
    if (lease.scope.operation !== "carrier.command" || lease.scope.version !== 1) fail("denied", "当前租约不是承运商命令权限");
    const command = CarrierCommand.parse(input);
    let context = await this.context(original, lease, command.connection.id, command.connection.version, "original_receipt");
    if (commandDigest(command) !== command.requestDigest || command.source.system !== context.connection.sourceSystem) fail("state_conflict", "原请求摘要或来源系统不符");
    const operation = this.operation(context.connection, command, "command"), parsed = operation.input.parse(command.payload);
    if (!operation.invokeIn || !operation.readOriginalIn || !operation.assertRecordedIn || !operation.scopeIn || !operation.responsibility) return unavailable("原领域执行、范围、动作责任及原结果参加者");
    if (operation.capability.fields.some(field => !lease.scope.fields.includes(field))) fail("denied", "当前服务身份字段范围不足");
    const previous = await context.store.carriers.inboxKey(context.connection.id, command.operationId, command.externalRequestId, command.cause.eventId);
    if (previous.length === 1 && previous[0].operationId === command.operationId && previous[0].externalRequestId === command.externalRequestId && previous[0].digest === command.requestDigest)
      return this.originalIn(original, lease, { connectionId: command.connection.id, connectionVersion: command.connection.version, operationId: command.operationId });
    // 去重恢复不重复跑领域新动作的状态门槛；不同内容或新请求才复核当前业务权限。
    context = await this.context(original, lease, command.connection.id, command.connection.version, "business");
    await this.service.sources.assertEnvelopeIn(context, command);
    if (command.cause.systems.at(-1) !== command.source.system) fail("state_conflict", "因果链须保留当前来源系统");
    await assertCarrierDomainScopeIn(context, operation, command, "business");
    if (previous.length) {
      if (!this.service.sources.conflictIn) return unavailable("原MM20外部键冲突待办参加者");
      await this.service.sources.conflictIn(context, { command, original: previous, code: "external-key-conflict" });
      await lease.revalidate(); return CarrierConflict.parse({ status: "conflict", technical: "recorded", operationId: command.operationId, connectionId: command.connection.id, code: "external-key-conflict", next: "manual_review" });
    }
    const existing = await context.store.carriers.operation(command.operationId);
    if (existing.status !== "absent") {
      if (!this.service.sources.conflictIn) return unavailable("原MM20操作号冲突待办参加者");
      await this.service.sources.conflictIn(context, { command, original: [], code: "external-key-conflict" }); await lease.revalidate();
      return CarrierConflict.parse({ status: "conflict", technical: "recorded", operationId: command.operationId, connectionId: command.connection.id, code: "external-key-conflict", next: "manual_review" });
    }
    const loop = command.cause.systems.includes("multimodal-platform") || new Set(command.cause.systems).size !== command.cause.systems.length;
    const last = await context.store.carriers.sequence(context.connection.id, command.object.type, command.object.externalId), gap = command.cause.sequence !== null && command.cause.sequence !== (last ?? 0) + 1;
    const authorityConflict = operation.capability.fields.some(field => {
      const rule = connectionAuthority(context.connection, operation.capability.domain, operation.capability.operation, field);
      return !rule || rule.authority !== operation.authority || rule[operation.responsibility!.kind] !== operation.responsibility!.side;
    });
    const reason = loop ? "source-loop" : gap ? "source-sequence-conflict" : authorityConflict ? "field-authority-conflict" : await this.mappingIssue(context, command), now = this.service.clock().toISOString();
    const inbox = CarrierInbox.parse({ id: randomUUID(), tenantId: context.tenantId, enterpriseId: context.connection.enterpriseId, connectionId: context.connection.id,
      connectionRevision: context.connection.revision, mappingVersion: command.mappingVersion, operationId: command.operationId, externalRequestId: command.externalRequestId,
      traceId: command.traceId, digest: command.requestDigest, object: command.object, capability: command.capability, source: command.source, cause: command.cause,
      disposition: loop ? "loop_suppressed" : reason ? "needs_review" : "applied", reason, receivedAt: now });
    if (reason) {
      if (!this.service.sources.discrepancyIn) return unavailable("原MM20差异待办参加者");
      await this.service.sources.discrepancyIn(context, { inbox, code: reason });
      const outcome = CarrierBusinessOutcome.parse({ state: "needs_review", originalOperationId: command.operationId, originalReference: null, records: [], acceptedAt: null, completedAt: null, code: reason, fields: [], next: "manual_review" });
      return this.record(context, command, inbox, outcome, false);
    }
    const outcome = CarrierBusinessOutcome.parse(await operation.invokeIn(context, command, parsed));
    if (outcome.originalOperationId !== command.operationId) fail("operation_conflict", "领域结果未使用原操作号");
    assertCarrierOutcomeFields(context, operation, outcome);
    await operation.assertRecordedIn(context, outcome);
    if (command.object.id === null && ["accepted", "completed"].includes(outcome.state)) {
      if (!operation.createdObjectIn) return unavailable("原领域创建对象绑定参加者");
      const object = await operation.createdObjectIn(context, command, outcome);
      if (object.type !== command.object.type || !outcome.records.some(record => record.type === object.type && record.id === object.id && record.revision === object.revision)) fail("state_conflict", "原领域创建依据与绑定对象不符");
      if (await context.store.carriers.local(context.connection.id, command.mappingVersion, object.type, object.id)) fail("state_conflict", "原创建对象已有外部绑定");
      await context.store.carriers.saveMapping(CarrierMapping.parse({ id: randomUUID(), tenantId: context.tenantId, enterpriseId: context.connection.enterpriseId, connectionId: context.connection.id,
        mappingVersion: command.mappingVersion, objectType: object.type, externalId: command.object.externalId, localId: object.id, localRevision: object.revision, revision: 1, state: "active",
        evidence: command.source.evidence, createdAt: now, updatedAt: now, createdBy: lease.principal.serviceId, updatedBy: lease.principal.serviceId }), 0);
    }
    return this.record(context, command, inbox, outcome, true);
  }
  private async record(context: CarrierServiceContext<Native>, command: CarrierCommand, inbox: CarrierInbox, business: CarrierBusinessOutcome, join: boolean) {
    const receipt = CarrierReceipt.parse({ operationId: command.operationId, tenantId: context.tenantId, enterpriseId: context.connection.enterpriseId,
      connectionId: context.connection.id, connectionRevision: context.connection.revision, action: "carrier_command", technical: "recorded", receivedAt: inbox.receivedAt,
      externalRequestId: command.externalRequestId, digest: command.requestDigest, business, record: { kind: "inbox", id: inbox.id, revision: 1, state: inbox.disposition } });
    await context.store.carriers.saveReceipt({ ...receipt, actor: { kind: "service", id: context.lease.principal.serviceId, credentialId: context.lease.principal.credentialId }, fingerprint: command.requestDigest }, join);
    await context.store.carriers.appendInbox(inbox);
    await context.lease.revalidate(); return { status: "recorded" as const, receipt };
  }
  async queryIn(original: CarrierContext<Native>, lease: ServiceIdentityLease, input: unknown) {
    if (lease.scope.operation !== "carrier.query" || lease.scope.version !== 1) fail("denied", "当前租约不是承运商查询权限");
    const query = CarrierQuery.parse(input), context = await this.context(original, lease, query.connection.id, query.connection.version, "business"), operation = this.operation(context.connection, query, "query");
    await this.service.sources.assertEnvelopeIn(context, query);
    if (!operation.queryIn || !operation.queryResult || !operation.assertQueryResultIn) return unavailable("原领域查询、输出schema及返回对象复权");
    const allowed = context.connection.capabilities.find(cap => cap.operation === query.capability.id && cap.version === query.capability.version)!;
    if (query.fields.some(field => !operation.capability.fields.includes(field) || !lease.scope.fields.includes(field) || !allowed.fields.includes(field))) fail("denied", "字段不在当前放行范围");
    if (await this.mappingIssue(context, query)) fail("state_conflict", "须先核对准确的原对象映射"); await assertCarrierDomainScopeIn(context, operation, query, "business");
    const result = CarrierQueryResult.parse(operation.queryResult.parse(await operation.queryIn(context, query, operation.input.parse(query.payload))));
    if (result.records.some(row => Object.keys(row.values).some(field => !query.fields.includes(field)))) fail("denied", "原查询返回了未授权字段");
    await operation.assertQueryResultIn(context, query, result); await context.lease.revalidate(); return result;
  }
  async originalIn(original: CarrierContext<Native>, lease: ServiceIdentityLease, input: { connectionId: string; connectionVersion: number; operationId: string }) {
    if (!["carrier.original", "carrier.command"].includes(lease.scope.operation) || lease.scope.version !== 1) fail("denied", "当前租约不能读取此原结果");
    const context = await this.context(original, lease, input.connectionId, input.connectionVersion, "original_receipt"), saved = await context.store.carriers.operation(input.operationId);
    if (saved.status !== "recorded") return { status: "unavailable" as const };
    const receipt = saved.receipt;
    if (receipt.tenantId !== context.tenantId || receipt.enterpriseId !== context.connection.enterpriseId || receipt.action !== "carrier_command"
      || receipt.connectionId !== input.connectionId || receipt.connectionRevision !== input.connectionVersion || receipt.actor.kind !== "service" || receipt.actor.id !== lease.principal.serviceId) fail("denied", "原结果不属于此服务连接");
    const rows = await context.store.carriers.inboxKey(receipt.connectionId, receipt.operationId, receipt.externalRequestId!); if (rows.length !== 1) fail("state_conflict", "原收件依据不可用");
    const row = rows[0], operation = this.service.operations.get(`${row.capability.id}:${row.capability.version}`);
    if (row.tenantId !== context.tenantId || row.enterpriseId !== receipt.enterpriseId || row.connectionId !== receipt.connectionId || row.connectionRevision !== receipt.connectionRevision
      || row.operationId !== receipt.operationId || row.externalRequestId !== receipt.externalRequestId || row.digest !== receipt.digest || row.id !== receipt.record.id)
      fail("state_conflict", "原收件与唯一操作收据不一致");
    if (row.disposition === "applied") {
      if (!operation?.readOriginalIn) return unavailable("原领域结果查询");
      // 使用持久原操作定位，创建尚无本地id时也能沿原收据复权；不重造或重放历史payload。
      await assertCarrierDomainScopeIn(context, operation, { schemaVersion: "carrier-business-v1", operationId: row.operationId, externalRequestId: row.externalRequestId,
        traceId: row.traceId, connection: { id: receipt.connectionId, version: receipt.connectionRevision }, capability: row.capability,
        object: row.object, mappingVersion: row.mappingVersion, source: row.source, cause: row.cause, requestDigest: row.digest, payload: null }, "original_receipt");
      const business = CarrierBusinessOutcome.parse(await operation.readOriginalIn(context, input.operationId));
      if (business.originalOperationId !== receipt.operationId) fail("operation_conflict", "原结果标识不符");
      assertCarrierOutcomeFields(context, operation, business);
      await lease.revalidate(); return { status: "recorded" as const, receipt: CarrierReceipt.parse({ ...publicCarrierReceipt(receipt), business }) };
    }
    await lease.revalidate(); return { status: "recorded" as const, receipt: publicCarrierReceipt(receipt) };
  }
}
