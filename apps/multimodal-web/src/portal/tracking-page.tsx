/** Q01 物流查询公开页：支持单号 + 委托查询码 / 收货手机后 4 位受限查询，展示脱敏时间线并衔接货主中心与现场快捷签收。 */
import { useEffect, useState, type FormEvent } from "react";
import { ClipboardCheck, MapPin, PackageSearch, Truck } from "lucide-react";
import { PortalEnterIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { EmptyState } from "@/registry/components/empty-state/empty-state";
import { Input } from "@/registry/components/input/input";
import { Timeline, type TimelineEvent } from "@/registry/components/timeline/timeline";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";
import { fetchPublicTracking, type PublicTrackingFetchState } from "./reserved-api";

export interface PortalTrackingPageProps {
  initialOrderNo?: string;
  initialCode?: string;
  onBackHome?: () => void;
  onEnterClientTracking: () => void;
  onOpenQuickSign?: () => void;
}

export function PortalTrackingPage({
  initialOrderNo = "",
  initialCode = "",
  onBackHome,
  onEnterClientTracking,
  onOpenQuickSign,
}: PortalTrackingPageProps) {
  const [orderNo, setOrderNo] = useState(initialOrderNo);
  const [code, setCode] = useState(initialCode);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PublicTrackingFetchState | null>(null);

  const runQuery = async (targetOrderNo: string, targetCode: string) => {
    const cleanOrder = targetOrderNo.trim();
    const cleanCode = targetCode.trim();
    if (cleanOrder.length < 3 || cleanCode.length < 4) {
      setFieldError("请输入联运项目号／主订单号（至少 3 位）及查询验证码／收货手机后 4 位。");
      return;
    }
    setFieldError(undefined);
    setLoading(true);
    try {
      const res = await fetchPublicTracking({ orderNo: cleanOrder, verificationCode: cleanCode });
      setResult(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialOrderNo.trim().length >= 3 && initialCode.trim().length >= 4) {
      void runQuery(initialOrderNo, initialCode);
    }
  }, [initialOrderNo, initialCode]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void runQuery(orderNo, code);
  };

  const timelineEvents: TimelineEvent[] =
    result?.status === "found"
      ? result.data.nodes.map(node => ({
          id: node.id,
          at: node.occurredAt,
          actor: node.mode ? `[${node.mode}] ${node.location}` : node.location,
          title: node.statusLabel,
          meta: `来源：${node.sourceLabel}${node.updatedAt ? ` · 更新于 ${node.updatedAt}` : ""}`,
          detail: node.detail ? <p style={{ margin: 0 }}>{node.detail}</p> : undefined,
          tone: node.isException ? "danger" : "success",
          icon: <MapPin size={14} />,
        }))
      : [];

  return (
    <div>
      <section className="mm-page-banner">
        <div className="mm-container">
          {onBackHome && (
            <div className="mm-breadcrumb-row">
              <Breadcrumb
                ariaLabel="当前位置"
                items={[
                  { label: "首页", onClick: onBackHome },
                  { label: "物流查询" },
                ]}
              />
            </div>
          )}
          <h1>货物运踪与节点时间线</h1>
          <p>
            输入联运项目号或主订单号及查询验证码，即可查看发运、换装、中转与到达动态。
          </p>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container" style={{ display: "grid", gap: 24 }}>
          <div className="mm-surface-card" style={{ display: "grid", gap: 14 }}>
            <form className="mm-form-row" onSubmit={handleSubmit}>
              <div style={{ flex: "1 1 260px" }}>
                <Input
                  label="联运项目号 / 主订单号"
                  placeholder="例如：MM-2026-0001"
                  value={orderNo}
                  onChange={event => {
                    setOrderNo(event.target.value);
                    if (fieldError) setFieldError(undefined);
                  }}
                />
              </div>
              <div style={{ flex: "1 1 240px" }}>
                <Input
                  label="委托查询验证码 / 收货手机后 4 位"
                  placeholder="请输入 4 位及以上验证码"
                  value={code}
                  onChange={event => {
                    setCode(event.target.value);
                    if (fieldError) setFieldError(undefined);
                  }}
                />
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <Button type="submit" variant="primary" size="md" loading={loading}>
                  查询运踪
                </Button>
                <Button type="button" variant="secondary" size="md" onClick={onEnterClientTracking}>
                  登录查完整订单 <PortalEnterIcon size={15} />
                </Button>
              </div>
            </form>

            {onOpenQuickSign && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, paddingTop: 4 }}>
                <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                  货物已到站或送达现场？收货人可免安装客户端直接核验短信签收。
                </span>
                <button type="button" className="mm-text-link" onClick={onOpenQuickSign}>
                  <ClipboardCheck size={14} /> 前往现场快捷签收
                </button>
              </div>
            )}

            {fieldError && (
              <Alert tone="danger" title="请核对查询信息">
                {fieldError}
              </Alert>
            )}
          </div>

          {result?.status === "found" && (
            <div className="mm-surface-card" style={{ display: "grid", gap: 20 }}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
                <div>
                  <div className="mm-meta-row">
                    <Badge tone="info">{result.data.currentStatus}</Badge>
                    {result.data.tradeMode && <span>模式：{result.data.tradeMode}</span>}
                    {result.data.updatedAt && <span className="mm-tabular">最近同步：{result.data.updatedAt}</span>}
                  </div>
                  <h2 className="mm-tabular" style={{ margin: "8px 0 0", fontSize: 20, fontWeight: 600 }}>
                    {result.data.orderNo} · {result.data.origin} → {result.data.destination}
                  </h2>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>预计到达时间</div>
                  <div className="mm-tabular" style={{ fontSize: 15, fontWeight: 600, color: "var(--foreground)" }}>
                    {result.data.etaLabel ?? result.data.etaStatus ?? "待更新"}
                  </div>
                </div>
              </div>
              <Timeline events={timelineEvents} now={Date.now()} label="公开运踪节点时间线" />
            </div>
          )}

          {result?.status === "not_found" && (
            <EmptyState
              icon={<PackageSearch size={22} />}
              title="未查询到匹配的运踪记录"
              description={result.message}
              action={<Button type="button" variant="secondary" size="sm" onClick={onEnterClientTracking}>前往货主中心查询</Button>}
            />
          )}

          {result?.status === "endpoint_reserved" && (
            <EmptyState
              icon={<Truck size={22} />}
              title="公开快捷查单服务正在开通中"
              description={result.message}
              action={<Button type="button" variant="primary" size="sm" onClick={onEnterClientTracking}>进入货主中心查看</Button>}
            />
          )}
        </div>
      </section>
    </div>
  );
}
