/** Legacy import path. All message transitions use the shared implementation. */
import { agentChatState } from '@rental-os/platform-admin/application';
export const { ROOT, uid, fromMessages, visibleMessages, appendNode, updateNode, applyEvent, safeLink } = agentChatState;
export type { AiChatHistoryItem, AiChatMessage, ChatAttachment, ChatModel, ChatRespond, ChatSource, ChatStreamEvent,
  ChatTool, ChatConversation, ChatNode } from '@rental-os/platform-admin/application';
