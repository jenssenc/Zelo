# Rental 任务中心

本模块保留原任务中心及 Rental 规则、日历、开业、会员、通知和经营待办页面。只组装原业务消费者，不创建认证会话、业务权限、模型调用或第二套任务执行器。

## 入口与宿主

[入口](<index.ts>)导出 [TaskCenterPage](<TaskCenterPage.tsx>) 和[原请求端口组装](<runtime.ts>)。宿主先用同一个 RentalBrowserAdminSession 创建 [Rental 助手上下文](<../assistant/host.tsx>)，再由已有 RentalAssistantHost 包裹页面；本模块通过 useRentalAssistant 复用其请求、会话代次、取消信号和当前登记导航。Core 路由、菜单及权限仍由宿主登记。旧组合后台沿[原路由](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/app/AppRouter.tsx>)和[原助手适配](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-operator/legacy-host.tsx>)消费下表中的窄入口。

通用 AI 工作台、管理语言、样式、原任务读取契约和模型操作继续来自 [ai-native-admin](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/packages/rental-legacy-ai-admin/README.md>) 正式出口；公共 AI 包不反向导入 Rental。九个对话页面及订单交接仍属于 [assistant](<../assistant/host.tsx>)，任务中心与它们共用同一上下文。

## 页面与原业务链

| 页面或片段 | 职责 |
| --- | --- |
| [AutomationExplanation](<AutomationExplanation.tsx>) | 原待办解释与只读事实 |
| [AutomationPolicySettings](<AutomationPolicySettings.tsx>) | 自动化政策原确认、保存及恢复 |
| [AutomationRefundRecords](<AutomationRefundRecords.tsx>) | 退款原记录与核对入口 |
| [AutomationReviewSection](<AutomationReviewSection.tsx>) | 经营待办分区与登记导航 |
| [AutomationReviewWorkbench](<AutomationReviewWorkbench.tsx>) | 经营待办原授权和任务准备 |
| [BusinessOutboxObservation](<BusinessOutboxObservation.tsx>) | 业务失败待发箱只读观察 |
| [CalendarDraftPreparation](<CalendarDraftPreparation.tsx>) | 日历草稿原准备和恢复 |
| [EntrySceneCatalog](<EntrySceneCatalog.tsx>) | 原场景目录与可见范围 |
| [MemberNameFlow](<MemberNameFlow.tsx>) | 会员姓名原提案和再确认 |
| [NotificationChangeFlow](<NotificationChangeFlow.tsx>) | 通知配置原提案和再确认 |
| [OpeningIntegrationStatus](<OpeningIntegrationStatus.tsx>) | 开业集成状态纯展示 |
| [ReadinessDiagnosticsCard](<ReadinessDiagnosticsCard.tsx>) | 原开业诊断及九分区人工入口 |
| [TaskCalendarDraft](<TaskCalendarDraft.tsx>) | 原任务日历材料与草稿 |
| [TaskCenterPage](<TaskCenterPage.tsx>) | 列表、筛选、分页、历史及任务详情 |
| [TaskFaultObservation](<TaskFaultObservation.tsx>) | 原错误、限流和外部结果观察 |
| [TaskOpeningProposals](<TaskOpeningProposals.tsx>) | 开业分区候选、差异与原提案恢复 |
| [TaskOutcomeObservation](<TaskOutcomeObservation.tsx>) | 原任务结果与依据观察 |
| [TaskReadPolicy](<TaskReadPolicy.tsx>) | 原任务读取政策确认及回读 |
| [TaskRecovery](<TaskRecovery.tsx>) | 原任务取消、继续、接管及原步骤结果定位 |
| [TaskRuleDraft](<TaskRuleDraft.tsx>) | 原任务规则材料与草稿准备 |
| [TaskRuleDraftView](<TaskRuleDraftView.tsx>) | 规则差异纯展示 |
| [TaskUsageObservation](<TaskUsageObservation.tsx>) | 原用量、计费和运行时序观察 |

页面 → 同目录原 session/reader → [API 工厂](<api/aiTaskRecovery.ts>)及 runtime → 原 HTTP Controller、Guard、ALS 和业务服务。规则与日历仍读取原引用和历史材料，准备、批准、提交与原收据读取各自保留。会员、通知入口继续由[会员模块上下文](<../membership/page-context.tsx>)和原业务消费者约束；本模块不会扩大跨空间或租户会员权限。

[任务中心](<TaskCenterPage.tsx>)保留原筛选、日期、游标、折叠和明确启动的有界跟随；列表按原 `readValidity` 和 30 秒本地读窗限制行与续页锚点，过期行撤下，锚点过期或被服务端拒绝时回到第一页，网络失败重试当前页。列表翻页、到期和临时故障不关闭独立选中的任务。详情在展示前按精确 Task 重读原本人摘要并核对快照，最多保留从请求开始计时的 30 秒及摘要更早的原读期限；到期或隐藏页面撤下旧正文，保留同一任务的明确重读入口。审批、人工草稿与恢复区独立核各自原权限、提案期限和操作引用，不以列表行或本地读取期限决定执行许可，也不因详情到期而卸载并丢失人工输入。对话历史日志键仍只含租户、空间与用户 ID，外层当前会话另查代次。切换任务、会话失效或明确撤权时，旧读取和旧事实按原流程撤回。unknown 只读同一原操作，不更换操作键或自动重发写请求。

传统任务中心与独立历史共用[原任务读取器](original-task-reader.ts)。快照或原模型正文不可读时，仍可显示经同一 Task 精确核对的本人摘要；原确认历史和结果依据拒绝时，重核该摘要后再决定是否撤下任务。摘要的当前修订、读期限或原模型结果的来源无法确认时撤下受影响的旧正文，保留同一 Task 的读取入口；已确认任务撤权则关闭该详情。按原模型操作定位时，失败仅回到该 Task 的摘要，不切换到另一份结果。

保留页签的活动状态来自底座正式 `WorkspaceHeaderActiveContext` 出口。切出及再次进入各自建立新的阅读代次，停下跟随并废止旧回调；任务选择与列表条件保留，旧正文需要明确重读。页面隐藏或读取政策代次变化同样释放独立办理区的上一次会话；人工草稿及未确认操作仅沿原身份范围的内存和操作日志恢复，回到页签不自动批准、恢复或重发业务。

[原任务只读页](OriginalTaskPage.tsx)接受单个 `taskId` 直达原详情。直达无需读取任务集合。原结果正文、来源和业务收据各自沿原权限读取，字段读取遭拒后先核同一原任务，仍获权时保留其快照和其他可读材料。原任务读取遭拒则清除该页内容，可返回当前获权的原列表。选中原任务后，详情的本次读取最多保留 30 秒；到期中止在途的详情和收据读取，撤下已打开的材料。可以重新读取同一个任务，收据仍按原入口单独核对。

同一成员和经营空间发生已观察的原事项变化时，只读任务页释放旧结果及在途读取，再按同一 Task 和明示选中的结果／收据定位重新核对。列表保留已应用筛选，从第一页重读；参与列表发起翻页或换筛选后，原页面的刷新不能把旧筛选写回。本人和参与列表在当前页重读或翻页时保留搜索框中尚未提交的文字，查询和返回定位仍只使用已应用筛选。离开当前列表、浏览器前进或后退及会话范围变化时撤下输入草稿。传统任务中心的人工编辑和执行仍由各自入口维护。

已打开的传统任务中心也消费这个同成员、同空间的变更信号。它撤下旧列表并重读同一筛选和仍有效的分页；有详情在读时也沿同一选中 Task 重读，从未打开的列表或到期后已撤下的详情不会因提示自行打开。原工作变化或其他浏览器标签核到原收据时，已展开的审批、报价复核与补充区重新核对原材料后方可办理，原操作键和人工差异保留。原 API 先把应答交回发起页，再发送刷新提示，避免页面在核对应答前废止自己的读取。之后确认 Task 修订变化仍会撤下旧材料。只有原 Task 独立读口确认不可见时才清除任务选择及其受保护的草稿。

若用量、计划、审批等分区被原读口或原操作拒绝，关闭该分区并单独核对所选 Task 的原摘要。核对时暂停所选任务的旧页面读取，已应用的列表筛选与分页仍可用。原摘要复权成功后同一任务继续可读，各分区再核自己的权限，原操作仍按已有键核对；原读口明确拒绝该 Task 时清除选择和该 Task 的受保护草稿。原摘要暂不可用时保留选择并提供重新核对，不显示上一次的详情或办理内容。

原任务与登记关系的只读页只核当前 Core 成员分配，不借用 `ai-tasks` 页面所需的订单、创建、价格或参数管理权限。服务端仍逐次核当前主体、Task／关系、字段投影及原业务或来源 ACL；普通任务中心和新建、审批、执行入口维持原准入。

原收据从同一 `business` 读口按 `receipt_locators` 请求有限步骤定位。服务端核原摘要权、原步骤权、当前任务归属和原业务收据权限；超过 20 条时返回获权的有限部分并标明覆盖不全。手动读列表，或打开业务页前发现原收据变化、失权时，页面撤下旧观察，逐份重读原收据，再复核 Task 修订与各步骤的版本和权限。只发布本轮读回且仍获权的观察；同一 Task 修订下一份收据失权或暂不可读不会挡住本轮已核的其他收据。Task 换版或定位重读失败时撤下整组，等待重试。选中一份后，[指定原收据页](OriginalTaskExactReceipt.tsx)以同一 Task／Run／Step 直接重读原 `business`，不受列表上限和事件读权影响。其原引用不可读、订单编号或设置结果修订不符时，不改读其他步骤或修订。旧链接仅含运行和步骤时，仍可沿原读口查询；一旦展示已提交收据，进入业务页前须核对相同对象和版本。按当前成员、空间、任务还原精确返回定位失败时，不能用列表筛选或空状态代替。打开经复核的原订单或业务配置后，页头返回把同一收据的定位带回登记的原读页，保留已应用筛选和设置收据的原结果修订。导航和原读页仍按当前权限核对；不能确认原返回入口时可留在收据页重试。

[会员姓名变更收据](OriginalTaskProfileReceipt.tsx)在原任务与首页成果沿 `member_profile_receipt` 核对。同一 Task／Run／Step 中原批准和原提交分别展示，未观察到收据不说明未执行。打开登记的个人会员资料前重读该收据；业务页返回时只保留同一 Task、Run、Step、收据号及结果修订，并按当前主体复权。指定收据失效不改读其他收据；历史收据不展示姓名或当前会员资料，也不重发原操作。

首页成果、传统任务中心和原收据列表在已有已提交订单收据时，保存同一 Task、Run、Step 和订单编号。原业务往返带回同一定位，目的页继续调用原业务收据读口；实际核到的订单不同或原收据已不可核实时，提示无法核对同一份收据。旧链接和待核操作仍可按原 Run／Step 查询；设置收据仍保留各自的结果修订。

[原成果来源](../assistant/agent-task-source.ts)按本来源登记的准确场景筛选。候选与返回前的复核使用同一场景条件，沿用原本人权限。参与关系只授权任务摘要，不向参与者提供本人对话或成果正文。首页原成果候选也包含仍在运行或等待下一次补充的任务。先前 Run 的原分析、方案或业务收据仍须各自通过原读取和同一 Task 的前后复权；Task 继续运行、等待输入、取消或失败都不等于该原结果不存在，也不证明任务全部完成。没有核到原结果的候选不生成成果，读取覆盖不足保持明确提示。

原任务的“确认记录”可另外读取会员姓名任务的暂停、继续和阶段回执。即使短期执行策略到期，也按当前会员对象权限、原步骤与原事件读权核对；阶段回执不证明姓名已经更新。待处理中的“结果待核对”可从同一 Task／Run／Step 单独核对业务提交。原待办失效后，原记录入口仍会重读同一原步骤的较新修订；不会重新打开待办或换看其他步骤。有唯一留存的模型结果时可打开其准确记录。查到已提交的业务收据才打开准确记录，并保留原订单编号、设置结果修订或会员收据编号和修订。原收据读取失败后，只有同一原步骤再次复权才继续显示该步骤；收据单独提示暂不可读、待核对或未观察到，均不重试原操作。

[会员姓名待确认事项](TaskCenterPendingApproval.tsx)从原 Task、确认步骤和有效提案取得。首页和待处理列表只使用提案定位；打开指定原提案后才核对姓名差异及当前期限。在业务页查看同一会员前重读该原提案，返回时只带同一任务和提案修订，重新核对；已决定、失效或失权时撤下旧材料，仍可按原读权核对同一任务和决定收据。批准与提交由原会员姓名入口负责，核对页不会自动开启其他会员修改或重新提交。原入口收到写入响应或观察到原决定／收据后，沿同一成员和工作空间通知已打开的待处理列表重读。

原待审提案或补充问题不再有效时，可在同一任务下用[原事项收据](OriginalTaskStoredReceipt.tsx)按该提案或问题的准确修订查询。即使浏览器没有保留原操作键，服务端也可在原决定或回答记录中定位当前本人收据，再经原 Task／步骤／来源权限复核；页面只显示收据摘要。分页交付前逐条复核原收据及续页见证；一条失权只撤下该条，暂不可用或修订变化标记部分未核，其余复核通过的收据保留。撤下记录后，在同一读取上限内继续核剩余候选。只有本轮仍获权的原收据见证才能产生续页。Task 失权或换版拒绝整页，原分页锚点失效从首页重读；锚点暂时无法核对时可重试该页。没有观察到收据不证明未提交，已有原操作键仍按原入口核对。权限失效、页面或阅读代次变化会撤下结果；查找不会批准、提交回答、续跑或调用模型，也不返回原回答和模型正文。原键核对或精确提案／问题修订读取确认收据存在后，会提示同一成员和空间的待办与首页复查；会话核验中断、取消、空收据和收据列表不会产生该提示。已进入只读的收据页不会因这次读取主动撤销自己的阅读代次。

从待审或待补充链接打开时，若原材料无权或暂时不可读，页面重新核对同一 Task 的摘要。摘要仍获权时，可按所选提案或问题的原修订查找收据，收据继续独立核权。响应到达时本地读期限已结束，会撤下办理材料并提示重新核对；这不证明原事项已经处理或已经到达原截止时间。首次读取或重查途中收到原收据提示时，立即废止该次办理材料读取；已经稳定进入只读收据的页面保留当前结果。若同页先前已核实该事项有效，随后确认它不再待处理，自动查找一次同一原修订的收据；查找失败可手动重新核对。会话或范围失效时撤下读取。办理控件仍要求当前待审提案或补充问题核对成功。

只有 Task 编号时，从[原任务记录](OriginalTaskPage.tsx)可分别打开[原审批决定和原补充回答](OriginalTaskStoredReceipts.tsx)。传统任务中心在已核对同一 Task、且独立原页可读时也提供该入口。两个列表各走原 `decision-receipt`／`input/receipt` 的只读分页形态，每页最多三条，按原记录时间和稳定编号排序。原数据库行只用于查找，交付前仍逐条经原读口复核；拒绝不会暴露条目或计数，临时失败或超出本次核对范围会标明覆盖不全。续页只从已展示的获权收据推进，锚点失权、Task 修订或页面代次变化后重新核对，某类收据失败不会抹掉其他获权材料。打开一项仍由精确只读页重新核同 Task 和原事项修订。

从收据后页打开准确决定或回答，或进入同一任务的业务 GUI 后返回，[收据列表展示状态](original-receipt-page-location.ts)分别保留两类列表的游标和最近 24 个前页锚点；同时保留原任务集合已应用的筛选。浏览器状态只保存同会话代次、成员、空间和 Task 的分页定位及单调期限，不保存收据正文或原操作键，也不延长授权。返回时各来源重新读取；过期、Task 修订变化或锚点被原读口拒绝时，仅该收据列表回首页，临时故障可重试原页。页面刷新后旧单调锚点回首页，跨成员或空间不恢复。分页不替换当前详情路由或重挂办理组件；返回主任务列表时移除该 Task 的收据焦点和收据分页，其他来源的列表位置继续保留。

没有建单收据的订单解读任务也可打开关联的原订单。先核对原 Task；点击[打开原订单](OriginalTaskOrderLink.tsx)时，沿原订单只读接口重新验证任务、原始输入和当前订单。仅使用同一 Task、原场景版本及当前租户和空间核对通过的订单定位。由宿主打开已登记的订单页，并在原任务来源可用时附上返回定位；订单页继续复核当前权限。打开不代表接管、批准或执行订单动作。

独立原详情可显式核对同一 Task 的原用量账。复用 `usageSummary` 和原 `read_step_terminal` 权限，只显示核对时间及是否仍有账务待核项，不展示金额或逐笔调用。无记录或超出读取上限不能证明零消耗或结清。用量拒绝或暂不可读只撤下用量观察，不影响单独获权的原收据；选择到期或切换任务同时结束该次观察。

独立原详情的原事件区按需调用同一 `events` 读口，每次最多读取 50 条，支持续页、上一页和返回首页。服务端每页在事务读取前后复核 `read_events`；不把完整快照所需的原步骤读权附加到事件读取。页面只保留当前页正文与最近 100 个返回游标，分页不会改变上方原结果选择或触发任务恢复。原事件页回到首页时会立即废止上一页按钮的读意图，等待用户重新读取；原审批决定和补充回答遇到游标失效则各自立即从该收据源第一页重读。游标失效和版本不支持明确显示，不补造已丢失事件；单独的事件拒绝或临时失败撤下事件页，其他原读口继续各自核权。切换任务、隐藏页面、会话变化或原详情读取期限结束时，该页内容与在途读取一并失效。

原快照保留多份模型结果时，可以选择准确的 Run／Step／Result。[原详情定位](original-task-detail-location.ts)只在 URL 保存原 ID，刷新和原订单返回后重新核对同一引用。[指定结果读取](original-task-reader.ts)始终把完整定位交给原 `result` 的 `step` 分支，前后两次复核同一 Task 摘要与期限。完整快照独立按原事件权限读取，只补充获权的任务明细；快照拒绝或暂时不可用时，已通过原终结步骤和来源校验的同一结果仍可显示。指定结果或原收据不会借事件流寻找其他结果。选择失效时保留独立获权的摘要、事件或收据，不改读另一份结果；用户可明确返回默认读取。历史版本不标成最新结果，读取不发模型命令或改变原执行账。旧调用方不传选择参数时维持原首批事件发现方式。

URL 或浏览器返回状态中的原结果、收据及异常定位若格式损坏、重复或冲突，在挂载读取前拒绝，不改读默认材料；用户可返回登记的原任务列表。URL 的明确选择优先于旧返回状态。传统任务中心和参与关系页不把本人原历史详情参数当成普通任务定位；合法的“保留收据、不自动打开模型结果”选择仍可往返。

完整快照还要求事件和原步骤的读权。快照无权、原读口返回资源不可用或暂无法读取时，按当前成员和精确 `taskId` 重读单条原任务摘要。摘要核对成功只显示摘要，刷新仍沿原读取策略。

关系详情的摘要和时间线分别授权；时间线完成后，在最终摘要核对之外再核事件与原步骤策略的同一修订。仅当步骤与最终摘要来自同一原任务版本时交付时间线。服务端按当前关系和原读取策略分别给出摘要与时间线的已知截止时间。打开的详情最多保留一轮 30 秒内核对过的内容，到期撤下对应字段并重读同一任务；仅时间线失效时可保留仍获授权的摘要。关系页恢复焦点或网络时也重读当前读取口。登记的参与来源复用原列表返回状态校验，往返只保留同成员、空间、关系和准确 Task 的筛选及有效锚点。参与来源和关系原读页同时消费已有的同成员、同空间事项变更提示：立即废止旧读取与最近访问回调，保留已提交筛选和准确 Task，列表沿当前锚点重新读取，详情重新核对原关系与字段权限。信号不携带授权，也不能代替服务端撤权检查。核对失败不保留旧内容，明确失权清除详情；用户可开启新一轮复权，详情仍核同一 Task，列表保留筛选并从第一页查起。较早的响应没有截止时间时，仍按 30 秒窗口复核。读取不会触发模型、执行或变更授权。

当原读取服务明确当前部署未装配关系读口时，参与列表、详情和共享任务来源显示未接入。网络故障、存储不可用和没有该证明的旧响应仍显示读取失败并可重试。只有成功读取的空列表表示当前筛选没有获权记录。

关系和独立原读页的本人列表使用原读口给出的任务摘要与续页期限，最多展示到请求开始后的 30 秒；本人续页取页尾和下一条原记录的较早期限。服务端从新查询排除已有原策略明确到期的行；缺策略或查权失败不显示为空。当前页失效可重新读取，游标不可用可返回第一页。本人原读页不新增轮询，失效的行不能打开详情。本人详情交付前重读同一原任务摘要并核对快照；当前选择遇到更早的摘要读策略期限时，撤下详情与附属读取并终止在途请求。读回时摘要核对已超时，或核对期间精确模型结果所依赖的摘要到期，只废弃这次读取，仍可重新核对原记录。原服务明确拒绝继续按原权限处理；收据、事件和用量仍须各自核权。

[任务参与者](TaskParticipants.tsx)在传统本人任务中心提供明确授予和撤销。当前成员须有精确管理权限；按原成员 ID 和期限交原服务核权。参与入口只允许读取摘要。本人原历史页在同一 Task 的摘要授权通过后，可以核对指定成员的关系或未确认变更的原操作回执。历史读取不附加传统任务中心入口权限，仍核精确管理权限、本人、当前空间、原策略及部署状态：已确认暂停新业务可读，部署状态未知时拒绝。已核对的参与状态仅在当前成员选择和本次读取窗口内显示；到期或会话验证中断后须重读，等待变更锁不能延长这次观察。变更沿原入口权限和目标成员核权，已发出但未确认的变更仍保留原操作键。原历史页只在具备管理权限、原任务中心可用时提供跳转，点击后复核同一任务，进入管理页再按原权限读取。历史页本身不能授予或撤销，也不改动管理页保留的浏览器操作引用。切换成员后须重新选择截止时间。变更确认后释放操作锁，再读同一参与关系取得当前修订，便于直接撤销。复读失败时保留已确认结果，仅提示重读；不重发变更。历史回执单独到期，不作为现行授权。

参与管理编辑区按当前成员、空间、任务和页面可见性代次重新挂载。页面隐藏时立即废止旧回调；其他标签页改变同一操作引用时撤下旧参与状态并取消旧读取。返回后只恢复原待核对操作键，不恢复旧成员选择、已读授权状态或自动重发写入。

本人和参与任务的独立原读列表保存原 `AiTaskMetadataWindow` 中的游标及其单调时钟期限。展示列表、打开其中的任务、翻页、重读和接收响应都检查当前锚点；到期后旧行不能再打开，即使返回第一页的界面更新尚未完成。传统任务中心和两处独立列表在收到锚点失效响应时立即废止旧请求代次，避免手动刷新、焦点恢复或重连再次发出这次续页。锚点到期或明确失效时保留筛选，从第一页重新读取；临时失败可重试当前有效页，权限拒绝按原权限处理。返回较早页面也不能重用过期游标。本人列表的有效续页读回空页时仍可按现有筛选回上一页。此重查只影响列表，已经独立核权打开的原详情继续按自身读取期限显示。

原事件和模型结果各自报告无权、暂不可用或结果待核对。事件不可读时，只有当前任务快照中的唯一模型结果及其原运行能够继续定位原结果，结果读取后仍复核同一任务快照。重新读取只核已有原记录。

待处理异常候选包含仍为 `running` 的 Task：步骤提交 `unknown` 与随后暂停 Task 并非同一次提交。`snapshot` 的 `terminal_steps` 视图按原 Task 摘要与步骤权限只读未知步骤；两次所见一致且 Task 仍获权时才显示待办。审批、补充及异常分别读取，任何一项暂不可用只标记部分覆盖。打开[异常原步骤](OriginalTaskUnknownStep.tsx)时，先核对原 Task，再按同一修订重读指定 Step；步骤读口会复核两项读取权限。步骤失权或暂时无法核对时撤下步骤内容，独立核实 Task 仍可读。页面分别显示步骤待核对、完成、失败或取消，不读取事件流或换读同一 Task 的其他步骤。业务是否提交、撤销或结清仍按独立原收据核对，异常定位不授予重试或接管权。

[审批待办](../assistant/agent-task-attention.ts)通过原 `review` 的 `pending_approval` 视图定位登记的原确认步骤。列表和首页只读当前 Task、提案修订和期限所需的定位，不需要事件流权限；订单、设置或会员姓名的审阅材料只由精确审阅入口读取。原决定已处理、提案推进或到期会撤下旧待办，旧链接不会打开另一个提案。原审阅和决定仍按其各自权限执行。

待补充列表同样通过原 `input` 的 `pending_input` 视图只读取问题编号、修订和期限。打开待办时精确核对该次问题，表单由原补充页读取。表单或审阅材料被拒时，当前页立即撤下可办理内容；原 Task 和收据分别重核，材料恢复需要显式重试。

[首页交付摘要](../assistant/agent-task-deliveries.ts)分别核原模型结果、交付条件与业务收据。已登记的报价交付条件沿原目标核验读取，凭同一 Task 修订的核验结果发布已核到的报价、建单或分析摘要。核验给出唯一原分析引用时可精确定位；从旧快照或事件发现模型结果失败，不挡住这些独立核验及收据。某项材料无权或读取失败时标记部分未能核对，其他已获权观察可继续显示。只有同一 Task 修订前后两次定位均确认同一个原步骤、步骤修订和状态，才保留该步骤的收据观察；定位重读失败时不交付该分支的旧收据。即使全部可选材料失败，也必须在交付前重核同一原任务摘要。原任务失权或水位变化不交付该组摘要。同一当前成员的原事项变更信号会撤下旧摘要并取消正在打开的请求。核实到唯一原模型结果或确切原收据时，点击将核同一任务和结果，再打开登记原读页的指定 Run／Step／Result 或 Run／Step；原设置收据还核指定结果修订。目的页独立重读，修订或权限不符不改开其他成果。没有确切定位的交付条件和待核事项仍可打开原任务。

完整成果页用[原成果读取器](../assistant/agent-task-deliveries.ts)的 `deliveryNavigation.readPage({ sceneCode?, cursor? }, signal, current)`，从无游标的首批开始，每次检查最多三个本人原任务。返回的 `nextCursor` 为本来源内的短期定位，仅在同一成员、空间、场景和页面有效期内使用。即使当前页没有可展示成果，也按原候选的下一页定位继续。更换场景须回首页；定位丢失、到期或锚点修订变化时仅重启该来源。续读前后重核锚点，交付前按原查询重新核对候选和游标。部分读取失败时保留已核成果并标明覆盖不完整。点击订单和设置收据还要复核同一任务修订、原 Run、步骤版本和已提交的具体订单或设置修订。参与授权不自动获得该入口。

每次预览最多定位六条原候选，分批核对，最多展示三条。首批未查满且没有材料读取失败时才继续核对下一批。未检查的获权候选或仍有效的原续页只证明预览范围有限；不发布其中任务的成果或定位。取消或已请求取消的任务仍可在原证据获权时展示先前的交付。

[待处理来源](../assistant/agent-task-attention.ts)沿原 Task 查询在分页前应用本人、编号／登记场景名称、准确场景、状态和创建时间筛选。补充、审批和异常分别通过原问题、原待审提案和原已终结步骤读口核对，不额外要求事件和完整快照权限。待处理与首页交付聚合在交付前复核本页所有候选的原任务摘要，包括材料读取失败的候选。待处理还复核同一补充请求、审批检查点或未定步骤；已结束的事项撤下，原修订变化时等待重新读取，不带旧事项交付。部分原事项读口不可用时标记覆盖不全，其余已核材料可显示；原任务摘要复权请求失败则整页失败。筛选不影响用准确 Task 编号打开原事项的独立复核。

待确认事项可[打开原审批](TaskCenterPendingApproval.tsx)。地址定位同一成员、经营空间、Task 和提案修订；原管理组件继续负责明确作出决定。办理面板拒绝读取时立即撤下可办理内容，在同一页独立重核原提案和原决定；只有用户主动重新核对，才重新启用原办理入口。在暂停新业务或从管理页选择只读查看时，同一合法定位进入已登记的[原任务只读页](OriginalTaskPage.tsx)。用户可[读取同一待审提案](standard-pending-approval-reader.ts)：先核对原 Task 摘要与待审步骤，再读取原订单或通知设置材料，交付前重核同一 Task、Run、Step、检查点、提案修订、材料摘要和期限。该读口不要求事件流读取，不提供批准或继续；提案过期、换版或失权会撤下旧材料。可独立按同一提案修订查原决定收据，已有原操作引用仍按原入口核对。

补充事项可[打开原问题](TaskCenterPendingInput.tsx)，管理页重读同一 Task、`requestId`、修订和期限。原审批与补充管理页的同一事项只读入口不等待待办读取完成。只读页可按同一原定位读取当前问题的必填项、选项及输入限制；在原问题读取前后复核同一 Task 和问题修订，无需读事件流。问题关闭、到期、变更或暂不能核对时撤下原材料和办理入口；同一问题修订的回答收据继续独立核对，持有原回答操作键时仍可按该键查询。[原事项收据](OriginalTaskStoredReceipt.tsx)绑定当前 Task、事项编号、修订和读代次；旧查询不能回填新定位，读取失败可按原定位重试。原审批和补充页的[只读材料区](OriginalPendingTaskMaterial.tsx)共用读取取消与期限保护，不提交或续跑。明确失权即撤下对应材料，获权任务记录和仍有效的列表筛选保留，原事项不会被另一提案、问题或步骤替换。

待办和交付摘要保留同一原任务在初读和复核时较短的摘要读取期限。续页依据来自原任务页，即使页尾任务没有显示事项，也要复核原页尾；期限到时不借其他显示行恢复续页。事项本身的截止时间和各材料读权仍独立。

只读列表重新选择任务时，会结束上一次选择的读取。迟到的正文、确认记录、收据和权限错误只归原选择，不能改写后一次选择。原收据、事件或用量被拒时撤下受影响的材料，并单独重核同一 Task 摘要；确认 Task 失权时取消整组读取，同一 Task 修订或资料已变化时撤下旧详情并允许重读。仅个别材料失权时，保留其他仍在有效期内的获权读取，不重新请求模型正文。本人和关系任务列表翻页时立即废止旧页；只有当前已核对页的原任务行可以打开详情。页面隐藏时立即失效旧读取；即使快速隐藏再显示被合并为一次渲染，原只读页和关系页也会重新建立读取代次。通过浏览器前进或后退重新打开关系页时，同一地址也不会恢复已关闭页面的读缓存；失权只撤下当前阅读器的缓存。

原任务中心、独立只读页和[关系详情](RelatedTaskPage.tsx)在成功核对当前原任务后，通过底座公开的 `useOriginalTaskReadRecorder` 记录最近访问。通知或业务深链接采用相同接点；失败、失效读取和列表选择不记访问。只有摘要获权时可记录该任务定位，事件、正文及收据的缺项仍按各自权限显示。记录只含任务编号与打开时间，最近列表重新核权；普通刷新不会把同一打开任务反复置顶。

任务中心仍由用户明确启用状态刷新；[共享校验与读取上限](../../../rental-legacy-ai-admin/src/ai-native/task-center-reader.ts)供本页和当前会话使用，统一3秒间隔、最长10分钟／200次、单次6秒。新观察拒绝后退Task／事件水位、同水位内容变化和后退Step修订，终态后停止跟随。停止仅结束页面的只读更新，保留最后已核观察，不取消任务或产生另一次执行。模型结果详情的读前读后比较覆盖完整已登记步骤投影，不以单一Task修订代替结果稳定性。

[TaskRecovery](<TaskRecovery.tsx>)也可由原会话的准确定位消费者复用，选择相同的恢复服务和原操作日志。可选 `observationKey` 在当前Task观察变化后撤下旧恢复材料；可选 `readOnly` 只收紧提交，原读取保持。执行前、重读目标后、等待跨标签锁及派发前都核这些限制；服务端仍复核原CAS、计划和当前权限。已发送操作保留原键，未知仅核对该原操作；历史原操作观察与当前恢复材料分别显示。恢复运输要求已经验证的原会话，不用token存在代替验证状态。

宿主可选提供 `stepNavigation`，把当前恢复快照中的原步骤映射到已登记的结果或收据读取器。入口只在来源、身份、可见状态及同一恢复快照/步骤仍有效且恢复会话非忙时允许；同一快照的结果读取期间锁住重复入口。宿主在异步读取和改变导航前继续复核原任务与权限。该回调只定位，不重新读恢复快照、不恢复或执行任务；正文与业务收据仍沿各自原读权限核对。

[原用量观察](<TaskUsageObservation.tsx>)按原 HTTP schema 验证分页；每页最多20个模型 Invocation，可包含其计数和生成两类原调用记录，最多40行。显示与去重使用 Invocation／call 联合定位，不把两类账合成一条或混算金额、tokens、calls。模型策略只展示原账允许投影的字段，组织托管服务不伪造具体供应商或模型；没有记录不证明未调用或费用为零。

[经营待办导航](<automation-original-navigation.ts>)只消费宿主登记与当前授权：订单和检查进入原订单详情，仅退款可回退对账；通知进入原通知配置，普通配置进入开业页。原 ID、租户、空间、人员、audience 和取消检查全部保留。[开业诊断](<ReadinessDiagnosticsCard.tsx>)保留九分区、账号不可用时的角色入口、会员分区原普通权限及当前登记检查；导航前仍重读并比较原事实。纯 data 诊断展示不要求助手 Provider。

API 工厂绑定同一 session，不新建客户端。除下表 12 份 API 外，[场景目录 reader](<entry-scene-catalog-api.ts>)和开业诊断中的原场景 POST 也复用该运输；路径、DTO、超时、取消、认证重试边界和原操作恢复均由原调用保留。

## 原路径到唯一实现

以下是 50 份原文件的完整映射：22 份 TSX、16 份状态或读取辅助、12 份 API。旧路径只做公共出口、同会话绑定及原可选参数兼容，不保留第二份正文。

| 原路径 | 唯一实现 |
| --- | --- |
| [apps/admin/src/features/ai-native/AutomationExplanation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/AutomationExplanation.tsx>) | [packages/rental-core/admin/task-center/AutomationExplanation.tsx](<AutomationExplanation.tsx>) |
| [apps/admin/src/features/ai-native/AutomationPolicySettings.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/AutomationPolicySettings.tsx>) | [packages/rental-core/admin/task-center/AutomationPolicySettings.tsx](<AutomationPolicySettings.tsx>) |
| [apps/admin/src/features/ai-native/AutomationRefundRecords.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/AutomationRefundRecords.tsx>) | [packages/rental-core/admin/task-center/AutomationRefundRecords.tsx](<AutomationRefundRecords.tsx>) |
| [apps/admin/src/features/ai-native/AutomationReviewSection.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/AutomationReviewSection.tsx>) | [packages/rental-core/admin/task-center/AutomationReviewSection.tsx](<AutomationReviewSection.tsx>) |
| [apps/admin/src/features/ai-native/AutomationReviewWorkbench.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/AutomationReviewWorkbench.tsx>) | [packages/rental-core/admin/task-center/AutomationReviewWorkbench.tsx](<AutomationReviewWorkbench.tsx>) |
| [apps/admin/src/features/ai-native/BusinessOutboxObservation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/BusinessOutboxObservation.tsx>) | [packages/rental-core/admin/task-center/BusinessOutboxObservation.tsx](<BusinessOutboxObservation.tsx>) |
| [apps/admin/src/features/ai-native/CalendarDraftPreparation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/CalendarDraftPreparation.tsx>) | [packages/rental-core/admin/task-center/CalendarDraftPreparation.tsx](<CalendarDraftPreparation.tsx>) |
| [apps/admin/src/features/ai-native/EntrySceneCatalog.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/EntrySceneCatalog.tsx>) | [packages/rental-core/admin/task-center/EntrySceneCatalog.tsx](<EntrySceneCatalog.tsx>) |
| [apps/admin/src/features/ai-native/MemberNameFlow.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/MemberNameFlow.tsx>) | [packages/rental-core/admin/task-center/MemberNameFlow.tsx](<MemberNameFlow.tsx>) |
| [apps/admin/src/features/ai-native/NotificationChangeFlow.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/NotificationChangeFlow.tsx>) | [packages/rental-core/admin/task-center/NotificationChangeFlow.tsx](<NotificationChangeFlow.tsx>) |
| [apps/admin/src/features/ai-native/OpeningIntegrationStatus.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/OpeningIntegrationStatus.tsx>) | [packages/rental-core/admin/task-center/OpeningIntegrationStatus.tsx](<OpeningIntegrationStatus.tsx>) |
| [apps/admin/src/features/ai-native/ReadinessDiagnosticsCard.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/ReadinessDiagnosticsCard.tsx>) | [packages/rental-core/admin/task-center/ReadinessDiagnosticsCard.tsx](<ReadinessDiagnosticsCard.tsx>) |
| [apps/admin/src/features/ai-native/TaskCalendarDraft.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskCalendarDraft.tsx>) | [packages/rental-core/admin/task-center/TaskCalendarDraft.tsx](<TaskCalendarDraft.tsx>) |
| [apps/admin/src/features/ai-native/TaskCenterPage.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskCenterPage.tsx>) | [packages/rental-core/admin/task-center/TaskCenterPage.tsx](<TaskCenterPage.tsx>) |
| [apps/admin/src/features/ai-native/TaskFaultObservation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskFaultObservation.tsx>) | [packages/rental-core/admin/task-center/TaskFaultObservation.tsx](<TaskFaultObservation.tsx>) |
| [apps/admin/src/features/ai-native/TaskOpeningProposals.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskOpeningProposals.tsx>) | [packages/rental-core/admin/task-center/TaskOpeningProposals.tsx](<TaskOpeningProposals.tsx>) |
| [apps/admin/src/features/ai-native/TaskOutcomeObservation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskOutcomeObservation.tsx>) | [packages/rental-core/admin/task-center/TaskOutcomeObservation.tsx](<TaskOutcomeObservation.tsx>) |
| [apps/admin/src/features/ai-native/TaskReadPolicy.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskReadPolicy.tsx>) | [packages/rental-core/admin/task-center/TaskReadPolicy.tsx](<TaskReadPolicy.tsx>) |
| [apps/admin/src/features/ai-native/TaskRecovery.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskRecovery.tsx>) | [packages/rental-core/admin/task-center/TaskRecovery.tsx](<TaskRecovery.tsx>) |
| [apps/admin/src/features/ai-native/TaskRuleDraft.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskRuleDraft.tsx>) | [packages/rental-core/admin/task-center/TaskRuleDraft.tsx](<TaskRuleDraft.tsx>) |
| [apps/admin/src/features/ai-native/TaskRuleDraftView.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskRuleDraftView.tsx>) | [packages/rental-core/admin/task-center/TaskRuleDraftView.tsx](<TaskRuleDraftView.tsx>) |
| [apps/admin/src/features/ai-native/TaskUsageObservation.tsx](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/TaskUsageObservation.tsx>) | [packages/rental-core/admin/task-center/TaskUsageObservation.tsx](<TaskUsageObservation.tsx>) |
| [apps/admin/src/features/ai-native/automation-original-navigation.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/automation-original-navigation.ts>) | [packages/rental-core/admin/task-center/automation-original-navigation.ts](<automation-original-navigation.ts>) |
| [apps/admin/src/features/ai-native/automation-policy-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/automation-policy-session.ts>) | [packages/rental-core/admin/task-center/automation-policy-session.ts](<automation-policy-session.ts>) |
| [apps/admin/src/features/ai-native/automation-review-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/automation-review-session.ts>) | [packages/rental-core/admin/task-center/automation-review-session.ts](<automation-review-session.ts>) |
| [apps/admin/src/features/ai-native/entry-scene-catalog-api.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/entry-scene-catalog-api.ts>) | [packages/rental-core/admin/task-center/entry-scene-catalog-api.ts](<entry-scene-catalog-api.ts>) |
| [apps/admin/src/features/ai-native/member-name-reconfirmation.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/member-name-reconfirmation.ts>) | [packages/rental-core/admin/task-center/member-name-reconfirmation.ts](<member-name-reconfirmation.ts>) |
| [apps/admin/src/features/ai-native/member-name-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/member-name-session.ts>) | [packages/rental-core/admin/task-center/member-name-session.ts](<member-name-session.ts>) |
| [apps/admin/src/features/ai-native/notification-change-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/notification-change-session.ts>) | [packages/rental-core/admin/task-center/notification-change-session.ts](<notification-change-session.ts>) |
| [apps/admin/src/features/ai-native/notification-reconfirmation.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/notification-reconfirmation.ts>) | [packages/rental-core/admin/task-center/notification-reconfirmation.ts](<notification-reconfirmation.ts>) |
| [apps/admin/src/features/ai-native/original-reconfirmation-journal.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/original-reconfirmation-journal.ts>) | [packages/rental-core/admin/task-center/original-reconfirmation-journal.ts](<original-reconfirmation-journal.ts>) |
| [apps/admin/src/features/ai-native/original-reconfirmation-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/original-reconfirmation-session.ts>) | [packages/rental-core/admin/task-center/original-reconfirmation-session.ts](<original-reconfirmation-session.ts>) |
| [apps/admin/src/features/ai-native/readiness-diagnostics.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/readiness-diagnostics.ts>) | [packages/rental-core/admin/task-center/readiness-diagnostics.ts](<readiness-diagnostics.ts>) |
| [apps/admin/src/features/ai-native/task-calendar-draft-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/task-calendar-draft-session.ts>) | [packages/rental-core/admin/task-center/task-calendar-draft-session.ts](<task-calendar-draft-session.ts>) |
| [apps/admin/src/features/ai-native/task-opening-proposal-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/task-opening-proposal-session.ts>) | [packages/rental-core/admin/task-center/task-opening-proposal-session.ts](<task-opening-proposal-session.ts>) |
| [apps/admin/src/features/ai-native/task-read-policy-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/task-read-policy-session.ts>) | [packages/rental-core/admin/task-center/task-read-policy-session.ts](<task-read-policy-session.ts>) |
| [apps/admin/src/features/ai-native/task-recovery-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/task-recovery-session.ts>) | [packages/rental-core/admin/task-center/task-recovery-session.ts](<task-recovery-session.ts>) |
| [apps/admin/src/features/ai-native/task-rule-draft-session.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/ai-native/task-rule-draft-session.ts>) | [packages/rental-core/admin/task-center/task-rule-draft-session.ts](<task-rule-draft-session.ts>) |
| [apps/admin/src/api/aiAutomationExplanations.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiAutomationExplanations.ts>) | [packages/rental-core/admin/task-center/api/aiAutomationExplanations.ts](<api/aiAutomationExplanations.ts>) |
| [apps/admin/src/api/aiAutomationOriginalRefunds.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiAutomationOriginalRefunds.ts>) | [packages/rental-core/admin/task-center/api/aiAutomationOriginalRefunds.ts](<api/aiAutomationOriginalRefunds.ts>) |
| [apps/admin/src/api/aiAutomationPolicies.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiAutomationPolicies.ts>) | [packages/rental-core/admin/task-center/api/aiAutomationPolicies.ts](<api/aiAutomationPolicies.ts>) |
| [apps/admin/src/api/aiAutomationReviews.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiAutomationReviews.ts>) | [packages/rental-core/admin/task-center/api/aiAutomationReviews.ts](<api/aiAutomationReviews.ts>) |
| [apps/admin/src/api/aiMemberName.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiMemberName.ts>) | [packages/rental-core/admin/task-center/api/aiMemberName.ts](<api/aiMemberName.ts>) |
| [apps/admin/src/api/aiNotificationChanges.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiNotificationChanges.ts>) | [packages/rental-core/admin/task-center/api/aiNotificationChanges.ts](<api/aiNotificationChanges.ts>) |
| [apps/admin/src/api/aiOpeningDiagnostics.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiOpeningDiagnostics.ts>) | [packages/rental-core/admin/task-center/api/aiOpeningDiagnostics.ts](<api/aiOpeningDiagnostics.ts>) |
| [apps/admin/src/api/aiTaskCalendarDraft.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiTaskCalendarDraft.ts>) | [packages/rental-core/admin/task-center/api/aiTaskCalendarDraft.ts](<api/aiTaskCalendarDraft.ts>) |
| [apps/admin/src/api/aiTaskOpeningProposals.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiTaskOpeningProposals.ts>) | [packages/rental-core/admin/task-center/api/aiTaskOpeningProposals.ts](<api/aiTaskOpeningProposals.ts>) |
| [apps/admin/src/api/aiTaskReadPolicy.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiTaskReadPolicy.ts>) | [packages/rental-core/admin/task-center/api/aiTaskReadPolicy.ts](<api/aiTaskReadPolicy.ts>) |
| [apps/admin/src/api/aiTaskRecovery.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiTaskRecovery.ts>) | [packages/rental-core/admin/task-center/api/aiTaskRecovery.ts](<api/aiTaskRecovery.ts>) |
| [apps/admin/src/api/aiTaskRuleDraft.ts](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/aiTaskRuleDraft.ts>) | [packages/rental-core/admin/task-center/api/aiTaskRuleDraft.ts](<api/aiTaskRuleDraft.ts>) |

## 消费者与验证入口

[原任务页](TaskCenterPage.tsx)、[独立历史](OriginalTaskPage.tsx)及[参与记录](RelatedTaskPage.tsx)使用已登记页面的单个 `taskId` 查询定位，并按当前身份及原策略重新读取该唯一任务。重复、空白或非法定位不挂载详情。切换任务会废止上一任务的旧读取和待处理材料。传统任务中心在浏览器前进或后退时也废止旧读取；即使地址仍相同，也按目标历史条目中同身份的筛选和有效分页重新核对。仅保存当前条目的筛选或分页不重开任务详情。三类列表支持编号／场景名称搜索、准确场景、原状态及创建时间筛选。编号及已登记场景名称和翻译由原读取服务在分页前匹配。提交筛选时废止旧列表代次，从第一页重读。

传统任务中心、本人和参与历史、精确审批／补充页在原会话失去验证时立即废止该次读取。[Rental 任务来源](../assistant/agent-task-read-fence.ts)同时取消在途请求。精确页在同一成员换发令牌时也取消原材料、收据及在途业务定位的读取，随后按新的会话凭据重新核对，原操作引用仍归原入口。本人和参与历史在浏览器前进或后退时废止上一轮读取；地址已切换后，旧详情不能再打开原订单或另一份任务记录。参与详情重读期间撤下上一份观察，读回后按各字段的原期限显示。

[列表返回状态](task-list-location.ts)保留当前成员、经营空间和来源已提交的筛选，以及仍有效的分页锚点。详情 URL 只携带准确任务和所选原结果的标识。精确审批和补充页可通过 `onReturnToList` 返回所属管理列表或原历史列表；`taskListReturnToListState` 仅移除当前 Task 焦点，保留同成员、同空间的筛选与有效锚点。返回会取消本页的待办读取，已发决定或回答的原操作仍由原入口恢复。浏览器返回列表、本人或参与历史收到变更提示时重读原页，游标已到期、被服务端判为失效、来自另一文档时钟或超过历史保留上限时，带相同筛选从第一页重读。被原读口判为失效的游标会从当前历史条目撤下，浏览器前进或后退不会重新启用该游标。切换身份、空间或关系后不会接续原列表或业务往返状态。打开历史任务不会触发恢复、批准或模型调用。历史任务页的[原订单链接](OriginalTaskOrderLink.tsx)在同一原订单及返回定位都核对后，才携带经当前来源约束的列表和详情定位打开订单；暂时无法建立返回定位时留在原任务页重试。共享导航接入可选的 `resolveAgentTaskReturnView` 后，导航与目的页会分别复核原任务。指定定位不合法时只显示提示；选择查看同一原任务后才按当前权读取，并保留仍有效的列表筛选。参与记录不接受本人才能读的结果或收据定位；回到同一 Task 时只按当前关系读取获权字段。

同一成员换发访问凭据或中途失去会话验证时，历史页立即取消旧列表和详情读取，原事项也不能继续沿旧页面读取收据。恢复后沿同一合法定位重新核权，旧响应不回填。传统任务中心换证时撤下旧观察，保留同一 Task 选择和已发操作的原记录；不会因换证而重新提交。

传统任务中心只有在宿主已登记且当前可读的独立原页存在时才提供结果跳转。原订单收据沿当前批准视图已复核的订单引用打开。恢复区按同一 Task 修订、事件水位、Run 和 Step 核对原详情，再定位一份受支持的模型结果或待核对的原业务收据；不把只有恢复建议的记录冒充正式结果。原读页会复核权限与准确对象，原审批及人工草稿仍由各自原入口管理。

[保存计划片段](<TaskSavedPlans.tsx>)在任务详情的“任务计划”中按需读取，也供共享Agent计划页使用。它是[底座 AgentTaskPlan](../../../platform-admin/src/core/README.md#原任务计划与交付核验)的薄适配，仅提供原 Rental 会话／空间／任务依据、对话前后准入复核、原 API 和工具名称。通用展示与可取消读取由底座统一维护，其他 Core 不必依赖 Rental。数据来自原TaskCenter的`plans`读口，含保存时的计划、资源上限、实际登记步骤及原人类目标；切换原运行只改变查看对象。新版计划显示 GoalSpec 原输入绑定、PlanGraph 版本／依赖／保留步骤、原审批要求及预期完成条件。条件明确仍显示等待原证据核验，不能用 Step 成功或模型回答代替目标完成。

独立原任务历史页使用同一计划与交付条件读取入口。先取得当前 Task 摘要，用户主动读取时在计划返回前后核对同一 Task 修订和页面期限；换任务、换范围或到期撤下旧计划。原计划拒绝后独立重核 Task 摘要，不据此撤下仍获权的事件和收据。读取不会生成新计划或调用模型。

原保存计划未发布、内容已清理和超过读取窗口分别表示，不能从当前政策或登记步骤反推完整计划。敏感目标正文沿服务端当前权限与审计读取；计划只保存来源定位，正文未读或已清理时不回填。计划状态不代替业务收据、审批或费用。界面继续使用共享UIArc、原管理token和语言，不创建新的规划器或运行账。

“核验交付条件”调用原TaskCenter的`verification`，在同一响应中取得当前计划及逐条件原证据。已核实、等待原结果、依据失效、未知、失败和无法核实分别表示；查看历史Run不会把当前核验套到历史版本。普通计划刷新会撤下旧核验，Task／视图／身份改变或请求失败也撤下过期结论。临时核验故障时可独立重新读取当前计划；只有原前后准入和任务依据仍相同才显示该新计划，并保留核验失败提示。权限拒绝、无效响应或版本冲突不走此回退。隐藏页面撤下材料，自动读取模式在返回页面时仅重读计划。该控件只读原结果，不发模型、批准、重新派发或更改Task。底座公开的[核验摘要](../../../platform-admin/src/core/AgentTaskPlanPresentation.tsx)也供Agent成果页使用，条件满足不扩展为未声明的付款、履约或账结清。

[ConversationDetail](<../assistant/ai-native/ConversationDetail.tsx>)使用原开业诊断和读取政策，[ConversationOpeningExecution](<../assistant/ai-native/ConversationOpeningExecution.tsx>)消费原规则草稿；[EntrySceneCatalog](<EntrySceneCatalog.tsx>)供原助手场景入口复用。规则、日历及会员的旧正式消费者通过下表原入口继续获得原事实、权限和状态机。

必要类型检查使用既有 [check-selected-prisma-types](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/scripts/check-selected-prisma-types.cjs>) 与 [admin 实际配置](<../tsconfig.json>)。定向行为复用 [B10 任务观察与工作台](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-b10-workbench.test.cjs>)、[任务恢复](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-task-recovery.test.cjs>)和[开业材料消费](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-lane-a-opening-consumption.test.cjs>)等原入口。源码、类型和离线冒烟不能替代当前宿主页面、真实数据库及外部服务验收。
