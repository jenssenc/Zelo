/** Rental transport adapter. The shared workbench owns model state and preferences. */
import { useAgentModels, type AgentModelSource } from '@rental-os/platform-admin/application';
import { AI_CONVERSATION_DRAFT_VERSION, type AiConversationModelsReadDraft } from '@rental-os/shared';
import type { AiConversationsApi } from '../api/aiConversations';
import { conversationReadAccessDenied } from '../ai-native/conversation-read-errors';
import type { NativeScene } from './native-session';

type Options = Omit<AgentModelSource, 'readCatalogue' | 'accessDenied' | 'scene'> & {
  api: Pick<AiConversationsApi, 'models'>; scene?: NativeScene;
};
export function useConversationModels(start: Options) {
  return useAgentModels({
    ...start,
    accessDenied: failure => conversationReadAccessDenied(failure, false),
    async readCatalogue(signal) {
      if (!start.preset || !start.scene || !start.sceneVersion) throw Error('AI_SCOPE_CHANGED');
      const query: AiConversationModelsReadDraft = { draftVersion: AI_CONVERSATION_DRAFT_VERSION,
        capabilityCode: start.scene, capabilityVersion: start.sceneVersion,
        ...(start.conversationId ? { conversationId: start.conversationId } : { capabilityPreset: start.preset }) };
      return (await start.api.models(query, signal)).catalogue;
    },
  });
}
