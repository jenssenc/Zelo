/** 企业议价工作台，原报价编辑和审核仍由已登记的订单页面办理。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest,
  useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, FormSection, ListSection, RecordFacts, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { Id } from "../src/contracts";
import { EnterpriseQuoteNegotiationDetail, EnterpriseQuoteNegotiationPage, QuoteNegotiationLookup, QuoteNegotiationReceipt, RecordQuoteNegotiationReply,
  type QuotationNegotiation } from "../src/quote-negotiation/contracts";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  RowAction,
  RowActions,
  shortAt,
  StatusPill,
  TabularText,
} from "./list-ui";
import { EnterpriseEntry, EnterprisePickerList } from "./transport-resources/shared";
import { transportOperationFailure, useMultimodalOriginalOperation } from "./transport-resources/operation";

const home = "quote-negotiations", list = "enterprise-quote-negotiations", detail = "quote-negotiation-detail";
const read = [{ resource: "orders", action: "read" }], write = [{ resource: "orders", action: "manage" }];
const enterprises = [{ resource: "enterprise", action: "read" }];
const destination = (pageId: string, params?: Record<string, string>) => ({ coreId: "multimodal", pageId, ...(params ? { params } : {}) });
const showDate = (at: string) => new Date(at).toLocaleString();
const api = (id: string) => `/enterprises/${id}/quote-negotiations`;
function useNavigation() {
  const host = useCorePageHost();
  return { params: host.params ?? {}, canReply: host.canAccess("multimodal", write), navigate(pageId: string, params: Record<string, string>) {
    const target = host.pages.get(corePageKey("multimodal", pageId));
    if (!target || !host.canAccess("multimodal", target.definition.permissions)) throw new Error("当前原办理入口不可用");
    host.navigate(resolveCorePageLocation(host.pages, destination(pageId, params)));
  } };
}
function NegotiationHome() {
  const { navigate } = useNavigation();
  return <EnterpriseEntry pageId="enterprise-quote-negotiations" render={id => <NegotiationList direct={id} />}>
    <CorePage title="报价议价"><EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate(list, { enterpriseId: row.id })}>查看议价</RowAction>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(list, { enterpriseId: row.id }))}>查看议价</NativeButton>}
  /></CorePage>
  </EnterpriseEntry>;
}
function NegotiationList({ direct }: { direct?: string }) {
  const { request, queryKey } = useCoreRequest(), { params, navigate } = useNavigation(), { data } = useCoreSession();
  const enterpriseId = Id.parse(direct ?? params.enterpriseId), tenantId = data?.tenantId;
  return <EnterpriseNegotiations key={JSON.stringify([queryKey, enterpriseId, tenantId])} {...{ enterpriseId, tenantId, request, queryKey, navigate }} />;
}
function EnterpriseNegotiations({ enterpriseId, tenantId, request, queryKey, navigate }: { enterpriseId: string; tenantId?: string;
  request: ReturnType<typeof useCoreRequest>["request"]; queryKey: ReturnType<typeof useCoreRequest>["queryKey"]; navigate: ReturnType<typeof useNavigation>["navigate"] }) {
  const [offset, setOffset] = useState(0), limit = 20;
  const query = useQuery({ queryKey: [...queryKey, "negotiations", enterpriseId, offset], enabled: Boolean(tenantId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = EnterpriseQuoteNegotiationPage.parse(await request(api(enterpriseId), { signal, params: { offset, limit } }));
    if (result.enterpriseId !== enterpriseId || result.tenantId !== tenantId || result.rows.some(row => row.enterpriseId !== enterpriseId || row.tenantId !== tenantId))
      throw new Error("议价列表与原企业不符");
    return result;
  } });
  const rows = !query.isFetching && !query.error ? query.data?.rows : undefined;
  const cardView: ListCard<QuotationNegotiation> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => `第 ${row.quote.version} 版报价议价`,
    subtitle: row => shortAt(row.requestedAt),
    status: row => <>
      <StatusPill tone={row.reply ? "success" : "warning"}>{row.reply ? "已答复" : "待答复"}</StatusPill>
      <CardBadge>v{row.quote.version}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={MessageSquare}>{row.request}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="提交时间" value={shortAt(row.requestedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="货主诉求详情">
        <CardFacts items={[
          { label: "报价版本", value: `第 ${row.quote.version} 版` },
          { label: "状态", value: row.reply ? "已答复" : "待答复" },
          { label: "提交时间", value: shortAt(row.requestedAt) },
          { label: "货主诉求", value: row.request },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(detail, { enterpriseId, negotiationId: row.id }))}>查看详情</NativeButton>
    ),
  };
  return <CorePage title="企业报价议价"><QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {rows && <ListSection title="货主诉求" extra={<><Button disabled={offset === 0} onClick={() => setOffset(offset - limit)}>上一页</Button>
      <Button disabled={!query.data?.hasMore} onClick={() => setOffset(offset + limit)}>下一页</Button></>}>
      <Table<QuotationNegotiation> rowKey="id" dataSource={rows} pagination={false} caption="报价议价" cardView={cardView} columns={[
        { title: "报价版本", key: "quote", ...columnRole.compact(96), render: (_, row) => <TabularText>{`第 ${row.quote.version} 版`}</TabularText> },
        { title: "货主诉求", dataIndex: "request", ...columnRole.primary(260), ellipsis: true },
        { title: "提交时间", dataIndex: "requestedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "状态", key: "state", ...columnRole.status(96), render: (_, row) => <StatusPill tone={row.reply ? "success" : "warning"}>{row.reply ? "已答复" : "待答复"}</StatusPill> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate(detail, { enterpriseId, negotiationId: row.id })}>查看详情</RowAction></RowActions> },
      ]} />
    </ListSection>}
  </QueryState></CorePage>;
}

function NegotiationDetail() {
  const { params } = useNavigation(), { queryKey } = useCoreRequest();
  return <NegotiationReply key={JSON.stringify([queryKey, params])} />;
}
type Reply = { reply: string; mode?: "reply" | "draft" };
function NegotiationReply() {
  const { params, canReply } = useNavigation(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const enterpriseId = Id.parse(params.enterpriseId), id = Id.parse(params.negotiationId), tenantId = session.data?.tenantId, path = `${api(enterpriseId)}/${id}`;
  const [form] = Form.useForm<Reply>(), [reviewedDraft, setReviewedDraft] = useState<string>();
  const mode = Form.useWatch("mode", form);
  const operation = useMultimodalOriginalOperation<QuoteNegotiationReceipt>({ module: "quote-negotiation", receipt(input) {
    const receipt = QuoteNegotiationReceipt.parse(input);
    if (receipt.action !== "respond" || receipt.revision !== 2) throw new Error("返回结果不是原销售答复");
    return receipt;
  }, lookup: input => QuoteNegotiationLookup.parse(input), identity: receipt => ({ id: receipt.negotiationId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
  recovery: { lookup: (read, op) => read(`${path}/operations/${op}`) } }, id, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "negotiation", enterpriseId, id], enabled: Boolean(tenantId), refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const view = EnterpriseQuoteNegotiationDetail.parse(await request(path, { signal }));
      if (view.value.id !== id || view.value.enterpriseId !== enterpriseId || view.value.tenantId !== tenantId) throw new Error("议价与原企业不一致");
      return view;
    } });
  const current = !query.isFetching && !query.error && session.isCurrent("multimodal") ? query.data : undefined;
  const disabled = !canReply || !current?.canReply || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt)
    || mode === "draft" && (!current.draft || JSON.stringify(current.draft) !== reviewedDraft);
  const editor = useCoreForm({ form, permissions: write, disabled, onSave: async input => {
    if (disabled || !current || !session.isCurrent("multimodal")) throw new Error("请重读当前议价和修订草稿");
    return operation.execute(`${path}/respond`, RecordQuoteNegotiationReply.parse({ operationId: crypto.randomUUID(), expectedRevision: current.value.revision,
      reply: input.reply, draft: input.mode === "draft" ? current.draft : null }));
  } });
  const actions: CoreAdminPageAction<Reply>[] = [{ id: "back", kind: "navigate", label: "返回企业议价", slot: "navigation", to: destination(list, { enterpriseId }) }];
  if (current) {
    actions.push({ id: "quote", kind: "navigate", label: "打开原正式报价", to: destination("orders-detail", { enterpriseId, kind: "quote", recordId: current.value.quote.id }) });
    if (canReply && current.latest && !operation.unknown) actions.push({ id: "edit", kind: "navigate", label: current.draft ? "打开当前修订草稿" : "创建报价修订",
      permissions: write, disabled: editor.dirty || editor.busy, to: destination("orders-quote-edit", { enterpriseId, inquiryId: current.value.inquiryId,
        quoteId: current.latest.id, mode: current.draft ? "edit" : "successor" }) });
  }
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原答复结果", disabled: operation.busy, execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取已保存的答复", execute: async () => {
    await query.refetch({ throwOnError: true }); form.resetFields(); editor.markClean(); operation.prepareNext();
  } });
  else if (current?.canReply && canReply) actions.push({ id: "reply", kind: "save", label: "记录销售答复", emphasis: "primary", form,
    permissions: write, disabled, onSave: editor.submit });

  return <Form form={form} layout="vertical" initialValues={{ mode: "reply" }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Reply> title="办理报价议价" actions={actions}>
      {operation.unknown && <Alert type="warning" title="答复结果待核对" description="请按原操作号核对后再继续。" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="本次答复未能确认" description={transportOperationFailure(operation.failure || editor.error)} />}
      {operation.receipt && <Alert type="success" title="销售答复已记录" />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {current && <><FormSection title="原正式报价与货主诉求"><RecordFacts items={[
          { key: "quote", label: "原报价版本", value: `第 ${current.value.quote.version} 版` },
          { key: "requested", label: "提交时间", value: showDate(current.value.requestedAt) },
          { key: "request", label: "货主诉求", value: current.value.request },
          ...(current.value.reply ? [{ key: "saved-reply", label: "销售答复", value: current.value.reply.text },
            { key: "saved-at", label: "答复时间", value: showDate(current.value.reply.recordedAt) }, ...(current.value.reply.draft
              ? [{ key: "linked", label: "已关联草稿", value: `第 ${current.value.reply.draft.version} 版 · 修订 ${current.value.reply.draft.revision}` }] : [])] : []),
        ]} /></FormSection>
        {canReply && current.canReply && !operation.receipt && <FormSection title="销售答复">
          <Form.Item name="mode" label="本次处理"><Select disabled={operation.busy || operation.unknown} onChange={value => setReviewedDraft(value === "draft" && current.draft ? JSON.stringify(current.draft) : undefined)}
            options={[{ value: "reply", label: "仅答复" }, ...(current.draft ? [{ value: "draft", label: `关联第 ${current.draft.version} 版草稿（修订 ${current.draft.revision}）` }] : [])]} /></Form.Item>
          {mode === "draft" && (!current.draft || JSON.stringify(current.draft) !== reviewedDraft) && <Alert type="warning" title="修订草稿已变化，请重新选择" />}
          <Form.Item name="reply" label="向货主说明答复和调整依据" rules={[{ required: true, whitespace: true }]}><Input.TextArea rows={4} maxLength={2000} disabled={operation.busy || operation.unknown} /></Form.Item>
        </FormSection>}</>}
      </QueryState>
    </CorePage>
  </Form>;
}

export function quoteNegotiationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: home, path: "/quote-negotiations", title: "报价议价", menu: {}, permissions: [...read, ...enterprises], component: NegotiationHome },
    { id: list, path: "/quote-negotiations/:enterpriseId", title: "企业报价议价", parent: home, permissions: read, component: NegotiationList },
    { id: detail, path: "/quote-negotiations/:enterpriseId/:negotiationId", title: "办理报价议价", parent: list, permissions: read, component: NegotiationDetail }];
}
export function quoteNegotiationEnterpriseAction(enterpriseId: string): CoreAdminPageAction<unknown> {
  return { id: "quote-negotiations", kind: "navigate", label: "报价议价", permissions: read, to: destination(list, { enterpriseId }) };
}
