/** 票据详情分列原申请、真实原票、业务匹配和税务事件；只显示原Core金额及独立状态。 */
import { useFinanceObserver } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { canRecordInvoiceRedInformation, InvoiceDetailSchema, InvoiceId, InvoiceObservationSchema, InvoiceRequestExportSchema, InvoiceRequestSchema, RedInvoiceQuotaSchema, unresolvedInvoiceEvents } from "../../src/invoices/contracts";
import { InvoiceQuotaReadSchema } from "../../src/invoices/quota-read-contracts";
import { invoiceCorrectionFromBookAction } from "./correction-request-source";
import { invoiceAction, invoiceEventLabels, invoiceEventOutcomes, invoiceForms, type InvoiceFormKind } from "./form";
import { invoiceRequestSplitAction } from "./request-splits";
import { invoiceBookForRequest, invoiceRequestRegistrationAction } from "./request-registration";
import { invoiceRedRequestAction } from "./red-request";
import { invoiceRedRegistrationAction } from "./red-registration";
import { enterpriseOperationFailure } from "../operations";
import { at, destination, invoicePath, InvoiceStatus, permit, useInvoiceNavigation, type InvoiceAdminFiles } from "./shared";
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
type Detail = { kind: "requests"; value: z.infer<typeof InvoiceRequestSchema> } | { kind: "books"; value: z.infer<typeof InvoiceDetailSchema> }
  | { kind: "observations"; value: z.infer<typeof InvoiceObservationSchema> };
function activeIncomingMatch({ book, document, matches, legallyVoided }: z.infer<typeof InvoiceDetailSchema>) {
  if (legallyVoided || book.state !== "matched" || book.direction !== "incoming" || !book.activeMatchId
    || document.id !== book.documentId || document.tenantId !== book.tenantId) return;
  const found = matches.filter(match => match.id === book.activeMatchId), match = found[0];
  if (found.length !== 1 || match.bookId !== book.id || match.documentId !== document.id || match.enterpriseId !== book.enterpriseId
    || match.tenantId !== book.tenantId || match.allocations.some(row => row.matchId !== match.id || row.tenantId !== book.tenantId
      || row.enterpriseId !== book.enterpriseId || row.bookId !== book.id || row.documentId !== document.id || row.colour !== document.colour
      || row.basis.direction !== "incoming" || row.basis.counterpartyId !== book.counterpartyId || row.basis.chargeId !== row.chargeId
      || !book.affectedChargeIds.includes(row.chargeId) || !document.lines.some(line => line.lineId === row.documentLineId))) return;
  return match;
}
export function InvoiceDetailPage({ files }: { files?: InvoiceAdminFiles }) {
  const { params } = useInvoiceNavigation(), { queryKey } = useCoreRequest();
  // 身份或范围切换同时释放原下载寿命和导出内容，不能只更换查询缓存。
  return <InvoiceDetail key={JSON.stringify([queryKey, params])} files={files} />;
}
function InvoiceDetail({ files }: { files?: InvoiceAdminFiles }) {
  const { params, navigate, can } = useInvoiceNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest();
  const session = useCoreSession(), tenantId = session.data?.tenantId;
  const [exported, setExported] = useState<z.infer<typeof InvoiceRequestExportSchema>>(), lifetime = useRef(new AbortController());
  const [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery<Detail>({ queryKey: [...queryKey, "invoice-detail", enterpriseId, kind, recordId], queryFn: async ({ signal }) => {
    if (!["requests", "books", "observations"].includes(kind)) throw new Error("票据记录类型无效");
    const result = await request(invoicePath(enterpriseId, `${kind}/${recordId}`), { signal });
    const detail: Detail = kind === "requests" ? { kind, value: InvoiceRequestSchema.parse(result) } : kind === "observations" ? { kind, value: InvoiceObservationSchema.parse(result) }
      : { kind: "books", value: InvoiceDetailSchema.parse(result) };
    const original = detail.kind === "books" ? detail.value.book : detail.value;
    if (original.enterpriseId !== enterpriseId || original.id !== recordId) throw new Error("票据详情与原企业或记录不一致");
    return detail;
  } });
  const value = query.error ? undefined : query.data, blocked = !value || query.isFetching;
  const readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("invoices:read"), ready = readable && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const currentIncomingMatch = ready && value?.kind === "books" && value.value.book.tenantId === tenantId
    && value.value.book.enterpriseId === enterpriseId && value.value.book.id === recordId ? activeIncomingMatch(value.value) : undefined;
  const linkedRequest = ready && value?.kind === "requests" && value.value.tenantId === tenantId && value.value.documentId ? value.value : undefined;
  const linkedBook = useQuery({ queryKey: [...queryKey, "invoice-request-book", enterpriseId, linkedRequest?.id, linkedRequest?.revision],
    enabled: Boolean(linkedRequest), queryFn: async ({ signal }) => {
      if (!linkedRequest) throw new Error("当前原申请没有已登记票据");
      const result = await request(invoicePath(enterpriseId, "books"), { params: { requestId: linkedRequest.id, offset: 0, limit: 2 }, signal });
      signal.throwIfAborted();
      if (!session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("当前原票读取权限已变化");
      return invoiceBookForRequest(result, linkedRequest);
    } });
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回票据", slot: "navigation", to: destination("invoices-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原记录", slot: "tools", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) }];
  const action = (id: InvoiceFormKind) => actions.push({ id, kind: "navigate", label: invoiceForms[id].title, permissions: permit(invoiceForms[id].permission), disabled: blocked, to: invoiceAction(enterpriseId, id, recordId) });
  if (value?.kind === "requests") {
    const book = linkedRequest && linkedBook.isSuccess && !linkedBook.isPlaceholderData && linkedBook.fetchStatus === "idle" ? linkedBook.data : undefined;
    if (book) actions.push({ id: "view-issued-invoice", kind: "navigate", label: book.state === "quarantined" ? "核对已登记真票" : "查看原票账簿",
      permissions: permit("invoices:read"), to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: book.id }) });
    if (query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
      const split = invoiceRequestSplitAction(enterpriseId, value.value);
      if (split) actions.push({ ...split, disabled: blocked || split.disabled });
      const registration = invoiceRequestRegistrationAction(enterpriseId, value.value);
      if (registration) actions.push({ ...registration, disabled: blocked });
    }
    if (ready && value.value.tenantId === tenantId && value.value.reissue) {
      const original = value.value.reissue;
      actions.push({ id: "reissue-source-red", kind: "navigate", label: "查看重开来源红票", permissions: permit("invoices:read"),
        to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: original.redBookId }) });
    }
    if (["draft", "returned"].includes(value.value.state)) action(value.value.purpose === "correction" ? "correction-request" : "request");
    if (["draft", "returned", "submitted", "approved"].includes(value.value.state)) action("prepare-decision");
    if (["submitted", "approved", "issuing", "unknown"].includes(value.value.state)) action("decision");
    if (canRecordInvoiceRedInformation(value.value)) action("red-information");
    const application = value.value, forIssuance = application.state === "approved" && can("invoices:review")
      && !application.externalOperationId && !application.externalReference && !application.documentId;
    if (["approved", "issuing", "unknown", "completed"].includes(application.state)) actions.push({ id: "export", kind: "command",
      label: forIssuance ? "导出开具准备资料" : "导出原申请资料", intent: "review", permissions: permit("invoices:read"),
      disabled: blocked || !ready || application.tenantId !== tenantId,
      execute: async () => { const output = InvoiceRequestExportSchema.parse(await request(invoicePath(enterpriseId, `requests/${recordId}/export`), { signal: lifetime.current.signal }));
        lifetime.current.signal.throwIfAborted();
        if (!session.isCurrent("multimodal") || !can("invoices:read") || output.usage && output.usage.requestRevision !== application.revision)
          throw new Error("当前原申请或读取权限已变化，请刷新后重新导出");
        setExported(output);
        const url = URL.createObjectURL(new Blob([output.content], { type: output.mediaType }));
        try { const link = document.createElement("a"); link.href = url; link.download = `invoice-application-${InvoiceId.parse(recordId)}.json`; link.click(); }
        finally { URL.revokeObjectURL(url); }
      } });
  } else if (value?.kind === "books") {
    if (ready && value.value.book.tenantId === tenantId && value.value.book.requestId) actions.push({ id: "invoice-source-request", kind: "navigate", label: "查看原开票申请",
      permissions: permit("invoices:read"), to: destination("invoice-detail", { enterpriseId, kind: "requests", recordId: value.value.book.requestId }) });
    if (query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
      const red = invoiceRedRequestAction(enterpriseId, value.value);
      if (red) actions.push({ ...red, disabled: blocked });
      const redRegistration = invoiceRedRegistrationAction(enterpriseId, value.value);
      if (redRegistration) actions.push({ ...redRegistration, disabled: blocked });
      const { reissue, book, document } = value.value;
      if (ready && reissue?.reference.redBookId === book.id && reissue.reference.redDocumentId === document.id && book.tenantId === tenantId)
        actions.push({ id: "request-from-red", kind: "navigate", label: "准备重开蓝票", permissions: permit("invoices:prepare"), disabled: blocked,
          to: destination("invoice-form", { enterpriseId, action: "request-from-red", recordId: book.id }) });
    }
    if (!["voided", "corrected"].includes(value.value.book.state) && !value.value.legallyVoided && !value.value.corrections.length) action("match");
    if (value.value.book.state === "quarantined" && value.value.document.colour === "blue" && !value.value.book.activeMatchId) {
      action("correction");
      if (value.value.corrections.length) action("corrected-match");
      if (query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
        const correction = invoiceCorrectionFromBookAction(enterpriseId, value.value);
        if (correction) actions.push({ ...correction, disabled: blocked });
      }
    }
    action("event");
    if (!blocked && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" && session.isCurrent("multimodal")
      && can("invoices:read") && value.value.book.tenantId === tenantId && value.value.book.enterpriseId === enterpriseId && value.value.book.id === recordId
      && unresolvedInvoiceEvents(value.value).length) actions.push({ id: "resolve-invoice-event", kind: "navigate", label: "核实待核结果",
        permissions: permit("invoices:tax-facts"), to: destination("invoice-form", { enterpriseId, action: "resolve-event", recordId: value.value.book.id }) });
  } else if (value?.kind === "observations" && value.value.state === "pending") {
    action("observation");
    action("transcription");
  }
  if (value?.kind === "observations" && value.value.state === "resolved" && value.value.resolution
    && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") actions.push({
      id: "view-resolved-book", kind: "navigate", label: "核对已核实原票并继续办理", permissions: permit("invoices:read"), disabled: blocked,
      to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: value.value.resolution.bookId }) });
  const state = value?.kind === "books" ? value.value.book.state : value?.value.state;
  const invoice = value?.kind === "books" ? value.value.document : value?.kind === "observations" ? value.value.registration : value?.value;
  const title = kind === "requests" ? "开票与红冲申请" : kind === "books" ? "发票账簿详情" : "同号差异核对";
  return <RecordDetailLayout title={title} onBack={() => navigate("invoices-enterprise", { enterpriseId })} header={<CorePage title={title} actions={observer ? actions.filter(item => ["back","refresh","source-funds","adjusted-receipt"].includes(item.id)) : actions}>{null}</CorePage>}
    status={state && <InvoiceStatus state={state} />} facts={[
      { key: "seller", label: "销售方", value: invoice?.header.seller.legalName ?? "—" },
      { key: "buyer", label: "购买方", value: invoice?.header.buyer.legalName ?? "—" },
      { key: "amount", label: kind === "observations" ? "待核含税额" : kind === "requests" ? "申请含税额" : "票面含税额", value: invoice ? money(invoice.amounts.gross) : "—" },
      { key: "id", label: "记录编号", value: recordId }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value?.kind === "observations" && <RecordDetailStack>
        <ListSection title="同号异文原提交"><Alert type={value.value.state === "pending" ? "warning" : "info"} title={value.value.state === "pending" ? "受影响费用暂停继续开具" : "已保留核实依据"}
          description="这份提交与原税务号码的既有登记不同，保留原始内容和附件；原票及原申请占用保持独立。" />
          <RecordFacts items={[{ key: "number", label: "真实票据号码", value: value.value.registration.identityNumber }, { key: "document", label: "原登记引用", value: value.value.documentId },
            { key: "book", label: "本企业隔离账簿", value: value.value.bookId ?? "待核实原账簿" },
            { key: "seller", label: "本次填写销售方", value: value.value.registration.header.seller.legalName }, { key: "buyer", label: "本次填写购买方", value: value.value.registration.header.buyer.legalName },
            { key: "amount", label: "本次填写价税合计", value: money(value.value.registration.amounts.gross) }, { key: "charges", label: "受影响费用", value: value.value.registration.affectedChargeIds.join("、"), wide: true },
            { key: "evidence", label: "原提交依据", value: value.value.registration.evidence, wide: true }]} />
          <Table rowKey="lineId" pagination={false} dataSource={value.value.registration.lines} columns={[{ title: "原行", dataIndex: "lineId" }, { title: "服务", dataIndex: "serviceName" },
            { title: "未税额", key: "net", render: (_, row) => money(row.amounts.net) }, { title: "税额", key: "tax", render: (_, row) => money(row.amounts.tax) }, { title: "含税额", key: "gross", render: (_, row) => money(row.amounts.gross) }]} /></ListSection>
        <ListSection title="本次提交原附件">{Boolean(downloadError) && <Alert type="error" title="原文件读取失败" description={enterpriseOperationFailure(downloadError)} />}
          <Table rowKey="attachmentId" pagination={false} dataSource={value.value.registration.attachments} columns={[{ title: "原始文件", dataIndex: "fileName" },
            { title: "操作", key: "download", render: (_, attachment) => <Button disabled={!files || blocked || downloading} onClick={async () => {
              setDownloading(true); setDownloadError(undefined);
              try { await files!.download(attachment, { enterpriseId, signal: lifetime.current.signal }); }
              catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
              finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
            }}>读取原文件</Button> }]} /></ListSection>
        {value.value.resolution && <ListSection title="差异核实结果"><RecordFacts items={[{ key: "book", label: "核实的本企业账簿", value: value.value.resolution.bookId },
          { key: "reference", label: "外部核实引用", value: value.value.resolution.externalReference }, { key: "evidence", label: "核实依据", value: value.value.resolution.evidence, wide: true },
          { key: "transcription", label: "录入更正版本", value: value.value.resolution.transcriptionId ?? "确认原登记正确" },
          { key: "at", label: "核实时间", value: at(value.value.resolution.resolvedAt) }]} /></ListSection>}
      </RecordDetailStack>}
      {value?.kind === "requests" && <RecordDetailStack>
        {linkedRequest && <QueryState loading={linkedBook.isFetching} error={linkedBook.error} onRetry={() => linkedBook.refetch({ throwOnError: true })}>
          {linkedBook.isSuccess && linkedBook.data === null && <Alert type="info" title="已保存原票引用，当前范围未读到本企业对应账簿" />}
        </QueryState>}
        <ListSection title="原申请与占用依据"><RecordFacts items={[{ key: "taxChannel", label: "开票渠道", value: value.value.header.channel }, { key: "lines", label: "申请明细", value: value.value.lines.length + " 行" },
          { key: "net", label: "未税额", value: money(value.value.amounts.net) }, { key: "tax", label: "税额", value: money(value.value.amounts.tax) },
          { key: "external", label: "原外发操作号", value: value.value.externalOperationId ?? "尚未登记外发" }, { key: "reference", label: "官方渠道原引用", value: value.value.externalReference ?? "尚无" },
          { key: "red", label: "红字信息确认", value: value.value.colour === "blue" ? "不适用" : value.value.redConfirmation ? ({ pending: "待确认", confirmed: "已确认", not_required: "无需确认" })[value.value.redConfirmation.state] : "尚未核实" }, { key: "evidence", label: "原依据", value: value.value.evidence, wide: true },
          { key: "result-evidence", label: value.value.state === "returned" ? "退回说明" : "办理说明", value: value.value.resultEvidence ?? "尚无办理说明", wide: true }]} /></ListSection>
        {ready && value.value.reissue && <ListSection title="红冲重开来源"><RecordFacts items={[{ key: "fact", label: "已核依据",
          value: value.value.reissue.fact.kind === "match" ? "原红票费用匹配" : "原票全额红字更正" },
        ...value.value.reissue.blueBooks.map(({ bookId }, index) => ({ key: bookId, label: `原蓝票 ${index + 1}`, value: <Button
          onClick={() => navigate("invoice-detail", { enterpriseId, kind: "books", recordId: bookId })}>查看原蓝票</Button> }))]} /></ListSection>}
        <ListSection title="申请费用明细"><Table rowKey={row => `${row.chargeId}:${row.originalAllocationId}`} pagination={false} dataSource={value.value.lines} columns={[
          { title: "实际费用", dataIndex: "chargeId" }, { title: "服务", key: "service", render: (_, row) => row.basis?.serviceName ?? row.rawOriginal?.line.serviceName }, { title: "税目", key: "tax", render: (_, row) => row.basis?.tax.category ?? row.rawOriginal?.line.tax.category },
          { title: "未税额", key: "net", render: (_, row) => money(row.amounts.net) }, { title: "税额", key: "tax-amount", render: (_, row) => money(row.amounts.tax) }, { title: "含税额", key: "gross", render: (_, row) => money(row.amounts.gross) },
          { title: "原蓝票关联", key: "original", render: (_, row) => row.originalAllocationId ?? (row.rawOriginal ? `${row.rawOriginal.documentId} / ${row.rawOriginal.line.lineId}` : "蓝票申请") }
        ]} /></ListSection>
        {ready && exported && (!exported.usage || exported.usage.requestRevision === value.value.revision) && <ListSection title="开票申请资料">
          <Alert type="info" title={exported.usage?.kind === "issue_preparation" ? "导出时的开具准备资料" : "原申请核对资料"}
            description={exported.usage?.kind === "issue_preparation" ? `${at(exported.usage.exportedAt)} 核对。导出后仍须沿原申请登记办理；取得真实税务票据后另行登记。`
              : "此资料仅供核对原申请和办理状态，请沿原流程核实结果。"} />
          <Input.TextArea value={exported.content} readOnly autoSize aria-label="已审核开票申请资料" /></ListSection>}
      </RecordDetailStack>}
      {value?.kind === "books" && <RecordDetailStack>
        <ListSection title="真实原票"><RecordFacts items={[{ key: "number", label: "真实号码", value: value.value.document.identityNumber }, { key: "colour", label: "颜色", value: value.value.document.colour === "blue" ? "蓝票" : "红票" },
          { key: "date", label: "开具时间", value: at(value.value.document.issuedAt) }, { key: "taxChannel", label: "开票渠道", value: value.value.document.header.channel },
          { key: "net", label: "未税额", value: money(value.value.document.amounts.net) }, { key: "tax", label: "税额", value: money(value.value.document.amounts.tax) },
          { key: "verify", label: "自动税务查验", value: "未接入；人工查验见独立事实记录" }, { key: "channel", label: "登记来源", value: "外部开具、人工登记" },
          { key: "void", label: "原票合法作废事实", value: value.value.legallyVoided ? "已取得原票依法作废结果，双方有效分配均已移出" : "未登记合法作废事实" }]} />
          {value.value.book.differences.length > 0 && <Alert type="warning" title="票据待核差异" description={value.value.book.differences.join("；")} />}</ListSection>
        <ListSection title="原票行明细"><Table rowKey="lineId" pagination={false} dataSource={value.value.document.lines} columns={[
          { title: "原行", dataIndex: "lineId" }, { title: "服务", dataIndex: "serviceName" }, { title: "数量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" },
          { title: "未税额", key: "net", render: (_, row) => money(row.amounts.net) }, { title: "税额", key: "tax", render: (_, row) => money(row.amounts.tax) }, { title: "含税额", key: "gross", render: (_, row) => money(row.amounts.gross) }
        ]} /></ListSection>
        <ListSection title="真实票据文件">{Boolean(downloadError) && <Alert type="error" title="原文件读取失败" description={enterpriseOperationFailure(downloadError)} />}<Table rowKey="attachmentId" pagination={false} dataSource={value.value.document.attachments} columns={[
          { title: "原始文件", dataIndex: "fileName" }, { title: "操作", key: "download", render: (_, attachment) => <Button disabled={!files || blocked || downloading} onClick={async () => {
            setDownloading(true); setDownloadError(undefined);
            try { await files!.download(attachment, { enterpriseId, signal: lifetime.current.signal }); }
            catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
            finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
          }}>读取原文件</Button> }
        ]} /></ListSection>
        <ListSection title="隔离原票红字更正"><Table rowKey="id" pagination={false} dataSource={value.value.corrections} columns={[
          { title: "原蓝票", dataIndex: "blueDocumentId" }, { title: "真实红票", dataIndex: "redDocumentId" }, { title: "核实依据", dataIndex: "evidence" }
        ]} /></ListSection>
        {value.value.transcriptions.length > 0 && <ListSection title="人工录入更正历史">
          <RecordFacts items={[{ key: "original", label: "首次登记金额", value: value.value.originalDocument ? money(value.value.originalDocument.amounts.gross) : "原文缺失待核" },
            { key: "current", label: "当前核实金额", value: money(value.value.document.amounts.gross) }]} />
          <Table rowKey="id" pagination={false} dataSource={value.value.transcriptions} columns={[{ title: "版本", dataIndex: "version" },
            { title: "核实金额", key: "amount", render: (_, row) => money(row.document.amounts.gross) }, { title: "外部核实引用", dataIndex: "externalReference" },
            { title: "核实依据", dataIndex: "evidence" }, { title: "核实时间", dataIndex: "createdAt", render: at }]} />
        </ListSection>}
        <ListSection title="同号原始差异"><Table rowKey="id" pagination={false} dataSource={value.value.observations} columns={[
          { title: "原提交", dataIndex: "id" }, { title: "状态", dataIndex: "state", render: state => <InvoiceStatus state={state} /> },
          { title: "操作", key: "detail", render: (_, row) => <Button onClick={() => navigate("invoice-detail", { enterpriseId, kind: "observations", recordId: row.id })}>核对差异</Button> }
        ]} /></ListSection>
        {currentIncomingMatch && <ListSection title="当前供应商来票分配">
          <RecordFacts items={[{ key: "version", label: "当前匹配", value: currentIncomingMatch.id },
            { key: "at", label: "匹配时间", value: at(currentIncomingMatch.createdAt) }, { key: "evidence", label: "匹配依据", value: currentIncomingMatch.evidence, wide: true }]} />
          <Table rowKey="id" pagination={false} dataSource={currentIncomingMatch.allocations} columns={[
            { title: "真实票行", dataIndex: "documentLineId" }, { title: "服务", key: "service", render: (_, row) => row.basis.serviceName },
            { title: "分配未税额", key: "net", render: (_, row) => money(row.amounts.net) },
            { title: "分配税额", key: "tax", render: (_, row) => money(row.amounts.tax) },
            { title: "分配含税额", key: "gross", render: (_, row) => money(row.amounts.gross) },
            { title: "原应付费用", key: "charge", render: (_, row) => can("settlements:read")
              ? <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: row.chargeId })}>查看原费用</Button> : row.chargeId }
          ]} />
        </ListSection>}
        <ListSection title="匹配及纠错历史"><Table rowKey="id" pagination={false} dataSource={value.value.matches.filter(match => match.id !== currentIncomingMatch?.id)} columns={[
          { title: "匹配版本", dataIndex: "id" }, { title: "替代原版本", dataIndex: "replacesMatchId", render: value => value ?? "首次匹配" }, { title: "依据", dataIndex: "evidence" },
          { title: "原费用分配", key: "lines", render: (_, row) => <RecordFacts items={row.allocations.map(line => ({ key: line.id, label: `${line.documentLineId} → ${line.chargeId}`, value: money(line.amounts.gross) }))} /> }
        ]} /></ListSection>
        <ListSection title="查验、交付、入账与税务事实"><Table rowKey="id" pagination={false} dataSource={value.value.events} columns={[
          { title: "事实类型", key: "kind", render: (_, row) => invoiceEventLabels[row.kind] },
          { title: "真实结果", key: "outcome", render: (_, row) => row.outcome === "unknown" && value.value.events.some(event => event.resolvesEventId === row.id)
            ? "原待核记录（已有核实结果）" : invoiceEventOutcomes[row.outcome] },
          { title: "原引用", dataIndex: "externalReference" }, { title: "发生时间", dataIndex: "occurredAt", render: at }, { title: "依据", dataIndex: "evidence" }
        ]} /></ListSection>
      </RecordDetailStack>}
    </QueryState>
  </RecordDetailLayout>;
}
export function InvoiceQuotaPanel({ enterpriseId }: { enterpriseId: string }) {
  const { queryKey } = useCoreRequest();
  return <InvoiceQuotaForm key={JSON.stringify([queryKey, enterpriseId])} enterpriseId={enterpriseId} />;
}
function InvoiceQuotaForm({ enterpriseId }: { enterpriseId: string }) {
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ kind: string; id: string }>(), [target, setTarget] = useState<{ kind: string; id: string }>();
  const query = useQuery({ queryKey: [...queryKey, "invoice-quota", enterpriseId, target], enabled: Boolean(target), queryFn: async ({ signal }) => {
    const value = await request(invoicePath(enterpriseId, `${target!.kind}/${target!.id}`), { signal });
    const quota = target!.kind === "quotas" ? InvoiceQuotaReadSchema.parse(value) : RedInvoiceQuotaSchema.parse(value);
    if (("chargeId" in quota ? quota.chargeId : quota.allocationId) !== target!.id) throw new Error("票据额度与原费用或蓝票分配不一致");
    return quota;
  } });
  const editor = useCoreForm({ form, permissions: permit("invoices:read"), onSave: async values => {
    const id = InvoiceId.parse(values.id); if (!["quotas", "red-quotas"].includes(values.kind)) throw new Error("额度类型无效");
    if (target?.kind === values.kind && target.id === id) await query.refetch({ throwOnError: true });
    else setTarget({ kind: values.kind, id });
  } });
  const value = query.isSuccess && !query.error && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" ? query.data : undefined;
  return <ListSection title="蓝票与红冲额度核对"><Form form={form} layout="vertical" {...editor.formProps}>
    <Form.Item name="kind" label="额度类型" rules={[{ required: true }]}><Select options={[{ value: "quotas", label: "费用可开蓝票额度" }, { value: "red-quotas", label: "原蓝票分配可红冲额度" }]} /></Form.Item>
    <Form.Item name="id" label="原实际费用或蓝票分配编号" rules={[{ required: true }]}><Input /></Form.Item>
    <Button disabled={editor.busy} onClick={async () => editor.submit(await form.validateFields())}>核对原额度</Button>
    {Boolean(editor.error) && <Alert type="error" title="请核对原记录编号及额度类型" />}
    {target && query.fetchStatus === "paused" && <Alert type="warning" title="额度尚未重新核实" description="当前读取已暂停，请恢复连接后重试。" />}
    {target && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordFacts items={[
      { key: "source", label: "chargeId" in value ? "本次核对费用" : "本次核对蓝票分配", value: "chargeId" in value ? value.chargeId : value.allocationId },
      { key: "base", label: "原业务或蓝票含税额", value: money("eligible" in value ? value.eligible.gross : value.original.gross) },
      ...("blue" in value ? [{ key: "blue", label: "有效蓝票原含税额", value: money(value.blue.gross) }] : []), { key: "red", label: "实际已红冲", value: money(value.red.gross) },
      { key: "reserved", label: "在途占用", value: money(value.reserved.gross) }, { key: "net", label: "原价税余额·未税额", value: money(value.available.net) }, { key: "tax", label: "原价税余额·税额", value: money(value.available.tax) },
      { key: "available", label: "原含税余额／负值差异", value: money(value.available.gross) },
      ...("dispute" in value ? [
        { key: "disputed", label: "对账争议冻结含税额", value: value.dispute ? money(value.dispute.disputedGross) : "争议来源尚未核实" },
        { key: "dispute-available", label: "扣除争议后新增蓝票含税上限", value: value.dispute ? money(value.dispute.availableGross) : "尚未核实，不能作为可开额" },
        { key: "resolution", label: "对账往返", value: value.dispute ? value.dispute.resolutionPending ? "尚未办结" : "无未结往返" : "尚未核实" }
      ] : []), ...( "reasons" in value ? [{ key: "reason", label: "原票据待处理说明", value: value.reasons.join("；") || "无已知原票据差异", wide: true }] : [])
    ]} />}</QueryState>}
  </Form></ListSection>;
}
