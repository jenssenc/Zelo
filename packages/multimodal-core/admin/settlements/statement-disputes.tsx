/** 原账单逐行往返页面；金额和处理结果由原服务决定，保存绑定已读版本，unknown只查本域原收据。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { BillingMoney } from "../../src/billing/contracts";
import { ChargeDetailSchema, SettlementExportSchema } from "../../src/settlements/contracts";
import { financeTimestamp } from "../../src/settlements/client-shared";
import { statementPaymentStates, statementPaymentText } from "../../src/settlements/statement-disputes/client";
import { ApplyStatementResolution, DecideStatementLines, RespondStatementLines, StatementDisputePublicReceipt, StatementDisputeReceiptLookup, StatementDisputeView,
  StatementVersionExport, type StatementDisputeProjection, type StatementPaymentBalance } from "../../src/settlements/statement-disputes/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";
import { acceptedReplacementLines } from "./statement-replacement";

const pageId = "settlement-statement-line-review", modes = z.enum(["view", "decide", "respond", "apply"]);
const states = { disputed: "有逐行异议", answered: "财务已答复，待对方核对", agreed: "对方已认可，待关联原账结果", applied: "已关联原账处理结果" };
const responseLabels = { uphold: "维持并解释", credit: "已关联真实冲减", withdraw: "原费用已冲减至零" };
const path = (enterpriseId: string, recordId: string) => settlementPath(enterpriseId, `statements/${recordId}/line-review`);
const sourceKey = (value: StatementDisputeView) => JSON.stringify([value.statement, value.record, value.sourceFingerprint, value.resolutionSource]);
type DisplayLine = Pick<StatementDisputeProjection["lines"][number], "chargeId" | "name" | "originalAmount" | "response" | "credits">
  & { currentAmount: string | null; acceptedAmount: string | null; disputedAmount: string | null; evidence: string | null };
const displayLines = (value: StatementDisputeView): DisplayLine[] => value.record?.lines ?? value.statement.lines.map(line => ({
  chargeId: line.chargeId, name: value.statement.chargeSnapshots.find(item => item.chargeId === line.chargeId)?.name ?? null,
  originalAmount: line.amount, currentAmount: null, acceptedAmount: null, disputedAmount: null, response: null, credits: [], evidence: null
}));
const amount = (value: string | null) => value === null ? "尚未逐行办理" : `${value} 元`;
function ReviewLines({ lines, payment }: { lines: DisplayLine[]; payment?: StatementPaymentBalance }) {
  const { params, navigate } = useSettlementNavigation();
  return <Table<DisplayLine> rowKey="chargeId" pagination={false} dataSource={lines} columns={[
    { title: "原费用", key: "charge", render: (_, line) => <Button onClick={() => navigate("settlement-detail", { enterpriseId: params.enterpriseId, kind: "charges", recordId: line.chargeId })}><DataTableText primary={line.name ?? "原费用"} secondary={line.chargeId} /></Button> },
    { title: "原账单金额", dataIndex: "originalAmount", render: amount }, { title: "本次对账金额", dataIndex: "currentAmount", render: amount },
    { title: "认可金额", dataIndex: "acceptedAmount", render: amount }, { title: "争议金额", dataIndex: "disputedAmount", render: amount },
    ...(payment ? [{ title: "当前付款余额", key: "payment", render: (_: unknown, line: DisplayLine) => {
      const current = payment.lines.find(row => row.chargeId === line.chargeId);
      return current ? statementPaymentText(current) : "待核";
    } }] : []),
    { title: "本次认可／异议说明", dataIndex: "evidence", render: value => value ?? "尚未登记" },
    { title: "财务处理", key: "response", render: (_, line) => line.response ? <DataTableText primary={responseLabels[line.response.kind]}
      secondary={`${line.response.actor.name} · ${at(line.response.actor.at)} · ${line.response.actor.evidence}`} /> : "尚无本轮答复" },
    { title: "真实冲减", key: "credits", render: (_, line) => line.credits.length ? line.credits.map(credit => `${credit.amount} 元 · ${credit.id}`).join("；") : "未关联冲减" }
  ]} />;
}
function useDisputeOperation(enterpriseId: string, recordId: string, mode: "decide" | "respond" | "apply") {
  const readReceipt = (input: unknown) => {
    const receipt = StatementDisputePublicReceipt.parse(input);
    if (receipt.action !== mode) throw new Error("原收据与本次办理方式不一致"); return receipt;
  };
  return useMultimodalOriginalOperation<z.infer<typeof StatementDisputePublicReceipt>>({ module: `statement-line-review:${mode}`,
    receipt: readReceipt, lookup: input => { const result = StatementDisputeReceiptLookup.parse(input);
      return result.status === "recorded" ? { ...result, receipt: readReceipt(result.receipt) } : result; },
    identity: receipt => ({ id: receipt.record.id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, subjectId: receipt.record.updatedBy }),
    recovery: { lookup: (request, operationId) => request(settlementPath(enterpriseId, `statement-reviews/operations/${operationId}`)) }
  }, recordId, enterpriseId);
}
export function StatementDisputePage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <StatementDisputeWorkspace key={JSON.stringify([queryKey, params])} />;
}
function StatementDisputeWorkspace() {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const session = useCoreSession(), exportRun = useRef<AbortController | null>(null);
  useEffect(() => () => exportRun.current?.abort(), []);
  const mode = modes.safeParse(params.mode), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const tenantId = session.data?.tenantId, readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const key = [...queryKey, "statement-line-review", tenantId, enterpriseId, recordId, params.mode, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (!readable) throw new Error("当前没有读取原账单的权限");
    z.string().uuid().parse(enterpriseId); z.string().uuid().parse(recordId); if (!mode.success) throw new Error("请从原账单打开逐行对账入口");
    const value = StatementDisputeView.parse(await request(path(enterpriseId, recordId), {
      params: { offset, limit, ...(mode.data === "view" ? { payment: "current" } : {}) }, signal }));
    if (value.statement.id !== recordId || value.statement.tenantId !== tenantId || value.statement.enterpriseId !== enterpriseId
      || value.record && (value.record.id !== recordId || value.record.tenantId !== tenantId || value.record.enterpriseId !== enterpriseId))
      throw new Error("逐行对账与原企业或账单不一致");
    return value;
  } });
  const current = readable && !query.error && !query.isPlaceholderData && query.data?.statement.tenantId === tenantId ? query.data : undefined;
  const blocked = !current || query.fetchStatus !== "idle";
  const payment = can("settlements:read") && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? current?.payment : undefined;
  const exportReady = Boolean(current && current.statement.tenantId === session.data?.tenantId) && session.isCurrent("multimodal")
    && can("settlements:read") && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const exportSource = useRef({ ready: exportReady, statement: current?.statement });
  exportSource.current = { ready: exportReady, statement: current?.statement };
  if (mode.success && mode.data !== "view") return <StatementDisputeEditor mode={mode.data} query={query} readable={readable} />;
  const target = (next: string) => destination(pageId, { enterpriseId, recordId, mode: next });
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回原账单", slot: "navigation", to: destination("settlement-detail", { enterpriseId, kind: "statements", recordId }) },
    { id: "refresh", kind: "command", label: "刷新原答复", slot: "tools", intent: "refresh", disabled: !readable, execute: () => query.refetch({ throwOnError: true }) }];
  if (current) actions.push({ id: "export", kind: "command", label: "导出此版本账单", slot: "tools", intent: "review", permissions: permit("settlements:read"),
    disabled: !exportReady, execute: async () => {
      const { ready, statement } = exportSource.current;
      if (!ready || !statement || exportRun.current) throw new Error("请先核对当前账单版本");
      const attempt = new AbortController(); exportRun.current = attempt;
      try {
        const file = SettlementExportSchema.parse(await request(`${path(enterpriseId, recordId)}/export`, {
          params: { expectedRevision: statement.revision }, signal: attempt.signal }));
        attempt.signal.throwIfAborted();
        const value = StatementVersionExport.parse(JSON.parse(file.content)), latest = exportSource.current;
        const name = `multimodal-statement-${recordId}-v${statement.revision}.json`;
        if (!latest.ready || latest.statement !== statement || file.fileName !== name || value.statement.id !== recordId
          || value.statement.enterpriseId !== enterpriseId || value.statement.tenantId !== statement.tenantId || value.statement.revision !== statement.revision)
          throw new Error("当前账单已变化，请重新核对后导出");
        const link = document.createElement("a"), url = URL.createObjectURL(new Blob([file.content], { type: file.mediaType }));
        try { link.href = url; link.download = name; link.hidden = true; document.body.appendChild(link); link.click(); }
        finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      } finally { if (exportRun.current === attempt) exportRun.current = null; }
    } });
  if (current && ["pending", "disputed", "confirmed"].includes(current.statement.state) && current.record?.state !== "applied") {
    actions.push({ id: "decide", kind: "navigate", label: "登记对方逐行反馈", permissions: permit("settlements:reconcile"), disabled: blocked, to: target("decide") });
    if (current.record?.lines.some(line => line.disputedAmount !== "0.00" && !line.response)) actions.push({ id: "respond", kind: "navigate", label: "答复原争议行", permissions: permit("settlements:reconcile"), disabled: blocked, to: target("respond") });
  }
  const canDraftReplacement = Boolean(current && acceptedReplacementLines(current));
  if (canDraftReplacement) actions.push({ id: "replace-accepted", kind: "navigate", label: "按已认可金额编制替代账单", permissions: permit("settlements:reconcile"),
    disabled: blocked, to: destination("settlement-form", { enterpriseId, action: "replace-accepted-statement", recordId }) });
  if (current?.record?.state === "agreed") actions.push({ id: "apply", kind: "navigate", label: "关联原账处理结果", permissions: permit("settlements:confirm"), disabled: blocked || !current.resolutionSource, to: target("apply") });
  return <RecordDetailLayout title="账单认可与异议" onBack={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId })} header={<CorePage actions={actions}>{null}</CorePage>}>
    {readable ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      : <Alert type="warning" title="当前没有读取原账单的权限" />}
    {current && <RecordDetailStack>
      <RecordFacts items={[{ key: "statement", label: "原账单", value: recordId }, { key: "amount", label: "原账单金额", value: amount(current.statement.amount) },
        { key: "revision", label: "原账单／逐行修订", value: `${current.statement.revision} / ${current.record?.revision ?? 0}` },
        { key: "state", label: "往返状态", value: current.record ? states[current.record.state] : "尚未逐行办理" }, { key: "source", label: "费用来源更新", value: at(current.sourceUpdatedAt) },
        ...(current.record?.handledBy ? [{ key: "handler", label: "结果关联人", value: `${current.record.handledBy.name} · ${at(current.record.handledBy.at)}` }] : [])]} />
      <ListSection title="本账单当前付款余额">
        {payment ? <RecordFacts items={[{ key: "status", label: "付款核销状态", value: statementPaymentStates[payment.status] },
          { key: "amounts", label: "当前资金", value: statementPaymentText(payment), wide: true }]} />
          : <Alert type="info" title={query.isFetching ? "正在核对当前付款余额" : "暂无可核定的当前付款余额"} />}
      </ListSection>
      <ListSection title="逐行原额、认可与争议"><ReviewLines lines={displayLines(current)} payment={payment ?? undefined} /></ListSection>
      {!blocked && current.record?.state === "agreed" && !current.resolutionSource && <Alert type="info" title="暂未找到可以关联的原账结果"
        description={canDraftReplacement ? "可按双方已认可的逐行金额编制替代草稿。替代账单双方确认后，回本页关联原账结果。"
          : "请在原账单核对本次认可金额。需要替代账单时，请先完成双方确认，再回来刷新。"} />}
      {current.record?.replacementId && <Button disabled={!can("settlements:read")} onClick={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId: current.record!.replacementId! })}>查看实际确认的替代账单</Button>}
      <CoreList<StatementDisputeView["history"]["rows"][number]> query={{ ...query, data: current.history }} queryKey={key} rowKey="revision"
        pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(Math.min(100, size)); } }} columns={[
          { title: "往返修订", dataIndex: "revision" }, { title: "办理", dataIndex: "action", render: action => ({ decide: "对方反馈", respond: "财务答复", apply: "关联原账结果" }[action as "decide" | "respond" | "apply"]) },
          { title: "发生时间", key: "time", render: (_, event) => at(event.record.updatedAt) }, { title: "原操作号", dataIndex: "operationId" },
          { title: "本次依据与当次金额", key: "evidence", render: (_, event) => <DataTableText primary={event.evidence}
            secondary={event.record.lines.map(line => `${line.name ?? "费用"}：原额${line.originalAmount}，认可${line.acceptedAmount}，争议${line.disputedAmount}元；${line.evidence}`
              + (line.response ? `；${line.response.actor.name}于${at(line.response.actor.at)}答复：${line.response.actor.evidence}` : "")).join("；")} /> }
        ]} />
    </RecordDetailStack>}
  </RecordDetailLayout>;
}
type EditValues = { lines: { chargeId: string; acceptedAmount: string; evidence: string }[]; evidence: string;
  confirmedName?: string; confirmedAt?: string; handlerName?: string; chargeId?: string; decision?: "uphold" | "credit" | "withdraw"; adjustmentIds?: string[] };
function StatementDisputeEditor({ mode, query, readable }: { mode: "decide" | "respond" | "apply"; query: UseQueryResult<StatementDisputeView, Error>; readable: boolean }) {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<EditValues>(), operation = useDisputeOperation(enterpriseId, recordId, mode), [baseline, setBaseline] = useState<StatementDisputeView>();
  const chargeId = Form.useWatch("chargeId", form) as string | undefined, decision = Form.useWatch("decision", form) as EditValues["decision"];
  const queryReady = readable && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  useEffect(() => { if (!baseline && queryReady && query.data) {
    setBaseline(query.data); if (mode === "decide") form.setFieldsValue({ lines: query.data.statement.lines.map(line => ({ chargeId: line.chargeId,
      acceptedAmount: query.data!.record?.lines.find(item => item.chargeId === line.chargeId)?.acceptedAmount,
      evidence: query.data!.record?.lines.find(item => item.chargeId === line.chargeId)?.evidence })) } as Partial<EditValues>);
  } }, [baseline, query.data, queryReady, form, mode]);
  const changed = Boolean(baseline && query.data && sourceKey(baseline) !== sourceKey(query.data)), current = queryReady ? baseline : undefined;
  const resolution = current?.resolutionSource;
  const permission = mode === "apply" ? "settlements:confirm" : "settlements:reconcile";
  const eligible = current && (mode === "apply" ? current.record?.state === "agreed" && Boolean(resolution) : ["pending", "disputed", "confirmed"].includes(current.statement.state)
    && (mode === "decide" ? current.record?.state !== "applied" : current.record?.lines.some(line => line.disputedAmount !== "0.00" && !line.response)));
  const locked = !current || !eligible || changed || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(permission);
  const chargeQuery = useQuery({ queryKey: [...queryKey, "statement-response-charge", enterpriseId, recordId, chargeId], enabled: mode === "respond" && Boolean(chargeId) && Boolean(current),
    queryFn: async ({ signal }) => {
      if (!current?.record?.lines.some(line => line.chargeId === chargeId && line.disputedAmount !== "0.00" && !line.response)) throw new Error("请从当前原争议行选择费用");
      const value = ChargeDetailSchema.parse(await request(settlementPath(enterpriseId, `charges/${z.string().uuid().parse(chargeId)}`), { signal }));
      if (value.charge.id !== chargeId || value.charge.enterpriseId !== enterpriseId || value.charge.counterpartyId !== current.statement.counterpartyId
        || value.charge.direction !== current.statement.direction) throw new Error("原冲减来源与当前账单不一致"); return value;
    } });
  const availableCredits = chargeQuery.error || chargeQuery.isFetching ? [] : chargeQuery.data?.adjustments.filter(credit => credit.kind === "credit"
    && !current?.record?.lines.some(line => line.credits.some(saved => saved.id === credit.id))) ?? [];
  const saveLocked = locked || mode === "respond" && (!chargeId || !chargeQuery.data || Boolean(chargeQuery.error) || chargeQuery.isFetching);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: saveLocked, onSave: async values => {
    if (!current || changed || mode === "apply" && !resolution) throw new Error("原账单、答复或费用依据已变化，请保留输入并重新核对");
    const command = { expectedRevision: current.record?.revision ?? 0,
      expectedStatementRevision: current.statement.revision, sourceFingerprint: current.sourceFingerprint, evidence: values.evidence };
    const body = mode === "decide" ? DecideStatementLines.omit({ operationId: true }).parse({ ...command, lines: values.lines,
      confirmedName: values.confirmedName, confirmedAt: financeTimestamp(values.confirmedAt ?? "") }) : mode === "respond" ? RespondStatementLines.omit({ operationId: true }).parse({ ...command,
        handlerName: values.handlerName, lines: [{ chargeId: values.chargeId, decision: values.decision,
          adjustmentIds: values.decision === "uphold" ? [] : values.adjustmentIds ?? [], evidence: values.evidence }] })
      : ApplyStatementResolution.omit({ operationId: true }).parse({ ...command, confirmedName: values.confirmedName,
        ...(resolution?.kind === "replacement" ? { replacementId: resolution.statement.id } : {}) });
    return operation.execute(`${path(enterpriseId, recordId)}/${{ decide: "decisions", respond: "responses", apply: "resolution" }[mode]}`, body);
  } });
  useEffect(() => { if (baseline && !editor.dirty && !operation.receipt) editor.markClean(); }, [baseline]);
  const actions: CoreAdminPageAction<EditValues>[] = [];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: { decide: "保存对方本次反馈", respond: "保存本行答复", apply: "关联原账实际结果" }[mode], permissions: permit(permission),
    emphasis: "primary", form, disabled: saveLocked, onSave: editor.submit });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={{ decide: "登记对方逐行反馈", respond: "答复原账单争议", apply: "关联原账处理结果" }[mode]}
      onBack={() => navigate(pageId, { enterpriseId, recordId, mode: "view" })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {readable ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
        : <Alert type="warning" title="当前没有读取原账单的权限" />}
      {changed && <Alert type="warning" title="原依据已变化，当前输入已保留" description="请返回原账单重新核对本次版本后办理。" />}
      {current && !eligible && !operation.receipt && <Alert type="info" title="当前账单没有待办理的本项动作" description="请返回原账单核对最新反馈、处理结果和双方确认状态。" />}
      {operation.unknown && <Alert type="warning" title="办理结果待核对" description={`请保留原操作号 ${operation.operationId} 并核对原办理。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={transportOperationFailure(operation.failure || editor.error)} />}
      {operation.receipt && <RecordDetailStack><Alert type="success" title="本次办理已保存" description={`原操作号 ${operation.receipt.operationId}`} />
        <ReviewLines lines={operation.receipt.record.lines} /><Button onClick={() => navigate(pageId, { enterpriseId, recordId, mode: "view" })}>查看当前答复与历史</Button></RecordDetailStack>}
      {current && !operation.receipt && <RecordDetailStack><RecordFacts items={[{ key: "statement", label: "原账单", value: recordId },
        { key: "amount", label: "原额", value: amount(current.statement.amount) }, { key: "revision", label: "已核账单／逐行修订", value: `${current.statement.revision} / ${current.record?.revision ?? 0}` }]} />
        {mode === "decide" ? <FormSection title="对方本次逐行反馈">
          <Form.Item name="confirmedName" label="实际反馈方名称" rules={[{ required: true }, { max: 160 }]}><Input disabled={locked} maxLength={160} /></Form.Item>
          <Form.Item name="confirmedAt" label="实际反馈时间（含时区）" rules={[{ required: true }]}><Input disabled={locked} placeholder="2026-12-07T10:00:00+08:00" /></Form.Item>
          <Form.List name="lines">{fields => fields.map((field, index) => <FormSection key={field.key} title={displayLines(current)[index]?.name ?? `费用 ${index + 1}`}>
            <Form.Item name={[field.name, "chargeId"]} hidden><Input /></Form.Item>
            <RecordFacts items={[{ key: "original", label: "原账单金额", value: amount(displayLines(current)[index]?.originalAmount ?? null) },
              { key: "current", label: "上次对账金额", value: amount(displayLines(current)[index]?.currentAmount ?? null) }]} />
            <Form.Item name={[field.name, "acceptedAmount"]} label="本次明确认可金额（元）" rules={[{ required: true }, { validator: async (_, value) => { if (!BillingMoney.safeParse(value).success) throw new Error("金额须保留两位小数，完全异议填写0.00"); } }]}><Input disabled={locked} inputMode="decimal" placeholder="60.00" /></Form.Item>
            <Form.Item name={[field.name, "evidence"]} label="本行认可或异议说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
          </FormSection>)}</Form.List>
        </FormSection> : mode === "respond" ? <FormSection title="责任财务答复一行原争议">
          <Form.Item name="chargeId" label="原争议费用" rules={[{ required: true }]}><Select disabled={locked} options={current.record?.lines.filter(line => line.disputedAmount !== "0.00" && !line.response)
            .map(line => ({ value: line.chargeId, label: `${line.name ?? "原费用"} · 争议 ${line.disputedAmount} 元` }))} onChange={() => form.setFieldsValue({ adjustmentIds: [], decision: undefined })} /></Form.Item>
          {chargeId && <QueryState loading={chargeQuery.isPending} error={chargeQuery.error} onRetry={() => chargeQuery.refetch({ throwOnError: true })}>{null}</QueryState>}
          <Form.Item name="decision" label="本行处理" rules={[{ required: true }]}><Select disabled={locked} options={Object.entries(responseLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
          {decision && decision !== "uphold" && <Form.Item name="adjustmentIds" label="已经落原账的实际冲减" rules={[{ required: true, type: "array", min: 1 }]}><Select disabled={saveLocked} mode="multiple"
            options={availableCredits.map(credit => ({ value: credit.id, label: `${credit.amounts.gross} 元 · ${credit.reason} · ${at(credit.createdAt)}` }))} /></Form.Item>}
          <Form.Item name="handlerName" label="责任财务名称" rules={[{ required: true }, { max: 160 }]}><Input disabled={locked} maxLength={160} /></Form.Item>
          <Alert type="info" title="答复仅关联真实原账" description="维持登记解释；冲减或撤回先在原费用办理实际调整，再选择原记录。对方随后核对并可再次提出异议。" />
        </FormSection> : <FormSection title="原账处理结果">
          {resolution?.kind === "withdraw" ? <Alert type="info" title="原费用已全部冲减至零" description="本次关联原账单撤回结果，原账单历史和资金记录仍保留。" />
            : resolution && <><RecordFacts items={[
              { key: "resolved-statement", label: resolution.kind === "replacement" ? "双方已确认的替代账单" : "双方已确认的原账单", value: resolution.statement.id },
              { key: "resolved-amount", label: "确认金额", value: amount(resolution.statement.amount) },
              { key: "resolved-revision", label: "账单修订", value: resolution.statement.revision },
              ...([ ["本方确认", resolution.statement.ownerConfirmation], ["对方确认", resolution.statement.counterpartyConfirmation] ] as const)
                .flatMap(([label, confirmation]) => confirmation ? [{ key: label, label, value: `${confirmation.name} · ${at(confirmation.at)} · ${confirmation.evidence}`, wide: true }] : [])
            ]} />
              {resolution.kind === "replacement" && <Button disabled={locked} onClick={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId: resolution.statement.id })}>查看替代账单</Button>}
            </>}
          <Form.Item name="confirmedName" label="责任财务名称" rules={[{ required: true }, { max: 160 }]}><Input disabled={locked} maxLength={160} /></Form.Item>
        </FormSection>}
        <FormSection title="本次办理依据"><Form.Item name="evidence" label="原凭据与说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
      </RecordDetailStack>}
    </RecordDetailLayout></Form>;
}
export function statementDisputePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/settlements/statements/:recordId/line-review/:mode", title: "账单认可与异议", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: StatementDisputePage }];
}
export function statementDisputeAction(enterpriseId: string, statementId: string): CoreAdminPageAction<unknown> {
  return { id: "statement-line-review", kind: "navigate", label: "核对付款余额与异议", permissions: permit("settlements:read"), to: destination(pageId, { enterpriseId, recordId: statementId, mode: "view" }) };
}
