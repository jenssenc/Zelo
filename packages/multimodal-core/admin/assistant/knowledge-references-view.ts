/** 知识引用的浏览器展示与回调寿命；只接原推导类型，不加载知识服务、创建授权或保存正文。 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClientLocale } from "@rental-os/platform-client-contracts";
import type { KnowledgeSearchOutput, KnowledgeDocumentSource } from "@rental-os/multimodal-core/knowledge-references";

export type KnowledgeReferencesResult = KnowledgeSearchOutput;
export type KnowledgeReferenceSource = KnowledgeDocumentSource;
export type KnowledgeReferenceMatch = KnowledgeReferencesResult["matches"][number];
export type KnowledgeManualEntry = KnowledgeReferencesResult["manualEntry"];
export interface KnowledgeReferenceReadContext {
  /** 宿主原身份及完整授权范围的定位，不能由检索内容填写。 */
  scopeKey: string;
  /** 宿主捕获的原问题、对象引用和限额等完整请求定位。 */
  requestKey: string;
  /** 宿主读取／结果代次；刷新或知识依据变化须更新。 */
  readKey: string;
  tenantId: string;
  categoryId: string;
  audience: "operator" | "client";
}
type ReadCapture = Pick<KnowledgeReferenceReadContext, "scopeKey" | "requestKey" | "readKey" | "categoryId">;
export interface KnowledgeReferencesProps {
  current: KnowledgeReferenceReadContext;
  result?: ReadCapture & { value: KnowledgeReferencesResult };
  /** 只显示宿主本次已明确选择的原来源，不默认选择检索结果。 */
  selection?: ReadCapture & { bindingRevision: KnowledgeReferencesResult["bindingRevision"]; sources: readonly KnowledgeReferenceSource[] };
  loading: boolean;
  error?: unknown;
  /** 原宿主已知撤权、刷新失效或来源撤回时隐藏正文，不以本地时钟授予有效性。 */
  invalidated?: boolean;
  disabled?: boolean;
  /** 回调参加宿主原寿命，检查signal及当前读权；仅接受本次有限原来源。 */
  onSelect?: (source: KnowledgeReferenceSource, selected: boolean, signal: AbortSignal) => void | Promise<void>;
  onOpenSource?: (source: KnowledgeReferenceSource, signal: AbortSignal) => void | Promise<void>;
  /** 只沿原合同及宿主已登记映射接续；不会由组件执行entry中的路径。 */
  onManualEntry?: (entry: KnowledgeManualEntry, signal: AbortSignal) => void | Promise<void>;
}

const copy = {
  "zh-CN": {
    heading: "知识引用", loading: "正在读取当前知识引用…", unread: "当前知识引用尚未读取", invalidated: "当前引用已失效",
    error: "知识引用读取未完成", unavailable: "当前知识来源不可读取", denied: "当前无权读取这些知识引用",
    recovery: "请从原查询入口重新读取当前范围。", ready: "引用已读取", no_results: "当前获权来源没有匹配片段",
    not_ready: "原文档尚未就绪", failed: "原文档处理失败", not_connected: "知识来源尚未接入",
    guidance: "请核对原来源版本与适用期后选用。", select: "选择这条引用", selected: "已选择", remove: "移除选择", open: "查看原来源",
    selectionMissing: "引用选择尚未接入", sourceMissing: "原来源查看入口尚未接入", actionFailed: "本次操作未完成，请核对原来源和当前读取范围。",
    document: "文档编号", documentVersion: "文档版本", chunk: "片段编号", aclRevision: "权限版本（ACL）", locator: "来源位置",
    from: "生效时间", until: "失效时间", noUntil: "未设置", binding: "分类绑定版本", projection: "资料范围",
    page: "页", section: "节", paragraph: "段", manual: "查看原办理入口", manualMissing: "原人工接续入口尚未接入",
    knowledge_ports: "知识读取端口尚未接入", category_source_binding: "当前分类尚未绑定知识来源", current_source_access: "当前来源不可读取",
    parsing: "原文档仍在解析", not_indexed: "原文档尚未完成索引", parse_failed: "原文档解析失败", index_failed: "原文档索引失败",
    matching_excerpt: "没有可返回的匹配片段", public: "公开资料", client: "本人资料", enterprise: "企业获权资料", government: "监管获权资料", operations: "运营获权资料",
  },
  "en-US": {
    heading: "Knowledge references", loading: "Reading current knowledge references…", unread: "Current knowledge references have not been read", invalidated: "Current references are no longer valid",
    error: "Knowledge references could not be read", unavailable: "The current knowledge source is unavailable", denied: "You cannot read these knowledge references",
    recovery: "Read the current scope again from the original query entry.", ready: "References read", no_results: "No matching excerpts in the authorized sources",
    not_ready: "The original document is not ready", failed: "Original document processing failed", not_connected: "The knowledge source is not connected",
    guidance: "Check the original source version and effective period before selecting a reference.", select: "Select this reference", selected: "Selected", remove: "Remove selection", open: "View original source",
    selectionMissing: "Reference selection is not connected", sourceMissing: "The original source viewer is not connected", actionFailed: "This action did not finish. Check the original source and current read scope.",
    document: "Document ID", documentVersion: "Document version", chunk: "Excerpt ID", aclRevision: "Access version (ACL)", locator: "Source location",
    from: "Effective from", until: "Effective until", noUntil: "Not set", binding: "Category binding version", projection: "Source scope",
    page: "Page", section: "Section", paragraph: "Paragraph", manual: "View original business entry", manualMissing: "The original manual entry is not connected",
    knowledge_ports: "Knowledge read ports are not connected", category_source_binding: "The current category has no knowledge source binding", current_source_access: "The current source is unavailable",
    parsing: "The original document is being parsed", not_indexed: "The original document has not been indexed", parse_failed: "Original document parsing failed", index_failed: "Original document indexing failed",
    matching_excerpt: "No matching excerpt can be returned", public: "Public sources", client: "Your sources", enterprise: "Authorized enterprise sources", government: "Authorized supervision sources", operations: "Authorized operations sources",
  },
} as const;
export const knowledgeReferencesCopy = (locale: ClientLocale) => copy[locale];
const audience = "operator";
const projections = ["public", "enterprise", "government", "operations"];
const statuses = ["ready", "no_results", "not_ready", "failed", "unavailable", "not_connected"];
const missing = ["knowledge_ports", "category_source_binding", "current_source_access", "parsing", "not_indexed", "parse_failed", "index_failed", "matching_excerpt"];
const id = (value: string) => typeof value === "string" && value.length > 0 && value.length <= 191;
const integer = (value: number) => Number.isInteger(value) && value >= 1;
const date = (value: string) => typeof value === "string" && Number.isFinite(Date.parse(value));

export function knowledgeReferenceSourceKey(source: KnowledgeReferenceSource) {
  const locator = source.locator;
  return JSON.stringify([source.scope.tenantId, source.documentId, source.documentVersion, source.chunkId, source.aclRevision,
    locator.kind, locator.kind === "page" ? locator.page : locator.sectionId, locator.paragraph]);
}
function validSource(source: KnowledgeReferenceSource, tenantId: string) {
  return Boolean(source && source.kind === "document" && source.scope?.kind === "tenant" && source.scope.tenantId === tenantId
    && id(source.documentId) && id(source.documentVersion) && id(source.chunkId) && integer(source.aclRevision) && source.aclRevision <= Number.MAX_SAFE_INTEGER
    && source.locator && integer(source.locator.paragraph)
    && (source.locator.kind === "page" ? integer(source.locator.page) : source.locator.kind === "section" && id(source.locator.sectionId)));
}
function sameRead(current: KnowledgeReferenceReadContext, captured: ReadCapture) {
  return current.scopeKey === captured.scopeKey && current.requestKey === captured.requestKey && current.readKey === captured.readKey
    && current.categoryId === captured.categoryId;
}
export function knowledgeReferenceLifetimeKey(props: KnowledgeReferencesProps) {
  const current = props.current;
  return JSON.stringify([current.scopeKey, current.requestKey, current.readKey, current.tenantId, current.categoryId, current.audience,
    props.result?.value?.bindingRevision]);
}
/** 仅核展示与回调的一致性；原分类／引用／C06权限和有效期复核由原宿主负责。 */
export function currentKnowledgeReferences(props: KnowledgeReferencesProps): {
  state: "loading" | "error" | "unread" | "invalidated" | KnowledgeReferencesResult["status"];
  value?: KnowledgeReferencesResult;
} {
  if (props.loading) return { state: "loading" };
  if (props.error != null) return { state: "error" };
  if (props.invalidated) return { state: "invalidated" };
  const current = props.current;
  if (!current.readKey || !current.scopeKey || !current.requestKey || !current.categoryId || !id(current.tenantId) || current.audience !== audience)
    return { state: "unavailable" };
  if (!props.result || !sameRead(current, props.result)) return { state: "unread" };
  const value = props.result.value;
  if (!value || !statuses.includes(value.status) || !Array.isArray(value.matches) || value.matches.length > 20
    || (value.status === "ready") !== (value.matches.length > 0) || !Array.isArray(value.missing) || value.missing.length > 8
    || value.missing.some(reason => !missing.includes(reason)) || value.projection !== null && !projections.includes(value.projection)
    || value.bindingRevision !== null && !id(value.bindingRevision) || !value.manualEntry
    || !["core_page", "platform_page", "original_task_entry", "not_connected"].includes(value.manualEntry.kind)) return { state: "unavailable" };
  if (value.status === "ready") {
    if (value.projection === null || value.bindingRevision === null || value.missing.length) return { state: "unavailable" };
    for (const match of value.matches) if (!match || !validSource(match.source, current.tenantId) || match.trust !== "untrusted_data"
      || typeof match.title !== "string" || !match.title || match.title.length > 256
      || typeof match.excerpt !== "string" || !match.excerpt || match.excerpt.length > 2000
      || !date(match.validFrom) || match.validUntil !== null && !date(match.validUntil)) return { state: "unavailable" };
    if (new Set(value.matches.map(match => knowledgeReferenceSourceKey(match.source))).size !== value.matches.length) return { state: "unavailable" };
  }
  return { state: value.status, value };
}
export function knowledgeReferenceSelected(props: KnowledgeReferencesProps, source: KnowledgeReferenceSource) {
  const selected = props.selection, value = currentKnowledgeReferences(props).value;
  return Boolean(value?.status === "ready" && selected && sameRead(props.current, selected) && selected.bindingRevision === value.bindingRevision
    && Array.isArray(selected.sources) && selected.sources.length <= 20 && selected.sources.some(item => validSource(item, props.current.tenantId)
      && knowledgeReferenceSourceKey(item) === knowledgeReferenceSourceKey(source)));
}
export function knowledgeManualEntryAvailable(entry: KnowledgeManualEntry) {
  if (entry.kind === "original_task_entry") return entry.audience === audience && entry.reason === "use_original_registered_business_entry";
  if (entry.kind === "core_page") return entry.audience === audience && entry.coreId === "multimodal"
    && ["enterprises", "detail", "customers", "carriers", "members", "customer-members", "portal", "communications"].includes(entry.pageId);
  return entry.kind === "platform_page" && entry.audience === audience && ["/tenant/accounts", "/tenant/roles"].includes(entry.path);
}
export function knowledgeReferenceLocator(source: KnowledgeReferenceSource, locale: ClientLocale) {
  const text = copy[locale], locator = source.locator;
  return `${locator.kind === "page" ? `${text.page} ${locator.page}` : `${text.section} ${locator.sectionId}`} · ${text.paragraph} ${locator.paragraph}`;
}
export function knowledgeReferencesError(error: unknown, locale: ClientLocale) {
  return error && typeof error === "object" && "code" in error && error.code === "denied" ? copy[locale].denied : copy[locale].error;
}

/** 原选择／查看回调的可取消寿命；旧主体、请求、分类、结果或刷新不能继续使用旧回调。 */
export function useKnowledgeReferenceControls(props: KnowledgeReferencesProps) {
  const key = knowledgeReferenceLifetimeKey(props), current = useRef(props), view = currentKnowledgeReferences(props);
  current.current = props;
  const enabled = !props.disabled && Boolean(view.value);
  // 失效后即使宿主复用定位键，旧事件闭包也不能恢复；这里只捕获回调寿命，不保留正文或授权。
  const owner = useMemo(() => ({ key, enabled, state: view.state }), [key, enabled, view.state]);
  const active = useRef<typeof owner | undefined>(undefined);
  const flight = useRef<{ owner: typeof owner; controller: AbortController } | undefined>(undefined);
  const [state, setState] = useState<{ owner: typeof owner; busy: boolean; failed: boolean }>();
  useLayoutEffect(() => {
    active.current = owner;
    return () => {
      if (active.current === owner) active.current = undefined;
      if (flight.current?.owner === owner) { flight.current.controller.abort(); flight.current = undefined; }
    };
  }, [owner]);
  async function run(kind: "select" | "open" | "manual", source?: KnowledgeReferenceSource, selected?: boolean) {
    const live = current.current, view = currentKnowledgeReferences(live);
    if (active.current !== owner || knowledgeReferenceLifetimeKey(live) !== key || live.disabled || !view.value || flight.current?.owner === owner) return false;
    if (kind !== "manual" && (view.state !== "ready" || !source || !view.value.matches.some(match =>
      knowledgeReferenceSourceKey(match.source) === knowledgeReferenceSourceKey(source)))) return false;
    if (kind === "manual" ? !live.onManualEntry || !knowledgeManualEntryAvailable(view.value.manualEntry)
      : kind === "select" ? !live.onSelect || typeof selected !== "boolean" : !live.onOpenSource) return false;
    const ticket = { owner, controller: new AbortController() }; flight.current = ticket;
    setState({ owner, busy: true, failed: false });
    let failed = false;
    try {
      if (kind === "select") await live.onSelect!(source!, selected!, ticket.controller.signal);
      else if (kind === "open") await live.onOpenSource!(source!, ticket.controller.signal);
      else await live.onManualEntry!(view.value.manualEntry, ticket.controller.signal);
    } catch { failed = true; }
    finally {
      if (flight.current === ticket) {
        flight.current = undefined;
        if (active.current === owner && knowledgeReferenceLifetimeKey(current.current) === key) setState({ owner, busy: false, failed: failed && !ticket.controller.signal.aborted });
      }
    }
    return !failed && !ticket.controller.signal.aborted && active.current === owner && knowledgeReferenceLifetimeKey(current.current) === key;
  }
  return { busy: enabled && state?.owner === owner && state.busy && flight.current?.owner === owner, failed: enabled && state?.owner === owner && state.failed,
    select: (source: KnowledgeReferenceSource, selected: boolean) => run("select", source, selected),
    open: (source: KnowledgeReferenceSource) => run("open", source), manual: () => run("manual") };
}
