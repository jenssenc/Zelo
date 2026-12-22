# 货主助手官网贡献

[index.ts](index.ts) 消费 Core 已生成的六个 `multimodal.customer-assistant-*` ClientRoute，返回原 `ClientContribution` 与当前会话 `ClientAccessPort`。合并到宿主原同一 Core contribution 和 access 分派；不再创建 Runtime、会话、HTTP或聊天 Shell。

Core 浏览器出口候选为 [customer-assistant/client.ts](../../../../packages/multimodal-core/ai/customer-assistant/client.ts)。正式包出口和根装配由中心负责，当前没有跨包深层源码 import。原 Task/批准/业务依赖、预填编辑与公共客户端路由前缀冲突详见 [模块说明](../../../../packages/multimodal-core/ai/customer-assistant/README.md)。

普通任务/已准备字段/逐项确认/原结果页消费公共 UI；完整聊天与结构化预填编辑仍缺公共交互出口，不以此普通页面宣称已交付聊天主流程。
