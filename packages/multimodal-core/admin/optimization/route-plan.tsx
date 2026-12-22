/** 普通路线采用沿原计划保存/确认；两步各自保留原操作定位，不在客户端重算或直接生效。 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { PlansReceiptSchema } from "../../src/transport-plans/contracts";
import { ProjectPlansReceiptSchema } from "../../src/transport-plans/project-contracts";
import { RoutePlanLink, RoutePlanLinks, RoutePlanPreparation, RoutePlanReceipt, RoutePlanReceiptLookup } from "../../src/optimization/route-plan-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at, destination, noteField, permit, useOptimizationNavigation } from "./shared";
const NativeReceipt = z.union([PlansReceiptSchema, ProjectPlansReceiptSchema]);
const NativeLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: NativeReceipt }).strict()]);
type Values = { evidence: string };
function useRoutePlanOperation(enterpriseId: string, id?: string) {
  return useMultimodalOriginalOperation({ module: "optimization-route-plan", receipt: RoutePlanReceipt.parse, lookup: RoutePlanReceiptLookup.parse,
    identity: value => ({ id: value.routePlanId, enterpriseId: value.enterpriseId, tenantId: value.tenantId }) }, id, enterpriseId);
}
export function RoutePlanEditor() { const { params } = useOptimizationNavigation(); return <Preparation key={`${params.enterpriseId}:${params.routeSearchId}:${params.candidateKey}`} />; }
function Preparation() {
  const { params, can, navigate } = useOptimizationNavigation(), { enterpriseId, routeSearchId, candidateKey } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const native = useMultimodalOriginalOperation({ module: `route-native-plan:${routeSearchId}:${candidateKey}`, receipt: NativeReceipt.parse, lookup: NativeLookup.parse,
    identity: value => ({ id: value.records[0].id, enterpriseId: value.enterpriseId, tenantId: value.tenantId }) }, undefined, enterpriseId), link = useRoutePlanOperation(enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "route-plan-prepare", enterpriseId, routeSearchId, candidateKey], meta: { liveRefresh: false }, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => { const value = RoutePlanPreparation.parse(await request(`/enterprises/${enterpriseId}/route-search/${routeSearchId}/plan-prepare`, { method: "post", data: { candidateKey }, signal }));
      if (value.routeSearchId !== routeSearchId || value.candidateKey !== candidateKey) throw new Error("原候选准备范围不符"); return value; } });
  const value = query.error ? undefined : query.data, busy = native.busy || link.busy, unknown = native.unknown || link.unknown;
  const disabled = !value || query.isFetching || busy || unknown || !native.ready || !link.ready || Boolean(link.receipt) || !can("plans:manage");
  const editor = useCoreForm({ form, disabled, permissions: permit("optimization:adopt"), onSave: async values => {
    if (!value) throw new Error("请先读取原候选准备");
    let operationId = native.receipt?.operationId ?? value.savedDraft?.operationId;
    if (!operationId) {
      const result = await native.execute(value.plan.kind === "project" ? `/enterprises/${enterpriseId}/project-plans` : `/enterprises/${enterpriseId}/transport-plans`,
        { ...value.plan.command, evidence: values.evidence }); operationId = result.operationId;
    }
    const result = await link.execute(`/enterprises/${enterpriseId}/route-search/${routeSearchId}/plan-links`, { candidateKey, observedBasisHash: value.basisHash, draftOperationId: operationId, evidence: values.evidence });
    editor.markClean(); return result;
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原线路观察", slot: "navigation", to: destination("route-search-detail", { enterpriseId, routeSearchId }) }];
  if (native.unknown) actions.push({ id: "native-recover", kind: "command", label: "核对原计划保存", execute: () => native.reconcile() });
  else if (link.unknown) actions.push({ id: "link-recover", kind: "command", label: "核对原关联", execute: () => link.reconcile() });
  else if (link.receipt) actions.push({ id: "result", kind: "navigate", label: "查看计划采用", to: destination("route-plan-detail", { enterpriseId, routePlanId: link.receipt.routePlanId }) });
  else actions.push({ id: "save", kind: "save", label: native.receipt || value?.savedDraft ? "关联已保存草稿" : "保存原计划草稿并关联", disabled, form, onSave: editor.submit, permissions: permit("optimization:adopt"), emphasis: "primary" });
  const failure = editor.error || native.failure || link.failure;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || unknown} busy={editor.busy || busy} />
    <CorePage title="将候选准备为原计划" summary="保存草稿后仍须原企业确认。项目计划由各合同企业确认自身范围。" actions={actions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {unknown && <Alert type="warning" title="原结果待核" description={`保留操作号 ${native.unknown ? native.operationId : link.operationId}，核清前不可重做。`} />}
      {Boolean(failure) && !unknown && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(failure)} />}
      {(native.receipt || value?.savedDraft) && !link.receipt && <Alert type="info" title="原计划草稿已保存，继续关联候选" />}
      {value && <><ListSection title="原计划草稿"><Table rowKey="id" dataSource={value.plan.command.segments} pagination={false} columns={[
        { title: "运输段", dataIndex: "title" }, { title: "最早发运", key: "from", render: (_, row) => at(row.departureFrom) }, { title: "到达截止", key: "until", render: (_, row) => at(row.arrivalUntil) }
      ]} /><RecordFacts items={[{ key: "flows", label: "保留货物批次", value: value.plan.command.flows.length },
        { key: "kind", label: "计划范围", value: value.plan.kind === "project" ? "原项目共同计划" : "原运输合同" }]} /></ListSection>
        {noteField(["evidence"], "选择与计划安排依据", disabled || editor.busy)}</>}
      {link.receipt && <Button onClick={() => navigate("route-plan-detail", { enterpriseId, routePlanId: link.receipt!.routePlanId })}>查看计划并继续确认</Button>}
    </CorePage></Form>;
}
export function RoutePlanAssociations({ enterpriseId, routeSearchId }: { enterpriseId: string; routeSearchId: string }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useOptimizationNavigation();
  const query = useQuery({ queryKey: [...queryKey, "route-plan-links", enterpriseId, routeSearchId], queryFn: async ({ signal }) => RoutePlanLinks.parse(await request(`/enterprises/${enterpriseId}/route-search/${routeSearchId}/plan-links`, { signal })) });
  return <ListSection title="原计划与采用"><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{!query.error && query.data && <Table rowKey="id" dataSource={query.data} pagination={{ pageSize: 10 }} columns={[
    { title: "状态", key: "state", render: (_, row) => row.state === "adopted" ? "已核实际采用" : "已关联草稿，待原确认" }, { title: "选择时间", key: "at", render: (_, row) => at(row.selectedAt) },
    { title: "采用时间", key: "adopted", render: (_, row) => at(row.result?.confirmedAt) }, { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("route-plan-detail", { enterpriseId, routePlanId: row.id })}>查看原计划</Button> }
  ]} />}</QueryState></ListSection>;
}
export function RoutePlanDetail() { const { params } = useOptimizationNavigation(); return <Adoption key={`${params.enterpriseId}:${params.routePlanId}`} />; }
function Adoption() {
  const { params } = useOptimizationNavigation(), { enterpriseId, routePlanId } = params, { request, queryKey } = useCoreRequest(), operation = useRoutePlanOperation(enterpriseId, routePlanId), [form] = Form.useForm<Values>();
  const query = useQuery({ queryKey: [...queryKey, "route-plan", enterpriseId, routePlanId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = RoutePlanLink.parse(await request(`/enterprises/${enterpriseId}/route-plans/${routePlanId}`, { signal }));
    if (value.id !== routePlanId || value.enterpriseId !== enterpriseId) throw new Error("原计划关联范围不符"); return value;
  } });
  const value = query.error ? undefined : query.data, disabled = !value || query.isFetching || value.state === "adopted" || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled, permissions: permit("optimization:adopt"), onSave: async values => {
    if (!value) throw new Error("原计划关联不可读"); const result = await operation.execute(`/enterprises/${enterpriseId}/route-plans/${routePlanId}/adopt`, { expectedRevision: value.revision, evidence: values.evidence });
    editor.markClean(); return result;
  } });
  const actions: CoreAdminPageAction<Values>[] = [];
  if (value) {
    actions.push({ id: "source", kind: "navigate", label: "原线路观察", slot: "navigation", to: destination("route-search-detail", { enterpriseId, routeSearchId: value.routeSearchId }) });
    actions.push({ id: "plan", kind: "navigate", label: "原计划办理与确认", permissions: permit("plans:read"), to: value.planKind === "project"
      ? destination("transport-project-plans", { enterpriseId, projectId: value.projectId! }) : destination("transport-plans-detail", { enterpriseId, kind: "plan", recordId: value.planId }) });
  }
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原采用结果", execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "refresh", kind: "command", label: "读取已保存结果", execute: () => query.refetch({ throwOnError: true }) });
  else if (value?.state === "prepared") actions.push({ id: "adopt", kind: "save", label: "核对正式确认并记录采用", form, onSave: editor.submit, disabled, permissions: permit("optimization:adopt"), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="线路计划与实际采用" actions={actions}><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {operation.unknown && <Alert type="warning" title="采用结果待核" description={`保留操作号 ${operation.operationId}`} />}
      {Boolean(editor.error || operation.failure) && !operation.unknown && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(editor.error || operation.failure)} />}
      {value && <><RecordFacts items={[{ key: "state", label: "状态", value: value.state === "adopted" ? "已核实际采用" : "已关联原草稿" },
        { key: "selected", label: "选择人", value: value.selectedBy }, { key: "time", label: "选择时间", value: at(value.selectedAt) }, { key: "basis", label: "选择依据", value: value.evidence, wide: true },
        { key: "adopted", label: "原计划确认时间", value: at(value.result?.confirmedAt) }, { key: "version", label: "确认修订", value: value.result?.revision ?? "尚未关联" }]} />
        {value.state === "prepared" && <><Alert type="info" title="草稿不计采用" description="在原计划完成确认后回此核对；共同计划须所有合同确认齐备。" />{noteField(["evidence"], "原确认核对依据", disabled || editor.busy)}</>}
      </>}
    </CorePage></Form>;
}
