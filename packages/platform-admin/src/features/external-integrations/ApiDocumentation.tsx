/** 当前宿主接口资料沿原请求／会话读取；只浏览和复制合同，不代发业务请求或取得凭据。 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Alert, Button, Collapse, CopyButton, Input, ListFilterItem, ListSection, RecordFacts, Select, Table } from "../../components/ui";
import { QueryState } from "../../shell";
import { useAdminRuntime } from "../../runtime";
import { canManageExternalIntegrations } from "./client";
import { useExternalText } from "./shared";
import { apiObject, apiStrings, apiText, documentedOperations, operationDocument, readHostApiDocument, resolveApiObject,
  type ApiObject, type DocumentedOperation, type HostApiDocument } from "./api-document";
import styles from "./ExternalIntegrations.module.css";

function JsonDocument({ value, label }: { value: unknown; label: string }) {
  return <pre className={styles.document} tabIndex={0} aria-label={label}>{JSON.stringify(value, null, 2)}</pre>;
}
function useDocumentLabels() {
  const text = useExternalText();
  return {
    audience: (entry: DocumentedOperation) => ({ service: text("服务凭据", "Service credential"), operator: text("管理会话", "Operator session"),
      client: text("客户会话", "Client session"), public: text("公开入口", "Public entry"), protocol_entry: text("协议入口", "Protocol entry"),
      unspecified: text("按接口身份合同", "See identity contract") }[entry.audience] ?? entry.audience),
    state: (entry: DocumentedOperation) => entry.unavailable ? text("宿主标记不可用", "Unavailable on this host")
      : entry.incomplete ? text("文档有缺项", "Incomplete schema") : text("调用时核权", "Authorization required at call time")
  };
}
function OperationDetails({ document, entry, onBack }: { document: HostApiDocument; entry: DocumentedOperation; onBack: () => void }) {
  const text = useExternalText(), labels = useDocumentLabels(), op = entry.operation;
  const material = useMemo(() => operationDocument(document, entry), [document, entry]);
  const parameters = new Map<string, ApiObject>();
  for (const values of [entry.pathItem.parameters, op.parameters]) if (Array.isArray(values)) for (const value of values) {
    const parameter = resolveApiObject(document, value);
    if (parameter) parameters.set(`${apiText(parameter.in)}:${apiText(parameter.name)}`, parameter);
  }
  const body = resolveApiObject(document, op.requestBody), content = apiObject(body?.content);
  const schema = resolveApiObject(document, apiObject(content?.["application/json"])?.schema);
  const required = apiStrings(schema?.required);
  const fields = Object.entries(apiObject(schema?.properties) ?? {}).map(([name, value]) => {
    const field = resolveApiObject(document, value);
    return { name, required: required.includes(name), type: apiText(field?.type) || text("见完整定义", "See full definition"),
      description: apiText(field?.description), definition: value };
  });
  const authority = Object.fromEntries(Object.entries(op).filter(([key]) => key.startsWith("x-")));
  const responses = Object.entries(apiObject(op.responses) ?? {}).map(([status, value]) => ({ status,
    description: apiText(resolveApiObject(document, value)?.description) || text("见响应定义", "See response definition") }));
  const rawMaterial = JSON.stringify(material.document, null, 2);
  return <div className={styles.stack}>
    <div className={styles.actions}><Button onClick={onBack}>{text("返回接口目录", "Back to API directory")}</Button>
      <CopyButton value={rawMaterial} label={text("复制接口合同", "Copy API contract")} iconOnly={false} disabled={material.unresolved.length > 0} /></div>
    <ListSection title={entry.summary}>
      <RecordFacts items={[
        { key: "route", label: text("方法与路径", "Method and path"), wide: true, value: <code className={styles.value}>{entry.id}</code> },
        { key: "identity", label: text("调用身份", "Calling identity"), value: labels.audience(entry) },
        { key: "state", label: text("文档状态", "Document status"), value: labels.state(entry) }
      ]} />
      {apiText(op.description) && <p className={styles.value}>{apiText(op.description)}</p>}
    </ListSection>
    {(entry.unavailable || entry.incomplete) && <Alert type="warning" title={text("此接口尚不能仅凭文档完成接入", "This document is not sufficient to integrate this operation")}
      description={text("先处理宿主不可用或 schema 缺项；调用仍须满足当前部署、身份、Core、对象和字段权限。", "Resolve host availability or schema gaps first; current deployment, identity, Core, object and field checks still apply.")} />}
    {entry.category === "service" && <Alert type="info" title={text("使用独立服务凭据", "Use a separate service credential")}
      description={text("请求携带 Authorization: Bearer <服务令牌> 和 X-Zelo-Tenant。租户标识只用于定位；还须匹配服务范围、负责人当前权限及对象字段。令牌只在创建或轮换时显示一次。", "Send Authorization: Bearer <service token> and X-Zelo-Tenant. The tenant header only locates the tenant; service scope, current owner authority and object fields are still checked. Tokens are shown once at creation or rotation.")} />}
    {parameters.size > 0 && <ListSection title={text("路径、查询与请求头", "Path, query and headers")}><Table rowKey={row => `${row.in}:${row.name}`} pagination={false}
      dataSource={[...parameters.values()]} columns={[
        { title: text("参数", "Parameter"), render: (_, row) => apiText(row.name) },
        { title: text("位置", "Location"), render: (_, row) => apiText(row.in) },
        { title: text("必填", "Required"), render: (_, row) => row.required === true ? text("是", "Yes") : text("否", "No") },
        { title: text("定义", "Definition"), render: (_, row) => <code className={styles.value}>{JSON.stringify(row.schema ?? row.content)}</code> }
      ]} /></ListSection>}
    {fields.length > 0 && <ListSection title={text("JSON 请求字段", "JSON request fields")}><Table rowKey="name" dataSource={fields} pagination={false} columns={[
      { title: text("字段", "Field"), dataIndex: "name" }, { title: text("类型", "Type"), dataIndex: "type" },
      { title: text("必填", "Required"), render: (_, row) => row.required ? text("是", "Yes") : text("否", "No") },
      { title: text("说明与约束", "Description and constraints"), render: (_, row) => <>{row.description && <p className={styles.value}>{row.description}</p>}<code className={styles.value}>{JSON.stringify(row.definition)}</code></> }
    ]} /></ListSection>}
    <ListSection title={text("响应与失败处理", "Responses and recovery")}><p className={styles.note}>{text(
      "保留原操作号、requestId 和原收据引用。超时、取消或 5xx 不证明业务未执行；先在所属业务入口核对原结果，不换键重发。",
      "Keep the original operation ID, requestId and receipt reference. A timeout, cancellation or 5xx does not prove the action did not run; reconcile through the original business entry before any further action.")}</p>
      <Table rowKey="status" dataSource={responses} pagination={false} columns={[
        { title: text("状态码", "Status"), dataIndex: "status" }, { title: text("原合同说明", "Contract description"), dataIndex: "description" }
      ]} /></ListSection>
    {material.unresolved.length > 0 && <Alert type="warning" title={text("引用定义不完整，暂不可复制完整合同", "Unresolved definitions prevent copying a complete contract")}
      description={material.unresolved.join(" · ")} />}
    <Collapse items={[
      { key: "authority", label: text("认证、权限与宿主声明", "Authentication, permissions and host declarations"), children: <JsonDocument label={text("认证和权限定义", "Authentication and permission definitions")} value={{ security: op.security ?? document.security, ...authority }} /> },
      { key: "request", label: text("完整请求定义", "Full request definition"), children: <JsonDocument label={text("请求定义", "Request definition")} value={{ parameters: entry.pathItem.parameters, operationParameters: op.parameters, requestBody: op.requestBody }} /> },
      { key: "response", label: text("完整响应定义", "Full response definition"), children: <JsonDocument label={text("响应定义", "Response definition")} value={op.responses} /> },
      { key: "definitions", label: text("引用定义", "Referenced definitions"), children: <JsonDocument label={text("引用定义正文", "Referenced definition content")} value={material.document.components ?? {}} /> }
    ]} />
  </div>;
}
export function ApiDocumentation() {
  const runtime = useAdminRuntime(), text = useExternalText(), labels = useDocumentLabels(), [search, setSearch] = useSearchParams();
  const [query, setQuery] = useState(""), [category, setCategory] = useState("all"), [method, setMethod] = useState("all");
  const epoch = runtime.currentSessionEpoch();
  const document = useQuery({ queryKey: ["external", epoch, "openapi"], refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const current = () => !active.aborted && runtime.currentSessionEpoch() === epoch && runtime.getSession().sessionVerified
        && canManageExternalIntegrations(runtime.getSession().user);
      if (!current()) throw new DOMException("接口资料请求已失效", "AbortError");
      const result = await runtime.request<unknown>("/openapi.json", { signal: active, responseFormat: "raw-json" });
      if (!current()) throw new DOMException("接口资料响应已失效", "AbortError");
      return readHostApiDocument(result);
    } });
  const entries = useMemo(() => document.data ? documentedOperations(document.data) : [], [document.data]);
  const references = search.getAll("operation"), reference = references[0];
  const selected = references.length === 1 ? entries.find(entry => entry.id === reference) : undefined;
  const select = (id?: string) => {
    const session = runtime.getSession();
    if (runtime.currentSessionEpoch() !== epoch || !session.sessionVerified || !canManageExternalIntegrations(session.user)) return;
    const next = new URLSearchParams(search); if (id) next.set("operation", id); else next.delete("operation"); setSearch(next);
  };
  const normalized = query.trim().toLocaleLowerCase();
  const filtered = entries.filter(entry => (category === "all" || entry.category === category) && (method === "all" || entry.method === method)
    && `${entry.id} ${entry.summary} ${entry.group} ${apiText(entry.operation.operationId)}`.toLocaleLowerCase().includes(normalized));
  return <QueryState loading={document.isPending} error={document.error} onRetry={() => document.refetch({ throwOnError: true })}>
    {document.data && <div className={styles.stack}>
      <p className={styles.note}>{text("来自当前 API 宿主的 OpenAPI 声明。文档可见不授予调用权；请求仍由原身份、部署和业务权限核验。", "OpenAPI declarations from the current API host. Reading documentation does not grant access; identity, deployment and business authorization still apply.")}</p>
      {references.length > 0 ? selected ? <OperationDetails key={selected.id} document={document.data} entry={selected} onBack={() => select()} />
        : <Alert type="warning" title={text("当前文档中找不到该接口", "This operation is not in the current document")}
          action={<Button onClick={() => select()}>{text("返回接口目录", "Back to API directory")}</Button>} />
        : <ListSection title={text("接口目录", "API directory")} controls={<>
          <ListFilterItem kind="search" width="search" label={text("搜索接口", "Search APIs")}><Input aria-label={text("搜索接口", "Search APIs")}
            placeholder={text("名称、路径或操作标识", "Name, path or operation ID")} value={query} onChange={event => setQuery(event.target.value)} allowClear /></ListFilterItem>
          <ListFilterItem label={text("调用身份", "Calling identity")} active={category !== "all"}><Select aria-label={text("调用身份", "Calling identity")} value={category} onChange={setCategory} options={[
            { value: "all", label: text("全部身份", "All identities") }, { value: "service", label: text("服务凭据", "Service credentials") },
            { value: "public", label: text("公开入口", "Public entries") }, { value: "other", label: text("其他身份", "Other identities") }
          ]} /></ListFilterItem>
          <ListFilterItem label={text("HTTP 方法", "HTTP method")} active={method !== "all"}><Select aria-label={text("HTTP 方法", "HTTP method")} value={method} onChange={setMethod}
            options={[{ value: "all", label: text("全部方法", "All methods") }, ...[...new Set(entries.map(entry => entry.method))].map(value => ({ value, label: value }))]} /></ListFilterItem>
        </>}><Table<DocumentedOperation> rowKey="id" dataSource={filtered} pagination={{ defaultPageSize: 20, showSizeChanger: true }}
          refreshing={document.isFetching} onRefresh={() => document.refetch({ throwOnError: true })}
          locale={{ emptyText: category === "service" && !entries.some(entry => entry.category === "service")
            ? text("当前宿主未声明服务凭据接口", "This host declares no service credential endpoints") : text("没有符合条件的接口", "No matching operations") }} columns={[
            { title: text("方法", "Method"), dataIndex: "method" },
            { title: text("接口", "Operation"), render: (_, entry) => <><span>{entry.summary}</span><p className={styles.note}>{entry.path}</p></> },
            { title: text("身份", "Identity"), render: (_, entry) => labels.audience(entry) },
            { title: text("状态", "State"), render: (_, entry) => labels.state(entry) },
            { title: text("操作", "Actions"), render: (_, entry) => <Button type="link" onClick={() => select(entry.id)}>{text("查看合同", "View contract")}</Button> }
          ]} /></ListSection>}
    </div>}
  </QueryState>;
}
