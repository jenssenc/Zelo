/** 销售方红冲队列及原差额历史；只读原待办和票据引用，红冲与财务结清仍进入原办理页。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, QueryState, Select, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, DataTableStatus, ListSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Table, Tabs } from "@rental-os/platform-admin/ui";
import { InvoiceId } from "../../src/invoices/contracts";
import { InvoiceRedCorrectionTask, RedTaskHistory, RedTaskPage, type RedTaskAssessment } from "../../src/invoices/red-correction-tasks/contracts";
import { at, destination, invoicePath, permit, useInvoiceNavigation } from "./shared";

const stateLabels = { pending: "差额待处理", resolved: "本项已核平" };
const eventLabels = { opened: "首次形成待办", updated: "追加核对", resolved: "本项差额核平", reopened: "再次出现阻断" };
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
function TaskStatus({ value }: { value: InvoiceRedCorrectionTask }) {
  return <DataTableStatus variant="soft" tone={value.state === "pending" ? "warning" : "success"}>{stateLabels[value.state]}</DataTableStatus>;
}
export function invoiceRedCorrectionTaskAction(enterpriseId: string): CoreAdminPageAction<unknown> {
  return { id: "red-correction-tasks", kind: "navigate", label: "待红冲处理", permissions: permit("invoices:read"),
    to: destination("invoice-red-correction-tasks", { enterpriseId }) };
}
export function InvoiceRedCorrectionTasksPage() {
  const { params } = useInvoiceNavigation(), { queryKey } = useCoreRequest();
  return <Tasks key={JSON.stringify([queryKey, params])} />;
}
function Tasks() {
  const { params, navigate } = useInvoiceNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<"pending" | "resolved" | undefined>("pending");
  const key = [...queryKey, "invoice-red-correction-tasks", enterpriseId, offset, limit, state];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => {
    InvoiceId.parse(enterpriseId);
    const page = RedTaskPage.parse(await request(invoicePath(enterpriseId, "red-correction-tasks"), { params: { offset, limit, ...(state ? { state } : {}) }, signal }));
    if (page.rows.some(value => value.enterpriseId !== enterpriseId || state && value.state !== state)) throw new Error("红冲待办与当前企业或筛选不一致，请重新读取");
    return page;
  } });
  return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回票据", slot: "navigation", to: destination("invoices-enterprise", { enterpriseId }) }]}>
    <CoreList<InvoiceRedCorrectionTask> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<Select allowClear value={state} aria-label="红冲待办状态" placeholder="全部待办状态" options={Object.entries(stateLabels).map(([value, label]) => ({ value, label }))}
        onChange={value => { setState(value); setOffset(0); }} />}
      columns={[{ title: "原费用", key: "charge", render: (_, row) => <DataTableText primary={row.id} secondary={`原合同 ${row.current.business.id}`} /> },
        { title: "首次含税超额下限", key: "origin", render: (_, row) => money(row.origin.minimumReduction.gross) },
        { title: "最近含税超额下限", key: "current", render: (_, row) => money(row.current.minimumReduction.gross) },
        { title: "状态", key: "state", render: (_, row) => <TaskStatus value={row} /> },
        { title: "最近核对", dataIndex: "updatedAt", render: at },
        { title: "操作", key: "open", render: (_, row) => <Button disabled={query.isFetching} onClick={() => navigate("invoice-red-correction-task", { enterpriseId, recordId: row.id })}>核对原差额</Button> }]} />
    {!query.error && query.data?.total === 0 && <Alert type="info" title="当前筛选暂无已登记待办" description="合同是否可以财务结清，仍以原账务、票据和在途事项检查为准。" />}
  </CorePage>;
}
function Assessment({ value }: { value: RedTaskAssessment }) {
  const { navigate, can } = useInvoiceNavigation(), enterpriseId = value.enterpriseId;
  const references = [...value.blueReferences.map(reference => ({ ...reference, colour: "蓝票", originalAllocationId: null })),
    ...value.redReferences.map(reference => ({ ...reference, colour: "成功红票" }))];
  return <RecordDetailStack>
    <ListSection title="原业务金额与开票差额"><RecordFacts items={[
      { key: "revision", label: "原费用修订", value: value.chargeRevision },
      { key: "charge", label: "已确认费用价税", value: `未税 ${value.confirmedChargeAmounts.net}；税 ${value.confirmedChargeAmounts.tax}；含税 ${value.confirmedChargeAmounts.gross} 元` },
      { key: "reduction", label: "已知超额下限", value: `未税 ${value.minimumReduction.net}；税 ${value.minimumReduction.tax}；含税 ${value.minimumReduction.gross} 元` },
      { key: "quota", label: "可申请价税余额", value: value.quota ? `未税 ${value.quota.available.net}；税 ${value.quota.available.tax}；含税 ${value.quota.available.gross} 元` : "当前开票依据未核明，保留可核超额下限" },
      { key: "originals", label: "原在途蓝票申请", value: value.requestIds.length ? value.requestIds.join("、") : "本次核对未发现" }
    ]} /></ListSection>
    {value.missing.length > 0 && <Alert type="warning" title="本次核对的未完事项" description={value.missing.join("；")} />}
    <ListSection title="原蓝红票分配"><Table rowKey="allocationId" dataSource={references} pagination={{ pageSize: 20 }} columns={[
      { title: "原分配", key: "identity", render: (_, row) => <DataTableText primary={`${row.colour} · ${row.documentLineId}`} secondary={row.allocationId} /> },
      { title: "价税", key: "amount", render: (_, row) => <DataTableText primary={`含税 ${row.amounts.gross} 元`} secondary={`未税 ${row.amounts.net}；税 ${row.amounts.tax}`} /> },
      { title: "原蓝票分配", dataIndex: "originalAllocationId", render: value => value ?? "本行是原蓝票" },
      { title: "原匹配", dataIndex: "matchId" },
      { title: "原票据", key: "open", render: (_, row) => <Button disabled={!can("invoices:read")} onClick={() => navigate("invoice-detail", { enterpriseId, kind: "books", recordId: row.bookId })}>查看原票</Button> }
    ]} /></ListSection>
  </RecordDetailStack>;
}
export function InvoiceRedCorrectionTaskPage() {
  const { params } = useInvoiceNavigation(), { queryKey } = useCoreRequest();
  return <Task key={JSON.stringify([queryKey, params])} />;
}
function Task() {
  const { params, navigate } = useInvoiceNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const [tab, setTab] = useState("current");
  const query = useQuery({ queryKey: [...queryKey, "invoice-red-correction-task", enterpriseId, recordId], queryFn: async ({ signal }) => {
    InvoiceId.parse(enterpriseId); InvoiceId.parse(recordId);
    const value = InvoiceRedCorrectionTask.parse(await request(invoicePath(enterpriseId, `red-correction-tasks/${recordId}`), { signal }));
    if (value.id !== recordId || value.enterpriseId !== enterpriseId) throw new Error("待办与当前企业或原费用不一致，请重新读取");
    const history = RedTaskHistory.parse(await request(invoicePath(enterpriseId, `red-correction-tasks/${recordId}/history`), { signal }));
    if (history.length !== value.revision || history.some((event, index) => event.taskId !== recordId || event.revision !== index + 1
      || event.record.id !== recordId || event.record.enterpriseId !== enterpriseId || event.record.tenantId !== value.tenantId)
      || JSON.stringify(history.at(-1)?.record) !== JSON.stringify(value)) throw new Error("待办在读取历史时已变化，请刷新原记录");
    return { value, history };
  } });
  const current = query.error ? undefined : query.data, blocked = !current || query.isFetching;
  const actions: CoreAdminPageAction<unknown>[] = [
    { id: "back", kind: "navigate", label: "返回红冲待办", slot: "navigation", to: destination("invoice-red-correction-tasks", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原记录", slot: "tools", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) },
    { id: "charge", kind: "navigate", label: "核对原费用", permissions: permit("settlements:read"), disabled: blocked, to: destination("settlement-detail", { enterpriseId, kind: "charges", recordId }) },
    { id: "basis", kind: "navigate", label: "核对开票依据", permissions: permit("invoices:read"), disabled: blocked, to: destination("invoice-basis", { enterpriseId, recordId }) }
  ];
  return <RecordDetailLayout title="红冲待办" onBack={() => navigate("invoice-red-correction-tasks", { enterpriseId })}
    status={current && <TaskStatus value={current.value} />} facts={[{ key: "id", label: "原费用", value: recordId }]}
    header={<CorePage actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "current", label: "最近核对" }, { key: "origin", label: "首次差额" }, { key: "history", label: "完整历史" }]} />}>{null}</CorePage>}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {current && <RecordDetailStack>
        <RecordFacts items={[{ key: "business", label: "原合同", value: current.value.current.business.id }, { key: "party", label: "原购买方", value: current.value.current.counterpartyId },
          { key: "origin", label: "首次操作", value: current.value.originOperationId }, { key: "last", label: "最近核对时间", value: at(current.value.updatedAt) }]} />
        {tab === "history" ? <Table rowKey="revision" dataSource={current.history} pagination={{ pageSize: 20 }} columns={[
          { title: "版本", dataIndex: "revision" }, { title: "核对结果", key: "kind", render: (_, event) => eventLabels[event.kind] },
          { title: "含税超额下限", key: "reduction", render: (_, event) => money(event.record.current.minimumReduction.gross) },
          { title: "原操作", dataIndex: "operationId" }, { title: "保存时间", key: "at", render: (_, event) => at(event.record.updatedAt) }
        ]} /> : <Assessment value={tab === "origin" ? current.value.origin : current.value.current} />}
        <Alert type="info" title="红冲和退款分别办理" description="超额下限用于核对各价税分量，红票仍按原蓝票行确认。本项核平后，原账单、退款、在途申请和其他事项仍须逐项检查才能正式财务结清。" />
      </RecordDetailStack>}
    </QueryState>
  </RecordDetailLayout>;
}
export function invoiceRedCorrectionTaskPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "invoice-red-correction-tasks", path: "/enterprises/:enterpriseId/invoices/red-correction-tasks", title: "待红冲处理", parent: "invoices-enterprise", permissions: permit("invoices:read"), component: InvoiceRedCorrectionTasksPage },
    { id: "invoice-red-correction-task", path: "/enterprises/:enterpriseId/invoices/red-correction-tasks/:recordId", title: "红冲待办", parent: "invoice-red-correction-tasks", permissions: permit("invoices:read"), component: InvoiceRedCorrectionTaskPage }
  ];
}
