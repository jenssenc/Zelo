# 货主助手官网贡献

[工作台助手](../portal/assistant-guide.tsx) 通过客户业务页核对本人记录和获权单位范围。发货资料在本机整理，查运按配置复用[原任务面板](../transport/task-panel.tsx)，支付、签收、逐合同确认和原操作恢复保留在原业务入口。

以下是待装配的通用助手适配器。[index.ts](index.ts) 可消费 Core 的六个 `multimodal.customer-assistant-*` ClientRoute，返回原 `ClientContribution` 与当前会话 `ClientAccessPort`。合并到宿主原同一 Core contribution 和 access 分派；不再创建 Runtime、会话、HTTP或聊天 Shell。

Core 浏览器出口候选为 [customer-assistant/client.ts](../../../../packages/multimodal-core/ai/customer-assistant/client.ts)。正式包出口和根装配由中心负责，当前没有跨包深层源码 import。原 Task/批准/业务依赖、预填编辑与公共客户端路由前缀冲突详见 [模块说明](../../../../packages/multimodal-core/ai/customer-assistant/README.md)。

官网尚无正式的通用客户助手任务和多 Agent 批准入口。工作台关键词匹配和本地填单不会调用模型或代为执行申请。
