# 公共 Gateway

本模块持有原统一 Gateway 的执行、路由核验、调用准入与派发、容量与期限、模型端口及运输流程。宿主显式提供当前权限、配置与密钥来源、财务单账、审计、媒体读取和业务工具参加者。启用此模块须沿所选宿主的正式装配与权限入口办理。

<a id="supplier-preflight"></a>

## 真实供应商接入前检查

先区分保存配置、目录读取、付费检测和正式调用。注册协议只表示有对应解析程序。每个供应商、代理、模型 ID、场景和版本须各自验证，不能由渠道名称或目录响应推断兼容。

| 线路 | Base URL 后追加的路径 | 鉴权与输出限制 | 兼容条件 |
| --- | --- | --- | --- |
| [OpenAI Chat Completions](../../../ai-native-server/src/runtime/chat-completions.protocol.ts) | `/chat/completions` | Bearer、`max_completion_tokens` | 完整 JSON 或 SSE。流请求带 `stream_options.include_usage`，只支持旧 `max_tokens` 的中转不能直接视为兼容。 |
| [OpenAI Responses](../../../ai-native-server/src/runtime/native-messages.protocol.ts) | `/responses` | Bearer、`max_output_tokens`、`store: false` | 完整响应或具名事件流，须核对最终响应及输出项。不是 Chat 的别名。 |
| [Anthropic Messages](../../../ai-native-server/src/runtime/native-messages.protocol.ts) | `/v1/messages`，已有 `/v1` 不重复添加 | x-api-key、anthropic-version、`max_tokens` | 完整消息或原生消息事件流，核对结束原因、输入输出及缓存用量。 |

OpenAI 线路按上游文档填写含版本的根路径，例如 `https://api.openai.com/v1`，不要粘贴完整的生成接口。原生 Gemini、Azure 专用部署及查询版本参数、区域签名、私网地址和自定义鉴权没有由上述三种协议自动覆盖。经兼容中转接入时，必须分别核对请求、流事件、错误码、计量和账单。代理自身的轮询、重试、降级、模型别名重写或并行竞速不受底座调用键约束。

### 后台动作与计费边界

- [目录与识别](../../../ai-native-server/src/runtime/provider-discovery.service.ts)使用带认证的 GET。获取模型按当前协议请求一次，识别协议最多尝试两种鉴权。只返回候选，最多 200 个 ID，不跟随上游分页链接。两个 OpenAI 协议共享目录地址，不能据此分辨生成接口。识别结果不能直接合并进当前协议的模型选择器。请求仍会将密钥送往填写的目的地，先核对域名和路径，目录是否另收费由上游决定。
- [租户连接检测](../../../rental-legacy-ai-admin/src/tenant-model-settings/AiConnectionCheck.tsx)经[原检测任务](../../../rental-legacy-ai-server/src/runtime/text-capability-probe.application.ts)可产生真实费用。核实已保存的模型和目的地，未保存修改、保存待确认、密钥缺失或已有未结操作时不要启动新测试。核对原结果不启动新推理。文本通过不代表图片、工具、结构化输出、嵌入或流式通过。
- [自带密钥](../../../rental-legacy-ai-server/src/runtime/budget/service-mode-pricing.ts)按原调用和用量计量。[调用次数限制](../../../rental-legacy-ai-server/src/runtime/budget/byok-usage-meter.ts)不封顶供应商账单。测试使用独立项目和新测试密钥，只开一个低价模型，先在供应商侧确认可强制执行的低额上限、无自动充值。只发出告警的预算不能防止超额。不能确认硬限额时停在配置检查阶段。
- [输入计数协议](../../../ai-native-server/src/runtime/input-counting/count-tokens.protocol.ts)支持 Messages，另可由宿主显式启用 `responsesCounting`，对 [Responses 纯文本输入](https://developers.openai.com/api/reference/resources/responses/subresources/input_tokens/methods/count)使用 `POST /responses/input_tokens`。后者不覆盖 Chat、工具、媒体或结构化输出。两条线路分别核对原请求的序列化输入；计数本身也会向供应商发送输入，启用适配不等于允许外发。
- [公共租户账务](../../../ai-native-server/src/runtime/budget/public-tenant-gateway-accounting.ts)的平台托管新调用要求金额报价。[新预留](../../../ai-native-server/src/runtime/budget/gateway-recorded-pricing.ts)须核价格版本、币种、期限、缓存读写费率和独立确认的输入上界 `certified_tokenizer_bound`。供应商计数本身不证明金额上界，尤其 [Messages 明确为估算](https://platform.claude.com/docs/en/build-with-claude/token-counting)。缺乏可靠上界时拒绝新金额预留，不能拿字符数、调用次数或令牌额度替代。原预留仍按原凭据核实实际用量和差额。
- [Chat Completions](../../../ai-native-server/src/runtime/chat-completions.protocol.ts)对实际生成请求体计算摘要，流式和普通请求分别绑定。它不会发起额外计数请求。Messages 只接受已覆盖的文本块、系统指令和登记工具结构，Responses 只接受已覆盖的纯文本输入。无法绑定输入时，公共租户的平台托管请求在申请派发权和并发容量前终止。输入摘要只用于核对材料，不能证明令牌数量。
- [路由发送](routed-model-transport.ts)在凭据、权限等异步复核完成后再次比对输入摘要，发送前同步检查单调时钟期限、取消和容量租约。等待超时只终止本次等待。已标记派发、缺少用量或无法确认原预留状态时，仍须按原调用核对，不能换供应商重发。
- [统一执行器](unified-ai-gateway.service.ts)在准入、容量占用和预算预留之前，通过[标准路由适配](routed-model-transport.ts)检查所选协议、流式能力、工具结果支持和结构化输出约束。已提供的计数摘要必须符合格式；缺计数能力时不能伪造摘要。预留返回的定位无效时停止派发，按原调用号核对账务，不自动释放或重新申请。
- [公共结果](public-ai-gateway.service.ts)区分预算明确拒绝和账务待核对。确认拒绝且未派发返回 `failed`；预留应答丢失、关联失败、账务派发状态未明或无法确认释放时按 `unknown` 和 `reconcile` 处理。并发取消或超时不能覆盖 `ACCOUNTING_PENDING`。迟到的预留号仅交给[原预算参加者](../../../ai-native-server/src/runtime/budget/persistent-gateway-budget.ts)核对并处理。已撤权的主体不得取得结果或配置。
- 普通和流式请求共用一次结算与派发完成流程。开始提交结算或登记缺失用量后，即使回执超时，也不并发执行第二次预算处置。发出完成通知后不再改写同一派发为未知。丢失确认时返回 `ACCOUNTING_PENDING`，按原调用、预留和用量凭据核对。尚未开始上述操作时，仍由原清理流程按是否已派发处理。
- 标准协议流只接收文本片段和唯一终态。已经输出文本时，拼接结果须等于终态正文；允许结构化响应只产生终态。重复结束、未知事件、截断或正文不一致时不交付成功，已有的用量凭据仍用于原账核对。
- [路由器](provider-router.service.ts)在派发前核配置、角色和能力证据，显式模型不允许自动改投。受控 HTTPS 运输核对公网地址、证书、DNS、响应尺寸和期限，禁止跟随重定向。429、超时、5xx、截断和解析拒绝都不能据此认定零费用。不要把同一请求改成非流式重发。
- [统一执行器](unified-ai-gateway.service.ts)在派发前申请占用，保留原调用号。流式与非流式都核对用量。可交付的文本与财务结算分别判断。[OpenAI 流式中断可能缺少最后的用量块](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)。缺用量按原记录待对账，停止接收不等于上游停止计费。仅证实未派发才可释放，不能按失败次数推算余额。

### 首次实测顺序

先关掉自动化、付费探测、上游重试及故障改投。用不含客户数据的固定短文本，限制并发为一。经明确授权后，先测单次非流式，记录时间、模型、原调用号、上游请求号、输入输出与缓存用量，并核对上游实际账单。核平后再单独授权流式并对照终止事件和最终用量。任何一步出现多条收费、模型变化、超限、无终态或无法对账，立即停止新调用，按原号核查。不要在真实付费通道主动制造断线、限流、并发和重放。

## 入口与调用链

- [正式模块入口](index.ts)汇总公共实现与端口。
- [C03 facade](public-ai-gateway.service.ts)读取受控场景、复验当前主体与配置，并按公共合同发布结果。
- [统一执行器](unified-ai-gateway.service.ts)保留原 callId、摘要、准入与派发占用、计量收据、单账结算及 unknown 清理。
- [路由](gateway-routing.service.ts)消费宿主的当前主体与配置来源，经[Provider 路由器](provider-router.service.ts)核对当前配置和[能力证据](provider-capability.service.ts)。
- [运输](routed-model-transport.ts)消费注册协议适配器及当前密钥来源，调用前后复验配置，核查结果中的敏感内容，并保留流终止与容量释放语义。
- [账务端口](gateway-accounting.ports.ts)由原持久账参加者实现，Task/Run/Step、价格与原计量证据沿原记录关联。

公共租户调用由[公共 Task Gateway](../../../ai-native-server/src/public-tenant-gateway.ts)显式启用。内部 `TENANT` 主体保留真实租户 ID，工作空间归属为空。它与原工作空间调用共用容量分组和租户去重，Provider 运输前须复核同一 Task、配置、原准入令牌和账务派发状态；用量、失败和 unknown 映射继续使用原合同。

## 业务参加者

[工具格式端口](gateway-tool-policy.ports.ts)提供原严格请求 schema、所需定义、`validateToolRequest(value)` 与 `validateNativeToolCall(value)`。前者返回类型谓词，后者返回布尔值。统一执行器的 `invoke` 与 `stream` 在路由、准入和预算预留前确认工具参加者，缺少时返回 `CAPABILITY_UNSUPPORTED`。C03 facade 继续按受控场景声明允许的调用方式。

[Native 结果端口](model-input/native-tool-result.ports.ts)携带原计划选择器、调用身份、配置与结果摘要。原结果读取器在 `resolve` 与 `assertCurrent` 中核对当前权限、原模型结果和业务收据。Gateway 按该材料执行一次已准入的后继调用，恢复继续核对原操作与原收据。

场景中的 `orderExplainTool` 字段作为历史摘要输入保留。实际工具名、输入及业务结果由注册参加者校验。

Rental 使用[原 C03 facade](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/ai-native-server/src/runtime/public-ai-gateway.service.ts)和[原统一入口](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/ai-native-server/src/runtime/unified-ai-gateway.service.ts)注册[严格工具参加者](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/ai-native-server/src/runtime/gateway-tool-policy.ts)。[私有运输转接](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/ai-native-server/src/runtime/routed-model-transport.ts)提供原 BYOK 配置与 Task 事务见证，原预算参加者沿[账务适配](../../../ai-native-server/src/runtime/budget/budget-gateway-adapter.ts)接入。

## 公共合同与验证

实现统一消费 `@rental-os/platform-contracts/ai-gateway`。[校验接点](gateway-contract-validation.ts)通过 `createAiGatewayDraftSchemas` 与 `validateAiLeafSchemaValue` 复用原严格 schema。`createGatewayContractValidators` 接收可选的业务格式参加者，返回 `isAiExecutionContext`、`isGatewayIntent`、`isGatewayConfig`、`isGatewayResult` 与 `isGatewayEvent`。结果及终结事件中的工具请求逐项通过原 schema 和已注册校验。

原验证入口为 [统一 Gateway](../../../../tests/ai-native-unified-gateway.test.cjs)、[C03 facade](../../../../tests/ai-native-public-gateway.test.cjs)、[路由运输](../../../../tests/ai-native-routed-model-transport.test.cjs)和[路由复验](../../../../tests/ai-native-gateway-routing.test.cjs)。验证按所选包的正式声明及原离线守卫执行，原断言与失败证据继续沿这些入口维护。
