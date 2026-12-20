import { DataTableStatus, DataTableText, ListFilters, useListFilter, type DataTableStatusTone } from "../../components/ui";
import { PlusOutlined } from "../../components/ui/icons";
import { Box, Crown, Pencil } from "lucide-react";
import { ListSection, Alert, Table, Tabs } from "../../components/ui";
import { Button } from "../../components/ui";
import type { ColumnsType } from "antd/es/table";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FeatureOwnership, FeatureReleaseStatus, SubscriptionPlan, type StandardPlanPricing, type SubscriptionFeatureCatalogEntry } from "@rental-os/platform-contracts/subscription";
import { PageHeader } from "./SubscriptionPageHeader";
import { LoadingState } from "../../components/LoadingState";
import { useLocale } from "../../app/locale";
import { useSubscriptionApi } from "./client";
import { PLAN_LABEL, RELEASE_STATUS_LABEL, formatMoney } from "./subscriptionLabels";
import { FeatureCatalogModal } from "./FeatureCatalogModal";
import { StandardPriceModal } from "./StandardPriceModal";
import { PlanComparison } from "./plan-comparison/PlanComparison";
import { QueryState } from "../../components/QueryState";
import { useSubscriptionCategoryLabels } from "./useSubscriptionCategoryLabels";
import ui from "../../components/platform/PlatformConsole.module.css";

function ownershipLabel(value: FeatureOwnership, t: (v: string) => string) {
  return t(value === FeatureOwnership.Standard ? "基础版" : "PRO");
}

const RELEASE_TONE: Record<FeatureReleaseStatus, DataTableStatusTone> = {
  [FeatureReleaseStatus.Released]: "success",
  [FeatureReleaseStatus.Pilot]: "warning",
  [FeatureReleaseStatus.Planned]: "neutral",
  [FeatureReleaseStatus.Paused]: "warning",
  [FeatureReleaseStatus.Retired]: "error",
};

export function SubscriptionCatalogPage() {
  const subscriptionApi = useSubscriptionApi();
  const { t } = useLocale();
  const prices = useQuery({ queryKey: ["subscription", "standard-prices"], queryFn: subscriptionApi.standardPrices });
  const catalog = useQuery({ queryKey: ["subscription", "feature-catalog"], queryFn: subscriptionApi.featureCatalog });
  const featureFilter = useListFilter(catalog.data, { fields: row => [row.name, row.code, row.module] });
  const [priceModal, setPriceModal] = useState<{ open: boolean; plan: SubscriptionPlan | null; current: StandardPlanPricing | null }>({ open: false, plan: null, current: null });
  const [catalogModal, setCatalogModal] = useState<{ open: boolean; entry: SubscriptionFeatureCatalogEntry | null }>({ open: false, entry: null });

  const priceOf = (plan: SubscriptionPlan) => prices.data?.find((row) => row.plan === plan) ?? null;
  const categoryLabels = useSubscriptionCategoryLabels();

  const entries = catalog.data ?? [];
  const standardFeatureCount = entries.filter(item => item.currentOwnership === FeatureOwnership.Standard).length;
  const proFeatureCount = entries.filter(item => item.currentOwnership === FeatureOwnership.Pro).length;
  const pilotFeatureCount = entries.filter(item => item.releaseStatus === FeatureReleaseStatus.Pilot).length;

  const columns: ColumnsType<SubscriptionFeatureCatalogEntry> = [
    { title: t("功能"), key: "name", render: (_, row) => <DataTableText primary={row.name} secondary={row.code} /> },
    { title: t("模块"), dataIndex: "module", key: "module" },
    { title: t("适用品类"), key: "categories", render: (_, row) => row.categories.map(code => categoryLabels.label(code)).join("、") || t("—") },
    { title: t("默认归属"), dataIndex: "defaultOwnership", key: "default", render: (value: FeatureOwnership) => ownershipLabel(value, t) },
    { title: t("当前归属"), dataIndex: "currentOwnership", key: "current", render: (value: FeatureOwnership, row) => <DataTableStatus variant="soft" tone={value === FeatureOwnership.Standard ? "success" : "warning"}>{ownershipLabel(value, t)}{value === FeatureOwnership.Standard && row.defaultOwnership !== FeatureOwnership.Standard ? t("（已下放）") : ""}</DataTableStatus> },
    { title: t("上线状态"), dataIndex: "releaseStatus", key: "release", render: (value: FeatureReleaseStatus) => <DataTableStatus variant="soft" tone={RELEASE_TONE[value] ?? "neutral"}>{t(RELEASE_STATUS_LABEL[value])}</DataTableStatus> },
    { title: t("操作"), key: "action", render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => setCatalogModal({ open: true, entry: row })}>{t("编辑")}</Button> }
  ];

  return (
    <PageHeader
      title="功能目录与定价"
      view={
        <div className={ui.root}>
          <Tabs className="uxd-section-tabs" aria-label={t("功能目录与定价")} destroyOnHidden={false} items={[
            { key: "comparison", label: t("版本对比"), children: <QueryState loading={prices.isLoading || catalog.isLoading} error={prices.error || catalog.error} onRetry={() => Promise.all([prices.refetch(), catalog.refetch()])}>
              {prices.data && catalog.data && <PlanComparison features={catalog.data} prices={prices.data} actionLabel={() => t("设置标准年费")} onAction={plan => setPriceModal({ open: true, plan, current: priceOf(plan) })} />}
            </QueryState> },
            { key: "prices", label: t("标准年费"), children: prices.isLoading ? <LoadingState />
              : prices.error ? <Alert type="error" showIcon message={t("标准价加载失败")} description={<Button size="small" onClick={() => prices.refetch()}>{t("重试")}</Button>} />
              : <div className={ui.pricingGrid}>
                {([SubscriptionPlan.Standard, SubscriptionPlan.Pro] as const).map(plan => {
                  const price = priceOf(plan);
                  const isPro = plan === SubscriptionPlan.Pro;
                  return <section key={plan} className={`${ui.pricingCard} ${isPro ? ui.pricingCardPro : ""}`}>
                    <div className={ui.pricingCardHead}>
                      <div className={ui.panelTitleBlock}>
                        <div className={ui.panelTitleGroup}>
                          <span className="uxd-symbol" data-tone={isPro ? "violet" : undefined} aria-hidden="true">
                            {isPro ? <Crown size={16} /> : <Box size={16} />}
                          </span>
                          <h3 className={ui.panelTitle}>{t(PLAN_LABEL[plan])}</h3>
                          <DataTableStatus variant="soft" tone={price?.published ? "success" : "neutral"}>{t(price?.published ? "已发布" : "未发布")}</DataTableStatus>
                        </div>
                        <p className={ui.panelSubtitle}>{t(isPro ? "面向多仓与连锁企业的专业扩展版本" : "满足日常多品类租赁经营的标准底座版本")}</p>
                      </div>
                      <Button size="small" icon={<Pencil size={13} />} onClick={() => setPriceModal({ open: true, plan, current: price })}>{t("设置标准年费")}</Button>
                    </div>
                    <div className={ui.pricingCardBody}>
                      <div className={ui.pricingAmount}>
                        <span>{price?.published ? t(formatMoney(price.annualFee, "价格待公布")) : t("价格待公布")}</span>
                        {price?.published && price.annualFee && <span className={ui.pricingPeriod}>{t("/ 年")}</span>}
                      </div>
                      <div className={ui.pricingMetaGrid}>
                        <div className={ui.panelTitleBlock}>
                          <span className={ui.factLabel}>{t("价格版本")}</span>
                          <span className={ui.factValue}>{price?.priceVersion || "—"}</span>
                        </div>
                        <div className={ui.panelTitleBlock}>
                          <span className={ui.factLabel}>{t("当前包含功能")}</span>
                          <span className={ui.factValue}>{isPro ? entries.length : standardFeatureCount} {t("项")}</span>
                        </div>
                      </div>
                      {price?.note && <p className={ui.panelSubtitle}>{price.note}</p>}
                    </div>
                  </section>;
                })}
              </div> },
            { key: "catalog", label: `${t("功能目录")} (${entries.length})`, children: <div className={ui.root}>
              {entries.length > 0 && <section className={`${ui.factsStrip} ${ui.factsStripStandalone}`} aria-label={t("功能目录分布")}>
                <div className={ui.factCell}>
                  <span className={ui.factLabel}>{t("目录功能总数")}</span>
                  <span className={`${ui.factValue} ${ui.factValueLarge}`}>{entries.length}</span>
                </div>
                <div className={ui.factCell}>
                  <span className={ui.factLabel}>{t("基础版归属")}</span>
                  <span className={`${ui.factValue} ${ui.factValueLarge}`}>{standardFeatureCount}</span>
                </div>
                <div className={ui.factCell}>
                  <span className={ui.factLabel}>{t("PRO 专属")}</span>
                  <span className={`${ui.factValue} ${ui.factValueLarge}`}>{proFeatureCount}</span>
                </div>
                <div className={ui.factCell}>
                  <span className={ui.factLabel}>{t("受控试点")}</span>
                  <span className={`${ui.factValue} ${ui.factValueLarge}`}>{pilotFeatureCount}</span>
                </div>
              </section>}
              <section className={ui.panelCard}>
                <div className={ui.panelHeader}>
                  <div className={ui.panelTitleGroup}>
                    <h3 className={ui.panelTitle}>{t("功能权益清单")}</h3>
                    <span className={ui.panelCount}>{entries.length}</span>
                  </div>
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => setCatalogModal({ open: true, entry: null })}>{t("新增功能")}</Button>
                </div>
                <div className={ui.panelTableWrap}>
                  {catalog.isLoading ? <LoadingState />
                    : catalog.error ? <Alert type="error" showIcon message={t("功能目录加载失败")} description={<Button size="small" onClick={() => catalog.refetch()}>{t("重试")}</Button>} />
                    : <ListSection controls={<ListFilters filter={featureFilter} placeholder="功能、模块或编码" />}>
                      <Table<SubscriptionFeatureCatalogEntry> rowKey="code" size="small" columns={columns} onRefresh={() => catalog.refetch()} loading={catalog.isLoading} refreshing={catalog.isFetching} dataSource={featureFilter.rows} pagination={featureFilter.pagination} />
                    </ListSection>}
                </div>
              </section>
            </div> }
          ]} />

          {priceModal.open && <StandardPriceModal open plan={priceModal.plan} current={priceModal.current} onClose={() => setPriceModal({ open: false, plan: null, current: null })} />}
          {catalogModal.open && <FeatureCatalogModal open entry={catalogModal.entry} onClose={() => setCatalogModal({ open: false, entry: null })} />}
        </div>
      }
    />
  );
}
