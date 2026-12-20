/** 公共详情、版本和确认表单；所有动作携原版本，未知结果锁定原操作核对。 */
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import { parseClientRichText, type ClientRichTextNode } from "@rental-os/platform-contracts/rich-text";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { ChangeCooperation, ContentDecision, ModeratePortalComment, PortalCategory, PortalCooperationProgress, PortalPage, PortalRecord, ResolvePortalReport, SavePortalCategory, type PortalCooperation } from "../../src/portal/contracts";
import { bool, choose, field, lines, MediaFields, number, timestamp } from "./fields";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import type { DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { audienceName, cooperationNames, decisions, destination, kinds, options, permit, PortalOperationState, recordTitle, states, usePortalNavigation, usePortalOperation } from "./shared";

const portalTone = (state: string): DataTableStatusTone => {
  if (["approved", "published", "accepted", "completed", "resolved"].includes(state)) return "success";
  if (["in_review", "pending", "reviewing", "needs_materials"].includes(state)) return "warning";
  if (["rejected", "withdrawn", "deleted", "archived"].includes(state)) return "error";
  return "neutral";
};

type Values = Record<string, unknown>;
function facts(value: Record<string, unknown>) {
  return Object.entries(value).map(([label, text]) => {
    const displayed = text == null || text === "" ? "—" : String(text);
    return { key: label, label, value: displayed, wide: displayed.length > 36 };
  });
}

function contentFacts(data: import("../../src/portal/contracts").PortalContent["data"]) {
  switch (data.kind) {
    case "enterprise": return { 企业编号: data.enterpriseId };
    case "service": return { 企业编号: data.enterpriseId, 服务类型: ({ transport: "运输", storage: "仓储", insurance: "保险", tracking: "跟踪", consulting: "咨询", customs: "报关", handling: "装卸", other: "其他" })[data.serviceType],
      服务区域: data.regions, 适用货物: data.cargo, 服务流程: data.process, 交付条件: data.deliveryConditions };
    case "opportunity": return { 合作方向: cooperationNames[data.cooperationType], 地区: data.region, 合作条件: data.requirements, 申请截止: shortAt(data.deadline), 受理部门: data.department };
    case "download": return { 系统: data.operatingSystem === "ios" ? "iOS" : "Android", 发布版本: data.releaseVersion, 系统要求: data.systemRequirements, 更新说明: data.changeNotes, 安装说明: data.instructions, 下载目标编号: data.targetId };
    case "external_link": return { 提供方: data.provider, 链接目标编号: data.targetId };
    default: return {};
  }
}
// 沿用官网正文节点白名单，预览不跳转外链，也不挂载可编辑工具栏。
function ArticleBody({ body }: { body: string }) {
  const nodes = parseClientRichText(body);
  const render = (items: ClientRichTextNode[]): ReactNode => items.map((node, index) =>
    node.type === "text" ? node.text : createElement(node.name === "a" ? "span" : node.name,
      { key: index }, node.name === "hr" || node.name === "br" ? undefined : render(node.children)));
  return <article>{nodes ? render(nodes) : body.split("\n").map((line, index) => <p key={index}>{line}</p>)}</article>;
}

function PortalFacts({ record, historical = false }: { record: PortalRecord; historical?: boolean }) {
  return <RecordDetailStack>
    {record.kind === "content" && <><ListSection title="发布信息"><RecordFacts items={facts({
      内容类型: kinds[record.data.kind], 可见范围: audienceName(record), 发布主体: record.enterpriseId ? "物流企业" : "平台",
      计划发布: shortAt(record.publishAt), 实际发布: shortAt(record.publishedAt, "—"), 到期时间: shortAt(record.expiresAt, "未设置"),
      发布版本: record.publishedRevision, 优先级: record.priority, 评论: record.commentsEnabled ? "开放" : "关闭",
      摘要: record.summary, 修订说明: record.changeReason, 审核意见: record.reviewNote
    })} /></ListSection>
      <ListSection title="内容来源"><RecordFacts items={facts({ 来源: record.sourceName, 来源时间: shortAt(record.sourceObservedAt),
        来源依据: record.sourceReference, 转载许可: record.licenseEvidence })} /></ListSection>
      <ListSection title="正文"><ArticleBody body={record.body} /></ListSection>
      {record.media.length > 0 && <ListSection title="媒体文件"><Table dataSource={record.media} rowKey={row => `${row.fileId}:${row.version}`} pagination={false} columns={[
        { title: "说明", dataIndex: "caption", ...columnRole.primary(200) },
        { title: "类型", dataIndex: "kind", render: (kind: string) => ({ image: "图片", video: "视频", chart: "图表", document: "文档" } as Record<string, string>)[kind], ...columnRole.compact(92) },
        { title: "文件", dataIndex: "fileId", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
        { title: "原版本", dataIndex: "version", ...columnRole.compact(84), render: value => <TabularText>{`v${value}`}</TabularText> }
      ]} /></ListSection>}
      {record.data.kind !== "news" && record.data.kind !== "announcement" &&
      <ListSection title={kinds[record.data.kind]}><RecordFacts items={facts(contentFacts(record.data))} />
        {"contact" in record.data && <RecordFacts items={facts({ "联系人": record.data.contact.name, "电话": record.data.contact.phone, "邮箱": record.data.contact.email, "地址": record.data.contact.address, "公开授权": record.data.contact.publicationConsent })} />}
        {record.data.kind === "enterprise" && <RecordFacts items={facts({ "服务方式": record.data.serviceModes.map(mode => ({road:"公路", rail:"铁路", water:"水运", air:"航空", storage:"仓储", consulting:"咨询", technology:"技术"})[mode]).join("、"), "地区": record.data.regions.join("、") })} />}
        {(record.data.kind === "service" || record.data.kind === "opportunity") && <RecordFacts items={facts({ "材料": record.data.materials.join("、") })} />}
        {record.data.kind === "service" && <RecordFacts items={facts({ "价格": record.data.price.kind === "inquiry" ? "询价" : `${record.data.price.ruleId} / 版本 ${record.data.price.revision}` })} />}
        {record.data.kind === "download" && <RecordFacts items={facts({ "应用权限": record.data.permissions.map(p => `${p.name}：${p.purpose}`).join("；") })} />}
      </ListSection>}</>}
    {record.kind === "comment" && <RecordFacts items={facts({ "文章": record.contentId, "文章原版本": record.contentRevision, "回复对象": record.parentId, "评论": record.body, "审核意见": record.moderationNote })} />}
    {record.kind === "report" && <RecordFacts items={facts({ "文章": record.contentId, "评论": record.commentId, "举报原因": record.reason, "处理结果": record.resolution })} />}
    {record.kind === "cooperation" && <CooperationFacts value={record} historical={historical} />}
    <ListSection title="版本信息"><RecordFacts items={facts({ 资料版本: record.revision, 创建时间: shortAt(record.createdAt), 更新时间: shortAt(record.updatedAt), 资料编号: record.id })} /></ListSection>
  </RecordDetailStack>;
}
function CooperationFacts({ value, historical }: { value: PortalCooperation; historical: boolean }) {
  const { request, queryKey } = useCoreRequest();
  const progress = useQuery({ enabled: !historical, queryKey: [...queryKey, "portal-progress", value.id, value.revision], queryFn: async ({ signal }) => PortalCooperationProgress.parse(await request(`/portal/cooperation/${value.id}/progress`, { signal })) });
  return <>{!historical && <ListSection title="当前实施汇总"><QueryState loading={progress.isPending} error={progress.error} onRetry={() => progress.refetch({ throwOnError: true })}>{progress.data && <RecordFacts items={facts({ "计划事项": progress.data.planned, "已完成": progress.data.completed, "逾期未完": progress.data.overdue, "待解决反馈": progress.data.unresolved, "汇总时间": progress.data.observedAt, "汇总当前版本": progress.data.revision })} />}</QueryState></ListSection>}
    <ListSection title="申请及补件"><RecordFacts items={facts({ "申请企业": value.companyName, "合作机会": value.opportunitySnapshot.title, "机会原版本": value.opportunity.revision,
    "合作方向": cooperationNames[value.opportunitySnapshot.cooperationType] ?? value.opportunitySnapshot.cooperationType, "申请截止": shortAt(value.opportunitySnapshot.deadline), "受理部门": value.opportunitySnapshot.department, "原机会对接人": value.opportunitySnapshot.contact.name, "原对接电话": value.opportunitySnapshot.contact.phone,
    "公司背景": value.background, "合作需求": value.needs, "合作方案": value.proposal, "联系人": value.contact.name, "电话": value.contact.phone, "邮箱": value.contact.email, "地址": value.contact.address,
    "要求补件": value.requestedMaterials.join("、"), "审核意见": value.reviewNote })} />
    {value.materials.map((material, index) => <FormSection key={index} title={material.name}><p>{material.description}</p>{material.files.map(file => <p key={`${file.fileId}:${file.version}`}>{file.caption} · {file.fileId} · {file.version}</p>)}</FormSection>)}</ListSection>
    <ListSection title="面谈记录">{value.interviews.map(item => <RecordFacts key={item.id} items={facts({ "时间": item.scheduledAt, "参与人": item.participants.join("、"), "纪要": item.minutes, "下一步": item.nextSteps })} />)}</ListSection>
    {value.agreement && <ListSection title="合作协议"><RecordFacts items={facts({ "状态": value.agreement.state === "signed" ? "已登记签署" : "协议草稿", "各方": value.agreement.parties.join("、"), "责任": value.agreement.responsibilities,
      "收益分配": value.agreement.benefits, "服务标准": value.agreement.standards, "有效期": `${value.agreement.validFrom} — ${value.agreement.validUntil}`, "签署时间": value.agreement.signedAt, "签署依据": value.agreement.evidenceNote })} /></ListSection>}
    <ListSection title="实施与培训">{value.tasks.map(task => <RecordFacts key={task.id} items={facts({ "任务编号": task.id, "任务": task.title, "责任方": task.responsibleParty === "applicant" ? "申请方" : "运营方", "负责人": task.ownerName, "截止": shortAt(task.dueAt),
      "资源": task.resources, "培训": task.training, "进度": ({pending: "待执行", working: "进行中", completed: "已完成"})[task.state], "交付依据": task.completionEvidence, "延期原因": task.delayReason })} />)}</ListSection>
    <ListSection title="反馈">{value.feedback.map(item => <RecordFacts key={item.id} items={facts({ "反馈编号": item.id, "反馈": item.text, "回复": item.reply, "已解决": item.resolved ? "是" : "否" })} />)}</ListSection>
    <ListSection title="办理记录"><Table dataSource={value.entries} rowKey="revision" pagination={false} columns={[
      { title: "版本", dataIndex: "revision", ...columnRole.compact(76), render: value => <TabularText>{`v${value}`}</TabularText> },
      { title: "动作", dataIndex: "action", render: (name: string) => stepNames[name] ?? "其他操作", ...columnRole.compact(112) },
      { title: "说明", dataIndex: "note", ...columnRole.primary(240) },
      { title: "发生时间", dataIndex: "occurredAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> }
    ]} /></ListSection></>;
}
const cooperationActions = { review: "受理审核／补件", interview: "登记面谈", agreement: "登记合作协议", task: "安排实施培训任务", task_progress: "更新本方任务", feedback: "登记反馈", reply: "回复反馈", complete: "完成合作实施", reopen: "重开实施", withdraw: "撤回未签署申请" };
// 列表只展示当前申请能办理的步骤，提交时仍由原服务核对当前版本、签约和责任方。
function availableSteps(value: PortalCooperation) {
  const { state, tasks, feedback } = value;
  const signed = value.agreement?.state === "signed";
  const available: Record<keyof typeof cooperationActions, boolean> = {
    review: ["submitted", "reviewing", "needs_materials"].includes(state),
    interview: ["reviewing", "accepted", "agreement"].includes(state),
    agreement: ["accepted", "agreement"].includes(state) && !signed,
    task: signed && ["agreement", "implementing"].includes(state),
    task_progress: state === "implementing" && tasks.some(t => t.responsibleParty === "operator" && t.state !== "completed"),
    feedback: ["agreement", "implementing", "completed"].includes(state),
    reply: feedback.length > 0,
    complete: state === "implementing" && tasks.length > 0 && tasks.every(t => t.state === "completed") && feedback.every(f => f.resolved),
    reopen: state === "completed" && signed,
    withdraw: !signed && !["implementing", "completed", "rejected", "withdrawn"].includes(state),
  };
  return Object.fromEntries(Object.entries(cooperationActions).filter(([key]) => available[key as keyof typeof cooperationActions]));
}
const stepNames: Record<string, string> = { ...cooperationActions, submit: "提交合作申请", supplement: "补充材料" };

function CooperationFields({ action, value }: { action: string; value: PortalCooperation }) {
  return <>{action === "review" && <>{choose(["decision"], "受理决定", { reviewing: "受理中", needs_materials: "要求补件", accepted: "接受合作", rejected: "拒绝申请" })}{lines(["requestedMaterials"], "补件材料名称", false)}</>}
    {action === "interview" && <>{timestamp(["scheduledAt"], "面谈时间")}{lines(["participants"], "参与人")}{field(["minutes"], "面谈纪要", 4000, true)}{field(["nextSteps"], "后续步骤", 2000, true)}</>}
    {action === "agreement" && <>{lines(["agreement", "parties"], "协议各方")}{field(["agreement", "responsibilities"], "各方责任", 4000, true)}{field(["agreement", "benefits"], "收益分配", 4000, true)}{field(["agreement", "standards"], "服务标准", 4000, true)}
      {timestamp(["agreement", "validFrom"], "协议生效")}{timestamp(["agreement", "validUntil"], "协议截止")}{choose(["agreement", "state"], "签署状态", { draft: "协议草稿", signed: "已真实签署" })}{timestamp(["agreement", "signedAt"], "签署时间", true)}{field(["agreement", "evidenceNote"], "签署证据说明", 2000, true, false)}<MediaFields name={["agreement", "evidence"]} label="签署证据" /></>}
    {action === "task" && <>{field(["title"], "任务名称", 200)}{choose(["responsibleParty"], "任务责任方", { applicant: "申请方", operator: "运营方" })}{field(["ownerName"], "负责人", 160)}{timestamp(["dueAt"], "完成截止")}{field(["resources"], "配套资源", 2000, true)}{field(["training"], "培训内容与要求", 2000, true, false)}</>}
    {action === "task_progress" && <><Form.Item name="taskId" label="本方任务" rules={[{ required: true }]}><Select options={value.tasks.filter(t => t.responsibleParty === "operator" && t.state !== "completed").map(t => ({ value: t.id, label: t.title }))} /></Form.Item>
      {choose(["state"], "任务进度", { working: "进行中", completed: "已完成" })}{field(["completionEvidence"], "交付与培训依据", 2000, true, false)}{field(["delayReason"], "延期原因", 2000, true, false)}<MediaFields name={["files"]} label="实施证据" /></>}
    {action === "feedback" && field(["text"], "反馈内容", 2000, true)}
    {action === "reply" && <><Form.Item name="feedbackId" label="反馈" rules={[{ required: true }]}><Select options={value.feedback.map(f => ({ value: f.id, label: f.text }))} /></Form.Item>{field(["reply"], "处理回复", 2000, true)}{bool(["resolved"], "问题已解决")}</>}
  </>;
}
function isoFields(values: Values): Values {
  const next = { ...values }; for (const key of ["scheduledAt", "dueAt", "validFrom", "validUntil", "signedAt"]) if (typeof next[key] === "string" && next[key]) next[key] = new Date(next[key] as string).toISOString();
  if (next.agreement && typeof next.agreement === "object") next.agreement = isoFields(next.agreement as Values); return next;
}
export function PortalDetailPage() {
  const { params } = usePortalNavigation(), { queryKey } = useCoreRequest(); return <Detail key={JSON.stringify([queryKey, params.kind, params.id])} kind={params.kind} id={params.id} />;
}
function Detail({ kind, id }: { kind: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePortalNavigation(), [form] = Form.useForm<Values>();
  const query = useQuery({ queryKey: [...queryKey, "portal-record", kind, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => PortalRecord.parse(await request(`/portal/records/${kind}/${id}`, { signal })) });
  const operation = usePortalOperation(id), record = query.error ? undefined : query.data, [tab, setTab] = useState("current"), [selectedRevision, setSelectedRevision] = useState<number>();
  const [offset, setOffset] = useState(0), key = [...queryKey, "portal-history", kind, id, offset];
  const history = useQuery({ meta: { liveRefresh: false }, queryKey: key, enabled: tab === "history", queryFn: async ({ signal }) => PortalPage.parse(await request(`/portal/records/${kind}/${id}/history`, { params: { offset, limit: 20 }, signal })) });
  const selected = history.isSuccess && !history.isPlaceholderData ? history.data.rows.find(row => row.id === id && row.kind === kind && row.revision === selectedRevision) : undefined;
  const action = Form.useWatch("action", form) as string, permission = record?.kind === "cooperation" ? "portal-cooperation:manage" : record?.kind === "comment" || record?.kind === "report" ? "portal-moderation:manage" : "portal:read";
  const disabled = !record || query.isFetching || Boolean(query.error) || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt) || tab !== "current" || !can(permission);
  const editor = useCoreForm({ form, disabled, permissions: permit(permission), onSave: async (fields: Values) => {
    if (!record) throw new Error("资料未读取"); const values = isoFields(fields), basis = { operationId: crypto.randomUUID(), expectedRevision: record.revision };
    if (record.kind === "content") return operation.execute(`/portal/content/${id}/decisions`, ContentDecision.parse({ ...basis, action: values.action, note: values.note }));
    if (record.kind === "comment") return operation.execute(`/portal/comments/${id}/moderation`, ModeratePortalComment.parse({ ...basis, decision: values.action, note: values.note }));
    if (record.kind === "report") return operation.execute(`/portal/reports/${id}/resolution`, ResolvePortalReport.parse({ ...basis, decision: values.action, note: values.note }));
    if (record.kind === "cooperation") {
      const option = ChangeCooperation.options.find(schema => schema.shape.action.safeParse(values.action).success);
      if (!option) throw new Error("请选择合作办理动作");
      const fields = Object.fromEntries(Object.keys(option.shape).filter(key => key in values).map(key => [key, values[key]]));
      return operation.execute(`/portal/cooperation/${id}`, ChangeCooperation.parse({ ...basis, ...fields }));
    }
    throw new Error("该对象没有登记动作");
  } });
  const reviewer = useCoreSession().data?.subjectId;
  let actionLabels: Record<string, string> = {};
  if (record?.kind === "content") {
    const allowed = Object.entries(decisions).filter(([key]) => can(["approve", "reject"].includes(key) ? "portal:review" : ["publish", "withdraw", "archive"].includes(key) ? "portal:publish" : record.enterpriseId ? "portal-enterprise:manage" : "portal:manage"));
    actionLabels = Object.fromEntries(allowed.filter(([key]) => key === "submit_review" ? ["draft", "rejected"].includes(record.state) : ["approve", "reject"].includes(key) ? !!reviewer && record.editedBy !== reviewer && record.state === "in_review" : key === "publish" ? record.state === "approved" && Boolean(record.reviewedBy) : key === "delete_draft" ? !record.publishedRevision && ["draft", "rejected"].includes(record.state) : record.publishedRevision !== null && (record.availability === "live" || key === "withdraw" && record.availability === "archived")));
  } else if (record?.kind === "comment") actionLabels = record.state === "pending" ? { approve: "通过审核", reject: "拒绝评论", withdraw: "撤回评论" } : record.state === "approved" ? { withdraw: "撤回评论" } : {};
  else if (record?.kind === "report" && record.state === "pending") actionLabels = { dismiss: "驳回举报", withdraw_comment: "确认举报并撤回评论" };
  else if (record?.kind === "cooperation") actionLabels = availableSteps(record);
  if (!can(permission)) actionLabels = {};
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: ({ content: "返回内容与新闻", comment: "返回评论审核", report: "返回举报处理", cooperation: "返回合作申请" } as Record<string, string>)[kind] ?? "返回列表", slot: "navigation", to: destination("portal") }];
  if (tab === "current" && record?.kind === "content") actions.push({ id: "schedules", kind: "navigate", label: "定时发布", to: destination("portal-schedules", { id }),
    permissions: permit("portal:read"), disabled: operation.unknown || operation.busy });
  if (tab === "current" && record?.kind === "content" && can(record.enterpriseId ? "portal-enterprise:manage" : "portal:manage") && !["in_review", "deleted"].includes(record.state)) actions.push({ id: "edit", kind: "navigate", label: "修订草稿", to: destination("portal-edit", { id }), permissions: permit(record.enterpriseId ? "portal-enterprise:manage" : "portal:manage"), disabled: operation.unknown || operation.busy });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else if (tab === "current" && Object.keys(actionLabels).length) actions.push({ id: "apply", kind: "command", label: actionLabels[action] ?? "办理所选动作", emphasis: "primary", disabled: disabled || !Object.hasOwn(actionLabels, action), confirmation: `确认${actionLabels[action] ?? "办理"}？请核对当前版本和依据。`,
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" disabled={Boolean(record) && tab === "current" && disabled} {...editor.formProps} initialValues={{ note: "", requestedMaterials: [], training: "", files: [], completionEvidence: "", delayReason: "", agreement: { evidence: [], signedAt: null, evidenceNote: "" } }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={operation.busy || editor.busy} />
    <RecordDetailLayout title={record ? recordTitle(record) : "官网资料"} onBack={() => navigate("portal")} status={record && "state" in record ? states[record.state] : undefined}
      header={<CorePage<Values> title={record ? recordTitle(record) : "官网资料"} actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "current", label: "资料与办理" }, ...(kind === "content" ? [{ key: "preview", label: "正文预览" }] : []), { key: "history", label: "原版本" }]} />}>{null}</CorePage>}>
      <PortalOperationState operation={operation} error={editor.error} />
      {tab === "preview" ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {record?.kind === "content" && <ListSection title={record.title}>
          <RecordFacts items={facts({ 来源: record.sourceName, 计划发布: shortAt(record.publishAt), 可见范围: audienceName(record), 当前版本: "v" + record.revision })} />
          <ArticleBody body={record.body} />
        </ListSection>}
      </QueryState> : tab === "current" ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <RecordDetailStack>
        {!operation.receipt && Object.keys(actionLabels).length > 0 && <ListSection title="本次办理"><Form.Item name="action" label="办理动作" rules={[{ required: true }]}><Select placeholder="请选择本次办理动作" options={options(actionLabels)} onChange={value => { const note = form.getFieldValue("note"); form.resetFields(); form.setFieldsValue({ action: value, note }); }} /></Form.Item>
          {record.kind === "cooperation" && <CooperationFields action={action} value={record} />}{field(["note"], "办理依据", 2000, true)}
        </ListSection>}<PortalFacts record={record} /></RecordDetailStack>}</QueryState> : <RecordDetailStack>
          <MultimodalList<PortalRecord> query={history} queryKey={key} rowKey="revision" caption="历史原版本" pagination={{ offset, limit: 20, onChange: next => { setSelectedRevision(undefined); setOffset(next); } }} columns={[
            { title: "资料", key: "subject", ...columnRole.primary(220), render: (_, row) => recordTitle(row) },
            { title: "版本", dataIndex: "revision", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
            { key: "state", title: "状态", ...columnRole.status(108), render: (_, row) => "state" in row ? <StatusPill tone={portalTone(row.state)}>{states[row.state] ?? row.state}</StatusPill> : <StatusPill tone="neutral">已保存</StatusPill> },
            { title: "记录时间", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
            { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction onClick={() => setSelectedRevision(row.revision)}>查看原版本</RowAction></RowActions> }
          ]} />
          {selected && <ListSection title={"历史版本 v" + selected.revision}><PortalFacts record={selected} historical /></ListSection>}</RecordDetailStack>}
    </RecordDetailLayout></Form>;
}
export function PortalCategoryPage() {
  const { params } = usePortalNavigation(), { queryKey } = useCoreRequest(); return <Category key={JSON.stringify([queryKey, params.id])} id={params.id} />;
}
function Category({ id }: { id: string }) {
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = usePortalOperation(id === "new" ? undefined : id), initialized = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "portal-category", id], enabled: id !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => PortalCategory.parse(await request(`/portal/records/category/${id}`, { signal })) });
  const disabled = id !== "new" && (!query.data || query.isFetching || Boolean(query.error)) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("portal:manage"), disabled, onSave: async (values: Values) => operation.execute("/portal/categories", SavePortalCategory.parse({ ...values, ...(id === "new" ? {} : { id }), operationId: crypto.randomUUID(), expectedRevision: query.data?.revision ?? 0 })) });
  useEffect(() => { if (initialized.current || id !== "new" && !query.data) return; form.setFieldsValue(query.data ? { name: query.data.name, contentKinds: query.data.contentKinds, order: query.data.order, active: query.data.active } : { contentKinds: ["news"], order: 0, active: true }); initialized.current = true; editor.markClean(); }, [query.data]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回分类列表", to: destination("portal"), slot: "navigation" }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: () => operation.reconcile() });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: "保存分类", emphasis: "primary", intent: "save", form, onSave: editor.submit, disabled });
  return <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={id === "new" ? "新增分类" : "编辑分类"} actions={actions}><PortalOperationState operation={operation} error={editor.error} /><QueryState loading={id !== "new" && query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      <FormSection title="分类信息">{field(["name"], "分类名称", 100)}{choose(["contentKinds"], "支持内容类型", kinds, true)}{number(["order"], "排序")}{bool(["active"], "启用")}</FormSection>
    </CorePage></Form>;
}
