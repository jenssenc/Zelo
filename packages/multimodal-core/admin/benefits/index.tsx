/** 权益模块公共页面贡献：规则、券、积分和建议奖励集中查询；只展示原服务保存结果。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Coins, Gift } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import { Alert, CorePage, DataTableText, ListSection, QueryState, Table, UnsavedChangesGuard,
  useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableMoney, RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import type { ColumnType } from "antd/es/table";
import { BenefitReservationViewSchema, BenefitRulePage, BenefitRuleSchema, CouponIssuePage, PointsLedgerPage, SuggestionRewardPage,
  type BenefitRule, type CouponIssue, type PointsLedger, type SuggestionReward } from "../../src/benefits/contracts";
import { useEnterpriseOperation } from "../operations";
import { BenefitsActionDialog, BenefitsActionReceipt, type BenefitsAction } from "./actions";
import { BenefitsRuleEditor } from "./editor";
import { at, benefitKinds, benefitPath, BenefitsStatus, destination, options, permit, useBenefitsNavigation } from "./shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPillRow,
  CardPriceBoard,
  CardStack,
  CardTicket,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  shortDate,
  StatusPill,
  TabularText,
} from "../list-ui";
type Entry = BenefitRule | CouponIssue | PointsLedger | SuggestionReward;
const tabLabels = { rules: "权益规则", coupons: "已发优惠券", "points-ledger": "积分流水", rewards: "建议奖励" };
const searchLabels = { rules: "规则名称或编码", coupons: "发行规则编码", rewards: "工单、客户、券号或积分批次" };
const defaultFilters = { offset: 0, limit: 20, search: "" };
const ledgerLabels = { earn: "获得", exchange: "兑换使用", expire: "到期", revoke: "撤回" };
const couponSourceLabels = { manual: "企业发放", claim: "自助领取", exchange: "积分兑换", suggestion: "建议奖励" } as const;
function BenefitsHome() {
  const { navigate } = useBenefitsNavigation();
  return <EnterpriseBusinessEntry pageId="benefits-enterprise" render={id => <BenefitsWorkspaceView direct={id} />}>
    <CorePage><EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("benefits-enterprise", { enterpriseId: row.id })}>查看券与积分</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("benefits-enterprise", { enterpriseId: row.id }))}>查看券与积分</NativeButton>
    )}
    /></CorePage>
  </EnterpriseBusinessEntry>;
}
function BenefitsWorkspace() {
  const { params } = useBenefitsNavigation(), { queryKey } = useCoreRequest();
  return <BenefitsWorkspaceView key={JSON.stringify([queryKey, params])} />;
}
function BenefitsWorkspaceView({ direct }: { direct?: string } = {}) {
  const { params, navigate, can } = useBenefitsNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [tab, setTab] = useMultimodalListState<keyof typeof tabLabels>([...queryKey, enterpriseId], "benefits-tab", "rules");
  const tabFilters = useMultimodalListState([...queryKey, enterpriseId, tab], "filters", defaultFilters);
  const [rewardFilters, setRewardFilters] = useMultimodalListState([...queryKey, enterpriseId], "reward-filters", defaultFilters);
  const [filters, setFilters] = tab === "rewards" ? [rewardFilters, setRewardFilters] as const : tabFilters;
  const showReward = (assetId: string) => {
    setRewardFilters({ ...rewardFilters, offset: 0, search: assetId });
    setTab("rewards");
  };
  const { offset, limit, search } = filters;
  const [action, setAction] = useState<BenefitsAction>(), operation = useEnterpriseOperation(enterpriseId), blocked = Boolean(action) || operation.busy || operation.unknown || !operation.ready;
  const key = [...queryKey, "benefits-workspace", enterpriseId, tab, offset, limit, search];
  const query = useQuery<{ rows: Entry[]; total: number }>({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = await request(benefitPath(enterpriseId, tab), { params: { offset, limit, ...(tab === "points-ledger" ? {} : { search }) }, signal });
    const page = tab === "rules" ? BenefitRulePage.parse(result) : tab === "coupons" ? CouponIssuePage.parse(result) : tab === "points-ledger" ? PointsLedgerPage.parse(result) : SuggestionRewardPage.parse(result);
    if (page.rows.some(row => row.tenantId !== session.data?.tenantId || row.enterpriseId !== enterpriseId))
      throw new Error("返回的权益资料与当前企业不一致，请重新读取");
    return page;
  } });
  const ready = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const open = (value: BenefitsAction) => { operation.prepareNext(); setAction(value); };
  const actions: CoreAdminPageAction<unknown>[] = [...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("benefits") }])];
  if (tab === "rules") for (const kind of ["coupon", "points"] as const) actions.push({ id: `new-${kind}`, kind: "navigate", label: `新建${benefitKinds[kind]}`, permissions: permit("benefits:manage"),
    disabled: blocked, to: destination("benefits-rule-edit", { enterpriseId, recordId: "new", kind, baseId: "none" }) });
  if (tab === "coupons" || tab === "rewards") actions.push({ id: "issue", kind: "open", label: tab === "coupons" ? "发放企业券" : "发放建议奖励", emphasis: "primary",
    permissions: permit(tab === "coupons" ? "benefits:issue" : "benefits:reward"), disabled: blocked, open: () => open({ kind: tab === "coupons" ? "issue" : "award" }) });
  actions.push({ id: "expire", kind: "open", label: "处理到期权益", slot: "tools", permissions: permit("benefits:manage"), disabled: blocked, open: () => open({ kind: "expire" }) });
  if (operation.unknown && !action) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review",
    execute: async () => { const receipt = await operation.reconcile(); void query.refetch(); return receipt; } });

  const ruleCardView: (ListCard<Entry> & { defaultView: "list" }) | undefined = tab === "rules" ? {
    defaultView: "list",
    kind: "discount",
    title: row => "name" in row ? row.name : "",
    subtitle: row => "code" in row ? `${row.code} · v${row.version}` : "",
    status: row => "code" in row ? <>
      <BenefitsStatus state={row.state} />
      <CardBadge>{benefitKinds[row.kind]}</CardBadge>
    </> : null,
    body: row => {
      if (!("code" in row)) return null;
      if (row.kind === "coupon") {
        const discountVal = row.discount.kind === "fixed" ? `¥${row.discount.amount}` : `${(Number(row.discount.rate) * 100).toFixed(0)}%`;
        const cap = row.discount.kind === "percentage" ? `最高减 ¥${row.discount.maximumAmount}` : undefined;
        return <CardStack>
          <CardTicket
            inactive={row.state !== "published"}
            kind={row.discount.kind === "fixed" ? "定额减免" : "比例折扣"}
            value={discountVal}
            cap={cap}
            lead={Number(row.minimumEligibleGross) > 0 ? `满 ¥${row.minimumEligibleGross} 可用` : "无使用门槛"}
            facts={[
              { label: "发行上限", value: `${row.maximumIssues} 张` },
              { label: "预算上限", value: `¥${row.maximumBudget}` },
              { label: "有效期间", value: `${shortDate(row.validFrom)} → ${shortDate(row.validUntil)}` },
            ]}
          />
          <CardPillRow items={[
            { key: "stack", label: row.stacking === "stackable" ? "允许叠加" : "不可叠加", subtle: true, off: row.stacking !== "stackable" },
            { key: "claim", label: row.claimable ? "开放自助领取" : "仅后台发放", subtle: true, off: !row.claimable },
            { key: "limit", label: `每客限 ${row.perCustomerLimit} 张`, subtle: true },
          ]} />
        </CardStack>;
      }
      return <CardStack>
        <CardPriceBoard label="建议奖励标准" value={`${row.suggestionPoints}`} unit="积分 / 有效建议" muted={row.state !== "published"} />
        <CardMetaList>
          <CardMetaRow icon={Coins}>累计预算：{row.maximumAwardPoints} 积分</CardMetaRow>
          <CardMetaRow icon={Gift} muted>可兑换券规则：{row.exchanges.length} 项</CardMetaRow>
          <CardMetaRow icon={Calendar} muted>{shortDate(row.validFrom)} 至 {shortDate(row.validUntil)}</CardMetaRow>
        </CardMetaList>
      </CardStack>;
    },
    details: row => "code" in row ? (
      <CardSection title={benefitKinds[row.kind]}>
        <CardFacts items={[
          { label: "编码", value: row.code },
          { label: "业务版本", value: `v${row.version}` },
          { label: "有效期间", value: `${shortAt(row.validFrom)} 至 ${shortAt(row.validUntil)}` },
          ...(row.kind === "coupon" ? [
            { label: "优惠口径", value: row.discount.kind === "fixed" ? `定额 ¥${row.discount.amount}` : `比例 ${(Number(row.discount.rate) * 100).toFixed(0)}%，上限 ¥${row.discount.maximumAmount}` },
            { label: "使用门槛", value: `¥${row.minimumEligibleGross}` },
            { label: "预算 / 限量", value: `¥${row.maximumBudget} · ${row.maximumIssues} 张` },
            { label: "每客限领", value: `${row.perCustomerLimit} 张` },
          ] : [
            { label: "建议奖励", value: `${row.suggestionPoints} 积分` },
            { label: "累计积分预算", value: `${row.maximumAwardPoints} 积分` },
            { label: "积分有效期", value: row.expiryDays === null ? "长期有效" : `${row.expiryDays} 天` },
          ]),
          { label: "规则依据", value: row.evidence },
        ]} />
      </CardSection>
    ) : null,
    actions: (row, afterClose) => "code" in row ? (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("benefits-rule-detail", { enterpriseId, recordId: row.id }))}>查看规则</NativeButton>
    ) : null,
  } : undefined;

  const columns: ColumnType<Entry>[] = tab === "rules" ? [
    { title: "规则名称", key: "name", ...columnRole.primary(200), render: (_, row) => "code" in row && <DataTableText primary={row.name} secondary={`${row.code} · v${row.version}`} /> },
    { title: "类型", key: "kind", ...columnRole.compact(96), render: (_, row) => "code" in row ? benefitKinds[row.kind] : "—" },
    { title: "优惠 / 积分", key: "amount", ...columnRole.money(140), render: (_, row) => "code" in row ? (row.kind === "coupon" ? <DataTableMoney formatted={`CNY ${row.discount.kind === "fixed" ? row.discount.amount : row.discount.maximumAmount}`} /> : <TabularText>{row.suggestionPoints} 积分/建议</TabularText>) : "—" },
    { title: "有效期间", key: "period", ...columnRole.code(188), render: (_, row) => "code" in row ? <TabularText>{`${shortDate(row.validFrom)} 至 ${shortDate(row.validUntil)}`}</TabularText> : "—" },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, row) => "code" in row && <BenefitsStatus state={row.state} /> },
    { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
    { title: "操作", ...columnRole.actions(96), render: (_, row) => "code" in row ? <RowActions><RowAction onClick={() => navigate("benefits-rule-detail", { enterpriseId, recordId: row.id })}>查看规则</RowAction></RowActions> : null },
  ] : tab === "coupons" ? [
    { title: "所属规则", key: "name", ...columnRole.primary(200), render: (_, row) => "rule" in row && <DataTableText primary={row.rule.name} secondary={row.source === "exchange" ? (row.pointsExchange ? `原兑换 ${row.pointsExchange.pointsSpent} 积分 · v${row.pointsExchange.ruleVersion}` : "原兑换扣分依据待核") : couponSourceLabels[row.source]} /> },
    { title: "客户编号", key: "customer", ...columnRole.code(140), render: (_, row) => "customerId" in row && <ShortCode value={row.customerId} /> },
    { title: "预算额度", key: "amount", ...columnRole.money(120), render: (_, row) => "budgetAmount" in row && <DataTableMoney formatted={`CNY ${row.budgetAmount}`} /> },
    { title: "有效期至", key: "validUntil", ...columnRole.dateTime(148), render: (_, row) => "rule" in row ? <TabularText>{shortAt(row.validUntil)}</TabularText> : "—" },
    { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => "state" in row && <BenefitsStatus state={row.state} /> },
    { title: "发放时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
    { title: "操作", ...columnRole.actions(148), render: (_, row) => "budgetAmount" in row ? <RowActions>
      {row.reservationId && <RowAction onClick={() => navigate("benefits-reservation", { enterpriseId, recordId: row.reservationId! })}>原行分摊</RowAction>}
      {row.source === "suggestion" ? <RowAction onClick={() => showReward(row.id)}>查看奖励</RowAction>
        : row.state === "available" && <RowAction danger disabled={blocked || !can("benefits:issue")} onClick={() => open({ kind: "coupon", value: row })}>撤回未用券</RowAction>}
    </RowActions> : null },
  ] : tab === "points-ledger" ? [
    { title: "变动类型", key: "kind", ...columnRole.compact(96), render: (_, row) => "availableAfter" in row && <StatusPill tone={row.kind === "earn" ? "success" : row.kind === "revoke" ? "error" : "neutral"}>{ledgerLabels[row.kind]}</StatusPill> },
    { title: "客户账号", key: "user", ...columnRole.code(152), render: (_, row) => "availableAfter" in row && <ShortCode value={row.userId} /> },
    { title: "变动积分", key: "points", ...columnRole.money(112), render: (_, row) => "availableAfter" in row && <TabularText>{row.points} 积分</TabularText> },
    { title: "记账后可用", key: "after", ...columnRole.compact(116), render: (_, row) => "availableAfter" in row && <TabularText>{row.availableAfter} 积分</TabularText> },
    { title: "依据说明", key: "evidence", ...columnRole.primary(200), render: (_, row) => "availableAfter" in row ? row.evidence : "—" },
    { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
  ] : [
    { title: "奖励类型", key: "name", ...columnRole.compact(112), render: (_, row) => "assetId" in row && benefitKinds[row.kind] },
    { title: "关联建议", key: "suggestion", ...columnRole.code(148), render: (_, row) => "assetId" in row && <ShortCode value={row.suggestionId} /> },
    { title: "券号或积分批次", key: "asset", ...columnRole.code(156), render: (_, row) => "assetId" in row && <ShortCode value={row.assetId} /> },
    { title: "待追回额度", key: "amount", ...columnRole.money(140), render: (_, row) => "recoverableAmount" in row && (row.kind === "points" ? <TabularText>{row.recoverablePoints} 积分</TabularText> : <DataTableMoney formatted={`CNY ${row.recoverableAmount}`} />) },
    { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => "state" in row && <BenefitsStatus state={row.state} /> },
    { title: "奖励依据", key: "evidence", ...columnRole.primary(180), render: (_, row) => "assetId" in row ? row.evidence : "—" },
    { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
    { title: "操作", ...columnRole.actions(104), render: (_, row) => "assetId" in row && row.state === "awarded" ? <RowActions><RowAction danger disabled={blocked || !can("benefits:reward")} onClick={() => open({ kind: "reward", value: row })}>撤回奖励</RowAction></RowActions> : null },
  ];

  return <CorePage actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} items={options(tabLabels).map(value => ({ key: value.value, label: value.label }))}
    onChange={value => setTab(value as keyof typeof tabLabels)} />}>
    {operation.unknown && !action && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="有一笔权益提交待核对" description={`原操作号 ${operation.operationId}`} /></>}
    {operation.receipt && !action && <BenefitsActionReceipt receipt={operation.receipt} />}
    {query.fetchStatus === "paused" && <Alert type="info" title="权益资料读取已暂停" description="恢复连接后请重新读取当前资料。" />}
    <MultimodalList<Entry> key={tab} query={{ ...query, data: ready ? query.data : undefined, isPending: query.isPending || query.isPlaceholderData }} queryKey={key} rowKey="id"
      caption={tabLabels[tab]} cardView={ruleCardView}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={tab !== "points-ledger" ? <AppliedListSearch key={tab} label="搜索权益资料" placeholder={searchLabels[tab]} value={search} onApply={value => setFilters({ ...filters, search: value, offset: 0 })} /> : undefined}
      columns={columns} />
    {action && <BenefitsActionDialog enterpriseId={enterpriseId} action={action} operation={operation} onClosed={() => {
      setAction(undefined);
      if (operation.receipt) operation.prepareNext();
      void query.refetch();
    }} />}
  </CorePage>;
}
function BenefitsRuleDetail() {
  const { params } = useBenefitsNavigation(), { queryKey } = useCoreRequest();
  return <BenefitsRuleDetailView key={JSON.stringify([queryKey, params])} />;
}
function BenefitsRuleDetailView() {
  const { params, navigate } = useBenefitsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [action, setAction] = useState<BenefitsAction>(), operation = useEnterpriseOperation(enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "benefits-rule-detail", enterpriseId, recordId], queryFn: async ({ signal }) => {
    const value = BenefitRuleSchema.parse(await request(benefitPath(enterpriseId, `rules/${recordId}`), { signal }));
    if (value.tenantId !== session.data?.tenantId || value.enterpriseId !== enterpriseId || value.id !== recordId)
      throw new Error("返回的权益规则与当前企业或记录不一致，请重新读取");
    return value;
  } });
  const value = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined,
    blocked = Boolean(action) || !value || operation.busy || operation.unknown || !operation.ready;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回权益", slot: "navigation", to: destination("benefits-enterprise", { enterpriseId }) }];
  if (value) {
    actions.push({ id: "edit", kind: "navigate", label: value.state === "draft" ? "编辑草稿" : "建立后继规则", permissions: permit("benefits:manage"), disabled: blocked,
      to: destination("benefits-rule-edit", { enterpriseId, recordId: value.state === "draft" ? value.id : "new", kind: value.kind, baseId: value.state === "draft" ? "none" : value.id }) });
    if (value.state !== "retired") actions.push({ id: "decision", kind: "open", label: value.state === "draft" ? "发布审核" : "停止新发行", permissions: permit("benefits:publish"), disabled: blocked,
      open: () => { operation.prepareNext(); setAction({ kind: "rule", value }); } });
  }
  if (operation.unknown && !action) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review",
    execute: async () => { const receipt = await operation.reconcile(); void query.refetch(); return receipt; } });
  return <RecordDetailLayout title={value?.name ?? "权益规则"} onBack={() => navigate("benefits-enterprise", { enterpriseId })}
    header={<CorePage title={value?.name ?? "权益规则"} actions={actions}>{null}</CorePage>} status={value && <BenefitsStatus state={value.state} />}
    facts={value ? [
      { key: "code", label: "规则编码", value: <TabularText>{value.code}</TabularText> },
      { key: "kind", label: "规则类型", value: benefitKinds[value.kind] },
      { key: "version", label: "版本与修订", value: <TabularText>{`v${value.version}（修订 ${value.revision}）`}</TabularText> },
      { key: "published", label: "发布时间", value: <TabularText>{value.publishedAt ? shortAt(value.publishedAt) : "尚未发布"}</TabularText> }
    ] : undefined}>
    {operation.unknown && !action && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="提交结果待核对" description={`原操作号 ${operation.operationId}`} /></>}
    {operation.receipt && !action && <BenefitsActionReceipt receipt={operation.receipt} />}
    {query.fetchStatus === "paused" && <Alert type="info" title="权益资料读取已暂停" description="恢复连接后请重新读取当前资料。" />}
    <QueryState transitionKey={JSON.stringify([queryKey, params, query.fetchStatus, query.isPlaceholderData])} loading={query.isPending || query.isFetching || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title="有效期间与规则依据"><RecordFacts items={[
        { key: "period", label: "有效期间", value: <TabularText>{`${shortAt(value.validFrom)} 至 ${shortAt(value.validUntil)}`}</TabularText>, wide: true },
        { key: "evidence", label: "规则依据", value: value.evidence, wide: true }]} /></ListSection>
      {value.kind === "coupon" ? <ListSection title="优惠、预算与范围"><RecordFacts items={[
        { key: "discount", label: "单券优惠", value: value.discount.kind === "fixed" ? `定额 ${value.discount.amount} 元` : `减免比例 ${value.discount.rate}，每券上限 ${value.discount.maximumAmount} 元` },
        { key: "threshold", label: "适用费用含税门槛", value: `${value.minimumEligibleGross} 元` }, { key: "budget", label: "同规则发行预算", value: `${value.maximumBudget} 元` },
        { key: "count", label: "累计发行／每客限领", value: `${value.maximumIssues}／${value.perCustomerLimit}` },
        { key: "stacking", label: "叠加", value: value.stacking === "exclusive" ? "不能叠加" : "允许可叠加券" },
        { key: "cancel", label: "取消返还", value: value.cancellationReturn === "full_unconsumed" ? "全部未消费且一次全额取消，可在原有效期内返券" : value.cancellationReturn === "never" ? "不返券" : "未约定，不自动返券", wide: true },
        { key: "claim", label: "客户自助领取", value: value.claimable ? "已授权开放，仍核预算和限领" : "不开放" },
        { key: "customers", label: "客户范围", value: value.customerIds.length ? value.customerIds.join("、") : "本企业获权客户", wide: true },
        { key: "routes", label: "线路范围", value: value.routeIds.length ? value.routeIds.join("、") : "不限本企业线路", wide: true },
        { key: "charges", label: "收费项范围", value: value.chargeDefinitionIds.length ? value.chargeDefinitionIds.join("、") : "本企业允许的销售费", wide: true }
      ]} /></ListSection> : <ListSection title="积分奖励与兑换"><RecordFacts items={[
        { key: "points", label: "建议奖励", value: `${value.suggestionPoints} 积分` }, { key: "budget", label: "累计积分预算", value: value.maximumAwardPoints },
        { key: "expiry", label: "积分有效期", value: value.expiryDays === null ? "无固定到期" : `获得后 ${value.expiryDays} 天` }
      ]} /><Table rowKey="couponRuleId" dataSource={value.exchanges} pagination={false} columns={[{ title: "兑换券规则", dataIndex: "couponRuleId", ...columnRole.primary(220), render: value => <ShortCode value={value} /> }, { title: "所需积分", dataIndex: "requiredPoints", ...columnRole.money(128), render: value => <TabularText>{`${value} 积分`}</TabularText> }]} /></ListSection>}
    </RecordDetailStack>}</QueryState>
    {action && <BenefitsActionDialog enterpriseId={enterpriseId} action={action} operation={operation} onClosed={() => {
      setAction(undefined);
      if (operation.receipt) operation.prepareNext();
      void query.refetch();
    }} />}
  </RecordDetailLayout>;
}
function BenefitsReservationDetail() {
  const { params } = useBenefitsNavigation(), { queryKey } = useCoreRequest();
  return <BenefitsReservationDetailView key={JSON.stringify([queryKey, params])} />;
}
function BenefitsReservationDetailView() {
  const { params, navigate, can } = useBenefitsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const query = useQuery({ queryKey: [...queryKey, "benefits-reservation", enterpriseId, recordId], queryFn: async ({ signal }) => {
    const value = BenefitReservationViewSchema.parse(await request(benefitPath(enterpriseId, `reservations/${recordId}`), { signal })), { reservation } = value;
    if (reservation.tenantId !== session.data?.tenantId || reservation.enterpriseId !== enterpriseId || reservation.id !== recordId
      || value.returns.some(row => row.tenantId !== reservation.tenantId || row.enterpriseId !== enterpriseId || row.reservationId !== recordId || row.orderId !== reservation.orderId))
      throw new Error("返回的权益分摊或返还记录与当前来源不一致，请重新读取");
    return value;
  } });
  const value = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回权益", slot: "navigation", to: destination("benefits-enterprise", { enterpriseId }) }];
  if (value && can("orders:read")) {
    const { quoteId, orderId } = value.reservation;
    actions.push({ id: "quote", kind: "navigate", label: "查看原报价", permissions: permit("orders:read"),
      to: destination("orders-detail", { enterpriseId, kind: "quote", recordId: quoteId }) });
    if (orderId) actions.push({ id: "order", kind: "navigate", label: "查看原合同", permissions: permit("orders:read"),
      to: destination("orders-detail", { enterpriseId, kind: "order", recordId: orderId }) });
  }
  const snapshot = value?.reservation.snapshot;
  const names = new Map(snapshot?.calculation.lines.map(line => [line.lineId, line.snapshot?.charge.name]));
  const coupons = new Map(snapshot?.couponSnapshots.map(coupon => [coupon.id, coupon.rule]));
  const fee = (lineId: string) => <DataTableText primary={names.get(lineId) ?? "原费用"} secondary={lineId} />;
  const returns = value?.returns.flatMap(record => record.lines.map(line => ({ record, line })));
  return <RecordDetailLayout title="优惠分摊与返还" onBack={() => navigate("benefits-enterprise", { enterpriseId })}
    header={<CorePage title="优惠分摊与返还" actions={actions}>{null}</CorePage>}
    status={value && <StatusPill tone={value.reservation.state === "consumed" ? "success" : value.reservation.state === "reserved" ? "warning" : "neutral"}>{value.reservation.state === "reserved" ? "报价占用中" : value.reservation.state === "consumed" ? "已转订单" : "未成交释放"}</StatusPill>}
    facts={value ? [
      { key: "quote", label: "原报价", value: <><ShortCode value={value.reservation.quoteId} /> <TabularText>{`v${value.reservation.quoteRevision}`}</TabularText></> },
      { key: "order", label: "关联订单或服务", value: value.reservation.orderId ? <ShortCode value={value.reservation.orderId} /> : "尚未成交" },
      { key: "discount", label: "原优惠合计", value: <DataTableMoney formatted={`CNY ${value.reservation.snapshot.discountGross}`} /> },
      { key: "expiry", label: "原占用截止", value: <TabularText>{shortAt(value.reservation.validUntil)}</TabularText> }
    ] : undefined}>
    {query.fetchStatus === "paused" && <Alert type="info" title="权益资料读取已暂停" description="恢复连接后请重新读取当前资料。" />}
    <QueryState transitionKey={JSON.stringify([queryKey, params, query.fetchStatus, query.isPlaceholderData])} loading={query.isPending || query.isFetching || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title="原费用行分摊"><Table rowKey="lineId" dataSource={value.reservation.snapshot.lines} pagination={false} columns={[
        { title: "原费用行", dataIndex: "lineId", ...columnRole.primary(168), render: fee },
        { title: "原含税额", key: "original", ...columnRole.money(132), render: (_, row) => <DataTableMoney formatted={`CNY ${row.original.gross}`} /> },
        { title: "本行优惠", key: "discount", ...columnRole.money(132), render: (_, row) => <DataTableMoney formatted={`CNY ${row.discountGross}`} /> },
        { title: "折后未税／税额／含税", key: "after", ...columnRole.primary(220), render: (_, row) => <TabularText>{`${row.discounted.net} / ${row.discounted.tax} / ${row.discounted.gross}`}</TabularText> }
      ]} /></ListSection>
      <ListSection title="原券抵扣"><Table dataSource={value.reservation.snapshot.allocations} rowKey={row => row.couponId + ":" + row.lineId} pagination={false} columns={[
        { title: "原券与规则版本", key: "coupon", ...columnRole.primary(200), render: (_, row) => {
          const rule = coupons.get(row.couponId);
          return <DataTableText primary={rule ? rule.name + " · v" + rule.version : "原规则待核"} secondary={row.couponId} />;
        } },
        { title: "抵扣费用行", dataIndex: "lineId", ...columnRole.primary(168), render: fee },
        { title: "抵扣额", key: "gross", ...columnRole.money(), render: (_, row) => <DataTableMoney formatted={"CNY " + row.gross} /> }
      ]} /></ListSection>
      <ListSection title="取消及减量记录"><Table rowKey={({ record, line }) => record.id + ":" + line.lineId} dataSource={returns} pagination={false} columns={[
        { title: "办理时间 / 操作号", key: "source", ...columnRole.dateTime(162), render: (_, { record }) =>
          <DataTableText primary={shortAt(record.createdAt)} secondary={<ShortCode value={record.sourceId} />} /> },
        { title: "原费用行", key: "fee", ...columnRole.primary(168), render: (_, { line }) => fee(line.lineId) },
        { title: "取消含税额", key: "cancelled", ...columnRole.money(), render: (_, { line }) => <DataTableMoney formatted={"CNY " + line.cancelledGross} /> },
        { title: "撤销优惠", key: "removed", ...columnRole.money(), render: (_, { line }) => <DataTableMoney formatted={"CNY " + line.removedDiscountGross} /> },
        { title: "退款基数", key: "base", ...columnRole.money(), render: (_, { line }) => <DataTableMoney formatted={"CNY " + line.refundBaseGross} /> },
        { title: "本行涉及的券", key: "restored", ...columnRole.text(180), render: (_, { record, line }) => {
          const parts = record.allocations.filter(part => part.lineId === line.lineId);
          return parts.length ? parts.map(part => <DataTableText key={part.couponId} primary={coupons.get(part.couponId)?.name ?? "原券待核"}
            secondary={"撤销 " + part.gross + " 元 · " + (record.restoredCouponIds.includes(part.couponId) ? "当次已返券" : "当次未返券")} />) : "未撤销优惠";
        } },
        { title: "依据", key: "evidence", ...columnRole.text(180), render: (_, { record }) => record.evidence }
      ]} /></ListSection>
      <Alert type="info" title="退款基数不代表资金已退" description="实际应收应付、退款占用和资金确认仍由原结算业务办理。" />
    </RecordDetailStack>}</QueryState>
  </RecordDetailLayout>;
}
export function benefitsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "benefits", path: "/benefits", title: "企业券与积分", menu: { order: 4 }, permissions: permit("benefits:read"), component: BenefitsHome },
    { id: "benefits-enterprise", path: "/enterprises/:enterpriseId/benefits", title: "企业权益", parent: "benefits", permissions: permit("benefits:read"), component: BenefitsWorkspace },
    { id: "benefits-rule-detail", path: "/enterprises/:enterpriseId/benefits/rules/:recordId", title: "权益规则详情", parent: "benefits-enterprise", permissions: permit("benefits:read"), component: BenefitsRuleDetail },
    { id: "benefits-rule-edit", path: "/enterprises/:enterpriseId/benefits/rules/:recordId/edit/:kind/:baseId", title: "编辑权益规则", parent: "benefits-enterprise", permissions: permit("benefits:read"), component: BenefitsRuleEditor },
    { id: "benefits-reservation", path: "/enterprises/:enterpriseId/benefits/reservations/:recordId", title: "原权益分摊", parent: "benefits-enterprise", permissions: permit("benefits:read"), component: BenefitsReservationDetail }
  ];
}
