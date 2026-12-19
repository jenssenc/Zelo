import { rethrowMultimodalPostgresFailure } from "../../postgres-errors";
/** 连接与映射管理参加原Core执行器；未知、在途和对账水位均由原作业/领域证据核定。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { CarrierBusinessOutcome, CarrierCatalog, CarrierConnection, CarrierConnectionAction, CarrierDefinition, CarrierDetail, CarrierMapping, CarrierPageQuery, CarrierReceipt,
  CarrierSwitchReadiness, SaveCarrierConnection, SaveCarrierMapping, RetireCarrierMapping, CarrierAdoptManual, type CarrierPermission } from "./contracts";
import type { CarrierContext, CarrierDomainOperation, CarrierExecution, CarrierManagementContext, CarrierSources, StoredCarrierReceipt } from "./ports";
import { capabilityKey, fail, routingFingerprint, sameRevision, unavailable, validateDefinition } from "./rules";
import { assertCarrierAuthorityCompatibleIn } from "./authority";
export class MultimodalCarrierService<Native> {
  readonly operations: ReadonlyMap<string, CarrierDomainOperation<Native>>;
  constructor(readonly execution: CarrierExecution<Native>, readonly sources: CarrierSources<Native>, operations: readonly CarrierDomainOperation<Native>[] = [], readonly clock = () => new Date()) {
    if (operations.length > 100 || new Set(operations.map(value => capabilityKey(value.capability))).size !== operations.length) throw new Error("carrier_operation_registration_invalid");
    this.operations = new Map(operations.map(value => [capabilityKey(value.capability), Object.freeze({ ...value, capability: structuredClone(value.capability) })]));
  }
  async enterprise(context: CarrierManagementContext<Native>, enterpriseId: string, permission: CarrierPermission, write = false) {
    const { access, principal, store } = context;
    if (principal.audience !== "operator" || principal.tenantId !== context.tenantId || principal.subjectId !== access.userId || access.tenantId !== context.tenantId || !access.carrierPermissions.includes(permission)) fail("denied", "当前身份不能办理承运商连接");
    const enterprise = await store.find(Id.parse(enterpriseId)); if (!enterprise || enterprise.tenantId !== context.tenantId) return fail("not_found", "企业不存在或不可见");
    if (!write && access.supervisionRead && access.dataScope === "all") return enterprise;
    const member = (await store.members(enterpriseId)).find(value => value.userId === access.userId && value.active);
    const scope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
    if (!scope || !member || write && (access.supervisionRead || !["administrator", "dispatch"].includes(member.role))) fail("denied", "当前企业成员岗位或范围不能办理连接");
    if (write && !["active", "suspended"].includes(enterprise.state)) fail("state_conflict", "企业当前不能办理连接"); return enterprise;
  }
  async connection(context: CarrierContext<Native>, enterpriseId: string, id: string) {
    const value = await context.store.carriers.connection(Id.parse(id));
    if (!value || value.tenantId !== context.tenantId || value.enterpriseId !== enterpriseId) return fail("not_found", "连接不存在或不可见"); return value;
  }
  async switching(context: CarrierContext<Native>, connection: CarrierConnection) {
    return this.sources.switchingIn ? CarrierSwitchReadiness.parse(await this.sources.switchingIn(context, connection)) : CarrierSwitchReadiness.parse({ watermark: null, checkedAt: this.clock().toISOString(), pending: [], complete: false });
  }
  async readiness(context: CarrierContext<Native>, value: CarrierConnection) {
    const reasons: string[] = [], operations = await Promise.all(value.capabilities.map(async cap => {
      const implementation = this.operations.get(capabilityKey(cap));
      const inbound = cap.kind !== "event" && value.direction !== "outbound";
      const local = Boolean(implementation?.scopeIn && cap.kind === implementation.capability.kind && cap.domain === implementation.capability.domain
        && cap.fields.every(field => implementation.capability.fields.includes(field)) && (cap.kind === "query" ? implementation.queryIn && implementation.queryResult && implementation.assertQueryResultIn : implementation.responsibility && implementation.capability.fields.every(field => cap.fields.includes(field)) && implementation.invokeIn && implementation.readOriginalIn && implementation.assertRecordedIn));
      const outgoing = value.direction !== "inbound" ? await this.sources.outboundReadinessIn?.(context, value, cap) : undefined;
      const available = (!inbound || local) && (value.direction === "inbound" ? cap.kind !== "event" : outgoing?.available === true);
      return { operation: cap.operation, version: cap.version, available, reason: available ? null : inbound && !local ? "原领域同事务服务身份参加者未登记" : outgoing?.reason ?? "原静态出站适配及作业尚未接入" };
    }));
    if (!value.capabilities.length) reasons.push("未选择业务能力");
    if (value.direction !== "outbound" && !value.serviceIdentityId) reasons.push("未选择原服务身份");
    if (value.direction !== "inbound" && (!value.target || !value.credentialReference)) reasons.push("未选择静态目标及企业凭据引用");
    if (!this.sources.assertConnectionIn) reasons.push("原服务身份及静态目标核验尚未接入");
    else try { await this.sources.assertConnectionIn(context, value, "enable"); } catch (error) { rethrowMultimodalPostgresFailure(error); reasons.push("当前服务身份、企业范围或静态目标未通过原核验"); }
    if (operations.some(item => !item.available)) reasons.push("部分所选能力尚未接入原领域");
    return { status: reasons.length ? "not_connected" as const : "ready" as const, reasons, operations };
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = CarrierPageQuery.parse(input); return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "carrier-integrations:read"); return context.store.carriers.page(enterpriseId, query);
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "carrier-integrations:read"); const connection = await this.connection(context, enterpriseId, id);
      return CarrierDetail.parse({ connection, readiness: await this.readiness(context, connection), switching: await this.switching(context, connection),
        mappings: await context.store.carriers.mappings(id, 100), inbox: await context.store.carriers.inbox(id, 50), outbox: await context.store.carriers.outbox(id, 50) });
    });
  }
  catalog(principal: CorePrincipal, enterpriseId: string) {
    return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "carrier-integrations:read");
      const external = this.sources.catalogIn ? CarrierCatalog.parse(await this.sources.catalogIn(context, enterpriseId)) : { capabilities: [], targets: [], serviceIdentities: [], credentials: [], callbackPolicies: [] };
      const capabilities = new Map(external.capabilities.map(cap => [capabilityKey(cap), cap]));
      for (const value of this.operations.values()) capabilities.set(capabilityKey(value.capability), { ...value.capability, title: value.title, available: Boolean(value.scopeIn && (value.queryIn && value.queryResult && value.assertQueryResultIn || value.responsibility && value.invokeIn && value.readOriginalIn && value.assertRecordedIn)) });
      return CarrierCatalog.parse({ ...external, capabilities: [...capabilities.values()] });
    });
  }
  private change(principal: CorePrincipal, enterpriseId: string, action: CarrierReceipt["action"], target: string | null, input: { operationId: string }, work: (context: CarrierManagementContext<Native>) => Promise<Pick<CarrierReceipt, "record" | "connectionId" | "connectionRevision">>) {
    const fingerprint = requestFingerprint({ principal, enterpriseId, action, target, input });
    const permission = action === "enable_connection" || action === "disable_connection" || action === "adopt_manual" ? "carrier-integrations:operate" : "carrier-integrations:manage";
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, async context => {
      await this.enterprise(context, enterpriseId, permission, true); const previous = await context.store.carriers.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actor.kind !== "operator" || previous.receipt.actor.id !== principal.subjectId || previous.receipt.fingerprint !== fingerprint) return fail("operation_conflict", "原操作号已用于其他办理");
        await this.connection(context, enterpriseId, previous.receipt.connectionId); return publicCarrierReceipt(previous.receipt);
      }
      const result = await work(context), receipt = CarrierReceipt.parse({ ...result, operationId: input.operationId, tenantId: context.tenantId, enterpriseId, action,
        receivedAt: this.clock().toISOString(), technical: "recorded", externalRequestId: null, digest: fingerprint, business: null });
      await context.store.carriers.saveReceipt({ ...receipt, actor: { kind: "operator", id: principal.subjectId }, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveCarrierConnection.parse(input), { operationId: _operation, id: _id, expectedRevision: _expected, switchProof: _proof, ...fields } = command, definition = CarrierDefinition.parse(fields); validateDefinition(definition);
    return this.change(principal, enterpriseId, "save_connection", command.id ?? null, command, async context => {
      const previous = command.id ? await this.connection(context, enterpriseId, command.id) : undefined; sameRevision(previous?.revision, command.expectedRevision);
      if (previous?.state === "active") fail("state_conflict", "先停用当前连接，再修订目标或主办权威");
      await this.sources.assertOwnerIn(context, enterpriseId, definition.ownerUserId);
      if (previous && routingFingerprint(previous) !== routingFingerprint(definition) && (previous.enabledAt || await context.store.carriers.hasActivity(previous.id))) {
        const check = await this.switching(context, previous), proof = command.switchProof;
        if (!check.complete || check.pending.length || !check.watermark || !proof || proof.watermark !== check.watermark || Date.parse(proof.reconciledAt) > this.clock().getTime()) fail("state_conflict", "切换须先核清原在途操作及准确水位，并登记双方责任");
      }
      const now = this.clock().toISOString(), connection = CarrierConnection.parse({ ...definition, id: previous?.id ?? randomUUID(), tenantId: context.tenantId, enterpriseId,
        revision: command.expectedRevision + 1, state: "draft", createdAt: previous?.createdAt ?? now, updatedAt: now, createdBy: previous?.createdBy ?? principal.subjectId,
        updatedBy: principal.subjectId, enabledAt: previous?.enabledAt ?? null, disabledAt: previous?.disabledAt ?? null, switchWatermark: command.switchProof?.watermark ?? previous?.switchWatermark ?? null,
        governingRevision: previous?.governingRevision ?? null, switchProof: command.switchProof ?? previous?.switchProof ?? null });
      if (this.sources.assertDraftIn) await this.sources.assertDraftIn(context, connection);
      await context.store.carriers.saveConnection(connection, command.expectedRevision); return { connectionId: connection.id, connectionRevision: connection.revision, record: { kind: "connection" as const, id: connection.id, revision: connection.revision, state: connection.state } };
    });
  }
  setActive(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, active: boolean) {
    const command = CarrierConnectionAction.parse(input);
    return this.change(principal, enterpriseId, active ? "enable_connection" : "disable_connection", id, command, async context => {
      const previous = await this.connection(context, enterpriseId, id); sameRevision(previous.revision, command.expectedRevision);
      if (active ? !["draft", "disabled"].includes(previous.state) : previous.state !== "active") fail("state_conflict", "当前连接状态不能办理此动作");
      if (active) {
        const enterprise = await context.store.find(enterpriseId); if (enterprise?.state !== "active") fail("state_conflict", "停用企业不能启用外部连接");
        await this.sources.assertOwnerIn(context, enterpriseId, previous.ownerUserId);
        await assertCarrierAuthorityCompatibleIn(context, previous);
        const readiness = await this.readiness(context, previous); if (readiness.status !== "ready") unavailable(readiness.reasons.join("；"));
        if (previous.enabledAt) { const check = await this.switching(context, previous); if (!check.complete || check.pending.length) fail("state_conflict", "恢复前须核清原在途和未知操作"); }
      }
      const now = this.clock().toISOString(), value = CarrierConnection.parse({ ...previous, state: active ? "active" : "disabled", revision: previous.revision + 1,
        updatedAt: now, updatedBy: principal.subjectId, evidence: command.evidence, governingRevision: active ? previous.revision + 1 : previous.governingRevision,
        enabledAt: active ? now : previous.enabledAt, disabledAt: active ? previous.disabledAt : now });
      await context.store.carriers.saveConnection(value, previous.revision); return { connectionId: id, connectionRevision: value.revision, record: { kind: "connection" as const, id, revision: value.revision, state: value.state } };
    });
  }
  saveMapping(principal: CorePrincipal, enterpriseId: string, connectionId: string, input: unknown) {
    const command = SaveCarrierMapping.parse(input); return this.change(principal, enterpriseId, "save_mapping", connectionId, command, async context => {
      const connection = await this.connection(context, enterpriseId, connectionId); sameRevision(connection.revision, command.expectedConnectionRevision);
      if (connection.state === "active") fail("state_conflict", "先停用并核对原操作再修改对象映射");
      await this.assertMappingChange(context, connection);
      if (!this.sources.assertMappingIn) return unavailable("原领域对象及绑定前对账权威");
      await this.sources.assertMappingIn(context, connection, command);
      const previous = command.id ? await context.store.carriers.mapping(connectionId, command.id) : undefined; sameRevision(previous?.revision, command.expectedRevision);
      if (command.id && !previous) fail("not_found", "原映射不存在");
      if (previous?.state === "retired") fail("state_conflict", "已退役绑定保留历史，须修订映射版本后重新对账绑定");
      if (previous && (previous.localId !== command.localId || previous.externalId !== command.externalId || previous.objectType !== command.objectType || previous.mappingVersion !== connection.mappingVersion)) fail("state_conflict", "既有绑定不可改写身份；修订连接映射版本后重新对账绑定");
      const external = await context.store.carriers.external(connectionId, connection.mappingVersion, command.objectType, command.externalId), local = await context.store.carriers.local(connectionId, connection.mappingVersion, command.objectType, command.localId);
      if (external && external.id !== previous?.id || local && local.id !== previous?.id) fail("state_conflict", "外部原号或本地对象已经绑定，不能按名称合并");
      const { operationId: _operation, expectedRevision: _expected, expectedConnectionRevision: _connectionRevision, ...mappingFields } = command;
      const now = this.clock().toISOString(), value = CarrierMapping.parse({ ...mappingFields, id: previous?.id ?? randomUUID(), tenantId: context.tenantId, enterpriseId, connectionId,
        mappingVersion: connection.mappingVersion, revision: command.expectedRevision + 1, state: "active", createdAt: previous?.createdAt ?? now, updatedAt: now, createdBy: previous?.createdBy ?? principal.subjectId, updatedBy: principal.subjectId });
      await context.store.carriers.saveMapping(value, command.expectedRevision); return { connectionId, connectionRevision: connection.revision, record: { kind: "mapping" as const, id: value.id, revision: value.revision, state: value.state } };
    });
  }
  adoptManual(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = CarrierAdoptManual.parse(input);
    return this.change(principal, enterpriseId, "adopt_manual", id, command, async context => {
      const previous = await this.connection(context, enterpriseId, id); sameRevision(previous.revision, command.expectedRevision);
      if (previous.state === "active" || !previous.enabledAt || !previous.authorities.length || previous.authorities.some(group => group.mode !== "platform"
        || group.rules.some(rule => [rule.authority, rule.creates, rule.approves, rule.confirms, rule.corrects].some(side => side !== "platform") || rule.platformAccess !== "edit"))) fail("state_conflict", "须先停用并明确修订为本平台主办及人工责任");
      const check = await this.switching(context, previous);
      if (!check.complete || check.pending.length || !check.watermark || check.watermark !== command.switchProof.watermark || Date.parse(command.switchProof.reconciledAt) > this.clock().getTime()) fail("state_conflict", "切回人工前须核清原在途、未知与水位");
      if (!this.sources.assertManualAuthorityIn) return unavailable("原企业领域主办切换授权");
      await this.sources.assertOwnerIn(context, enterpriseId, previous.ownerUserId);
      await this.sources.assertManualAuthorityIn(context, previous); await assertCarrierAuthorityCompatibleIn(context, previous);
      const value = CarrierConnection.parse({ ...previous, revision: previous.revision + 1, governingRevision: previous.revision + 1, state: "disabled",
        updatedBy: principal.subjectId, updatedAt: this.clock().toISOString(), evidence: command.evidence, switchWatermark: command.switchProof.watermark, switchProof: command.switchProof });
      await context.store.carriers.saveConnection(value, previous.revision);
      return { connectionId: id, connectionRevision: value.revision, record: { kind: "connection" as const, id, revision: value.revision, state: value.state } };
    });
  }
  getMapping(principal: CorePrincipal, enterpriseId: string, connectionId: string, mappingId: string) {
    return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "business" }, async context => {
      await this.enterprise(context, enterpriseId, "carrier-integrations:read"); await this.connection(context, enterpriseId, connectionId);
      const value = await context.store.carriers.mapping(connectionId, Id.parse(mappingId)); if (!value || value.enterpriseId !== enterpriseId) return fail("not_found", "原映射不存在"); return value;
    });
  }
  private async assertMappingChange(context: CarrierContext<Native>, connection: CarrierConnection) {
    if (connection.enabledAt || await context.store.carriers.hasActivity(connection.id)) {
      const check = await this.switching(context, connection);
      if (!check.complete || check.pending.length || !check.watermark) fail("state_conflict", "映射变更须先核清原在途、未知操作及水位");
    }
  }
  retireMapping(principal: CorePrincipal, enterpriseId: string, connectionId: string, mappingId: string, input: unknown) {
    const command = RetireCarrierMapping.parse(input);
    return this.change(principal, enterpriseId, "retire_mapping", mappingId, command, async context => {
      const connection = await this.connection(context, enterpriseId, connectionId); sameRevision(connection.revision, command.expectedConnectionRevision);
      if (connection.state === "active") fail("state_conflict", "先停用连接再退役映射");
      await this.assertMappingChange(context, connection);
      const previous = await context.store.carriers.mapping(connectionId, Id.parse(mappingId));
      if (!previous) return fail("not_found", "原映射不存在"); sameRevision(previous.revision, command.expectedRevision);
      if (previous.state !== "active") fail("state_conflict", "原映射已退役");
      const value = CarrierMapping.parse({ ...previous, revision: previous.revision + 1, state: "retired", updatedBy: principal.subjectId, updatedAt: this.clock().toISOString(), evidence: command.evidence });
      await context.store.carriers.saveMapping(value, previous.revision);
      return { connectionId, connectionRevision: connection.revision, record: { kind: "mapping" as const, id: value.id, revision: value.revision, state: value.state } };
    });
  }
  original(principal: CorePrincipal, operationId: string) {
    return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
      const saved = await context.store.carriers.operation(Id.parse(operationId));
      if (saved.status !== "recorded") return { status: "unavailable" as const };
      await this.assertReceiptIn(context, saved.receipt); return { status: "recorded" as const, receipt: publicCarrierReceipt(saved.receipt) };
    });
  }
  exchangeOriginal(principal: CorePrincipal, enterpriseId: string, connectionId: string, operationId: string) {
    return this.execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt" }, async context => {
      await this.enterprise(context, enterpriseId, "carrier-integrations:read"); await this.connection(context, enterpriseId, connectionId);
      const saved = await context.store.carriers.operation(Id.parse(operationId));
      if (saved.status !== "recorded" || saved.receipt.enterpriseId !== enterpriseId || saved.receipt.connectionId !== connectionId || saved.receipt.actor.kind !== "service") return { status: "unavailable" as const };
      if (!this.sources.readBusinessResultIn) return { status: "unavailable" as const };
      const business = CarrierBusinessOutcome.parse(await this.sources.readBusinessResultIn(context, saved.receipt));
      if (business.originalOperationId !== operationId) fail("operation_conflict", "原领域结果与操作号不符");
      return { status: "recorded" as const, receipt: CarrierReceipt.parse({ ...publicCarrierReceipt(saved.receipt), business }) };
    });
  }
  async assertReceiptIn(context: CarrierManagementContext<Native>, receipt: StoredCarrierReceipt) {
    await this.enterprise(context, receipt.enterpriseId, "carrier-integrations:read"); await this.connection(context, receipt.enterpriseId, receipt.connectionId);
    if (receipt.tenantId !== context.tenantId || receipt.actor.kind !== "operator" || receipt.actor.id !== context.principal.subjectId) fail("denied", "原操作与当前身份不符");
  }
}
export function publicCarrierReceipt(value: StoredCarrierReceipt) { const { actor: _actor, fingerprint: _fingerprint, ...receipt } = value; return CarrierReceipt.parse(receipt); }
