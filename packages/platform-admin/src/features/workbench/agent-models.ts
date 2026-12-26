/** Common model catalogue and preference lifecycle. No provider, credential,
 * budget or admission logic. A Core only reads its authorized catalogue. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { aiGatewayModelSelectionKey, isAiGatewayModelSelection, isAiGatewayModelCatalogue, type AiGatewayModelCandidateDraft, type AiGatewayModelCatalogueDraft,
  type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import type { PlatformAgentChatProps } from '../../application-context';
import type { CoreAiConversationPreset } from '@rental-os/core-contracts/ai';

type Presentation = NonNullable<PlatformAgentChatProps['contextDraft']>['presentation'];
export type AgentModelSource = {
  owner: string; chatId: string; scene?: string; sceneVersion?: string; preset?: CoreAiConversationPreset;
  conversationId?: string; location: string | null; routeKey: string; locationVerified: boolean; busy: boolean;
  presentation?: Presentation; current(): boolean;
  readCatalogue(signal: AbortSignal): Promise<unknown>;
  accessDenied(failure: unknown): boolean;
};
type State = { key: string; preferenceKey: string; catalogue: AiGatewayModelCatalogueDraft | null; choice: AiGatewayModelSelectionDraft | null;
  reading: boolean; failure: 'denied' | 'read' | null };
const emptyState = (key: string, preferenceKey: string): State => ({ key, preferenceKey, catalogue: null, choice: null, reading: false, failure: null });
// Only an absent choice can take the default. A stale or unreadable choice
// needs an explicit replacement, including after an older client hands it off.
const presentationChoice = (value: unknown) => value === undefined || isAiGatewayModelSelection(value) ? value : null;
const sameChoice = (first: AiGatewayModelSelectionDraft, second: AiGatewayModelSelectionDraft) =>
  aiGatewayModelSelectionKey(first) === aiGatewayModelSelectionKey(second);
const allowedChoice = (candidates: readonly AiGatewayModelCandidateDraft[], choice: AiGatewayModelSelectionDraft | null | undefined) =>
  choice ? candidates.find(item => sameChoice(item.selection, choice)) : undefined;
function writeChoice(presentation: Presentation, choice: AiGatewayModelSelectionDraft | null) {
  presentation?.update(previous => {
    const prior = presentationChoice(previous?.modelSelection);
    return prior === choice || prior && choice && sameChoice(prior, choice) ? previous
      : { ...previous, modelSelection: structuredClone(choice) };
  });
}
export function useAgentModels(input: AgentModelSource) {
  const required = Boolean(input.preset);
  const preferenceKey = JSON.stringify([input.owner, input.chatId, input.scene, input.sceneVersion, input.preset, input.location, input.routeKey]);
  const key = JSON.stringify([preferenceKey, input.conversationId]);
  const refs = useRef({ input, key, preferenceKey }); refs.current = { input, key, preferenceKey };
  // A null entry records that the next selection must be explicit after revocation.
  const preferences = useRef(new Map<string, AiGatewayModelSelectionDraft | null>());
  const request = useRef<{ key: string; controller: AbortController } | null>(null), mounted = useRef(false);
  const [state, setState] = useState<State>(() => emptyState(key, preferenceKey));
  const stateRef = useRef(state);
  const publish = useCallback((next: State) => { stateRef.current = next; setState(next); }, []);
  const current = () => { try { return !document.hidden && refs.current.input.locationVerified && refs.current.input.current(); } catch { return false; } };
  const read = useCallback(async () => {
    const { input: start, key: startKey, preferenceKey: startPreference } = refs.current;
    if (!mounted.current || startKey !== key || !start.preset || !start.scene || !start.sceneVersion || start.busy || !current()) throw Error('AI_SCOPE_CHANGED');
    const prior = request.current;
    if (prior?.key === startKey && !prior.controller.signal.aborted) throw Error('AI_BUSY');
    prior?.controller.abort();
    const controller = new AbortController(), pending = { key: startKey, controller }; request.current = pending;
    const selected = () => mounted.current && !controller.signal.aborted && request.current === pending
      && refs.current.key === startKey;
    const base = emptyState(startKey, startPreference);
    publish({ ...base, reading: true });
    try {
      const result = await start.readCatalogue(controller.signal);
      if (!selected() || !current() || refs.current.input.busy) throw Error('AI_SCOPE_CHANGED');
      const saved = presentationChoice(start.presentation?.read()?.modelSelection);
      let choice = saved !== undefined ? saved : preferences.current.get(startPreference);
      if (!isAiGatewayModelCatalogue(result)) throw Error('AI_INVALID_MODEL_CATALOGUE');
      const catalogue = structuredClone(result);
      const revoked = catalogue.status === 'available' ? !allowedChoice(catalogue.candidates, choice)
        : ['configuration_changed', 'configuration_missing', 'service_disabled', 'no_allowed_model'].includes(catalogue.reason);
      if (choice && revoked) {
        choice = null;
        if (saved !== undefined) writeChoice(start.presentation, null);
      }
      if (choice === undefined && catalogue.status === 'available') choice = structuredClone(catalogue.defaultSelection);
      if (choice !== undefined) preferences.current.set(startPreference, choice);
      // A changed selection requires a new human choice, even if the latest
      // catalogue now offers an organization default.
      publish({ ...base, catalogue, choice: choice ?? null });
    } catch (failure) {
      if (selected()) {
        const denied = start.accessDenied(failure);
        if (denied) {
          preferences.current.set(startPreference, null);
          if (current()) writeChoice(start.presentation, null);
        }
        publish({ ...base, failure: denied ? 'denied' : 'read' });
      }
      throw failure;
    } finally {
      if (request.current === pending) request.current = null;
    }
  }, [key, publish]);
  useLayoutEffect(() => {
    mounted.current = true;
    const withdraw = () => {
      request.current?.controller.abort(); request.current = null;
      publish(emptyState(key, preferenceKey));
    };
    // The same chat can lose and regain its original location. A previous
    // catalogue must never become usable again while the next read is pending.
    if (!input.locationVerified || !input.busy || stateRef.current.key !== key) withdraw();
    const onVisibility = () => {
      if (document.hidden) withdraw();
      else if (required && input.locationVerified && !input.busy) void read().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      mounted.current = false; request.current?.controller.abort(); request.current = null;
    };
  }, [key, preferenceKey, required, input.locationVerified, input.busy, publish, read]);
  useEffect(() => {
    if (!required || !input.locationVerified || input.busy) return;
    const frame = requestAnimationFrame(() => { void read().catch(() => undefined); });
    return () => cancelAnimationFrame(frame);
  }, [key, required, input.locationVerified, input.busy, read]);
  const view = state.key === key && current() ? state : emptyState(key, preferenceKey);
  const catalogue = view.catalogue?.status === 'available' ? view.catalogue : undefined;
  const candidates = catalogue?.candidates ?? [];
  const chosen = allowedChoice(candidates, view.choice);
  const status: 'loading' | 'denied' | 'error' | 'unavailable' | 'ready' | 'invalid' = view.reading ? 'loading' : view.failure === 'denied' ? 'denied' : view.failure ? 'error' : view.catalogue?.status === 'unavailable' ? 'unavailable'
    : view.catalogue?.status === 'available' ? chosen ? 'ready' : 'invalid' : required ? 'loading' : 'unavailable';
  const choose = (id: string): boolean => {
    const latest = stateRef.current;
    if (!mounted.current || latest !== state || key !== refs.current.key || latest.key !== key || latest.reading || request.current || refs.current.input.busy
      || !current() || latest.catalogue?.status !== 'available') return false;
    const candidate = latest.catalogue.candidates.find(item => aiGatewayModelSelectionKey(item.selection) === id);
    if (!candidate) return false;
    const choice = structuredClone(candidate.selection); preferences.current.set(latest.preferenceKey, choice);
    writeChoice(refs.current.input.presentation, choice);
    publish({ ...latest, choice });
    return true;
  };
  const requireReselection = () => {
    const selected = refs.current;
    if (!mounted.current || selected.key !== key || selected.preferenceKey !== preferenceKey || !current()) return;
    request.current?.controller.abort(); request.current = null;
    preferences.current.set(preferenceKey, null);
    writeChoice(selected.input.presentation, null);
    publish(emptyState(selected.key, preferenceKey));
  };
  return { required, status, candidates,
    choicePolicy: catalogue?.choicePolicy,
    defaultKey: catalogue && aiGatewayModelSelectionKey(catalogue.defaultSelection),
    choice: chosen ? structuredClone(chosen.selection) : null, choose, read, requireReselection,
    reason: view.catalogue?.status === 'unavailable' ? view.catalogue.reason : null,
    canSend: () => {
      const latest = stateRef.current;
      return mounted.current && latest === state && !refs.current.input.busy && current() && key === refs.current.key && latest.key === key && !latest.reading && !request.current
        && latest.catalogue?.status === 'available' && Boolean(allowedChoice(latest.catalogue.candidates, latest.choice));
    } };
}

/** Present the default, the user's choice and the policy independently.
 * Even a locked policy needs explicit reselection after an invalid choice. */
export function agentModelMenu(models: ReturnType<typeof useAgentModels>, en: boolean) {
  const descriptions = {
    runtime_unavailable: en ? 'This capability has no model runtime' : '此工作能力尚未接通模型运行服务',
    configuration_missing: en ? 'Model service is not configured' : '模型服务尚未配置',
    service_disabled: en ? 'Model service is disabled' : '模型服务已停用',
    no_allowed_model: en ? 'No authorized model is available' : '当前没有获准的模型',
    capability_unverified: en ? 'Required model capabilities are not verified' : '模型所需能力尚未通过验证',
    credential_missing: en ? 'Ask your administrator to configure the model service' : '请管理员完善模型服务配置',
    configuration_changed: en ? 'Model configuration has changed' : '模型配置已变化，请刷新后重新选择',
  };
  const modelNotices: Partial<Record<typeof models.status, string>> = {
    loading: en ? 'Reading authorized models…' : '正在读取获准模型…',
    denied: en ? 'You do not have access to this conversation’s model list.' : '当前没有读取此会话模型目录的权限。',
    error: en ? 'Model list could not be read. Refresh it before sending.' : '模型列表读取失败，请刷新后再发送。',
    invalid: en ? 'Choose an authorized model or organization policy again.' : '请重新选择获准模型或组织策略。',
  };
  const modelNotice = modelNotices[models.status] ?? (models.reason ? descriptions[models.reason] : '');
  const policyNote = models.choicePolicy === 'platform_routed'
    ? en ? 'The platform selects the model automatically.' : '平台托管，模型由平台自动选择。'
    : models.choicePolicy === 'organization_only'
      ? en ? 'This capability requires your organization’s model policy.' : '此能力仅允许使用组织模型策略。'
      : undefined;
  const modelChoices: { id: string; name: string; note: string; disabled?: boolean }[] = models.candidates.map(candidate => {
    const id = aiGatewayModelSelectionKey(candidate.selection);
    const name = candidate.display === 'tenant_model' ? candidate.model : models.choicePolicy === 'platform_routed'
      ? en ? 'Platform routing' : '平台自动选择' : en ? 'Organization policy' : '组织模型策略';
    const note = candidate.display === 'organization' ? en ? 'Automatic selection' : '按策略自动选择'
      : en ? 'Use this model' : '指定此模型';
    return { id, name, note: id === models.defaultKey ? (en ? 'Default · ' : '默认 · ') + note : note };
  });
  if (!models.choice) modelChoices.unshift({ id: 'model-unavailable', disabled: true,
    name: models.status === 'loading' ? en ? 'Reading models…' : '读取模型…'
      : models.status === 'invalid' ? en ? 'Selection expired' : '原选择已失效' : en ? 'No model available' : '暂无可用模型', note: modelNotice });
  const selectedModel = models.choice ? aiGatewayModelSelectionKey(models.choice) : 'model-unavailable';
  const modelLocked = models.status !== 'invalid' && (models.status !== 'ready' || Boolean(policyNote));
  return { modelNotice, policyNote, modelChoices, selectedModel, modelLocked };
}
