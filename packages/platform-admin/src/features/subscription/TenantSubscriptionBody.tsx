import { useState } from "react";
import type { ColumnsType } from "antd/es/table";
import type { NavigateFunction } from "react-router-dom";
import { ArrowRight, CalendarClock, Info, Layers } from "lucide-react";
import {
  FeatureEntitlementSource,
  FeatureReleaseStatus,
  SubscriptionPlan,
  SubscriptionRequestStatus,
  SubscriptionRequestType,
  SubscriptionServiceStatus,
  type SubscriptionRequestRecord,
  type TenantSubscriptionView,
} from "@rental-os/platform-contracts/subscription";
import {
  Button,
  DataTableStatus,
  DataTableText,
  EmptyScene,
  ListFilters,
  Table,
  Tabs,
  Tooltip,
  useListFilter,
  type DataTableStatusTone,
} from "../../components/ui";
import { useLocale } from "../../app/locale";
import { SubscriptionRequestModal } from "./SubscriptionRequestModal";
import { SUBSCRIPTION_ROUTES } from "./subscriptionRoutes";
import {
  ENTITLEMENT_SOURCE_LABEL,
  PLAN_LABEL,
  RELEASE_STATUS_LABEL,
  REQUEST_STATUS_LABEL,
  REQUEST_TYPE_LABEL,
  SERVICE_STATUS_LABEL,
  formatMoney,
  formatSubscriptionDate,
} from "./subscriptionLabels";
import styles from "./TenantSubscription.module.css";

const SERVICE_STATUS_STYLE: Record<SubscriptionServiceStatus, { tone: DataTableStatusTone; variant: "soft" | "outline" }> = {
  [SubscriptionServiceStatus.Active]: { tone: "success", variant: "soft" },
  [SubscriptionServiceStatus.PendingActivation]: { tone: "info", variant: "soft" },
  [SubscriptionServiceStatus.Expiring]: { tone: "warning", variant: "soft" },
  [SubscriptionServiceStatus.Expired]: { tone: "error", variant: "soft" },
  [SubscriptionServiceStatus.Unconfigured]: { tone: "neutral", variant: "outline" },
};

const REQUEST_STATUS_STYLE: Record<SubscriptionRequestStatus, { tone: DataTableStatusTone; variant: "soft" | "outline" }> = {
  [SubscriptionRequestStatus.Pending]: { tone: "info", variant: "soft" },
  [SubscriptionRequestStatus.Processed]: { tone: "success", variant: "soft" },
  [SubscriptionRequestStatus.Rejected]: { tone: "error", variant: "soft" },
  [SubscriptionRequestStatus.Cancelled]: { tone: "neutral", variant: "outline" },
};

const RELEASE_STATUS_STYLE: Record<FeatureReleaseStatus, { tone: DataTableStatusTone; variant: "soft" | "outline" }> = {
  [FeatureReleaseStatus.Released]: { tone: "success", variant: "soft" },
  [FeatureReleaseStatus.Pilot]: { tone: "info", variant: "soft" },
  [FeatureReleaseStatus.Paused]: { tone: "warning", variant: "soft" },
  [FeatureReleaseStatus.Planned]: { tone: "neutral", variant: "outline" },
  [FeatureReleaseStatus.Retired]: { tone: "neutral", variant: "outline" },
};

/** §5.2 版本与订阅信息结构，由 TenantSubscriptionView 驱动。金额 null → 待确认/价格待公布（§14.2）。 */
export function TenantSubscriptionBody({ data, canManage, navigate }: {
  data: TenantSubscriptionView;
  canManage: boolean;
  navigate: NavigateFunction;
}) {
  const { t } = useLocale();
  const [requestType, setRequestType] = useState<SubscriptionRequestType | null>(null);
  const { overview, entitlements, standardPricing, requests, changeLog, reminder } = data;
  const featureFilter = useListFilter(entitlements, {
    fields: feature => [feature.name, feature.code, feature.valueText],
    status: feature => feature.releaseStatus,
  });

  const isPro = overview.plan === SubscriptionPlan.Pro;
  const urgentRenewal =
    overview.serviceStatus === SubscriptionServiceStatus.Expiring
    || overview.serviceStatus === SubscriptionServiceStatus.Expired;
  const primaryRequestType =
    urgentRenewal || isPro
      ? (isPro ? SubscriptionRequestType.RenewPro : SubscriptionRequestType.RenewStandard)
      : SubscriptionRequestType.UpgradeConsult;
  const primaryRequestLabel = urgentRenewal || isPro ? "续费" : "升级咨询";

  const requestPath = (id: string) => `${SUBSCRIPTION_ROUTES.subscription.path}/requests/${encodeURIComponent(id)}`;
  const openRequestOrModal = (type: SubscriptionRequestType) => {
    const pending = requests.find(row => row.status === SubscriptionRequestStatus.Pending && row.type === type);
    if (pending) navigate(requestPath(pending.id));
    else setRequestType(type);
  };

  const renderRequestButton = (
    type: SubscriptionRequestType,
    label: string,
    variant: "primary" | "default" | "text" = "default",
  ) => {
    const pending = requests.find(row => row.status === SubscriptionRequestStatus.Pending && row.type === type);
    const button = (
      <Button
        type={variant}
        className={variant === "text" ? styles.subtleAction : undefined}
        disabled={!canManage}
        onClick={() => openRequestOrModal(type)}
      >
        {pending ? `${t(label)} · ${t("查看申请进度")}` : t(label)}
      </Button>
    );
    return canManage ? button : (
      <Tooltip title={t("需要订阅管理权限")}>
        <span tabIndex={0}>{button}</span>
      </Tooltip>
    );
  };

  const statusStyle = SERVICE_STATUS_STYLE[overview.serviceStatus] ?? { tone: "neutral" as const, variant: "outline" as const };
  const hasPeriod = Boolean(overview.startAt || overview.endAt);
  const periodText = hasPeriod
    ? `${formatSubscriptionDate(overview.startAt, overview.timeZone, t)} ~ ${formatSubscriptionDate(overview.endAt, overview.timeZone, t)}`
    : t("待平台确认");
  const currentAmountText = t(formatMoney(overview.currentAmount));
  const handledAtText = formatSubscriptionDate(overview.handledAt, overview.timeZone, t);

  const requestColumns: ColumnsType<SubscriptionRequestRecord> = [
    {
      title: t("申请"),
      key: "type",
      render: (_, row) => (
        <DataTableText
          primary={t(REQUEST_TYPE_LABEL[row.type])}
          secondary={formatSubscriptionDate(row.submittedAt, overview.timeZone, t)}
        />
      ),
    },
    {
      title: t("状态"),
      dataIndex: "status",
      key: "status",
      render: (value: SubscriptionRequestStatus) => {
        const meta = REQUEST_STATUS_STYLE[value] ?? { tone: "neutral" as const, variant: "outline" as const };
        return <DataTableStatus variant={meta.variant} tone={meta.tone}>{t(REQUEST_STATUS_LABEL[value])}</DataTableStatus>;
      },
    },
    { title: t("办理金额"), key: "amount", render: (_, row) => t(formatMoney(row.handledAmount)) },
    { title: t("期间"), dataIndex: "periodText", key: "period", render: (value?: string) => value ?? t("—") },
    {
      title: t("操作"),
      key: "action",
      render: (_, row) => (
        <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate(requestPath(row.id))}>
          {t("查看详情")}
        </Button>
      ),
    },
  ];

  const showReminderBanner = Boolean(urgentRenewal && reminder?.message);

  return (
    <div className={styles.root}>
      {!canManage && (
        <div className={styles.readonlyNotice} role="status">
          <Info size={14} aria-hidden="true" />
          <span>{t("你可查看版本与到期摘要；升级、续费、降级等办理需订阅管理权限，请联系租户管理员或平台。")}</span>
        </div>
      )}

      {/* 顶部当前版本与服务 Hero 卡片 */}
      <section className={styles.heroCard} aria-label={t("当前版本与服务")}>
        <div className={styles.heroTop}>
          <div className={styles.heroLead}>
            <span className="uxd-symbol" aria-hidden="true">
              <Layers size={20} strokeWidth={1.75} />
            </span>
            <div className={styles.heroIdentity}>
              <div className={styles.heroTitleRow}>
                <h2 className={styles.heroPlanName}>{t(PLAN_LABEL[overview.plan])}</h2>
                <DataTableStatus variant={statusStyle.variant} tone={statusStyle.tone}>
                  {t(SERVICE_STATUS_LABEL[overview.serviceStatus])}
                </DataTableStatus>
              </div>
              <p className={styles.heroTenantMeta}>
                {overview.tenantName} · {overview.tenantCode}
                {overview.timeZone ? ` · ${overview.timeZone}` : ""}
              </p>
            </div>
          </div>

          <div className={styles.heroActions}>
            <Button onClick={() => navigate(SUBSCRIPTION_ROUTES.subscriptionPro.path)}>
              <span className={styles.btnInline}>
                <span>{t("版本对比")}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </span>
            </Button>
            {!isPro && renderRequestButton(
              SubscriptionRequestType.UpgradeConsult,
              "升级咨询",
              primaryRequestType === SubscriptionRequestType.UpgradeConsult ? "primary" : "default",
            )}
            {renderRequestButton(
              isPro ? SubscriptionRequestType.RenewPro : SubscriptionRequestType.RenewStandard,
              "续费",
              primaryRequestType !== SubscriptionRequestType.UpgradeConsult ? "primary" : "default",
            )}
            {isPro && renderRequestButton(SubscriptionRequestType.NextStandard, "申请下期基础版", "default")}
            {renderRequestButton(SubscriptionRequestType.NoRenew, "到期不续费", "text")}
          </div>
        </div>

        <div className={styles.factsStrip}>
          <div className={styles.factCell}>
            <span className={styles.factLabel}>{t("租户")}</span>
            <span className={styles.factValue}>{overview.tenantName}</span>
            <span className={styles.factSub}>{overview.tenantCode}</span>
          </div>

          <div className={styles.factCell}>
            <span className={styles.factLabel}>{t("服务有效期")}</span>
            <span className={`${styles.factValue} ${!hasPeriod ? styles.factValueMuted : ""}`}>
              {periodText}
            </span>
            {hasPeriod && <span className={styles.factSub}>{t("含起止时区，到期时刻不含")}</span>}
          </div>

          <div className={styles.factCell}>
            <span className={styles.factLabel}>{t("本期确认金额")}</span>
            <span className={`${styles.factValue} ${!overview.currentAmount ? styles.factValueMuted : ""}`}>
              {currentAmountText}
            </span>
          </div>

          <div className={styles.factCell}>
            <span className={styles.factLabel}>{t("办理日期")}</span>
            <span className={`${styles.factValue} ${!overview.handledAt ? styles.factValueMuted : ""}`}>
              {handledAtText}
            </span>
          </div>
        </div>

        {showReminderBanner && (
          <div className={styles.heroNoticeStrip} data-tone="warning" role="status">
            <CalendarClock size={14} className={styles.heroNoticeIcon} data-tone="warning" aria-hidden="true" />
            <span>{reminder.message}</span>
          </div>
        )}

        {overview.next && (
          <div className={styles.heroNoticeStrip} role="status">
            <CalendarClock size={14} className={styles.heroNoticeIcon} aria-hidden="true" />
            <span>
              {t("下一套餐")}：{t(PLAN_LABEL[overview.next.plan])}
              {overview.next.effectiveAt
                ? ` · ${formatSubscriptionDate(overview.next.effectiveAt, overview.timeZone, t)} ${t("生效")}`
                : ""}
            </span>
          </div>
        )}
      </section>

      {/* 三页签：概览 / 功能权益 / 订阅变更记录 */}
      <Tabs
        className="uxd-section-tabs"
        aria-label={t("版本与订阅")}
        items={[
          {
            key: "overview",
            label: t("概览"),
            children: (
              <div className={`${styles.overviewGrid} ${styles.tabContent}`}>
                <section className={styles.panelCard} aria-label={t("申请与办理记录")}>
                  <header className={styles.panelHeader}>
                    <div className={styles.panelTitleGroup}>
                      <h3 className={styles.panelTitle}>{t("申请与办理记录")}</h3>
                      <span className={styles.panelCount}>{requests.length}</span>
                    </div>
                  </header>

                  {requests.length > 0 ? (
                    <div className={styles.tableWrap}>
                      <Table<SubscriptionRequestRecord>
                        rowKey="id"
                        size="small"
                        columns={requestColumns}
                        dataSource={requests}
                        pagination={{ defaultPageSize: 20 }}
                      />
                    </div>
                  ) : (
                    <div className={styles.emptyWrap}>
                      <EmptyScene
                        scene="empty"
                        compact
                        title={t("暂无申请记录")}
                        description={t("提交升级咨询、续费或下期方案调整后，受理状态与平台确认金额将同步展示于此。")}
                        action={
                          canManage ? (
                            <Button onClick={() => openRequestOrModal(primaryRequestType)}>
                              {t(primaryRequestLabel)}
                            </Button>
                          ) : undefined
                        }
                      />
                    </div>
                  )}
                </section>

                <aside className={styles.panelCard} aria-label={t("标准套餐价与续费说明")}>
                  <header className={styles.panelHeader}>
                    <h3 className={styles.panelTitle}>{t("标准套餐年费")}</h3>
                  </header>

                  <div className={styles.pricingList}>
                    {standardPricing.map(price => {
                      const isCurrent = price.plan === overview.plan;
                      const formattedPrice = price.published
                        ? t(formatMoney(price.annualFee, "价格待公布"))
                        : t("价格待公布");
                      const hasPublishedAmount = Boolean(price.published && price.annualFee);
                      return (
                        <div key={price.plan} className={styles.pricingRow}>
                          <div className={styles.pricingHead}>
                            <span className={styles.pricingPlanName}>{t(PLAN_LABEL[price.plan])}</span>
                            {isCurrent && <span className={styles.currentTag}>{t("当前版本")}</span>}
                          </div>
                          <div className={hasPublishedAmount ? styles.pricingValue : styles.pricingValueMuted}>
                            {formattedPrice}
                          </div>
                          {price.note && <p className={styles.pricingMeta}>{t(price.note)}</p>}
                        </div>
                      );
                    })}
                  </div>

                  <footer className={styles.panelFooter}>
                    <p className={styles.footnote}>
                      {t("升级补差与外部费用另计，不代表已开通自动扣费。")}
                    </p>
                    <Button block onClick={() => navigate(SUBSCRIPTION_ROUTES.subscriptionPro.path)}>
                      <span className={styles.btnInline}>
                        <span>{t("查看 PRO 介绍与完整对比")}</span>
                        <ArrowRight size={14} aria-hidden="true" />
                      </span>
                    </Button>
                  </footer>
                </aside>
              </div>
            ),
          },
          {
            key: "features",
            label: entitlements.length > 0 ? `${t("功能权益")} ${entitlements.length}` : t("功能权益"),
            children: (
              <div className={styles.tabContent}>
                <section className={styles.panelCard} aria-label={t("当前功能权益与版本对比")}>
                  <header className={styles.panelHeader}>
                    <div className={styles.panelTitleGroup}>
                      <h3 className={styles.panelTitle}>{t("当前功能权益")}</h3>
                      {entitlements.length > 0 && (
                        <span className={styles.panelCount}>{entitlements.length}</span>
                      )}
                    </div>
                    <Button
                      type="text"
                      size="small"
                      className={styles.subtleAction}
                      onClick={() => navigate(SUBSCRIPTION_ROUTES.subscriptionPro.path)}
                    >
                      <span className={styles.btnInline}>
                        <span>{t("版本对比")}</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </span>
                    </Button>
                  </header>

                  {entitlements.length === 0 ? (
                    <div className={styles.emptyWrap}>
                      <EmptyScene
                        scene="empty"
                        compact
                        title={t("功能权益待平台确认")}
                        description={t("平台确认当前租户套餐与授权目录后，功能权益与交付状态将展示于此。")}
                        action={
                          <Button onClick={() => navigate(SUBSCRIPTION_ROUTES.subscriptionPro.path)}>
                            <span className={styles.btnInline}>
                              <span>{t("查看 PRO 介绍与完整对比")}</span>
                              <ArrowRight size={14} aria-hidden="true" />
                            </span>
                          </Button>
                        }
                      />
                    </div>
                  ) : (
                    <div className={styles.tableWrap}>
                      <div style={{ marginBottom: 12 }}>
                        <ListFilters
                          filter={featureFilter}
                          placeholder="功能名称、编码或说明"
                          statusLabel="交付状态"
                          options={Object.entries(RELEASE_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
                        />
                      </div>
                      <Table
                        rowKey="code"
                        dataSource={featureFilter.rows}
                        pagination={featureFilter.pagination}
                        columns={[
                          {
                            title: t("功能"),
                            render: (_, feature) => (
                              <DataTableText primary={feature.name} secondary={feature.valueText || feature.code} />
                            ),
                          },
                          {
                            title: t("权益来源"),
                            render: (_, feature) => (
                              <DataTableStatus
                                variant={feature.source === FeatureEntitlementSource.Pro || feature.source === FeatureEntitlementSource.TenantGrant ? "soft" : "outline"}
                                tone={feature.source === FeatureEntitlementSource.NeedsUpgrade ? "warning" : "neutral"}
                              >
                                {t(ENTITLEMENT_SOURCE_LABEL[feature.source])}
                              </DataTableStatus>
                            ),
                          },
                          {
                            title: t("交付状态"),
                            render: (_, feature) => {
                              const meta = RELEASE_STATUS_STYLE[feature.releaseStatus] ?? { tone: "neutral" as const, variant: "outline" as const };
                              return (
                                <DataTableText
                                  primary={<DataTableStatus variant={meta.variant} tone={meta.tone}>{t(RELEASE_STATUS_LABEL[feature.releaseStatus])}</DataTableStatus>}
                                  secondary={feature.needsConfig ? t("需配置") : feature.available ? t("可启用") : t("当前不可启用")}
                                />
                              );
                            },
                          },
                          { title: t("外部费用"), dataIndex: "externalFeeNote", render: value => value || "—" },
                        ]}
                      />
                    </div>
                  )}
                </section>
              </div>
            ),
          },
          {
            key: "history",
            label: changeLog.length > 0 ? `${t("订阅变更记录")} ${changeLog.length}` : t("订阅变更记录"),
            children: (
              <div className={styles.tabContent}>
                <section className={styles.panelCard} aria-label={t("订阅变更记录")}>
                  <header className={styles.panelHeader}>
                    <div className={styles.panelTitleGroup}>
                      <h3 className={styles.panelTitle}>{t("订阅变更记录")}</h3>
                      <span className={styles.panelCount}>{changeLog.length}</span>
                    </div>
                  </header>

                  {changeLog.length === 0 ? (
                    <div className={styles.emptyWrap}>
                      <EmptyScene
                        scene="empty"
                        compact
                        title={t("暂无变更记录")}
                        description={t("套餐开通、续费、升级或降级由平台完成办理后，完整变更历史将留痕于此。")}
                      />
                    </div>
                  ) : (
                    <div className={styles.tableWrap}>
                      <Table
                        rowKey="id"
                        dataSource={changeLog}
                        pagination={{ defaultPageSize: 20 }}
                        columns={[
                          {
                            title: t("变更"),
                            render: (_, entry) => (
                              <DataTableText
                                primary={t(entry.action)}
                                secondary={formatSubscriptionDate(entry.operatedAt, overview.timeZone, t)}
                              />
                            ),
                          },
                          {
                            title: t("生效时间"),
                            dataIndex: "effectiveAt",
                            render: value => formatSubscriptionDate(value, overview.timeZone, t),
                          },
                          { title: t("变更前"), dataIndex: "beforeText", render: value => value || "—" },
                          { title: t("变更后"), dataIndex: "afterText", render: value => value || "—" },
                          { title: t("原因"), dataIndex: "reason", render: value => value || "—" },
                        ]}
                      />
                    </div>
                  )}
                </section>
              </div>
            ),
          },
        ]}
      />

      <SubscriptionRequestModal open={requestType !== null} type={requestType} onClose={() => setRequestType(null)} />
    </div>
  );
}
