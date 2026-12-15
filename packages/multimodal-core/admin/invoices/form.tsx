/** 票据集中办理页：申请、外部登记、匹配及税务事实分别确认，金额只作十进制格式校验。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FileUpload, FormSection, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { ConfirmRedInformation, PrepareInvoiceDecision, ReviewInvoiceDecision, InvoiceAttachment, InvoiceDetailSchema, InvoiceId, InvoiceRequestSchema, MatchInvoice, MatchCorrectedInvoice,
  InvoiceObservationSchema, RecordInvoiceEvent, RegisterExternalInvoice, ResolveInvoiceCorrection, ResolveInvoiceObservation, SaveInvoiceCorrectionRequest, SaveInvoiceRequest, type InvoicePermission } from "../../src/invoices/contracts";
import { InvoiceReceiptSchema } from "../../src/invoices/receipts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { SettlementDirectorySelect } from "../settlements/shared";
import { destination, invoicePath, options, permit, useInvoiceNavigation, type InvoiceAdminFiles } from "./shared";
// 只给出原申请状态允许的操作。外部结果、费用与占额仍由原服务在提交时复核。
function decisionOptions(request: ReturnType<typeof InvoiceRequestSchema.parse> | undefined, prepare: boolean) {
  const result: Record<string, string> = {};
  if (!request) return result;
  const { state, externalOperationId, documentId, colour, redConfirmation } = request;
  const reversible = !externalOperationId && !documentId;
  if (prepare) {
    if (state === "draft") result.submit = "提交申请";
    if (reversible && ["draft", "returned", "submitted", "approved"].includes(state)) result.withdraw = "撤回尚未外发申请";
    return result;
  }
  if (reversible && (state === "submitted" || state === "approved")) result.return = "退回重审";
  if (state === "submitted") result.approve = "审核并占用额度";
  if (state === "approved" && (colour === "blue" || (redConfirmation && redConfirmation.state !== "pending")))
    result.start_external = "登记开始官方渠道办理";
  if ((state === "issuing" || state === "unknown") && externalOperationId) {
    result.unknown = "原外发结果尚未核实";
    if (!documentId) result.confirm_failed = "已取得确定失败依据";
  }
  return result;
}

export const invoiceForms = {
  request: { title: "准备开票或红冲申请", schema: SaveInvoiceRequest, permission: "invoices:prepare", group: "requests", path: "requests" },
  "correction-request": { title: "准备隔离原票红冲", schema: SaveInvoiceCorrectionRequest, permission: "invoices:prepare", group: "requests", path: "correction-requests" },
  correction: { title: "确认原票真实红字更正", schema: ResolveInvoiceCorrection, permission: "invoices:match", group: "books", path: "books/:recordId/corrections" },
  observation: { title: "核实同号录入差异", schema: ResolveInvoiceObservation, permission: "invoices:match", group: "observations", path: "observations/:recordId/resolution" },
  transcription: { title: "更正本企业票面录入", schema: ResolveInvoiceObservation, permission: "invoices:match", group: "observations", path: "observations/:recordId/transcription" },
  "prepare-decision": { title: "提交或撤回申请", schema: PrepareInvoiceDecision, permission: "invoices:prepare", group: "requests", path: "requests/:recordId/prepare-decision" },
  decision: { title: "审核及核实开票结果", schema: ReviewInvoiceDecision, permission: "invoices:review", group: "requests", path: "requests/:recordId/decision" },
  "red-information": { title: "登记红字信息确认", schema: ConfirmRedInformation, permission: "invoices:review", group: "requests", path: "requests/:recordId/red-information" },
  register: { title: "登记真实外部票据", schema: RegisterExternalInvoice, permission: "invoices:register", group: "books", path: "books" },
  match: { title: "匹配费用或更正原分配", schema: MatchInvoice, permission: "invoices:match", group: "books", path: "books/:recordId/matches" },
  "corrected-match": { title: "匹配红冲后剩余金额", schema: MatchCorrectedInvoice, permission: "invoices:match", group: "books", path: "books/:recordId/corrected-matches" },
  event: { title: "登记真实票据后续事实", schema: RecordInvoiceEvent, permission: "invoices:tax-facts", group: "books", path: "books/:recordId/events" }
} as const satisfies Record<string, { title: string; schema: z.ZodTypeAny; permission: InvoicePermission; group: string; path: string }>;
export type InvoiceFormKind = keyof typeof invoiceForms;
export const invoiceAction = (enterpriseId: string, action: InvoiceFormKind, recordId = "new") => destination("invoice-form", { enterpriseId, action, recordId });
type Values = Record<string, unknown>;
type Name = (string | number)[];
function normalize(value: unknown, key = ""): unknown {
  if (["net", "tax", "gross"].includes(key) && typeof value === "string" && /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(value)) {
    const [whole, fraction = ""] = value.split("."); return `${whole}.${fraction.padEnd(2, "0")}`;
  }
  if (Array.isArray(value)) return value.map(child => normalize(child));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalize(child, name)]));
  return value;
}
export function InvoiceFormPage(props: { files?: InvoiceAdminFiles }) {
  return useFinanceObserver() ? <FinanceObserverNotice pageId="invoices-enterprise" /> : <EnterpriseInvoiceFormPage {...props} />;
}
function EnterpriseInvoiceFormPage({ files }: { files?: InvoiceAdminFiles }) {
  const { params } = useInvoiceNavigation(); return <InvoiceForm key={`${params.enterpriseId}:${params.action}:${params.recordId}`} files={files} />;
}
function InvoiceForm({ files }: { files?: InvoiceAdminFiles }) {
  const { params, can, navigate } = useInvoiceNavigation(), { enterpriseId, recordId } = params, kind = params.action as InvoiceFormKind, definition = invoiceForms[kind];
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), initialized = useRef(false);
  const [selectedFiles, setSelectedFiles] = useState<FileUploadItem[]>([]), lifetime = useRef(new AbortController());
  const redBookId = Form.useWatch("redBookId", form);
  const redQuery = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "invoice-correction-red", enterpriseId, redBookId], enabled: kind === "correction" && InvoiceId.safeParse(redBookId).success,
    queryFn: async ({ signal }) => InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(redBookId as string)}`), { signal })) });
  const originalBookId = Form.useWatch("bookId", form);
  const originalQuery = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "invoice-observation-book", enterpriseId, originalBookId], enabled: ["observation", "transcription"].includes(kind) && InvoiceId.safeParse(originalBookId).success,
    queryFn: async ({ signal }) => InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(originalBookId as string)}`), { signal })) });
  useEffect(() => () => lifetime.current.abort(), []);
  const loads = recordId !== "new" && Boolean(definition) && kind !== "register";
  const query = useQuery({ queryKey: [...queryKey, "invoice-form", enterpriseId, kind, recordId], enabled: loads, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const response = await request(invoicePath(enterpriseId, `${definition.group}/${recordId}`), { signal });
    return definition.group === "requests" ? { kind: "request" as const, value: InvoiceRequestSchema.parse(response) }
      : definition.group === "observations" ? { kind: "observation" as const, value: InvoiceObservationSchema.parse(response) } : { kind: "book" as const, value: InvoiceDetailSchema.parse(response) };
  } });
  const pairedRedIds = kind === "corrected-match" && query.data?.kind === "book" ? query.data.value.corrections.filter(value => value.blueBookId === recordId).map(value => value.redBookId).sort() : [];
  const pairedReds = useQuery({ queryKey: [...queryKey, "invoice-corrected-reds", enterpriseId, recordId, pairedRedIds], enabled: kind === "corrected-match" && pairedRedIds.length > 0,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => Promise.all(pairedRedIds.map(async id => InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(id)}`), { signal })))) });
  const deciding = kind === "decision" || kind === "prepare-decision";
  const choices = decisionOptions(query.data?.kind === "request" ? query.data.value : undefined, kind === "prepare-decision");
  const noDecision = deciding && !Object.keys(choices).length;
  const decision = Form.useWatch("decision", form);
  const unavailable = noDecision || !definition || loads && (!query.data || query.isFetching || Boolean(query.error)) || kind === "register" && !files
    || kind === "corrected-match" && (!pairedRedIds.length || !pairedReds.data || pairedReds.isFetching || Boolean(pairedReds.error));
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "invoices:read"), disabled: unavailable || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: async values => {
      if (unavailable) throw new Error("请先读取当前票据及原文件接点");
      if (deciding && !Object.prototype.hasOwnProperty.call(choices, String(values.decision)))
        throw new Error("当前申请已不能执行该动作，请返回原申请核实");
      const fields = normalize(values) as Values, revision = query.data?.kind === "book" ? query.data.value.book.revision : query.data?.value.revision ?? 0;
      if (kind === "request") fields.lines = (fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalAllocationId: line.originalAllocationId || null }));
      if (deciding) fields.externalReference = ["start_external", "unknown", "confirm_failed"].includes(String(fields.decision)) ? fields.externalReference || null : null;
      if (kind === "correction") {
        if (!redQuery.data || redQuery.isFetching || redQuery.error || redQuery.data.book.id !== fields.redBookId) throw new Error("请先读取当前真实红票记录");
        fields.expectedRedRevision = redQuery.data.book.revision;
      }
      if (kind === "observation" || kind === "transcription") {
        if (!originalQuery.data || originalQuery.isFetching || originalQuery.error || originalQuery.data.book.id !== fields.bookId) throw new Error("请先读取本企业同一真实原票账簿");
        fields.expectedBookRevision = originalQuery.data.book.revision;
      }
      if (kind === "register") {
        if (!selectedFiles.length) throw new Error("请选择真实税务票据原始文件");
        fields.lines = (fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalDocumentId: line.originalDocumentId || null,
          originalLineId: line.originalLineId || null, tax: { ...(line.tax as object), rate: (line.tax as { rate?: string }).rate || null } }));
        fields.requestId ||= null;
        const header = fields.header as Record<string, unknown>; header.currency = "CNY"; header.agencyEvidence ||= null;
        for (const name of ["seller", "buyer"]) { const party = header[name] as Record<string, unknown>; party.taxId ||= null; party.addressAndPhone ||= ""; party.bankDetails ||= ""; }
        RegisterExternalInvoice.omit({ attachments: true }).parse({ ...fields, operationId: crypto.randomUUID() });
        fields.attachments = [];
        for (const selected of selectedFiles) (fields.attachments as unknown[]).push(InvoiceAttachment.parse(await files!.upload(selected.file, { enterpriseId, signal: lifetime.current.signal })));
      }
      if (kind === "match") { fields.discrepancyEvidence ||= null; fields.lines = (fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalAllocationId: line.originalAllocationId || null })); }
      if (kind === "corrected-match") fields.reds = (fields.reds as Array<Record<string, unknown>>).map((red, index) => {
        const original = pairedReds.data?.[index]; if (!original) throw new Error("请先读取全部真实更正红票");
        return { ...red, bookId: original.book.id, expectedRevision: original.book.revision };
      });
      const command = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(kind === "register" ? {} : { expectedRevision: revision }),
        ...(["request", "correction-request"].includes(kind) && recordId !== "new" ? { id: recordId } : {}) });
      const { operationId: _operationId, ...body } = command;
      lifetime.current.signal.throwIfAborted(); return operation.execute(invoicePath(enterpriseId, definition.path.replace(":recordId", recordId)), body);
    } });
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "invoices:read");
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const existing = query.data?.kind === "request" ? query.data.value : undefined;
    const values = kind === "correction-request" ? existing ? { bookId: existing.lines[0].rawOriginal?.bookId, evidence: existing.evidence,
      lines: existing.lines.map(line => ({ chargeId: line.chargeId, amounts: line.amounts, documentLineId: line.rawOriginal?.line.lineId })) } : { lines: [] }
      : kind === "request" ? existing ? { colour: existing.colour, lines: existing.lines.map(({ chargeId, amounts, originalAllocationId }) => ({ chargeId, amounts, originalAllocationId })), evidence: existing.evidence }
      : { colour: "blue", lines: [] } : kind === "register" ? { colour: "blue", direction: "outgoing", requestId: null, affectedChargeIds: [], lines: [],
        header: { currency: "CNY", agencyEvidence: null, seller: { kind: "organization", addressAndPhone: "", bankDetails: "" }, buyer: { kind: "organization", addressAndPhone: "", bankDetails: "" } } }
      : kind === "match" ? { lines: [], discrepancyEvidence: null } : kind === "corrected-match" ? { lines: [], reds: pairedReds.data?.map(() => ({ lines: [] })) }
      : kind === "decision" || kind === "prepare-decision" ? { externalReference: null } : kind === "red-information" ? { confirmation: { deadline: null } }
      : query.data?.kind === "observation" ? { bookId: query.data.value.bookId } : {};
    form.setFieldsValue(values); editor.markClean(); initialized.current = true;
  }, [query.data, pairedReds.data, unavailable]);
  const direction = Form.useWatch("direction", form), colour = Form.useWatch("colour", form);
  const text = (name: Name, label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><Input disabled={locked} /></Form.Item>;
  const select = (name: Name, label: string, choices: Record<string, string>, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><Select options={options(choices)} disabled={locked} allowClear={!required} /></Form.Item>;
  const amount = (name: Name, label: string) => <Form.Item name={name} label={label} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, message: "填写非负金额，最多两位小数" }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>;
  const amounts = (base: Name) => <>{amount([...base, "amounts", "net"], "未税额（元）")}{amount([...base, "amounts", "tax"], "税额（元）")}{amount([...base, "amounts", "gross"], "价税合计（元）")}</>;
  const date = (name: Name, label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}
    getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const party = (name: string, label: string) => <FormSection title={label}>{select(["header", name, "kind"], "主体类型", { organization: "组织", individual: "个人" })}
    {text(["header", name, "legalName"], "票面主体名称")}{text(["header", name, "taxId"], "税务识别号", name === "seller")}{text(["header", name, "taxpayerIdentity"], "税务身份")}
    {text(["header", name, "addressAndPhone"], "票面地址及电话", false)}{text(["header", name, "bankDetails"], "票面开户行及账户", false)}</FormSection>;
  const receipt = operation.receipt ? InvoiceReceiptSchema.parse(operation.receipt) : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: loads ? (definition.group === "requests" ? "返回原申请" : definition.group === "books" ? "返回原账簿" : "返回原差异") : "返回票据", slot: "navigation",
    to: loads ? destination("invoice-detail", { enterpriseId, kind: definition.group, recordId }) : destination("invoices-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "read-original", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt && ["correction", "corrected-match", "match", "event", "decision", "observation", "transcription"].includes(kind)) actions.push({ id: "confirm", kind: "command", label: definition?.title ?? "确认", emphasis: "primary",
    confirmation: { default: "按当前原票、费用及已核依据保存本次结果，确认办理？" },
    execute: async () => editor.submit(await form.validateFields()), permissions: permit(definition?.permission ?? "invoices:read"), disabled: locked });
  else if (!receipt) actions.push({ id: "save", kind: "save", label: definition?.title ?? "保存", emphasis: "primary", form, onSave: editor.submit, permissions: permit(definition?.permission ?? "invoices:read"), disabled: locked });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || selectedFiles.length > 0 && !receipt} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={definition?.title} actions={actions}>
      {loads && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {kind === "corrected-match" && <QueryState loading={pairedReds.isFetching} error={pairedReds.error} onRetry={() => pairedReds.refetch({ throwOnError: true })}>
        <Alert type="info" title="蓝票与全部更正红票一起匹配" description="按原票各行完整金额填写费用分配。原蓝票和红票各计一次，保存时核对剩余业务金额并转换原申请占用。" />
        {!pairedRedIds.length && <Alert type="warning" title="请先核实真实更正红票" />}
      </QueryState>}
      {kind === "register" && !files && <Alert type="warning" title="原始票据文件服务尚未接入" description="需接通公共文件上传及权限核实后才能保存真实票据。" />}
      {receipt && <Alert type={receipt.invoice.kind === "observation" && receipt.invoice.value.state === "pending" ? "warning" : "success"}
        title={receipt.invoice.kind === "observation" ? receipt.invoice.value.state === "pending" ? "同号差异已保留，受影响费用继续开具已冻结" : "原同号差异已核实，原票和申请记录保留" : "已保存原业务结果"}
        description={`原操作号 ${receipt.operationId}`} />}
      {receipt?.invoice.kind === "observation" && <Button onClick={() => navigate("invoice-detail", { enterpriseId, kind: "observations", recordId: receipt.invoice.value.id })}>查看原差异记录</Button>}
      {operation.unknown && <Alert type="warning" title="本次提交结果待核" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="办理内容">
        {["observation", "transcription"].includes(kind) && <><Alert type="info" title={kind === "transcription" ? "按官方原票更正人工录入" : "确认既有登记内容正确"}
          description={kind === "transcription" ? "将本次差异提交保存为新的录入版本。首次原文、附件及核实过程保留；仍须核对真实费用后匹配，不能借此修改官方税票。" : "先核对官方原票及本企业账簿，记录确认原登记内容的外部依据。官方原票本身有误时继续红字更正流程。"} />
          {text(["bookId"], "已核实的本企业原票账簿编号")}{text(["externalReference"], "官方原票核实引用")}
          {InvoiceId.safeParse(originalBookId).success && <QueryState loading={originalQuery.isPending} error={originalQuery.error} onRetry={() => originalQuery.refetch({ throwOnError: true })}>
            {originalQuery.data && <Alert type="info" title={`原票 ${originalQuery.data.document.identityNumber}`} description={`真实金额 CNY ${originalQuery.data.document.amounts.gross}，待核差异和原附件将继续保留。`} />}</QueryState>}</>}
        {kind === "request" && select(["colour"], "申请类型", { blue: "开具蓝票", red: "原蓝票红冲" })}
        {kind === "correction-request" && text(["bookId"], "被更正的隔离蓝票账簿编号")}
        {kind === "correction" && <>{text(["redBookId"], "真实更正红票账簿编号")}
          {InvoiceId.safeParse(redBookId).success && <QueryState loading={redQuery.isPending} error={redQuery.error} onRetry={() => redQuery.refetch({ throwOnError: true })}>
            {redQuery.data && <Alert type="info" title={`原红票 ${redQuery.data.document.identityNumber}`} description={`真实金额 CNY ${redQuery.data.document.amounts.gross}，将按原蓝票行核实更正。`} />}</QueryState>}</>}
        {kind === "match" && text(["discrepancyEvidence"], "与原申请逐行差异的核实依据（存在差异时必填）", false)}
        {noDecision && query.isSuccess && <Alert type="info" title="当前申请无可办理动作，请返回原申请" />}
        {kind === "prepare-decision" && !noDecision && select(["decision"], "办理动作", choices)}
        {kind === "decision" && !noDecision && <>{select(["decision"], "办理动作", choices)}{["start_external", "unknown", "confirm_failed"].includes(String(decision)) && text(["externalReference"], "官方渠道原受理或结果引用", decision !== "unknown")}</>}
        {kind === "red-information" && <><Form.Item name={["confirmation", "required"]} label="当前渠道是否要求对方确认" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: true, label: "要求" }, { value: false, label: "不要求" }]} /></Form.Item>
          {select(["confirmation", "state"], "实际确认状态", { not_required: "不要求对方确认", pending: "待对方确认", confirmed: "已取得实际确认" })}{date(["confirmation", "deadline"], "官方实际确认期限", false)}{text(["confirmation", "evidence"], "红字信息要求及确认依据")}</>}
        {kind === "register" && <>{select(["direction"], "账簿方向", { outgoing: "本企业销项", incoming: "供应商来票" })}
          <Form.Item name="counterpartyId" label="原合同对方" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind={direction === "incoming" ? "carrier" : "customer"} disabled={locked} /></Form.Item>
          {select(["colour"], "真实票据颜色", { blue: "蓝票", red: "红票" })}{text(["identityNumber"], "真实发票号码")}{date(["issuedAt"], "真实开具时间")}{text(["requestId"], "原开票申请关联", false)}
          {select(["header", "invoiceType"], "票种", { digital_special: "数字化电子专用发票", digital_ordinary: "数字化电子普通发票", other_legal: "其他合法票种" })}
          {text(["header", "channel"], "实际开票渠道")}{text(["header", "mergeBasis"], "渠道合并条件与依据")}{text(["header", "agencyEvidence"], "特殊代理关系依据", false)}{amounts([])}
          <FileUpload value={selectedFiles} onChange={setSelectedFiles} multiple disabled={locked} label="真实票据原始文件" description="上传原官方渠道取得的文件；业务匹配和税务查验分别记录。" />
        </>}
        {kind === "event" && <>{select(["kind"], "事实类型", { verification: "真实税务查验", delivery: "已交付客户", download: "客户下载记录", accounting: "入账确认", tax_use: "税务用途确认", deduction: "抵扣状态", declaration: "申报结果", legal_void: "其他票种依法作废" })}
          {select(["outcome"], "真实结果", { confirmed: "已有确定结果", failed: "已核实失败", unknown: "尚未核明" })}{text(["externalReference"], "原税务或交付记录引用")}{date(["occurredAt"], "事实发生时间")}</>}
        {kind !== "red-information" && <Form.Item name="evidence" label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>}
      </FormSection>
      {kind === "register" && <>{party("seller", "真实销售方")}{party("buyer", "真实购买方")}<Form.List name="affectedChargeIds">{(fields, controls) => <FormSection title="原费用关联范围">
        {fields.map(item => <FormSection key={item.key} title={`关联${item.name + 1}`}>{text([item.name], "原实际费用编号")}<Button disabled={locked} onClick={() => controls.remove(item.name)}>移除</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加费用关联</Button></FormSection>}</Form.List></>}
      {["request", "correction-request", "register", "match", "corrected-match"].includes(kind) && <Form.List name="lines">{(fields, controls) => <FormSection title={kind === "register" ? "真实票据明细" : kind === "corrected-match" ? "蓝票原完整金额分配" : "费用逐行价税"}>
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}行`}>
          {kind === "register" ? <>{text([item.name, "lineId"], "票面行号")}{text([item.name, "serviceName"], "真实服务名称")}{text([item.name, "unit"], "票面单位")}{text([item.name, "quantity"], "票面数量")}
            {text([item.name, "tax", "category"], "税收分类")}{select([item.name, "tax", "treatment"], "计税属性", { standard: "普通计税", exempt: "免税", external_only: "特殊方式，外部核实" })}
            {text([item.name, "tax", "rate"], "税率小数", false)}{select([item.name, "tax", "rounding"], "实际渠道舍入", { half_up: "四舍五入", half_even: "五成双", up: "向上进位", down: "向下截取" })}
            {text([item.name, "originalDocumentId"], "红票关联原蓝票记录", colour === "red")}{text([item.name, "originalLineId"], "红票关联原蓝票行", colour === "red")}</>
            : <>{["match", "correction-request", "corrected-match"].includes(kind) && text([item.name, "documentLineId"], "原票据行号")}{text([item.name, "chargeId"], "原实际费用编号")}
              {!["correction-request", "corrected-match"].includes(kind) && text([item.name, "originalAllocationId"], "红冲对应原蓝票分配", kind === "request" && colour === "red")}</>}
          {amounts([item.name])}<Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加一行</Button></FormSection>}</Form.List>}
      {kind === "corrected-match" && pairedReds.data?.map((red, index) => <FormSection key={red.book.id} title={`真实红票 ${red.document.identityNumber}`}>
        <Alert type="info" title={`原红票金额 CNY ${red.document.amounts.gross}`} description={red.document.lines.map(line => `${line.lineId}：${line.serviceName}，CNY ${line.amounts.gross}，原蓝票行 ${line.originalLineId}`).join("；")} />
        <Form.List name={["reds", index, "lines"]}>{(fields, controls) => <>
          {fields.map(item => <FormSection key={item.key} title={`红票分配${item.name + 1}`}>
            {text([item.name, "documentLineId"], "红票原行号")}{text([item.name, "chargeId"], "对应蓝票的同一实际费用编号")}{amounts([item.name])}
            <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}
          <Button disabled={locked || fields.length >= 200} onClick={() => controls.add()}>增加红票分配</Button>
        </>}</Form.List></FormSection>)}
    </CorePage></Form>;
}
