/** 现场签收沿原货主中心办理，短信身份与文件接点按当前正式合同显示可用状态。 */
import { ClipboardCheck } from "lucide-react";
import { Alert } from "@/registry/components/alert/alert";
import { Button } from "@/registry/components/button/button";
import { MoveRightIcon } from "./animated-icons";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";
import { QUICK_SIGN_AVAILABILITY_MESSAGE } from "./reserved-api";

export interface PortalQuickSignPageProps {
  initialDeliveryCode?: string;
  onBackHome?: () => void;
  onEnterClient: () => void;
}

export function PortalQuickSignPage({ initialDeliveryCode, onBackHome, onEnterClient }: PortalQuickSignPageProps) {
  return (
    <div>
      <section className="mm-page-banner" data-section="signature">
        <div className="mm-container">
          {onBackHome && (
            <div className="mm-breadcrumb-row">
              <Breadcrumb ariaLabel="当前位置" items={[{ label: "首页", onClick: onBackHome }, { label: "现场签收" }]} />
            </div>
          )}
          <h1>收货人现场签收</h1>
          <p>登录后选择运输合同，打开交付批次，逐行核对实收、拒收、短少和破损数量。办理后可查看原签收回执。</p>
        </div>
      </section>
      <section className="mm-section">
        <div className="mm-container" style={{ maxWidth: 860 }}>
          <div className="mm-surface-card" style={{ display: "grid", gap: 18 }}>
            <Alert tone="info" title="短信快捷签收待接通">{QUICK_SIGN_AVAILABILITY_MESSAGE}</Alert>
            {initialDeliveryCode && <p className="mm-tabular">交接批次码 {initialDeliveryCode}</p>}
            <div>
              <Button type="button" variant="primary" size="md" onClick={onEnterClient}>
                <ClipboardCheck size={16} /> 选择合同与签收批次 <MoveRightIcon size={16} />
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
