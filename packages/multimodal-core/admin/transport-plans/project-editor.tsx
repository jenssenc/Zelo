/** 项目整模块编辑沿原表单；固定段与合同仅引用，批次和前序数量可编辑，确认仍由各合同企业独立完成。 */
import { useEffect, useRef, useState, useLayoutEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { z } from "zod";
import { useAdminRuntime } from "@rental-os/platform-admin/runtime";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import { planUnit } from "./shared";
import { useCoreSession, useCorePageHost, Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, Segmented } from "@rental-os/platform-admin/ui";
import type { PlanFlow, PlanSegment } from "../../src/transport-plans/contracts";
import { compare, decimal, exact, fixed } from "../../src/billing/decimal";
import { ProjectPlanPreparation, ProjectPlanSchema, ProjectPlansOverview, ProjectPlansReceiptLookup, ProjectPlansReceiptSchema, SaveProjectPlan } from "../../src/transport-plans/project-contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { CargoLinesEditor, dateField, destination, noteField, permit, textField, usePlansNavigation } from "./shared";
type Values = Record<string, unknown>;
const proposalCode = "multimodal.transport.plan.propose";
const proposalId = z.string().uuid();
const proposalStart = z.object({ operationId: proposalId, state: z.literal("observed"), retryable: z.literal(false),
  original: z.object({ inputRef: proposalId, actionCount: z.literal(1), tools: z.array(z.object({ code: z.literal(proposalCode), version: z.literal("1") })).length(1) }) });
const proposalTask = z.object({ creationKey: z.string(), state: z.literal("observed"), retryable: z.literal(false),
  task: z.object({ taskId: proposalId, runId: proposalId }) });
const proposalResult = z.object({ taskId: proposalId, runId: proposalId, retryable: z.literal(false), taskStatus: z.string(), runStatus: z.string(),
  steps: z.array(z.object({ sequence: z.literal(1), toolCode: z.literal(proposalCode), toolVersion: z.literal("1"), stepStatus: z.string(),
    result: z.object({ status: z.string(), payload: z.unknown() }).nullable() })).max(1) });

// 只登记计划草稿。超时后依次查原输入、原任务、原步骤和同一 Core 收据，恢复不再创建或执行。
function usePlanProposal(enterpriseId: string, projectId: string) {
  const session = useCoreSession(), runtime = useAdminRuntime(), host = useCorePageHost(), { request } = useCoreRequest();
  const key = JSON.stringify(["multimodal:project-plan-task:1", session.data?.tenantId, session.data?.subjectId, enterpriseId, projectId]);
  const [pending, setPending] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState("");
  const [saved, setSaved] = useState<string>(), ref = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setBusy(false); setSaved(undefined); setNote("");
    try { setPending(sessionStorage.getItem(key) !== null); } catch { setPending(false); }
    return () => { ref.current?.abort(); ref.current = null; };
  }, [key, host.lifetimeKey]);
  async function run(command?: ReturnType<typeof SaveProjectPlan.parse>) {
    if (ref.current || !session.data || !session.isCurrent("multimodal")) return false;
    const controller = new AbortController(), tenantId = session.data.tenantId;
    ref.current = controller; setBusy(true); setNote("");
    const current = () => ref.current === controller && !controller.signal.aborted && session.isCurrent("multimodal");
    const check = () => {
      if (!current() || !session.canAccess("multimodal", permit("plans:read")) ||
        (command && !session.canAccess("multimodal", permit("plans:manage")))) throw new Error("当前权限已变化");
    };
    const send = async (path: string, data: unknown) => {
      check();
      const result = await runtime.request("/platform/multimodal/carrier-tasks/" + path, { method: "post", data,
        retryAuthentication: false, signal: controller.signal });
      check(); return result;
    };
    let dispatched = false, registering = false;
    try {
      const stored = sessionStorage.getItem(key);
      if (command && stored) { setPending(true); return false; }
      const operationId = proposalId.parse(command ? command.operationId : stored);
      if (command) {
        if (command.projectId !== projectId) throw new Error("项目已变化");
        const probe = z.object({ operationId: z.literal(operationId), state: z.literal("not_observed"), original: z.null(),
          retryable: z.literal(false) });
        probe.parse(await send("preparation-receipt", { operationId }));
        if (sessionStorage.getItem(key)) { setPending(true); return false; }
        sessionStorage.setItem(key, operationId); setPending(true); dispatched = true; registering = true;
      }
      const prepared = proposalStart.parse(command
        ? await send("prepare", { operationId, actions: [{ toolCode: proposalCode, toolVersion: "1", input: { enterpriseId, kind: "project", command } }] })
        : await send("preparation-receipt", { operationId }));
      registering = false;
      if (prepared.operationId !== operationId) throw new Error("原任务输入不符");
      const { inputRef } = prepared.original;
      const creation = proposalTask.parse(await send(command ? "create" : "creation-receipt", { inputRef }));
      if (creation.creationKey !== "carrier-transport:" + inputRef) throw new Error("原任务来源不符");
      const { taskId, runId } = creation.task;
      const run = proposalResult.parse(await send(command ? "execute" : "result", { taskId }));
      if (run.taskId !== taskId || run.runId !== runId) throw new Error("原运行不符");
      const step = run.steps[0];
      if (run.taskStatus !== "succeeded" || run.runStatus !== "succeeded" || step?.stepStatus !== "succeeded" || step.result?.status !== "succeeded") {
        setNote("任务未取得成功收据，请在我的任务核对后回查。"); return false;
      }
      const draft = z.object({ operationId: z.literal(operationId), enterpriseId: z.literal(enterpriseId), tenantId: z.literal(tenantId),
        businessEffect: z.literal("draft_only"), state: z.literal("draft"), receiptReference: z.literal("multimodal:operation:" + operationId),
        recordId: proposalId, revision: z.number().int().positive() }).parse(step.result.payload);
      const original = ProjectPlansReceiptLookup.parse(await request("/operations/" + operationId, { signal: controller.signal }));
      check();
      if (original.status !== "recorded" || original.receipt.operationId !== operationId || original.receipt.action !== "save_project_plan"
        || original.receipt.projectId !== projectId || original.receipt.enterpriseId !== enterpriseId || original.receipt.tenantId !== tenantId
        || !original.receipt.records.some(row => row.kind === "plan" && row.id === draft.recordId && row.revision === draft.revision && row.state === "draft")
        || sessionStorage.getItem(key) !== operationId) throw new Error("原项目计划收据不符");
      sessionStorage.removeItem(key); setPending(false); setSaved(draft.recordId);
      return true;
    } catch (e) {
      const status = (e as { response?: { status?: number } }).response?.status;
      if (current() && registering && command && status === 403 &&
        (e as { response?: { data?: { code?: string } } }).response?.data?.code === "AI_ACCESS_DENIED" &&
        sessionStorage.getItem(key) === command.operationId) {
        sessionStorage.removeItem(key); setPending(false); dispatched = false;
      }
      if (current()) setNote(dispatched || !command ? "原结果待核，请勿重复保存。"
        : status === 403 ? "当前岗位未获任务授权。" : "运输任务服务暂不可用，可继续手动保存草稿。");
      return false;
    } finally { if (ref.current === controller) { ref.current = null; setBusy(false); } }
  }
  return { run, busy, pending, saved, note };
}
type SplitMethod = "count" | "capacity" | "amounts";
const splitScale = 1_000_000n;
function splitAmount(value: string, discrete: boolean) {
  if (!TransportQuantity.safeParse(value).success) return 0n;
  const amount = BigInt(fixed(decimal(value), 6, "down").replace(".", ""));
  return discrete && amount % splitScale !== 0n ? 0n : amount;
}
const splitLabel = (amount: bigint) => fixed(exact(amount, splitScale), 6, "down").replace(/\.?0+$/, "");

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

function splitFlow(flows: PlanFlow[], index: number, method: SplitMethod, input: string, assignments: Record<string, string>) {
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
function mergeFlow(flows: PlanFlow[], ids: string[], assignments: Record<string, string>) {
  const selected = new Set(ids), rows = flows.filter(row => selected.has(row?.id));
  const first = rows[0], item = first?.cargo?.[0], owner = assignments[first?.id];
  if (selected.size < 2 || rows.length !== selected.size || !item?.lineId || !item.unit || !owner || !first.segmentId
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

export function ProjectPlanEditorPage() {
  const { params, can } = usePlansNavigation();
  const access = useEnterpriseWorkAccess(params.enterpriseId, "dispatch");
  if (!access.allowed || !access.active || !can("plans:manage")) return <CorePage actions={[{ id:"back", kind:"navigate", label:"返回项目计划", slot:"navigation",
    to: destination("transport-project-plans", { enterpriseId: params.enterpriseId, projectId: params.projectId }) }]}>
    <QueryState loading={access.pending} error={access.error} onRetry={access.retry}>
      <Alert type="info" title="请由本企业获授权的调度人员办理" />
    </QueryState>
  </CorePage>;
  return <ProjectPlanEditor key={`${params.enterpriseId}:${params.projectId}:${params.recordId}:${params.mode}`} />;
}
function ProjectPlanEditor() {
  const { params, can } = usePlansNavigation(), { enterpriseId, projectId, recordId, mode } = params, { request, queryKey } = useCoreRequest();
  const editing = mode === "edit", [form] = Form.useForm<Values>(), initialized = useRef(false), prefix = `/enterprises/${enterpriseId}`;
  const operation = useMultimodalOriginalOperation({ module: "project-plans", receipt: ProjectPlansReceiptSchema.parse, lookup: ProjectPlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.projectId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, projectId, enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "project-plan-editor", enterpriseId, projectId, recordId, mode], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const overview = ProjectPlansOverview.parse(await request(`${prefix}/transport-projects/${projectId}/plans`, { signal }));
    if (overview.projectId !== projectId || overview.visibility !== "coordination") throw new Error("当前没有共同计划维护范围");
    if (recordId === "new") {
      const preparation = ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal }));
      if (preparation.expectedProjectRevision !== overview.projectRevision || preparation.basePlanId !== null) throw new Error("原项目及首版计划来源已变化，请重读");
      return { overview, original: null, preparation };
    }
    const original = ProjectPlanSchema.parse(await request(`${prefix}/project-plans/${recordId}`, { signal }));
    if (original.projectId !== projectId || (editing ? original.state !== "draft" : original.state !== "confirmed")) throw new Error("原共同计划已变化");
    const preparation = editing ? null : ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal }));
    if (preparation && (preparation.expectedProjectRevision !== overview.projectRevision || preparation.basePlanId !== original.id)) throw new Error("原项目及后继计划来源已变化，请重读");
    return { overview, original, preparation };
  } });
  const data = source.data, unavailable = !data || Boolean(source.error) || source.isFetching;
  const proposal = usePlanProposal(enterpriseId, projectId);
  const taskLocked = proposal.busy || proposal.pending || Boolean(proposal.saved);
  const [parts, setParts] = useState(""), [sourceFlow, setSourceFlow] = useState<string>();
  const [splitMethod, setSplitMethod] = useState<SplitMethod>("count");
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  function draftCommand() {
    if (taskLocked || operation.unknown || operation.busy || !operation.ready || operation.receipt) throw new Error("请核对原办理");
    if (!data || unavailable) throw new Error("原计划来源待核");
    const values = form.getFieldsValue(true), flows = values.flows as PlanFlow[], flowContracts = values.flowContracts as Record<string, string> ?? {};
    const bindings = data.overview.contracts.filter(contract => contract.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0)).flatMap(contract => {
      const flowIds = flows.filter(flow => flowContracts[flow.id] === contract.orderId).map(flow => flow.id);
      return flowIds.length ? [{ orderId: contract.orderId, orderRevision: contract.orderRevision, quoteId: contract.quoteId, quoteVersion: contract.quoteVersion,
        scopeId: contract.scopeId, scopeRevision: contract.scopeRevision, flowIds }] : [];
    });
    if (flows.some(flow => !bindings.some(binding => binding.flowIds.includes(flow.id)))) throw new Error("每个计划批次必须选择实际承接合同");
    return SaveProjectPlan.parse({ operationId: crypto.randomUUID(), projectId, expectedProjectRevision: data.overview.projectRevision,
      ...(editing ? { id: data.original!.id } : {}), expectedRevision: editing ? data.original!.revision : 0,
      basePlanId: editing ? data.original!.basePlanId : data.original?.id ?? null, segments: values.segments, flows, bindings, evidence: values.evidence });
  }
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: taskLocked || unavailable || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt),
    onSave: async () => operation.execute(prefix + "/project-plans", draftCommand()) });
  const disabled = taskLocked || unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can("plans:manage");
  useEffect(() => {
    if (initialized.current || !data || unavailable) return;
    const original = editing ? data.original! : data.preparation!;
    form.setFieldsValue({ segments: original.segments, flows: original.flows, flowContracts: Object.fromEntries(original.bindings.flatMap(binding => binding.flowIds.map(id => [id, binding.orderId]))),
      evidence: "evidence" in original ? original.evidence : "" }); initialized.current = true; editor.markClean();
  }, [unavailable, data, form]);
  const segments = (Form.useWatch("segments", { form, preserve: true }) ?? []) as PlanSegment[], flows = (Form.useWatch("flows", { form, preserve: true }) ?? []) as PlanFlow[], assignments = (Form.useWatch("flowContracts", { form, preserve: true }) ?? {}) as Record<string, string>;
  const activeContracts = data?.overview.contracts.filter(contract => contract.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0)) ?? [],
    cargo = [...new Map(activeContracts.flatMap(contract => contract.cargo).map(line => [line.lineId, line])).values()];
  // 段号、节点和版本由原计划提供，表单只登记时间和作业条件。
  const selectedIndex = sourceFlow ? flows.findIndex(flow => flow?.id === sourceFlow) : -1;
  const split = selectedIndex >= 0 && parts ? splitFlow(flows, selectedIndex, splitMethod, parts, assignments) : undefined;
  const selectedLine = flows[selectedIndex]?.cargo?.[0];
  const splitUnit = selectedLine ? planUnit(selectedLine.unit) : "";
  const selectedFlow = flows[selectedIndex];
  const mergeChoices = selectedFlow && selectedLine && selectedFlow.cargo.length === 1 ? flows.filter(flow => flow?.id && flow !== selectedFlow
    && flow.segmentId === selectedFlow.segmentId && assignments[flow.id] === assignments[selectedFlow.id]
    && flow.cargo?.length === 1 && flow.cargo[0]?.lineId === selectedLine.lineId && flow.cargo[0]?.unit === selectedLine.unit)
    .map(flow => ({ value: flow.id, label: `${flow.title} · ${flow.cargo[0].quantity} ${splitUnit}` })) : [];
  const merge = sourceFlow && mergeIds.length ? mergeFlow(flows, [sourceFlow, ...mergeIds], assignments) : undefined;
  const [allocationIssue, setAllocationIssue] = useState<string>();
  function replaceBatches(next: { flows: PlanFlow[]; flowContracts: Record<string, string> }) {
    const original = form.getFieldsValue(true);
    if (JSON.stringify(original.flows) !== JSON.stringify(flows) || JSON.stringify(original.flowContracts ?? {}) !== JSON.stringify(assignments)) {
      setAllocationIssue("货量或承接合同已变化，请按当前计划重新选择批次。");
      setSourceFlow(undefined); setParts(""); setMergeIds([]); return;
    }
    setAllocationIssue(undefined);
    form.setFieldValue("flows", next.flows);
    form.setFieldValue("flowContracts", next.flowContracts);
    editor.formProps.onValuesChange?.({}, form.getFieldsValue(true));
    setSourceFlow(undefined); setParts(""); setMergeIds([]);
  }
  const byId = new Map(segments.map(segment => [segment.id, segment]));
  function upstream(index: number, selected?: number) {
    const flow = flows[index], current = byId.get(flow?.segmentId);
    if (!current?.from) return [];
    const used = new Set(flow.sources?.filter((_, i) => i !== selected).map(source => source.flowId));
    return flows.flatMap((other, i) => {
      const previous = byId.get(other.segmentId);
      if (!other.id || other.id === flow.id || used.has(other.id) || !previous?.to
        || previous.to.id !== current.from.id || previous.to.version !== current.from.version) return [];
      return [{ value: other.id, label: (other.title || "计划批次 " + (i + 1)) + " · " + previous.title }];
    });
  }
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回项目计划", slot: "navigation", to: destination("transport-project-plans", { enterpriseId, projectId }) }];
  if (proposal.pending) actions.push({ id: "observe-plan", kind: "command", label: "核对原任务", pending: proposal.busy, disabled: proposal.busy,
    execute: async () => { if (await proposal.run()) editor.markClean(); } });
  else if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原保存", execute: async () => { const value = await operation.reconcile(); if (value) editor.markClean(); return value; } });
  else if (operation.receipt || proposal.saved) actions.push({ id: "result", kind: "navigate", label: "查看计划并逐方确认", to: destination("transport-project-plans", { enterpriseId, projectId }) });
  else actions.push({ id: "save", kind: "save", intent: "save", label: "保存共同计划草稿", emphasis: "primary", form, onSave: editor.submit, permissions: permit("plans:manage"), disabled });
  if (!taskLocked && !operation.unknown && !operation.receipt && can("plans:manage") && can("plans:read")) actions.push({
    id: "agent-plan", kind: "command", label: "交给运输助手保存草稿", permissions: permit("plans:manage"), disabled, pending: proposal.busy,
    confirmation: "按当前合同范围、运输段和分配量创建运输助手任务并保存计划草稿？不会确认计划或占用运力。",
    execute: async () => { await form.validateFields(); if (await proposal.run(draftCommand())) editor.markClean(); }
  });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || proposal.busy} />
    <CorePage<Values> title={editing ? "编辑共同计划" : recordId === "new" ? "准备共同计划" : "准备后继计划"} actions={actions}>
      <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>
      {proposal.note && <Alert type="warning" title={proposal.note} />}
      {proposal.saved && <Alert type="success" title="已核对任务与计划草稿收据，请各承接方确认范围" />}
      {proposal.pending && !proposal.note && !proposal.busy && <Alert type="warning" title="有未核对的运输任务，请先查看原结果" />}
      {operation.receipt && <Alert type="success" title="共同计划草稿已保存" />}{operation.unknown && <Alert type="warning" title="原结果待核，不能重发" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="保存未完成" description={transportOperationFailure(operation.failure || editor.error)} />}
      {data && (data.original?.basePlanId ?? null) === null && (editing || !data.original) && !taskLocked && !operation.receipt && !operation.unknown && <FormSection title={data.overview.mode === "SINGLE_LEAD" ? "主承运合同分批" : "直签合同分批"}>
        <Select aria-label="选择待拆流向" placeholder="选择运输段和货物" disabled={disabled} value={sourceFlow}
          options={flows.filter(flow => flow?.id).map(flow => ({ value: flow.id, label: [
            data.overview.contracts.find(c => c.orderId === assignments[flow.id])?.number, byId.get(flow.segmentId)?.title, flow.title,
            ...(flow.cargo ?? []).map(line => (line?.quantity ?? "—") + " " + planUnit(line?.unit ?? ""))].filter(Boolean).join(" · ") }))}
          onChange={value => { setSourceFlow(value); setParts(""); setMergeIds([]); setAllocationIssue(undefined); }} />
        {allocationIssue && <Alert type="warning" title={allocationIssue} />}
        <Segmented aria-label="分批方式" value={splitMethod} disabled={disabled || !!mergeIds.length} options={[
          { label: "按批数", value: "count" }, { label: "按单批上限", value: "capacity" }, { label: "指定数量", value: "amounts" }
        ]} onChange={value => { setSplitMethod(value as SplitMethod); setParts(""); }} />
        <Input aria-label={splitMethod === "count" ? "计划拆分份数" : splitMethod === "capacity" ? "单批数量上限" : "各批数量"}
          value={parts} maxLength={2100} inputMode={splitMethod === "count" ? "numeric" : splitMethod === "capacity" ? "decimal" : "text"}
          placeholder={splitMethod === "count" ? "批数（2 至 100）" : splitMethod === "capacity" ? `每批最多（${splitUnit || "原单位"}）` : "各批数量，如 40，30，30"}
          disabled={disabled || !sourceFlow || !!mergeIds.length} onChange={e => setParts(e.target.value)} />
        {split && <span>{split.parts.length} 批 · {split.parts.length <= 8 ? split.parts.join(" ＋ ") : `首批 ${split.parts[0]}，尾批 ${split.parts.at(-1)}，合计`} = {selectedLine?.quantity} {splitUnit}</span>}
        {parts && !split && <Alert type="info" title={flows[selectedIndex]?.cargo?.length !== 1 ? "本批有多行货物，请逐行分配" : splitMethod === "amounts"
          ? `各批须为正数，合计 ${selectedLine?.quantity ?? "待核"} ${splitUnit}，并与前后段来源相符` : "请核对批次、单批数量及承接来源。件、箱、车须为整数。"} />}
        <Button htmlType="button" disabled={!split || disabled || !!mergeIds.length} onClick={() => {
          if (split && !disabled && !mergeIds.length) replaceBatches(split.apply());
        }}>应用分批</Button>
        {(mergeChoices.length > 0 || mergeIds.length > 0) && <>
          <Select mode="multiple" aria-label="合并同段批次" placeholder="选择同段合并批次" value={mergeIds} disabled={disabled || !!parts}
            options={mergeChoices} onChange={value => setMergeIds(Array.isArray(value) ? value : [])} allowClear />
          {merge ? <span>{mergeIds.length + 1} 批合为 {merge.quantity} {planUnit(merge.unit)}</span>
            : !!mergeIds.length && <Alert type="warning" title="请核对所选批次的前序、流向与数量" />}
          <Button htmlType="button" disabled={!merge || disabled || !!parts} onClick={() => {
            if (merge && !disabled && !parts) replaceBatches(merge);
          }}>应用合批</Button>
        </>}
      </FormSection>}
      <FormSection title="原项目运输段" description="修改批次或承接合同后，各方需重新确认。"><Form.List name="segments">{fields => <>{fields.map(field => <FormSection key={field.key} title={segments[field.name]?.title ?? "原项目段"}>
        {dateField([field.name, "departureFrom"], "最早出发", disabled)}{dateField([field.name, "departureUntil"], "最晚出发", disabled)}{dateField([field.name, "arrivalUntil"], "到达截止", disabled)}
        {noteField([field.name, "handlingEvidence"], "原交接条件与作业安排", disabled)}
      </FormSection>)}</>}</Form.List></FormSection>
      <FormSection title="本次批次与前序来源"><Form.List name="flows">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`计划批次 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "批次名称", 160, disabled)}
        <Form.Item name={[field.name, "segmentId"]} label="原运输段" rules={[{ required: true }]}><Select disabled={disabled || Boolean(flows[field.name]?.sources?.length)
            || flows.some(flow => flow.sources?.some(source => source.flowId === flows[field.name]?.id))}
            options={segments.map(segment => ({ value: segment.id, label: segment.title }))} /></Form.Item>
        <Select aria-label={`批次 ${field.name + 1} 承接合同`} disabled={disabled} value={assignments[flows[field.name]?.id]} options={activeContracts.map(contract => ({ value: contract.orderId, label: `${contract.number} · ${contract.scopeTitle}` }))}
          onChange={value => { form.setFieldValue(["flowContracts", flows[field.name].id], value); editor.formProps.onValuesChange?.({}, form.getFieldsValue(true)); }} />
        <Form.Item name={[field.name, "cargo"]} label="本批货物数量" rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
        <Form.List name={[field.name, "sources"]}>{(sources, controls) => <>{sources.map(source => <FormSection key={source.key} title={`前序来源 ${source.name + 1}`}>
          <Form.Item name={[source.name, "flowId"]} label="前序批次" rules={[{ required: true }]}><Select disabled={disabled} options={upstream(field.name, source.name)} /></Form.Item>
          <Form.Item name={[source.name, "cargo"]} label="从该批次转入量" rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
          <Button disabled={disabled} onClick={() => controls.remove(source.name)}>移除本来源</Button>
        </FormSection>)}<Button disabled={disabled || sources.length >= 100 || !upstream(field.name).length} onClick={() => controls.add({ flowId: undefined, cargo: [] })}>增加前序来源</Button></>}</Form.List>
        <Button disabled={disabled || fields.length < 2 || flows.some(flow => flow.sources?.some(source => source.flowId === flows[field.name]?.id))} onClick={() => remove(field.name)}>移除此计划批次</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 500} onClick={() => add({ id: crypto.randomUUID(), title: "", segmentId: undefined, cargo: [], sources: [] })}>增加计划批次</Button></>}</Form.List></FormSection>
      {noteField(["evidence"], "本次计划依据", disabled)}
    </CorePage></Form>;
}
