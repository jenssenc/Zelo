/** Composer model metadata only, isolated by identity/capability/conversation.
 * Original admission owns the choice; this state cannot grant or replay work. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, type AiConversationModelsReadDraft } from '@rental-os/shared';
import { aiGatewayModelSelectionKey, isAiGatewayModelSelection, type AiGatewayModelCandidateDraft, type AiGatewayModelCatalogueDraft,
  type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import type { PlatformAgentChatProps } from '@rental-os/platform-admin/application';
import type { CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import type { AiConversationsApi } from '../api/aiConversations';
import { conversationReadAccessDenied } from '../ai-native/conversation-read-errors';
import type { NativeScene } from './native-session';

type Presentation = NonNullable<PlatformAgentChatProps['contextDraft']>['presentation'];
type Options = { api: Pick<AiConversationsApi, 'models'>; owner: string; chatId: string; scene?: NativeScene;
  sceneVersion?: string; preset?: CoreAiConversationPreset; conversationId?: string; location: string | null;
  routeKey: string; locationVerified: boolean; busy: boolean; presentation?: Presentation; current(): boolean };
type ChoiceSource = 'default' | 'personal';
type Preference = { choice: AiGatewayModelSelectionDraft; source: ChoiceSource };
type State = { key: string; preferenceKey: string; catalogue: AiGatewayModelCatalogueDraft | null; choice: AiGatewayModelSelectionDraft | null;
  source?: ChoiceSource;
  reading: boolean; failure: 'denied' | 'read' | null };
const emptyState = (key: string, preferenceKey: string): State => ({ key, preferenceKey, catalogue: null, choice: null, reading: false, failure: null });
const presentationChoice = (value: unknown) => value === null || isAiGatewayModelSelection(value) ? value : undefined;
const sameChoice = (first: AiGatewayModelSelectionDraft, second: AiGatewayModelSelectionDraft) =>
  aiGatewayModelSelectionKey(first) === aiGatewayModelSelectionKey(second);
const allowedChoice = (candidates: readonly AiGatewayModelCandidateDraft[], choice: AiGatewayModelSelectionDraft | null | undefined) =>
  choice ? candidates.find(item => sameChoice(item.selection, choice)) : undefined;
function writeChoice(presentation: Presentation, choice: AiGatewayModelSelectionDraft | null, source?: ChoiceSource) {
  presentation?.update(previous => {
    const prior = presentationChoice(previous?.modelSelection);
    return previous?.modelSelectionSource === source && (prior === choice || prior && choice && sameChoice(prior, choice)) ? previous
      : { ...previous, modelSelection: structuredClone(choice), modelSelectionSource: source };
  });
}
export function useConversationModels(input: Options) {
  const required = Boolean(input.preset);
  const preferenceKey = JSON.stringify([input.owner, input.chatId, input.scene, input.sceneVersion, input.preset, input.location, input.routeKey]);
  const key = JSON.stringify([preferenceKey, input.conversationId]);
  const refs = useRef({ input, key, preferenceKey }); refs.current = { input, key, preferenceKey };
  // A null entry records that the next selection must be explicit after revocation.
  const preferences = useRef(new Map<string, Preference | null>());
  const request = useRef<{ key: string; controller: AbortController } | null>(null), mounted = useRef(false);
  const [state, setState] = useState<State>(() => emptyState(key, preferenceKey));
  const stateRef = useRef(state);
  const publish = useCallback((next: State) => { stateRef.current = next; setState(next); }, []);
  const current = () => { try { return refs.current.input.locationVerified && refs.current.input.current(); } catch { return false; } };
  const read = useCallback(async () => {
    const { input: start, key: startKey, preferenceKey: startPreference } = refs.current;
    if (!mounted.current || startKey !== key || !start.preset || !start.scene || !start.sceneVersion || start.busy || !current()) throw Error('AI_SCOPE_CHANGED');
    const prior = request.current;
    if (prior?.key === startKey && !prior.controller.signal.aborted) throw Error('AI_BUSY');
    prior?.controller.abort();
    const controller = new AbortController(), pending = { key: startKey, controller }; request.current = pending;
    const selected = () => mounted.current && !controller.signal.aborted && request.current === pending
      && refs.current.key === startKey;
    const query: AiConversationModelsReadDraft = { draftVersion: AI_CONVERSATION_DRAFT_VERSION,
      capabilityCode: start.scene, capabilityVersion: start.sceneVersion,
      ...(start.conversationId ? { conversationId: start.conversationId } : { capabilityPreset: start.preset }) };
    const base = emptyState(startKey, startPreference);
    const previous = stateRef.current;
    publish({ ...(previous.key === startKey ? previous : base), reading: true, failure: null });
    try {
      const result = await start.api.models(query, controller.signal);
      if (!selected() || !current()) throw Error('AI_SCOPE_CHANGED');
      const presentation = start.presentation?.read();
      const saved = presentationChoice(presentation?.modelSelection);
      // Older presentations stored explicit choices only. A default can itself
      // be a named model, and a person can explicitly pick organization policy.
      let preference: Preference | null | undefined = saved === undefined ? preferences.current.get(startPreference)
        : saved && { choice: saved, source: presentation?.modelSelectionSource === 'default' ? 'default' : 'personal' };
      const catalogue = result.catalogue;
      const revoked = catalogue.status === 'available' ? !allowedChoice(catalogue.candidates, preference?.choice)
        || preference?.source === 'default' && !sameChoice(preference.choice, catalogue.defaultSelection)
        : ['configuration_changed', 'configuration_missing', 'service_disabled', 'no_allowed_model'].includes(catalogue.reason);
      if (preference && revoked) {
        preference = null;
        // Even an organization default may be the existing choice shown to
        // this person. Keep the reselection requirement across GUI returns.
        writeChoice(start.presentation, null);
      }
      if (preference === undefined && catalogue.status === 'available') {
        preference = { choice: structuredClone(catalogue.defaultSelection), source: 'default' };
        writeChoice(start.presentation, preference.choice, preference.source);
      }
      if (preference !== undefined) preferences.current.set(startPreference, preference);
      // A changed selection requires a new human choice, even if the latest
      // catalogue now offers an organization default.
      publish({ ...base, catalogue, choice: preference?.choice ?? null, source: preference?.source });
    } catch (failure) {
      if (selected()) {
        const denied = conversationReadAccessDenied(failure, false);
        if (denied) {
          preferences.current.set(startPreference, null);
          writeChoice(start.presentation, null);
        }
        publish({ ...base, failure: denied ? 'denied' : 'read' });
      }
      throw failure;
    } finally {
      if (request.current === pending) request.current = null;
    }
  }, [publish, key]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.controller.abort(); request.current = null; }; }, []);
  useEffect(() => {
    if (!required || !input.locationVerified || input.busy) return;
    const frame = requestAnimationFrame(() => { void read().catch(() => undefined); });
    return () => {
      cancelAnimationFrame(frame);
      if (request.current?.key === key) request.current.controller.abort();
    };
  }, [key, required, input.locationVerified, input.busy, read]);
  const view = state.key === key && current() ? state : emptyState(key, preferenceKey);
  const candidates = view.catalogue?.status === 'available' ? view.catalogue.candidates : [];
  const chosen = allowedChoice(candidates, view.choice);
  const status = view.reading ? 'loading' : view.failure === 'denied' ? 'denied' : view.failure ? 'error' : view.catalogue?.status === 'unavailable' ? 'unavailable'
    : view.catalogue?.status === 'available' ? chosen ? 'ready' : 'invalid' : required ? 'loading' : 'unavailable';
  const choose = (id: string): boolean => {
    const latest = stateRef.current;
    if (!mounted.current || latest !== view || latest.key !== refs.current.key || latest.reading || request.current || refs.current.input.busy
      || !current() || latest.catalogue?.status !== 'available') return false;
    const candidate = latest.catalogue.candidates.find(item => aiGatewayModelSelectionKey(item.selection) === id);
    if (!candidate) return false;
    const choice = structuredClone(candidate.selection);
    preferences.current.set(latest.preferenceKey, { choice, source: 'personal' });
    writeChoice(refs.current.input.presentation, choice, 'personal');
    publish({ ...latest, choice, source: 'personal' });
    return true;
  };
  const requireReselection = () => {
    const selected = refs.current;
    if (!mounted.current || selected.preferenceKey !== preferenceKey || !current()) return;
    request.current?.controller.abort(); request.current = null;
    preferences.current.set(preferenceKey, null);
    writeChoice(selected.input.presentation, null);
    publish(emptyState(selected.key, preferenceKey));
  };
  return { required, status, candidates, source: chosen ? view.source : undefined,
    policy: view.catalogue?.status === 'available' ? view.catalogue.choicePolicy : undefined,
    defaultId: view.catalogue?.status === 'available' ? aiGatewayModelSelectionKey(view.catalogue.defaultSelection) : undefined,
    choice: chosen ? structuredClone(chosen.selection) : null, choose, read, requireReselection,
    reason: view.catalogue?.status === 'unavailable' ? view.catalogue.reason : null,
    canSend: () => {
      const latest = stateRef.current;
      return current() && latest === view && latest.key === refs.current.key && !latest.reading && !request.current
        && latest.catalogue?.status === 'available' && Boolean(allowedChoice(latest.catalogue.candidates, latest.choice));
    } };
}
