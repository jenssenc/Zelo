/** 企业收费目录、发布版本和试算的公共页面贡献；宿主负责登记同版清单、原会话和Core范围。 */
import { useState, type ComponentType } from "react";
import { scopeLabels, useFinanceObserver } from "../directory-shared";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Receipt, Tag } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import { CorePage, DataTableText, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Alert, CardBadge, CardFacts, CardSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { MULTIMODAL_BILLING_HTTP as HTTP } from "../../src/billing/http";
import type { ChargeDefinition, PricingRule, TaxProfile } from "../../src/billing/contracts";
import { useEnterpriseOperation } from "../operations";
import { BillingEditorPage, billingRecordSchema } from "./editor";
import { BillingDecision } from "./decision";
import { BillingPreviewPage } from "./preview";
import { at, billingPath, BillingStatus, categoryLabels, destination, directionLabels, kindLabels, options, permit,
  roundingLabels, stateLabels, treatmentLabels, unitLabels, useBillingNavigation, type BillingKind } from "./shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPriceBoard,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  shortDate,
  TabularText,
} from "../list-ui";
type RecordValue = ChargeDefinition | TaxProfile | PricingRule;

// 税率原值允许六位小数。按字符串移动小数点，避免把小税率展示为 0%。
function taxRate(profile: TaxProfile): string {
  if (profile.rate === null) return profile.treatment === "standard" ? "待核实" : treatmentLabels[profile.treatment];
  const [whole, decimals = ""] = profile.rate.split(".");
  const percent = (whole + decimals.padEnd(2, "0").slice(0, 2)).replace(/^0+(?=\d)/, "");
  const fraction = decimals.slice(2).replace(/0+$/, "");
  return percent + (fraction ? "." + fraction : "") + "%";
}

function hasPublishedBasis(row: RecordValue) {
  return "snapshot" in row && row.state === "published" && row.snapshot !== null;
}

function billingSpecSummary(row: RecordValue): string {
  if ("category" in row) return `收 ${row.revenueAccount} / 支 ${row.expenseAccount}`;
  if ("treatment" in row) {
    const rate = taxRate(row);
    return `${row.taxpayerIdentity} · ${rate}`;
  }
  const basis = row.priceBasis === "inclusive" ? "含税" : "未税";
  if (row.pricing.kind === "fixed") return `固定 ¥${row.pricing.amount}（${basis}）`;
  if (row.pricing.kind === "unit") return `¥${row.pricing.unitPrice}/${unitLabels[row.unit]}（${basis}）`;
  return `${row.pricing.mode === "graduated" ? "累进" : "全量"} ${row.pricing.tiers.length} 档（${basis}）`;
}

function BillingHome() {
  const { navigate } = useBillingNavigation();
  return <EnterpriseBusinessEntry pageId="billing-charges" render={id => <BillingListPage kind="charges" direct={id} />}>
    <CorePage><EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("billing-charges", { enterpriseId: row.id })}>查看计费配置</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("billing-charges", { enterpriseId: row.id }))}>查看计费配置</NativeButton>
    )}
    /></CorePage>
  </EnterpriseBusinessEntry>;
}
function BillingListPage({ kind, direct }: { kind: BillingKind; direct?: string }) {
  const { params, navigate, can } = useBillingNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest();
  const [filters, update] = useMultimodalListState([...queryKey, enterpriseId, kind], "billing-filters", {
    offset: 0, limit: 20, search: "", state: undefined as string | undefined, category: undefined as string | undefined,
    direction: undefined as string | undefined, sort: "updated_desc",
  });
  const { offset, limit, search, state, category, direction, sort } = filters;
  const apply = (patch: Partial<typeof filters>) => update({ ...filters, offset: 0, ...patch });
  const key = [...queryKey, "billing-list", enterpriseId, kind, offset, limit, search, state, category, direction, sort];
  const query = useQuery<{ rows: RecordValue[]; total: number }>({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const response = await request(billingPath(enterpriseId, kind), { params: { offset, limit, search, state, category, direction, sort }, signal });
    return kind === "charges" ? HTTP.billingCharges.response.parse(response) : kind === "taxes" ? HTTP.billingTaxes.response.parse(response) : HTTP.billingRules.response.parse(response);
  } });
  const cardView: ListCard<RecordValue> & { defaultView: "list" } = {
    defaultView: "list",
    kind: "pricing",
    title: row => row.name,
    subtitle: row => `${row.code} · v${"version" in row ? row.version : row.revision}`,
    status: row => <>
      <BillingStatus state={row.state} />
      {"category" in row && <CardBadge>{categoryLabels[row.category]}</CardBadge>}
      {"direction" in row && <CardBadge>{directionLabels[row.direction]}</CardBadge>}
      {"treatment" in row && <CardBadge>{treatmentLabels[row.treatment]}</CardBadge>}
    </>,
    body: row => {
      if ("direction" in row) {
        const basis = row.priceBasis === "inclusive" ? "含税口径" : "未税口径";
        const mainVal = row.pricing.kind === "fixed" ? `¥${row.pricing.amount}` : row.pricing.kind === "unit" ? `¥${row.pricing.unitPrice}` : `${row.pricing.tiers.length} 阶梯`;
        const unitText = row.pricing.kind === "fixed" ? "固定收费" : row.pricing.kind === "unit" ? `/ ${unitLabels[row.unit]}` : row.pricing.mode === "graduated" ? "逐档累进" : "落档全量";
        return <CardStack>
          <CardPriceBoard label={`${directionLabels[row.direction]} · ${basis}`} value={mainVal} unit={unitText} muted={row.state !== "published"} />
          <CardMetaList>
            <CardMetaRow icon={Tag} muted>{row.minimumAmount ? `最低收费 ¥${row.minimumAmount}` : "无最低收费"}</CardMetaRow>
            <CardMetaRow icon={Calendar} muted>{shortDate(row.validFrom)} 至 {row.validUntil ? shortDate(row.validUntil) : "无固定截止"}</CardMetaRow>
          </CardMetaList>
        </CardStack>;
      }
      if ("treatment" in row) {
        const ratePct = taxRate(row);
        return <CardStack>
          <CardPriceBoard label={row.taxpayerIdentity} value={ratePct} unit={row.taxCategory} muted={row.state !== "published"} />
          <CardMetaList>
            <CardMetaRow icon={Calendar} muted>{shortDate(row.validFrom)} 至 {row.validUntil ? shortDate(row.validUntil) : "无固定截止"}</CardMetaRow>
          </CardMetaList>
        </CardStack>;
      }
      return <CardStack>
        <CardFacts items={[
          { label: "收入科目", value: row.revenueAccount },
          { label: "成本科目", value: row.expenseAccount },
        ]} />
        <CardMetaRow icon={Receipt} muted>{row.serviceScope ? `资格要求：${scopeLabels[row.serviceScope]}` : "无特殊资格要求"}</CardMetaRow>
        <CardDividerRow label="最近修改" value={shortAt(row.updatedAt)} />
      </CardStack>;
    },
    details: row => (
      <CardSection title={kindLabels[kind]}>
        <CardFacts items={[
          { label: "编码", value: row.code },
          { label: "版本", value: `v${"version" in row ? row.version : row.revision}` },
          { label: "摘要", value: billingSpecSummary(row) },
          { label: "状态", value: stateLabels[row.state] ?? row.state },
          ...("validFrom" in row ? [{ label: "有效期间", value: `${shortAt(row.validFrom)} 至 ${row.validUntil ? shortAt(row.validUntil) : "无固定截止"}` }] : []),
          { label: "配置依据", value: row.evidence || "未提供" },
          { label: "最近修改", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => <>
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate(`billing-${kind}-detail`, { enterpriseId, recordId: row.id }))}>查看详情</NativeButton>
      {kind === "rules" && hasPublishedBasis(row) && can("billing:calculate") && (
        <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("billing-list-preview", { enterpriseId, recordId: row.id }))}>费用试算</NativeButton>
      )}
    </>,
  };
  const observer = useFinanceObserver();
  return <CorePage view={<Tabs className="uxd-section-tabs" activeKey={kind} onChange={value => navigate(`billing-${value}`, { enterpriseId })} items={options(kindLabels).map(item => ({ key: item.value, label: item.label }))} />}
    actions={[...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("billing") }]),
      ...(!observer && can("billing:manage") ? [{ id: "new", kind: "navigate" as const, label: kind === "charges" ? "新增收费项" : kind === "taxes" ? "新建税务配置" : "新建计费规则", emphasis: "primary" as const, permissions: permit("billing:manage"),
        to: destination(`billing-${kind}-edit`, { enterpriseId, recordId: "new", baseId: "none" }) }] : [])]}>
    <MultimodalList<RecordValue> key={kind} query={query} queryKey={key} rowKey="id" caption={kindLabels[kind]} cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => apply({ offset: next, limit: size }) }}
      controls={<><AppliedListSearch label="搜索计费资料" placeholder="名称或编码" value={search} onApply={value => apply({ search: value })} />
        <Select value={state} allowClear placeholder="全部状态" aria-label="计费状态" options={options(kind === "charges" ? { draft: stateLabels.draft, active: stateLabels.active, inactive: stateLabels.inactive }
          : { draft: stateLabels.draft, published: stateLabels.published, retired: stateLabels.retired })} onChange={value => apply({ state: value })} />
        {kind === "charges" && <Select value={category} allowClear placeholder="收费类别" aria-label="收费类别" options={options(categoryLabels)} onChange={value => apply({ category: value })} />}
        {kind === "rules" && <Select value={direction} allowClear placeholder="价格用途" aria-label="价格用途" options={options(directionLabels)} onChange={value => apply({ direction: value })} />}
        <Select value={sort} aria-label="排序" options={options({ updated_desc: "最近修改", code_asc: "编码顺序", ...(kind !== "charges" ? { version_desc: "版本从新到旧" } : {}) })} onChange={value => apply({ sort: value })} /></>}
      columns={[
        { title: "名称", key: "name", ...columnRole.primary(200), render: (_, row) => <DataTableText primary={row.name} secondary={"snapshot" in row && row.snapshot ? row.snapshot.charge.name : undefined} /> },
        { title: "编码", dataIndex: "code", ...columnRole.code(120), render: value => <TabularText>{value}</TabularText> },
        { title: "版本", key: "version", ...columnRole.compact(68), render: (_, row) => <TabularText>v{"version" in row ? row.version : row.revision}</TabularText> },
        { title: kind === "charges" ? "收费类别" : kind === "rules" ? "用途 / 单位" : "计税方式", key: "kind", ...columnRole.compact(128), render: (_, row) => "category" in row ? categoryLabels[row.category] : "direction" in row ? `${directionLabels[row.direction]} · ${unitLabels[row.unit]}` : treatmentLabels[row.treatment] },
        ...(kind === "charges" ? [
          { title: "收入科目", key: "revenue", ...columnRole.text(160), render: (_: unknown, row: RecordValue) => "category" in row && row.revenueAccount },
          { title: "成本科目", key: "expense", ...columnRole.text(160), render: (_: unknown, row: RecordValue) => "category" in row && row.expenseAccount },
          { title: "服务资格", key: "scope", ...columnRole.compact(116), render: (_: unknown, row: RecordValue) => "category" in row && (row.serviceScope ? scopeLabels[row.serviceScope] : "无特殊要求") },
          { title: "创建时间", key: "created", ...columnRole.dateTime(148), render: (_: unknown, row: RecordValue) => <TabularText>{shortAt(row.createdAt)}</TabularText> },
        ] : [
          ...(kind === "rules" ? [
            { title: "计价方式", key: "spec", ...columnRole.text(172), render: (_: unknown, row: RecordValue) => billingSpecSummary(row) },
            { title: "最低收费", key: "minimum", ...columnRole.money(110), render: (_: unknown, row: RecordValue) => "pricing" in row && (row.minimumAmount === null ? "未设" : "¥" + row.minimumAmount) },
            { title: "发布时税务版本", key: "tax", ...columnRole.text(158), render: (_: unknown, row: RecordValue) => "snapshot" in row && (row.snapshot
              ? <DataTableText primary={row.snapshot.tax.name} secondary={"v" + row.snapshot.tax.version + " · " + taxRate(row.snapshot.tax)} /> : "—") },
          ] : [
            { title: "纳税人身份", key: "identity", ...columnRole.text(140), render: (_: unknown, row: RecordValue) => "treatment" in row && row.taxpayerIdentity },
            { title: "税收分类", key: "taxCategory", ...columnRole.text(135), render: (_: unknown, row: RecordValue) => "treatment" in row && row.taxCategory },
            { title: "税率", key: "rate", ...columnRole.compact(92), render: (_: unknown, row: RecordValue) => "treatment" in row && taxRate(row) },
          ]),
          { title: "销售方", key: "seller", ...columnRole.text(170), render: (_: unknown, row: RecordValue) => ("snapshot" in row ? row.snapshot?.seller : "seller" in row ? row.seller : null)?.legalName ?? (row.state === "draft" ? "待发布核实" : "未提供") },
          { title: "有效期间", key: "validity", ...columnRole.dateTime(166), render: (_: unknown, row: RecordValue) => "validFrom" in row &&
            <DataTableText primary={shortAt(row.validFrom)} secondary={row.validUntil ? "至 " + shortAt(row.validUntil) : "未设截止"} /> },
          { title: "发布时间", key: "published", ...columnRole.dateTime(148), render: (_: unknown, row: RecordValue) => "publishedAt" in row && <TabularText>{shortAt(row.publishedAt, "—")}</TabularText> },
        ]),
        { title: "状态", dataIndex: "state", ...columnRole.status(108), render: value => <BillingStatus state={value} /> },
        { title: "最近修改", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(kind === "rules" ? 136 : 96), render: (_, row) => <RowActions>
          <RowAction onClick={() => navigate(`billing-${kind}-detail`, { enterpriseId, recordId: row.id })}>查看详情</RowAction>
          {kind === "rules" && hasPublishedBasis(row) && can("billing:calculate") && <RowAction onClick={() => navigate("billing-list-preview", { enterpriseId, recordId: row.id })}>试算</RowAction>}
        </RowActions> },
      ]} />
  </CorePage>;
}
function BillingDetailPage({ kind }: { kind: BillingKind }) {
  const observer = useFinanceObserver();
  const { params, navigate, can } = useBillingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const operation = useEnterpriseOperation(enterpriseId), [deciding, setDeciding] = useState(false);
  const query = useQuery<RecordValue>({ queryKey: [...queryKey, "billing-detail", enterpriseId, kind, recordId],
    queryFn: async ({ signal }) => billingRecordSchema[kind].parse(await request(billingPath(enterpriseId, kind, recordId), { signal })) });
  const value = query.error ? undefined : query.data, blocked = !value || query.isFetching || operation.busy || operation.unknown || !operation.ready;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回列表", slot: "navigation", to: destination(`billing-${kind}`, { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新资料", intent: "refresh", slot: "tools", disabled: deciding, execute: () => query.refetch({ throwOnError: true }) }];
  if (value && !deciding) {
    if (!observer && (kind === "charges" || value.state === "draft")) actions.push({ id: "edit", kind: "navigate", label: "编辑资料", permissions: permit("billing:manage"), disabled: blocked,
      to: destination(`billing-${kind}-edit`, { enterpriseId, recordId, baseId: "none" }) });
    else if (!observer) actions.push({ id: "successor", kind: "navigate", label: "新建后继版本", permissions: permit("billing:manage"), disabled: blocked,
      to: destination(`billing-${kind}-edit`, { enterpriseId, recordId: "new", baseId: recordId }) });
    if (!observer && value.state !== "retired") actions.push({ id: "decide", kind: "open", label: kind === "charges" ? "启停管理" : value.state === "draft" ? "发布审核" : "停止新使用",
      permissions: permit(kind === "charges" ? "billing:manage" : "billing:publish"), disabled: blocked, open: () => { operation.prepareNext(); setDeciding(true); } });
    if (kind === "rules" && hasPublishedBasis(value)) actions.push({ id: "preview", kind: "navigate", label: "费用试算", permissions: permit("billing:calculate"), disabled: blocked,
      to: destination("billing-preview", { enterpriseId, recordId }) });
  }
  if (operation.unknown && !deciding) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review", execute: operation.reconcile });
  return <RecordDetailLayout title={value?.name ?? kindLabels[kind]} onBack={() => navigate(`billing-${kind}`, { enterpriseId })}
    header={<CorePage title={value?.name} actions={actions}>{null}</CorePage>} status={value && <BillingStatus state={value.state} />}
    facts={value ? [
      { key: "code", label: "编码", value: <TabularText>{value.code}</TabularText> },
      { key: "kind", label: kind === "charges" ? "收费类别" : kind === "rules" ? "价格用途" : "计税方式", value: "category" in value ? categoryLabels[value.category] : "direction" in value ? `${directionLabels[value.direction]} · ${unitLabels[value.unit]}` : treatmentLabels[value.treatment] },
      { key: "version", label: "版本与修订", value: <TabularText>{"version" in value ? `v${value.version}（修订 ${value.revision}）` : `修订 v${value.revision}`}</TabularText> },
      { key: "updated", label: "最近修改", value: <TabularText>{shortAt(value.updatedAt)}</TabularText> }
    ] : undefined}>
    {operation.unknown && !deciding && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="提交结果待核对" description={`原操作号 ${operation.operationId}`} /></>}
    {operation.receipt && !deciding && <Alert type="success" title="本次处理已保存，刷新查看当前状态" />}
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value && <RecordDetailStack>
        <ListSection title="配置内容"><RecordFacts items={"category" in value ? [
          { key: "category", label: "收费类别", value: categoryLabels[value.category] }, { key: "revenue", label: "收入科目", value: value.revenueAccount },
          { key: "expense", label: "成本科目", value: value.expenseAccount }, { key: "scope", label: "服务资格", value: value.serviceScope ? scopeLabels[value.serviceScope] : "无特殊资格要求" }
        ] : "treatment" in value ? [
          { key: "seller", label: "销售方", value: value.seller?.legalName ?? (value.sellerPartyId ? "合作方，待发布核实" : "本企业，待发布核实") },
          { key: "identity", label: "纳税人身份", value: value.taxpayerIdentity }, { key: "category", label: "税收分类", value: value.taxCategory },
          { key: "treatment", label: "计税方式", value: treatmentLabels[value.treatment] }, { key: "rate", label: "税率", value: taxRate(value) },
          { key: "rounding", label: "税额舍入", value: roundingLabels[value.rounding] }
        ] : [
          { key: "direction", label: "价格用途", value: directionLabels[value.direction] }, { key: "unit", label: "计费单位", value: unitLabels[value.unit] },
          { key: "price", label: "计价方式", value: value.pricing.kind === "fixed" ? `固定 ${value.pricing.amount} 元` : value.pricing.kind === "unit" ? `${value.pricing.unitPrice} 元/单位` : value.pricing.mode === "graduated" ? "逐档累进" : "落入档位后全量计价" },
          { key: "basis", label: "单价口径", value: value.priceBasis === "inclusive" ? "含税" : "未税" },
          { key: "minimum", label: "最低收费", value: value.minimumAmount === null ? "无最低收费" : `${value.minimumAmount} 元` },
          { key: "quantity", label: "计量规则", value: `${value.quantityScale}位小数 · 步长${value.quantityIncrement} · ${roundingLabels[value.quantityRounding]}` },
          { key: "rounding", label: "金额到分", value: roundingLabels[value.amountRounding] },
          ...(value.volumetricKgPerCubicMetre !== null ? [{ key: "volume", label: "体积系数", value: `${value.volumetricKgPerCubicMetre} 千克/立方米` }] : []),
          ...(value.storage ? [{ key: "storage", label: "仓储计量", value: `${value.storage.startBasis} → ${value.storage.endBasis}；免费${value.storage.freeHours}小时；${roundingLabels[value.storage.dayRounding]}`, wide: true }] : [])
        ]} /></ListSection>
        {"pricing" in value && value.pricing.kind === "tiered" && <ListSection title="阶梯明细"><Table rowKey={row => String(row.upTo)} pagination={false} dataSource={value.pricing.tiers}
          columns={[{ title: "累计计费量上限（含）", dataIndex: "upTo", ...columnRole.primary(200), render: upper => <TabularText>{upper ?? "无上限"}</TabularText> }, { title: "单价（元）", dataIndex: "unitPrice", ...columnRole.money(140), render: value => <TabularText>{`¥${value}`}</TabularText> }]} /></ListSection>}
        {"snapshot" in value && value.snapshot && <ListSection title="发布依据"><RecordFacts items={[
          { key: "charge", label: "原收费项", value: `${value.snapshot.charge.name} · 修订${value.snapshot.charge.revision}` },
          { key: "account", label: "原科目", value: value.direction === "sales" ? value.snapshot.charge.revenueAccount : value.snapshot.charge.expenseAccount },
          { key: "tax", label: "税务版本", value: `${value.snapshot.tax.name} · v${value.snapshot.tax.version}` },
          { key: "seller", label: "销售主体", value: value.snapshot.seller.legalName },
          { key: "tax-basis", label: "税务依据", value: value.snapshot.tax.evidence, wide: true }
        ]} /></ListSection>}
        <ListSection title="有效期与变更依据"><RecordFacts items={[
          ...("validFrom" in value ? [{ key: "period", label: "有效期间", value: `${at(value.validFrom)} 至 ${at(value.validUntil)}`, wide: true },
            { key: "published", label: "发布时间", value: value.publishedAt ? at(value.publishedAt) : "尚未发布" }] : []),
          ...("pricing" in value && value.retireAt ? [{ key: "retirement", label: "排定停止新使用", value: at(value.retireAt) }] : []),
          { key: "evidence", label: "配置依据", value: value.evidence, wide: true }, { key: "updated", label: "最近修改", value: at(value.updatedAt) }
        ]} /></ListSection>
      </RecordDetailStack>}
    </QueryState>
    {deciding && value && <BillingDecision enterpriseId={enterpriseId} kind={kind} value={value} operation={operation}
      disabled={query.isFetching || Boolean(query.error) || !can(kind === "charges" ? "billing:manage" : "billing:publish")}
      onClosed={() => setDeciding(false)} />}
  </RecordDetailLayout>;
}
function BillingEditEntry({ kind }: { kind: BillingKind }) {
  const observer = useFinanceObserver(), { params, can } = useBillingNavigation();
  if (!observer && can("billing:manage")) return <BillingEditorPage kind={kind} />;
  return <CorePage actions={[{ id: "back", kind: "navigate", slot: "navigation", label: "返回列表",
    to: destination(`billing-${kind}`, { enterpriseId: params.enterpriseId }) }]}>
    <Alert type="info" title="计费资料由所属物流企业维护" />
  </CorePage>;
}
export function billingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "billing", path: "/billing", title: "计费与科目", menu: { order: 3 }, permissions: permit("billing:read"), component: BillingHome },
    ...(["charges", "taxes", "rules"] as const).flatMap(kind => [
      { id: `billing-${kind}`, path: `/enterprises/:enterpriseId/billing/${kind}`, title: kindLabels[kind], parent: "billing", permissions: permit("billing:read"), component: () => <BillingListPage kind={kind} /> },
      { id: `billing-${kind}-detail`, path: `/enterprises/:enterpriseId/billing/${kind}/:recordId`, title: `${kindLabels[kind]}详情`, parent: `billing-${kind}`, permissions: permit("billing:read"), component: () => <BillingDetailPage kind={kind} /> },
      { id: `billing-${kind}-edit`, path: `/enterprises/:enterpriseId/billing/${kind}/:recordId/edit/:baseId`, title: `编辑${kindLabels[kind]}`, parent: `billing-${kind}`, permissions: permit("billing:read"), component: () => <BillingEditEntry kind={kind} /> }
    ]),
    { id: "billing-list-preview", path: "/enterprises/:enterpriseId/billing/rules/:recordId/list-preview", title: "费用试算", parent: "billing-rules", permissions: permit("billing:calculate"), component: BillingPreviewPage },
    { id: "billing-preview", path: "/enterprises/:enterpriseId/billing/rules/:recordId/preview", title: "费用试算", parent: "billing-rules", permissions: permit("billing:calculate"), component: BillingPreviewPage }];
}
