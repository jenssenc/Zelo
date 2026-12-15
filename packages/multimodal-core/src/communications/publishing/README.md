# 通知发布与周期报告参加者

本目录扩展原消息域。普通业务依次保存通知草稿、读取固定预览、审核版本、明确确认站内投递；更正保留原发布版本，撤回后旧消息只显示状态。模型只提交原对象、模板和有限接收对象，`intent` 是准备说明，不作为消息正文。每个接收人必须取得与预览相同的当前字段投影。邮件、短信、App 推送始终为 `not_connected`。

入口是 [index.ts](index.ts) → [service.ts](service.ts) → [mysql.ts](mysql.ts)。[contracts.ts](contracts.ts) 供 HTTP、后台及客户端共用；[http.ts](http.ts) 只声明固定普通动作和 client 别名，不暴露批准消费或 worker 执行。后台通过 [publishingPages](../../../admin/communications/publishing/index.tsx) 合并到原贡献，官网通过 [client.ts](client.ts) 和 [messages 贡献](../../../../../apps/multimodal-web/src/messages/index.ts) 消费原 CustomerWebsite、SessionPort 和 AccessPort。原普通消息列表、客服及个人已读状态仍由上层消息域维护。

## 原事务装配

- 在原 `createMysqlMultimodalExecution` 所建 repository 上增加 `publishing: MysqlPublishingRepository`，传相同 native tx、tenantId 和 writable。它不建连接、不另开业务事务。
- `PublishingOperationPort.operation/saveReceipt` 接唯一 `multimodal_operations.communications_result` 及原审计。中心须先把 `PublishingReceipt` 加入原收据联合、读取分派和 `assertReceipt`；`decodePublishingReceipt` 提供索引/租户/原企业快照核验。结果类别为 `notification`、`report_subscription`、`news_subscription`，不是新操作账。
- `append` 接原同步 handoff。保存原结果后，服务才追加原事件，再从 `multimodal_message_recipients` 核精确接收集合。任一失败使原事务失败；写入候选数不能冒充已投递数。
- 投递前在原租户写锁下查询不可变发布版本及唯一操作账。同一来源版本、内容和模板已有接收人时拒绝整次重复投递并返回原操作定位，不能静默删改已审核受众或换稿重发。
- `PublishingExecution.run` 的新权限为 `notifications:read/manage/publish/public`；本人订阅仍用 `messages:read/manage`。宿主用原 Auth/Guard/ALS 权限投影构造 `PublishingAccess`。企业发布同时核成员、岗位、dataScope 和企业状态；政府监管身份不能代企业写。公共发布另须 `notifications:public` 及完整范围。
- [schema.sql](schema.sql) 只包含四张领域草稿/不可变版本表，尚未成为正式迁移。不得执行本草案或另建消息/操作表。

## 原事件与当前消息读取

[events.ts](events.ts) 提供原 CoreEventContribution 片段、固定 envelope、解析和原收据确认。中心将片段合入同一个 Core 事件贡献。`notification.published`、`report.ready` 使用原 `automation_events`，正文和接收名录不进入公共事件 payload。

原 source.confirm 调 `confirmPublishingEvent`；原 outbound 候选取 `service.eventRecipientsIn`，接收人按其当前上下文调用 `service.messageIn`，再由原 `receive` 写接收关系。原消息查询的字段投影也必须调用 `messageIn`，不能继续用固定“新闻”标题或静态 topic 替代业务实际类别。详情只把返回的已登记 `source` 交给原路由映射，不生成任意 URL。管理读取逐份复核草稿、审核与旧发布来源，管理权限不能继续暴露已撤权正文。接收人撤权拒绝读取，撤回/失效不回传旧正文。报告投递依据本人明确确认的报告订阅，不再叠加无关的 `delivery` 默认类别偏好。

新闻分类仍存原 `multimodal_message_subscriptions` 的 `(tenant,user,audience,news)` 行。`NewsSubscription.categoryIds=null` 表示全部分类，非空列表为所选分类；原未带该字段的 news 行按全部分类读取。**中心原 MessageSubscription 解码须接受该可选字段，原通用 subscribe 在启停 news 时须保留分类选择**，否则不得启用本写口。没有新增平行订阅表。

`createPortalPublishingConsumer` 可直接供 MM04 `PortalSources.events`。它核原内容版本，查询同一 news 行并逐接收人复权，随后调用具名 `PortalMessageParticipant.stageIn`。Portal 在业务 callback 结束后才保存原收据，所以这里必须暂存到原事务的通信队列，原收据保存后调用 `confirmPortalPublicationIn` 再交接；不能在 callback 中另存一份 publishing 操作。未来生效交原公共作业，不能提前 receive。合作办理事件另由其原对象接收权威处理，本适配明确拒绝代办。

## MM23 与公共批准

`createPublishingNotificationConsumers(service).saveDraft` 直接满足 T23 的普通草稿消费者，返回持久原操作、草稿版本与来源摘要。模板允许值由合同限定，正文来自原来源；不存在模型指定 URL 或任意正文执行。

T30 使用消费者 `readPreview`，它要求真实状态已审核；普通 `readNotificationPreview` 返回 `lifecycle` 区分草稿准备与已审核。`NotificationPreview` 的字段与现行 MM23 `OriginalNotificationPreview` 一致；MM23 企业场景要求非空 enterpriseId。类别、有效期、实际 audience 和接收人、来源修订都纳入 `sourceVersion` 摘要，再由 `previewHash` 绑定整个预览。草稿准备快照与审核记录分开，读到预览不代表已批准。

宿主将原 `@rental-os/ai-native-server/approval-persistence` 的 `createPublicAiApprovalPersistence().attachEffect` 结果传给 `createMysqlPublishingApprovedCall`，再调用 `sendApprovedNotification` 或消费者 `sendApproved`。固定实现来源是 `packages/ai-native-server/src/approval-persistence.ts` 与 `src/runtime/approval-consumption-persistence.repository.ts` 的 `effectTransaction`；本目录的窄口逐项对应其 authorize/recover/replay/prepare/commit。公共 Proposal 从 platform-contracts 根出口、上下文从 `/ai-gateway` 导入。

原 `ApprovalEffectSource.resolve` 须核 Task/Run/Step/action/inputRef/lease 和 `PublishingApprovalBinding`，包括 `inputHash`、当前主体与原业务操作号；`assertCommitted` 须在同一 native 读取原 publishing 结果及接收行。prepare、Core 草稿状态/原结果、原站内投递、commit 使用同一 native；不存在 `approved:true` 入口。unknown 只用原 operation/task/action 读取，不能换号。普通人工确认不依赖 AI。这里只交付消费者，公共工具注册、TaskRegisteredExecutor 装配仍由原宿主维护。

## 周期报告

当前用户选择获权企业、报告类型、日/周/月周期与受控 `multimodal.previous-period.v1` 模板，保存后另行确认。原订阅保存 operationId、用户/audience、版本、范围和真实原作业引用；相同用户的相同条件不能另建重复订阅。

`ReportJobs.confirmIn/pauseIn/authorizeRunIn` 连接现有 `platform-server/src/modules/automation/scheduler.ts` → 原 AsyncJob/worker，不创建定时器。worker 重建订阅者当前身份，以固定原 operationId、jobId、ruleId、订阅修订和 scheduledFor 调 `runReportSubscription`；它不在 HTTP 中发布。每次重新核本人和企业范围、当前订阅及原作业，历史重复周期从原 communications_result 查原操作，不重做。

`ReportingSources.catalogIn/authorizeSubscriptionIn/generateIn/readIn` 由原 MM13 提供。`generateIn` 必须在 caller native 中保存真实 MM13 报告，不能调用会新开事务/另存操作的公开 `saveReport`。报告查询采用与 MM13 相同的半开期间，截止时间固定原 scheduledFor；周一生成上一完整周，月首生成上一完整月。金额、缺项、数据源和文件由 MM13 决定。`readIn` 复核持久原对象并返回当前获权 `GeneratedReport` 投影；服务核对它与原投递字段一致，字段收窄后拒绝回传旧汇总。client 必须有真正的客户投影，不能替换成现行 operator 报表或补零。上述端口未装配时拒绝确认/生成。

## 直接消费者与验证入口

[中心路由](../../publishing-http.ts)显式登记16项普通入口与8项客户别名，原Nest、Guard、权限和OpenAPI共用此表；[统一仓储](../../publishing-storage.ts)把新收据写入原 `communications_result`，原 `/operations/:operationId` 与客户恢复入口均读取同一账。[当前来源](../../publishing-sources.ts)复用原订单、客服、报告、门户及每位接收人的当前身份，保存后由原同步handoff核精确收件集合。[正式021迁移](../../../migrations/021-publishing.sql)保存发布版本与订阅，不读取本目录schema草稿。

官网宿主已合并固定 `/my/messages/` 允许表、`createMessagesPublishingAccess` 及正式 `./client-publishing` 出口，继续使用同一个会话和操作存储。后台 `publishingPages` 与原消息详情展示相同服务投影；撤回、失效或撤权不继续释放历史正文。

公共周期作业接线仍有具体限制：当前 `AutomationRulesApplication.save/publish/disable` 每次自行开启根事务，未提供参加已有Core事务的发布/暂停入口；`withAutomationDelegate`仅接受operator且要求原 `system:integration:manage`。最小所需为受控Core订阅的同Native规则确认/暂停、原执行定位与当前委托复权，不能给普通订阅者管理权限或另写公共规则表。当前仅可保存、读取本人已获权订阅草稿，确认与生成缺参加者时拒绝；这不代表周期任务已运行。T30的公共Task/Step批准装配与真实C05核收另随Agent入口接线。

必要离线类型入口为 `scripts/check-selected-prisma-types.cjs --deps <只读依赖目录> --mode platform --config packages/multimodal-core/admin/tsconfig.json`，显式包含公共 `vite-env.d.ts`、`assets.d.ts`、本目录 index/client 及后台贡献。官网贡献在正式 client-publishing 出口登记后用其原 tsconfig 同组核对。检查器不落盘或连接业务，不证明实际SQL、C05、作业、页面或渠道验收；这些须在原宿主和原验收环境完成。
