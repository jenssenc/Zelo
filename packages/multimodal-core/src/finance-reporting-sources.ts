/** 报表从原订单、计划和运单版本读取；当前权限与历史截止分别核对，不复制经营事实或猜测缺失计量。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import { publicationsIn, publicationPrefix, publicationReferenceIn } from "./reporting/freight-publications";
import { adoptionFactIn, adoptionPrefix, adoptionReferenceIn } from "./reporting/route-adoptions";
import { capacityReferenceIn, completedTripIn, tripReceiptsIn } from "./reporting/trip-capacity";
import { performanceReferenceIn, tripPerformance } from "./reporting/trip-performance";
import { contractEffectiveAt, firstReceiptsIn, fulfillmentAt, loadedTonnes, receiptReferenceIn, tripConsumption, type ReportServices } from "./reporting/transport-facts";
import { financeContext } from "./finance-sources";
import { financialProjectSnapshot } from "./finance-payment-sources";
import { ReportingDataset, type ReportingBusinessFact } from "./reporting/sources";
import type { ReportingSources } from "./reporting/ports";
import { knownBy, reportReference, reportingConflict } from "./reporting/rules";
import type { Waybill } from "./waybills/contracts";
import { assertOperationsObject } from "./operations-sources";
import { assertStatisticalObject, usesStatisticalScope } from "./reporting/statistics-scope";

async function atCutoff<T extends { revision: number; createdAt: string; updatedAt: string }>(current: T, cutoff: string,
  version: (revision: number) => Promise<T | undefined>): Promise<T | undefined> {
  if (!knownBy(current.createdAt, cutoff)) return undefined;
  for (let revision = current.revision; revision >= 1; revision--) {
    const value = revision === current.revision ? current : await version(revision);
    if (!value) throw new MultimodalError("state_conflict", "原报表来源缺少历史修订，不能用当前资料替代");
    if (knownBy(value.updatedAt, cutoff)) return value;
  }
  throw new MultimodalError("state_conflict", "原业务创建时间与历史版本不一致");
}
/** 确认全范围后才允许输出订单数、营业额和空账。分页漂移、缺页或重复对象都拒绝本次汇总。 */
async function* pages<T>(read: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>, identity: (row: T) => string) {
  const seen = new Set<string>(), limit = 100;
  let total: number | undefined;
  for (let offset = 0; ; offset += limit) {
    const page = await read(offset, limit);
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && page.total !== total
      || page.rows.length !== Math.min(limit, page.total - offset)) return reportingConflict("报表原对象分页缺失或总数已变化");
    total = page.total;
    for (const row of page.rows) {
      const id = identity(row);
      if (seen.has(id)) return reportingConflict("报表来源分页含重复对象");
      seen.add(id);
    }
    yield page.rows;
    if (seen.size === total) return;
  }
}

export function createMultimodalReportingSources(services: () => ReportServices, financialReference: ReportingSources["reference"]) {
  const sources: Pick<ReportingSources, "reference" | "dataset" | "supervisionEnterprises"> & { costPeriodReference: ReportingSources["reference"] } = {
    async supervisionEnterprises(store, access) {
      if (!access.supervisionRead || access.dataScope !== "all" || !access.reportingPermissions?.includes("reporting:read"))
        throw new MultimodalError("denied", "政府汇总须有当前全平台监管与报表权限");
      const ids: string[] = [];
      for (const state of ["active", "suspended"] as const) {
        for await (const rows of pages((offset, limit) => store.page({ offset, limit, state }, access), row => row.id)) {
          for (const row of rows) {
            if (row.tenantId !== access.tenantId || row.state !== state)
              throw new MultimodalError("denied", "监管企业不属于当前租户或有效统计范围");
            ids.push(row.id);
          }
        }
      }
      return ids;
    },
    async dataset(store, access, enterpriseIds, query) {
      const context = financeContext(store, access), service = services();
      const statisticalScope = usesStatisticalScope(context);
      const businesses: ReportingBusinessFact[] = [], segments: ReportingDataset["segments"] = [], trips: ReportingDataset["trips"] = [];
      const capacities: ReportingDataset["capacities"] = [];
      const performance: ReportingDataset["performance"] = [];
      const internalPerformance = !statisticalScope && !access.globalRead;
      const freight: ReportingDataset["freight"] = [], versions: string[] = [];
      const plans = context.store.routePlans;
      const readAdoptions = plans?.adoptions?.bind(plans);
      const canReadAdoptions = statisticalScope || context.access.optimizationPermissions?.includes("optimization:read")
        && context.access.planPermissions?.includes("plans:read") && context.access.waybillPermissions?.includes("waybills:read");
      const coverage: ReportingDataset["coverage"] = { businesses: "complete", contracts: "complete", completions: "complete",
        firstReceipts: "complete", publications: "complete", segments: "incomplete", trips: "complete",
        freight: readAdoptions && canReadAdoptions ? "complete" : "unavailable",
        capacities: context.store.waybills.tripReceipts ? "complete" : "unavailable", transfers: "unavailable",
        performance: internalPerformance ? "complete" : "unavailable" };
      for (const enterpriseId of enterpriseIds) {
        if (statisticalScope) {
          const enterprise = await store.find(enterpriseId);
          if (!enterprise) throw new MultimodalError("denied", "当前统计企业已不可见");
          assertStatisticalObject(context, enterpriseId, { tenantId: enterprise.tenantId, enterpriseId: enterprise.id });
          if (context.access.supervisionRead && !context.access.operationsRead && !["active", "suspended"].includes(enterprise.state))
            throw new MultimodalError("denied", "监管统计对象须为已开通或暂停新增业务的企业");
        } else await service.orders.workflow.enterprise(context, enterpriseId, "orders:read");
        const readInvitations = async (offset: number, limit: number) => {
          const page = await context.store.orders.page({ kind: "inquiry", enterpriseId, offset, limit }, { kind: "enterprise", enterpriseId });
          return { total: page.total, rows: page.rows.map(document => {
            if (document.kind !== "inquiry") return reportingConflict("原询价分页返回了其他业务类型");
            return document.value;
          }) };
        };
        const publications = await publicationsIn(context, service, enterpriseId, query.cutoff, pages(readInvitations, row => row.id));
        if (!publications.complete) coverage.publications = "incomplete";
        for (const row of publications.rows) {
          freight.push(row);
          versions.push(JSON.stringify(["publication", enterpriseId, row.eventKey, row.reference.version]));
        }
        const businessOrders = new Set<string>();
        const readOrders = (offset: number, limit: number) => context.store.orders.page({ kind: "order", enterpriseId, offset, limit }, { kind: "enterprise", enterpriseId });
        for await (const rows of pages(readOrders, row => row.value.id)) {
          for (const document of rows) {
            if (document.kind !== "order") throw new MultimodalError("state_conflict", "原合同分页返回了其他业务类型");
            if (statisticalScope) assertStatisticalObject(context, enterpriseId, document.value);
            else await service.orders.assertReadIn(context, document, "enterprise", enterpriseId);
            const order = await atCutoff(document.value, query.cutoff, revision => context.store.orders.version("order", document.value.id, revision));
            if (!order) continue;
            if (order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId || order.id !== document.value.id)
              throw new MultimodalError("denied", "报表合同历史版本与原企业或租户不符");
            businessOrders.add(order.id); versions.push(`order:${order.id}:${order.revision}`);
            const bills: Waybill[] = [];
            for (const current of await context.store.waybills.waybills({ orderId: order.id })) {
              if (current.state === "draft" || current.state === "deleted") continue;
              if (statisticalScope) assertStatisticalObject(context, enterpriseId, current);
              else await service.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: current });
              const bill = await atCutoff(current, query.cutoff, revision => context.store.waybills.version("waybill", current.id, revision));
              if (!bill || ["draft", "deleted", "cancelled"].includes(bill.state)) continue;
              if (bill.id !== current.id || bill.tenantId !== access.tenantId || bill.orderId !== order.id || bill.enterpriseId !== enterpriseId)
                throw new MultimodalError("denied", "报表运单历史版本不属于原合同或企业");
              bills.push(bill); versions.push(`waybill:${bill.id}:${bill.revision}`);
              segments.push({ reference: reportReference(enterpriseId, "waybill", bill.id, bill.revision), business: { kind: order.kind, id: order.id }, mode: bill.mode,
                departedAt: bill.departedAt, arrivedAt: bill.arrivedAt, actualTonnes: loadedTonnes(bill), actualDistanceKm: null, fuelQuantity: null, fuelUnit: null, empty: null });
            }
            const plannedModes = new Set<Waybill["mode"]>();
            if (order.projectScope && order.acceptedAt) {
              const { projectId } = order.projectScope;
              if (!statisticalScope) await service.transportPlans.workflow.enterprise(context, enterpriseId, "plans:read");
              const repository = context.store.transportPlans.projects;
              for (const current of await repository.records(projectId, "plan")) {
                const plan = await atCutoff(current, query.cutoff, revision => repository.version("plan", current.id, revision));
                if (plan?.state !== "confirmed") continue;
                if (plan.tenantId !== access.tenantId || plan.projectId !== projectId || plan.id !== current.id)
                  throw new MultimodalError("denied", "原计划历史版本不属于当前项目");
                const own = new Set(plan.bindings.filter(binding => binding.orderId === order.id).flatMap(binding => binding.flowIds));
                const segmentIds = new Set(plan.flows.filter(flow => own.has(flow.id)).map(flow => flow.segmentId));
                for (const segment of plan.segments) if (segmentIds.has(segment.id)) plannedModes.add(segment.mode);
                if (segmentIds.size) versions.push("project-plan:" + plan.id + ":" + plan.revision);
              }
            } else for (const current of await context.store.transportPlans.records(order.id, "plan")) {
              if (statisticalScope) assertStatisticalObject(context, enterpriseId, current);
              else await service.transportPlans.assertReadIn(context, { kind: "plan", value: current }, enterpriseId, "owner");
              const plan = await atCutoff(current, query.cutoff, revision => context.store.transportPlans.version("plan", current.id, revision));
              if (plan?.state !== "confirmed") continue;
              if (plan.tenantId !== access.tenantId || plan.enterpriseId !== enterpriseId || plan.orderId !== order.id || plan.id !== current.id)
                throw new MultimodalError("denied", "原计划历史版本不属于当前合同");
              for (const segment of plan.segments) plannedModes.add(segment.mode);
              versions.push("plan:" + plan.id + ":" + plan.revision);
            }
            const departed = bills.flatMap(value => value.departedAt ? [value.departedAt] : []).sort();
            const quote = order.acceptedQuote, payload = order.payload, project = financialProjectSnapshot(order);
            const effectiveAt = contractEffectiveAt(order, query.cutoff);
            if (effectiveAt === undefined) coverage.contracts = "incomplete";
            const receipts = await firstReceiptsIn(context, service, order, query.cutoff);
            if (!receipts.complete) coverage.firstReceipts = "incomplete";
            for (const row of receipts.rows) {
              freight.push(row);
              versions.push("receipt:" + row.reference.id + ":" + row.reference.version);
            }
            const fulfillment = await fulfillmentAt(context, service, order, query.cutoff);
            if (!fulfillment.complete) coverage.completions = "incomplete";
            businesses.push({ enterpriseId, demandId: order.demandId, business: { kind: order.kind, id: order.id }, customerId: order.customerId,
              routeId: payload.kind === "transport" ? payload.serviceRoute?.id ?? null : null,
              originRegion: payload.kind === "transport" ? payload.origin.region : payload.contact.region,
              destinationRegion: payload.kind === "transport" ? payload.destination.region : payload.contact.region,
              plannedModes: [...plannedModes], actualModes: [...new Set(bills.filter(value => value.departedAt).map(value => value.mode))],
              sourceVersion: String(order.revision), createdAt: order.createdAt, effectiveAt: effectiveAt ?? null, departedAt: departed[0] ?? null, completedAt: fulfillment.completedAt,
              state: order.state === "cancelled" ? "cancelled" : fulfillment.completedAt ? "completed" : "active", hasInTransit: bills.some(value => value.state === "departed"),
              hasWaiting: bills.some(value => value.state === "loaded") || fulfillment.hasWaiting, customerMaster: true, onlineAccepted: Boolean(order.acceptedAt && order.acceptedBy),
              transactionGross: order.benefitReservation?.snapshot.discounted.gross ?? quote?.calculation?.totals?.gross ?? null,
              costComplete: null, incomeCostBasisCompatible: null,
              project: project ? { projectId: project.projectId, transactionMode: project.mode, contractOrderId: order.id,
                serviceScopeId: project.scopeId, sourceVersion: String(order.revision), sourceUpdatedAt: order.updatedAt } : null,
              contractOrigin: order.acceptedAt && order.acceptedBy ? "online" : null });
          }
        }
        if (readAdoptions && canReadAdoptions) {
          const read = (offset: number, limit: number) => readAdoptions(enterpriseId, offset, limit);
          for await (const rows of pages(read, row => row.id)) {
            for (const row of rows) {
              const fact = await adoptionFactIn(context, service, enterpriseId, row, query.cutoff);
              if (!fact) continue;
              if (!businessOrders.has(fact.business.id)) return reportingConflict("采用计划缺少本企业截止时原合同");
              freight.push(fact);
              versions.push(JSON.stringify(["adoption", enterpriseId, fact.eventKey, fact.reference.id, fact.reference.version]));
            }
          }
        }
        // 趟次按承运企业原对象只计一次；不能按每张运单复制一份趟次。
        const readTrips = (offset: number, limit: number) => context.store.waybills.page(enterpriseId, { kind: "trip", offset, limit });
        for await (const rows of pages(readTrips, row => row.value.id)) {
          const completed = rows.filter(row => row.value.state === "completed" && knownBy(row.value.updatedAt, query.cutoff));
          const receipts = await tripReceiptsIn(context, enterpriseId, completed.map(row => row.value.id));
          for (const record of rows) {
            if (record.kind !== "trip") throw new MultimodalError("state_conflict", "原趟次分页返回类型不符");
            if (statisticalScope) assertStatisticalObject(context, enterpriseId, record.value);
            else await service.waybills.assertReadIn(context, enterpriseId, record);
            const trip = await atCutoff(record.value, query.cutoff, revision => context.store.waybills.version("trip", record.value.id, revision));
            if (!trip || !["completed", "arrived", "departed"].includes(trip.state)) continue;
            if (trip.state !== "completed" && !internalPerformance) continue;
            if (trip.id !== record.value.id || trip.tenantId !== access.tenantId || trip.enterpriseId !== enterpriseId)
              throw new MultimodalError("denied", "报表趟次历史版本不属于原承运企业");
            if (!trip.actualDepartureAt || trip.state !== "departed" && !trip.actualArrivalAt) {
              if (trip.state === "completed") coverage.trips = "incomplete";
              if (internalPerformance) coverage.performance = "incomplete";
              continue;
            }
            const loaded: Waybill[] = [];
            const linked: ReportingDataset["trips"][number]["businesses"] = [];
            for (const bill of await context.store.waybills.waybills({ tripId: trip.id })) {
              if (bill.operatorEnterpriseId !== enterpriseId || bill.tenantId !== access.tenantId) throw new MultimodalError("denied", "趟次关联运单超出原承运企业");
              if (["cancelled", "deleted"].includes(bill.state)) continue;
              if (statisticalScope) assertStatisticalObject(context, enterpriseId, bill);
              else await service.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
              const original = await atCutoff(bill, query.cutoff, revision => context.store.waybills.version("waybill", bill.id, revision));
              if (original?.tripId !== trip.id || !original.departedAt) continue;
              if (original.tenantId !== access.tenantId || original.operatorEnterpriseId !== enterpriseId || original.id !== bill.id || original.orderId !== bill.orderId)
                throw new MultimodalError("denied", "趟次所用历史运单与原承运范围不符");
              if (original.mode !== trip.assignment.mode) return reportingConflict("趟次与实际发运方式不符");
              loaded.push(original);
              if (businessOrders.has(bill.orderId) && !linked.some(value => value.id === bill.orderId))
                linked.push({ kind: "transport", id: bill.orderId });
            }
            versions.push(`trip:${trip.id}:${trip.revision}`);
            if (internalPerformance) performance.push(...tripPerformance(trip, linked));
            if (trip.state !== "completed" || !trip.actualArrivalAt) continue;
            const history = await completedTripIn(context, trip, receipts.get(trip.id), query.timeZone, loaded);
            if (!history?.rows.length && coverage.capacities !== "unavailable") coverage.capacities = "incomplete";
            if (history) {
              capacities.push(...history.rows);
              versions.push(...history.occupied.map(row => "capacity:" + row.id + ":" + row.revision));
            }
            const verified = history?.empty === true || loaded.length > 0 && loaded.every(bill => loadedTonnes(bill) !== null);
            const consumption = tripConsumption(trip, loaded);
            if (history?.teu !== undefined || loaded.some(bill => bill.boxCapacityTargets?.length)) {
              consumption.push({ unit: "TEU", quantity: history?.teu ?? null });
            }
            trips.push({ reference: reportReference(enterpriseId, "trip", trip.id, trip.revision), mode: trip.assignment.mode, businesses: linked,
              completedAt: trip.actualArrivalAt, loadingVerified: verified, emptyThroughout: verified ? loaded.length === 0 : null,
              emptyDistanceKm: null, consumption });
          }
        }
      }
      return ReportingDataset.parse({ tenantId: access.tenantId, enterpriseIds: [...enterpriseIds], cutoff: query.cutoff,
        sourceVersion: createHash("sha256").update(JSON.stringify(versions.sort())).digest("hex"), businesses, segments, trips,
        freight, coverage, capacities, transfers: [], performance, weights: null,
        missing: ["实测里程、能耗和完整成本依据待核", "运力仅覆盖已结束趟次的实配承载资源，未含闲置运力和场站能力"] });
    },
    async costPeriodReference(store, access, reference) {
      if (!access.supervisionRead || access.operationsRead) return financialReference(store, access, reference);
      if (reference.kind !== "charge") return undefined;
      const context = financeContext(store, access);
      const charge = await store.settlements.charge(reference.enterpriseId, reference.id);
      if (!charge || charge.id !== reference.id || charge.direction !== "payable" || charge.state !== "confirmed"
        || String(charge.revision) !== reference.version) return undefined;
      assertStatisticalObject(context, reference.enterpriseId, charge);
      const order = await context.store.orders.get("order", charge.business.id);
      if (!order || order.id !== charge.business.id || order.tenantId !== access.tenantId || order.kind !== charge.business.kind) return undefined;
      assertStatisticalObject(context, reference.enterpriseId, order);
      return { tenantId: charge.tenantId, enterpriseId: charge.enterpriseId, reference, sourceVersion: reference.version,
        fields: [{ label: "原费用", value: charge.id }, { label: "原合同", value: order.id },
          { label: "修订", value: reference.version }, { label: "原含税金额", value: charge.amounts.gross }], attachments: [] };
    },
    async reference(store, access, reference) {
      if (["charge", "revenue", "allocation", "cost", "invoice"].includes(reference.kind)) {
        return financialReference(store, access, reference);
      }
      const context = financeContext(store, access), revision = Number(reference.version);
      if (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== reference.version) return undefined;
      if (reference.kind === "capacity") return capacityReferenceIn(context, services(), reference);
      if (reference.kind === "performance") return performanceReferenceIn(context, services(), reference);
      let value: { id: string; revision: number; tenantId: string; enterpriseId: string; operatorEnterpriseId?: string } | undefined;
      if (reference.kind === "freight") {
        if (reference.id.startsWith(adoptionPrefix)) return adoptionReferenceIn(context, services(), reference);
        if (reference.id.startsWith(publicationPrefix)) return publicationReferenceIn(context, services(), reference);
        return receiptReferenceIn(context, services(), reference.enterpriseId, reference.id, revision);
      }
      if (reference.kind === "order") {
        const current = await context.store.orders.get("order", reference.id); if (!current) return undefined;
        if (context.access.operationsRead) assertOperationsObject(context.access, reference.enterpriseId, current);
        else await services().orders.assertReadIn(context, { kind: "order", value: current }, "enterprise", reference.enterpriseId);
        value = await context.store.orders.version("order", reference.id, revision);
      } else if (reference.kind === "waybill" || reference.kind === "trip") {
        const kind = reference.kind, current = await context.store.waybills.get(kind, reference.id); if (!current) return undefined;
        if (context.access.operationsRead) assertOperationsObject(context.access, reference.enterpriseId, current);
        else await services().waybills.assertReadIn(context, reference.enterpriseId, kind === "waybill" ? { kind, value: current as Waybill } : { kind, value: current as import("./waybills/contracts").Trip });
        value = await context.store.waybills.version(kind, reference.id, revision);
      }
      if (!value || value.id !== reference.id || value.tenantId !== access.tenantId || value.revision !== revision
        || value.enterpriseId !== reference.enterpriseId && value.operatorEnterpriseId !== reference.enterpriseId) return undefined;
      const fields: Array<{ label: string; value: string | null }> = [{ label: "原对象", value: value.id }, { label: "修订", value: String(value.revision) }];
      for (const key of ["internalNumber", "number", "state", "createdAt", "updatedAt", "acceptedAt", "departedAt", "arrivedAt", "evidence"] as const) {
        const datum = key in value ? (value as unknown as Record<string, unknown>)[key] : undefined;
        if (datum === null || typeof datum === "string") fields.push({ label: key, value: datum });
      }
      return { tenantId: access.tenantId, enterpriseId: reference.enterpriseId, reference, sourceVersion: reference.version, fields, attachments: [] };
    }
  };
  return sources;
}
