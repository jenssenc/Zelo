import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ActionButton, Alert, Checkbox, DataTableStatus, Input, Segmented, Select, Switch } from "@rental-os/platform-admin/ui";
import type { AiLegacyModelConfigurationReferenceDraft, AiTenantModelSettingsSummaryDraft } from "@rental-os/platform-contracts/ai-usage";
import { aiProviderDirectoryTarget, type AiProviderDirectoryRequest, type AiProviderDiscoveryInputDraft, type AiProviderDiscoveryResultDraft, type AiProviderDiscoveryProtocol } from "@rental-os/platform-contracts/ai-provider-discovery";
import { useAiManagementLocale as useLocale } from '../ai-native/management-locale';
import { fromAiServiceSummary, setAiSettingsMode, toAiSettingsInput, validateAiSettingsDraft, type AiServiceSettingsDraft, type AiSettingsMode } from "./ai-service-settings-model";
import { SettingsSaveSession } from "./settings-save-session";
import { WorkspacePageActions } from "@rental-os/platform-admin/shell";
import styles from '../ai-native/AiManagement.module.css';
import { reviewAiModelSettingsChange } from "./model-change";
import type { AiTenantModelDevelopment } from '@rental-os/platform-contracts/ai-model-development';
import { TenantModelEvidence } from './TenantModelEvidence';

export interface AiServiceSettingsCardProps {
  /** No settings service. Only a separately authorized directory lookup can accept a one-use key. */
  preparationOnly?: boolean;
  onDirectoryRead?: (input: AiProviderDirectoryRequest, signal: AbortSignal) => Promise<AiProviderDiscoveryResultDraft>;
  headerActions?: ReactNode;
  renderConnection?: (props: { identity: string; configurationRevision: number; disabled: boolean }) => ReactNode;
  summary?: AiTenantModelSettingsSummaryDraft | null;
  configId: string;
  expectedRevision: number;
  /** Host must change this for actor, audience, tenant or workspace changes. Not authorization. */
  contextIdentity: string;
  readOnly?: boolean;
  pending?: boolean;
  error?: string | null;
  onSave?: (input: NonNullable<ReturnType<typeof toAiSettingsInput>>) => Promise<unknown>;
  onModeChange?: (mode: AiSettingsMode) => void;
  onDiscover?: (action: 'models' | 'detect', input: AiProviderDiscoveryInputDraft, signal: AbortSignal) => Promise<AiProviderDiscoveryResultDraft>;
  onCapabilities?: (revision: number, signal: AbortSignal) => Promise<AiTenantModelDevelopment>;
  /** Only an explicitly reviewed legacy source; never an imported credential. */
  legacySource?: AiLegacyModelConfigurationReferenceDraft;
}

/** Feature-local preparation card. It has no transport, storage or route side effects. */
export function AiServiceSettingsCard({ preparationOnly = false, onDirectoryRead, headerActions, renderConnection, summary, configId, expectedRevision, contextIdentity, readOnly = false, pending = false, error, onSave, legacySource, onModeChange, onDiscover, onCapabilities }: AiServiceSettingsCardProps) {
  if (onDirectoryRead && (!preparationOnly || expectedRevision !== 0)) throw new Error('Directory setup cannot use a saved profile');
  if (preparationOnly && (summary || legacySource || onSave || onDiscover || renderConnection || onCapabilities || onModeChange))
    throw new Error('Preparation cannot use live model settings');
  const { t } = useLocale();
  const fieldId = useId();
  const identity = JSON.stringify([contextIdentity, configId, expectedRevision, summary ?? null, legacySource ?? null]);
  const initial = () => legacySource || preparationOnly ? { ...fromAiServiceSummary(null), mode: "tenant_managed" as const, protocol: "openai_chat_completions", secretOperation: "replace" as const } : fromAiServiceSummary(summary);
  const [editor, setEditor] = useState(() => ({ identity, draft: initial() }));
  const draft = editor.identity === identity ? editor.draft : initial();
  const validation = validateAiSettingsDraft(draft);
  const [feedback, setFeedback] = useState({ identity, state: "idle" });
  const [reviewed, setReviewed] = useState<string>();
  const [confirmed, setConfirmed] = useState<string>();
  const directoryUrl = onDirectoryRead && aiProviderDirectoryTarget(draft.baseUrl.trim(), draft.protocol as AiProviderDiscoveryProtocol);
  const [discovery, setDiscovery] = useState<{ identity: string; action?: 'models' | 'detect'; result?: AiProviderDiscoveryResultDraft; busy?: boolean; failed?: boolean }>({ identity });
  const flight = useRef<AbortController | null>(null), liveIdentity = useRef(identity);
  liveIdentity.current = identity;
  useEffect(() => { flight.current?.abort(); return () => { flight.current?.abort(); }; }, [identity]);
  const session = useRef(new SettingsSaveSession());
  const usable = Boolean(contextIdentity && configId && Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 && (!summary || summary.draftVersion === "ain-c07-draft-2"));
  const currentState = feedback.identity === identity ? feedback.state : "idle";
  const disabled = readOnly || pending || currentState === "pending" || !usable;
  session.current.bind(identity, onSave, readOnly || pending || !usable || !onSave);
  useEffect(() => { const current = session.current; current.activate(); return () => current.dispose(); }, []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial());
  const candidate = preparationOnly ? null : toAiSettingsInput(draft, configId, expectedRevision);
  const change = candidate && reviewAiModelSettingsChange(summary, candidate);
  // 只保存本次内存草稿的核对标记；密钥不会进入预览、存储、复制或诊断。
  const reviewIdentity = identity;
  const needsReview = dirty && change?.state === "review_required";
  const update = (next: AiServiceSettingsDraft) => { if (disabled) return;
    setReviewed(undefined);
    if (next.mode !== draft.mode || next.baseUrl !== draft.baseUrl || next.protocol !== draft.protocol || next.apiKeyDraft !== draft.apiKeyDraft || next.secretOperation !== draft.secretOperation) {
      setConfirmed(undefined);
      if (onDirectoryRead && (next.baseUrl !== draft.baseUrl || next.protocol !== draft.protocol || next.mode !== draft.mode))
        next = { ...next, apiKeyDraft: '', model: '', models: [] };
      flight.current?.abort(); flight.current = null; setDiscovery({ identity });
    }
    setEditor({ identity, draft: next }); setFeedback({ identity, state: "idle" }); if (next.mode !== draft.mode) onModeChange?.(next.mode); };
  const discoveryState = discovery.identity === identity ? discovery : { identity };
  const models = draft.models ?? (draft.model ? [draft.model] : []);
  const errors = Object.entries(validation.errors).filter(([field]) => {
    if (!preparationOnly) return true;
    if (field === 'apiKey') return !!onDirectoryRead && !!draft.apiKeyDraft;
    if (field === 'model' && onDirectoryRead) return models.length > 0;
    return true;
  });
  const showValidation = errors.length > 0 && Boolean(draft.baseUrl || draft.apiKeyDraft || models.length);
  const canDiscover = (onDirectoryRead ? !!directoryUrl && confirmed === directoryUrl : !!onDiscover)
    && !disabled && !legacySource && !flight.current && !validation.errors.baseUrl && !validation.errors.protocol
    && (draft.secretOperation === 'replace' ? !validation.errors.apiKey : draft.secretOperation === 'retain' && summary?.mode === 'tenant_managed'
      && summary.credentialState === 'configured' && draft.baseUrl.replace(/\/+$/u, '') === summary.baseUrl.replace(/\/+$/u, ''));
  const discover = async (action: 'models' | 'detect') => {
    if (flight.current || !canDiscover || draft.mode !== 'tenant_managed' || (!onDiscover && (!onDirectoryRead || !directoryUrl || action !== 'models')))
      throw Error(t('请先填写有效的协议、Base URL 和密钥。'));
    const controller = new AbortController(); flight.current = controller; setDiscovery({ identity, busy: true });
    try {
      const baseUrl = draft.baseUrl.trim(), protocol = draft.protocol as AiProviderDiscoveryProtocol;
      let result: AiProviderDiscoveryResultDraft;
      if (onDirectoryRead && directoryUrl) {
        setConfirmed(undefined);
        setEditor({ identity, draft: { ...draft, apiKeyDraft: '' } });
        result = await onDirectoryRead({ baseUrl, protocol, confirmedUrl: directoryUrl, apiKey: draft.apiKeyDraft }, controller.signal);
      } else {
        if (!onDiscover) throw Error();
        result = await onDiscover(action, { baseUrl, protocol, expectedRevision,
          secretChange: draft.secretOperation === 'replace' ? { operation: 'replace', apiKey: draft.apiKeyDraft } : { operation: 'retain' } }, controller.signal);
      }
      if (controller.signal.aborted || flight.current !== controller || liveIdentity.current !== identity) return;
      if (result.observation !== 'metadata_only' || !Array.isArray(result.models) || result.models.length > 200
        || result.models.some(model => !/^[\w./:-]{1,256}$/u.test(model)) || !Array.isArray(result.protocols)) throw Error();
      setDiscovery({ identity, action, result });
    } catch {
      if (controller.signal.aborted || flight.current !== controller || liveIdentity.current !== identity) return;
      setDiscovery({ identity, failed: true }); throw Error(t('暂时无法获取供应商信息，请核对地址和密钥，也可以手动填写模型。'));
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const save = async () => {
    const input = toAiSettingsInput(draft, configId, expectedRevision);
    if (!input || !onSave || disabled || needsReview && reviewed !== reviewIdentity
      || change?.state === "revision_conflict" || change?.state === "unsupported_protocol") throw new Error("AI 设置操作不可用");
    if (legacySource && (input.mode !== "tenant_managed" || input.enabled || input.secretChange.operation !== "replace")) throw new Error(t("旧配置替换必须保持停用并输入新密钥"));
    const command = input.mode === "tenant_managed" && legacySource ? { ...input, legacySource: { ...legacySource } } : input;
    await session.current.run(() => onSave(command), state => {
      setFeedback({ identity, state });
      if (state === "request_finished") setEditor({ identity, draft: { ...draft, apiKeyDraft: "", secretOperation: "retain" } });
    });
  };
  const mode: AiSettingsMode = draft.mode;
  return <section className={styles.editor} aria-label={t("AI 服务设置")} data-ai-service-settings="feature-local">
    <div className={styles.toolbar}><Segmented aria-label={t("AI 服务模式")} value={mode} disabled={disabled || !!legacySource} options={[{ value: "platform_managed", label: t("平台 AI") }, { value: "tenant_managed", label: t("自带密钥") }]} onChange={value => update(setAiSettingsMode(draft, value as AiSettingsMode))} /><div className={styles.toolbarEnd}>{headerActions}</div></div>
    {onDirectoryRead ? <p className={styles.help}>{t('当前仅支持读取供应商的模型目录，不能保存配置或发送对话。')}</p>
      : preparationOnly ? <Alert type="info" title={t("当前环境未接入模型配置服务")}
      description={t("仅可临时填写非敏感参数，离开页面即清除。暂不支持输入密钥、读取或保存配置。")}/> : <div className={styles.serviceRow}>
      <div className={styles.enable}><label htmlFor={`${fieldId}-enabled`}>{t("启用 AI 服务")}</label> <Switch id={`${fieldId}-enabled`} checked={draft.enabled} disabled={disabled || !!legacySource || draft.secretOperation === "clear"} onChange={value => update({ ...draft, enabled: value })} /></div>
      <span role="status"><DataTableStatus variant="soft" tone={!draft.enabled ? "neutral" : summary?.mode === 'platform_managed' && summary.availability === "ready" && !dirty ? "success" : summary?.mode === 'platform_managed' && summary.availability === "unavailable" && !dirty ? "error" : "neutral"}>{t(!draft.enabled ? "未启用" : summary?.mode === 'platform_managed' && summary.availability === "ready" && !dirty ? "服务可用" : summary?.mode === 'platform_managed' && summary.availability === "unavailable" && !dirty ? "服务不可用" : "服务未验证")}</DataTableStatus></span>
    </div>}
    {mode === "platform_managed" ? <>
      <p className={styles.help}>{t("平台管理员统一管理供应商、模型和平台额度。")}</p>
    </> : <div className={styles.formGrid} aria-label={t("供应商与模型")}>
      {!onDirectoryRead && <p className={`${styles.help} ${styles.full}`}>{t("自带密钥由供应商直接计费。这里记录调用和用量，不能限制供应商账单。请先在供应商侧设置硬限额。")}</p>}
      <div className={styles.field}><label htmlFor={`${fieldId}-protocol`}>{t("协议")}</label>
      <Select id={`${fieldId}-protocol`} value={draft.protocol || undefined} disabled={disabled || !!legacySource} aria-describedby={`${fieldId}-errors`} options={[
        { value: "openai_chat_completions", label: "OpenAI Chat Completions" }, { value: "openai_responses", label: "OpenAI Responses" }, { value: "anthropic_messages", label: "Anthropic Messages" }
      ]} onChange={value => update({ ...draft, protocol: String(value) })} /></div>
      <div className={styles.field}><label htmlFor={`${fieldId}-url`}>{t("供应商地址")}</label>
      <Input id={`${fieldId}-url`} autoComplete="off" placeholder={draft.protocol === 'anthropic_messages' ? 'https://api.example.com' : 'https://api.example.com/v1'} value={draft.baseUrl} maxLength={2048} disabled={disabled} aria-invalid={showValidation && !!validation.errors.baseUrl} aria-describedby={showValidation ? `${fieldId}-errors` : undefined} onChange={event => update({ ...draft, baseUrl: event.target.value })} />
      </div>
      {!preparationOnly && <div className={styles.field}><span>{t("密钥操作")}</span><Segmented aria-label={t("密钥操作")} value={draft.secretOperation} disabled={disabled || !!legacySource} options={[{ value: "retain", label: t("保留现有密钥") }, { value: "replace", label: t("替换密钥") }, { value: "clear", label: t("清除密钥") }]} onChange={value => update({ ...draft, secretOperation: value as AiServiceSettingsDraft["secretOperation"], enabled: value === "clear" ? false : draft.enabled, apiKeyDraft: "" })} /></div>}
      {!preparationOnly && draft.secretOperation === "replace" && <div className={styles.field}><label htmlFor={`${fieldId}-key`}>API Key</label><Input id={`${fieldId}-key`} type="password" autoComplete="new-password" value={draft.apiKeyDraft} maxLength={8192} disabled={disabled} aria-invalid={showValidation && !!validation.errors.apiKey} aria-describedby={showValidation ? `${fieldId}-errors` : undefined} onChange={event => update({ ...draft, apiKeyDraft: event.target.value })} /></div>}
      {onDirectoryRead && <div className={`${styles.field} ${styles.full} ${styles.stack}`}>
        <label htmlFor={`${fieldId}-directory-key`}>{t('测试密钥（仅限本次）')}</label>
        <Input id={`${fieldId}-directory-key`} type="password" autoComplete="new-password" maxLength={8192}
          value={draft.apiKeyDraft} disabled={disabled || !directoryUrl || discoveryState.busy}
          aria-describedby={`${fieldId}-destination`} onChange={event => update({ ...draft, apiKeyDraft: event.target.value })} />
        <p id={`${fieldId}-destination`} className={styles.help}>{directoryUrl
          ? <>{t('请求地址')}：<bdi dir="ltr">{directoryUrl}</bdi></>
          : t('请填写 HTTPS 根地址，不含 /models 或对话接口路径。')}</p>
        <Checkbox checked={!!directoryUrl && confirmed === directoryUrl}
          disabled={disabled || !directoryUrl || !!validation.errors.apiKey || discoveryState.busy}
          onChange={event => setConfirmed(event.target.checked ? directoryUrl : undefined)}>
          {t('确认将密钥发送到上述地址一次。目录请求是否收费由供应商决定。')}
        </Checkbox>
        <div className={styles.toolbar}><ActionButton label={t('获取模型')} pendingLabel={t('正在获取…')}
          disabled={!canDiscover || discoveryState.busy} onAction={() => discover('models')} /></div>
      </div>}
      <div className={`${styles.field} ${styles.full}`}><label htmlFor={`${fieldId}-models`}>{t("可用模型")}</label>
      <Select id={`${fieldId}-models`} mode="tags" value={models} disabled={disabled} aria-label={t('可用模型')} style={{ width: '100%' }}
        tokenSeparators={[',', '，']} maxCount={20} placeholder={t('选择模型或输入模型 ID，最多 20 个')}
        options={[...new Set([...(discoveryState.action === 'models' ? discoveryState.result?.models ?? [] : []), ...models])].map(value => ({ value, label: value }))}
        onChange={value => { const chosen = value as string[]; update({ ...draft, models: chosen, model: chosen.includes(draft.model) ? draft.model : chosen[0] ?? '' }); }} />
      </div>
      <div className={styles.field}><label htmlFor={`${fieldId}-model`}>{t("默认模型")}</label>
      <Select id={`${fieldId}-model`} value={models.includes(draft.model) ? draft.model : undefined} disabled={disabled || !models.length}
        options={models.map(value => ({ value, label: value }))} onChange={value => update({ ...draft, model: String(value) })} /></div>
      {onDiscover && <p className={styles.full}>{t('获取模型只读当前协议目录。识别协议最多发出两次带密钥的目录请求，不发送测试消息。')}</p>}
      {onDiscover && <div className={styles.toolbar}>
        <ActionButton variant="secondary" label={t('获取模型')} pendingLabel={t('正在获取…')} disabled={!canDiscover || discoveryState.busy} onAction={() => discover('models')} />
        <ActionButton variant="secondary" label={t('识别协议类型')} pendingLabel={t('正在识别…')} disabled={!canDiscover || discoveryState.busy} onAction={() => discover('detect')} />
      </div>}
      {discoveryState.result && <div className={`${styles.section} ${styles.full}`} role="status">
        <p>{t(discoveryState.result.state === 'listed' ? discoveryState.action === 'detect' ? '目录可读不代表能调用模型。请按选定协议重新获取模型，确认价格和限额后再做付费检测。' : '模型列表已获取，请选择要使用的模型。' : discoveryState.result.state === 'empty'
          ? '供应商返回了空列表，可以手动填写模型 ID。' : discoveryState.result.state === 'authentication_failed'
            ? '供应商未接受当前密钥，请核对密钥和地址。' : '供应商未提供可读取的模型列表，可以手动填写。')}</p>
        {discoveryState.result.truncated && <p>{t('这里只显示前 200 个模型；其他模型可手动填写。')}</p>}
        {discoveryState.result.protocols.some(p => p.state === 'candidate') && <p>{t('可能兼容的协议')}：{discoveryState.result.protocols.filter(p => p.state === 'candidate').map(p => p.protocol === 'anthropic_messages' ? 'Anthropic Messages' : p.protocol === 'openai_responses' ? 'OpenAI Responses' : 'OpenAI Chat Completions').join(' / ')}</p>}
        {discoveryState.action === 'models' && <p className={styles.help}>{t('模型目录只提供候选。请先核对供应商单价和硬限额，超时或中断也可能计费。')}</p>}
      </div>}
      {discoveryState.failed && <p className={styles.full} role="alert">{t('暂时无法获取供应商信息，请核对地址和密钥，也可以手动填写模型。')}</p>}
      {showValidation && <div className={styles.full} id={`${fieldId}-errors`} role="status"><Alert type="warning" title={t("请完善配置")} description={errors.map(([, value]) => t(value)).join("；")} /></div>}
    </div>}
    {summary?.mode === 'tenant_managed' && renderConnection && <>
      <p role="status" className={styles.help}>{dirty ? t('配置尚未保存，已暂停付费检测。仍可查看上次结果。') : <>
        {t('检测使用已保存配置，可能产生费用。')} <bdi>{summary.protocol} · {summary.model} · {summary.baseUrl}</bdi>
      </>}</p>
      {renderConnection({ identity: contextIdentity, configurationRevision: summary.configRevision,
        disabled: disabled || dirty || !validation.ok || !!discoveryState.busy || !summary.enabled || summary.credentialState !== 'configured' })}
    </>}
    {error || currentState === "failed" ? <Alert type="error" title={t("AI 设置保存未确认，请核对原操作收据、修订与权限。请勿盲目重试。")}/> : null}
    {!onSave && !preparationOnly && <p role="status">{t("保存能力未提供，当前配置不会写入。")}</p>}
    {onCapabilities && summary && <TenantModelEvidence key={identity} identity={identity} revision={expectedRevision}
      candidateChanged={dirty} disabled={disabled} read={onCapabilities} />}
    {needsReview && <section className={`${styles.section} ${styles.reviewBox}`} aria-label={t("模型变更影响")}>
      <strong>{t("模型变更影响")}</strong>
      <p>{t("待核对字段")}：{change.fields.map(field => t(({ mode: "服务模式", enabled: "启用状态", protocol: "协议", endpoint: "供应商地址", model: "默认模型", models: "可用模型", credentials: "密钥操作" })[field])).join("、")}</p>
      <p>{t("新任务使用确认后的配置。已有任务保留原模型和工具绑定；配置变化可能阻止后续派发，不自动转换历史上下文。")}</p>
      <p>{t("文本、图像等输入、结构输出和工具调用分别核对原能力证据；旧连接测试不能证明新模型兼容。")}</p>
      <p>{t("平台费用、供应商费用与任务累计资源分别核对，切换模型不会重置原额度。结果不明只能读取原结果，不换模型、工具或操作键重做。")}</p>
      <Checkbox checked={reviewed === reviewIdentity} disabled={disabled} onChange={event => setReviewed(event.target.checked ? reviewIdentity : undefined)}>
        {t("已核对变更影响，保存后按原入口验证新配置")}</Checkbox>
    </section>}
    {onSave && <WorkspacePageActions><ActionButton label={t("保存 AI 设置")} successLabel={t("请求已返回")} pendingLabel={t("保存中…")}
      disabled={disabled || discoveryState.busy || !validation.ok || !!needsReview && reviewed !== reviewIdentity
        || change?.state === "revision_conflict" || change?.state === "unsupported_protocol"} onAction={save} /></WorkspacePageActions>}
    {onSave && dirty && <div className={styles.actions}><span className={styles.help} role="status">{t("更改尚未保存")}</span></div>}
  </section>;
}
