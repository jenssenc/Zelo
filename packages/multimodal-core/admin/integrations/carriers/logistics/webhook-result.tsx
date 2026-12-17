/** 标准Webhook普通只读视图；原权限/请求由宿主提供，作用域变化隐藏旧结果，不自建HTTP/凭据/业务操作。 */
import { Alert } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import type { CarrierWebhookOriginalResult } from "../../../../src/integrations/carrier-webhook-results/contracts";
import { carrierWebhookPresentation } from "./webhook-presentation";

export function CarrierWebhookResultView({ request, value, scopeKey, valueScopeKey, busy = false, readOriginal }: {
  request: CarrierWebhookManagementRequest; value?: CarrierWebhookOriginalResult;
  /** 宿主原会话/权限/所选对象的查询范围键，只防旧结果串显，不授予任何读取权。 */
  scopeKey: string; valueScopeKey?: string; busy?: boolean;
  readOriginal?: (request: CarrierWebhookManagementRequest) => Promise<void>;
}) {
  const current = Boolean(scopeKey) && scopeKey === valueScopeKey;
  const presentation = current && value ? carrierWebhookPresentation(request, value) : undefined;
  return <FormSection title="标准Webhook原结果">
    {!current && value && <Alert type="warning" title="当前访问范围已变化" description="旧结果已隐藏，请按当前范围重新核对原引用。" />}
    {!value && <Alert type="info" title="原结果尚未读取" description="按原投递、源事件、连接和目标版本核对，不重新发送。" />}
    {presentation && <>
      <Alert type={presentation.availability === "available" ? "info" : "warning"} title={presentation.title} description={presentation.description} />
      <RecordFacts items={presentation.references} />
      {presentation.transport.length > 0 && <FormSection title="原传输"><RecordFacts items={presentation.transport} /></FormSection>}
      {presentation.reception.length > 0 && <FormSection title="原接收回执"><RecordFacts items={presentation.reception} /></FormSection>}
      {presentation.source.length > 0 && <FormSection title="平台原委托"><RecordFacts items={presentation.source} /></FormSection>}
    </>}
    {readOriginal ? <ActionButton label="读取同一原结果" disabled={busy || !scopeKey} onAction={() => readOriginal(presentation?.recovery ?? { ...request, fields: [...request.fields] })} />
      : <Alert type="info" title="原结果读取入口尚未接入" description="保留完整原引用，待获权读取接通后核对。" />}
  </FormSection>;
}
