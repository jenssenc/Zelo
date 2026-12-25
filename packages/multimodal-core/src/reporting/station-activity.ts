/** 按场站经营企业读取原作业和实收储位。处理量取累计差额，储位释放只说明占用结束。 */
import { MultimodalError } from "../contracts";
import { exact, fixed, subtract } from "../billing/decimal";
import type { HandoversContext } from "../handovers/ports";
import type { Station, StationStay, StationTask } from "../handovers/station-contracts";
import { quantity, sumQuantity } from "../transport-plans/rules";
import { ReportingId, type ReportQuery, type ReportReference } from "./contracts";
import { atCutoff, pages } from "./history";
import { inside, knownBy, matchesBusiness, reportReference, reportRow, reportingConflict } from "./rules";
import type { ReportingBusinessFact, ReportingStationActivity } from "./sources";
import { assertStatisticalObject } from "./statistics-scope";
import type { ReportServices } from "./transport-facts";

const processes = { unload: "卸货", sort: "分拣", pack: "打包", load: "装车", rework: "返工" };
const units = { tonne: "吨", kg: "千克", m3: "立方米", piece: "件", container: "箱", vehicle: "辆", teu: "标准箱位" };
const states = { draft: "草稿", scheduled: "待接单", accepted: "待开工", running: "作业中", paused: "已暂停", completed: "已完成", cancelled: "已取消" };
const differences = { none: "无差异", measurement: "计量差异", reasonable_loss: "合理损耗", shortage: "短少", damage: "破损", excess: "溢收", needs_review: "待核" };
const stationBasis = ({ id, revision, title }: Station) => ({ id, revision, title });
const hours = (ms: number) => fixed(exact(BigInt(ms), 3600000n), 2, "half_up");
const total = (value: StationTask) => sumQuantity(value.completed, line => line.quantity);

async function originalStation(context: HandoversContext, value: StationStay | StationTask) {
  const station = await context.store.handovers.version("station", value.stationId, value.stationRevision);
  if (!station || station.id !== value.stationId || station.tenantId !== context.access.tenantId || station.state !== "active"
    || station.revision !== value.stationRevision || station.enterpriseId !== value.operatorEnterpriseId || station.operatorEnterpriseId !== station.enterpriseId
    || !knownBy(station.updatedAt, value.updatedAt)) return reportingConflict("作业缺少原经营企业的场站能力版本");
  return station;
}

// 排程后每次状态动作恰好追加一个修订。按实际发生时间找到窗口边界，截止后才补录的动作不在这份修订内。
async function taskAt(context: HandoversContext, task: StationTask, count: number) {
  if (count === task.occurrences.length) return task;
  const revision = task.revision - (task.occurrences.length - count);
  const previous = await context.store.handovers.version("task", task.id, revision);
  if (!previous || previous.revision !== revision || previous.id !== task.id || previous.tenantId !== task.tenantId
    || previous.operatorEnterpriseId !== task.operatorEnterpriseId || previous.stayId !== task.stayId || previous.stationId !== task.stationId
    || previous.stationRevision !== task.stationRevision || previous.orderId !== task.orderId || previous.state === "draft"
    || previous.unit !== task.unit || previous.process !== task.process || previous.occurrences.length !== count
    || previous.occurrences.some((event, index) => event.operationId !== task.occurrences[index].operationId))
    return reportingConflict("作业累计量与原进度版本不一致");
  return previous;
}

async function taskActivity(context: HandoversContext, task: StationTask, station: Station, query: ReportQuery): Promise<ReportingStationActivity | undefined> {
  const start = Date.parse(query.from), end = Date.parse(query.until);
  const planned = inside(task.from, query);
  let before = 0, through = 0, workingMs = 0, runningSince: number | undefined;
  let last = -Infinity;
  for (const event of task.occurrences) {
    const at = Date.parse(event.occurredAt);
    if (at < last || !knownBy(event.occurredAt, event.recordedAt) || !knownBy(event.recordedAt, query.cutoff))
      return reportingConflict("作业发生或登记时间与原报告截止不一致");
    last = at;
    if (at >= end) continue;
    through++;
    if (at < start) before++;
    if (event.action === "start" || event.action === "resume") runningSince = at;
    if (runningSince !== undefined && ["pause", "complete", "cancel"].includes(event.action)) {
      workingMs += Math.max(0, at - Math.max(start, runningSince));
      runningSince = undefined;
    }
  }
  if (runningSince !== undefined) workingMs += end - Math.max(start, runningSince);
  // 跨期暂停、待接单或逾期待开工的任务即使本期没有新登记，期末仍属待办。
  if (!planned && before === through && Date.parse(task.from) >= end) return;
  const closing = await taskAt(context, task, through);
  const pending = closing.state !== "completed" && closing.state !== "cancelled";
  if (!planned && !pending && before === through) return;
  const opening = before === through ? closing : await taskAt(context, task, before);
  const amount = subtract(total(closing), total(opening));
  if (amount.numerator < 0n) return reportingConflict("原作业窗口的累计完成量倒退");
  const event = closing.occurrences.at(-1), finished = event?.action === "complete" && inside(event.occurredAt, query);
  const cancelled = event?.action === "cancel" && inside(event.occurredAt, query);
  const capacity = station.handling.find(item => item.process === task.process && item.unit === task.unit);
  if (!capacity) return reportingConflict("作业缺少当时场站的同工序、同单位处理能力");
  const process = processes[task.process], unit = units[task.unit], scope = task.operatorEnterpriseId;
  const reference = reportReference(scope, "transfer", "task:" + task.id, closing.revision);
  const recorded = closing.occurrences.slice(before).some(item => item.action === "progress" || item.action === "complete");
  const row = reportRow(scope + ":" + reference.id, station.title + " · " + process, recorded ? quantity(amount) : null, unit, reference,
    before < through ? event!.occurredAt : null, null, [
      { label: "期末状态", value: states[closing.state] }, { label: "本期作业小时", value: hours(workingMs) },
      { label: "计划开始时间", value: task.from },
      { label: "计划量（" + unit + "）", value: quantity(sumQuantity(task.lines, line => line.quantity)) },
      { label: "排程", value: closing.scheduleStatus === "overrun" ? "超窗" : "窗口内" },
      ...(pending || cancelled ? [{ label: "未完成情况", value: closing.scheduleIssues.join("、") || states[closing.state] }] : [])
    ]);
  if (opening.revision !== closing.revision) row.references.unshift(reportReference(scope, "transfer", reference.id, opening.revision));
  return { row: { ...row, station: stationBasis(station) }, task: { perHour: capacity.perHour, process, planned, finished,
    cancelled, pending, overrun: closing.scheduleStatus === "overrun", workingMs } };
}

async function stayActivity(context: HandoversContext, service: ReportServices, stay: StationStay, station: Station, query: ReportQuery): Promise<ReportingStationActivity | undefined> {
  // 已确认的预留也可在尚未实收时释放，这条记录没有实际占用。
  if (stay.state === "reserved" || stay.state === "released" && !stay.handoverId && !stay.receivedAt) return;
  if (!stay.receivedAt || !stay.handoverId || (stay.state === "released") !== Boolean(stay.releasedAt)
    || stay.releasedAt && (!knownBy(stay.receivedAt, stay.releasedAt) || !knownBy(stay.releasedAt, query.cutoff)))
    return reportingConflict("原场站储位缺少实收或释放记录，不能推算占用时长");
  const start = Math.max(Date.parse(stay.receivedAt), Date.parse(query.from));
  const end = Math.min(Date.parse(stay.releasedAt ?? query.until), Date.parse(query.until));
  if (start > end || start === end && !inside(stay.receivedAt, query) && !inside(stay.releasedAt, query)) return;
  const scope = stay.operatorEnterpriseId, repo = context.store.handovers;
  const current = await repo.get("handover", stay.handoverId);
  if (!current || current.receiverEnterpriseId !== scope || current.tenantId !== stay.tenantId || current.stationStayId !== stay.id)
    return reportingConflict("储位实收缺少对应的原双边交接");
  if (!context.access.supervisionRead) await service.handovers.assertReadIn(context, { kind: "handover", value: current }, scope);
  const handover = await atCutoff(current, query.cutoff, revision => repo.version("handover", current.id, revision));
  if (!handover || handover.id !== stay.handoverId || handover.tenantId !== stay.tenantId || handover.stationStayId !== stay.id
    || handover.receiverEnterpriseId !== scope || handover.orderId !== stay.orderId || !knownBy(handover.occurredAt, stay.receivedAt)
    || handover.waybillId !== stay.waybillId || handover.receivedAt !== stay.receivedAt || station.node.id !== stay.node.id
    || station.node.version !== stay.node.version || !knownBy(stay.receivedAt, query.cutoff))
    return reportingConflict("交接实收与原储位、节点或占用时段不符");
  if (handover.state === "reversed") return;
  if (!["confirmed", "correction_requested"].includes(handover.state)) return reportingConflict("场站实收尚无确认依据");
  const exceptions = new Set(handover.accepted.map(line => differences[line.difference]));
  if (exceptions.size > 1) exceptions.delete(differences.none);
  const reference = reportReference(scope, "transfer", "stay:" + stay.id, stay.revision);
  const row = reportRow(scope + ":" + reference.id, station.title + " · 储位占用", hours(end - start), "小时", reference,
    stay.receivedAt, null, [{ label: "实收", value: handover.state === "confirmed" ? "已确认" : "更正待核" },
      { label: "货位", value: stay.locationCode },
      { label: "交出至实收小时", value: hours(Date.parse(stay.receivedAt) - Date.parse(handover.occurredAt)) },
      { label: "交接差异", value: [...exceptions].join("、") || null },
      { label: "储位释放时间", value: stay.releasedAt },
      ...stay.occupiedCapacity.map(item => ({ label: "实收占用（" + units[item.unit] + "）", value: item.quantity })),
      ...(stay.sharedBox && !stay.occupiedCapacity.length ? [{ label: "共用储位", value: "随原箱计入" }] : [])]);
  row.references.push(reportReference(scope, "transfer", "handover:" + handover.id, handover.revision));
  return { row: { ...row, station: stationBasis(station) }, task: null };
}

export async function stationActivitiesIn(context: HandoversContext, service: ReportServices, enterpriseId: string, query: ReportQuery, businesses: ReportingBusinessFact[]) {
  const items: ReportingStationActivity[] = [], stations = new Map<string, Station>();
  const { mode: _mode, ...filter } = query.filter;
  const orders = new Map(businesses.filter(value => value.enterpriseId === enterpriseId).map(value => [value.business.id, value]));
  const repo = context.store.handovers;
  const filtered = Object.values(filter).some(Boolean);
  let complete = true;
  for (const kind of ["task", "stay"] as const) {
    const read = (offset: number, limit: number) => repo.page(enterpriseId, { kind, offset, limit });
    for await (const rows of pages(read, record => record.value.id)) {
      for (const record of rows) {
        if (record.kind !== kind) return reportingConflict("场站来源分页类型不一致");
        const current = record.value;
        // 原合同企业和站场经营企业都可能取得记录，统计归作业方且只计一次。
        if (current.operatorEnterpriseId !== enterpriseId || current.state === "draft") continue;
        if (context.access.supervisionRead) assertStatisticalObject(context, enterpriseId, current);
        const value = await atCutoff(current, query.cutoff, revision => repo.version(kind, current.id, revision));
        if (!value || value.state === "draft") continue;
        if (value.operatorEnterpriseId !== enterpriseId || value.tenantId !== context.access.tenantId || value.id !== current.id || value.orderId !== current.orderId)
          throw new MultimodalError("denied", "原场站修订越出当前经营范围");
        const order = orders.get(value.projectTransfer?.receiver.orderId ?? value.orderId);
        if (filtered && !order) complete = false;
        if (filtered && !matchesBusiness(order, { ...query, filter })) continue;
        if (!context.access.supervisionRead) await service.handovers.assertReadIn(context, record, enterpriseId);
        const key = value.stationId + ":" + value.stationRevision;
        const station = stations.get(key) ?? await originalStation(context, value);
        stations.set(key, station);
        const item = "process" in value ? await taskActivity(context, value, station, query) : await stayActivity(context, service, value, station, query);
        if (item) items.push(item);
      }
    }
  }
  return { items, complete };
}

export async function stationReferenceIn(context: HandoversContext, services: ReportServices, reference: ReportReference) {
  const [kind, id, extra] = reference.id.split(":"), revision = Number(reference.version), enterpriseId = reference.enterpriseId;
  if (extra !== undefined || !ReportingId.safeParse(id).success || (kind !== "task" && kind !== "stay" && kind !== "handover")) return;
  const repo = context.store.handovers;
  const current = await repo.get(kind, id);
  if (!current || current.tenantId !== context.access.tenantId || current.id !== id) return;
  if (context.access.operationsRead || !context.access.handoverPermissions?.includes("handovers:read"))
    throw new MultimodalError("denied", "场站明细须由企业或获权监管岗位读取");
  const record = "process" in current ? { kind: "task" as const, value: current }
    : "stationId" in current ? { kind: "stay" as const, value: current } : { kind: "handover" as const, value: current };
  await services.handovers.assertReadIn(context, record, enterpriseId);
  const value = await repo.version(kind, id, revision);
  if (!value || value.tenantId !== current.tenantId || value.id !== id || value.revision !== revision || value.state === "draft"
    || value.orderId !== current.orderId || ("receiverEnterpriseId" in value ? value.receiverEnterpriseId : value.operatorEnterpriseId) !== enterpriseId) return;
  const fields = [{ label: "原记录", value: id }, { label: "修订", value: reference.version }, { label: "登记时间", value: value.updatedAt }];
  if ("stationId" in value) {
    const station = await originalStation(context, value);
    fields.push({ label: "场站", value: station.title }, { label: "场站版本", value: String(station.revision) });
  }
  if ("process" in value) {
    fields.push({ label: "工序", value: processes[value.process] }, { label: "任务状态", value: states[value.state] },
      { label: "累计完成（" + units[value.unit] + "）", value: quantity(total(value)) }, { label: "原作业依据", value: value.evidence });
  } else {
    if (!value.receivedAt) return;
    fields.push({ label: "实收时间", value: value.receivedAt });
    if ("locationCode" in value) fields.push({ label: "货位", value: value.locationCode },
      ...value.occupiedCapacity.map(item => ({ label: "实收占用（" + units[item.unit] + "）", value: item.quantity })));
    if ("releasedAt" in value && value.releasedAt) fields.push({ label: "释放时间", value: value.releasedAt });
    if ("stationStayId" in value) {
      if (!value.stationStayId || !["confirmed", "correction_requested"].includes(value.state)) return;
      fields.push({ label: "交出时间", value: value.occurredAt }, { label: "交接状态", value: value.state === "confirmed" ? "已确认" : "更正待核" });
    }
  }
  return { tenantId: value.tenantId, enterpriseId, reference, sourceVersion: reference.version, fields, attachments: [] };
}
