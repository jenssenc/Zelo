/** Original result metadata only. Missing configuration evidence is not proof
 * of zero consumption; financial figures stay in the original usage reader. */
import type { AiTaskModelObservationDraft } from '@rental-os/shared';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';

export function TaskModelSummary({ result, details = false }: { result: AiTaskModelObservationDraft; details?: boolean }) {
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const model = result.model;
  if (!model || model.state !== 'observed') return <p className="operator-caption" role="status">
    {label('原结果未提供完整调用信息；消耗情况请核对原记录与用量。', 'Original call information is incomplete. Check the original usage record for consumption.')}
  </p>;
  const name = model.serviceMode === 'tenant_managed' ? model.model : label('平台托管，具体模型名未提供', 'Platform managed, model name not disclosed');
  const selection = model.selectedBy === 'model' ? label('指定模型', 'Explicit model')
    : model.selectedBy === 'organization' ? label('组织选择', 'Organization selection') : label('原选择未记录', 'Selection not recorded');
  const status = model.resultStatus === 'completed' ? label('模型结果已返回', 'Model result returned')
    : model.resultStatus === 'failed' ? label('模型结果失败', 'Model result failed') : label('模型结果待核对', 'Model result unknown');
  return <section aria-label={label('原调用信息', 'Original call information')}>
    <p className="operator-caption">{model.evidence === 'mock' ? label('模拟记录', 'Mock record') : label('原调用', 'Original call')} · <bdi>{name}</bdi>
      {!details && <> · {selection}</>} · {label(`配置修订 ${model.configRevision}`, `Configuration revision ${model.configRevision}`)} · {status}
    </p>
    {details && <dl className="agent-original-record">
      <div><dt>{label('选择方式', 'Selection')}</dt><dd>{selection}</dd></div>
      <div><dt>{label('费用来源', 'Billing source')}</dt><dd>{model.billingSource === 'platform_ai'
        ? label('平台 AI 原账', 'Original platform AI ledger') : label('企业模型服务', 'Organization model service')}</dd></div>
      <div><dt>{label('原调用', 'Original call')}</dt><dd>{model.callId}</dd></div>
      <div><dt>{label('原步骤', 'Original step')}</dt><dd>{model.stepId}</dd></div>
    </dl>}
  </section>;
}
