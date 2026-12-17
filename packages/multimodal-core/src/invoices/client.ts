/** 客户开票及原文件动作：只提交原服务额度；实际下载经宿主公共文件端口，完成记录由服务端复核。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientRoute } from "@rental-os/platform-client-contracts";
import { BusinessReference } from "../settlements/contracts";
import { ClientRecordId, currentFinance, customerPath, financeScope, financeSourceLabel, financeTarget, observedFinance, prepareFinance, readFinance,
  sameFinanceScope, type FinanceClientRequest } from "../settlements/client-shared";
import { InvoiceAttachment } from "./contracts";
import { createInvoiceRequestClientActions, invoiceAmountInput } from "./request-maintenance-client";
import { CustomerBusinessInvoicesSchema, CustomerInvoiceBookSchema, CustomerInvoiceOptionsSchema, CustomerInvoiceReceiptLookupSchema,
  CustomerInvoiceReceiptSchema, CustomerInvoiceRequestSchema, CustomerInvoiceSelectionIds, RecordCustomerInvoiceDownload, SubmitCustomerInvoice,
  customerInvoiceOptionEligible, type CustomerInvoiceOption } from "./customer-contracts";
export const INVOICE_CLIENT_ROUTES = { business: "finance-invoices", book: "finance-invoice", request: "finance-invoice-request", submit: "finance-invoice-submit" } as const;
export interface InvoiceClientFiles {
  /** 原公共文件准备只固定引用；不得在prepare中下载或把HTTP成功当下载完成。 */
  prepare(input: { operationId: string; enterpriseId: string; customerId: string; bookId: string; attachment: z.infer<typeof InvoiceAttachment> }, lifetime: ClientLifetime): Promise<{
    downloadReference: string; execute(lifetime: ClientLifetime): Promise<{ status: "completed" | "unknown" }>;
  }>;
}
const routes = INVOICE_CLIENT_ROUTES, businessReference = (request: ClientPageRequest) => BusinessReference.parse({ kind: request.params.businessKind, id: request.params.businessId });
const SubmissionBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, business: BusinessReference,
  lines: SubmitCustomerInvoice.shape.lines, requireAmounts: z.boolean() }).strict();
const MergeSubmissionBasis = SubmissionBasis.omit({ lines: true, requireAmounts: true }).extend({ mergeAnchorId: ClientRecordId,
  selection: z.string().regex(/^[0-9a-f]{64}$/),
  lines: z.array(SubmitCustomerInvoice.shape.lines.element.required({ selectionFingerprint: true }).extend({ requireAmounts: z.boolean() }).strict()).min(2).max(100) }).strict();
export const CustomerInvoiceFileBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, bookId: ClientRecordId, attachment: InvoiceAttachment,
  attachmentTargets: CustomerInvoiceBookSchema.shape.attachmentTargets }).strict();
const DownloadBasis = CustomerInvoiceFileBasis;
const amounts = (value: { net: string; tax: string; gross: string }) => `含税 ${value.gross} 元；未税 ${value.net} 元；税额 ${value.tax} 元`;
const amountFields = ["net", "tax", "gross"] as const;
type InvoiceOption = z.infer<typeof CustomerInvoiceOption>;
const lineDetail = (line: InvoiceOption) => `原价税余额：${amounts(line.quota.available)}；${line.quota.dispute
  ? `对账争议冻结含税 ${line.quota.dispute.disputedGross} 元；本次新增蓝票含税上限 ${line.quota.dispute.availableGross} 元${line.quota.dispute.resolutionPending ? "；对账往返尚未办结" : ""}`
  : "争议来源尚未核实，暂不可申请"}；${line.header.buyer.legalName}；额度来源更新 ${line.quotaSource.sourceUpdatedAt ?? "未记录"}${line.quota.reasons.length ? `；${line.quota.reasons.join("；")}` : ""}`;
const mergeLineDetail = (line: InvoiceOption & { business: z.infer<typeof BusinessReference> }) =>
  `${line.business.kind === "transport" ? "运输" : "独立服务"} · ${line.serviceName}；${lineDetail(line)}`;
const requireAmounts = (line: InvoiceOption) => line.quota.dispute?.availableGross !== line.quota.available.gross;
function selectionIds(anchor: string, value?: string) {
  const ids = CustomerInvoiceSelectionIds.parse(value ? value.split(",") : [anchor]);
  if (ids[0] !== anchor || new Set(ids).size !== ids.length) throw new ClientError("unavailable");
  return ids;
}
async function chargeSetFingerprint(ids: readonly string[]) {
  if (new Set(ids).size !== ids.length) throw new ClientError("unavailable");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode([...ids].sort().join(",")));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function mergedAmounts(lines: z.infer<typeof MergeSubmissionBasis>["lines"], values: Readonly<Record<string, string>>) {
  if (amountFields.some(field => values[field]?.trim())) throw new Error("合票请在逐行价税栏填写。");
  const specified = new Map<number, readonly [string, string, string]>();
  for (const line of (values.lineAmounts ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [number, net, tax, gross, ...rest] = line.split("|").map(part => part.trim()), index = Number(number);
    if (!/^[1-9]\d*$/.test(number ?? "") || index > lines.length || !net || !tax || !gross || rest.length || specified.has(index))
      throw new Error("每行请填写“已选序号 | 未税额 | 税额 | 含税额”，序号不得重复。");
    specified.set(index, [net, tax, gross]);
  }
  return lines.map((line, index) => {
    const adjusted = specified.get(index + 1);
    if (!adjusted && line.requireAmounts) throw new Error(`已选第 ${index + 1} 行受争议额度限制，请明确填写三项金额。`);
    return { chargeId: line.chargeId, selectionFingerprint: line.selectionFingerprint, amounts: {
      net: invoiceAmountInput(adjusted?.[0], line.amounts.net), tax: invoiceAmountInput(adjusted?.[1], line.amounts.tax),
      gross: invoiceAmountInput(adjusted?.[2], line.amounts.gross) } };
  });
}
const status: Record<string, string> = { draft: "草稿", submitted: "待审核", returned: "已退回", approved: "已批准", issuing: "外部办理中", unknown: "原结果待核", completed: "已完成", failed: "确定失败", withdrawn: "已撤回", matched: "已匹配", voided: "已作废", quarantined: "差异待核", corrected: "已更正" };
export function createInvoicesClientPort(http: FinanceClientRequest, files: InvoiceClientFiles) {
  const referenceTarget = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (!(reference.routeId === routes.submit && reference.actionId === "submit-invoice" && (target.kind === "invoice-charge" || target.kind === "invoice-merge" && target.selection)
      || reference.routeId === routes.book && reference.actionId === "download-original" && target.kind === "invoice-book")) throw new ClientError("denied");
    return target;
  };
  const project = async (raw: unknown, reference: ClientOperationReference): Promise<ClientOperationResult> => {
    const target = referenceTarget(reference), receipt = CustomerInvoiceReceiptSchema.parse(raw); sameFinanceScope(receipt, target);
    if (receipt.operationId !== reference.operationKey || receipt.kind !== (target.kind === "invoice-book" ? "download" : "request")
      || receipt.state !== (target.kind === "invoice-book" ? "confirmed" : "submitted")
      || target.kind !== "invoice-book" && !receipt.chargeIds.includes(target.id)
      || target.kind === "invoice-book" && receipt.bookId !== target.id
      || target.kind === "invoice-merge" && await chargeSetFingerprint(receipt.chargeIds) !== target.selection) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: receipt.kind === "request" ? "开票申请已提交，待企业审核；当前并未开具税务发票。" : "原公共文件下载完成依据已核实记录。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = referenceTarget(reference), value = CustomerInvoiceReceiptLookupSchema.parse(await readFinance(http,
      `${customerPath(target)}/invoices/operations/${reference.operationKey}`, scope, lifetime));
    if (value.status !== "recorded") return { status: "unknown", reference };
    const result = await project(value.receipt, reference); currentFinance(scope, lifetime); return result;
  };
  const business: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), business = businessReference(request), params = { ...target, businessKind: business.kind, businessId: business.id };
    const value = CustomerBusinessInvoicesSchema.parse(await readFinance(http, `${customerPath(target)}/invoices`, scope, lifetime, business));
    sameFinanceScope(value, target); if (value.business.kind !== business.kind || value.business.id !== business.id) throw new ClientError("unavailable");
    return { title: "我的发票", emptyText: "暂无发票或申请。", items: [
      { id: "submit", title: "选择原费用申请开票", destination: { routeId: routes.submit, params } },
      ...value.requests.map(line => ({ id: `request-${line.id}`, title: `${line.colour === "blue" ? "蓝" : "红"}票申请`, detail: `${amounts(line.amounts)}；${financeSourceLabel(line)}`, status: status[line.state] ?? line.state,
        destination: { routeId: routes.request, params: { ...target, id: line.id } } })),
      ...value.invoices.map(line => ({ id: `book-${line.id}`, title: line.identityNumber, detail: `${amounts(line.amounts)}；${financeSourceLabel(line)}`, status: status[line.state] ?? line.state,
        destination: { routeId: routes.book, params: { ...target, id: line.id } } }))] };
  };
  const request: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const value = CustomerInvoiceRequestSchema.parse(await readFinance(http, `${customerPath(target)}/invoices/requests/${id}`, scope, lifetime));
    if (value.id !== id) throw new ClientError("unavailable");
    const editable = ["draft", "returned"].includes(value.state), selected = request.params.line === undefined ? null : z.number().int().min(0).max(value.lines.length - 1).parse(Number(request.params.line));
    return { title: "开票申请进度", description: `${value.header.seller.legalName} → ${value.header.buyer.legalName}；${amounts(value.amounts)}${editable ? "。选择费用行后可修订，金额留空保留原值；保存后重新提交审核。" : ""}`, emptyText: "",
      actionBasis: JSON.stringify({ ...target, request: value }),
      items: [{ id: "state", title: "当前状态", detail: status[value.state] ?? value.state }, { id: "source", title: "申请资料", detail: financeSourceLabel(value) },
        { id: "evidence", title: "申请说明", detail: value.evidence },
        ...(value.resultEvidence === null ? [] : [{ id: "result-evidence", title: value.state === "returned" ? "退回说明" : "办理说明", detail: value.resultEvidence }]),
        ...value.lines.map((line, index) => ({ id: `${line.chargeId}:${line.originalAllocationId ?? "blue"}`, title: line.serviceName,
          detail: `${amounts(line.amounts)}；费用修订 ${line.chargeRevision}；依据记录时间 ${line.sourceUpdatedAt ?? "未记录"}`,
          ...(editable ? { status: selected === index ? "已选中待修订行" : "选择此费用行", destination: { routeId: routes.request, params: { ...target, id, line: String(index) } } } : {}) }))] };
  };
  const book: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const value = CustomerInvoiceBookSchema.parse(await readFinance(http, `${customerPath(target)}/invoices/books/${id}`, scope, lifetime));
    if (value.id !== id) throw new ClientError("unavailable");
    const attachment = request.params.attachmentId ? value.attachments.find(item => item.attachmentId === request.params.attachmentId) : undefined;
    if (request.params.attachmentId && !attachment) throw new ClientError("unavailable");
    return { title: `真实发票 · ${value.identityNumber}`, description: `${value.header.seller.legalName} → ${value.header.buyer.legalName}；${amounts(value.amounts)}`,
      ...(attachment ? { actionBasis: JSON.stringify({ ...target, bookId: id, attachment, ...(value.attachmentTargets ? { attachmentTargets: value.attachmentTargets } : {}) }) } : {}), emptyText: "暂无获权原文件。",
      items: [{ id: "state", title: value.colour === "blue" ? "蓝票" : "红票", detail: `${value.issuedAt}；${value.legallyVoided ? "已依法作废" : status[value.state] ?? value.state}` },
        { id: "verification", title: "登记来源", detail: "人工登记的真实外部票据；自动税务查验尚未接入。" },
        { id: "source", title: "账簿资料", detail: financeSourceLabel(value) },
        { id: "document-source", title: "票面资料", detail: `首次登记 ${value.documentSource.registeredAt}；${value.documentSource.transcriptionVersion === null ? "首次登记原文" : `录入更正版本 ${value.documentSource.transcriptionVersion}`}；来源更新 ${value.documentSource.sourceUpdatedAt ?? "未记录"}` },
        ...value.lines.map(line => ({ id: line.lineId, title: line.serviceName, detail: `${line.quantity} ${line.unit}；${amounts(line.amounts)}` })),
        ...value.attachments.map(item => ({ id: `file-${item.attachmentId}`, title: item.fileName, status: item.attachmentId === attachment?.attachmentId ? "已选中" : "选择此文件",
          destination: { routeId: routes.book, params: { ...target, id, attachmentId: item.attachmentId } } }))] };
  };
  const submit: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), business = businessReference(request), mergeAnchorId = request.params.mergeAnchorId,
      after = request.params.after, ids = mergeAnchorId ? selectionIds(mergeAnchorId, request.params.selected) : undefined;
    const value = CustomerInvoiceOptionsSchema.parse(await readFinance(http, `${customerPath(target)}/invoices/options`, scope, lifetime,
      { ...business, ...(ids ? { mergeAnchorId, ...(after ? { after: ClientRecordId.parse(after) } : {}), selected: ids.join(",") } : {}) }));
    sameFinanceScope(value, target);
    if (value.business.kind !== business.kind || value.business.id !== business.id) throw new ClientError("unavailable");
    const params = { ...target, businessKind: business.kind, businessId: business.id };
    if (ids) {
      const merge = value.merge;
      if (!merge || merge.anchorId !== mergeAnchorId || merge.selected.map(line => line.chargeId).join(",") !== ids.join(",")
        || merge.selected[0].business.id !== business.id || merge.selected[0].business.kind !== business.kind) throw new ClientError("unavailable");
      const destination = (selected: readonly string[], page?: string) => ({ routeId: routes.submit,
        params: { ...params, mergeAnchorId: merge.anchorId, selected: selected.join(","), ...(page ? { after: page } : {}) } });
      const canSubmit = ids.length >= 2 && merge.selected.every(customerInvoiceOptionEligible);
      const items: ClientItem[] = [
        { id: "single", title: "返回单笔申请", destination: { routeId: routes.submit, params: { ...params, chargeId: merge.anchorId } } },
        ...merge.selected.map((line, index) => ({ id: `selected-${line.chargeId}`, title: `已选 ${index + 1} · ${line.chargeName}`,
          detail: mergeLineDetail(line), status: !customerInvoiceOptionEligible(line) ? "现不可申请" : index ? "移除此费用" : "起始费用",
          ...(index ? { destination: destination(ids.filter(id => id !== line.chargeId), after) } : {}) })),
        ...merge.candidates.map(line => ({ id: `candidate-${line.chargeId}`, title: line.chargeName, detail: mergeLineDetail(line),
          status: ids.length < 100 ? "加入合票" : "已选满 100 笔",
          ...(ids.length < 100 ? { destination: destination([...ids, line.chargeId], after) } : {}) })),
        ...(!merge.candidates.length ? [{ id: "no-candidates", title: "本页没有其他可合并的费用" }] : []),
        ...(after ? [{ id: "first", title: "回到候选首页", destination: destination(ids) }] : []),
        ...(merge.nextAfter ? [{ id: "next", title: "更多可合票费用", destination: destination(ids, merge.nextAfter) }] : [])
      ];
      const selection = canSubmit ? await chargeSetFingerprint(ids) : undefined; currentFinance(scope, lifetime);
      return { title: "合并申请开票", description: `${merge.selected[0].header.seller.legalName} → ${merge.selected[0].header.buyer.legalName}；已选 ${ids.length} 笔。选择可合并费用后确认逐行金额。需要调整金额时按已选序号填写逐行价税；争议上限较低的费用须明确填写。提交后由企业审核。`,
        items, emptyText: "暂无可合并的已确认费用。", availableActionIds: canSubmit ? ["submit-invoice"] : [],
        ...(selection ? { actionBasis: JSON.stringify({ ...target, business, mergeAnchorId, selection,
          lines: merge.selected.map(line => ({ chargeId: line.chargeId, amounts: line.quota.available, selectionFingerprint: line.selectionFingerprint, requireAmounts: requireAmounts(line) })) }) } : {}) };
    }
    const selected = request.params.chargeId ? value.charges.find(line => line.chargeId === request.params.chargeId) : undefined;
    if (request.params.chargeId && !selected) throw new ClientError("unavailable");
    const items: ClientItem[] = value.charges.map(line => ({ id: line.chargeId, title: line.serviceName,
      detail: lineDetail(line), status: customerInvoiceOptionEligible(line) ? line.chargeId === selected?.chargeId ? "已选中" : "可申请" : "暂不可申请",
      ...(customerInvoiceOptionEligible(line) ? { destination: { routeId: routes.submit, params: { ...params, chargeId: line.chargeId } } } : {}) }));
    const canSubmit = selected && customerInvoiceOptionEligible(selected);
    if (canSubmit) items.unshift({ id: "merge", title: "与其他获权费用合并申请", destination: { routeId: routes.submit, params: { ...params, mergeAnchorId: selected.chargeId } } });
    return { title: "申请开票", description: "选择一项原费用，可单独填写本次价税，也可继续选择合并费用。争议使本次上限低于原价税余额时，三项均须填写；其余情况留空使用原余额。提交后由企业审核。", items, emptyText: "暂无可申请的已确认费用。",
      availableActionIds: canSubmit ? ["submit-invoice"] : [],
      ...(canSubmit ? { actionBasis: JSON.stringify({ ...target, business, requireAmounts: requireAmounts(selected),
        lines: [{ chargeId: selected.chargeId, amounts: selected.quota.available }] }) } : {}) };
  };
  const prepareSubmission = prepareFinance(http, routes.submit, "submit-invoice", (request, values, operationId) => {
    const target = financeScope(request), path = `${customerPath(target)}/invoices/requests`;
    if (request.params.mergeAnchorId) {
      const basis = observedFinance(request, MergeSubmissionBasis); sameFinanceScope(basis, target);
      if (basis.business.id !== request.params.businessId || basis.business.kind !== request.params.businessKind
        || basis.mergeAnchorId !== request.params.mergeAnchorId
        || basis.lines.map(line => line.chargeId).join(",") !== selectionIds(basis.mergeAnchorId, request.params.selected).join(",")) throw new ClientError("unavailable");
      return { target: { ...target, kind: "invoice-merge", id: basis.mergeAnchorId, selection: basis.selection }, path,
        body: SubmitCustomerInvoice.parse({ operationId, lines: mergedAmounts(basis.lines, values), evidence: values.evidence }) };
    }
    const basis = observedFinance(request, SubmissionBasis); sameFinanceScope(basis, target);
    if (basis.business.id !== request.params.businessId || basis.business.kind !== request.params.businessKind || basis.lines.length !== 1 || basis.lines[0].chargeId !== request.params.chargeId) throw new ClientError("unavailable");
    if (values.lineAmounts?.trim()) throw new Error("单笔申请请填写本次未税额、税额和含税额。");
    if (basis.requireAmounts) for (const field of ["net", "tax", "gross"]) z.string().trim().min(1, "争议额度下请明确填写本次未税额、税额和含税额").parse(values[field]);
    const original = basis.lines[0], lines = [{ chargeId: original.chargeId, amounts: {
      net: invoiceAmountInput(values.net, original.amounts.net), tax: invoiceAmountInput(values.tax, original.amounts.tax), gross: invoiceAmountInput(values.gross, original.amounts.gross) } }];
    return { target: { ...target, kind: "invoice-charge", id: basis.lines[0].chargeId }, path,
      body: SubmitCustomerInvoice.parse({ operationId, lines, evidence: values.evidence }) };
  }, project, readReceipt);
  const prepareDownload: ClientAction["prepare"] = async (request, _values, scope, lifetime) => {
    currentFinance(scope, lifetime); const target = financeScope(request), basis = observedFinance(request, DownloadBasis); sameFinanceScope(basis, target);
    if (basis.bookId !== request.params.id || basis.attachment.attachmentId !== request.params.attachmentId) throw new ClientError("unavailable");
    const attachment = InvoiceAttachment.parse(await readFinance(http, `${customerPath(target)}/invoices/books/${basis.bookId}/files/${encodeURIComponent(basis.attachment.attachmentId)}`, scope, lifetime));
    if (JSON.stringify(attachment) !== JSON.stringify(basis.attachment)) throw new ClientError("unavailable");
    const operationId = crypto.randomUUID(), prepared = await files.prepare({ ...target, operationId, bookId: basis.bookId, attachment }, lifetime); currentFinance(scope, lifetime);
    const body = RecordCustomerInvoiceDownload.parse({ operationId, attachmentId: attachment.attachmentId, downloadReference: prepared.downloadReference });
    const reference = Object.freeze({ coreId: "multimodal", routeId: routes.book, actionId: "download-original", operationKey: operationId,
      targetId: JSON.stringify({ ...target, kind: "invoice-book", id: basis.bookId }) }); let dispatched = false;
    return { reference, execute: async active => {
      currentFinance(scope, active); if (dispatched) return readReceipt(reference, scope, active); dispatched = true;
      try {
        const downloaded = await prepared.execute(active); currentFinance(scope, active);
        if (downloaded.status !== "completed") return { status: "unknown", reference };
        const result = await http.request(`${customerPath(target)}/invoices/books/${basis.bookId}/downloads`, { method: "post", body, retryAuthentication: false }, active);
        currentFinance(scope, active); const projected = await project(result, reference); currentFinance(scope, active); return projected;
      } catch { currentFinance(scope, active); return { status: "unknown", reference }; }
    } };
  };
  return { business, book, request, submit, prepareSubmission, prepareDownload, readReceipt, ...createInvoiceRequestClientActions(http, routes.request) };
}
