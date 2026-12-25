# 原 Agent 工作台与 Copilot

租赁助手和经营助手在「技能」页沿用原插件目录的手动业务入口。经页面目录和当前经营空间校验后，才可进入已有业务页面。原业务入口不会作为 AI 工具注册。本人最近对话按原会话修订恢复已查看的轮次，只保留会话内定位，归档、原材料擦除或修订不符时不复用该定位。

订单成果定位带原运行、步骤及订单号，设置成果携带原结果修订。二者不能混用。旧版仅有运行和步骤的链接可重新查证，查到已提交的原件后，业务页返回按确切对象重新读取。

岗位对话列表只接受当前本人、空间、技能场景和原模板版本下的记录。成果列表在本来源内短暂保留续页定位，按当前会话和场景核对，翻页前后复读上一页末条任务。用于翻页的定位不携带成果正文或业务收据。设置与会员资料收据若提供提交时间，打开时须与原收据匹配。核对时间仍单独展示。

本模块保留原管理后台的 Agent 工作台、导航、聊天与工作区、Copilot 侧栏、上下文选择、报价核对和原订单收据界面。页面结构、文案和样式沿用原实现；业务执行、报价、审批和模型运输仍由原服务端负责。

[组合入口](<index.tsx>) 的 `createRentalAssistant({ session, useNavigation })` 接收该宿主已经创建的 `RentalBrowserAdminSession`。返回的 `Provider` 只绑定上下文，不创建 DOM 或第二份身份；原控制台组合保持同一宿主内的 `CopilotProvider → OperatorProvider → 页面` 顺序，各挂一次。共享主入口由下节的准确能力消费者持有唯一 Operator 状态。`CopilotLayout` 包裹原业务内容区，`CopilotSection` 继续供给治理、外观等页面的原上下文插槽。

[宿主适配](<host.tsx>) 复用原 HTTP、会话代次、取消信号和同一个 `AiAdminHost`。导航端口须随实际登记和授权变化更新：

- `routes` 保留完整原页面标识与原路径，包括菜单之外的详情页；这份目录本身不授予访问权。
- `canAccess(route)` 根据当前已登记页面、真实 Core 准入及原用户权限判定。未选装、未登记或撤权均返回 `false`。
- `resolve(originalHref)` 只把原深链接映到当前登记且获权的宿主地址，保留查询参数和片段；无法定位返回 `null`。页面仍沿原 `navigate` 传递会话定位状态。
- `originalPath(currentPathname)` 将当前宿主地址还原成原页面路径，供原上下文捕获、业务锚点和可见性检查使用。

原页面 → [Operator 状态](<ai-operator/OperatorContext.tsx>)／[Copilot 状态](<copilot/CopilotProvider.tsx>) → [原会话运输](<api/aiConversations.ts>) → 原会话、任务和业务 API。显示工件与模型控制通过既有 `ai-native-admin` 接点提供。这里没有新的任务执行器、认证刷新或业务授权。菜单撤回会令保留回调失效并撤下结果；原 unknown 操作键、会话定位和跨标签锁继续由 [NativeOperatorSession](<ai-operator/native-session.ts>) 与 [CopilotOrderSession](<copilot/copilot-order-session.ts>) 保管，恢复只核原操作。

[原会话历史](<ai-native/ConversationHistory.tsx>) 保留默认收起、按需读取与原会话定位；详情、准备、确认、启动和结果仍是原独立步骤。与任务中心共用其目录、读取政策、开业诊断和规则草稿组件，恢复键不加入页面代次。

## 共享 Agent 主入口

工厂提供 [AgentWorkbenchChat](<ai-operator/AgentWorkbenchChat.tsx>)，供 `agentWorkspaceChat` 消费本人目录的准确 Rental 标准模板与原场景。只有原 Assistant、当前目录和场景配对时才使用同一 `OperatorProvider`／`NativeOperatorSession`；目录或 URL 本身不授权执行。共享 `/agent` 不再额外挂一个旧控制台的 Operator 状态，原 GUI 和 Copilot 保持原入口。

原对话历史通过共享左侧呈现插槽读取、分页和选择，聊天不再另放历史标题、选择器、新建或成果开合按钮。草稿按准确能力与会话隔离，新会话取得原收据定位后迁移当前输入，失败或 unknown 保留原文字与操作；成功回复不清除后来编辑或其他对话的草稿。切换、隐藏、撤权和卸载仍沿原取消代次及恢复键，重读只核原操作。

共享外壳在同一内存草稿分区内分别保存待提交字段和显示偏好。订单搜索只保留用户输入的搜索词，GUI 返回后重新读取原订单结果；不将缓存结果当成当前授权。搜索词单独存在时不触发未发送提醒。发送通过原回复核实时，仅清除该次提交的文本修订和字段；相同文本的后来编辑、其他任务及未知回执都不会被清空。身份退出或明确丢弃仍清除整个分区。

右侧通过同一上下文的 Portal 复用 [原任务控件](<ai-operator/NativeOperatorWorkspace.tsx>)：成果、原步骤、审批和记录分视图呈现。候选审阅转到原人工材料；批准、建单、补充、关闭轮次和取消仍使用各自原键与收据。记录复用 [TaskUsageObservation](<../task-center/TaskUsageObservation.tsx>) 的单位、分页、原成本和生命周期读口，不重算费用。没有真实计时不把任务年龄显示为执行秒数；每次实际调用的模型策略从原账读取，不用当前输入框选择替代。

模型答案和[原业务结果](<ai-native/ConversationBusinessResults.tsx>)独立读取。模型结果失败会撤下旧答案并保留明确的失败状态；当前原轮次和 Task 快照仍可核实时，成果区继续提供独立收据读取。原权限／范围拒绝撤下整组材料；模型失败不冒充空成功、不关闭未决受理日志，也不重发模型。Task 或原轮次在读取间变化时拒绝采用该组观察。

配对宿主显式启用 `originalFileDownloads` 后，成果区的[本轮附件](ai-native/ConversationOriginalFiles.tsx)按当前会话与受理读取原文件名、类型、大小和下载引用，前后重核原受理及同一 Task 快照。下载须明确操作并重新核权；短时链接仅留在当前可见实例，隐藏、切换、撤权或到期即撤下。附件可下载不表示模型已读过内容。普通宿主不显示未启用的文件入口；草稿上传与下载分别由 `draftFileUploads`、`draftFileDownloads` 配对原服务，不能因此启用附件模型发送。

共享聊天只有在原 Task 与原轮次快照均已显示且没有正在重读时才记录最近访问；保存前再次检查同一会话、成员及显示帧。点击列表、创建回执和 URL 定位本身不产生访问记录。

原 Task 关联一经确认，[当前会话状态观察](<ai-operator/task-observation.ts>)就从原快照口读取运行状态，包括模型运行期间。共享与原任务中心相同的3秒间隔、10分钟／200次上限及单次6秒读取期限；手动重读暂停该读取者，切对话、离页、隐藏、断网或会话失效结束旧窗口。它只拥有snapshot读口，不派发模型、批准、继续或取消业务。任务结束或读取失败停止自动更新，用户可明确再次读取。

新快照须通过同源[水位校验](../../../rental-legacy-ai-admin/src/ai-native/task-center-reader.ts)；较旧Task／事件水位、相同水位的矛盾投影及后退的Step修订不能回填。状态推进撤下旧模型材料，成果页按准确快照重新核原结果和收据；旧请求晚到时不采用。模型成果重新读取不暂停原审批服务，审批页不自动抢焦点或重建编辑器。任务变化后撤下旧批准材料，保留未发送输入、已发出的原决定／继续键及独立收据核对；关联的新报价须重新审阅原提案才能继续新操作。

报价业务结果按原已登记确认步骤读取，最多20个步骤、每批最多4个并发请求；临时或材料读取失败仅撤下对应收据，撤权则撤下全部。没有原收据不证明未提交，订单收据不证明付款或履约完成。重读只查询原 TaskCenter `business` 口，不批准、启动或核对执行副作用。

从[原订单收据入口](<ai-native/OriginalOrderReceiptLink.tsx>)打开业务页前，重新核同一订单和当前页面权限，再附加公共壳生成的原 Task 定位。“返回原任务”由公共壳重读原 `workspace` 并选择当前已登记目标；没有原来源时保留普通订单导航。进入业务页本身不取消任务、授予接管或批准后继动作。

计划页通过[准确轮次计划消费者](<ai-native/ConversationTaskPlan.tsx>)读取同一原Task保存的运行计划与原人类目标，前后重核admission及当前Task修订／游标。保存计划与已登记执行记录分开，后者保留在记录页；查看不同原运行不重规划或继续执行。读取失败、撤权、隐藏或Task变化撤下旧计划，原输入与操作键不改。只有原请求中的goalText可作为人类目标展示，预设文案和模型答案不能回填；计划不保存一份目标正文副本。新版 GoalSpec／PlanGraph 显示目标来源、版本／依赖、保留步骤和原审批要求。“核验交付条件”复用原TaskCenter当前原证据，只核已声明条件；未记录、待澄清、依据失效及未知保持不同状态。当前计划的核验不套到历史Run，不用图或 Step 终态代替证据。

报价输入在原聊天编辑器中选择“保存报价”或“经审批建单”，同一原轮次保留其交付选择。只保存报价时，详情、执行及成果入口均不提供选单／建单操作，服务端仍独立检查。原参数回答后的报价确认显示准确的任务完成结果；失应答只读原报价和完成事件，缺事件显示“任务完成状态尚未核实”，不能因报价可读就标任务完成。[交付选择](<ai-operator/QuoteDeliverableControl.tsx>) · [原报价确认](<ai-native/ConversationQuoteConfirmation.tsx>)

[保存计划视图](<../task-center/TaskSavedPlans.tsx>)将根目标及其交付条件与当前 Run 的执行图分开。后继尚未发布计划时仍显示原目标，并明确当前计划状态；不把空计划、模型答复或历史报价失效解释为目标成功。

记录页的[原运行恢复控件](<ai-native/ConversationTaskRecovery.tsx>)复用 TaskCenter 的唯一恢复服务与跨标签原键。读取目标前后核准确会话轮次，原请求、Task修订／状态／事件水位须与当前观察一致；可提交动作仍由原服务端政策提供。已准备的恢复材料在Task观察变化后失效，历史视图只读；已发送操作及原收据不会因刷新换键。恢复／接管使用原计划、CAS和执行围栏，租约切换后仅核对原结果，不重新派发未知动作。它不建立跨人员委托或全目标GUI接管状态。

成果页可明确点击“核对业务与用量”，读取同一原Task的交付条件核验、独立业务收据和任务成本汇总，显示条件证据、任务进度、已登记提交步骤的收据情况及原调用账。条件核验与原快照须是同一Task修订／水位／场景；来源失效或旧读返回不能回填。成本仅覆盖原汇总的登记窗口，不从页面行数累计费用或把金额、tokens、calls混算；零条记录不能证明零消耗，超出窗口不显示全量结论。条件或用量源暂时失败保留独立可核的业务收据，权限／范围拒绝撤下整组；结果在准确Task水位下采用。该核对不发布新的“目标已完成”状态，付款、履约和账结清须分别取得原证据，不扩展已声明条件的含义。

输入框从[当前会话模型目录](<ai-operator/conversation-models.ts>)及[原运输](<api/aiConversations.ts>)读取本能力获准的候选。模型菜单保留组织策略或获准BYOK模型及只读刷新，原选择按身份／能力／对话隔离。刷新不重挂聊天、不清除输入、不替失效选择作决定；读失败或过期时禁发，用户须明确选择当前候选。组织托管不暴露底层模型和供应商，目录缺失不显示内置演示厂商。

回复中的模型标识和右侧[原调用摘要](<ai-operator/TaskModelSummary.tsx>)读取结果自己的 Invocation／配置依据，发送期间只显示待核对信息；后续输入框选择不能覆盖历史回复。组织托管显示组织策略，BYOK显示原企业模型，模拟记录明确标注。配置存在和调用信息缺失都不证明零消耗，费用继续使用原用量读口。

新版结果客户端明确请求 `includeModel: true`，与同版后端读口配对；该选项不进入admission、原请求内容或财务摘要。旧查询保留原响应字段，未提供调用信息时按缺项呈现，不以当前选择补齐。

工厂返回的 `agentTaskSources` 由[原任务来源](<agent-task-source.ts>)读取同一 TaskCenter API，宿主显式传给共享应用并登记原 `ai-tasks` 页面。双Core宿主仅在清单选有AI入口时配对原助手页面与来源，不以UI开关加载后端。任务点击传递原 `conversation`、`admission`、`task` 定位，Native每次重读同一轮次并核原Task；非当前轮次只读，不自动打开该对话的新轮次。找不到当前模板时保留原任务GUI入口。

显式发送先在原busy范围重读模型目录，再将选择交原受理。模型变化由服务端原权威复核；原拒绝结果核准后仅关闭对应admission日志，输入仍保留。应答未知、无轮次或普通错误不关闭日志、不改变操作键。后续调用继续从原请求取回选择；已派发的调用和实际收据不随输入框切换。模型目录、预算准入、模型调用及实际成果的验收分别记录，前端候选不授予执行权。

原历史按同一 Core／模板／版本读取；摘要已变化的会话只读核对，不能附带新轮次或执行权。实际新装仍须同版标准 Core、公共 AI 数据和生成 Client、原发布配置、企业分配、场景／任务／计划政策及 Gateway 预算；浏览器代码和类型通过不替代这些部署与真实链路条件。

浏览器构建还须预构建正式CJS出口 `@rental-os/rental-core/ai`，公共后台构建接点负责同源 `core-contracts/ai` 与 `/ai/http`。原Rental与CRM双Core Vite入口已配对；单CRM不加载Rental元数据，不用复制TS别名改变合同运行时身份。该元数据出口不安装或启动Runtime。

工厂同时提供 [日历入口](<ai-native/CalendarSourceEntry.tsx>)、[规则入口](<ai-native/RuleSourceEntry.tsx>)、[未发送通知草稿](<ai-native/NotificationDraftFlow.tsx>) 和 [品类助手](<ai-native/CategoryAssistFlow.tsx>)，供原页面插槽消费。日历与规则使用同一已绑定的任务中心；通知保留租户会员敏感字段权限。品类平台模式读取原 SaaS 身份并允许无经营空间，经营空间模式读取同一租户与空间身份；草稿、发布、政策、准备和采用分别确认，未知结果继续核原操作。

归档组件、动画、CSS 和来源许可保留在 [Agent archive](<../../../platform-admin/src/components/agent-presentations/SOURCE.md>) 与 [Copilot archive](<../../../platform-admin/src/components/presentations/copilot/SOURCE.md>)。构建宿主必须沿用原 `copilotArchiveStyles` 隔离，识别底座 `presentations/copilot/ai-side-panel/side-panel.css` 的路径，并在业务内容区保留 `data-admin-content` 边界；不得直接把归档全局 reset 应用到业务表单。

[原控制台历史测试](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-console-history.test.cjs>) 检查会话原键、迟到读取、隐藏／卸载、当前菜单撤回、同一运输及原语言显示。此类离线检查不代替正式组合后的浏览器页面、样式和实际权限验收。
