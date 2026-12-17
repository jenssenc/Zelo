/** 共同计划草稿的货量分配。只处理已取得的原批次，不首接、预留运力或写入业务。 */
import { decimal, exact, fixed } from "../billing/decimal";
import { TransportQuantity } from "../transport-resources/contracts";
import type { PlanFlow, PlanSegment } from "./contracts";
import type { ProjectPlan } from "./project-contracts";

export type SplitMethod = "count" | "capacity" | "amounts";
const splitScale = 1_000_000n;
export function splitAmount(value: string, discrete: boolean) {
  if (!TransportQuantity.safeParse(value).success) return 0n;
  const amount = BigInt(fixed(decimal(value), 6, "down").replace(".", ""));
  return discrete && amount % splitScale !== 0n ? 0n : amount;
}
export const splitLabel = (amount: bigint) => fixed(exact(amount, splitScale), 6, "down").replace(/\.?0+$/, "");

function planAmounts(quantity: string, discrete: boolean, method: SplitMethod, input: string) {
  const total = splitAmount(quantity, discrete);
  if (!total || !input.trim()) return;
  if (method === "amounts") {
    const values = input.trim().split(/[,，、;；\s+]+/);
    if (values.length < 2 || values.length > 100) return;
    const amounts = values.map(value => splitAmount(value, discrete));
    return amounts.every(value => value > 0n) && amounts.reduce((sum, n) => sum + n, 0n) === total ? amounts : undefined;
  }
  if (method === "capacity") {
    const limit = splitAmount(input.trim(), discrete);
    if (!limit || limit >= total) return;
    const size = (total + limit - 1n) / limit;
    if (size > 100n) return;
    return Array.from({ length: Number(size) }, (_, i) => BigInt(i + 1) === size ? total - BigInt(i) * limit : limit);
  }
  if (!/^\d{1,3}$/.test(input)) return;
  const count = BigInt(input);
  if (count < 2n || count > 100n) return;
  // 按原计量精度分摊尾差，件、箱、车不可拆出小数。
  const digits = (quantity.split(".")[1] ?? "").replace(/0+$/, "").length;
  let step = 10n ** BigInt(6 - digits);
  while (!discrete && step > 1n && total / step < count) step /= 10n;
  const units = total / step;
  if (units < count) return;
  return Array.from({ length: Number(count) }, (_, i) => (units / count + (BigInt(i) < units % count ? 1n : 0n)) * step);
}

// 各边按原单行顺序求交集，不新建首接，也不改变任一相邻批次的数量或合同。
function batchPortions(parts: bigint[], edges: bigint[]) {
  let before = 0n;
  return parts.map(part => {
    let cursor = 0n;
    const result = edges.map(edge => {
      const start = cursor > before ? cursor : before;
      cursor += edge;
      const end = cursor < before + part ? cursor : before + part;
      return end > start ? end - start : 0n;
    });
    before += part;
    return result;
  });
}

export function splitFlow(flows: PlanFlow[], index: number, method: SplitMethod, input: string, assignments: Record<string, string>) {
  const flow = flows[index], line = flow?.cargo?.[0], owner = assignments[flow?.id];
  if (!flow?.id || !line?.lineId || !line.unit || !owner || !flow.segmentId || !flow.title?.trim() || flow.cargo.length !== 1 || !Array.isArray(flow.sources)) return;
  const discrete = ["piece", "container", "vehicle"].includes(line.unit), amounts = planAmounts(line.quantity, discrete, method, input);
  if (!amounts || flows.length + amounts.length - 1 > 500) return;
  const edgeAmount = (source: PlanFlow["sources"][number]) => source?.cargo?.length === 1 && source.cargo[0]?.lineId === line.lineId && source.cargo[0].unit === line.unit
    ? splitAmount(source.cargo[0].quantity, discrete) : 0n;
  const next = flows.filter(other => other?.sources?.some(source => source?.flowId === flow.id));
  if (flow.sources.length > 100 || new Set(flow.sources.map(source => source?.flowId)).size !== flow.sources.length
    || flow.sources.some(src => !src?.flowId || !flows.some(parent => parent?.id === src.flowId && parent !== flow && assignments[parent.id]))
    || next.some(other => other === flow || !assignments[other.id] || other.sources.filter(src => src?.flowId === flow.id).length !== 1)) return;
  const incoming = flow.sources.map(edgeAmount), outgoing = next.map(other => edgeAmount(other.sources.find(src => src?.flowId === flow.id)!));
  const total = splitAmount(line.quantity, discrete);
  if ([incoming, outgoing].some(edge => edge.length && (edge.some(q => !q) || edge.reduce((sum, q) => sum + q, 0n) !== total))) return;
  const inputs = batchPortions(amounts, incoming), outputs = batchPortions(amounts, outgoing);
  if (next.some((row, i) => row.sources.length - 1 + outputs.filter(portions => portions[i] > 0n).length > 100)) return;
  const parts = amounts.map(splitLabel);
  return { parts, apply() {
    const bindings = { ...assignments };
    const rows = parts.map((quantity, n) => {
      const id = n ? crypto.randomUUID() : flow.id;
      bindings[id] = owner;
      return { ...flow, id, title: flow.title.slice(0, 151) + " · " + (n + 1), cargo: [{ ...line, quantity }],
        sources: flow.sources.flatMap((source, i) => inputs[n][i] ? [{ ...source, cargo: [{ ...line, quantity: splitLabel(inputs[n][i]) }] }] : []) };
    });
    const updated = flows.flatMap(other => {
      if (other === flow) return rows;
      const index = next.indexOf(other);
      if (index < 0) return [other];
      return [{ ...other, sources: other.sources.flatMap(source => source.flowId !== flow.id ? [source] :
        rows.flatMap((row, n) => outputs[n][index] ? [{ flowId: row.id, cargo: [{ ...line, quantity: splitLabel(outputs[n][index]) }] }] : [])) }];
    });
    return { flows: updated, flowContracts: bindings };
  } };
}

// 合并的是同一承接范围的计划行。上段原批次和下段合同仍各自独立。
export function mergeFlow(flows: PlanFlow[], ids: string[], assignments: Record<string, string>) {
  const selected = new Set(ids), rows = flows.filter(row => selected.has(row?.id));
  const first = rows.find(row => row?.id === ids[0]), item = first?.cargo?.[0], owner = first && assignments[first.id];
  if (!first || selected.size < 2 || rows.length !== selected.size || !item?.lineId || !item.unit || !owner || !first.segmentId
    || flows.some(flow => !flow?.id || !Array.isArray(flow.sources) || flow.sources.some(link => !link?.flowId))) return;
  const discrete = ["piece", "container", "vehicle"].includes(item.unit);
  const amount = (lines: PlanFlow["cargo"]) => lines?.length === 1 && lines[0]?.lineId === item.lineId && lines[0].unit === item.unit
    ? splitAmount(lines[0].quantity, discrete) : 0n;
  const output = new Map<string, bigint>(), inputs = new Map<string, bigint>();
  let total = 0n;
  for (const row of rows) {
    const q = amount(row.cargo);
    if (!row.id || !q || !row.title?.trim() || row.segmentId !== first.segmentId || assignments[row.id] !== owner || !Array.isArray(row.sources)
      || !!row.sources.length !== !!first.sources.length || new Set(row.sources.map(link => link?.flowId)).size !== row.sources.length) return;
    let sum = 0n;
    for (const link of row.sources) {
      const share = amount(link?.cargo);
      if (!share || selected.has(link.flowId) || !assignments[link.flowId] || !flows.some(parent => parent?.id === link.flowId)) return;
      inputs.set(link.flowId, (inputs.get(link.flowId) ?? 0n) + share);
      sum += share;
    }
    if (row.sources.length && sum !== q) return;
    total += q;
  }
  const quantity = splitLabel(total);
  if (inputs.size > 100 || !TransportQuantity.safeParse(quantity).success) return;
  const cargo = (value: bigint) => [{ ...item, quantity: splitLabel(value) }];
  const merged = { ...first, title: first.title.slice(0, 146) + " · 合批", cargo: cargo(total),
    sources: [...inputs].map(([flowId, value]) => ({ flowId, cargo: cargo(value) })) };
  const updated: PlanFlow[] = [];
  for (const flow of flows) {
    if (flow === first) updated.push(merged);
    if (selected.has(flow.id)) continue;
    const linked = flow.sources?.filter(link => selected.has(link?.flowId));
    if (!linked?.length) { updated.push(flow); continue; }
    if (!assignments[flow.id] || new Set(linked.map(link => link.flowId)).size !== linked.length) return;
    let sum = 0n;
    for (const link of linked) {
      const value = amount(link.cargo);
      if (!value) return;
      output.set(link.flowId, (output.get(link.flowId) ?? 0n) + value);
      sum += value;
    }
    updated.push({ ...flow, sources: flow.sources.flatMap(link => link === linked[0]
      ? [{ flowId: first.id, cargo: cargo(sum) }] : selected.has(link.flowId) ? [] : [link]) });
  }
  if (output.size && rows.some(row => output.get(row.id) !== amount(row.cargo))) return;
  return { quantity, unit: item.unit, flows: updated,
    flowContracts: Object.fromEntries(updated.map(row => [row.id, assignments[row.id]])) };
}

type Original = Pick<ProjectPlan, "segments" | "flows" | "bindings" | "basePlanId">;
type Batches = { flows: PlanFlow[]; flowContracts: Record<string, string> };
type FlowLine = PlanFlow["cargo"][number];
export type DistributionRow = {
  segment: PlanSegment; orderId: string; line: FlowLine; flow: PlanFlow; marginMinutes?: number;
};

/** 范围取首版准备或草稿的原绑定，不借另一合同的剩余量补齐本段。 */
export function distributionRows(original: Original, segments: PlanSegment[], draft: Batches, lineId: string) {
  if (original.basePlanId !== null) throw new Error("后继计划只能调整尚未执行的范围");
  const { flows, flowContracts } = draft;
  const bound = new Map(original.bindings.flatMap(b => b.flowIds.map(id => [id, b.orderId] as const)));
  const quota = new Map<string, bigint>();
  const key = (segment: string, order: string, unit: string) => [segment, order, unit].join(":");
  for (const flow of original.flows) {
    const owner = bound.get(flow.id), line = flow.cargo.find(value => value.lineId === lineId);
    if (!line || !owner) continue;
    const id = key(flow.segmentId, owner, line.unit);
    quota.set(id, (quota.get(id) ?? 0n) + splitAmount(line.quantity, false));
  }
  const rows: DistributionRow[] = [], outgoing = new Map<string, bigint>();
  if (!quota.size || new Set(flows.map(f => f.id)).size !== flows.length) throw new Error("请核对原合同货物与批次编号");
  let previous: PlanSegment | undefined, firstTotal: bigint | undefined;
  for (const source of original.segments) {
    const segment = segments.find(item => item.id === source.id);
    if (!segment || segment.mode !== source.mode || segment.from.id !== source.from.id || segment.from.version !== source.from.version
      || segment.to.id !== source.to.id || segment.to.version !== source.to.version) throw new Error(`${source.title} 的原节点或方式已变化`);
    const begin = Date.parse(segment.departureFrom), end = Date.parse(segment.departureUntil), arrive = Date.parse(segment.arrivalUntil);
    if (!(begin <= end && end < arrive)) throw new Error(`${segment.title} 的出发与到达时限不符`);
    const marginMinutes = previous && Math.floor((begin - Date.parse(previous.arrivalUntil)) / 60000);
    if (previous && (previous.to.id !== segment.from.id || previous.to.version !== segment.from.version || marginMinutes! < 0))
      throw new Error(`${previous.title} 与 ${segment.title} 的交接节点或时间不衔接`);
    let total = 0n;
    for (const flow of flows.filter(f => f.segmentId === segment.id)) {
      const line = flow.cargo.find(item => item.lineId === lineId);
      if (!line) continue;
      const orderId = flowContracts[flow.id], id = key(segment.id, orderId, line.unit);
      const discrete = ["piece", "vehicle", "container"].includes(line.unit), quantity = splitAmount(line.quantity, discrete);
      if (!quantity || !quota.has(id) || flow.cargo.filter(v => v.lineId === lineId).length !== 1 || rows.length && rows[0].line.unit !== line.unit)
        throw new Error(`${flow.title} 的合同、货物行、单位或数量与原计划不符`);
      quota.set(id, quota.get(id)! - quantity);
      let incoming = 0n;
      const used = new Set<string>();
      for (const edge of flow.sources) {
        const portions = edge.cargo.filter(c => c.lineId === lineId);
        if (!portions.length) continue;
        const amount = splitAmount(portions[0].quantity, discrete);
        if (!previous || used.has(edge.flowId) || portions.length !== 1 || !amount || portions[0].unit !== line.unit
          || !rows.some(r => r.flow.id === edge.flowId && r.segment.id === previous!.id)) throw new Error(`${flow.title} 的前序批次或货量不符`);
        incoming += amount; used.add(edge.flowId);
        outgoing.set(edge.flowId, (outgoing.get(edge.flowId) ?? 0n) + amount);
      }
      if (previous ? incoming !== quantity : flow.sources.length > 0) throw new Error(`${flow.title} 的转入量与本批货量不符`);
      rows.push({ segment, line, flow, orderId, marginMinutes }); total += quantity;
    }
    firstTotal ??= total;
    if (!total || total !== firstTotal) throw new Error(`${segment.title} 分配量 ${splitLabel(total)}，请核对首段货量`);
    previous = segment;
  }
  for (const row of rows) if (row.segment !== previous && outgoing.get(row.flow.id) !== splitAmount(row.line.quantity, false))
    throw new Error(`${row.flow.title} 的转出量没有完整落到下一段`);
  if (rows.length !== flows.filter(f => f.cargo.some(l => l.lineId === lineId)).length || [...quota.values()].some(left => left !== 0n))
    throw new Error("本次各段的合同分配量与原承接范围不一致");
  if (!rows.length || !firstTotal) throw new Error("缺少可分批的原始货物");
  return { rows, quantity: splitLabel(firstTotal) };
}

export function batchOptions(row: DistributionRow, capacity: string) {
  const { quantity, unit } = row.line, whole = ["piece", "vehicle", "container"].includes(unit);
  const total = splitAmount(quantity, whole), max = splitAmount(capacity.trim(), whole);
  if (!max || !total) return;
  if (max >= total) return { full: [quantity], even: [quantity] };
  const full = planAmounts(quantity, whole, "capacity", capacity);
  if (!full) return;
  const count = BigInt(full.length);
  // 以原精度优先；整吨取整后若超上限，逐位提高精度，绝不将尾差塞进末批。
  let step = whole ? splitScale : 10n ** BigInt(6 - (quantity.split(".")[1] ?? "").replace(/0+$/, "").length);
  while (!whole && step > 1n && ((total / step + count - 1n) / count) * step > max) step /= 10n;
  const units = total / step;
  const even = full.map((_, i) => (units / count + (BigInt(i) < units % count ? 1n : 0n)) * step);
  if (even.some(n => !n || n > max)) return;
  return { full: full.map(splitLabel), even: even.map(splitLabel) };
}

/** 先隔离同车其他货物，再逐段沿原来源拆分。中途发现任何缺口均舍弃整个候选。 */
export function distributeLine(original: Original, segments: PlanSegment[], draft: Batches, lineId: string,
  limits: Record<string, string>, strategy: "full" | "even") {
  const { rows } = distributionRows(original, segments, draft, lineId);
  const keys = new Map(rows.map(({ flow }) => [flow.id, flow.cargo.length === 1 ? flow.id : crypto.randomUUID()]));
  const flowContracts = { ...draft.flowContracts };
  const flows: PlanFlow[] = [];
  for (const flow of draft.flows) {
    const id = keys.get(flow.id);
    if (!id) { flows.push(flow); continue; }
    const subset = (selected: boolean) => (line: FlowLine) => (line.lineId === lineId) === selected;
    const sources = (selected: boolean) => flow.sources.flatMap(edge => {
      const cargo = edge.cargo.filter(subset(selected));
      if (!cargo.length) return [];
      const flowId = selected ? keys.get(edge.flowId) : edge.flowId;
      if (!flowId) throw new Error(`${flow.title} 缺少原货物来源`);
      return [{ flowId, cargo }];
    });
    if (id !== flow.id) flows.push({ ...flow, cargo: flow.cargo.filter(subset(false)), sources: sources(false) });
    flowContracts[id] = draft.flowContracts[flow.id];
    flows.push({ ...flow, id, cargo: flow.cargo.filter(subset(true)), sources: sources(true) });
  }
  let result: Batches = { flows, flowContracts };
  for (const row of rows) {
    const amounts = batchOptions(row, limits[row.flow.id] ?? "")?.[strategy];
    if (!amounts) throw new Error(`${row.flow.title} 缺少可用的单批上限`);
    if (amounts.length === 1) continue;
    const index = result.flows.findIndex(flow => flow.id === keys.get(row.flow.id));
    const split = splitFlow(result.flows, index, "amounts", amounts.join(","), result.flowContracts);
    if (!split) throw new Error(`${row.flow.title} 的前序分配或批次数超限，请调整单批上限`);
    result = split.apply();
  }
  if (result.flows.length > 500) throw new Error("整份计划最多 500 批，请调整数量");
  distributionRows(original, segments, result, lineId);
  return result;
}
