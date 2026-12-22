/** 票据集中办理页：输入绑定首次读取的原票及关联版本，来源变化保留材料并停止新保存；金额只作十进制格式校验。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { ConfirmedChargeSelect } from "../settlements/charge-select";
import { InvoiceRequestLineQuota } from "./request-line-quota";
import { InvoiceRequestReview, invoiceRequestReviewSource } from "./request-review";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { canRecordInvoiceRedInformation, ConfirmRedInformation, PrepareInvoiceDecision, ReviewInvoiceDecision, InvoiceAttachment, InvoiceDetailSchema, InvoiceId, InvoiceRequestSchema, MatchInvoice, MatchCorrectedInvoice,
  InvoiceObservationSchema, RecordInvoiceEvent, RegisterExternalInvoice, ResolveInvoiceCorrection, ResolveInvoiceObservation, SaveInvoiceCorrectionRequest, SaveInvoiceRequest, unresolvedInvoiceEvents, type InvoicePermission } from "../../src/invoices/contracts";
import { InvoiceReceiptSchema } from "../../src/invoices/receipts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { SettlementDirectorySelect } from "../settlements/shared";
import { at, destination, invoicePath, options, permit, useInvoiceNavigation, type InvoiceAdminFiles } from "./shared";
import { invoiceEvidenceSelection, type AttachmentActivity } from "../attachments";
import { InvoiceFormAttachments } from "./attachments";
import { invoiceAttachmentScope } from "./attachment-targets";
import { invoiceChargeRequestBasis } from "./charge-flow";
import { invoiceStatementRequestSource, invoiceStatementVersion, prepareStatementInvoiceRequest } from "./statement-request";
import { invoiceRequestForBlueMatch, invoiceRequestRegistration } from "./request-registration";
import { invoicePayableRegistration } from "./payable-registration";
import { invoiceStatementRegistrationSource, invoiceStatementRegistrationVersion, prepareStatementInvoiceRegistration } from "./statement-registration";
import { InvoiceMatchLine } from "./match-line";
import { CorrectedInvoiceMatchLine } from "./corrected-match-line";
import { invoiceCorrectionRequestLines, invoiceCorrectionRequestSource } from "./correction-request-source";
import { InvoiceCorrectionRequestLine } from "./correction-request-line";
import { invoiceRedRequestSource, invoiceRedRequestLines } from "./red-request";
import { InvoiceRedRequestLine } from "./red-request-line";
import { assertRedRegistrationRequest, invoiceRedRegistrationSource, invoiceRedRegistrationLines, invoiceRedRegistrationCharges, InvoiceRedRegistrationLine } from "./red-registration";
import { correctionRedSource, InvoiceCorrectionRedSelect } from "./correction-red-select";
// 只给出原申请状态允许的操作。外部结果、费用与占额仍由原服务在提交时复核。
function decisionOptions(request: ReturnType<typeof InvoiceRequestSchema.parse> | undefined, prepare: boolean) {
  const result: Record<string, string> = {};
  if (!request) return result;
  const { state, externalOperationId, documentId, colour, redConfirmation } = request;
  const reversible = !externalOperationId && !documentId && !request.externalReference;
  if (prepare) {
    if (state === "draft") result.submit = "提交申请";
    if (reversible && ["draft", "returned", "submitted", "approved"].includes(state)) result.withdraw = "撤回尚未外发申请";
    return result;
  }
  if (reversible && (state === "submitted" || state === "approved")) result.return = "退回重审";
  if (state === "submitted") result.approve = "审核并占用额度";
  if (state === "approved" && (colour === "blue" || (redConfirmation && redConfirmation.state !== "pending")))
    result.start_external = "登记开始官方渠道办理";
  if (state === "approved" && request.externalReference) result.unknown = "按原受理引用核实结果";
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
const recordableInvoiceEventLabels = { verification: "税务查验", delivery: "客户交付", accounting: "入账确认", tax_use: "税务用途确认",
  deduction: "抵扣状态", declaration: "申报结果", legal_void: "其他票种依法作废" };
export const invoiceEventLabels = { ...recordableInvoiceEventLabels, download: "客户下载" };
export const invoiceEventOutcomes = { confirmed: "已确认", failed: "已核实失败", unknown: "尚未核明" };
type Values = Record<string, unknown>;
type Name = (string | number)[];
const queryReady = (query: { isSuccess: boolean; isPlaceholderData: boolean; fetchStatus: string }) =>
  query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
const bookVersions = (values: z.infer<typeof InvoiceDetailSchema>[] | undefined) =>
  JSON.stringify(values?.map(({ book }) => [book.id, book.revision]) ?? []);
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
function EnterpriseInvoiceFormPage(_props: { files?: InvoiceAdminFiles }) {
  const { params } = useInvoiceNavigation(), { queryKey } = useCoreRequest(); return <InvoiceForm key={JSON.stringify([queryKey, params])} />;
}
function InvoiceForm() {
  const { params, can, navigate } = useInvoiceNavigation(), { enterpriseId } = params, fromCharge = params.action === "request-from-charge", fromStatement = params.action === "request-from-statement",
    fromRequest = params.action === "register-from-request", fromBlue = params.action === "red-from-book", fromReissue = params.action === "request-from-red", fromPayable = params.action === "register-from-payable",
    fromPayableStatement = params.action === "register-from-payable-statement", fromOriginal = params.action === "correction-from-book",
    fromRedRegistration = params.action === "register-red-from-book", resolvingEvent = params.action === "resolve-event",
    recordId = fromCharge || fromStatement || fromRequest || fromBlue || fromReissue || fromPayable || fromPayableStatement || fromOriginal || fromRedRegistration ? "new" : params.recordId,
    kind = (resolvingEvent ? "event" : fromOriginal ? "correction-request" : fromCharge || fromStatement || fromBlue || fromReissue ? "request" : fromRequest || fromPayable || fromPayableStatement || fromRedRegistration ? "register" : params.action) as InvoiceFormKind, definition = invoiceForms[kind];
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), initialized = useRef(false);
  const session = useCoreSession(), tenantId = session.data?.tenantId;
  const redRegistrationReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("invoices:read");
  const readRedRegistration = async (signal?: AbortSignal) => {
    if (!tenantId || !session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("请先取得当前原蓝票读取权限");
    const bookId = InvoiceId.parse(params.recordId), result = await request(invoicePath(enterpriseId, `books/${bookId}`), { signal });
    if (!session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("当前原蓝票读取权限已变化");
    return invoiceRedRegistrationSource(result, { tenantId, enterpriseId, bookId });
  };
  const redRegistrationQuery = useQuery({ queryKey: [...queryKey, "invoice-register-red-from-book", enterpriseId, params.recordId],
    enabled: fromRedRegistration && redRegistrationReadable, meta: { liveRefresh: false }, refetchOnMount: "always", queryFn: ({ signal }) => readRedRegistration(signal) });
  const redRegistrationReady = redRegistrationReadable && queryReady(redRegistrationQuery), [redRegistrationBaseline, setRedRegistrationBaseline] = useState<string>();
  const redRegistrationChanged = Boolean(redRegistrationBaseline && redRegistrationQuery.data && redRegistrationBaseline !== redRegistrationQuery.data.fingerprint);
  useEffect(() => {
    if (fromRedRegistration && redRegistrationReady && redRegistrationQuery.data && !redRegistrationBaseline) setRedRegistrationBaseline(redRegistrationQuery.data.fingerprint);
  }, [fromRedRegistration, redRegistrationReady, redRegistrationQuery.data, redRegistrationBaseline]);
  const reviewingRequest = ["prepare-decision", "decision", "red-information"].includes(kind);
  const invoiceReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("invoices:read");
  const statementReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read") && can("invoices:read");
  const readStatement = async (signal?: AbortSignal) => {
    if (!tenantId || !statementReadable) throw new Error("请先取得当前原账单及票据读取权限");
    const statementId = InvoiceId.parse(params.recordId);
    return invoiceStatementRequestSource(await request(`/enterprises/${encodeURIComponent(enterpriseId)}/settlements/statements/${statementId}`, { signal }), { tenantId, enterpriseId, statementId });
  };
  const statementQuery = useQuery({ queryKey: [...queryKey, "invoice-request-from-statement", enterpriseId, params.recordId], enabled: fromStatement && statementReadable,
    meta: { liveRefresh: false }, queryFn: ({ signal }) => readStatement(signal) });
  const statementReady = statementReadable && queryReady(statementQuery), [statementBaseline, setStatementBaseline] = useState<string>();
  const statementChanged = Boolean(statementBaseline && statementQuery.data && statementBaseline !== invoiceStatementVersion(statementQuery.data));
  useEffect(() => {
    if (fromStatement && statementReady && statementQuery.data && !statementBaseline) setStatementBaseline(invoiceStatementVersion(statementQuery.data));
  }, [fromStatement, statementReady, statementQuery.data, statementBaseline]);
  const chargeQuery = useQuery({ queryKey: [...queryKey, "invoice-request-from-charge", enterpriseId, params.recordId],
    enabled: fromCharge && Boolean(tenantId) && can("invoices:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪"); const chargeId = InvoiceId.parse(params.recordId);
      return invoiceChargeRequestBasis(await request(invoicePath(enterpriseId, `basis/${chargeId}`), { signal }), { tenantId, enterpriseId, chargeId });
    } });
  const chargeReady = Boolean(tenantId) && can("invoices:read") && chargeQuery.isSuccess && !chargeQuery.isPlaceholderData && chargeQuery.fetchStatus === "idle";
  const registrationQuery = useQuery({ queryKey: [...queryKey, "invoice-registration-from-request", enterpriseId, params.recordId],
    enabled: fromRequest && Boolean(tenantId) && can("invoices:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪"); const requestId = InvoiceId.parse(params.recordId);
      return invoiceRequestRegistration(await request(invoicePath(enterpriseId, `requests/${requestId}`), { signal }), { tenantId, enterpriseId, requestId });
    } });
  const registrationReady = Boolean(tenantId) && can("invoices:read") && registrationQuery.isSuccess && !registrationQuery.isPlaceholderData && registrationQuery.fetchStatus === "idle";
  const blueQuery = useQuery({ queryKey: [...queryKey, "invoice-red-from-book", enterpriseId, params.recordId],
    enabled: fromBlue && Boolean(tenantId) && can("invoices:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪"); const bookId = InvoiceId.parse(params.recordId);
      return invoiceRedRequestSource(await request(invoicePath(enterpriseId, `books/${bookId}`), { signal }), { tenantId, enterpriseId, bookId });
    } });
  const blueReady = Boolean(tenantId) && can("invoices:read") && blueQuery.isSuccess && !blueQuery.isPlaceholderData && blueQuery.fetchStatus === "idle";
  const payableQuery = useQuery({ queryKey: [...queryKey, "invoice-register-from-payable", enterpriseId, params.recordId],
    enabled: fromPayable && Boolean(tenantId) && can("settlements:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪"); const chargeId = InvoiceId.parse(params.recordId);
      return invoicePayableRegistration(await request(`/enterprises/${encodeURIComponent(enterpriseId)}/settlements/charges/${chargeId}`, { signal }), { tenantId, enterpriseId, chargeId });
    } });
  const payableReady = Boolean(tenantId) && can("settlements:read") && payableQuery.isSuccess && !payableQuery.isPlaceholderData && payableQuery.fetchStatus === "idle";
  const payableStatementReadable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const readPayableStatement = async (signal?: AbortSignal) => {
    if (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请先取得当前采购账单读取权限");
    const statementId = InvoiceId.parse(params.recordId);
    const result = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/settlements/statements/${statementId}`, { signal });
    if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前采购账单读取权限已变化");
    return invoiceStatementRegistrationSource(result, { tenantId, enterpriseId, statementId });
  };
  const payableStatementQuery = useQuery({ queryKey: [...queryKey, "invoice-register-from-payable-statement", enterpriseId, params.recordId],
    enabled: fromPayableStatement && payableStatementReadable, meta: { liveRefresh: false }, queryFn: ({ signal }) => readPayableStatement(signal) });
  const payableStatementReady = payableStatementReadable && queryReady(payableStatementQuery);
  const [payableStatementBaseline, setPayableStatementBaseline] = useState<string>();
  const payableStatementChanged = Boolean(payableStatementBaseline && payableStatementQuery.data
    && payableStatementBaseline !== invoiceStatementRegistrationVersion(payableStatementQuery.data.statement));
  useEffect(() => {
    if (fromPayableStatement && payableStatementReady && payableStatementQuery.data && !payableStatementBaseline)
      setPayableStatementBaseline(invoiceStatementRegistrationVersion(payableStatementQuery.data.statement));
  }, [fromPayableStatement, payableStatementReady, payableStatementQuery.data, payableStatementBaseline]);
  const [baseline, setBaseline] = useState<{ revision: number; pairedReds: string }>();
  const [linkedBaselines, setLinkedBaselines] = useState<Record<string, { revision: number }>>({});
  const lifetime = useRef(new AbortController()), [attachmentScope, setAttachmentScope] = useState<string>();
  const [attachmentActivities, setAttachmentActivities] = useState<Record<string, AttachmentActivity>>({});
  const attachmentBusy = Object.values(attachmentActivities).some(value => value.busy), attachmentDirty = Object.values(attachmentActivities).some(value => value.dirty);
  const activity = (key: string, value: AttachmentActivity) => setAttachmentActivities(current => ({ ...current, [key]: value }));
  const requestId = Form.useWatch("requestId", form), chargeIds = Form.useWatch("affectedChargeIds", form);
  const redConfirmationRequired = Form.useWatch(["confirmation", "required"], form);
  const decision = Form.useWatch("decision", form);
  const recordsOfficialReference = kind === "decision" && ["start_external", "unknown", "confirm_failed"].includes(decision as string);
  const discrepancyEvidence = Form.useWatch("discrepancyEvidence", form);
  const hasDiscrepancy = typeof discrepancyEvidence === "string" && Boolean(discrepancyEvidence.trim());
  const requestLines = Form.useWatch("lines", form) as Array<{ chargeId?: string; originalDocumentId?: string | null; originalLineId?: string | null }> | undefined;
  useEffect(() => {
    if (!fromRedRegistration || !redRegistrationReady || redRegistrationChanged || !redRegistrationQuery.data) return;
    const related = invoiceRedRegistrationCharges(requestLines ?? [], redRegistrationQuery.data);
    if (JSON.stringify(chargeIds ?? []) !== JSON.stringify(related)) form.setFieldValue("affectedChargeIds", related);
  }, [fromRedRegistration, redRegistrationReady, redRegistrationChanged, redRegistrationQuery.data, requestLines, chargeIds, form]);
  const direction = Form.useWatch("direction", form), colour = Form.useWatch("colour", form), counterpartyId = Form.useWatch("counterpartyId", form);
  const attachmentOrigin = { enterpriseId, requestId: requestId as string | null | undefined, chargeIds: (chargeIds ?? []) as string[] };
  const currentAttachmentScope = JSON.stringify([invoiceAttachmentScope(attachmentOrigin), direction, counterpartyId]);
  const changedAttachmentScope = Boolean(attachmentScope && attachmentScope !== currentAttachmentScope);
  const redBookId = Form.useWatch("redBookId", form);
  const redQuery = useQuery({ queryKey: [...queryKey, "invoice-correction-red", enterpriseId, redBookId], enabled: kind === "correction" && invoiceReadable && InvoiceId.safeParse(redBookId).success,
    queryFn: async ({ signal }) => { const value = InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(redBookId as string)}`), { signal }));
      if (value.book.id !== redBookId || value.book.enterpriseId !== enterpriseId || value.book.tenantId !== tenantId
        || !session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("红票与原企业记录或当前读取权限不一致"); return value; } });
  const originalBookDraft = Form.useWatch("bookId", form), originalBookId = fromOriginal ? params.recordId : originalBookDraft;
  const originalQuery = useQuery({ queryKey: [...queryKey, "invoice-observation-book", enterpriseId, originalBookId], enabled: ["correction-request", "observation", "transcription"].includes(kind) && InvoiceId.safeParse(originalBookId).success
      && (kind !== "correction-request" || Boolean(tenantId) && can("invoices:read")),
    queryFn: async ({ signal }) => { const value = InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(originalBookId as string)}`), { signal }));
      if (value.book.id !== originalBookId || value.book.enterpriseId !== enterpriseId) throw new Error("原票与当前企业记录不一致");
      if (kind === "correction-request") {
        if (!tenantId || !session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("当前原票读取权限已变化");
        return invoiceCorrectionRequestSource(value, { tenantId, enterpriseId, bookId: InvoiceId.parse(originalBookId) });
      }
      return value; } });
  const originalReady = Boolean(tenantId) && can("invoices:read") && session.isCurrent("multimodal") && queryReady(originalQuery)
    && originalQuery.data?.book.tenantId === tenantId && originalQuery.data?.book.id === originalBookId;
  const [correctionOriginal, setCorrectionOriginal] = useState<{ bookId: string; revision: number }>();
  const correctionChanged = Boolean(kind === "correction-request" && correctionOriginal && originalQuery.data
    && correctionOriginal.bookId === originalBookId && correctionOriginal.revision !== originalQuery.data.book.revision);
  // 绑定本次核实的原票版本；刷新只显示变化，不把旧填写金额默默带到新录入版本。
  useEffect(() => {
    if (kind === "correction-request" && originalReady && originalQuery.data && correctionOriginal?.bookId !== originalBookId)
      setCorrectionOriginal({ bookId: originalQuery.data.book.id, revision: originalQuery.data.book.revision });
  }, [kind, originalReady, originalQuery.data, originalBookId, correctionOriginal]);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  const loads = recordId !== "new" && Boolean(definition) && kind !== "register";
  const needsInvoiceRead = reviewingRequest || kind === "request" && loads || kind === "correction" || kind === "match" || kind === "event";
  const query = useQuery({ queryKey: [...queryKey, "invoice-form", enterpriseId, kind, recordId], enabled: loads && (!needsInvoiceRead || invoiceReadable), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const response = await request(invoicePath(enterpriseId, `${definition.group}/${recordId}`), { signal });
    const original = definition.group === "requests" ? { kind: "request" as const, value: InvoiceRequestSchema.parse(response) }
      : definition.group === "observations" ? { kind: "observation" as const, value: InvoiceObservationSchema.parse(response) } : { kind: "book" as const, value: InvoiceDetailSchema.parse(response) };
    const record = original.kind === "book" ? original.value.book : original.value;
    if (record.id !== recordId || record.enterpriseId !== enterpriseId || (["request", "match", "event"].includes(kind) && record.tenantId !== tenantId))
      throw new Error("票据资料与当前企业原记录不一致");
    if (reviewingRequest && original.kind === "request") {
      if (!tenantId || !session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("请先取得当前原申请的读取权限");
      invoiceRequestReviewSource(original.value, { tenantId, enterpriseId, requestId: recordId });
    }
    return original;
  } });
  const reissueDraft = kind === "request" && query.data?.kind === "request" ? query.data.value.reissue : undefined;
  const reissueBookId = fromReissue ? params.recordId : reissueDraft?.redBookId;
  const reissuePermission = invoiceReadable && can("invoices:prepare");
  const readReissue = async (signal?: AbortSignal) => {
    if (!invoiceReadable || !can("invoices:prepare")) throw new Error("当前无权准备红冲后的蓝票申请");
    const id = InvoiceId.parse(reissueBookId);
    const original = InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${id}`), { signal }));
    signal?.throwIfAborted();
    if (!session.isCurrent("multimodal") || !can("invoices:read") || !can("invoices:prepare") || original.book.tenantId !== tenantId
      || original.book.enterpriseId !== enterpriseId || original.book.id !== id || original.book.direction !== "outgoing" || original.document.colour !== "red"
      || original.legallyVoided || !original.reissue || original.reissue.reference.redBookId !== id || original.reissue.reference.redDocumentId !== original.document.id)
      throw new Error("该红票尚无可用于重开的已核原费用，请查看原票匹配或更正结果");
    const sourceKey = JSON.stringify(original.reissue.reference);
    if (reissueDraft && JSON.stringify(reissueDraft) !== sourceKey) throw new Error("原红票办理依据已变化，请回到原票核对；本申请保留原来的关联");
    return { ...original.reissue, identityNumber: original.document.identityNumber, sourceKey };
  };
  const reissueQuery = useQuery({ queryKey: [...queryKey, "invoice-red-reissue", enterpriseId, reissueBookId, reissueDraft],
    enabled: Boolean(reissueBookId) && reissuePermission, meta: { liveRefresh: false }, refetchOnMount: "always", queryFn: ({ signal }) => readReissue(signal) });
  const reissueReady = reissuePermission && queryReady(reissueQuery), [reissueBaseline, setReissueBaseline] = useState<string>();
  const reissueChanged = Boolean(reissueBaseline && reissueQuery.data && reissueBaseline !== reissueQuery.data.sourceKey);
  useEffect(() => {
    if (reissueReady && reissueQuery.data && !reissueBaseline) setReissueBaseline(reissueQuery.data.sourceKey);
  }, [reissueReady, reissueQuery.data, reissueBaseline]);
  const pendingEvents = resolvingEvent && invoiceReadable && queryReady(query) && query.data?.kind === "book" ? unresolvedInvoiceEvents(query.data.value) : [];
  const selectedEventId = Form.useWatch("resolvesEventId", form);
  const selectedEvent = pendingEvents.find(event => event.id === selectedEventId);
  const matchBook = kind === "match" && query.data?.kind === "book" && query.data.value.document.colour === "blue" && query.data.value.book.requestId ? query.data.value.book : undefined;
  const readMatchRequest = async (signal?: AbortSignal) => {
    if (!matchBook?.requestId || !session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("请先取得当前原申请读取权限");
    const raw = await request(invoicePath(enterpriseId, `requests/${matchBook.requestId}`), { signal });
    signal?.throwIfAborted();
    if (!session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("原申请读取权限已变化");
    return invoiceRequestForBlueMatch(raw, matchBook);
  };
  const matchRequestQuery = useQuery({ queryKey: [...queryKey, "invoice-book-request", enterpriseId, matchBook?.id, matchBook?.requestId, matchBook?.revision],
    enabled: Boolean(matchBook) && invoiceReadable && queryReady(query), meta: { liveRefresh: false }, refetchOnMount: "always", queryFn: ({ signal }) => readMatchRequest(signal) });
  const matchRequestReady = Boolean(matchBook) && invoiceReadable && queryReady(query) && !query.isFetching && queryReady(matchRequestQuery) && !matchRequestQuery.isFetching;
  const [matchRequestRevision, setMatchRequestRevision] = useState<number>();
  const matchRequestChanged = matchRequestRevision !== undefined && Boolean(matchRequestQuery.data && matchRequestQuery.data.revision !== matchRequestRevision);
  useEffect(() => {
    if (matchRequestReady && matchRequestQuery.data && matchRequestRevision === undefined) setMatchRequestRevision(matchRequestQuery.data.revision);
  }, [matchRequestReady, matchRequestQuery.data, matchRequestRevision]);
  const matchRequest = matchRequestReady && !matchRequestChanged ? matchRequestQuery.data : undefined;
  const pairedRedIds = kind === "corrected-match" && query.data?.kind === "book" ? query.data.value.corrections.filter(value => value.blueBookId === recordId).map(value => value.redBookId).sort() : [];
  const pairedReds = useQuery({ queryKey: [...queryKey, "invoice-corrected-reds", enterpriseId, recordId, pairedRedIds], enabled: kind === "corrected-match" && pairedRedIds.length > 0,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => Promise.all(pairedRedIds.map(async id => {
      const value = InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${encodeURIComponent(id)}`), { signal }));
      if (value.book.id !== id || value.book.enterpriseId !== enterpriseId) throw new Error("关联红票与当前企业记录不一致"); return value;
    })) });
  const revision = query.data?.kind === "book" ? query.data.value.book.revision : query.data?.value.revision ?? 0;
  const redInformationRequest = kind === "red-information" && invoiceReadable && queryReady(query) && query.data?.kind === "request" ? query.data.value : undefined;
  const redInformationInFlight = Boolean(redInformationRequest && ["issuing", "unknown"].includes(redInformationRequest.state));
  const keepRedConfirmationRequired = redInformationInFlight && redInformationRequest?.redConfirmation?.required === true;
  const deciding = kind === "decision" || kind === "prepare-decision";
  const choices = decisionOptions(query.data?.kind === "request" ? query.data.value : undefined, kind === "prepare-decision");
  const noDecision = deciding && !Object.keys(choices).length;
  const unavailable = noDecision || !definition || needsInvoiceRead && !invoiceReadable || loads && (!query.data || !queryReady(query))
    || kind === "event" && !loads || resolvingEvent && !pendingEvents.length
    || kind === "red-information" && (!redInformationRequest || !canRecordInvoiceRedInformation(redInformationRequest))
    || fromRedRegistration && (!redRegistrationReady || !redRegistrationQuery.data || !redRegistrationBaseline || redRegistrationChanged)
    || fromCharge && (!chargeQuery.data || !chargeReady)
    || fromStatement && (!statementQuery.data || !statementReady || !statementBaseline || statementChanged)
    || fromRequest && (!registrationQuery.data || !registrationReady)
    || fromBlue && (!blueQuery.data || !blueReady)
    || Boolean(reissueBookId && (!reissueReady || !reissueBaseline || reissueChanged))
    || fromPayable && (!payableQuery.data || !payableReady)
    || fromPayableStatement && (!payableStatementQuery.data || !payableStatementReady || !payableStatementBaseline || payableStatementChanged)
    || fromOriginal && (!originalReady || !correctionOriginal)
    || correctionChanged
    || Boolean(matchBook && (!matchRequest || matchRequestRevision === undefined))
    || kind === "corrected-match" && (!pairedRedIds.length || !pairedReds.data || !queryReady(pairedReds));
  const redBaseline = typeof redBookId === "string" ? linkedBaselines[redBookId] : undefined;
  const originalBaseline = typeof originalBookId === "string" ? linkedBaselines[originalBookId] : undefined;
  const changed = Boolean(baseline && loads && query.data && baseline.revision !== revision
    || baseline && kind === "corrected-match" && pairedReds.data && baseline.pairedReds !== bookVersions(pairedReds.data)
    || redBaseline && redQuery.data && redBaseline.revision !== redQuery.data.book.revision
    || originalBaseline && originalQuery.data && originalBaseline.revision !== originalQuery.data.book.revision);
  useEffect(() => {
    if (kind === "correction" && queryReady(redQuery) && redQuery.data && redQuery.data.book.id === redBookId) {
      const book = redQuery.data.book;
      setLinkedBaselines(current => current[book.id] ? current : { ...current, [book.id]: { revision: book.revision } });
    }
    if (["correction-request", "observation", "transcription"].includes(kind) && queryReady(originalQuery) && originalQuery.data && originalQuery.data.book.id === originalBookId) {
      const book = originalQuery.data.book;
      setLinkedBaselines(current => current[book.id] ? current : { ...current, [book.id]: { revision: book.revision } });
    }
  }, [kind, redBookId, redQuery.data, redQuery.isSuccess, redQuery.isPlaceholderData, redQuery.fetchStatus,
    originalBookId, originalQuery.data, originalQuery.isSuccess, originalQuery.isPlaceholderData, originalQuery.fetchStatus]);
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "invoices:read"), disabled: !baseline || unavailable || changed || attachmentBusy || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: async values => {
      if (!baseline || unavailable || changed || attachmentBusy) throw new Error("请先核对当前票据版本和原文件；来源变化后须重新办理");
      if (deciding && !Object.prototype.hasOwnProperty.call(choices, String(values.decision)))
        throw new Error("当前申请已不能执行该动作，请返回原申请核实");
      const fields = normalize({ ...form.getFieldsValue(true), ...values }) as Values;
      if (kind === "event") {
        if (!invoiceReadable || !can("invoices:tax-facts")) throw new Error("当前无权办理原票据事实");
        if (resolvingEvent) {
          const original = pendingEvents.find(event => event.id === fields.resolvesEventId);
          if (!original || fields.outcome !== "confirmed" && fields.outcome !== "failed") throw new Error("请选择原待核事实并填写已核实结果");
          fields.kind = original.kind; fields.externalReference = original.externalReference;
        }
      }
      if (kind === "request") {
        fields.lines = (fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalAllocationId: line.originalAllocationId || null }));
        if (fromStatement) {
          if (!statementReady || !statementQuery.data || statementChanged || fields.colour !== "blue") throw new Error("请从当前原账单选择蓝票申请费用");
          fields.lines = await prepareStatementInvoiceRequest(fields.lines, statementQuery.data, {
            readStatement: () => readStatement(lifetime.current.signal),
            readBasis: chargeId => request(invoicePath(enterpriseId, `basis/${chargeId}`), { signal: lifetime.current.signal }),
            assertCurrent: () => { lifetime.current.signal.throwIfAborted();
              if (!session.isCurrent("multimodal") || !can("settlements:read") || !can("invoices:read") || !can("invoices:prepare")) throw new Error("当前账单或开票办理权限已变化"); }
          });
        }
        if (fromBlue) {
          if (!blueReady || !blueQuery.data || fields.colour !== "red") throw new Error("请先核对本企业原蓝票及分配");
          fields.lines = invoiceRedRequestLines(fields.lines, blueQuery.data);
        }
        if (reissueBookId) {
          if (!reissueReady || fields.colour !== "blue") throw new Error("请先核对本企业原红票，再准备蓝票申请");
          const { sourceKey, reference, charges } = await readReissue(lifetime.current.signal);
          if (sourceKey !== reissueBaseline || (fields.lines as Array<{ chargeId: string }>).some(line => !charges.some(charge => charge.id === line.chargeId)))
            throw new Error("原红票依据或所选费用已有变化，已保留填写内容，请回原票核对后重新办理");
          fields.reissue = { redBookId: reference.redBookId, fact: reference.fact };
        }
      }
      if (kind === "correction-request") {
        if (!originalReady || !originalQuery.data || fields.bookId !== originalBookId || !correctionOriginal
          || correctionOriginal.bookId !== fields.bookId || correctionOriginal.revision !== originalQuery.data.book.revision)
          throw new Error("请从当前已核实版本的原隔离蓝票办理纠错申请");
        fields.lines = invoiceCorrectionRequestLines(fields.lines, originalQuery.data);
      }
      if (["match", "corrected-match", "correction"].includes(kind)) fields.discrepancyEvidence ||= null;
      if (kind === "decision" || kind === "prepare-decision") fields.externalReference = kind === "decision"
        && ["start_external", "unknown", "confirm_failed"].includes(fields.decision as string) ? fields.externalReference || null : null;
      if (kind === "correction") {
        if (!invoiceReadable || !queryReady(redQuery) || !redQuery.data || query.data?.kind !== "book"
          || redQuery.data.book.id !== fields.redBookId || redBookId !== fields.redBookId || !redBaseline) throw new Error("请先读取当前真实红票记录");
        correctionRedSource(redQuery.data, query.data.value, redQuery.data.book.id);
        fields.expectedRedRevision = redBaseline.revision;
      }
      if (kind === "observation" || kind === "transcription") {
        if (!queryReady(originalQuery) || !originalQuery.data || originalQuery.data.book.id !== fields.bookId || originalBookId !== fields.bookId || !originalBaseline) throw new Error("请先读取本企业同一真实原票账簿");
        fields.expectedBookRevision = originalBaseline.revision;
      }
      if (kind === "register") {
        if (fromRedRegistration) {
          const source = redRegistrationQuery.data;
          lifetime.current.signal.throwIfAborted();
          if (!source || !redRegistrationReady || redRegistrationChanged || !can("invoices:register") || fields.colour !== "red"
            || fields.direction !== source.book.direction || fields.counterpartyId !== source.book.counterpartyId || (source.book.direction === "incoming" && fields.requestId))
            throw new Error("本次红票登记须保留已读原蓝票的主体和方向");
          const links = invoiceRedRegistrationLines(fields.lines, source), related = invoiceRedRegistrationCharges(links, source);
          if (!related.length || JSON.stringify(fields.affectedChargeIds) !== JSON.stringify(related))
            throw new Error("本次红票的费用须对应已选原蓝票行，请重新核对原费用及文件");
          if (fields.requestId) {
            const id = InvoiceId.parse(fields.requestId);
            const application = await request(invoicePath(enterpriseId, `requests/${id}`), { signal: lifetime.current.signal });
            assertRedRegistrationRequest(application, source, id, links, related);
          }
          const current = await readRedRegistration(lifetime.current.signal);
          lifetime.current.signal.throwIfAborted();
          if (!can("invoices:register") || current.fingerprint !== redRegistrationBaseline)
            throw new Error("原蓝票已有变化，已保留填写内容，请回原票核对后重新办理");
        }
        if (fromPayableStatement) {
          const original = payableStatementQuery.data;
          if (!original || !payableStatementReady || payableStatementChanged || fields.requestId !== null
            || fields.direction !== "incoming" || fields.counterpartyId !== original.statement.counterpartyId)
            throw new Error("请保留当前采购账单的来票方向及原供应商，所选费用须属于本账单");
          fields.affectedChargeIds = await prepareStatementInvoiceRegistration(fields.affectedChargeIds, original.statement, {
            readStatement: async () => (await readPayableStatement(lifetime.current.signal)).statement,
            readCharge: chargeId => request(`/enterprises/${encodeURIComponent(enterpriseId)}/settlements/charges/${chargeId}`, { signal: lifetime.current.signal }),
            assertCurrent: () => { lifetime.current.signal.throwIfAborted();
              if (!session.isCurrent("multimodal") || !can("settlements:read") || !can("invoices:register")) throw new Error("当前采购账单或来票登记权限已变化"); }
          });
        }
        if (fromRequest || fromPayable) {
          const original = fromRequest ? registrationQuery.data?.fields : payableQuery.data?.fields, selected = fields.affectedChargeIds as string[];
          if (!(fromRequest ? registrationReady : payableReady) || !original || fields.requestId !== original.requestId || fields.direction !== original.direction || fields.counterpartyId !== original.counterpartyId
            || !Array.isArray(selected) || selected.length !== original.affectedChargeIds.length || original.affectedChargeIds.some(id => !selected.includes(id)))
            throw new Error("本次登记须保留原申请或应付费用的方向、往来方和完整关联，请回原记录核对");
        }
        if (!attachmentScope || changedAttachmentScope) throw new Error("请按当前原申请和费用重新选入真实票据文件");
        fields.attachments = RegisterExternalInvoice.shape.attachments.parse(fields.attachments);
        fields.lines = (fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalDocumentId: line.originalDocumentId || null,
          originalLineId: line.originalLineId || null, tax: { ...(line.tax as object), rate: (line.tax as { rate?: string }).rate || null } }));
        fields.requestId ||= null;
        const header = fields.header as Record<string, unknown>; header.currency = "CNY"; header.agencyEvidence ||= null;
        for (const name of ["seller", "buyer"]) { const party = header[name] as Record<string, unknown>; party.taxId ||= null; party.addressAndPhone ||= ""; party.bankDetails ||= ""; }
      }
      if (kind === "match") {
        fields.discrepancyEvidence = typeof fields.discrepancyEvidence === "string" && fields.discrepancyEvidence.trim() ? fields.discrepancyEvidence.trim() : null;
        const lines = MatchInvoice.shape.lines.parse((fields.lines as Array<Record<string, unknown>>).map(line => ({ ...line, originalAllocationId: line.originalAllocationId || null })));
        if (matchBook) {
          if (!matchRequest || matchRequestRevision === undefined) throw new Error("请先核对真实蓝票关联的原申请");
          if (fields.discrepancyEvidence === null && lines.some(line => !matchRequest.lines.some(original => original.chargeId === line.chargeId)))
            throw new Error("费用不在原申请内，须明确填写本次差异核实依据");
          const current = await readMatchRequest(lifetime.current.signal);
          if (current.revision !== matchRequestRevision || !can("invoices:match")) throw new Error("原申请已有变化，请回原票重新核对；本次填写已保留");
        }
        fields.lines = lines;
      }
      if (kind === "corrected-match") fields.reds = (fields.reds as Array<Record<string, unknown>>).map((red, index) => {
        const original = pairedReds.data?.[index]; if (!original) throw new Error("请先读取全部真实更正红票");
        return { ...red, bookId: original.book.id, expectedRevision: original.book.revision };
      });
      const command = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(kind === "register" ? {} : { expectedRevision: baseline.revision }),
        ...(["request", "correction-request"].includes(kind) && recordId !== "new" ? { id: recordId } : {}) });
      const { operationId: _operationId, ...body } = command;
      lifetime.current.signal.throwIfAborted(); return operation.execute(invoicePath(enterpriseId, definition.path.replace(":recordId", recordId)), body);
    } });
  const baseLocked = !baseline || unavailable || changed || editor.busy || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "invoices:read");
  const locked = baseLocked || attachmentBusy;
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const existing = query.data?.kind === "request" ? query.data.value : undefined;
    const values = kind === "correction-request" ? existing ? { bookId: existing.lines[0].rawOriginal?.bookId, evidence: existing.evidence,
      lines: existing.lines.map(line => ({ chargeId: line.chargeId, amounts: line.amounts, documentLineId: line.rawOriginal?.line.lineId })) }
        : { ...(fromOriginal && originalQuery.data ? { bookId: originalQuery.data.book.id } : {}), lines: [] }
      : kind === "request" ? existing ? { colour: existing.colour, lines: existing.lines.map(({ chargeId, amounts, originalAllocationId }) => ({ chargeId, amounts, originalAllocationId })), evidence: existing.evidence }
      : { colour: fromBlue ? "red" : "blue", lines: fromBlue || fromReissue ? [{}] : fromCharge && chargeQuery.data ? [{ chargeId: chargeQuery.data.chargeId, originalAllocationId: null }] : [] } : kind === "register" ? fromRedRegistration && redRegistrationQuery.data ? redRegistrationQuery.data.fields : fromPayableStatement && payableStatementQuery.data ? payableStatementQuery.data.fields : fromRequest && registrationQuery.data ? registrationQuery.data.fields : fromPayable && payableQuery.data ? payableQuery.data.fields : { colour: "blue", direction: "outgoing", requestId: null, affectedChargeIds: [], attachments: [], lines: [],
        header: { currency: "CNY", agencyEvidence: null, seller: { kind: "organization", addressAndPhone: "", bankDetails: "" }, buyer: { kind: "organization", addressAndPhone: "", bankDetails: "" } } }
      : kind === "match" ? { lines: [], discrepancyEvidence: null } : kind === "corrected-match" ? { lines: [], reds: pairedReds.data?.map(() => ({ lines: [] })) }
      : kind === "decision" || kind === "prepare-decision" ? { externalReference: null } : kind === "red-information" ? { confirmation: {
        required: existing?.redConfirmation?.required, deadline: existing?.redConfirmation?.deadline ?? null } }
      : query.data?.kind === "observation" ? { bookId: query.data.value.bookId } : {};
    form.setFieldsValue(values); setBaseline({ revision, pairedReds: bookVersions(pairedReds.data) }); editor.markClean(); initialized.current = true;
  }, [query.data, pairedReds.data, chargeQuery.data, registrationQuery.data, blueQuery.data, payableQuery.data, payableStatementQuery.data, redRegistrationQuery.data, unavailable]);
  const text = (name: Name, label: string, required = true, fixed = false) => <Form.Item name={name} label={label} rules={[{ required }]}><Input disabled={locked || fixed} /></Form.Item>;
  const select = (name: Name, label: string, choices: Record<string, string>, required = true, fixed = false) => <Form.Item name={name} label={label} rules={[{ required }]}><Select options={options(choices)} disabled={locked || fixed} allowClear={!required} /></Form.Item>;
  const amount = (name: Name, label: string) => <Form.Item name={name} label={label} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, message: "填写非负金额，最多两位小数" }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>;
  const amounts = (base: Name) => <>{amount([...base, "amounts", "net"], "未税额（元）")}{amount([...base, "amounts", "tax"], "税额（元）")}{amount([...base, "amounts", "gross"], "价税合计（元）")}</>;
  const date = (name: Name, label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}
    getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const party = (name: string, label: string) => <FormSection title={label}>{select(["header", name, "kind"], "主体类型", { organization: "组织", individual: "个人" })}
    {text(["header", name, "legalName"], "票面主体名称")}{text(["header", name, "taxId"], "税务识别号", name === "seller")}{text(["header", name, "taxpayerIdentity"], "税务身份")}
    {text(["header", name, "addressAndPhone"], "票面地址及电话", false)}{text(["header", name, "bankDetails"], "票面开户行及账户", false)}</FormSection>;
  const receipt = operation.receipt ? InvoiceReceiptSchema.parse(operation.receipt) : undefined;
  const reviewedRequest = reviewingRequest && query.data?.kind === "request"
    && queryReady(query) && !query.isFetching && !query.error && tenantId && session.isCurrent("multimodal") && can("invoices:read")
    ? query.data.value : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: loads ? (definition.group === "requests" ? "返回原申请" : definition.group === "books" ? "返回原账簿" : "返回原差异") : "返回票据", slot: "navigation",
    to: loads ? destination("invoice-detail", { enterpriseId, kind: definition.group, recordId }) : destination("invoices-enterprise", { enterpriseId }) }];
  if (resolvingEvent && invoiceReadable && query.data?.kind === "book" && queryReady(query)) actions.push({ id: "event-original-book", kind: "navigate", label: "返回原票", slot: "navigation",
    permissions: permit("invoices:read"), to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: query.data.value.book.id }) });
  const sourceRequest = fromRequest && registrationReady ? registrationQuery.data?.request : matchRequest;
  if (sourceRequest && invoiceReadable && sourceRequest.tenantId === tenantId) actions.push({ id: "source-request", kind: "navigate", label: "返回原申请", slot: "navigation",
    permissions: permit("invoices:read"), to: destination("invoice-detail", { enterpriseId, kind: "requests", recordId: sourceRequest.id }) });
  if (fromRedRegistration) actions.push({ id: "red-registration-original", kind: "navigate", label: "返回原蓝票", slot: "navigation", permissions: permit("invoices:read"),
    to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: params.recordId }) });
  if (invoiceReadable && reissueBookId) actions.push({ id: "reissue-red-book", kind: "navigate", label: "查看原红票", slot: "navigation", permissions: permit("invoices:read"),
    to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: reissueBookId }) });
  if (fromStatement || fromPayableStatement) actions.push({ id: "source-statement", kind: "navigate", label: "返回原账单", slot: "navigation", permissions: permit("settlements:read"),
    to: destination("settlement-detail", { enterpriseId, kind: "statements", recordId: params.recordId }) });
  if (kind === "correction-request" && originalReady && originalQuery.data) actions.push({ id: "source-original-book", kind: "navigate", label: "返回原蓝票核对",
    slot: "navigation", permissions: permit("invoices:read"), to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: originalQuery.data.book.id }) });
  if (receipt?.invoice.kind === "request" && receipt.invoice.value.enterpriseId === enterpriseId) actions.push({
    id: "view-request", kind: "navigate", label: "查看申请并继续办理", permissions: permit("invoices:read"),
    to: destination("invoice-detail", { enterpriseId, kind: "requests", recordId: receipt.invoice.value.id }) });
  if (receipt?.invoice.kind === "book" && receipt.invoice.value.enterpriseId === enterpriseId) actions.push({
    id: "view-book", kind: "navigate", label: "核对原票并匹配费用", permissions: permit("invoices:read"),
    to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: receipt.invoice.value.id }) });
  if (receipt?.invoice.kind === "event" && receipt.invoice.value.tenantId === tenantId && receipt.invoice.value.enterpriseId === enterpriseId
    && receipt.invoice.book.tenantId === tenantId && receipt.invoice.book.enterpriseId === enterpriseId && receipt.invoice.book.id === receipt.invoice.value.bookId)
    actions.push({ id: "view-event-book", kind: "navigate", label: "查看原票及后续事实", permissions: permit("invoices:read"),
      to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: receipt.invoice.book.id }) });
  if (receipt?.invoice.kind === "correction" && receipt.invoice.value.tenantId === tenantId && receipt.invoice.value.enterpriseId === enterpriseId) {
    const { value, blue, red } = receipt.invoice;
    if (blue.tenantId === tenantId && red.tenantId === tenantId && blue.enterpriseId === enterpriseId && red.enterpriseId === enterpriseId
      && blue.id === value.blueBookId && red.id === value.redBookId)
      actions.push({ id: "view-corrected-blue", kind: "navigate", label: "核对原蓝票并继续匹配", permissions: permit("invoices:read"),
        to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: blue.id }) },
      { id: "view-correction-red", kind: "navigate", label: "查看本次真实红票", permissions: permit("invoices:read"),
        to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: red.id }) });
  }
  if (receipt?.invoice.kind === "observation" && receipt.invoice.value.tenantId === tenantId && receipt.invoice.value.enterpriseId === enterpriseId
    && receipt.invoice.value.state === "resolved" && receipt.invoice.value.resolution)
    actions.push({ id: "view-resolved-book", kind: "navigate", label: "核对已核实原票并继续办理", permissions: permit("invoices:read"),
      to: destination("invoice-detail", { enterpriseId, kind: "books", recordId: receipt.invoice.value.resolution.bookId }) });
  const currentRecord = query.data?.kind === "book" ? query.data.value.book : query.data?.value;
  if (changed && !receipt && currentRecord) actions.push({ id: "view-current", kind: "navigate", label: "查看当前票据", permissions: permit("invoices:read"),
    to: destination("invoice-detail", { enterpriseId, kind: definition.group, recordId: currentRecord.id }) });
  if (operation.unknown) actions.push({ id: "read-original", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt && ["correction", "corrected-match", "match", "event", "decision", "observation", "transcription"].includes(kind)) actions.push({ id: "confirm", kind: "command", label: definition?.title ?? "确认", emphasis: "primary",
    confirmation: { default: "按当前原票、费用及已核依据保存本次结果，确认办理？" },
    execute: async () => editor.submit(await form.validateFields()), permissions: permit(definition?.permission ?? "invoices:read"), disabled: locked });
  else if (!receipt) actions.push({ id: "save", kind: "save", label: reissueBookId ? "保存蓝票重开草稿" : definition?.title ?? "保存", emphasis: "primary", form, onSave: editor.submit, permissions: permit(definition?.permission ?? "invoices:read"), disabled: locked });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachmentDirty} busy={editor.busy || operation.busy || attachmentBusy} />
    <CorePage<Values> title={resolvingEvent ? "核实原票据待核结果" : definition?.title} actions={actions}>
      {needsInvoiceRead && !invoiceReadable && <Alert type="warning" title="需要当前票据读取权限才能核对原记录" />}
      {fromRedRegistration && <>
        {!redRegistrationReadable && <Alert type="warning" title="需要当前原蓝票读取权限" />}
        <QueryState loading={redRegistrationReadable && (redRegistrationQuery.isPending || redRegistrationQuery.isFetching)} error={redRegistrationQuery.error}
          onRetry={() => redRegistrationQuery.refetch({ throwOnError: true })}>
          {redRegistrationReady && redRegistrationQuery.data && !redRegistrationChanged && <Alert type="info" title={`原蓝票：${redRegistrationQuery.data.document.identityNumber}`}
            description="逐行选择实际红票关联的原蓝票行，再按官方红票填写号码、日期、价税及文件。已有本次红冲申请时填写准确原申请关联，服务端核对后保留原占用至匹配完成。" />}
        </QueryState>
        {redRegistrationQuery.fetchStatus === "paused" && <Alert type="info" title="原蓝票读取已暂停，恢复连接后重新核对" />}
        {redRegistrationChanged && !receipt && <Alert type="warning" title="原蓝票已有变化" description="已保留填写内容，请返回原蓝票核对当前版本后重新办理。" />}
      </>}
      {loads && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {fromCharge && <QueryState loading={chargeQuery.isPending || chargeQuery.isFetching} error={chargeQuery.error} onRetry={() => chargeQuery.refetch({ throwOnError: true })}>
        {chargeQuery.data && chargeReady && <Alert type="info" title={`原费用：${chargeQuery.data.serviceName}`}
          description="已带入原销售费用，请按本行当前额度填写或采用完整价税余额。保存只生成申请草稿。" />}
        <Button onClick={() => navigate("invoice-basis", { enterpriseId, recordId: params.recordId })}>核对本费用开票依据</Button>
      </QueryState>}
      {fromStatement && <>
        {!statementReadable && <Alert type="warning" title="当前没有读取原账单及票据的权限" />}
        <QueryState loading={statementReadable && (statementQuery.isPending || statementQuery.isFetching)} error={statementQuery.error} onRetry={() => statementQuery.refetch({ throwOnError: true })}>
          {statementReady && statementQuery.data && <Alert type="info" title={`原账单：${statementQuery.data.seller.legalName} → ${statementQuery.data.buyer.legalName}`}
            description="逐行选择本次费用并核实价税。账单归集额仅供对照，开票以当前原依据、蓝红票、在途占用及争议上限为准；可分别准备多张申请。" />}
        </QueryState>
        {statementQuery.fetchStatus === "paused" && <Alert type="info" title="原账单读取暂停，恢复连接后重新核对" />}
        {statementChanged && !receipt && <Alert type="warning" title="原账单已有变化" description="已保留填写内容，请返回原账单核对当前版本后重新办理。" />}
      </>}
      {fromPayable && <QueryState loading={payableQuery.isPending || payableQuery.isFetching} error={payableQuery.error} onRetry={() => payableQuery.refetch({ throwOnError: true })}>
        {payableQuery.data && payableReady && <Alert type="info" title={`原应付费用：${payableQuery.data.detail.charge.chargeName}`}
          description={`当前费用含税 CNY ${payableQuery.data.detail.balance.amounts.gross}，仅供核对。已带入原供应商及费用；票面主体、号码、日期、价税、明细与文件须按真实来票核实，登记后再匹配。`} />}
      </QueryState>}
      {fromPayableStatement && <>
        {!payableStatementReadable && <Alert type="warning" title="当前没有读取原采购账单的权限" />}
        <QueryState loading={payableStatementReadable && (payableStatementQuery.isPending || payableStatementQuery.isFetching)} error={payableStatementQuery.error}
          onRetry={() => payableStatementQuery.refetch({ throwOnError: true })}>
          {payableStatementReady && payableStatementQuery.data && <Alert type="info" title={`原采购账单：${payableStatementQuery.data.statement.seller.legalName} → ${payableStatementQuery.data.statement.buyer.legalName}`}
            description="选择本次真实来票关联的费用，可分次登记。票面主体、号码、价税、明细及文件按原票核实；账单金额仅供对照，登记后再匹配。" />}
        </QueryState>
        {payableStatementQuery.fetchStatus === "paused" && <Alert type="info" title="原采购账单读取暂停，恢复连接后重新核对" />}
        {payableStatementChanged && !receipt && <Alert type="warning" title="原采购账单已有变化" description="已保留填写内容，请返回原账单核对当前版本。" />}
      </>}
      {fromBlue && <QueryState loading={blueQuery.isPending || blueQuery.isFetching} error={blueQuery.error} onRetry={() => blueQuery.refetch({ throwOnError: true })}>
        {blueQuery.data && blueReady && <Alert type="info" title={`原蓝票 ${blueQuery.data.document.identityNumber}`}
          description="选择原蓝票费用分配，再按本行可红冲余额填写本次价税。保存只生成红冲申请草稿，红字确认、真实红票与退款分别办理。" />}
      </QueryState>}
      {reissueBookId && <>
        {reissuePermission ? <QueryState loading={reissueQuery.isPending || reissueQuery.isFetching} error={reissueQuery.error} onRetry={() => reissueQuery.refetch({ throwOnError: true })}>
          {reissueReady && reissueQuery.data && <Alert type="info" title={`已核原红票 ${reissueQuery.data.identityNumber}`}
            description="请选择原红票关联的费用，并按当前价税和可开余额填写金额。保存后仍需提交审核，取得实际蓝票后再登记和匹配。" />}
        </QueryState> : <Alert type="warning" title="当前无权读取原红票或准备蓝票申请" />}
        {reissueChanged && !receipt && <Alert type="warning" title="原红票依据已变化" description="填写内容已保留，请返回原红票核对后重新办理。" />}
      </>}
      {fromRequest && <QueryState loading={registrationQuery.isPending || registrationQuery.isFetching} error={registrationQuery.error} onRetry={() => registrationQuery.refetch({ throwOnError: true })}>
        {registrationQuery.data && registrationReady && <Alert type="info" title={`原申请价税合计 CNY ${registrationQuery.data.request.amounts.gross}`}
          description="已带入原申请关联和待核抬头。请按官方原票核对并填写真实号码、日期、明细、价税和文件；登记后仍须匹配费用。" />}
      </QueryState>}
      {changed && !receipt && <Alert type="warning" title="票据来源已有新版本" description="本页材料仍绑定首次读取的版本。请核对当前原票及关联红票后重新办理；未保存输入和待核原操作继续保留。" />}
      {matchBook && invoiceReadable && <QueryState loading={matchRequestQuery.isFetching} error={matchRequestQuery.error} onRetry={() => matchRequestQuery.refetch({ throwOnError: true })}>
        {matchRequest && <Alert type="info" title={`原开票申请含税 CNY ${matchRequest.amounts.gross} · ${matchRequest.lines.length} 笔费用`}
          description="逐行核对申请价税与实际票面。只有确认匹配后才转换原占用；若实际结果不同，请先核实并填写差异依据。" />}
        {matchRequestChanged && <Alert type="warning" title="原开票申请已变化" description="本次填写已保留，请回原票重新核对后再办理。" />}
      </QueryState>}
      {kind === "corrected-match" && <QueryState loading={pairedReds.isFetching} error={pairedReds.error} onRetry={() => pairedReds.refetch({ throwOnError: true })}>
        <Alert type="info" title="蓝票与全部更正红票一起匹配" description="按原票各行完整金额填写费用分配。原蓝票和红票各计一次，保存时核对剩余业务金额并转换原申请占用。" />
        {!pairedRedIds.length && <Alert type="warning" title="请先核实真实更正红票" />}
      </QueryState>}
      {receipt && <Alert type={receipt.invoice.kind === "observation" && receipt.invoice.value.state === "pending" ? "warning" : "success"}
        title={receipt.invoice.kind === "observation" ? receipt.invoice.value.state === "pending" ? "同号差异已保留，受影响费用继续开具已冻结" : "原同号差异已核实，原票和申请记录保留" : "已保存原业务结果"}
        description={`原操作号 ${receipt.operationId}`} />}
      {receipt?.invoice.kind === "observation" && <Button onClick={() => navigate("invoice-detail", { enterpriseId, kind: "observations", recordId: receipt.invoice.value.id })}>查看原差异记录</Button>}
      {operation.unknown && <Alert type="warning" title="本次提交结果待核" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="办理内容">
        {reviewedRequest && <InvoiceRequestReview value={reviewedRequest} />}
        {["observation", "transcription"].includes(kind) && <><Alert type="info" title={kind === "transcription" ? "按官方原票更正人工录入" : "确认既有登记内容正确"}
          description={kind === "transcription" ? "将本次差异提交保存为新的录入版本。首次原文、附件及核实过程保留；仍须核对真实费用后匹配，不能借此修改官方税票。" : "先核对官方原票及本企业账簿，记录确认原登记内容的外部依据。官方原票本身有误时继续红字更正流程。"} />
          {text(["bookId"], "已核实的本企业原票账簿编号")}{text(["externalReference"], "官方原票核实引用")}
          {InvoiceId.safeParse(originalBookId).success && <QueryState loading={originalQuery.isPending} error={originalQuery.error} onRetry={() => originalQuery.refetch({ throwOnError: true })}>
            {originalQuery.data && <Alert type="info" title={`原票 ${originalQuery.data.document.identityNumber}`} description={`真实金额 CNY ${originalQuery.data.document.amounts.gross}，待核差异和原附件将继续保留。`} />}</QueryState>}</>}
        {kind === "request" && select(["colour"], "申请类型", { blue: "开具蓝票", red: "原蓝票红冲" }, true, fromBlue || fromStatement || Boolean(reissueBookId))}
      {kind === "correction-request" && <>
        {text(["bookId"], "被更正的隔离蓝票账簿编号", true, fromOriginal)}
        {InvoiceId.safeParse(originalBookId).success && <QueryState loading={originalQuery.isPending || originalQuery.isFetching} error={originalQuery.error}
          onRetry={() => originalQuery.refetch({ throwOnError: true })}>
          {originalReady && originalQuery.data && <Alert type="info" title={`原蓝票 ${originalQuery.data.document.identityNumber}`}
            description={`原票含税 CNY ${originalQuery.data.document.amounts.gross}。按原行填写本次已核实红冲金额，草稿不代表已开具红票。`} />}
        </QueryState>}
      </>}
        {kind === "correction" && <><Form.Item name="redBookId" label="本次实际更正红票" rules={[{ required: true }]}>
          {query.data?.kind === "book" && queryReady(query) && !query.isFetching && !query.error
            ? <InvoiceCorrectionRedSelect blue={query.data.value} disabled={locked} /> : <Input disabled />}
        </Form.Item>
          {InvoiceId.safeParse(redBookId).success && <QueryState loading={redQuery.isPending} error={redQuery.error} onRetry={() => redQuery.refetch({ throwOnError: true })}>
            {redQuery.data && <Alert type="info" title={`原红票 ${redQuery.data.document.identityNumber}`} description={`真实金额 CNY ${redQuery.data.document.amounts.gross}，将按原蓝票行核实更正。`} />}</QueryState>}</>}
        {["match", "corrected-match", "correction"].includes(kind) && text(["discrepancyEvidence"], "原申请与实际开具差异处理依据（须已核明完整结果）", false)}
        {noDecision && query.isSuccess && <Alert type="info" title="当前申请无可办理动作，请返回原申请" />}
        {kind === "prepare-decision" && !noDecision && select(["decision"], "办理动作", choices)}
        {kind === "decision" && !noDecision && <>{select(["decision"], "办理动作", choices)}
          {recordsOfficialReference && text(["externalReference"], "官方渠道原受理或结果引用",
            decision === "confirm_failed" || decision === "start_external" && !reviewedRequest?.externalReference)}</>}
        {kind === "red-information" && <>
          {redInformationInFlight && <Alert type="info" title="补录原红字确认" description="沿原外发号记录官方事实。保存只更新红字确认，红票仍须另行核对匹配。" />}
          {redInformationRequest && !canRecordInvoiceRedInformation(redInformationRequest) && <Alert type="info" title="该申请没有可补录的红字确认事项" />}
          <Form.Item name={["confirmation", "required"]} label="当前渠道是否要求对方确认" rules={[{ required: true }]}>
            <Select disabled={locked || keepRedConfirmationRequired} options={[{ value: true, label: "要求" }, { value: false, label: "不要求" }]}
              onChange={() => form.setFieldValue(["confirmation", "state"], undefined)} />
          </Form.Item>
          {select(["confirmation", "state"], "实际确认状态", redConfirmationRequired === true ? { pending: "待对方确认", confirmed: "已取得实际确认" }
            : redConfirmationRequired === false ? { not_required: "不要求对方确认" } : {}, true, redConfirmationRequired === undefined)}
          {date(["confirmation", "deadline"], "官方实际确认期限", false)}{text(["confirmation", "evidence"], "红字信息要求及确认依据")}</>}
        {kind === "register" && <>{select(["direction"], "账簿方向", { outgoing: "本企业销项", incoming: "供应商来票" }, true, fromRequest || fromPayable || fromPayableStatement || fromRedRegistration)}
          <Form.Item name="counterpartyId" label="原合同对方" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind={direction === "incoming" ? "carrier" : "customer"} disabled={locked || fromRequest || fromPayable || fromPayableStatement || fromRedRegistration} /></Form.Item>
          {select(["colour"], "真实票据颜色", { blue: "蓝票", red: "红票" }, true, fromRedRegistration)}{text(["identityNumber"], "真实发票号码")}{date(["issuedAt"], "真实开具时间")}{text(["requestId"], "原开票申请关联", false, fromRequest || fromPayable || fromPayableStatement || fromRedRegistration && direction === "incoming")}
          {select(["header", "invoiceType"], "票种", { digital_special: "数字化电子专用发票", digital_ordinary: "数字化电子普通发票", other_legal: "其他合法票种" })}
          {text(["header", "channel"], "实际开票渠道")}{text(["header", "mergeBasis"], "渠道合并条件与依据")}{text(["header", "agencyEvidence"], "特殊代理关系依据", false)}{amounts([])}
        </>}
        {kind === "event" && <>{resolvingEvent ? <>
          {!pendingEvents.length && invoiceReadable && queryReady(query) && <Alert type="info" title="本票没有可核实的待核记录" />}
          <Form.Item name="resolvesEventId" label="原待核事实" rules={[{ required: true }]}>
            <Select disabled={locked} options={pendingEvents.map(event => ({ value: event.id, label: `${invoiceEventLabels[event.kind]} · ${event.externalReference}` }))}
              onChange={() => form.setFieldsValue({ outcome: undefined, occurredAt: undefined, evidence: undefined })} />
          </Form.Item>
          {selectedEvent && <RecordFacts items={[{ key: "kind", label: "事实类型", value: invoiceEventLabels[selectedEvent.kind] },
            { key: "ref", label: "原外部引用", value: selectedEvent.externalReference }, { key: "at", label: "原待核记录时间", value: at(selectedEvent.occurredAt) },
            { key: "evidence", label: "原待核依据", value: selectedEvent.evidence, wide: true }]} />}
        </> : <>{select(["kind"], "事实类型", recordableInvoiceEventLabels)}{text(["externalReference"], "原外部记录引用")}</>}
          {select(["outcome"], "真实结果", resolvingEvent ? { confirmed: invoiceEventOutcomes.confirmed, failed: invoiceEventOutcomes.failed } : invoiceEventOutcomes, true, resolvingEvent && !selectedEvent)}
          {date(["occurredAt"], "事实发生时间")}</>}
        {kind !== "red-information" && <Form.Item name="evidence" label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>}
      </FormSection>
      {kind === "register" && <>{party("seller", "真实销售方")}{party("buyer", "真实购买方")}<Form.List name="affectedChargeIds">{(fields, controls) => <FormSection title="原费用关联范围">
        {fields.map(item => <FormSection key={item.key} title={`关联${item.name + 1}`}>{fromPayableStatement
          ? <Form.Item name={item.name} label="本采购账单原费用" rules={[{ required: true }]}><Select disabled={locked} allowClear
            options={(payableStatementReady ? payableStatementQuery.data?.statement.lines ?? [] : []).map(line => ({ value: line.chargeId,
              label: `${payableStatementQuery.data?.statement.chargeSnapshots.find(value => value.chargeId === line.chargeId)?.name ?? line.chargeId} · 账单归集 CNY ${line.amount}` }))} /></Form.Item>
          : fromRequest || fromPayable || fromRedRegistration
            ? text([item.name], "原实际费用编号", true, true)
            : <Form.Item name={item.name} label="本次真实票据关联的已确认费用" rules={[{ required: true }]}>
              <ConfirmedChargeSelect enterpriseId={enterpriseId} counterpartyId={typeof counterpartyId === "string" ? counterpartyId : undefined}
                direction={direction === "incoming" ? "payable" : "receivable"} disabled={locked || !InvoiceId.safeParse(counterpartyId).success} />
            </Form.Item>}<Button disabled={locked || fromRequest || fromPayable || fromRedRegistration} onClick={() => controls.remove(item.name)}>移除</Button></FormSection>)}
        <Button disabled={locked || fromRequest || fromPayable || fromRedRegistration || fields.length >= 100} onClick={() => controls.add()}>增加费用关联</Button></FormSection>}</Form.List></>}
      {kind === "register" && <>
        {changedAttachmentScope && <Alert type="warning" title="原附件关联范围已变化" description="请移除旧选择，再按当前申请和费用核对选入；已上传的原文件仍保留。" />}
        <InvoiceFormAttachments key={currentAttachmentScope} origin={attachmentOrigin} disabled={baseLocked || fromRedRegistration && (!Array.isArray(chargeIds) || !chargeIds.length)} onActivityChange={value => activity("register", value)}
          onSelect={async (proof, life) => {
            life.assertCurrent(); if (baseLocked || changedAttachmentScope) throw new Error("请先核对当前表单及原附件关联范围");
            const { reference } = invoiceEvidenceSelection(proof), current = InvoiceAttachment.array().max(20).parse(form.getFieldValue("attachments") ?? []);
            const next = InvoiceAttachment.array().max(20).parse([...current.filter(value => value.attachmentId !== reference.attachmentId), reference]);
            life.assertCurrent(); form.setFieldValue("attachments", next); setAttachmentScope(currentAttachmentScope);
            editor.formProps.onValuesChange?.({ attachments: next }, form.getFieldsValue(true));
          }} />
        <Form.List name="attachments">{(fields, { remove }) => <FormSection title="已选入，待保存的原文件">
          {fields.map(field => <FormSection key={field.key} title={String(form.getFieldValue(["attachments", field.name, "fileName"]))}>
            {["attachmentId", "fileName", "sha256"].map(name => <Form.Item key={name} name={[field.name, name]} hidden><Input /></Form.Item>)}
            <Button disabled={locked} onClick={() => { remove(field.name); if (fields.length === 1) setAttachmentScope(undefined);
              editor.formProps.onValuesChange?.({ attachments: form.getFieldValue("attachments") }, form.getFieldsValue(true)); }}>移除此项引用</Button>
          </FormSection>)}
        </FormSection>}</Form.List>
      </>}
      {["correction", "correction-request", "observation", "transcription"].includes(kind) && <>
        {query.data?.kind === "book" && !query.error && <InvoiceFormAttachments references={query.data.value.document.attachments} origin={{ enterpriseId, bookId: query.data.value.book.id, requestId: query.data.value.book.requestId, chargeIds: query.data.value.book.affectedChargeIds }}
          readOnly disabled={baseLocked} onActivityChange={value => activity("book", value)} />}
        {kind === "correction" && redQuery.data && !redQuery.error && !redQuery.isFetching && <InvoiceFormAttachments references={redQuery.data.document.attachments} origin={{ enterpriseId, bookId: redQuery.data.book.id, requestId: redQuery.data.book.requestId, chargeIds: redQuery.data.book.affectedChargeIds }}
          readOnly disabled={baseLocked} onActivityChange={value => activity("red", value)} />}
        {originalQuery.data && !originalQuery.error && !originalQuery.isFetching && <InvoiceFormAttachments references={originalQuery.data.document.attachments}
          origin={{ enterpriseId, bookId: originalQuery.data.book.id, requestId: originalQuery.data.book.requestId, chargeIds: originalQuery.data.book.affectedChargeIds }}
          readOnly disabled={baseLocked} onActivityChange={value => activity("original", value)} />}
        {query.data?.kind === "observation" && !query.error && <InvoiceFormAttachments references={query.data.value.registration.attachments} origin={{ enterpriseId, requestId: query.data.value.registration.requestId, chargeIds: query.data.value.registration.affectedChargeIds }}
          readOnly disabled={baseLocked} onActivityChange={value => activity("observation", value)} />}
      </>}
      {["request", "correction-request", "register", "match", "corrected-match"].includes(kind) && <Form.List name="lines">{(fields, controls) => <FormSection title={kind === "register" ? "真实票据明细" : kind === "corrected-match" ? "蓝票原完整金额分配" : "费用逐行价税"}>
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}行`}>
          {kind === "register" ? <>{text([item.name, "lineId"], "票面行号")}{text([item.name, "serviceName"], "真实服务名称")}{text([item.name, "unit"], "票面单位")}{text([item.name, "quantity"], "票面数量")}
            {text([item.name, "tax", "category"], "税收分类")}{select([item.name, "tax", "treatment"], "计税属性", { standard: "普通计税", exempt: "免税", external_only: "特殊方式，外部核实" })}
            {text([item.name, "tax", "rate"], "税率小数", false)}{select([item.name, "tax", "rounding"], "实际渠道舍入", { half_up: "四舍五入", half_even: "五成双", up: "向上进位", down: "向下截取" })}
            {fromRedRegistration ? <InvoiceRedRegistrationLine source={redRegistrationReady && !redRegistrationChanged ? redRegistrationQuery.data : undefined}
              line={item.name} disabled={locked} onSelect={value => {
                form.setFieldValue(["lines", item.name, "originalDocumentId"], value.originalDocumentId);
                form.setFieldValue(["lines", item.name, "originalLineId"], value.originalLineId);
                editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
              }} /> : <>{text([item.name, "originalDocumentId"], "红票关联原蓝票记录", colour === "red")}{text([item.name, "originalLineId"], "红票关联原蓝票行", colour === "red")}</>}</>
            : <>{fromStatement ? <>
              <Form.Item name={[item.name, "chargeId"]} label="本账单原费用" rules={[{ required: true }]}><Select disabled={locked} allowClear
                options={(statementReady ? statementQuery.data?.lines ?? [] : []).map(line => ({ value: line.chargeId,
                  label: `${statementQuery.data?.chargeSnapshots.find(row => row.chargeId === line.chargeId)?.name ?? line.chargeId} · 账单归集 CNY ${line.amount}` }))}
                onChange={() => { form.setFieldValue(["lines", item.name, "amounts"], undefined); form.setFieldValue(["lines", item.name, "originalAllocationId"], null);
                  editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true)); }} /></Form.Item>
              <Button disabled={locked || !statementQuery.data?.lines.some(line => line.chargeId === requestLines?.[item.name]?.chargeId)}
                onClick={() => { const chargeId = form.getFieldValue(["lines", item.name, "chargeId"]);
                  if (!statementReady || !session.isCurrent("multimodal") || !statementQuery.data?.lines.some(line => line.chargeId === chargeId)) throw new Error("请从当前原账单选择费用");
                  navigate("invoice-basis", { enterpriseId, recordId: chargeId }); }}>核实本行开票依据</Button>
            </> : reissueBookId ? <Form.Item name={[item.name, "chargeId"]} label="红票关联的原费用" rules={[{ required: true }]}>
              <Select disabled={locked} allowClear options={(reissueReady ? reissueQuery.data?.charges ?? [] : []).map(charge => ({ value: charge.id, label: charge.name }))}
                onChange={() => { form.setFieldValue(["lines", item.name, "amounts"], undefined);
                  editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true)); }} />
            </Form.Item> : fromBlue ? <InvoiceRedRequestLine source={blueReady ? blueQuery.data : undefined} line={item.name} disabled={locked} onSelect={value => {
              form.setFieldValue(["lines", item.name, "chargeId"], value.chargeId);
              form.setFieldValue(["lines", item.name, "originalAllocationId"], value.originalAllocationId);
              form.setFieldValue(["lines", item.name, "amounts"], undefined);
              editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
            }} /> : kind === "match" && query.data?.kind === "book" ? <InvoiceMatchLine enterpriseId={enterpriseId} book={query.data.value.book} document={query.data.value.document}
              originalRequest={matchRequest} allowOtherCharges={hasDiscrepancy && !matchRequest?.reissue}
              line={item.name} disabled={locked} onAmounts={value => {
                form.setFieldValue(["lines", item.name, "amounts"], value); editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
              }} /> : kind === "correction-request" ? <InvoiceCorrectionRequestLine enterpriseId={enterpriseId}
                source={originalReady ? originalQuery.data : undefined} line={item.name} disabled={locked} onSourceChange={() => {
                  form.setFieldValue(["lines", item.name, "amounts"], undefined);
                  editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
                }} /> : kind === "corrected-match" && query.data?.kind === "book" ? <CorrectedInvoiceMatchLine enterpriseId={enterpriseId}
                blue={{ book: query.data.value.book, document: query.data.value.document }} line={item.name} disabled={locked} onAmounts={value => {
                  form.setFieldValue(["lines", item.name, "amounts"], value); editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
                }} /> : <>{["correction-request", "corrected-match"].includes(kind) && text([item.name, "documentLineId"], "原票据行号")}{kind === "request"
              ? <Form.Item name={[item.name, "chargeId"]} label="原已确认费用" rules={[{ required: true }]}><ConfirmedChargeSelect enterpriseId={enterpriseId} direction="receivable" disabled={locked} /></Form.Item>
              : text([item.name, "chargeId"], "原实际费用编号")}</>}
              {!fromBlue && !fromStatement && !reissueBookId && !["match", "correction-request", "corrected-match"].includes(kind) && text([item.name, "originalAllocationId"], "红冲对应原蓝票分配", kind === "request" && colour === "red")}</>}
          {kind === "request" && <InvoiceRequestLineQuota enterpriseId={enterpriseId} line={item.name} disabled={locked} onAmounts={value => {
            form.setFieldValue(["lines", item.name, "amounts"], value); editor.formProps.onValuesChange?.({ lines: form.getFieldValue("lines") }, form.getFieldsValue(true));
          }} />}
          {amounts([item.name])}<Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}
        <Button disabled={locked || fields.length >= (kind === "match" ? 200 : 100)} onClick={() => controls.add()}>增加一行</Button></FormSection>}</Form.List>}
      {kind === "corrected-match" && pairedReds.data?.map((red, index) => <FormSection key={red.book.id} title={`真实红票 ${red.document.identityNumber}`}>
        <Alert type="info" title={`原红票金额 CNY ${red.document.amounts.gross}`} description={red.document.lines.map(line => `${line.lineId}：${line.serviceName}，CNY ${line.amounts.gross}，原蓝票行 ${line.originalLineId}`).join("；")} />
        <Form.List name={["reds", index, "lines"]}>{(fields, controls) => <>
          {fields.map(item => <FormSection key={item.key} title={`红票分配${item.name + 1}`}>
            <CorrectedInvoiceMatchLine enterpriseId={enterpriseId} blue={query.data?.kind === "book" ? { book: query.data.value.book, document: query.data.value.document } : undefined}
              red={{ book: red.book, document: red.document, index }} line={item.name} disabled={locked} onAmounts={value => {
                form.setFieldValue(["reds", index, "lines", item.name, "amounts"], value);
                editor.formProps.onValuesChange?.({ reds: form.getFieldValue("reds") }, form.getFieldsValue(true));
              }} />{amounts([item.name])}
            <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}
          <Button disabled={locked || fields.length >= 200} onClick={() => controls.add()}>增加红票分配</Button>
        </>}</Form.List></FormSection>)}
    </CorePage></Form>;
}
