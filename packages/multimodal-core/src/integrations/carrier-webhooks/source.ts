import { readMultimodalPlatformFact } from "../../platform-facts";
/** 服务主体沿当前负责人资格和原委托/合同读取事件字段；不转换为人工Actor，不办理业务或写投递账。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { CoreServiceIdentityAuthority, CoreServiceOperationScope, CoreServiceOperationTarget, ServiceIdentityLease, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import { WebhookCoreEventSchema } from "@rental-os/core-contracts/external-webhooks";
import { parseAutomationJson, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { Id, PlatformId } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, TransportPlanSchema, type Commission } from "../../transport-plans/contracts";
import { ProjectPlanSchema } from "../../transport-plans/project-contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import { createPlanEventSource } from "../../plan-communications";
import { createCarrierIdentitySource } from "../carrier-sources/identity";
import { createCarrierObjectSource } from "../carrier-sources/objects";
import type { CarrierSourceNative, CarrierSourceOptions } from "../carrier-sources/ports";
import { originalReceiptIndexIn } from "../carrier-outbound-results/receipts";
import { fail } from "../carriers/rules";
import { CARRIER_WEBHOOK_OPERATION, carrierWebhookFields, carrierWebhookScope, carrierWebhookTarget } from "./contracts";
import type { CarrierWebhookContext, CarrierWebhookOptions } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";


const deniedMembership = (error: unknown) => error instanceof MultimodalError && ["denied", "not_found"].includes(error.code);
type Read = <T>(work: () => PromiseLike<T>) => Promise<T>;
export function createCarrierWebhookSource<Native extends CarrierSourceNative>(options: CarrierWebhookOptions<Native>) {
  const joinIn = options.joinIn, authentication = options.authentication;
  const joined = async (native: Native, tenantId: string, binding: unknown) => {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "委托Webhook只参加原Native事务");
    PlatformId.parse(tenantId); const hash = requestFingerprint(binding), context = await joinIn(native, tenantId), store = context.store;
    const orders = store.orders, plans = store.transportPlans, directory = store.directory;
    const assert = () => {
      if (context.native !== native || context.tenantId !== tenantId || context.store !== store || !Object.is(multimodalNative(store), native)
        || store.orders !== orders || store.transportPlans !== plans || store.directory !== directory || requestFingerprint(binding) !== hash)
        return fail("denied", "委托Webhook的原Native、仓储或固定调用变化");
    };
    assert();
    const read: Read = async work => { assert(); const value = await work(); assert(); return value; };
    const sourceOptions: CarrierSourceOptions<Native> = { authentication, async repositoriesIn(value) {
      assert(); if (value !== context) return fail("denied", "原合同来源须参加本次同一上下文");
      return { native, tenantId, orders, directory };
    } };
    return { context, store, read, assert, identity: createCarrierIdentitySource(sourceOptions), objects: createCarrierObjectSource(sourceOptions) };
  };
  type Bound = Awaited<ReturnType<typeof joined>>;
  const contractIn = async (bound: Bound, contractId: string) => {
    const raw = await bound.read(() => bound.store.orders.get("order", Id.parse(contractId)));
    if (!raw || raw.tenantId !== bound.context.tenantId) return fail("denied", "原合同不存在或不属于当前租户");
    return bound.read(() => bound.objects.orderIn(bound.context, raw.enterpriseId, contractId));
  };
  const memberIn = async (bound: Bound, enterpriseId: string, ownerUserId: string, business: boolean, managerUserId?: string) => {
    let enterprise;
    for (const permission of ["carrier-integrations:read", "plans:read", "messages:read"])
      enterprise = (await bound.read(() => bound.identity.memberIn(bound.context, enterpriseId, ownerUserId, permission))).enterprise;
    if (business && enterprise?.state !== "active") return fail("denied", "停用企业不能新发委托Webhook");
    if (managerUserId) await bound.read(() => bound.identity.memberIn(bound.context, enterpriseId, managerUserId, "carrier-integrations:manage", true));
  };
  const commissionIn = async (bound: Bound, id: string) => {
    const raw = await bound.read(() => bound.store.transportPlans.get("commission", Id.parse(id)));
    if (!raw) return fail("state_conflict", "原委托来源缺失");
    const commission = CommissionSchema.parse(raw), saved = await bound.read(() => bound.store.transportPlans.version("commission", commission.id, commission.revision));
    if (commission.id !== id || commission.tenantId !== bound.context.tenantId || !commission.issuedAt || commission.state === "draft"
      || !saved || requestFingerprint(saved) !== requestFingerprint(commission)) return fail("denied", "原委托未签发或缺准确版本");
    if (commission.arrangement === "delegated" && (!commission.supplier || commission.supplier.linkedEnterpriseId !== commission.supplierEnterpriseId))
      return fail("denied", "原委托受托企业关联不符");
    const facts = await contractIn(bound, commission.orderId), order = facts.order;
    if (commission.enterpriseId !== order.enterpriseId || Boolean(commission.projectScope) !== Boolean(order.projectScope)
      || commission.projectScope && (commission.projectScope.projectId !== order.projectScope?.projectId || commission.projectScope.scopeId !== order.projectScope?.scopeId
        || commission.projectScope.configurationRevision !== order.projectScope?.configurationRevision || commission.projectScope.scopeRevision !== order.projectScope?.scopeRevision))
      return fail("denied", "原委托与实际合同范围不符");
    if (commission.projectScope) {
      const rawPlan = await bound.read(() => bound.store.transportPlans.projects.get("plan", commission.planId));
      if (!rawPlan) return fail("state_conflict", "原项目计划缺失");
      const plan = ProjectPlanSchema.parse(rawPlan), version = await bound.read(() => bound.store.transportPlans.projects.version("plan", plan.id, plan.revision));
      if (plan.tenantId !== commission.tenantId || plan.projectId !== commission.projectScope.projectId || !["confirmed", "superseded"].includes(plan.state)
        || !version || requestFingerprint(version) !== requestFingerprint(plan) || requestFingerprint(plan.segments.find(value => value.id === commission.segmentId)) !== requestFingerprint(commission.segment)
        || !plan.flows.some(value => value.segmentId === commission.segmentId && contractFlowIds(plan, order.id).includes(value.id)))
        return fail("denied", "原项目计划/运输段未覆盖本合同委托");
    } else {
      const rawPlan = await bound.read(() => bound.store.transportPlans.get("plan", commission.planId));
      if (!rawPlan) return fail("state_conflict", "原合同计划缺失");
      const plan = TransportPlanSchema.parse(rawPlan), version = await bound.read(() => bound.store.transportPlans.version("plan", plan.id, plan.revision));
      if (plan.tenantId !== commission.tenantId || plan.enterpriseId !== commission.enterpriseId || plan.orderId !== commission.orderId
        || !["confirmed", "superseded"].includes(plan.state) || !version || requestFingerprint(version) !== requestFingerprint(plan)
        || requestFingerprint(plan.segments.find(value => value.id === commission.segmentId)) !== requestFingerprint(commission.segment))
        return fail("denied", "原合同计划/运输段与委托不符");
    }
    return { commission, facts };
  };
  const partiesIn = async (bound: Bound, commission: Commission, ownerUserId: string, business: boolean, managerUserId?: string) => {
    try { await memberIn(bound, commission.enterpriseId, ownerUserId, business, managerUserId); return; }
    catch (error) { if (!deniedMembership(error)) throw error; }
    if (commission.arrangement !== "delegated" || !commission.supplierEnterpriseId || commission.supplier?.linkedEnterpriseId !== commission.supplierEnterpriseId)
      return fail("denied", "服务负责人不是原委托任何真实业务方");
    await memberIn(bound, commission.supplierEnterpriseId, ownerUserId, business, managerUserId);
  };
  const contractMemberIn = async (bound: Bound, contractId: string, ownerUserId: string, business: boolean, managerUserId?: string) => {
    const facts = await contractIn(bound, contractId);
    try { await memberIn(bound, facts.order.enterpriseId, ownerUserId, business, managerUserId); return; }
    catch (error) { if (!deniedMembership(error)) throw error; }
    // 受托方只凭本合同真实已签发委托取得范围；原索引有界读取后仍回原仓储核版本和关系。
    const rows = await bound.read(() => bound.context.native.$queryRaw<Array<{ id: string; supplierEnterpriseId: string }>>(mmSql`
      SELECT id,supplier_enterprise_id AS "supplierEnterpriseId" FROM "multimodal_plan_records"
      WHERE tenant_id=${bound.context.tenantId} AND order_id=${contractId} AND kind='commission'
        AND issued_at IS NOT NULL AND supplier_enterprise_id IS NOT NULL ORDER BY id LIMIT 1001`));
    if (rows.length > 1000 || new Set(rows.map(value => value.id)).size !== rows.length) return fail("state_conflict", "原受托合同范围超出完整有界核验");
    for (const row of rows) {
      const { commission } = await commissionIn(bound, Id.parse(row.id));
      if (commission.orderId !== contractId || commission.supplierEnterpriseId !== Id.parse(row.supplierEnterpriseId)) return fail("state_conflict", "原受托范围索引与委托不符");
      try { await memberIn(bound, row.supplierEnterpriseId, ownerUserId, business, managerUserId); return; }
      catch (error) { if (!deniedMembership(error)) throw error; }
    }
    return fail("denied", "当前负责人没有本合同原销售/受托读权");
  };
  const principalIn = async (bound: Bound, principal: ServicePrincipal, inputScope: Readonly<CoreServiceOperationScope>, target: CoreServiceOperationTarget) => {
    const scope = carrierWebhookScope(inputScope); carrierWebhookFields(target.fields);
    if (principal.kind !== "service" || principal.audience !== "service" || principal.tenantId !== bound.context.tenantId || target.coreId !== "multimodal"
      || target.operation !== scope.operation || target.version !== scope.version || !target.objectId || !scope.objects.ids.includes(target.objectId)
      || target.fields.some(field => !scope.fields.includes(field)) || !["business", "original_receipt"].includes(target.purpose))
      return fail("denied", "真实服务主体与选定合同/事件字段不符");
    const { row, scopes, now } = await bound.read(() => bound.identity.identityIn(bound.context, principal.serviceId)), expires = Date.parse(principal.expiresAt);
    if (row.revision !== principal.revision || row.ownerUserId !== principal.ownerUserId || !Number.isFinite(expires) || expires <= now.getTime()
      || expires > row.expiresAt.getTime() || !scopes.some(value => !("source" in value) && value.coreId === scope.coreId && value.operation === scope.operation
        && value.version === scope.version && value.objects.mode === "selected" && scope.objects.ids.every(id => value.objects.mode === "selected" && value.objects.ids.includes(id))
        && scope.fields.every(field => value.fields.includes(field)))) return fail("denied", "原服务身份、期限或当前事件范围已失效");
    if (principal.authentication.kind === "credential" ? principal.credentialId !== principal.authentication.id : principal.credentialId !== null
      || !Number.isSafeInteger(principal.authentication.version) || principal.authentication.version < 1) return fail("denied", "原服务认证引用不符");
    await contractMemberIn(bound, Id.parse(target.objectId), principal.ownerUserId, target.purpose === "business");
  };
  const assertGrant: CoreServiceIdentityAuthority<Native>["assertGrant"] = async (native, input) => {
    const bound = await joined(native, input.tenantId, input), scope = carrierWebhookScope(input.scope);
    await bound.read(() => bound.identity.managerIn(bound.context, input.managerUserId));
    for (const id of scope.objects.ids) await contractMemberIn(bound, id, input.ownerUserId, true, input.managerUserId);
    bound.assert();
  };
  const assertCurrent: CoreServiceIdentityAuthority<Native>["assertCurrent"] = async (native, principal, scope, target) => {
    const bound = await joined(native, principal.tenantId, { principal, scope, target }); await principalIn(bound, principal, scope, target); bound.assert();
  };
  const project = async (native: Native, lease: ServiceIdentityLease, inputEvent: CoreEventEnvelope, fields: readonly string[]) => {
    const principal = lease.principal, scope = carrierWebhookScope(lease.scope), event = CoreEventEnvelopeSchema.parse(inputEvent), revalidate = lease.revalidate.bind(lease);
    const target = carrierWebhookTarget(event, fields, "original_receipt"), binding = {
      get principal() { return lease.principal; }, get scope() { return lease.scope; }, inputEvent, fields
    }, bound = await joined(native, principal.tenantId, binding);
    await bound.read(revalidate); await principalIn(bound, principal, scope, target);
    if (event.object.objectType !== "commission" || event.object.tenantId !== principal.tenantId || event.object.coreId !== "multimodal") return fail("denied", "原事件不是本租户委托对象");
    const { commission } = await commissionIn(bound, Id.parse(event.object.objectId));
    if (commission.orderId !== target.objectId) return fail("denied", "委托事件不是当前获权合同");
    await partiesIn(bound, commission, principal.ownerUserId, false);
    const rows = await bound.read(() => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_webhooks.source.1", [principal.tenantId, event.id]));
    if (rows.length !== 1) return fail("state_conflict", "原委托事件缺失或重复");
    const row = rows[0], savedEvent = CoreEventEnvelopeSchema.parse(parseAutomationJson(row.envelope)), eventHash = requestFingerprint(row);
    if (row.tenantId !== principal.tenantId || row.coreId !== "multimodal" || row.id !== event.id || row.eventType !== CARRIER_WEBHOOK_OPERATION.id
      || row.eventVersion !== 1 || row.state !== "recorded" || requestFingerprint(savedEvent) !== requestFingerprint(event) || row.fingerprint !== requestFingerprint(savedEvent))
      return fail("state_conflict", "原委托事件与实际信封或提交状态不符");
    const sourceId = Id.parse(row.receiptReference), sourceIndex = await bound.read(() => originalReceiptIndexIn(native, principal.tenantId, sourceId));
    const operation = await bound.read(() => bound.store.transportPlans.operation(sourceId));
    if (!sourceIndex || operation.status !== "recorded" || operation.receipt.action !== "issue_commission" || operation.receipt.records.length !== 1)
      return fail("state_conflict", "委托发出事件缺少准确原动作收据");
    const receipt = operation.receipt, receiptHash = requestFingerprint(receipt), ref = receipt.records[0];
    const metadata = { tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, operationId: receipt.operationId, actorId: receipt.actorId, fingerprint: receipt.fingerprint };
    if (requestFingerprint(metadata) !== requestFingerprint(sourceIndex) || receipt.enterpriseId !== commission.enterpriseId || receipt.orderId !== commission.orderId
      || ref.kind !== "commission" || ref.id !== commission.id || String(ref.revision) !== event.object.revision) return fail("state_conflict", "原委托发出收据/办理企业/版本不符");
    const historical = await bound.read(() => bound.store.transportPlans.version("commission", ref.id, ref.revision));
    if (!historical || historical.tenantId !== principal.tenantId || historical.orderId !== commission.orderId || historical.enterpriseId !== commission.enterpriseId
      || historical.supplierEnterpriseId !== commission.supplierEnterpriseId || historical.version !== commission.version || historical.planId !== commission.planId
      || historical.segmentId !== commission.segmentId || historical.state !== ref.state) return fail("state_conflict", "原委托准确版本与当前业务关系不符");
    await bound.read(() => createPlanEventSource({ version: event.coreVersion, repository(tx: Native, tenantId: string) {
      bound.assert(); if (tx !== native || tenantId !== principal.tenantId) return fail("denied", "原事件确认须保留同Native和租户"); return bound.store;
    } }).confirm(native, event, sourceId));
    await principalIn(bound, principal, scope, target); const current = await commissionIn(bound, commission.id);
    await partiesIn(bound, current.commission, principal.ownerUserId, false); await bound.read(revalidate);
    const freshEvent = await bound.read(() => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_webhooks.source.2", [principal.tenantId, event.id]));
    const freshOperation = await bound.read(() => bound.store.transportPlans.operation(sourceId)), freshIndex = await bound.read(() => originalReceiptIndexIn(native, principal.tenantId, sourceId));
    if (lease.principal !== principal || freshEvent.length !== 1 || requestFingerprint(freshEvent[0]) !== eventHash || requestFingerprint(row) !== eventHash
      || freshOperation.status !== "recorded" || requestFingerprint(freshOperation.receipt) !== receiptHash || requestFingerprint(receipt) !== receiptHash
      || !freshIndex || requestFingerprint(freshIndex) !== requestFingerprint(sourceIndex)) return fail("revision_conflict", "原委托事件或源收据在释放前变化");
    bound.assert();
    return WebhookCoreEventSchema.parse({ coreId: "multimodal", type: event.type, version: event.version,
      object: { type: event.object.objectType, id: event.object.objectId, revision: event.object.revision },
      payload: Object.fromEntries(fields.map(field => [field, savedEvent.payload[field]])) });
  };
  return { assertGrant, assertCurrent, project };
}
