/** Shared composer with the original trusted Rental Markdown and marks. */
import { createAgentChat } from '@rental-os/platform-admin/application';
import { ChatMarkdown } from './ChatMarkdown';
import { ToolCall } from './ToolCall';
import { BrandMark } from '../shared/BrandMark';

export const AiChat = createAgentChat({ ChatMarkdown, ToolCall, BrandMark });
export default AiChat;
export type { AiChatProps, ChatSuggestion, AiChatHistoryItem, AiChatMessage, ChatAttachment, ChatModel,
  ChatRespond, ChatSource, ChatStreamEvent, ChatTool } from '@rental-os/platform-admin/application';
