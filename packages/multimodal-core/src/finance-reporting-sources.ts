/** 报表从原订单、计划和运单版本读取；当前权限与历史截止分别核对，不复制经营事实或猜测缺失计量。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { MultimodalService } from "./service";
import { financeContext } from "./finance-sources";
import { financialProjectSnapshot } from "./finance-payment-sources";
import { ReportingDataset, type ReportingBusinessFact } from "./reporting/sources";
import type { ReportingSources } from "./reporting/ports";
import { knownBy, reportReference } from "./reporting/rules";
import type { Order } from "./orders/contracts";
import type { Waybill } from "./waybills/contracts";
import { assertOperationsObject, requirePlatformOperations } from "./operations-sources";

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
export function createMultimodalReportingSources(services: () => Pick<MultimodalService, "orders" | "transportPlans" | "waybills">): Partial<ReportingSources> {
  return {
    async supervisionEnterprises(store, access) {
      if (!access.supervisionRead || access.dataScope !== "all") throw new MultimodalError("denied", "政府汇总须有当前全平台监管权限");
      const ids: string[] = [];
      for (let offset = 0; ; offset += 100) {
        const page = await store.page({ offset, limit: 100 }, access); ids.push(...page.rows.map(value => value.id));
        if (offset + page.rows.length >= page.total) return ids;
        if (!page.rows.length) throw new MultimodalError("state_conflict", "企业范围分页不完整");
      }
    },
    async dataset(store, access, enterpriseIds, query) {
      const context = financeContext(store, access), service = services();
      const businesses: ReportingBusinessFact[] = [], segments: ReportingDataset["segments"] = [], trips: ReportingDataset["trips"] = [];
      const businessOrders = new Map<string, Order>(), versions: string[] = [];
      for (const enterpriseId of enterpriseIds) {
        if (context.access.operationsRead) {
          const enterprise = await store.find(enterpriseId);
          if (!enterprise) throw new MultimodalError("denied", "当前运营企业已不可见");
          assertOperationsObject(context.access, enterpriseId, { tenantId: enterprise.tenantId, enterpriseId: enterprise.id });
        } else await service.orders.workflow.enterprise(context, enterpriseId, "orders:read");
        for (let offset = 0; ; offset += 100) {
          const page = await context.store.orders.page({ kind: "order", enterpriseId, offset, limit: 100 }, { kind: "enterprise", enterpriseId });
          for (const document of page.rows) {
            if (document.kind !== "order") throw new MultimodalError("state_conflict", "原合同分页返回了其他业务类型");
            if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, document.value);
            else await service.orders.assertReadIn(context, document, "enterprise", enterpriseId);
            const order = await atCutoff(document.value, query.cutoff, revision => context.store.orders.version("order", document.value.id, revision));
            if (!order) continue;
            businessOrders.set(order.id, order); versions.push(`order:${order.id}:${order.revision}`);
            const bills: Waybill[] = [];
            for (const current of await context.store.waybills.waybills({ orderId: order.id })) {
              if (current.state === "draft" || current.state === "deleted") continue;
              if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, current);
              else await service.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: current });
              const bill = await atCutoff(current, query.cutoff, revision => context.store.waybills.version("waybill", current.id, revision));
              if (!bill || ["draft", "deleted", "cancelled"].includes(bill.state)) continue;
              bills.push(bill); versions.push(`waybill:${bill.id}:${bill.revision}`);
              segments.push({ reference: reportReference(enterpriseId, "waybill", bill.id, bill.revision), business: { kind: order.kind, id: order.id }, mode: bill.mode,
                departedAt: bill.departedAt, arrivedAt: bill.arrivedAt, actualTonnes: null, actualDistanceKm: null, fuelQuantity: null, fuelUnit: null, empty: null });
            }
            const plans = [];
            for (const current of await context.store.transportPlans.records(order.id, "plan")) {
              if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, current);
              else await service.transportPlans.assertReadIn(context, { kind: "plan", value: current }, enterpriseId, "owner");
              const plan = await atCutoff(current, query.cutoff, revision => context.store.transportPlans.version("plan", current.id, revision));
              if (plan?.state === "confirmed") { plans.push(plan); versions.push(`plan:${plan.id}:${plan.revision}`); }
            }
            const departed = bills.flatMap(value => value.departedAt ? [value.departedAt] : []).sort();
            const quote = order.acceptedQuote, payload = order.payload, project = financialProjectSnapshot(order);
            businesses.push({ enterpriseId, business: { kind: order.kind, id: order.id }, customerId: order.customerId,
              routeId: payload.kind === "transport" ? payload.serviceRoute?.id ?? null : null,
              originRegion: payload.kind === "transport" ? payload.origin.region : payload.contact.region,
              destinationRegion: payload.kind === "transport" ? payload.destination.region : payload.contact.region,
              plannedModes: [...new Set(plans.flatMap(value => value.segments.map(segment => segment.mode)))], actualModes: [...new Set(bills.filter(value => value.departedAt).map(value => value.mode))],
              sourceVersion: String(order.revision), createdAt: order.createdAt, effectiveAt: null, departedAt: departed[0] ?? null, completedAt: null,
              state: order.state === "cancelled" ? "cancelled" : "active", hasInTransit: bills.some(value => value.state === "departed"),
              hasWaiting: order.kind === "transport" ? null : false, customerMaster: true, onlineAccepted: Boolean(order.acceptedAt && order.acceptedBy),
              transactionGross: order.benefitReservation?.snapshot.discounted.gross ?? quote?.calculation?.totals?.gross ?? null,
              costComplete: null, incomeCostBasisCompatible: null,
              project: project ? { projectId: project.projectId, transactionMode: project.mode, contractOrderId: order.id,
                serviceScopeId: project.scopeId, sourceVersion: String(order.revision), sourceUpdatedAt: order.updatedAt } : null,
              contractOrigin: order.acceptedAt && order.acceptedBy ? "online" : null });
          }
          if (offset + page.rows.length >= page.total) break;
          if (!page.rows.length) throw new MultimodalError("state_conflict", "原订单分页不完整");
        }
        // 趟次按承运企业原对象只计一次；不能按每张运单复制一份趟次。
        for (let offset = 0; ; offset += 100) {
          const page = await context.store.waybills.page(enterpriseId, { kind: "trip", offset, limit: 100 });
          for (const record of page.rows) {
            if (record.kind !== "trip") throw new MultimodalError("state_conflict", "原趟次分页返回类型不符");
            if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, record.value);
            else await service.waybills.assertReadIn(context, enterpriseId, record);
            const trip = await atCutoff(record.value, query.cutoff, revision => context.store.waybills.version("trip", record.value.id, revision));
            if (!trip || trip.state !== "completed" || !trip.actualArrivalAt) continue;
            const linked: ReportingDataset["trips"][number]["businesses"] = [];
            for (const bill of await context.store.waybills.waybills({ tripId: trip.id })) {
              if (!businessOrders.has(bill.orderId)) continue;
              if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, bill);
              else await service.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
              const original = await atCutoff(bill, query.cutoff, revision => context.store.waybills.version("waybill", bill.id, revision));
              if (original?.tripId === trip.id && original.departedAt && !linked.some(value => value.id === bill.orderId))
                linked.push({ kind: "transport", id: bill.orderId });
            }
            versions.push(`trip:${trip.id}:${trip.revision}`);
            trips.push({ reference: reportReference(enterpriseId, "trip", trip.id, trip.revision), mode: trip.assignment.mode, businesses: linked,
              completedAt: trip.actualArrivalAt, loadingVerified: false, emptyThroughout: null, emptyDistanceKm: null, consumption: [] });
          }
          if (offset + page.rows.length >= page.total) break;
          if (!page.rows.length) throw new MultimodalError("state_conflict", "原趟次分页不完整");
        }
      }
      return ReportingDataset.parse({ tenantId: access.tenantId, enterpriseIds: [...enterpriseIds], cutoff: query.cutoff,
        sourceVersion: createHash("sha256").update(JSON.stringify(versions.sort())).digest("hex"), businesses, segments, trips,
        freight: [], capacities: [], transfers: [], performance: [], weights: null,
        coverage: { businesses: "incomplete", segments: "incomplete", trips: "incomplete", freight: "unavailable", capacities: "unavailable", transfers: "unavailable", performance: "unavailable" },
        missing: ["合同生效及最终履约时间尚未形成完整历史事实", "实测里程、能耗、空载和完整成本依据待核", "首接货量、场站、资源和绩效尚待原领域参加者"] });
    },
    async reference(store, access, reference) {
      const context = financeContext(store, access), revision = Number(reference.version);
      if (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== reference.version) return undefined;
      let value: { id: string; revision: number; tenantId: string } | undefined;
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
      } else if (["charge", "revenue", "allocation"].includes(reference.kind)) {
        if (context.access.operationsRead) requirePlatformOperations(context.access);
        else if (!context.access.settlementPermissions.includes("settlements:read")) return undefined;
        const item = reference.kind === "charge" ? await store.settlements.charge(reference.enterpriseId, reference.id)
          : reference.kind === "revenue" ? await store.settlements.revenue(reference.enterpriseId, reference.id) : await store.settlements.allocation(reference.enterpriseId, reference.id);
        if (!item || item.revision !== revision) return undefined;
        const charge = "chargeId" in item ? await store.settlements.charge(reference.enterpriseId, item.chargeId) : item;
        if (!charge || !("business" in charge)) return undefined;
        const order = await context.store.orders.get("order", charge.business.id); if (!order || order.kind !== charge.business.kind) return undefined;
        if (context.access.operationsRead) { assertOperationsObject(context.access, reference.enterpriseId, order); assertOperationsObject(context.access, reference.enterpriseId, item); }
        else await services().orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", reference.enterpriseId);
        value = item;
      }
      if (!value || value.tenantId !== access.tenantId || value.revision !== revision) return undefined;
      const fields: Array<{ label: string; value: string | null }> = [{ label: "原对象", value: value.id }, { label: "修订", value: String(value.revision) }];
      for (const key of ["internalNumber", "number", "state", "createdAt", "updatedAt", "acceptedAt", "departedAt", "arrivedAt", "evidence"] as const) {
        const datum = key in value ? (value as unknown as Record<string, unknown>)[key] : undefined;
        if (datum === null || typeof datum === "string") fields.push({ label: key, value: datum });
      }
      return { tenantId: access.tenantId, enterpriseId: reference.enterpriseId, reference, sourceVersion: reference.version, fields, attachments: [] };
    }
  };
}
