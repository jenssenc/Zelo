/** 企业按实际发运趟次考核。司机取当次指派，承运方取实际执行主体，批次评价和赔付不推定个人责任。 */
import { MultimodalError } from "../contracts";
import type { financeContext } from "../finance-sources";
import type { Trip } from "../waybills/contracts";
import { ReportingId, type ReportReference } from "./contracts";
import type { ReportingAccess } from "./ports";
import { knownBy, reportReference, reportingConflict } from "./rules";
import type { ReportingDataset } from "./sources";
import type { ReportServices } from "./transport-facts";

type Sample = ReportingDataset["performance"][number];

export function requireInternalPerformance(access: ReportingAccess) {
  if (access.supervisionRead || access.operationsRead || access.globalRead)
    throw new MultimodalError("denied", "人员绩效和奖惩依据仅供所属企业内部查阅");
}

export function tripPerformance(trip: Trip, businesses: ReportingDataset["trips"][number]["businesses"]): Sample[] {
  if (!["departed", "arrived", "completed"].includes(trip.state)) return [];
  const at = trip.actualDepartureAt, arrival = trip.actualArrivalAt;
  if (!at || !knownBy(at, trip.updatedAt) || Boolean(arrival) !== (trip.state !== "departed")
    || arrival && (!knownBy(at, arrival) || !knownBy(arrival, trip.updatedAt)))
    return reportingConflict("绩效趟次缺少一致的实际发到时间");
  const sample = (subjectKind: Sample["subjectKind"], subjectId: string): Sample => ({
    reference: reportReference(trip.enterpriseId, "performance", [trip.id, subjectKind, subjectId].join(":"), trip.revision),
    subjectId, subjectKind, taskId: trip.id, business: businesses.length === 1 ? businesses[0] : null, businesses,
    at, mode: trip.assignment.mode, completed: trip.state === "completed", onTime: arrival ? knownBy(arrival, trip.arrivalAt) : null,
    safety: "unknown", damage: "unknown", rating: null
  });
  const samples = [sample("carrier", trip.actualCarrierPartyId ?? trip.enterpriseId)];
  if (trip.assignment.mode === "road") {
    for (const driver of trip.assignment.drivers) samples.push(sample("driver", driver.resource.id));
  }
  return samples;
}

export async function performanceReferenceIn(context: ReturnType<typeof financeContext>, services: ReportServices, reference: ReportReference) {
  requireInternalPerformance(context.access);
  const [id] = reference.id.split(":"), enterpriseId = reference.enterpriseId;
  if (!ReportingId.safeParse(id).success) return;
  const repository = context.store.waybills;
  const current = await repository.get("trip", id);
  if (!current || current.id !== id || current.enterpriseId !== enterpriseId || current.tenantId !== context.access.tenantId) return;
  await services.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: current });
  const trip = await repository.version("trip", id, Number(reference.version));
  if (!trip || trip.id !== id || trip.enterpriseId !== enterpriseId || trip.tenantId !== current.tenantId
    || String(trip.revision) !== reference.version) return;
  const sample = tripPerformance(trip, []).find(item => item.reference.id === reference.id);
  if (!sample) return;
  return { tenantId: trip.tenantId, enterpriseId, reference, sourceVersion: reference.version,
    fields: [{ label: "原趟次", value: trip.number }, { label: "趟次修订", value: reference.version },
      { label: sample.subjectKind === "driver" ? "指派司机" : "实际承运方", value: sample.subjectId },
      { label: "实际发运", value: sample.at }, { label: "计划到达", value: trip.arrivalAt }, { label: "实际到达", value: trip.actualArrivalAt },
      { label: "到达准时", value: sample.onTime === null ? null : sample.onTime ? "是" : "否" },
      { label: "任务状态", value: sample.completed ? "已结束" : trip.actualArrivalAt ? "已到达" : "已发运" }], attachments: [] };
}
