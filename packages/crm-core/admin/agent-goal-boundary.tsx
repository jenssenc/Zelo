/** 业务范围字段沿公共Form/Select适配；选择规格不授来源连接、分群名单或外发权限。 */
import { Alert, Form, FormSection, Input, RecordDetailStack, Select } from "@rental-os/platform-admin/ui";
import { CrmAgentGoalBoundarySchema, type CrmAgentGoalBoundary, type CrmSegment,
  type CrmAgentGoalOptionsSchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";

type Options = z.infer<typeof CrmAgentGoalOptionsSchema>;
export type AgentGoalBoundaryValues = { scopeKind: "selected" | "discovery" | "segment"; targetKind: "organization" | "person" | "either";
  industries: string; regions: string; sizes: string; needTerms: string; contactRoles: string; excludeTerms: string;
  candidateLimit?: number | string; segmentId?: string; maxCustomers?: number | string; sourceIds: string[]; sourceFields: Record<string, string[]>;
  reviewAt: string; reviewDays?: number | string; channel: "none" | "email"; purpose: "sales_follow_up" | "service" | "marketing";
  mode: "per_message_review" | "bounded_automatic"; rolling24HourLimit?: number | string; minimumIntervalHours?: number | string;
  humanPoints: NonNullable<CrmAgentGoalBoundary["human"]>["points"]; responseHours?: number | string };
const local = (value: string) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23); };
const lines = (value?: string) => (value ?? "").split(/\r?\n/).map(term => term.trim()).filter(Boolean);
const fieldLabels = { name: ["名称", "Name"], kind: ["主体类型", "Kind"], industry: ["行业", "Industry"], region: ["地区", "Region"],
  size: ["规模", "Size"], demand: ["需求", "Demand"], email: ["邮箱", "Email"], phone: ["电话", "Phone"],
  contactName: ["联系人姓名", "Contact name"], contactRole: ["联系人职能", "Contact role"] } as const;
export function goalBoundaryValues(value?: CrmAgentGoalBoundary): AgentGoalBoundaryValues {
  const target = value?.scope.kind === "discovery" ? value.scope.target : undefined;
  return { scopeKind: value?.scope.kind ?? "selected", targetKind: target?.kind ?? "organization", industries: target?.industries.join("\n") ?? "",
    regions: target?.regions.join("\n") ?? "", sizes: target?.sizes.join("\n") ?? "", needTerms: target?.needTerms.join("\n") ?? "",
    contactRoles: target?.contactRoles.join("\n") ?? "", excludeTerms: target?.excludeTerms.join("\n") ?? "",
    candidateLimit: value?.scope.kind === "discovery" ? value.scope.candidateLimit : undefined,
    segmentId: value?.scope.kind === "segment" ? value.scope.segmentId : undefined, maxCustomers: value?.scope.kind === "segment" ? value.scope.maxCustomers : undefined,
    sourceIds: value?.sources.map(source => source.id) ?? [], sourceFields: Object.fromEntries(value?.sources.map(source => [source.id, source.fields]) ?? []),
    reviewAt: value?.review ? local(value.review.nextAt) : "", reviewDays: value?.review?.intervalDays,
    channel: value?.outreach?.channels.includes("email") ? "email" : "none", purpose: value?.outreach?.purpose ?? "sales_follow_up",
    mode: value?.outreach?.mode ?? "per_message_review", rolling24HourLimit: value?.outreach?.rolling24HourLimit,
    minimumIntervalHours: value?.outreach?.minimumIntervalHours, humanPoints: value?.human?.points ?? [], responseHours: value?.human?.responseHours };
}
export function goalBoundaryFromValues(value: AgentGoalBoundaryValues, options: Options | undefined, segments: CrmSegment[]) {
  const segment = segments.find(row => row.id === value.segmentId);
  if (value.scopeKind === "segment" && !segment) throw Error("CRM Agent requires a current selected segment");
  const sources = value.scopeKind === "discovery" ? value.sourceIds.map(id => {
    const descriptor = options?.sources.find(row => row.id === id); if (!descriptor) throw Error("CRM Agent source must be reselected");
    return { id, version: descriptor.version, fields: value.sourceFields?.[id] ?? ["name"] };
  }) : [];
  return CrmAgentGoalBoundarySchema.parse({ scope: value.scopeKind === "selected" ? { kind: "selected" } : value.scopeKind === "segment" ? {
    kind: "segment", segmentId: segment!.id, expectedRevision: segment!.revision, definitionHash: segment!.definitionHash, maxCustomers: Number(value.maxCustomers)
  } : { kind: "discovery", candidateLimit: Number(value.candidateLimit), target: { kind: value.targetKind, industries: lines(value.industries), regions: lines(value.regions),
    sizes: lines(value.sizes), needTerms: lines(value.needTerms), contactRoles: lines(value.contactRoles), excludeTerms: lines(value.excludeTerms) } }, sources,
    review: value.reviewAt || value.reviewDays ? { nextAt: value.reviewAt ? new Date(value.reviewAt).toISOString() : "", intervalDays: Number(value.reviewDays) } : null,
    outreach: value.channel === "email" ? { channels: ["email"], purpose: value.purpose, mode: value.mode, rolling24HourLimit: Number(value.rolling24HourLimit),
      minimumIntervalHours: Number(value.minimumIntervalHours) } : null,
    human: value.humanPoints.length || value.responseHours ? { assignee: "owner", responseHours: Number(value.responseHours), points: value.humanPoints } : null });
}
export function AgentGoalBoundaryFields({ disabled, options, segments, text }: { disabled: boolean; options?: Options; segments: CrmSegment[];
  text: (zh: string, en: string) => string }) {
  const kind = Form.useWatch(["boundary", "scopeKind"]), channel = Form.useWatch(["boundary", "channel"]), ids: string[] = Form.useWatch(["boundary", "sourceIds"]) ?? [];
  return <RecordDetailStack><FormSection title={text("目标客群与来源", "Audience and sources")}>
    <Form.Item name={["boundary", "scopeKind"]} label={text("范围类型", "Scope type")}><Select disabled={disabled} options={[
      { value: "selected", label: text("明确选定的本人对象", "Explicitly selected records") }, { value: "discovery", label: text("受控潜客发现画像", "Bounded discovery profile") },
      { value: "segment", label: text("本人已发布维护分群", "My published maintenance segment") }]} /></Form.Item>
    {kind === "discovery" && <><Form.Item name={["boundary", "targetKind"]} label={text("潜客类型", "Prospect type")}><Select disabled={disabled} options={[
      { value: "organization", label: text("企业", "Company") }, { value: "person", label: text("个人", "Person") }, { value: "either", label: text("两者", "Either") }]} /></Form.Item>
      {([["industries", "行业", "Industries"], ["regions", "地区", "Regions"], ["sizes", "规模", "Sizes"], ["needTerms", "需求特征", "Needs"],
        ["contactRoles", "联系人职能", "Contact roles"], ["excludeTerms", "画像排除条件", "Profile exclusions"]] as const).map(([key, zh, en]) => <Form.Item key={key}
        name={["boundary", key]} label={text(zh + "（每行一条）", en + ", one per line")}><Input.TextArea disabled={disabled} rows={2} maxLength={900} /></Form.Item>)}
      <Form.Item name={["boundary", "candidateLimit"]} label={text("候选人数上限", "Candidate limit")}><Input type="number" disabled={disabled} min={1} max={1000} /></Form.Item>
      <Form.Item name={["boundary", "sourceIds"]} label={text("允许的登记来源", "Allowed registered sources")}><Select mode="multiple" disabled={disabled}
        options={options?.sources.map(source => ({ value: source.id, label: source.name })) ?? []} /></Form.Item>
      {ids.map(id => { const source = options?.sources.find(row => row.id === id); return source && <Form.Item key={id} name={["boundary", "sourceFields", id]}
        initialValue={["name"]} label={text(source.name + "的允许字段", "Allowed fields for " + source.name)}><Select mode="multiple" disabled={disabled}
        options={source.fields.map(field => ({ value: field, label: text(fieldLabels[field][0], fieldLabels[field][1]) }))} /></Form.Item>; })}
      <Alert type="info" title={text("来源选择不授连接执行权", "Source selection does not authorize a connection")}
        description={text("来源登记、实际连接资格及查询额度在执行时分别核定。当前不会发出检索请求。", "Registration, connection authority and query limits are checked separately before execution. No discovery request is sent here.")} />
    </>}
    {kind === "segment" && <><Form.Item name={["boundary", "segmentId"]} label={text("当前已发布分群", "Current published segment")}><Select disabled={disabled}
      options={segments.map(segment => ({ value: segment.id, label: segment.definition.name }))} /></Form.Item>
      <Form.Item name={["boundary", "maxCustomers"]} label={text("本目标客户上限", "Customer limit for this goal")}><Input type="number" disabled={disabled} min={1} max={100} /></Form.Item>
      <Alert type="info" title={text("分群引用按当前修订核定", "The segment is checked at its current revision")}
        description={text("分群变化后重新选择。引用不继承名单或联系许可。", "Reselect after a segment changes. A reference grants neither list access nor contact permission.")} />
    </>}
  </FormSection><FormSection title={text("复核、联系与人工处理边界", "Review, contact and human handling")}>
    <Form.Item name={["boundary", "reviewAt"]} label={text("下次复核时间（本机时区）", "Next review in local time")}><Input type="datetime-local" disabled={disabled} /></Form.Item>
    <Form.Item name={["boundary", "reviewDays"]} label={text("复核间隔天数", "Review interval in days")}><Input type="number" min={1} max={90} disabled={disabled} /></Form.Item>
    <Form.Item name={["boundary", "channel"]} label={text("允许的外发渠道", "Allowed outbound channel")}><Select disabled={disabled} options={[
      { value: "none", label: text("暂不开放外发", "No outbound channel") }, { value: "email", label: text("邮件（仍需原资格和批准）", "Email, subject to original authority and approval") }]} /></Form.Item>
    {channel === "email" && <><Form.Item name={["boundary", "purpose"]} label={text("联系目的", "Contact purpose")}><Select disabled={disabled} options={[
      { value: "sales_follow_up", label: text("销售跟进", "Sales follow-up") }, { value: "service", label: text("服务", "Service") }, { value: "marketing", label: text("营销", "Marketing") }]} /></Form.Item>
      <Form.Item name={["boundary", "mode"]} label={text("期望的审核模式", "Requested approval mode")}><Select disabled={disabled} options={[
        { value: "per_message_review", label: text("逐次审核", "Review each message") }, { value: "bounded_automatic", label: text("有界自动（需另行批准）", "Bounded automatic, with separate approval") }]} /></Form.Item>
      <Form.Item name={["boundary", "rolling24HourLimit"]} label={text("每联系关系24小时上限", "24-hour limit per contact relationship")}><Input type="number" min={1} max={20} disabled={disabled} /></Form.Item>
      <Form.Item name={["boundary", "minimumIntervalHours"]} label={text("最短联系间隔小时", "Minimum contact interval in hours")}><Input type="number" min={1} max={720} disabled={disabled} /></Form.Item>
    </>}
    <Form.Item name={["boundary", "humanPoints"]} label={text("交本人处理的事项", "Items handled by the current owner")}><Select mode="multiple" disabled={disabled} options={[
      { value: "plan_publication", label: text("计划发布", "Plan publication") }, { value: "outbound_review", label: text("外发审核", "Outbound review") },
      { value: "unverified_fact", label: text("待核实事实", "Unverified facts") }, { value: "disputed_reply", label: text("歧义或争议回复", "Ambiguous or disputed replies") },
      { value: "boundary_extension", label: text("范围或额度扩展", "Scope or limit extensions") }]} /></Form.Item>
    <Form.Item name={["boundary", "responseHours"]} label={text("人工处理时限小时", "Human response limit in hours")}><Input type="number" min={1} max={168} disabled={disabled} /></Form.Item>
    <Alert type="info" title={text("当前尚无官方知识读取入口", "Official knowledge reading is unavailable")}
      description={text("研究资料只来自明确选择且当前获权的业务记录；不读取任意文件、网址或历史缓存作为回退。", "Research uses explicitly selected, currently authorized records. Arbitrary files, URLs and old caches are not fallback sources.")} />
  </FormSection></RecordDetailStack>;
}
