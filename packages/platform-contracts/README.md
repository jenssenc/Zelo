# 公共 SaaS 契约

`@rental-os/platform-contracts/ai-gateway` 的 [aiLeafToOpenApi30](src/ai-leaf-openapi.ts) 将原 AI JSON Schema 投影为 OpenAPI 3.0，也可再次接收同一投影。组合时保留 `nullable`、仅 null 的枚举和带原数值的布尔独占边界；非法布尔值、缺少原数值的独占边界、冲突的 null 声明及未知关键字继续拒绝。转换只处理结构，不提供任务、业务或模型执行权；原载荷仍经 [同源叶校验](src/ai-leaf-schema-validation.ts) 核验。

`/ai-collaboration` 定义协作提案和服务端确认的计划。节点仅描述职责、版本与依赖。模型提交的提案不包含执行权、派发键或业务对象读权。

`/events`、`/automation`提供受权事件元数据、规则及执行状态投影，事实信封和规则输入复用Core正式窄出口。[装配/权限/恢复说明](../platform-server/src/modules/automation/README.md)；状态不会授予业务写入权。

运维及原任务消费者从 `/diagnostics` 复用[分层状态、脱敏关联、当前权限投影及同源验证](src/diagnostics.ts)。详细读权威、采样边界和对象接入见[诊断说明](../platform-server/src/diagnostics/README.md)；本合同不赋予历史读取或执行权限。

`@rental-os/platform-contracts` 提供租户、账号、角色、认证、公共设置、文件生命周期、第三方服务标识及原SaaS订阅的正式类型和运行时常量。此包没有运行依赖，不加载 Core、ORM 或 Web 框架。[唯一源码](src/index.ts) · [订阅合同](src/subscription.ts) · [包出口](package.json)

```ts
import { TenantStatus, type PlatformSessionContextResponse } from "@rental-os/platform-contracts";
```

原 `@rental-os/shared` 和 `@rental-os/shared/platform` 再导出同一声明，保留 Rental 与各端既有导入。新增公共消费者使用本包，行业字段继续由所属 Core 契约扩展。[原兼容出口](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/shared/src/platform-identity.ts)

公共成员密码重置和局部角色权限保存分别使用 `ResetUserPasswordRequest`、`SaveRolePermissionsRequest`，复用原人员／角色合同的字段和可选性。旧 `/auth-dto` 的 `SwitchWorkspaceDto` 关联 `LegacySwitchWorkspaceRequest`，仅保留原 `workspaceId` 传输格式；公共认证控制器不挂载空间切换，空间权限和切换结果仍由 Rental Core 裁定。[请求合同](src/index.ts) · [认证 DTO](../platform-server/src/modules/auth/auth-session.dto.ts) · [管理 DTO](../platform-server/src/modules/platform/platform-management.dto.ts)

订阅可从 `@rental-os/platform-contracts/subscription` 单独导入。原 `@rental-os/shared` 继续再导出同一枚举和字段，基础版/PRO、统一期限、金额可空及原请求语义沿SUB专项。Core开通、成员分配和业务权限不由套餐字段代替。

服务端通过 `@rental-os/platform-contracts/request-fingerprint` 使用原确定性 SHA-256 算法。平台审计、文件绑定和 Core 幂等共用这一实现，原 API 路径转接同一函数。该 Node 子出口按需加载，根合同继续用于浏览器及业务类型消费。[指纹源码](src/request-fingerprint.ts) · [原 API 接点](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/common/request-fingerprint.ts)

文件冻结校验从 @rental-os/platform-contracts/file-content-binding 导入，只核原内容摘要、提交路径和稳定存储位置。位置引用不包含凭据或供应商客户端，缺冻结证据返回undefined；不能把文件存在或旧active状态当成已冻结、可读取或允许上传。该Node子出口按需加载，Rental与其他文件消费者共用同一校验。[冻结依据](src/file-content-binding.ts) · [旧文件接点](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/integrations/file-content-binding.ts)

文件上传、完成与下载合同可从 `@rental-os/platform-contracts/files` 导入，根出口也提供同一类型。原shared/infrastructure再导出原八项声明，已有DTO、OpenAPI与客户端消费的字段保持；业务对象归属、文件ACL和冻结证据仍由服务端核验。[文件合同](src/files.ts) · [原兼容出口](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/shared/src/infrastructure.ts)

第三方服务标识从 `@rental-os/platform-contracts/integration-provider` 导入。原 shared/tenant-integrations 再导出同一类型，目录和现有DTO/API字段保持；标识不携带SDK、密钥或调用权限。公共通知结果使用该标识描述原服务商回执。[服务标识](src/integration-provider.ts) · [原兼容合同](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/shared/src/tenant-integrations.ts) · [通知结果](../platform-server/src/common/notification-delivery.ts)

通知目录、发送日志与适配日志从 `@rental-os/platform-contracts/notifications` 导入，根合同及原 shared/infrastructure 再导出同一五项声明。模板内容、业务触发和真实发送由宿主提供，模拟回执仍使用原状态字段；声明不包含业务默认模板或额外授权。[通知合同](src/notifications.ts) · [原兼容出口](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/shared/src/infrastructure.ts)

异步任务的 `AsyncJobSummary`、`CreateAsyncJobRequest` 和打印任务的 `PrintJobSummary`、`CreatePrintJobRequest` 从 `@rental-os/platform-contracts/jobs` 导入，根和原 shared/infrastructure 再导出同一声明。创建、尝试次数、排期、历史状态及可空结果沿原字段；台账登记不授予业务执行权限。存储和日志参加者由宿主提供，打印模板、业务裁定和实际执行由所属业务负责。[作业合同](src/jobs.ts) · [公共台账](../platform-server/src/modules/jobs/job-ledger.ts)

运营邀请、寄件中心和客服邮件从 `@rental-os/platform-contracts/tenant-messaging` 导入，根出口及原shared再导出同一声明。原账号/邀请载荷的`workspaceAccesses`字段保持兼容，由宿主按所属Core核验，公共租户角色与Core使用权分别处理；字段本身不强制新Core采用Rental经营空间。投递状态、邀请原操作键和邮件分页字段保持，公开结果不包含邀请令牌或SMTP凭据。[消息合同](src/tenant-messaging.ts) · [公共应用](../platform-server/src/modules/messaging/README.md)

官方日历来源从 `@rental-os/platform-contracts/official-calendar` 导入，根出口提供同一声明。来源主档、年度不可变版本、原来源快照和轻量摘要归平台；日期字段保留原代码及可选字段，Core自行决定业务采用、营业和价格规则。原Rental/shared继续再导出同名类型，公共合同不依赖Rental日期实体。[来源合同](src/official-calendar.ts) · [Rental兼容与业务采用](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/contracts.ts)

官网演示预约从 `@rental-os/platform-contracts/demo-request` 导入，根及原 shared 出口提供同一声明。匿名提交只返回接收回执，列表为 SaaS 管理能力；平台线索不归属业务 Core，不开放按联系方式查询或匿名回显。[预约合同](src/demo-request.ts) · [原兼容出口](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/workspace/packages/shared/src/demo-request.ts)

原 AI Native 的任务/步骤状态、版本和 Runner 结果从 `@rental-os/platform-contracts/ai-task` 导入，根和原 shared 草案再导出同一声明。它们不包含 Rental 工具、对象或 ORM 类型，不授予任务和业务权限；原字面量及 unknown 恢复语义保持。[任务合同](src/ai-task.ts) · [公共 Runner](../platform-server/src/ai-runtime/README.md)

选装公共工作中心从 `@rental-os/platform-contracts/ai-work-center` 读取操作、原定位和封闭结果 schema。`AI_PUBLIC_WORK_CENTER_ORIGINAL_READS` 给 HTTP 与受控 MCP 共用的 Task／会话摘要及原结果返回组件。租户身份、当前角色与源对象权限仍由实际宿主复验。[同源合同](src/ai-work-center.ts)

协作计划消费者从 `@rental-os/platform-contracts/ai-collaboration` 读取计划版本、角色及节点字段。模型提议和服务端计划使用不同类型，任务、派发键及计划修订由服务端建立。[协作合同](src/ai-collaboration.ts)

同一入口提供原 Step 事件、结果错误及 `createAiStepDraftSchemas`。公共宿主按自己的已发布工具和版本核验；原 Rental OpenAPI 沿原工具枚举生成同一组件，shared 的状态类型保留该枚举。来源引用仍受本端对象与字段授权。[原 Step schema](src/ai-step-draft-schemas.ts) · [持久化消费](../ai-native-server/src/task-steps.ts)

`@rental-os/platform-contracts/ai-task-plan` 提供[原保存计划观察](src/ai-task-plan-observation.ts)及同源封闭 schema。它分别表示原运行计划、已登记步骤和原人类目标，保留保存时的哈希与资源上限，不从当前政策重建历史。最多32次原运行、累计1000个计划步骤；超限只给明确状态，不能把局部窗口当完整计划。未登记、内容已清理和未发布保持不同含义。新版计划可包含下述目标绑定与版本图；该观察不授予工具、批准、租约、财务额度或目标完成状态。

同一出口的 `AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER` 提供 `kind: original-task-plan`、`view: workflow` 和原观察的严格 `schema.parse`。载荷仍是 `AiTaskPlanObservationDraft`，没有第二套计划 DTO。生产者传入准确任务 ID，校验同一任务／运行／步骤关系和1 MiB上限后返回独立副本；Core可复用这一声明。schema本身只验证结构，实际读口与呈现消费者继续核当前身份、Core／容器、原来源和Task水位，不能把任意模型对象解释成原保存计划。

可选 `goalSpec` 投影根运行已保存的目标绑定，与当前运行的计划发布状态分开。`aiTaskOriginalGoalSpec`／`aiTaskOriginalGoalPlan` 从原观察取得该绑定；后继计划尚未发布时仍保留原目标，但不合成执行节点或复制已清理的正文。旧响应缺少该投影时沿已有根计划读取，不补造历史。

`@rental-os/platform-contracts/ai-goal-plan` 提供[GoalSpec 与 PlanGraph](src/ai-goal-plan.ts)的封闭合同、DAG 顺序及原 Run 绑定校验。GoalSpec 指向根 Task 的准确原输入及其修订／摘要，保留冻结范围、原资源来源、上限、自动执行边界和预期完成条件。目标正文仍由原输入 ACL 和保留规则管理，计划不再保存一份提示词副本；没有读取原正文时不能从图节点或模板回填目标。PlanGraph 将节点、依赖、能力／工具版本、检查点及批准要求关联到原 Run／registrationRef，不增加派发队列或执行账。

每次读取带目标的后续计划，都按上一轮的原登记状态校验父运行、修订与保留节点。交付核验按原运行序号和各版发布的执行顺序定位同一能力的最后一个有效步骤，独立分支在图上的排列顺序不影响证据选择。

`isAiPlanGraphSuccessor` 只校验版本结构及原节点保留：已完成、未知和没有可信状态的节点不能换键重跑，替换范围只限待执行节点。它不读取数据库、不授予局部重规划权限，也不验证交付成果。实际发布与每次新动作须由宿主重新核原输入、Core 能力、审批、累计资源和收据；预期完成条件与已取得的核验证据分开。

`@rental-os/platform-contracts/ai-goal-verification` 提供[已声明交付条件的核验观察](src/ai-goal-verification.ts)。响应包含准确原计划与Task水位、逐条件状态及原结果／Core收据定位，最多32个条件；与原计划一起限制在1088KiB内。证据必须对应当前图中该能力的最新有效节点和准确原登记步骤，不得用旧成功节点覆盖新运行的等待或未知结果。只有全部已声明条件均取得原证据才表示条件满足；它不改变Task、不认证模型文字为业务事实，不推断未声明的付款、履约或账结清。来源读取、当前权限及收据真实性由所属服务端原读口复验，schema或证据摘要本身不授予执行权。

原输入操作证据使用 `original_input_core_receipt`，绑定目标的原输入修订／摘要及所属 Core 原操作／收据；存在人工回答时还绑定原问题、回答和后继运行。它适用于原正式操作没有执行 Step 的情况，不创建占位 Step。核验由所属 Core 的原读取器完成，不能用任意可见对象、客户端收据字段或旧条件替代。

业务 Core 的事实引用使用 `resourceType: "core:<coreId>:<resourceKind>"`，例如 `core:example-tickets:ticket`；两个标识各为 1–64 位小写字母、数字和单连字符，且以字母开头。`resourceId` 保留原业务对象 ID，`scope` 与 `basis` 保留真实范围及原结果依据。原六类引用兼容不变；公共 Step 和知识入口共同校验新增格式。格式通过不证明 Core 已安装、对象可读或业务已提交，宿主必须按静态登记的 Core 读取原收据并核当前权限，不把类型名转换成 URL 或任意工具调用。

AI上下文与C03 Gateway从 `@rental-os/platform-contracts/ai-gateway` 导入。调用、结果、事件和Gateway端口以已注册工具请求为泛型，默认不接工具；`createAiGatewayDraftSchemas()`只允许空工具数组，传入Core明确的严格schema后才接受对应工具结构。上下文、配置引用、用量与unknown使用原版本，结构校验不替代当前权限、批准或业务裁定。原shared继续以原订单解释契约特化，并生成完全相同的旧schema。[正式接点](src/ai-gateway.ts) · [工具槽与版本](src/ai-gateway-draft.ts) · [上下文schema](src/ai-context-schemas.ts) · [有限schema读取](src/ai-leaf-schema-validation.ts)

模型配置、原操作收据和用量从 `@rental-os/platform-contracts/ai-usage` 导入，模型目录发现从 `@rental-os/platform-contracts/ai-provider-discovery` 导入。原 C07 版本、严格 schema、金额精度、凭据变更和目录仅元数据语义保持，shared 原出口再导出同一声明及 schema 对象。实际保存由宿主当前授权、原配置/Profile 事务和原键收据裁定。[配置与用量](src/ai-usage.ts) · [目录发现](src/ai-provider-discovery.ts) · [公共配置工厂](../ai-native-server/src/model-configuration.ts)

员工聊天的模型候选及选择从同一 `/ai-gateway` 导入 [模型选择合同](src/ai-model-selection.ts)。目录按当前能力、配置与原能力证据投影，不是管理员提供方目录，也不是调用许可。组织策略不包含平台 profile、供应商或底层模型；具体选择只允许获准的租户 BYOK profile 及其准确修订。选择包含当前策略摘要与配置修订，原请求冻结，派发前由原 Gateway 复核。浏览器可用的选择键仅用于定位和比较，不含密钥、端点或授权；候选为空、读取失败或原选择失效都不能隐式恢复演示模型或改用其他付费提供方。

可用目录的 `choicePolicy` 说明当前选择范围。平台托管返回 `platform_routed`，仅允许组织策略的企业能力返回 `organization_only`，两者都只列出一个自动策略。允许成员指定时返回 `member_choice`。旧目录若省略该字段，客户端不能按候选数量推断锁定。默认选择和当前选择分开呈现，实际使用的模型以原调用记录为准。

原结果的调用信息使用同一 `/ai-gateway` 的[原调用投影](src/ai-model-observation.ts)，保留原 Invocation／call／Run／Step、配置修订、原选择方式、结果状态和费用来源。平台托管仍不暴露底层模型或供应商，企业 BYOK 仅投影原获权模型。选择控件不是实际调用证明；配置快照与缺记录也不证明消耗为零，金额继续读取原财务账。

旧结果查询不默认增加字段。新版读取用[原结果查询](src/ai-original-result.ts)的 `AiConversationTaskResultReadDraft.includeModel: true` 明确请求调用投影；它只影响读取字段，不进入原admission定位、输入摘要、模型选择或计费。原三字段轮次引用及旧响应保持；宿主须配对同版SDK、Controller与OpenAPI。

[助手宿主能力读取](src/ai-assistant-host.ts)报告当前经营空间的 API 已装配哪些原文件和任务控制入口。请求不选择主体或资源。新版页面可请求 `task-control-read` 投影，单独发现已有的原任务控制状态和原操作回执读口；空请求仍返回原字段。只读接入不显示或发出新的控制命令。该响应只供界面呈现，不能作为附件读取、下载、模型外发或任务控制的授权依据。

[任务摘要](src/ai-task-metadata.ts)从根出口复用，状态集合、任务编号／场景搜索、创建时间和最多20个最近定位只收紧当前原任务读取范围。游标绑定全部筛选，不授予共享或跨租户访问；最近任务的名称、状态和正文须重新核权读取。没有参与关系生产者时不能通过管理员角色扩大原 owner 范围。

阅读时从正式类型到 [公共服务](../platform-server/README.md)，再到 [公共宿主](../../apps/platform-api/README.md)。`PlatformTenantSummary.enabledBusinessLines` 是兼容字段，公共身份返回空集合；实际 Core 使用权从当前部署、租户授权及成员分配读取。租户、角色或公共文档存在不会赋予业务工具权限。

构建使用 `npm run build -w @rental-os/platform-contracts`，类型检查使用本包 `lint`。字段变化须核原 shared 出口、生产者、HTTP DTO / OpenAPI 及直接消费者，按 [项目规则](../../AGENTS.md#业务与安全边界) 保存兼容与验证证据。
