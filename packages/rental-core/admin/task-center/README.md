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
| [TaskRecovery](<TaskRecovery.tsx>) | 原任务取消、继续、接管及原收据定位 |
| [TaskRuleDraft](<TaskRuleDraft.tsx>) | 原任务规则材料与草稿准备 |
| [TaskRuleDraftView](<TaskRuleDraftView.tsx>) | 规则差异纯展示 |
| [TaskUsageObservation](<TaskUsageObservation.tsx>) | 原用量、计费和运行时序观察 |

页面 → 同目录原 session/reader → [API 工厂](<api/aiTaskRecovery.ts>)及 runtime → 原 HTTP Controller、Guard、ALS 和业务服务。规则与日历仍读取原引用和历史材料，准备、批准、提交与原收据读取各自保留。会员、通知入口继续由[会员模块上下文](<../membership/page-context.tsx>)和原业务消费者约束；本模块不会扩大跨空间或租户会员权限。

[任务中心](<TaskCenterPage.tsx>)保留原筛选、日期、游标、折叠和明确启动的有界跟随；对话历史日志键仍只含租户、空间与用户 ID，外层当前会话另查代次。切换任务、会话失效、隐藏页面或撤权时，旧读取和旧事实按原流程撤回。unknown 只读同一原操作，不更换操作键或自动重发写请求。

[原任务只读页](<OriginalTaskPage.tsx>)可按当前有权的任务定位独立打开。收据定位沿原 `business` 读口检查任务归属、元数据、原终态确认步骤及各业务对象的读取权限；无需先取得事件读取权限。页面沿同一定位读取原收据，并在显示前核对定位是否仍有效。事件或模型结果暂不可读时，可独立重读原材料。

任务中心仍由用户明确启用状态刷新；[共享校验与读取上限](../../../rental-legacy-ai-admin/src/ai-native/task-center-reader.ts)供本页和当前会话使用，统一3秒间隔、最长10分钟／200次、单次6秒。新观察拒绝后退Task／事件水位、同水位内容变化和后退Step修订，终态后停止跟随。停止仅结束页面的只读更新，保留最后已核观察，不取消任务或产生另一次执行。模型结果详情的读前读后比较覆盖完整已登记步骤投影，不以单一Task修订代替结果稳定性。

[TaskRecovery](<TaskRecovery.tsx>)也可由原会话的准确定位消费者复用，选择相同的恢复服务和原操作日志。可选 `observationKey` 在当前Task观察变化后撤下旧恢复材料；可选 `readOnly` 只收紧提交，原读取保持。执行前、重读目标后、等待跨标签锁及派发前都核这些限制；服务端仍复核原CAS、计划和当前权限。已发送操作保留原键，未知仅核对该原操作；历史原操作观察与当前恢复材料分别显示。恢复运输要求已经验证的原会话，不用token存在代替验证状态。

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

[原任务页](<TaskCenterPage.tsx>)接受已登记页面的 `taskId` 查询定位。它先按当前身份与原任务政策读取该唯一任务，再展示原详情；不能只在第一页找任务或把查询参数当授权。筛选恢复普通列表时清除该定位，非法参数不触发读取，打开页面不执行模型、恢复任务或批准业务。共享Agent通过[原助手来源](<../assistant/agent-task-source.ts>)复用此入口；没有可用的准确会话绑定时仍可按原权限手工办理。

[保存计划片段](<TaskSavedPlans.tsx>)在任务详情的“任务计划”中按需读取，也供共享Agent计划页使用。它是[底座 AgentTaskPlan](../../../platform-admin/src/core/README.md#原任务计划与交付核验)的薄适配，仅提供原 Rental 会话／空间／任务依据、对话前后准入复核、原 API 和工具名称。通用展示与可取消读取由底座统一维护，其他 Core 不必依赖 Rental。数据来自原TaskCenter的`plans`读口，含保存时的计划、资源上限、实际登记步骤及原人类目标；切换原运行只改变查看对象。新版计划显示 GoalSpec 原输入绑定、PlanGraph 版本／依赖／保留步骤、原审批要求及预期完成条件。条件明确仍显示等待原证据核验，不能用 Step 成功或模型回答代替目标完成。

原保存计划未发布、内容已清理和超过读取窗口分别表示，不能从当前政策或登记步骤反推完整计划。敏感目标正文沿服务端当前权限与审计读取；计划只保存来源定位，正文未读或已清理时不回填。计划状态不代替业务收据、审批或费用。界面继续使用共享UIArc、原管理token和语言，不创建新的规划器或运行账。

“核验交付条件”调用原TaskCenter的`verification`，在同一响应中取得当前计划及逐条件原证据。已核实、等待原结果、依据失效、未知、失败和无法核实分别表示；查看历史Run不会把当前核验套到历史版本。普通计划刷新会撤下旧核验，Task／视图／身份改变或请求失败也撤下过期结论。临时核验故障时可独立重新读取当前计划；只有原前后准入和任务依据仍相同才显示该新计划，并保留核验失败提示。权限拒绝、无效响应或版本冲突不走此回退。隐藏页面撤下材料，自动读取模式在返回页面时仅重读计划。该控件只读原结果，不发模型、批准、重新派发或更改Task。底座公开的[核验摘要](../../../platform-admin/src/core/AgentTaskPlanPresentation.tsx)也供Agent成果页使用，条件满足不扩展为未声明的付款、履约或账结清。

[ConversationDetail](<../assistant/ai-native/ConversationDetail.tsx>)使用原开业诊断和读取政策，[ConversationOpeningExecution](<../assistant/ai-native/ConversationOpeningExecution.tsx>)消费原规则草稿；[EntrySceneCatalog](<EntrySceneCatalog.tsx>)供原助手场景入口复用。规则、日历及会员的旧正式消费者通过下表原入口继续获得原事实、权限和状态机。

必要类型检查使用既有 [check-selected-prisma-types](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/scripts/check-selected-prisma-types.cjs>) 与 [admin 实际配置](<../tsconfig.json>)。定向行为复用 [B10 任务观察与工作台](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-b10-workbench.test.cjs>)、[任务恢复](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-task-recovery.test.cjs>)和[开业材料消费](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/ai-native-lane-a-opening-consumption.test.cjs>)等原入口。源码、类型和离线冒烟不能替代当前宿主页面、真实数据库及外部服务验收。
