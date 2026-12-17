/** 原签收方可授权一箱一次开箱；实际作业复用原箱货写事务、收据及事件。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import type { Delivery } from "../../exceptions/contracts";
import { ExceptionsWorkflow } from "../../exceptions/context";
import type { ExceptionsContext, ExceptionsDependencies } from "../../exceptions/ports";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import { handoverDenied } from "../context";
import { StoredContainerBinding, type ContainerRecord } from "../containers/contracts";
import { ContainersWorkflow } from "../containers/context";
import type { ContainersContext, ContainersDependencies } from "../containers/ports";
import { AuthorizeDeliveredUnpacking, DeliveredUnpackingList, DeliveredUnpackingPreparation, DeliveredUnpackingReceipt,
  DeliveredUnpackingReceiptLookup, DeliveredUnpackingRecord, DeliveredUnpackingSummary, PerformDeliveredUnpacking, RevokeDeliveredUnpacking } from "./contracts";
import { asRef, deliveredBoxIn, originalSealedDeliveryIn, sameRef } from "./facts";
import { matchesUnpackingReceipt, type DeliveredUnpackingExecution, type DeliveredUnpackingStore, type StoredUnpackingReceipt } from "./ports";

type Context = ExceptionsContext & { store: DeliveredUnpackingStore };
type Orders = NonNullable<ExceptionsDependencies["orders"]>;
const time = (value: string) => Date.parse(value);
const validAt = (now: string, until: string) => time(now) <= time(until);
const workEnterprises = (delivery: Delivery) => [...new Set([delivery.enterpriseId, delivery.operatorEnterpriseId])];
const exact = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);

export class DeliveredUnpackingService {
  private readonly exceptions: ExceptionsWorkflow;
  private readonly boxes: ContainersWorkflow;
  constructor(private readonly execution: DeliveredUnpackingExecution, private readonly orders: Orders, events: NonNullable<ContainersDependencies["events"]>,
    private readonly clock: () => Date = () => new Date()) {
    this.exceptions = new ExceptionsWorkflow(execution, { orders }, clock);
    this.boxes = new ContainersWorkflow(execution, { events }, clock);
  }
  private async rowIn(context: Context, id: string) {
    const row = await context.store.deliveredUnpacking.get(Id.parse(id));
    if (!row || row.id !== id || row.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原开箱授权不存在或不可见");
    return row;
  }
  private async customerIn(context: Context, deliveryId: string, write = false) {
    this.exceptions.require(context, "orders:self");
    const delivery = await this.exceptions.get(context, "delivery", deliveryId), order = await this.exceptions.order(context, delivery.orderId);
    await this.exceptions.customer(context, order, write);
    if (delivery.enterpriseId !== order.enterpriseId || delivery.customerUserId !== context.access.userId || delivery.projectId !== order.projectScope?.projectId)
      handoverDenied("原批次不属于当前本人合同");
    return delivery;
  }
  private async equipmentIn(context: Context, delivery: Delivery, enterpriseId: string, boxId: string, at: string) {
    if (!workEnterprises(delivery).includes(enterpriseId)) return handoverDenied("仅原合同或实际末段企业可申请本箱开箱作业");
    const { container, grantId } = await this.boxes.control(context, enterpriseId, boxId, at), enterprise = await context.store.find(enterpriseId);
    if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== container.tenantId || enterprise.state !== "active")
      return planConflict("实际作业企业须是当前有效的原主体");
    const grant = grantId ? await this.boxes.get(context, "grant", grantId) : null,
      snapshot = grant && await context.store.containers.version("grant", grant.id, grant.revision);
    if (grant && (grant.containerId !== container.id || grant.containerRevision !== container.revision || grant.receiverEnterpriseId !== enterpriseId
      || grant.enterpriseId !== container.enterpriseId || grant.state !== "accepted" || !grant.decidedAt || time(grant.decidedAt) > time(at)
      || !snapshot || !exact(grant, snapshot)))
      return planConflict("作业方缺少本箱准确已接受的使用授权");
    return { enterprise, container, grant: grant && asRef(grant) };
  }
  private summary(row: DeliveredUnpackingRecord, now: string) {
    const { tenantId: _tenant, equipmentGrant: _grant, originalBindings: _bindings, movement: _movement, authorization, outcome, ...rest } = row;
    return DeliveredUnpackingSummary.parse({ ...rest, authorizedAt: authorization.recordedAt, validUntil: authorization.validUntil,
      status: outcome?.kind ?? (validAt(now, authorization.validUntil) ? "authorized" : "expired"),
      occurredAt: outcome?.kind === "unpacked" ? outcome.occurredAt : null, condition: outcome?.kind === "unpacked" ? outcome.condition : null,
      authorizationEvidence: authorization.evidence, resultEvidence: outcome?.evidence ?? null });
  }
  private async listIn(context: Context, delivery: Delivery, worker?: string) {
    const rows = await context.store.deliveredUnpacking.list(delivery.id, worker);
    if (rows.some(row => row.tenantId !== context.access.tenantId || row.delivery.id !== delivery.id || row.orderId !== delivery.orderId
      || worker && row.workerEnterpriseId !== worker)) handoverDenied("原开箱授权列表范围不符");
    return rows;
  }
  preparation(principal: CorePrincipal, deliveryId: string) {
    return this.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }, delivery = await this.customerIn(context, deliveryId),
        source = await originalSealedDeliveryIn(this.exceptions, context, delivery), now = this.clock().toISOString(), rows = await this.listIn(context, delivery);
      const options: Array<{ box: DeliveredUnpackingRecord["box"]; workers: Array<{ enterpriseId: string; legalName: string }> }> = [];
      for (const item of source.boxes) {
        if (!item.received || rows.some(row => row.box.id === item.container.id && row.outcome?.kind !== "revoked")) continue;
        const box = await store.containers.get("container", item.container.id);
        if (!box || !sameRef(asRef(box), item.container) || box.tenantId !== access.tenantId || box.state !== "active"
          || time(now) < time(box.availableFrom) || time(now) > time(box.availableUntil)) continue;
        const grants = await store.containers.grants(box.id), workers: Array<{ enterpriseId: string; legalName: string }> = [];
        for (const enterpriseId of workEnterprises(delivery)) {
          if (box.enterpriseId !== enterpriseId && !grants.some(grant => grant.tenantId === box.tenantId && grant.enterpriseId === box.enterpriseId
            && grant.containerId === box.id && grant.containerRevision === box.revision && grant.receiverEnterpriseId === enterpriseId && grant.state === "accepted"
            && time(grant.from) <= time(now) && time(grant.until) >= time(now))) continue;
          const enterprise = await store.find(enterpriseId);
          if (enterprise?.id === enterpriseId && enterprise.tenantId === box.tenantId && enterprise.state === "active") workers.push({ enterpriseId, legalName: enterprise.legalName });
        }
        if (workers.length) options.push({ box: { ...item.container, registry: item.received.registry, identifier: item.received.identifier, containerType: item.containerType }, workers });
      }
      return DeliveredUnpackingPreparation.parse({ delivery: asRef(delivery), orderId: delivery.orderId, options, rows: rows.map(row => this.summary(row, now)) });
    });
  }
  operatorList(principal: CorePrincipal, enterpriseId: string, deliveryId: string) {
    return this.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }, who = this.boxes.context(principal, store, access);
      if (access.supervisionRead) handoverDenied("开箱凭据仅供原作业企业办理和读取");
      await this.boxes.authority.enterprise(who, enterpriseId, "handovers:read");
      const delivery = await this.exceptions.get(context, "delivery", deliveryId);
      if (!workEnterprises(delivery).includes(enterpriseId)) return DeliveredUnpackingList.parse({ rows: [] });
      const rows = await this.listIn(context, delivery, enterpriseId), now = this.clock().toISOString();
      return DeliveredUnpackingList.parse({ rows: rows.map(row => this.summary(row, now)) });
    });
  }
  private async originalIn(context: Context, operationId: string, stored: StoredUnpackingReceipt) {
    const { actorId, fingerprint: _fingerprint, ...receipt } = stored;
    if (receipt.tenantId !== context.access.tenantId || actorId !== context.access.userId || receipt.operationId !== operationId)
      return handoverDenied("原开箱授权收据不属于当前办理人");
    const original = await this.rowIn(context, receipt.record.id), delivery = await this.customerIn(context, original.delivery.id);
    if (delivery.orderId !== original.orderId || !matchesUnpackingReceipt(original, receipt, actorId)) return planConflict("原开箱授权与本次收据不一致");
    return DeliveredUnpackingReceipt.parse(receipt);
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.execution.run({ principal, permission: "orders:self", purpose: "original_receipt" }, async (store, access) => {
      const context = { principal, store, access }; this.exceptions.require(context, "orders:self");
      const original = await store.deliveredUnpacking.operation(operationId);
      return DeliveredUnpackingReceiptLookup.parse(original.status !== "recorded" ? { status: "unavailable" }
        : { status: "recorded", receipt: await this.originalIn(context, operationId, original.receipt) });
    });
  }
  private customerChange<Input extends { operationId: string }>(principal: CorePrincipal, deliveryId: string, action: DeliveredUnpackingReceipt["action"],
    input: Input, work: (context: Context, delivery: Delivery, now: string) => Promise<DeliveredUnpackingRecord>) {
    const fingerprint = requestFingerprint(["delivered_unpacking", principal.tenantId, principal.subjectId, principal.audience, deliveryId, action, input]);
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }, delivery = await this.customerIn(context, deliveryId, true), prior = await store.deliveredUnpacking.operation(input.operationId);
      if (prior.status !== "absent") {
        if (prior.status !== "recorded" || prior.receipt.actorId !== access.userId || prior.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用，请核对原结果");
        return this.originalIn(context, input.operationId, prior.receipt);
      }
      const row = await work(context, delivery, this.clock().toISOString()), receipt = DeliveredUnpackingReceipt.parse({ operationId: input.operationId, tenantId: access.tenantId,
        record: asRef(row), delivery: row.delivery, action });
      await store.deliveredUnpacking.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  authorize(principal: CorePrincipal, deliveryId: string, input: unknown) {
    const command = AuthorizeDeliveredUnpacking.parse(input);
    return this.customerChange(principal, deliveryId, "authorize", command, async (context, delivery, now) => {
      expectPlanRevision(delivery, command.expectedDeliveryRevision);
      const original = await originalSealedDeliveryIn(this.exceptions, context, delivery);
      if (original.signature.signerUserId !== context.access.userId) return handoverDenied("须由本批实际获权签收人另行授权开箱");
      if (time(command.validUntil) <= time(now)) return planConflict("开箱授权期限须晚于本次授权");
      const current = (await this.listIn(context, delivery)).find(row => row.box.id === command.box.id && row.outcome?.kind !== "revoked");
      if (current) return planConflict("此原箱已有未撤销授权或已实际开箱");
      const { container, bindings } = await deliveredBoxIn(context, delivery, original, command.box, now),
        equipment = await this.equipmentIn(context, delivery, command.workerEnterpriseId, container.id, now);
      const row = DeliveredUnpackingRecord.parse({ id: randomUUID(), tenantId: context.access.tenantId, orderId: original.order.id, delivery: asRef(delivery),
        box: { ...asRef(container), registry: container.registry, identifier: container.identifier, containerType: container.containerType },
        node: delivery.node, movement: asRef(original.movement), originalBindings: bindings.map(asRef), workerEnterpriseId: equipment.enterprise.id, workerName: equipment.enterprise.legalName,
        equipmentGrant: equipment.grant, revision: 1, authorization: { operationId: command.operationId, actorId: context.access.userId,
          recordedAt: now, validUntil: command.validUntil, evidence: command.evidence }, outcome: null });
      await context.store.deliveredUnpacking.save(row, 0); return row;
    });
  }
  revoke(principal: CorePrincipal, deliveryId: string, id: string, input: unknown) {
    const command = RevokeDeliveredUnpacking.parse(input);
    return this.customerChange(principal, deliveryId, "revoke", { ...command, id: Id.parse(id) }, async (context, delivery, now) => {
      const row = await this.rowIn(context, id);
      if (row.delivery.id !== delivery.id || row.orderId !== delivery.orderId || row.authorization.actorId !== context.access.userId)
        return handoverDenied("仅原授权人可撤回本次开箱授权");
      expectPlanRevision(row, command.expectedRevision);
      if (row.outcome) return planConflict("已处理的开箱授权不能再次撤回");
      const next = DeliveredUnpackingRecord.parse({ ...row, revision: row.revision + 1, outcome: { kind: "revoked", actorId: context.access.userId,
        recordedAt: now, operationId: command.operationId, evidence: command.evidence } });
      await context.store.deliveredUnpacking.save(next, row.revision); return next;
    });
  }
  private workingContext(context: ContainersContext): Context {
    // 同一个原执行器须提供两个领域的仓储，缺参加者时不打开第二个事务。
    if (!("deliveredUnpacking" in context.store) || !("exceptions" in context.store) || !("exceptionPermissions" in context.access))
      return planConflict("开箱与原签收仓储须参加同一事务");
    return context as Context;
  }
  unpack(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const command = PerformDeliveredUnpacking.parse(input);
    return this.boxes.change(principal, enterpriseId, "handovers:manage", "unpack_container", id, command, async supplied => {
      const context = this.workingContext(supplied), row = await this.rowIn(context, id), now = this.clock().toISOString();
      if (row.workerEnterpriseId !== enterpriseId || row.authorization.actorId === context.access.userId) return handoverDenied("须由原独立受权企业实际开箱");
      expectPlanRevision(row, command.expectedRevision);
      if (row.outcome || !validAt(now, row.authorization.validUntil) || time(command.occurredAt) < time(row.authorization.recordedAt) || time(command.occurredAt) > time(now))
        return planConflict("授权已结束、失效或未覆盖本次实际开箱时间");
      const delivery = await this.exceptions.get(context, "delivery", row.delivery.id), original = await originalSealedDeliveryIn(this.exceptions, context, delivery);
      if (!sameRef(command.node, row.node) || !sameRef(asRef(delivery), row.delivery) || original.order.id !== row.orderId || !sameRef(delivery.node, row.node)
        || !sameRef(asRef(original.movement), row.movement) || original.signature.signerUserId !== row.authorization.actorId)
        return planConflict("原授权的签收或实际交付范围已变化");
      await this.orders.workflow.customerParty(context, original.order.enterpriseId, original.order.customerId, row.authorization.actorId, true);
      const { container, bindings, seal } = await deliveredBoxIn(context, delivery, original, row.box, command.occurredAt, true),
        equipment = await this.equipmentIn(context, delivery, enterpriseId, container.id, command.occurredAt);
      const node = await context.store.transportResources.version(row.node), currentNode = await context.store.transportResources.get(row.node.id);
      if (!node || node.tenantId !== row.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || !sameRef(asRef(node), row.node)
        || !currentNode || currentNode.tenantId !== row.tenantId || currentNode.publishedVersion !== row.node.version || ["withdrawn", "deleted"].includes(currentNode.state))
        return planConflict("开箱只登记于原有效交付节点");
      if (seal !== command.seal || !exact(row.equipmentGrant, equipment.grant) || !exact(row.originalBindings, bindings.map(asRef)))
        return planConflict("实际开箱封志、作业权或原完整清单与本次授权不符");
      const changed: ContainerRecord[] = [];
      for (const binding of bindings) {
        const value = StoredContainerBinding.parse({ ...binding, ...this.boxes.authority.stamp(context, binding), state: "unpacked",
          unpackedAt: command.occurredAt, unpackingEvidence: command.evidence, unpackingNode: row.node, unpackingEnterpriseId: enterpriseId, sealAtUnpacking: command.seal });
        const record = { kind: "binding", value } as const;
        await context.store.containers.save(record, binding.revision); changed.push(record);
      }
      const next = DeliveredUnpackingRecord.parse({ ...row, revision: row.revision + 1,
        outcome: { kind: "unpacked", occurredAt: command.occurredAt, seal: command.seal, condition: command.condition,
          resultingBindings: changed.map(record => asRef(record.value)), operationId: command.operationId, actorId: context.access.userId, recordedAt: now, evidence: command.evidence } });
      await context.store.deliveredUnpacking.save(next, row.revision);
      const receipt = this.boxes.result(context, enterpriseId, command.operationId, "unpack_container", changed);
      await this.boxes.event(context, receipt, "container_unpacked", changed[0], command.evidence); return receipt;
    });
  }
}
