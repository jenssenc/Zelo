# 普通业务待办

本模块从本人原消息或准确监管原操作读取需求受理、报价查看、治理接手／回复和企业监管说明待办。原询价、报价、工单和监管事项就是业务存储；本模块只生成有限当前投影，不保存第二份待办状态，不创建消息、Task、模型调用或业务动作。原 MM24 分析消费者通过转出入口复用本模块，普通办理不依赖 AI 在线。

浏览器使用正式 `@rental-os/multimodal-core/event-work-items` 出口的同源响应合同。该出口只加载 Zod 与有限字段；稳定意图键与分析摘要在服务端 [identifiers.ts](./identifiers.ts) 沿原指纹生成，不将 Node 密码学依赖带入浏览器。

入口为 [http.ts](./http.ts) → [nest.ts](./nest.ts) → 根已有 [service.ts](./service.ts)。后台与货主消息入口分别要求原 `messages:read` 及准确 operator／client；监管原操作入口要求 `reporting:read`，随后由原报告权限、企业岗位及来源引用核当前说明资格。入口不接受 tenant、actor、权限、Task 领取参数或模型路径。

监管详情也可按原事项进入。在同一 Native 核当前事项与往返，选取最新真实要求的准确修订，再从对应报告收据定位原操作。原号缺失或重复即拒绝。认领或转办后，本轮待办只交给[当前经办人](../../reporting/reply-work.ts)。[监管要求与催办消息](../../reporting/supervision-events.ts)按同一要求修订定位待办，各自核验本人收件。重新要求补充会沿新要求修订产生原意图，已回复／办结只反映当前状态。

[后台消息与事项](../../../admin/communications/work-items.tsx)用 `include=responsibility` 读取当前监管或治理责任。服务端按本轮经办、接手邀请及复核阶段返回有限状态。企业内审、人员标识和姓名留在原业务。经办变动参与释放前复查，原意图键及分析输入摘要沿用原对象和修订。省略参数时沿用原严格响应结构。

[natives.ts](./natives.ts)沿原仓储登记取得同一 SQL／Automation Native，异步前后复核原主体和范围。[postgres.ts](./postgres.ts)只读已确认的原事件、统一索引及本人收件；[receipt-sources.ts](./receipt-sources.ts)继续核原正文、身份、企业、请求指纹和存储域。缺索引或正文、混域和换版均拒绝，不能据此判未执行或换号重办。

三类来源分别位于 [orders.ts](./orders.ts)、[governance.ts](./governance.ts)和[supervision.ts](./supervision.ts)，复用根已有订单、客服及报告权威。[services.ts](./services.ts)只组合这些原实例；根创建一次并交 [module.ts](./module.ts)贡献。结果沿唯一 [contracts.ts](./contracts.ts)，浏览器通过正式 `@rental-os/multimodal-core/event-work-items` 出口消费，包含原对象／修订、当前状态、原号、本人收件及缺件。

`waiting_assignment` 表示原提交尚无企业询价引用；`not_applicable` 只说明该原事件不产生本模块当前待办。未收到消息保持 `not_received`。监管生产者尚未追加原消息时保持 `not_connected`，本模块不补发。当前对象、责任或本人收件在释放前变化会拒绝本次读取；普通办理继续进入本端已登记的原业务页。

正式包与 HTTP 登记不证明真实迁移、数据库、页面、监管投递或 Agent 已验收。039 数据准入、真实宿主与页面核收仍按原任务逐项完成；Task 首启、Runner、成果门禁和 client 多 Agent 留原 [原事件参加者](../platform.ts)。
