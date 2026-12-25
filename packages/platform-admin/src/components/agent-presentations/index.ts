/** 工作台展示组件；运行、授权、原收据和数据均由宿主注入。 */
export { AiChat } from "./ai-chat/AiChat";
export { AgentRun, type AgentRunState } from "./agent-run/AgentRun";
export { fromMessages, visibleMessages, appendNode, updateNode, ROOT, type ChatModel, type ChatRespond, type ChatConversation, type AiChatMessage } from "./ai-chat/chat-state";
import "./layout.css";
import "./workspace.css";
import "./confirmation.css";
