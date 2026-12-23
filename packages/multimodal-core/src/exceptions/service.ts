/** MM09普通入口及同事务读取权威；派生履约须核全合同余量和未决数量事项，签收不自动结算或开票。 */
import { assertTrunkFailureReleaseIn } from "../orders/trunk-failure-receipts";
import { remainingDeliveryObligations } from "../orders/contract-obligations";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import type { Waybill } from "../waybills/contracts";
import { arrivalRoute } from "../waybills/context";
import { DeliveryOptionsSchema, DeliveryPreparationSchema, DispositionOptionsSchema, DispositionPreparationSchema, ExceptionRecordKind, ExceptionsQuery, ExceptionsReceiptLookup, FulfillmentStatusSchema,
  OperatorExceptionsQuery, ProjectFulfillmentStatusSchema, type ExceptionRecord, type FulfillmentStatus, type ProjectFulfillmentStatus } from "./contracts";
import type { ExceptionsContext, ExceptionsDependencies, ExceptionsExecution } from "./ports";
import { ExceptionsWorkflow, exceptionDenied } from "./context";
import { ExceptionCargoTransactions } from "./ledger";
import { DeliveryTransactions } from "./deliveries";
import { deliveryBoxOption, deliveryBoxScopeIn } from "./sealed-delivery";
import { IncidentTransactions } from "./incidents";
import { contractFulfillmentBalances } from "./fulfillment";
import { TransportChangeRequests } from "./changes";
import { TransportInsurance } from "./insurance";
import { TransportClaims } from "./claims";
import { TransportEmergencyResponse } from "./emergency";
import { IncidentDraftTransactions } from "./incident-drafts";
import { ReverseTransportArrangements } from "./reverse-arrangements";
import { ReverseTransportPlanSources } from "./reverse-plan-sources";
import { OriginCargoReturns } from "./origin-return";
import { ReverseTransportReturns } from "./reverse-return";
import { ReverseReturnExecution } from "./reverse-return-execution";

const operatorReadQuery = OperatorExceptionsQuery.refine(query => !query.waybillId || query.kind === "delivery",
  { path: ["waybillId"], message: "原运单筛选仅用于签收查询" });

/** 主管的内部接续信息不随客户或其他企业的原异常详情外发。 */
function projectExceptionRecord(record: ExceptionRecord, enterpriseId: string | null, supervisionRead?: boolean): ExceptionRecord {
  if (record.kind !== "incident" || !record.value.supervision || enterpriseId === record.value.enterpriseId && !supervisionRead) return record;
  const { supervision: _internal, ...value } = record.value;
  return { kind: "incident", value };
}

export class MultimodalExceptionsService {
  readonly workflow: ExceptionsWorkflow; readonly cargo: ExceptionCargoTransactions; readonly deliveries: DeliveryTransactions; readonly incidents: IncidentTransactions;
  readonly changes: TransportChangeRequests;
  readonly insurance: TransportInsurance;
  readonly claims: TransportClaims;
  readonly emergency: TransportEmergencyResponse;
  readonly incidentDrafts: IncidentDraftTransactions;
  readonly reverseArrangements: ReverseTransportArrangements;
  readonly reversePlanSources: ReverseTransportPlanSources;
  readonly reverseReturns: ReverseTransportReturns;
  readonly reverseReturnExecution: ReverseReturnExecution;
  readonly originReturns: OriginCargoReturns;
  constructor(execution: ExceptionsExecution, dependencies: ExceptionsDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new ExceptionsWorkflow(execution, dependencies, clock); this.cargo = new ExceptionCargoTransactions(this.workflow);
    this.changes = new TransportChangeRequests(this.workflow, this.cargo);
    this.reverseArrangements = new ReverseTransportArrangements(this.workflow, this.cargo);
    this.reversePlanSources = new ReverseTransportPlanSources(this.workflow, this.cargo, this.reverseArrangements, this.changes);
    this.reverseReturns = new ReverseTransportReturns(this.workflow, this.reverseArrangements);
    this.reverseReturnExecution = new ReverseReturnExecution(this.workflow, this.cargo, this.reverseArrangements);
    this.originReturns = new OriginCargoReturns(this.workflow, this.cargo);
    this.deliveries = new DeliveryTransactions(this.workflow, this.cargo); this.incidents = new IncidentTransactions(this.workflow, this.cargo, this.reverseArrangements);
    this.insurance = new TransportInsurance(this.workflow);
    this.claims = new TransportClaims(this.workflow);
    this.emergency = new TransportEmergencyResponse(this.workflow);
    this.incidentDrafts = new IncidentDraftTransactions(this.workflow, this.incidents);
  }
  assertReadIn(context: ExceptionsContext, record: ExceptionRecord, enterpriseId?: string) { return this.workflow.assertReadIn(context, record, enterpriseId); }
  assertReceipt(context: ExceptionsContext, receipt: Parameters<ExceptionsWorkflow["assertReceipt"]>[1]) { return this.workflow.assertReceipt(context, receipt); }
  page(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const query: OperatorExceptionsQuery = (enterpriseId === null ? ExceptionsQuery : operatorReadQuery).parse(input);
    const permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), order = await this.workflow.order(context, query.orderId);
      if (enterpriseId) await this.workflow.enterprise(context, enterpriseId, "exceptions:read"); else await this.workflow.customer(context, order);
      const supplier = enterpriseId && enterpriseId !== order.enterpriseId ? enterpriseId : undefined;
      const source = query.waybillId ? await this.workflow.waybill(context, query.waybillId) : undefined;
      if (source) {
        const { waybill } = source;
        if (waybill.id !== query.waybillId || source.order.id !== order.id || waybill.orderId !== order.id
          || waybill.tenantId !== order.tenantId || waybill.enterpriseId !== order.enterpriseId
          || enterpriseId !== waybill.operatorEnterpriseId && (enterpriseId !== order.enterpriseId || waybill.state === "draft"))
          exceptionDenied("原运单不属于当前合同及企业的签收读取范围");
      } else if (supplier) {
        const waybills = await store.waybills.waybills({ orderId: order.id });
        if (!waybills.some(value => value.operatorEnterpriseId === supplier)) exceptionDenied("没有本合同原受托运单范围");
      }
      const page = await store.exceptions.page(query, supplier, { userId: access.userId, enterpriseId });
      for (const record of page.rows) {
        if (source && (record.kind !== "delivery" || record.value.orderId !== order.id || record.value.waybillId !== source.waybill.id
          || record.value.operatorEnterpriseId !== source.waybill.operatorEnterpriseId)) exceptionDenied("签收分页包含本运单以外的原记录");
        await this.assertReadIn(context, record, enterpriseId ?? undefined);
      }
      return { ...page, rows: page.rows.map(record => projectExceptionRecord(record, enterpriseId, access.supervisionRead)) };
    });
  }
  get(principal: CorePrincipal, enterpriseId: string | null, kindInput: unknown, id: string): Promise<ExceptionRecord> {
    const kind = ExceptionRecordKind.parse(kindInput), permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, kind, id), record = { kind, value } as ExceptionRecord;
      await this.assertReadIn(context, record, enterpriseId ?? undefined); return projectExceptionRecord(record, enterpriseId, access.supervisionRead);
    });
  }
  deliveryOptions(principal: CorePrincipal, enterpriseId: string, orderId: string, waybillId?: string) {
    Id.parse(orderId);
    if (waybillId !== undefined) Id.parse(waybillId);
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), order = await this.workflow.order(context, orderId);
      await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const candidates = waybillId ? [await store.waybills.get("waybill", waybillId)] : await store.waybills.waybills({ orderId });
      const waybills = candidates.filter((value): value is Waybill => value !== undefined && value.orderId === order.id
        && value.tenantId === order.tenantId && value.enterpriseId === order.enterpriseId
        && (enterpriseId === order.enterpriseId || value.operatorEnterpriseId === enterpriseId)
        && (waybillId ? value.id === waybillId : value.state === "arrived" && Boolean(value.arrivedAt)));
      if (!waybills.length && (waybillId || enterpriseId !== order.enterpriseId)) exceptionDenied("本企业没有该合同可交付运单");
      const pickupNode = this.workflow.customerPickupNode(order), facts = await this.cargo.facts(context, order), rows = [];
      for (const candidate of waybills) {
        if (!waybillId) {
          // 整单选择只收集正向最终段，逆向实到仍沿原退回处置办理。
          if (candidate.reverseExecution) continue;
          const scope = await this.workflow.waybill(context, candidate.id);
          if (arrivalRoute(scope, scope.waybill) !== "destination") continue;
          if (await this.workflow.doorDeliveryIssueIn(context, scope.order, scope.segment.to, scope.project?.project.segments.at(-1)?.to)) continue;
        }
        const { waybill } = await this.workflow.finalWaybill(context, candidate.id);
        if (pickupNode && (pickupNode.id !== waybill.receiver.node?.id || pickupNode.version !== waybill.receiver.node?.version)) continue;
        const packing = await deliveryBoxScopeIn(context, order, waybill);
        const free = new Map(facts.positions.filter(value => value.location.kind === "waybill" && value.location.waybillId === waybill.id && value.location.phase === "arrived")
          .map(value => [value.id, positionAvailability(value, facts.reservations, facts.holds).free]));
        const boxes = packing.choices.filter(box => box.lines.every(line => {
          const available = free.get(line.positionId); return available && compare(available, decimal(line.quantity)) === 0;
        })).map(deliveryBoxOption);
        rows.push({ waybillId: waybill.id, waybillRevision: waybill.revision, number: waybill.number, arrivedAt: waybill.arrivedAt!, node: waybill.receiver.node,
          ...(boxes.length ? { boxes } : {}), positions: facts.positions.filter(value => free.has(value.id) && !packing.packed.has(value.id))
            .map(value => ({ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
              title: order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === value.lineId)?.title ?? value.lineId : value.lineId,
              unit: value.unit, available: quantity(positionAvailability(value, facts.reservations, facts.holds).free) }))
            .filter(value => compare(decimal(value.available), exact(0n)) > 0) });
      }
      const paymentCheck = await this.workflow.deliveryPaymentIn(context, order);
      const deliveryMethod = order.acceptedQuote?.terms.deliveryMethod;
      return DeliveryOptionsSchema.parse({ orderId, ...(paymentCheck ? { paymentCheck } : {}), ...(deliveryMethod ? { deliveryMethod } : {}), rows: rows.filter(value => value.positions.length || value.boxes?.length) });
    });
  }
  deliveryPreparation(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    const permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), delivery = await this.workflow.get(context, "delivery", id),
        order = await this.workflow.order(context, delivery.orderId);
      await this.assertReadIn(context, { kind: "delivery", value: delivery }, enterpriseId ?? undefined);
      // 受托方只读本批货物口径，不能借准备投影取得合同方收货授权。
      const facts = await this.cargo.facts(context, order), lines = delivery.lines.map(line => {
        const position = facts.positions.find(value => value.id === line.positionId);
        if (!position || !this.cargo.belongs(order, position)) return planConflict("原交付货物位置不存在或关系已变化");
        const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position.lineId) : undefined;
        if (!cargo || cargo.unit !== position.unit) return planConflict("原交付货物与合同口径不符");
        return { positionId: position.id, lineId: position.lineId, title: cargo.title, unit: position.unit, quantity: line.quantity };
      });
      const now = this.workflow.clock(), candidates = enterpriseId !== null && enterpriseId !== order.enterpriseId ? [] : await store.exceptions.records(order.id, "authority"),
        authorities = candidates.filter(value => value.tenantId === access.tenantId
        && value.enterpriseId === order.enterpriseId && value.customerUserId === order.customerUserId && value.state === "active"
        && Date.parse(value.validFrom) <= now.getTime() && Date.parse(value.validUntil) >= now.getTime()
        && Boolean(value.pickup) === Boolean(delivery.customerPickup)
        && lines.every(line => value.lineIds.includes(line.lineId)) && (enterpriseId !== null || value.signerUserId === access.userId));
      const paymentCheck = delivery.state === "offered" ? await this.workflow.deliveryPaymentIn(context, order) : undefined;
      if ((delivery.state === "offered" || delivery.pickupCheck) && delivery.release) {
        const { authorityId, authorityRevision, issuedAt } = delivery.release;
        await this.workflow.requireDeliveryReleaseIn(context, order, delivery, { authorityId, authorityRevision, signedAt: issuedAt });
      }
      if (delivery.pickupCheck) await this.workflow.requireDeliveryPickupIn(context, order, delivery, delivery.pickupCheck.checkedAt);
      return DeliveryPreparationSchema.parse({ delivery, lines, authorities, evaluatedAt: now.toISOString(), ...(paymentCheck ? { paymentCheck } : {}) });
    });
  }
  /** 客户决定和企业实际处置都显示原位置的货名及单位，不让数量脱离原货物口径。 */
  dispositionPreparation(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    const permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), disposition = await this.workflow.get(context, "disposition", id),
        order = await this.workflow.order(context, disposition.orderId);
      await this.assertReadIn(context, { kind: "disposition", value: disposition }, enterpriseId ?? undefined);
      const facts = await this.cargo.facts(context, order), lines = disposition.lines.map(line => {
        const position = facts.positions.find(value => value.id === line.positionId), cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position?.lineId) : undefined;
        if (!position || !this.cargo.belongs(order, position) || !cargo || cargo.unit !== position.unit) return planConflict("原处置货物与合同口径不符");
        return { positionId: position.id, lineId: position.lineId, title: cargo.title, unit: position.unit, quantity: line.quantity };
      });
      return DispositionPreparationSchema.parse({ disposition, lines });
    });
  }
  dispositionOptions(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), incident = await this.workflow.get(context, "incident", id),
        order = await this.workflow.order(context, incident.orderId);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:read");
      const facts = await this.cargo.facts(context, order), positions = facts.positions.filter(value => compare(decimal(value.quantity), exact(0n)) > 0
        && (!incident.affected.length || incident.affected.some(line => line.positionId === value.id)));
      return DispositionOptionsSchema.parse({ orderId: order.id, incidentId: incident.id, incidentRevision: incident.revision,
        ...(order.projectScope ? { projectId: order.projectScope.projectId } : {}),
        positions: positions.map(({ id, revision, batchId, lineId, unit, quantity, location }) => ({ id, revision, batchId, lineId, unit, quantity, location,
          title: order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === lineId)?.title ?? lineId : lineId })),
        holds: facts.holds.filter(value => value.sourceId === incident.id && value.state === "frozen" && positions.some(position => position.id === value.positionId))
          .map(({ id, revision, positionId, lineId, unit, quantity, sourceId, state, reason }) => ({ id, revision, positionId, lineId, unit, quantity, sourceId, state, reason })) });
    });
  }
  /** 供原结单/财务调用；调用者须已核原对象读权，返回真实数量及未完事项，不推定单证或账务完成。 */
  async fulfillmentIn(context: ExceptionsContext, orderId: string): Promise<FulfillmentStatus> {
    return (await this.fulfillmentObservationIn(context, orderId)).status;
  }
  /** 报表核对截止时间时只消费本次判定的版本时间，避免用截止后才解决的异常回填历史。 */
  async fulfillmentObservationIn(context: ExceptionsContext, orderId: string) {
    this.workflow.context(context.principal, context); const order = await this.workflow.order(context, orderId), facts = await this.cargo.facts(context, order),
      incidents = await context.store.exceptions.records(orderId, "incident"), deliveries = await context.store.exceptions.records(orderId, "delivery"), dispositions = await context.store.exceptions.records(orderId, "disposition"),
      changes = await context.store.exceptions.records(orderId, "change_request"), claims = await context.store.exceptions.records(orderId, "claim"), emergencies = await context.store.exceptions.records(orderId, "emergency");
    const release = order.trunkFailureRelease;
    if (release?.transport.physicalDisposition === "origin_returned_before_departure")
      await assertTrunkFailureReleaseIn(context, release.releasedShare, undefined, this.workflow.dependencies.orders?.workflow.dependencies.trunkFailures);
    const releasedOrigins = new Set(release?.transport.originReturns?.map(value => value.dispositionId) ?? []);
    const releasedContract = facts.projectRelease?.kind === "contract_adjustment" ? facts.projectRelease.reference : null;
    const byRequest = new Map(facts.releasedContracts.map(reference => [reference.requestId, reference]));
    const appliedReleases = new Set(changes.filter(value => {
      const reference = byRequest.get(value.id), execution = value.agreement?.contractExecution;
      return reference && value.state === "agreement_accepted" && value.agreement?.executionStatus === "contract_applied"
        && execution?.operationId === reference.operationId && execution.adjustmentId === reference.adjustmentId
        && execution.orderId === order.id && execution.orderRevision === reference.orderRevision && execution.agreementHash === reference.agreementHash;
    }).map(value => value.id));
    const completedReturns = new Set<string>(), completedTermChanges = new Set<string>();
    const deliveryObligations = order.returnedDeliveryTerminations?.length ? remainingDeliveryObligations(order) : [];
    for (const term of order.returnedDeliveryTerminations ?? []) {
      const returned = dispositions.find(value => value.id === term.returnedDelivery.dispositionId), change = changes.find(value => value.id === term.requestId),
        execution = change?.agreement?.contractExecution, observed = await context.store.exceptions.operation(term.operationId),
        result = observed.status === "recorded" ? observed.receipt.contractAdjustment : undefined;
      if (!returned || returned.revision !== term.returnedDelivery.dispositionRevision || returned.kind !== "confirmed_return" || returned.state !== "executed"
        || returned.reverseReturnConfirmation?.operationId !== term.returnedDelivery.confirmationOperationId
        || change?.state !== "agreement_accepted" || change.agreement?.executionStatus !== "contract_applied" || execution?.operationId !== term.operationId
        || execution?.adjustmentId !== term.id || execution?.orderRevision !== term.resultOrderRevision
        || observed.status !== "recorded" || observed.receipt.action !== "apply_change_contract" || observed.receipt.actorId !== term.appliedBy
        || result?.adjustmentId !== term.id || result.requestId !== term.requestId || result.orderRevision !== term.resultOrderRevision
        || observed.receipt.operationId !== term.operationId || observed.receipt.orderId !== orderId || result.orderId !== orderId
        || JSON.stringify(result.returnedDelivery) !== JSON.stringify(term.returnedDelivery))
        return planConflict("本合同存在未能核对的交付终止记录，请核实原退回、变更及合同实施凭证");
      await this.workflow.assertReceiptFactsIn(context, observed.receipt);
      completedReturns.add(returned.id); completedTermChanges.add(change.id);
    }
    // 只有原重订或本批可核的交付终止实施结果可以核消对应待办。
    const pendingChanges = changes.filter(value => !appliedReleases.has(value.id) && !completedTermChanges.has(value.id)
      && ["submitted", "reviewing", "agreement_offered", "agreement_accepted"].includes(value.state));
    const openIncidentIds = incidents.filter(value => value.state === "open").map(value => value.id), pendingDeliveryIds = deliveries.filter(value => ["offered", "proxy_pending_verify", "proxy_disputed"].includes(value.state)).map(value => value.id),
      pendingDispositionIds = dispositions.filter(value => ["proposed", "accepted"].includes(value.state)).map(value => value.id),
      // 实物已退回不证明合同义务已减免；原合同实施须提供对应处置回链后才能另行核结。
      pendingOriginReturnDispositionIds = dispositions.filter(value => value.kind === "origin_return" && value.state === "executed" && !releasedOrigins.has(value.id)).map(value => value.id),
      uncollectedStarts = new Set(dispositions.filter(value => value.kind === "reverse_uncollected" && value.state === "executed").map(value => value.id)),
      pendingUncollectedReturnDispositionIds = dispositions.filter(value => value.kind === "confirmed_return" && value.state === "executed"
        && value.reversePickupDispositionId && uncollectedStarts.has(value.reversePickupDispositionId) && !completedReturns.has(value.id)).map(value => value.id),
      pendingChangeRequestIds = pendingChanges.filter(value => context.principal.audience !== "client" || value.operatorEnterpriseId === value.enterpriseId).map(value => value.id),
      pendingClaimIds = claims.filter(value => ["submitted", "offered"].includes(value.state) && (context.principal.audience !== "client" || value.direction === "customer_compensation")).map(value => value.id),
      pendingEmergencyIds = emergencies.filter(value => value.state !== "closed").map(value => value.id), rawBalances = contractFulfillmentBalances(order, facts),
      balances = rawBalances.map(balance => {
        const ledger = deliveryObligations.find(value => value.lineId === balance.lineId && value.unit === balance.unit);
        if (!ledger || compare(ledger.terminated, exact(0n)) === 0) return balance;
        if (compare(ledger.terminated, decimal(balance.returned)) > 0 || compare(decimal(balance.delivered), ledger.required) > 0)
          return planConflict("原交付终止量与实际退回或净交付不符");
        return { ...balance, terminatedDelivery: quantity(ledger.terminated), requiredDelivery: quantity(ledger.required) };
      }),
      quantitySettled = balances.length > 0 && balances.every(value => [value.unreceived, value.atNodes, value.inCustody].every(amount => compare(decimal(amount), exact(0n)) === 0));
    const transportClear = quantitySettled && !pendingOriginReturnDispositionIds.length && !pendingUncollectedReturnDispositionIds.length && !openIncidentIds.length && !pendingDeliveryIds.length
      && !pendingDispositionIds.length && !pendingChanges.length && !claims.some(value => ["submitted", "offered"].includes(value.state)) && !pendingEmergencyIds.length;
    const freeOfCustodyCommitments = !facts.holds.some(value => value.state === "frozen") && !facts.reservations.some(value => value.state === "reserved"),
      releaseClear = transportClear && (!releasedContract || appliedReleases.has(releasedContract.requestId)) && freeOfCustodyCommitments;
    const status = FulfillmentStatusSchema.parse({ orderId, quantitySettled,
      fulfillmentComplete: !completedReturns.size && !facts.projectRelease && order.state === "customer_confirmed" && transportClear,
      ...(completedReturns.size ? { deliveryTerminationStatus: transportClear && freeOfCustodyCommitments ? "transport_cleared" : "pending_transport" } : {}),
      ...(facts.projectRelease ? { projectReleaseStatus: releaseClear ? "cleared" : "pending_transport" } : {}),
      ...(facts.project ? { projectId: facts.project.id } : {}), pendingOriginReturnDispositionIds,
      ...(pendingUncollectedReturnDispositionIds.length ? { pendingUncollectedReturnDispositionIds } : {}), openIncidentIds, pendingDeliveryIds, pendingDispositionIds, pendingChangeRequestIds, pendingClaimIds, pendingEmergencyIds, balances });
    const observed: { updatedAt: string }[] = [order, ...facts.allPositions, ...facts.movements, ...facts.holds, ...facts.reservations,
      ...incidents, ...deliveries, ...dispositions, ...changes, ...claims, ...emergencies];
    if (facts.project) observed.push(facts.project);
    const updatedAt = observed.reduce((last, item) => Date.parse(item.updatedAt) > Date.parse(last) ? item.updatedAt : last, order.updatedAt);
    return { status, updatedAt };
  }
  fulfillment(principal: CorePrincipal, enterpriseId: string | null, orderId: string) {
    const permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), order = await this.workflow.order(context, orderId);
      if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, "exceptions:read"); else await this.workflow.customer(context, order);
      const result = await this.fulfillmentIn(context, orderId);
      if (enterpriseId !== null || !order.projectScope) return result;
      const project = await this.workflow.project(context, order), orders = await store.orders.projectOrders(project!.id);
      // 项目货主可汇总自己的各合同；任一合同撤权不借汇总绕过。企业本合同入口不取得此跨企业投影。
      for (const contract of orders.filter(value => project!.contractIds.includes(value.id))) await this.workflow.customer(context, contract);
      return FulfillmentStatusSchema.parse({ ...result, project: await this.projectFulfillmentIn(context, project!.id) });
    });
  }
  /** 原对象调用者须先核项目汇总权；只读唯一货物量及逐合同状态，不暴露价格、联系人或内部异常原件。 */
  async projectFulfillmentIn(context: ExceptionsContext, projectId: string): Promise<ProjectFulfillmentStatus> {
    this.workflow.context(context.principal, context);
    const project = await context.store.orders.project(Id.parse(projectId));
    if (!project || project.tenantId !== context.access.tenantId) planConflict("原联运项目不存在或不可见");
    const orders = (await context.store.orders.projectOrders(project.id)).filter(value => project.contractIds.includes(value.id));
    if (!orders.length || orders.length !== project.contractIds.length) planConflict("项目合同来源尚不完整");
    const contracts: ProjectFulfillmentStatus["contracts"] = [];
    for (const order of orders) {
      const current = await this.workflow.order(context, order.id);
      if (current.projectScope?.projectId !== project.id || current.customerUserId !== project.requesterUserId) planConflict("项目合同与货主关系不符");
      const result = await this.fulfillmentIn(context, current.id);
      contracts.push({ orderId: current.id, enterpriseId: current.enterpriseId, number: current.internalNumber,
        quantitySettled: result.quantitySettled, fulfillmentComplete: result.fulfillmentComplete,
        ...(result.projectReleaseStatus ? { projectReleaseStatus: result.projectReleaseStatus } : {}),
        ...(result.deliveryTerminationStatus ? { deliveryTerminationStatus: result.deliveryTerminationStatus } : {}) });
    }
    const facts = await this.cargo.facts(context, orders[0]);
    if (facts.project?.id !== project.id) planConflict("项目汇总不得读取旧合同位置账");
    const quantitySettled = facts.balances.length > 0 && facts.balances.every(value => value.quantitySettled);
    return ProjectFulfillmentStatusSchema.parse({ projectId, quantitySettled,
      fulfillmentComplete: quantitySettled && project.state === "contracted" && contracts.some(value => value.fulfillmentComplete)
        && contracts.every(value => value.fulfillmentComplete || value.projectReleaseStatus === "cleared"), contracts,
      balances: facts.balances.map(({ lineId, unit, contracted, received, unreceived, delivered, returned, lost, atNodes, inCustody }) =>
        ({ lineId, unit, contracted, received, unreceived, delivered, returned, lost, atNodes, inCustody })) });
  }
  readReceipt(principal: CorePrincipal, enterpriseId: string | null, operationId: string) {
    const permission = enterpriseId ? "exceptions:read" : "orders:self"; Id.parse(operationId);
    return this.workflow.execution.run({ principal, permission, purpose: "original_receipt" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); this.workflow.require(context, permission);
      if (enterpriseId) await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const original = await store.exceptions.operation(operationId);
      if (original.status !== "recorded") return ExceptionsReceiptLookup.parse({ status: "unavailable" });
      if (original.receipt.actorId !== access.userId || original.receipt.actorEnterpriseId !== enterpriseId) planConflict("原异常收据不属于当前本人办理入口");
      await this.assertReceipt(context, original.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      return ExceptionsReceiptLookup.parse({ status: "recorded", receipt });
    });
  }
}
