/** Explicit evidence read for the saved tenant configuration, never a probe of a draft. */
import { useEffect, useRef, useState } from 'react';
import type { AiTenantModelDevelopment } from '@rental-os/platform-contracts/ai-model-development';
import { ActionButton, Alert, DataTableStatus } from '@rental-os/platform-admin/ui';
import { useLocale } from '@rental-os/platform-admin/locale';
import styles from '../ai-native/AiManagement.module.css';

export function TenantModelEvidence({ identity, revision, candidateChanged, disabled, read }: { identity: string; revision: number;
  candidateChanged: boolean; disabled: boolean; read(revision: number, signal: AbortSignal): Promise<AiTenantModelDevelopment> }) {
  const { locale } = useLocale(), en = locale === 'en-US', say = (zh: string, english: string) => en ? english : zh;
  const flight = useRef<AbortController | null>(null), mounted = useRef(true);
  const [value, setValue] = useState<AiTenantModelDevelopment>(), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => { mounted.current = true; setValue(undefined); return () => { mounted.current = false; flight.current?.abort(); }; }, [identity, revision]);
  const observe = async () => {
    if (disabled || flight.current) throw Error('AI_OBSERVATION_UNAVAILABLE');
    const controller = new AbortController(); flight.current = controller; setBusy(true); setFailed(false); setValue(undefined);
    try {
      const result = await read(revision, controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      if ((result.state === 'observed' ? result.evidence.configurationRevision : result.configurationRevision) !== revision) throw Error('AI_REVISION_CONFLICT');
      setValue(result);
    } catch (error) { if (mounted.current && !controller.signal.aborted) setFailed(true); throw error; }
    finally { if (flight.current === controller) { flight.current = null; if (mounted.current) setBusy(false); } }
  };
  const names = { text: ['文本', 'Text'], streaming: ['流式', 'Streaming'], tools: ['工具调用', 'Tool calling'], structured_output: ['结构化输出', 'Structured output'],
    vision: ['图像输入', 'Image input'], audio: ['音频输入', 'Audio input'], embedding: ['向量', 'Embedding'], reasoning: ['推理', 'Reasoning'] };
  return <section className={styles.section} aria-busy={busy} aria-label={say('已保存模型的能力', 'Saved model capabilities')}>
    <ActionButton variant="secondary" disabled={disabled || busy} label={say('读取原模型能力', 'Read original model capabilities')} onAction={observe} />
    <p className={styles.help}>{say('只核当前已保存配置的原证据，不调用模型或验证尚未保存的草稿。', 'Read evidence for the saved configuration only, without calling a model or probing an unsaved draft.')}</p>
    {candidateChanged && <p>{say('草稿有变更。以下证据不能证明新模型兼容；保存后重新读取并按原入口验证。', 'The draft has changed. Current evidence cannot establish compatibility of the candidate. Save, then read and verify it through the original entry.')}</p>}
    {failed && <Alert type="warning" title={say('当前能力证据不可读', 'Capability evidence is unavailable')}
      description={say('重新读取设置并核对当前权限；本次没有派发模型调用。', 'Read current settings and check access. No model call was dispatched.')} />}
    {value?.state === 'unavailable' && <p>{say('当前没有所选租户模型的原能力记录。请核对服务模式及已保存配置。', 'No original capability record is available for the selected tenant model. Check its mode and saved configuration.')}</p>}
    {value?.state === 'observed' && <>
      <p className={styles.help}>{say('配置修订', 'Configuration revision')} {value.evidence.configurationRevision} · {new Date(value.evidence.observedAt).toLocaleString(locale)}</p>
      <ul className={styles.capabilityList}>{value.evidence.items.map(item => {
        const statusLabel = item.readiness === 'configuration_disabled'
          ? say('配置停用', 'Configuration disabled') : !item.allowed ? say('原配置未允许', 'Not allowed by the saved configuration')
            : item.readiness === 'verified_supported' ? say('原真实证据支持', 'Supported by original live evidence') : say('未核验', 'Unverified');
        const tone = item.readiness === 'verified_supported' && item.allowed ? 'success' : 'neutral';
        return <li key={item.capability}>
          <div className={styles.capabilityCopy}>
            <strong>{names[item.capability][en ? 1 : 0]}</strong>
            {item.recorded && <span>{`${say('原记录修订', 'Recorded revision')} ${item.recorded.observedRevision} · ${item.recorded.mode === 'live' ? say('真实', 'Live') : item.recorded.mode === 'mock' ? say('受控响应', 'Controlled response') : say('未取得证明', 'Not attested')}${item.recorded.applicability === 'historical_configuration' ? ` · ${say('仅对应历史配置', 'Historical configuration only')}` : ''}`}</span>}
          </div>
          <DataTableStatus variant="soft" tone={tone}>{statusLabel}</DataTableStatus>
        </li>;
      })}</ul>
    </>}
  </section>;
}
