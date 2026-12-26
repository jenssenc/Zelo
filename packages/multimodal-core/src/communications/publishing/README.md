# 通知发布与周期报告参加者

本目录扩展原消息域。普通业务依次保存通知草稿、读取固定预览、审核版本、明确确认站内投递；更正保留原发布版本，撤回后旧消息只显示状态。模型只提交原对象、模板和有限接收对象，`intent` 是准备说明，不作为消息正文。每个接收人必须取得与预览相同的当前字段投影。邮件、短信、App 推送始终为 `not_connected`。

## 本人报告日历

[订阅详情和本人设置](../../../admin/communications/publishing/reports.tsx)在确认、暂停或核得原收据后自动重读。收据保留当次操作号与版本。当前设置须与同版收据相符，或已进入后续修订。回读失败时仅重读当前设置，结果未知时只核对原操作。

[订阅详情和本人管理页](../../../admin/communications/publishing/plan.tsx)按已读订阅修订单独[核对当前计划](http.ts)。本人消息读取权可以核对自己的设置。报告生成或订阅管理失权时仅提示权限不足，仍可凭原有管理权暂停订阅。原规则停用、租户暂停、版本无法核实和服务缺配分别显示。下次计划时间由原发布规则计算，实际生成和接收仍查原报告与站内投递。

[后台订阅页](../../../admin/communications/publishing/reports.tsx)从 [report-subscription-calendar](http.ts) 读取本人的企业计划。服务逐项核对企业报告授权及原确认收据，[仓储](postgres.ts)经平台事实端口核对原发布版本、委托人和暂停状态，沿公共日历预览下次时刻。计划时刻只表示日历安排。最近生成时间来自原报告快照，站内接收须核对历史订阅版、当期原操作、当前报告可见范围和原接收关系。[收件详情](../../../admin/communications/messages.tsx)按原企业及报告编号打开原报告，原报告再次核权。订阅调整或暂停后，仍可从原投递列表查阅获权历史。

[周历、月历和版本回查](../../../admin/communications/publishing/calendar.tsx)按上海时间显示。日历请求携带起点及不含的终点，最多六周。当前计划沿原自动化发布版计算，已到期但未核到收据时显示待核。已送达项按原报告截止日、生成时的订阅版本和原查询范围显示，暂停后仍按当前权限打开原报告。订阅详情从 [versions](http.ts) 按已读修订倒序翻页，逐版核本人、原操作收据和当时确认的计划。版本变化时须刷新详情。

[原投递详情](../../../admin/communications/publishing/deliveries.tsx)按原投递号读取本人站内收件状态。本人确认重送时，[消息服务](../service.ts)在同一事务核对当前报告读权、原快照、投递收据、唯一接收关系和消息修订，将该消息恢复到收件箱顶部并标为未读。归档和个人清空仅在本人确认重送后解除。重送沿用生成时的报告、订阅版本和原事件。

订阅详情和本人管理页通过 [redeliveries](../http.ts) 按当前收件修订倒序翻页，列出每次重送的操作号、收件版本及前后接收时间。每页都重核报告读权和原收件人。另一会话已改变收件状态时，先刷新接收状态。提交结果未知时只按原操作号核对收据。

## 普通通知审核与补正

普通通知在同一原对象内使用 `draft`、`pending_review`、`returned`、`reviewed`、`published`、`withdrawn`／`deleted`。`reviewed` 是原已审核、待明确发布的存储状态，不改 T30 的已审核合同或原发送命令。后台在保存后明确提交审核，再由当前有审核／发布权的人确认或填写退回意见；退回稿先补正保存为新草稿，不能直接重提或发送。原草稿的人工审核确认入口仍保留兼容，普通新页面不以保存草稿代表提交或审核通过。

提交或通过审核时，下一修订的来源、正文、模板、渠道及接收／排除范围须与刚核对的预览一致。人工公告的源定位随本通知升版，正文和范围仍逐项核对。中途变化须重新保存并核对预览，当前审核动作不写入新版本或收据。

预览、提交审核、退回、审核通过及人工／C05首次发送在同一 Native 核当前行与原不可变修订一致，再使用该修订办理。即使预览摘要相同，审核人等原记录有分歧或缺少该版也拒绝，不写新版本、收据或投递。退回仍可在业务来源不可读时办理；已记录结果继续沿原操作号回查当时的版本。

[service.ts](service.ts) 的 `submitNotificationReview` 复核原草稿预览后，以新修订保存有限申请材料；`returnNotificationReview` 只退回准确的原待审核修订及预览摘要，并保留非空理由。申请与退回各引用唯一原操作号，仍由原 `change`／仓储／审计参加相同 Native；没有新审核账、消息账或事务。两者不产生投递事件。审核通过仍调用原 `reviewNotification`，普通和 C05 发送仍走原已审核预览、当前来源、逐接收人复权及原同步 handoff。

申请／退回元数据可选地存原版本 `body` JSON。旧稿不补默认字段、来源或摘要，当前表和历史版本表仍是正式021结构。仓储用 [contracts.ts](contracts.ts) 的同源生命周期校验核申请号、修订、摘要、实际申请人／退回人与时间；原号读取核当时不可变版本及原 actor，不用后来的当前状态补认历史。内容、版本或受众变化须重新保存、提交和审核。

退回不要求失效来源恢复在线，也不放宽通知正文读取。原状态投影只增加审核申请号、修订、申请时间及预览摘要，供准确退回该原申请；不含正文、模板、受众名录、申请人或退回材料。摘要不是授权或原操作指纹。只有当前有发布权的人可退回，源正文仍由原 `readable` 逐份复权；退回材料查看保留当时原审核版本，不能当作新发布预览。

普通详情、列表正文和历史读取把准备、审核及旧发布的每份快照与其原修订的对应记录匹配，再读取当前获权业务来源。只有与当时人工公告字段完全一致的快照走人工公告读取；不能借当前更正稿或错配的历史公告避开旧业务来源授权。历史材料不符时不返回部分正文，原元数据和当前获权预览仍可按各自入口读取。

[review-http.ts](review-http.ts) 声明两项 operator 增量：`POST notifications/:recordId/submit-review` 用 `notifications:manage`，`POST notifications/:recordId/return-review` 用原 `notifications:publish`。参数、输入和收据复用原同源 schema；[review-nest.ts](review-nest.ts) 使用根原主体／服务 token、`invokeMultimodalHttp`、200及 `no-store`。[review-module.ts](review-module.ts) 的 `notificationReviewModule` 只返回根同一 `publishing` 引用，须由根在该实例创建后静态登记 HTTP、控制器及资产；不加入发布读口或旧控制器重复方法。没有客户发送别名，原新闻及报告订阅不改。

后台 [notifications.tsx](../../../admin/communications/publishing/notifications.tsx) 复用原详情、同页原号 Hook、单一 Form、公共确认及未保存保护。待审核可确认或退回，退回后显示补正入口与原理由，已审核显示待发布；失应答只核原操作，刷新不能把待核当未执行。[shared.tsx](../../../admin/communications/publishing/shared.tsx) 的退回意见参加者仅在本页原操作、租户／企业、通知、退回动作与版本及未变化意见一致时清理该字段；原号核对也走同一边界。校验期间、提交后改过的意见保留，其他收据或失效页面回调不清稿，切换对象／会话范围时清掉旧意见。撤回依据仍由原字段独立保留，不新增恢复缓存或操作号。根未登记新增模块时，动作仍显示实际请求失败，不补成功；正式包／版本、根注册及真实 SQL／HTTP／页面核收由原宿主完成。

草稿预览逐项列出本次所选对象中的可接收与排除结果，排除原因限定为当前无接收权、字段投影不符、退订、渠道关闭和分类未订阅。缺权威、读取失败或未知错误仍拒绝整次办理，不当作排除后成功。只有至少一名合法接收人才能形成预览。非空排除集合纳入原 `sourceVersion`／审核摘要并保存在原版本 JSON；旧版无排除字段的摘要保持不变。审核后对象恢复权限、撤权或订阅变化均须新预览和确认，不能借部分投递扩大或静默改写已批准受众。

`NotificationSelection.recipients` 可为 `recipientIds` 中的用户明确指定原 `NotificationRecipient` 身份；每个用户至多一个身份，不能指定未选用户。未显式指定的用户继续要求唯一当前候选，双身份不自动选择。`parseSaveNotificationDraft`／`parseNotificationSelection` 共用这个边界，原 `.extend()` 合同仍供 HTTP 和 T23 消费。审核及发送仍逐人复核当前对象、身份与订阅，选定身份进入原预览摘要；仓储读写核草稿／审核快照与显式身份一致，旧发布快照保留其当时身份。旧输入及历史 JSON 不补身份字段、不改旧摘要，也不新增迁移或操作账。

入口是 [index.ts](index.ts) → [service.ts](service.ts) → [postgres.ts](postgres.ts)。[contracts.ts](contracts.ts) 供 HTTP、后台及客户端共用；[http.ts](http.ts) 只声明固定普通动作和 client 别名，不暴露批准消费或 worker 执行。后台通过 [publishingPages](../../../admin/communications/publishing/index.tsx) 合并到原贡献，官网通过 [client.ts](client.ts) 和 [messages 贡献](../../../../../apps/multimodal-web/src/messages/index.ts) 消费原 CustomerWebsite、SessionPort 和 AccessPort。原普通消息列表、客服及个人已读状态仍由上层消息域维护。

## 原事务装配

- 在原 `createPostgresMultimodalExecution` 所建 repository 上增加 `publishing: PostgresPublishingRepository`，传相同 native tx、tenantId 和 writable。它不建连接、不另开业务事务。
- `PublishingOperationPort.operation/saveReceipt` 接唯一 `multimodal_operations.communications_result` 及原审计。原收据联合、读取分派和 `assertReceipt` 已接 `PublishingReceipt`；`decodePublishingReceipt` 提供索引/租户/原企业快照核验。结果类别为 `notification`、`report_subscription`、`news_subscription`，不是新操作账。
- `append` 接原同步 handoff。保存原结果后，服务才追加原事件，再用同一 Native 从 `automation_events` 和 `multimodal_message_recipients` 核已记录事件、原操作引用和精确接收集合。新投递、原号／历史回查及作业恢复使用同一核对；个人清空不移除原接收证据。首次投递任一环节失败由原事务回滚，已记录原号的证据不符则保留待核。
- 投递前在原租户写锁下从不可变发布版本查找同来源、同模板的重叠接收人。用同一 Native 核原操作收据、发布事件及完整站内接收行。收据缺失、错类或收件不全时，待核的是此前投递。本次在写入前明确拒绝，后台可解除本次操作号的等待。只有核出同主体下仍有当前读取权限的旧通知时，才提示该通知、发布版和原操作号。没有重叠收件身份时可继续原投递。
- `PublishingExecution.run` 的新权限为 `notifications:read/manage/publish/public`；本人订阅仍用 `messages:read/manage`。宿主用原 Auth/Guard/ALS 权限投影构造 `PublishingAccess`。企业发布同时核成员、岗位、dataScope 和企业状态；政府监管身份不能代企业写。公共发布另须 `notifications:public` 及完整范围。
- [schema.sql](../../../migrations/001-postgres-baseline.sql) 与[正式021迁移](../../../migrations/001-postgres-baseline.sql)已登记的四张表保持同一结构，只用于仓储核对，不作为新的迁移执行。标识列为原 `VARCHAR(36)`，字符排序为 `utf8mb4_bin`；当前草稿／订阅的主键是 `(tenant_id,id)`，版本主键增加 `revision`。两份当前表保留同租户企业外键，两份版本表保留当前对象外键，均为原 `RESTRICT`；索引仍为 `notification_scope`／`report_subscription_owner`。

当前分类、有限受众排除、报告筛选与作业绑定仍存原 `body` JSON，经同源合同读写校验，不形成新物理列。news偏好仍用[008消息迁移](../../../migrations/001-postgres-baseline.sql)的 `(tenant_id,user_id,audience,topic)` 主键；站内接收仍由 `(tenant_id,event_id,user_id,audience)` 唯一键防重，原事件表没有新增跨排序外键。存量发布收据保留原 `communications_result`，033+的新领域收据遵守独立收据表约束，不追加结果宽列或重写全局CHECK。本目录没有新的结构增量；必要离线比对复用[原结构解析器](../../../../platform-core-host/src/postgres-structure.ts)的 `postgresStructureFromMigrations`，不执行SQL或把候选建表与既有迁移重复合并。

当前通知单项与列表读取原表的企业、状态、标题和更新时间列，与正文的租户／ID／修订及对应字段一并核对。标题沿原写入时的同一取值规则，更新时间须为原SQL返回的有效Date并与正文毫秒时间相同；搜索、日期筛选及排序不能采用与正文不符的列。坏行或索引不一致整次拒绝，不过滤为空列表。服务单项读取还核请求通知ID。历史版本及C05提交证明继续复用原不可变版本解码，不用当前列替换旧发布事实。

保存、审核通过、撤回及删除的原号读取使用 `parseNotificationStateReceipt` 绑定当时不可变通知版本及原操作者。保存核对应固化草稿和来源摘要，审核核原审核人，停止动作核当时撤回／删除状态；后来的更正或再发布不替换旧操作依据。缺版本或不一致保留原号待核，不以当前主体仍可读就确认旧结果，也不新增停止动作的来源在线前置。原审核申请／退回和站内投递继续使用各自原收据参加者，HTTP、操作号及表结构不变。

新闻分类候选与本人设置读取在 [postgres.ts](postgres.ts) 共用原 `multimodal_message_subscriptions` 行解码，核租户、准确用户／受众、主题及正文与索引修订；坏行或重复原身份拒绝整次读取，不过滤为空候选。旧行省略分类仍沿原合同表示全部分类，合法停用、关闭站内渠道及其他分类继续按原规则筛选。原500人单次上限不变；候选只供 [portal.ts](portal.ts) 的发布／撤回参加者逐收件人复权，不由订阅授予内容读取或发送权。

保存本人新闻设置须更新准确一行，并在同一 Native 复读本人、受众及修订，核启停、渠道和分类一致后才写原收据。新收据沿既有 `sourceVersion` 保存与原号和身份绑定的设置摘要；原号回查遇同一修订时复核摘要，旧无摘要收据仍核启停和渠道。设置缺失、修订倒退或同版不符保留待核；之后合法修改只改变当前设置，原号仍返回当时收据，不从当前分类推测历史。停用和回查不依赖分类目录，不增加表或原号。

周期报告订阅仓储从原表读取用户、受众、企业和状态列，与正文的租户／ID／修订及对应字段一并核对；本人集合还核当前查询的用户与受众。服务的单项、列表、重复订阅检查和控制投影复用同一本人校验，在报告授权或释放正文前拒绝其他用户、租户和受众。坏行或索引不一致整次拒绝，不过滤为空列表，也不从正文补原列。控制页和暂停仍只核原设置，不因此新增报告读取权或要求报告来源在线。

原号恢复与投递回读通过 `PublishingRepository.subscriptionVersion` 在同一 Native 读取原 `multimodal_report_subscription_versions`，核对应租户、通知订阅号和修订。保存／确认／暂停收据复用原 `parseReportSubscriptionOriginalReceipt`，必须与当时设置的原操作、用户、受众、企业、动作和状态一致；报告生成另核当时仍为活动且已绑定原规则，并与原固定周期查询一致。当前修改／暂停不替换旧生成依据，缺版本或不一致仍保留原号待核，不猜未执行或换号重做。本人暂停恢复继续只核原停止事实，不增加报告来源在线前置；没有新HTTP、版本字段、表或事务。

## 人工公告分类与接收准备

人工公告可在 `NotificationContent.categoryId` 选择原内容目录的真实分类。省略字段仍是原通用 `notice` 公告，只匹配原全部分类订阅；不为旧正文补默认字段，也不改旧内容或审核摘要。新分类在保存、审核及发送时核当前目录，进入原 `NotificationSourceSnapshot.category` 和固化 `sourceVersion`；映射时剥离正文中的 `categoryId`，不向严格来源合同塞额外字段。停用或不可见分类不能继续用于新发布。

`noticeCategories` 读取获权发布主体的当前分类。`readNoticeRecipients` 按具体分类读取原 `(tenant,user,audience,news)` 订阅候选，逐人核当前身份、主体范围、启停、站内渠道及类别，再对实际合法集合计数和分页；总数不包含失权或退订对象。沿原仓储至多500条候选，单页至多100条，通知仍只允许50个已选用户。同一用户的合法受众身份按 `(userId,audience)` 分别列出，由原草稿显式缩小身份；未指定身份仍沿原唯一候选规则。没有新增订阅、消息、授权、调度或操作表。

[当前来源](../../publishing-sources.ts)把 `PublishingSources.noticeRecipient` 接为 [createNoticeRecipientAuthority](notice-recipients.ts)，与原 `PublishingSources.recipient` 共用真实 `PublishingRecipientAuthority`／`publishingHost.recipientContext`。适配读取该接收人当前原身份及企业范围，旧公告目录候选也经过同一核验；不从用户ID或已存偏好授予权限。缺解析器、读取失败或未知错误保持拒绝；候选结果没有审核摘要或批准效果，保存和发送仍经原逐人正文投影及固定预览。

普通只读HTTP描述为 `MULTIMODAL_PUBLISHING_HTTP.notificationCategories`（`GET notification-categories`）和 `notificationRecipients`（`GET notification-recipients`），均为 `notifications:manage`、`startsNewBusiness=false`，处理器从 `createPublishingHttpHandlers` 返回。[增量控制器](nest.ts)已提供同名方法及查询参数，由中心按下文静态登记；包资产仍须包含本目录的身份适配。不增加client别名、T23/T30注册或批准执行入口。

后台 [notifications.tsx](../../../admin/communications/publishing/notifications.tsx) 继续使用原草稿表单、保存Hook、详情及确认。接收下拉选项绑定原用户及身份，同一账号不能同时选两种身份；旧未指定身份的选择原样保留并明确标注，不从旧审核推定身份。选择或清除具体分类时清掉接收选择并重置候选分页；跨页已选身份仍由原草稿保存和预览逐人复核。候选或分类读取失败时不提交具体分类草稿，可重读或明确清除分类后重新选择通用公告接收人。清除分类不自动保留原接收范围，也不变更订阅。已发布更正保留原版本，分类变化同样要求新预览、审核与确认。

发布主体选择沿原权限区分企业目录与公共通知。只有当前 `enterprise:read` 才请求原 `enterprise-pages`，加载、失败或失权时不释放缓存企业选项；目录失败可按原请求重读。当前有 `notifications:public` 时仍可独立选择公共运营，企业目录不作为公共公告的额外前置。保存仍读取所选主体的真实 `notification-catalog`，由原服务复核 `notifications:manage/public`、完整范围、来源和有限受众，不补空目录或新授权。原通知的主体固定；提交中、unknown及已取得原收据时不能切换主体。

## 发布者通知查询

原 `GET notification-pages` 使用同一个 `NotificationQuery`，支持通知编号或标题搜索、状态和更新时间范围。`parseNotificationQuery` 保留原字段schema，供后台准备、普通服务和同Native仓储共用；反向时间范围明确拒绝，不以空列表表示没有通知。搜索值继续由原 SQL 参加者绑定到通知ID与标题，状态、企业和日期条件及按更新时间倒序的原排序保持。

原服务先逐份核发布者及当前来源读取权，再对完整获权集合分页和计数；原仓储仍至多读取1000条，超限要求缩小条件，不把一页行数冒充总数。后台沿公共 `CoreList`、查询缓存及日期控件办理，改变筛选回到第一页。列表显示原通知ID、修订、原正文摘要、公共／企业范围及对应草稿预览、审核预览或发布版受众人数；发布与最近更新时间分开。摘要至多截取原正文120个字符，完整正文仍在原详情读取，不把准备说明当正文。预览人数不是已投递人数，原发布版时间不被更正草稿的更新时间替换，实际投递仍从原收据和消息记录核对。

## 原事件与当前消息读取

[events.ts](events.ts) 提供原 CoreEventContribution 片段、固定 envelope、解析和原收据确认。中心将片段合入同一个 Core 事件贡献。`notification.published`、`report.ready` 使用原 `automation_events`，正文和接收名录不进入公共事件 payload。

原 source.confirm 调 `confirmPublishingEvent`；原 outbound 候选取 `service.eventRecipientsIn`，接收人按其当前上下文调用 `service.messageIn`，再由原 `receive` 写接收关系。原消息查询的字段投影也必须调用 `messageIn`，不能继续用固定“新闻”标题或静态 topic 替代业务实际类别。详情只把返回的已登记 `source` 交给原路由映射，不生成任意 URL。管理读取逐份复核草稿、审核与旧发布来源，管理权限不能继续暴露已撤权正文。接收人撤权拒绝读取，撤回/失效不回传旧正文。报告投递依据本人明确确认的报告订阅，不再叠加无关的 `delivery` 默认类别偏好。

收件候选与普通前后台正文读取复用 [readRecordedPublishingEvent](events.ts) 的原投递证明，在释放接收集合或正文前核唯一原收据的操作号、租户、企业、对象修订、动作／受众、实际站内状态与事件ID。通知核相邻的原审核及发布版本，发布必须保留当时的申请、选择、准备、审核和接收材料，以及实际发布人和时间；C05提交与原号恢复共用这道版本核对。缺件、错域或损坏时保留原号待核，不凭收件行或摘要补认成功。原handoff继续核原操作引用与完整信封，撤回不新建投递；旧发布消息仍按当前获权来源显示撤回／失效状态。

收件详情同时核当前通知与原发布版的对象和企业。接收投影与最后一次业务来源读取都须指向原来源。来源仍可用时，两次结果都与原投递快照一致才展示正文。来源已按原定位撤回或失效时，只显示对应状态，旧正文和业务入口隐藏。

周期报告的原号、投递候选和消息详情共用 `readRecordedReportSubscription`。在同一事务读取收据所指的原活动订阅版本，核其确有作业规则，并将租户、企业、订阅者和受众与原结果核对。报告查询须符合该版订阅和原截止，原消息事件号须与该操作和订阅修订对应。收件人取自已核订阅，后续修改或暂停保留旧投递事实。详情使用同一次核对的报告并经 MM13 当前字段权限复核后才返回正文。

新报告投递沿既有 `sourceVersion` 保存实际 MM13 报告和完整 `report_ready` 事件的摘要。事件交接、收件候选和正文读取复核同一摘要；事件发生时间取实际生成时钟，不能用原计划截止或另一次读取时间替换。事件号、报告截止和去重规则保持原样。历史无摘要收据沿原订阅、确认、期间及事件号核对，不补猜当时的发生时间。

生成前和回读原报告时，都从唯一操作账核该活动修订的原 `report.confirmed` 收据及本人身份，并复用公共日历核截止时刻确属当时保存的规则版本。新投递同时核同一期的稳定操作号；历史无事件摘要的原号保持原样。当前暂停或更正确认不替换原规则版本，也不要求旧规则仍启用。原确认、规则或计划时刻不符时不新生成，已有原号保留待核。

作业恢复和重复期间查询的 `reportPeriodOperation` 用原 JSON 条件定位唯一操作候选，再核原收据、历史订阅、准确起止及事件号。缺证、错期或重复记录保持原操作待核，作业不以此生成新报告。确认已送达仍由原恢复与投递读取检查实际收件行及当前 MM13 读权。

新闻分类仍存原 `multimodal_message_subscriptions` 的 `(tenant,user,audience,news)` 行。`NewsSubscription.categoryIds=null` 表示全部分类，非空列表为所选分类；原未带该字段的 news 行按全部分类读取。**中心原 MessageSubscription 解码须接受该可选字段，原通用 subscribe 在启停 news 时须保留分类选择**，否则不得启用本写口。没有新增平行订阅表。

原通知撤回覆盖当时已发布的版本。后续更正版发布后，`notificationWasWithdrawn` 从同一 `multimodal_notification_versions` 读取撤回依据，旧收件仍只显示撤回状态，新版本照常复核当前接收权限；不新增撤回账或迁移。官网停用新闻订阅保留原分类，即使分类已下架也可停用；启用必须明确选择分类或填写“全部”，空白不扩大订阅范围。

官网新闻订阅默认按分类名称填写，另可显式选择 `categoryMode=编号` 并填写当前页面展示的分类编号。同名分类、名称包含分隔符或名为“全部”的单一分类用编号定位；未选择编号方式时保留原名称及“全部”规则。编号仍沿原 `SaveNewsSubscription.categoryIds` 的 UUID／30项上限解析，并逐项核当前分类的唯一匹配，不从编号授予读取权或扩大订阅。填写方式只用于原客户端准备，不进入业务 POST／收据；停用不解析填写方式或编号，继续保留原分类和同号恢复。

后台 [news.tsx](../../../admin/communications/publishing/news.tsx) 明确选择“全部分类”或“指定分类”，指定范围为空时不提交；停用始终保留已读原分类，清空输入不把有限选择扩大成全部。`saveNewsSubscription` 的所有新启用，包括全部分类，都读取真实当前分类目录；源未接、读取失败或不合法时拒绝。停用由服务从原news行保留分类，不接受停用输入改变以后重新启用的范围。原行缺省分类仍按既有全部语义读取，不更改旧记录。停用和原号重放不依赖目录仍可读取，仍参加原唯一操作与news行修订。

`newsSubscriptionControl` 只从原 `(tenant,user,audience,news)` 行读取本人已存偏好，字段合同为 `NewsSubscriptionControl`；不调用目录、不返回分类名或内容，也不由旧分类ID授权启用。原前后台新闻页面在完整目录读取失败后才调用该读口，继续展示原启停、分类选择及修订；失败不补空目录，未存行只表示本人尚无原偏好。页面仅可停用已启用的原设置，POST仍为原 `news-subscription`，保留原分类及修订围栏。官网沿同一 `message-news-subscription` 路由、Session／Access／Lifetime及原动作；`stopOnly`是页面准备限制，不是服务端授权，源缺失的新启用在原服务继续拒绝。目录恢复后须刷新再明确选择订阅。

后台复用同一原页面及 `usePublishingOperation("news")` 分区，目录失败不会提供另一套提交或操作号。“重新读取分类”重试原完整目录，来源恢复后才恢复分类办理；“读取原设置”仅重读本人偏好，供继续停用。只读刷新不清除未保存表单或未知提交输入；明确放弃调整仅恢复本页初始值，不提示业务已保存。失应答后只有此页原提交号、修订／启停收据、当前页面代次及未变化表单都匹配才解除对应草稿保护；表单改过或另一动作成功仍保留输入。原号由既有execute分配，不预建新号；未核清时停用与新提交均停用。

通知及报告订阅草稿页在 [shared.tsx](../../../admin/communications/publishing/shared.tsx) 的 `usePublishingDraftForm` 内组合原 `useCoreForm` 和原操作Hook，不另建提交或恢复机制。失应答后，仅当本页提交的唯一原号、企业、对象、草稿动作／状态和修订均与原收据匹配，且当前表单仍等于已校验提交快照，才解除对应未保存保护。校验到提交间已改输入、后续修改、页面／会话代次变化或另一收据均不清稿；正常应答继续由公共表单负责保存反馈。新闻启停也核同一校验快照边界，不把未随本次提交的输入标记为已保存。

普通描述 `MULTIMODAL_PUBLISHING_HTTP.newsSubscriptionControl` 固定 `GET news-subscription-control`、`messages:read`、`startsNewBusiness=false`，处理器从 `createPublishingHttpHandlers` 导出。客户别名独立从 `MULTIMODAL_PUBLISHING_CLIENT_NEWS_CONTROL_HTTP` 导出，处理器为 `createPublishingClientNewsControlHttpHandlers`。[增量控制器](nest.ts)已提供普通及 `selfNewsSubscriptionControl` 方法；中心须静态登记本子域，并在 `isMultimodalCustomerPath` 增加该固定GET。原8份客户别名和原POST不变；未登记且完整目录又不可读时，页面保持未接／拒绝。

`notificationControls`／`notificationControl` 仅从原通知表投影当前获权发布者可读的状态、修订、租户／企业引用、更新时间及原发布操作／版本／时间。它们不调用业务来源，不返回标题、正文、来源对象、模板、受众名录、更正或撤回材料；受限正文读取权不能被元数据入口扩大。列表仍按原 publisher 的当前企业、成员、dataScope 及 operator 身份过滤，支持原状态／企业／时间及有界分页，禁止标题搜索，不能从受限正文的匹配结果推断内容。总数只统计此次当前获权元数据集合，不冒充正文可读数量。原发布状态不证明关联业务来源当前有效。

后台 [controls.tsx](../../../admin/communications/publishing/controls.tsx) 提供只读原状态列表，进入既有 `notification-detail`。原 [通知详情](../../../admin/communications/publishing/notifications.tsx) 在完整正文读取失败时才按当前失败轮次读取该窄投影；元数据也未接或读取失败时保留错误，不补空成功。已读原修订可交给原 `withdrawNotification`／`notifications/:recordId/withdraw`，继续核当前发布权限、企业岗位、政府禁止代办、修订围栏及唯一操作账。没有新撤回命令、消息账或收件操作；旧接收关系和原发布证据仍保留。草稿删除仅处理从未发布的原草稿，已删除版本不恢复。

元数据列表和受限正文入口共用原详情路由、`usePublishingOperation` 的同一页面／对象分区和原 `PublishingFeedback`；没有第二个撤回页面绕开原unknown定位。原操作未核清时禁止新撤回，回读仍沿同一原操作号。元数据及当前修订失败／刷新期间停用办理并隐藏旧状态。原正文可读时继续原详情消费，新增元数据读口未登记不会阻断既有正常流程。投递明细和历史正文仍按各自原来源复权。

草稿或退回稿的旧正文不可读时，有 `notifications:manage` 的发布者可从原详情进入编辑。编辑器用当前原状态定位通知、企业和修订，从空白表单重新选择获权来源及接收对象。保存仍走原草稿动作，保留通知编号和原发布记录，已发过的通知仍须填写更正说明。旧正文、名单和预览不回填，原状态刷新、变版或结果待核期间不可提交。

旧发布材料使完整详情不可读时，原详情根据当前原状态另读 `GET /notifications/:recordId/preview`。只接收该通知、企业、修订和办理状态相符的当前获权预览，待审核时还核原申请摘要。预览刷新、错版或无法读取时隐藏正文和相关操作。可读的新草稿仍沿原提交、审核和人工投递办理，旧发布正文及历史保持原读权。

同一详情在仅能读取原状态时，也可按其中的原投递操作号手动核对收据。服务仍核本人、当前通知读权、不可变发布版的办理人、准确事件和实际收件。状态页只显示已核对的投递状态与版本，不展示人数、受众或旧正文。原发布版缺失或办理人不符时保留原号待核，后续撤回与更正不能代替它。

两份普通读口为 `MULTIMODAL_PUBLISHING_HTTP.notificationControls`／`notificationControl`，固定 `GET notification-controls` 和 `GET notification-controls/:recordId`，均为 `notifications:read`、`startsNewBusiness=false`，处理器从 `createPublishingHttpHandlers` 导出。[增量控制器](nest.ts)已提供同名方法及 `@Query`／`@Param`，中心须静态登记本子域，并把新后台 `controls.tsx` 源码／声明／产物加入原标准包清单。本组没有客户别名、公开内容入口或新的发送渠道。

当前 MM04 的内容与合作消息由中心 [portal-communications.ts](../../portal-communications.ts) 接入原消息队列，内容复用同一 news 订阅，合作按原申请人与办理人核权。本目录 [portal.ts](portal.ts) 的 `createPortalPublishingConsumer` 只保留内容发布／更正／撤回窄口，不应装配到包含合作办理的全部 `PortalSources.events`。该窄口核原内容版本、订阅及逐接收人当前权限，再调用 `PortalMessageParticipant.stageIn`；原Portal收据保存后才经 `confirmPortalPublicationIn` 交接，不能在callback中另存一份publishing操作。未来生效仍交原公共作业，不能提前receive。

发布域适配从相邻的已保存版本确定首次发布、更正、撤回或归档。更正须能回查此前指向同一内容及企业的真实发布版；撤回和归档继续使用原发布指针的分类和受众。归档保留较旧的已生效版本时，该版亦须是归档前发布范围内的真实发布版。事件的发生时间取该次版本更新时间，生效时间取原发布或撤回值。确认交接再核官网原操作号、同主体及真实办理人，确保收据的准确动作和内容修订与事件一致。

根队列确认可在同一 Native 调用 `readRecordedPortalPublicationIn(store.portal, tenantId, operationId)`。该入口从原操作收据确定唯一内容及修订，再还原发布事件定位、企业和状态。根接点仍须比对完整消息信封并复核每位接收人的当前权限。直接使用 `confirmPortalPublicationIn` 的场景也复用这份证据，沿原收据提交后的确认顺序办理。

## MM23 与公共批准

T23 的完整财务助手消费者尚须以其正式固定来源接入；普通服务继续保存通知草稿与预览，核原收据与完整预览。`createPublishingNotificationConsumers(service).saveDraft` 保留企业首稿的旧窄口，不代替完整 T23 合同。模板允许值由合同限定，正文来自原来源；不存在模型指定 URL 或任意正文执行。

[发布域适配](consumers.ts) 也提供与原 T23 输入、输出相容的 `saveDraftWithPreview`，供宿主复用同一发布服务。它核对草稿收据、预览版本、摘要、模板、渠道及原接收／排除范围，发生并发更正或读取失败时应按保存的原操作号核对。`sendApproved` 交还原 held-effect 的站内结果前核对操作号、对象、版本、接收事实和来源摘要，批准消费仍由原 C05 和同一 Native 事务完成。

T30 的完整助手参加者尚须以其正式固定来源接入。[通知批准调用](approved-call.ts)使用原已审核预览，核固定版本、摘要、渠道、原操作和实际站内结果；旧窄口 `readPreview` 同样要求真实状态已审核。普通 `readNotificationPreview` 返回 `lifecycle` 区分草稿准备与已审核。`NotificationPreview` 的字段与现行 MM23 `OriginalNotificationPreview` 一致。类别、有效期、实际 audience 和接收人、来源修订都纳入 `sourceVersion` 摘要，再由 `previewHash` 绑定整个预览。草稿准备快照与审核记录分开，读到预览不代表已批准。

`parseNotificationPreviewView` 由原服务及后台 [notifications.tsx](../../../admin/communications/publishing/notifications.tsx) 共用，逐项核预览与当前通知固化的 `prepared`／`review` 材料。通知、企业、修订、lifecycle、完整正文、模板与渠道、实际接收人及排除原因、类别、重要性和有效期均须相同；不能只因字段结构合法就展示其他通知或旧版预览。两份材料经同一schema规范化后比较，兼容原排除列表缺省为空，但不排序或删改接收人来迁就响应。页面缓存键包含原摘要，重新读取通知或预览期间隐藏旧预览并停用审核／投递。T23/T30继续调用同一 `readNotificationPreview`，没有新批准入口或HTTP合同；原服务的当前来源、对象及订阅权限检查仍在该核对之前执行。原 OpenAPI 仍使用字段schema，不新增未经登记的ZodEffects。

宿主将原 `@rental-os/ai-native-server/approval-persistence` 的 `createPublicAiApprovalPersistence().attachEffect` 结果传给 `createPostgresPublishingApprovedCall`，再调用 `sendApprovedNotification` 或消费者 `sendApproved`。固定实现来源是 `packages/ai-native-server/src/approval-persistence.ts` 与 `src/runtime/approval-consumption-persistence.repository.ts` 的 `effectTransaction`；本目录的窄口逐项对应其 authorize/recover/replay/prepare/commit。公共 Proposal 从 platform-contracts 根出口、上下文从 `/ai-gateway` 导入。

原 `ApprovalEffectSource.resolve` 须核 Task/Run/Step/action/inputRef/lease 和 `PublishingApprovalBinding`，包括 `inputHash`、当前主体与原业务操作号；`assertCommitted` 须在同一 native 读取原 publishing 结果及接收行。prepare、Core 草稿状态/原结果、原站内投递、commit 使用同一 native；不存在 `approved:true` 入口。unknown 只用原 operation/task/action 读取，不能换号。普通人工确认不依赖 AI。这里只交付消费者，公共工具注册、TaskRegisteredExecutor 装配仍由原宿主维护。

投递入口先沿 C05 的当前读取授权核对原消费。已有匹配的提交时，只复核原通知收据和收件证据，提案过期或执行窗口关闭不触发新投递。原收据缺失、原号不符或读取权限失效时保留待核。原消费和通知结果均未成立时，首次投递仍须提案有效以及当前 C05 执行授权，原 Native 准备与提交继续复权。

MM23 的 T30 只读恢复可接 `createPublishingNotificationConsumers(...).observeApproved`，从原任务记录重建同一份已登记的 C05 调用。此入口沿原收据读取权限核不可变审核版本、原消费提交、批准专属指纹和实际站内收件。没有已提交的 C05 消费时仍为 `unavailable`。普通 `readOriginal` 继续用于原号核对，其结果单独不能证明 C05 已提交。宿主仍负责把 T30 确认参加者接到此只读入口。

原事务工厂从 [approved-call.ts](approved-call.ts) 登记进程内调用身份，`sendApprovedNotification` 在进入写事务前只接受该工厂的原返回对象。手工拼装或spread复制的调用、替换回调、改变context／Proposal／命令均拒绝；创建时的私有材料另作副本，等待期间不能被外部改写。工厂同时固定原 `attachEffect` 的 authorize／recover／replay／prepare／commit 方法，不能在创建后换成空回调。该WeakMap只保护原适配身份，不持久化批准或操作，也不证明已获批准；原C05、当前resolve、唯一Native及原收件核验继续执行。登记函数不从本域公共index导出，外部宿主应把 `createPostgresPublishingApprovedCall` 或 `createPublishingC05ApprovedCall` 的返回值直接交给原服务／T30参加者，不自行复制或序列化函数调用。恢复仍从原held和持久批准重建调用，不沿内存登记恢复授权。

[approval.ts](approval.ts) 提供 `createPublishingC05ApprovedCall`，接原 `createPublicAiApprovalPersistence` 的 `attachEffect`、完整原 held、公共 Proposal、原审核 `command/preview` 及当前 `resolve` 权威，返回原 `createPostgresPublishingApprovedCall`。它核同一个 Task/action/proposal/operation 及持久材料摘要，再由公共 C05 复核 Run/Step/lease 和原批准消费；不自行派发 Task 或登记工具。

`createPublishingApprovalEffectSource` 保留完整 held 泛型及原 Native 类型，只读取本域所需定位字段，不复制 C05 DTO，也不把可选 AI Prisma 模型引入普通 Core 编译。原公共 `ApprovalEffectSource<PublishingApprovalBinding>` 与 `createPublicAiApprovalPersistence().attachEffect` 可直接供给此结构端口。`current.resolve` 必须来自原宿主当前 Task、Core、对象及字段权威；缺失则拒绝，不能用恒真上下文替代。公共 C05 在提交前后仍调用该权威，新的适配不缩减原检查。

新的 `assertCommitted` 在公共 C05 传入的同一个 Native 查询唯一 `multimodal_operations`、审核和发布的不可变版本，以及原 `multimodal_message_recipients`。它逐项核原批准专属指纹、实际 `in_app_recorded`、来源摘要、事件身份和完整接收集合；版本读取复用 `decodePublishingNotification` 的原仓储索引及摘要校验，并核发布版保留原选择、准备和审核材料，以及实际发布人和时间。人工发送的收据、缺失或摘要损坏的版本、不同身份或同人数的错误收件人都不能被补认成此次批准成功。新适配没有新增表、结果分支、迁移、消息账或运行器。

## 周期报告

当前用户选择获权企业、报告类型、日/周/月周期与受控 `multimodal.previous-period.v1` 模板，保存后另行确认。原订阅保存 operationId、用户/audience、版本、范围和真实原作业引用；相同用户的相同条件不能另建重复订阅。

查重使用原报告查询的实际方式投影，专类报告省略方式与显式同方式视为相同范围；不修改旧订阅及其预览摘要。确认和生成还会核对其他同范围活动订阅，历史重复项须先暂停多余订阅，不能同时启用或重复生成。

`parseReportSubscriptionCriteria`／`parseSaveReportSubscription` 复用原字段schema，并检查专类报告的已填写运输方式必须与类型一致；省略方式仍沿原专类查询，综合报告可保留一种方式或明确清空为全部。不接受“公路报告＋铁路筛选”并在生成时静默改成公路。后台沿同一 `reportSubscriptionModeIssue` 定位表单字段，新保存及官网确认准备在原提交前校验；服务的新保存、确认和生成在原事务内再次校验，原MM13仍决定报告事实。旧订阅和预览摘要原样保留，暂停、本人控制及原结果读取不依赖这项新办理校验，不换号重做已记录操作。

编辑活动订阅先在同一事务暂停原规则，草稿保留原 `job` 绑定；暂停态编辑也保留该绑定。再次确认由原作业参加者发布同一规则的新版本，不能因编辑丢失原规则引用而另建一条周期计划。

直接暂停和编辑活动订阅共用停用前核对。先比较当前订阅与同修订的不可变记录，再通过原自动化版本读口核规则确属该订阅、修订和委托本人。缺原版本或关联到本人的另一条规则时明确拒绝，不调用停用。本人暂停不读取 MM13 报告内容，实际停用仍由原作业参加者在同一事务确认。

编辑已有订阅和确认启用时同样核原订阅修订，防止被替换的作业绑定随新草稿保存。首次确认须得到该订阅的实际已发布规则版本。恢复订阅只接受同一规则的更新版本，并在保存活动状态和原确认收据前核对新版本的委托与订阅材料。

后台编辑明确显示运输方式：专类报告随类型同步，综合报告保留可见选择并允许清空为全部；客户、线路等原筛选保持不变。切换类型不能把隐藏的旧方式带入新报告，或静默扩大已有综合报告的筛选范围。

官网订阅详情的“调整报告订阅”复用原设置路由与 `report-subscription-drafts`，只调整本人的原订阅，不另建同范围订阅。页面复读原版本和摘要，企业归属不可换，原客户／线路／区域筛选保留；专类转综合保留原运输方式。保存活动订阅前明确告知会暂停，保存后须重新确认。未知结果继续按原操作号读取，不换号再保存。该消费仍依赖真实 client 报告投影，缺接点时保持不可办理。

官网设置页刷新后从原本人订阅读口找同一企业、类型、周期和完整筛选的记录，与服务端查重共用同一比较；存在时提供直达原详情的入口，草稿须在详情核对原收据后确认。调整后范围未变时也返回原订阅。准备保存会再查相同范围，旧页面不能借此另起保存，服务端事务仍负责最终查重。没有新路由、写入或恢复缓存。

官网订阅收据须与原动作的业务类型和状态一致，提交响应另核本次企业、预期下一修订及启停状态。响应不一致保留 unknown，不能把“确认但仍为草稿”等矛盾结果提示为成功；后续按原号读取真实收据，不重发保存。

`parsePublishingReceipt` 由原服务、仓储和前后台消费者共用，校验原动作、业务类别和实际状态。只有通知投递或报告生成能带原站内事件、接收数及渠道；周期报告必须带同企业原报告及本人唯一接收，保存／审核／启停不能冒充投递。后台各原页面还限定可接受的动作和 operator 身份；矛盾响应在原 `useMultimodalOriginalOperation` 接受收据之前拒绝，原操作号继续待核。OpenAPI 沿原 `PublishingReceipt` 字段 schema，跨字段业务约束由此解析函数和原服务明确执行。没有新增缓存、提交器或恢复账，字段校验也不替代服务端权限和原持久事实。

`assertReceipt` 对原 `report.paused` 只核当前本人、租户、audience、原订阅及同企业引用，不重新要求报告读取权。暂停收据仅记录已持久的停止事实，不携带报告、事件或投递结果；先经原收据解析拒绝字段矛盾，再按原号读取或幂等回读。报告权限在暂停后变化时，既有后台恢复和客户 `readReceipt` 仍可核对本人原停止结果，不再次停用或换号提交。保存、确认、生成及报告正文的原结果继续复核当前报告范围和字段投影，当前 Core／消息读取权及原操作本人限制均保留。

保存和确认的原号按不可变订阅版本中的范围核当前权限，确认收据另核该版保存的原周期规则；不以新筛选或规则仍启用为前提。当前行与原版同修订却有差异时，保留原号待核。

`reportSubscriptionControls`／`reportSubscriptionControl` 从同一原订阅仓储投影本人已存设置，供报告权限失效后准备暂停。`ReportSubscriptionControl` 只包含本人／租户／audience、原企业引用、报告类型与周期、修订、状态、原操作、更新时间、原暂停摘要及规则关联标记，不含报告正文、金额、客户／线路／区域筛选或企业业务名称。集合沿原仓储最多1000条的有界读取，并核原记录数量及唯一标识；超限拒绝，不把截断集合冒充全部。每一行重新核本人及当前端，其他用户、租户或audience的记录整次拒绝。`hasRule` 仅表示原订阅保存了关联，不证明作业已接通或正在运行。

后台 [reports.tsx](../../../admin/communications/publishing/reports.tsx) 的本人控制列表／详情使用公共 `CoreList`、`RecordDetailLayout`、确认及原操作恢复。原报告列表页头保留独立入口，报告查询失败不阻止进入本人设置；控制详情仅办理活动且已关联规则的本人暂停，服务仍核当前修订、`reportSubscriptionHash`、原公共作业及真实停用结果。官网 [client.ts](client.ts) 登记 `message-report-subscription-controls`／`message-report-subscription-control`，准入与页面仍由原客户贡献及 `ClientAccessPort` 读取；准备暂停时复读本人控制投影，核对象／版本／摘要／状态，提交和同号恢复继续用原报告订阅动作及唯一操作收据。没有新的暂停命令、订阅表、操作账或调度器。缺原规则权限或作业参加者时拒绝，不能给普通用户补管理权限。

控制详情在暂停态才核 `parseReportSubscriptionPauseReceipt`，只接受同一企业、本人端、订阅修订和原操作的 `report.paused` 事实；保存／确认收据不能在控制页冒充暂停成功。后台与官网均不借控制投影读取报告、调整筛选或重新确认订阅，这些继续进入原获权详情。后台停用原收据核对中的并行动作，失败／刷新期间隐藏旧收据，原号未核清不另发暂停。

普通控制描述为 `MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionControls`／`reportSubscriptionControl`，分别是 `GET report-subscription-controls` 和 `GET report-subscription-controls/:recordId`，均为原 `messages:read`、`startsNewBusiness=false`。客户新增两份别名单独从 `MULTIMODAL_PUBLISHING_CLIENT_CONTROL_HTTP` 导出，处理器是 `createPublishingClientControlHttpHandlers`。[增量控制器](nest.ts)已提供普通及 `selfReportSubscriptionControls`／`selfReportSubscriptionControl` 方法和原参数；中心须静态登记本子域，再给 [customer-center.ts](../../customer-center.ts) 的 `isMultimodalCustomerPath` 加入这两个固定 GET，原 [浏览器入口](../../../../../apps/multimodal-web/src/browser.tsx) 消费同一允许表。原8份客户别名保持原样，暂停 POST 仍复用已有 `report-subscriptions/:recordId/actions`。未完成中心登记时新控制页保持未接／拒绝，不以空列表声称可办理。

后台 [plan.tsx](../../../admin/communications/publishing/plan.tsx) 和官网 [report-plan.ts](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/apps/multimodal-web/src/messages/report-plan.ts) 只展示原计划说明：日/周报告在 `Asia/Shanghai 08:00` 生成上一完整期间，月报对应当地每月1日08:00；原 `latest` 补跑只取 168 小时内最近一次，不暗示补齐每个漏期。月份计算继续交原公共日历。官网装配和准入共用同一增强路由，原动作、字段、寿命及操作恢复均保留。

后台 [receipt.tsx](../../../admin/communications/publishing/receipt.tsx) 在本人原订阅详情明确核对 `subscription.operationId`，使用已有 `/publishing-operations/:recordId` 读口。收据必须匹配已读订阅的租户、企业、身份、版本、动作及实际状态；无收据保持待核，错误或字段矛盾不显示成功。核对只读原结果，不重发保存/确认/暂停，不新建 HTTP 或业务账。

后台订阅详情与原编辑页共用 `useReportSubscriptionOriginalReceipt` 的同一原号查询，自动核对当前编辑依据后才开放确认、调整或保存。查询键沿原会话并带本人／端、企业、对象、修订、原号和状态；读取中、失败、占位或原收据未取得时停用新动作，提交前再核本页依据。原编辑依据随真实查询以 React 状态更新，未保存输入仍保留，不能借新查询修订覆盖旧稿。独立本人控制页的暂停及暂停原号读取继续沿原边界，不额外要求报告读取权，也不新增操作缓存、恢复器或业务号。

官网的同一订阅详情由 [client.ts](client.ts) 沿 `/my/messages/publishing-operations/:recordId` 读取原操作，显示保存／确认／暂停的实际收据版本；与后台共用 `parseReportSubscriptionOriginalReceipt`。每次读取沿当前 client 身份和原页面寿命，不用 operator 查询代替；无收据显示待核，版本或状态不符拒绝本次页面结果，不触发业务写入。订阅确认收据不证明周期报告已经生成或消息已经投递；客户报告来源未接时，报告目录、业务详情及报告内容仍拒绝读取，已持久的本人暂停收据按上文的原恢复边界办理。

详情取不到原收据时，须复读到完全相同、仍获权的本人订阅，才能保留原控制及历史入口并提示待核。详情提交准备另核状态：原草稿或已暂停订阅可确认，已启用且仍有原规则绑定的订阅可暂停。独立控制页仍按原边界允许本人暂停，不因报告收据暂不可读而改用另一个订阅或重发原操作。

`reportDeliveries` 回查本人订阅已经生成报告的原站内投递，使用同一 `multimodal_operations.communications_result`，不增加报告、消息、作业或结果表。仓储 `reportDeliveryOperations` 只取该租户、本人及原 audience 的 `report.generated` 操作候选，按原报告 `query.cutoff` 倒序及操作号稳定排序；`from`／`until` 是该原截止的筛选，不改报告实际期间或重新生成。候选最多1000条，超限要求缩小截止条件。服务固定已读 `subscriptionRevision`，逐份核同企业／订阅、原结果修订、本人操作和原MM13当前报告投影，再核原站内唯一接收行，最后对本次可读集合分页和计数。当前失权项不进入可读总数；缺源、未知错误、损坏收据、缺收件或同周期重复结果拒绝，不补空成功。

历史列表先核原投递证据及同一订阅期间的唯一性，再读当前获权的 MM13 投影。即使一份重复报告当前已不可读，也保留原号待核，不把另一份当作周期唯一结果。有读权的结果缺原站内收件时同样待核。

`ReportDeliveryQuery`／`ReportDeliveryPage` 和 `parseReportDeliveryReceipt`／`parseReportDeliveryPage` 是前后台共用的字段及原结果核对。保存、确认和暂停收据不能冒充报告投递；历史报告保留其原查询筛选、期间、截止、来源版本及操作引用，修改或暂停订阅不替换它们。翻页仍固定已读订阅修订，返回行数、原操作／事件／周期唯一性及截止条件须与查询一致。报告内容仍用原报告权，不由本人控制投影授权。

后台和官网可从本人订阅设置进入历史投递。本人设置只定位订阅、企业和修订，历史列表与生成收据逐份核 MM13 当前读权及实际收件。仅失去创建报告权限的用户仍可读取获权旧报告。保存、确认和生成仍按原办理权限执行。当前端缺报告来源时保持不可用，有来源且没有可读结果时如实显示空列表。

后台 [deliveries.tsx](../../../admin/communications/publishing/deliveries.tsx) 在原订阅详情按需打开，用公共 `CoreList`／`DatePicker`／`RecordFacts` 展示原报告、截止、实际站内状态及原结果。它与原订阅收据核对、确认／暂停及失应答恢复互斥，原号未核清不另发动作。官网 [client.ts](client.ts) 登记只读 `message-report-subscription-deliveries`，从原订阅详情进入，先选择 `Asia/Shanghai` 的报告截止月份，再有界分页；年份选择和月末边界只用于读取，不能作为原计划或报告生成依据。每次沿原client会话、访问口及寿命核本人订阅和原报告，原查询与摘要只从已授权结果读取，不重算金额或创建操作。

后台选中已核原投递后，“打开原报告”只将原 `GeneratedReport.enterpriseId/source.id` 交给既有 [reporting-report 页面](../../../admin/reporting/index.tsx)。公共Router继续核 `reporting:read`，原MM13详情与导出接口各自重新核当前企业／报告权；不从订阅摘要生成另一份报告，不用当前查询替换原快照。读取失败、刷新或原操作办理期间不提供旧投递入口。客户仍需正式MM13客户投影及已注册的原报告入口，不将客户导航到后台。

普通描述是 `MULTIMODAL_PUBLISHING_HTTP.reportDeliveries`，固定 `GET report-subscriptions/:recordId/deliveries`、`messages:read`、`startsNewBusiness=false`，处理器为 `createPublishingHttpHandlers(...).reportDeliveries(principal, params, query)`。客户别名单独从 `MULTIMODAL_PUBLISHING_CLIENT_DELIVERY_HTTP` 导出，处理器为 `createPublishingClientDeliveryHttpHandlers`。[增量控制器](nest.ts)已提供普通及 `selfReportDeliveries` 方法和 `@Param`／`@Query`；中心须静态登记本子域，将新后台 `deliveries.tsx` 源码／声明／产物纳入标准包清单，并在 `isMultimodalCustomerPath` 的原允许表加入这个固定GET。原8份客户别名不变；客户MM13来源和字段投影仍须真实接通，缺接点保持未接／拒绝。

同一组件的 `NotificationPublicationOriginalReceipt` 在原通知详情核对 `publication.operationId`。`parseNotificationPublicationReceipt` 将原投递收据与发布时的企业、通知、`publication.revision`、来源版本及有限接收人数匹配，不能用更正草稿或撤回后的当前修订冒充原投递版。页面显示原操作、发布版、收据实际站内状态及人数；核对或办理中停用相应动作，读取失败隐藏旧结果，无收据不提示投递成功。服务端仍按原收据本人身份与当前对象权限读取，不因其他发布者能查看通知就开放其收据；原投递记录不表示后续更正已发送、通知仍有效或外部渠道已送达。

原通知详情的 [history.tsx](../../../admin/communications/publishing/history.tsx) 按需回查原 `multimodal_notification_versions`，用共享 `CoreList` 倒序分页，显示各次保存、审核、发布及撤回的当时状态、原材料、记录人和更正依据。选择旧记录后仍使用原投递收据组件核对该记录保留的发布版，不恢复旧内容或重发。`NotificationVersionQuery.currentRevision` 固定当前已读修订，发生更正后须先刷新通知；页内所有旧来源继续经当前读取权核对，失败不回传部分历史。总数来自同一通知、租户及当前修订上限的原表计数，不用当前修订数冒充实际记录数。没有新表、迁移、操作结果分支或客户历史接口。

历史读口为 `MULTIMODAL_PUBLISHING_HTTP.notificationVersions`，固定 `GET notifications/:recordId/versions`、`notifications:read`、`startsNewBusiness=false`；处理器 `createPublishingHttpHandlers(...).notificationVersions(principal, params, query)` 调原服务和同事务仓储。[增量控制器](nest.ts)的同名方法及 `@Param`／`@Query`已由[根子域注册](../../subdomains/registry.ts)纳入原Nest，后台 `history.tsx` 及其声明/产物在原标准包清单登记。新宿主须沿同一登记装配，未登记时请求失败；源码登记不代表实际历史HTTP或页面已验。

`ReportJobs.confirmIn/pauseIn/authorizeRunIn` 连接现有 `platform-server/src/modules/automation/scheduler.ts` → 原 AsyncJob/worker，不创建定时器。worker 重建订阅者当前身份，以固定原 operationId、jobId、ruleId、订阅修订和 scheduledFor 调 `runReportSubscription`；它不在 HTTP 中发布。首次生成在同一 Native 核当前本人活动订阅与不可变版本完全一致，再用原版本核作业、确认收据和企业范围，调用 MM13。版本缺失，或同一修订的筛选或作业绑定不符，均拒绝新生成。原号已记录时仍核当时的订阅版本、报告和接收行；之后暂停不会重新生成旧报告。历史重复周期从原 communications_result 查原操作，不重做。

`ReportingSources.catalogIn/authorizeSubscriptionIn/generateIn/readIn` 由原 MM13 提供。`generateIn` 必须在 caller native 中保存真实 MM13 报告，不能调用会新开事务/另存操作的公开 `saveReport`。报告查询采用与 MM13 相同的半开期间，截止时间固定原 scheduledFor；周一生成上一完整周，月首生成上一完整月。金额、缺项、数据源和文件由 MM13 决定。`readIn` 复核持久原对象并返回当前获权 `GeneratedReport` 投影；服务核对它与原投递字段一致，字段收窄后拒绝回传旧汇总。client 必须有真正的客户投影，不能替换成现行 operator 报表或补零。上述端口未装配时拒绝确认/生成。

`ReportingSources.audiences` 明确原来源实际支持的端，缺省仅 `operator`。客户目录、列表、订阅保存／确认及报告内容和相关原结果读取在原方法调用前核此声明，当前后台专用来源不能以空目录冒充客户没有报告。本人原暂停收据只核原停止结果，不读取报告来源，边界见上文。MM13 接出真实客户范围和字段投影后，须在同一来源显式包含 `client`；每次本人／企业／报告授权及原对象投影校验仍照常执行，声明不能替代授权或用恒真来源补接点。

客户周期执行还需要[原报告宿主](../../report-jobs-host.ts)提供真实的同Native客户上下文。现有 `createReportCoreContext.accessForUser` 的受众参数及当前主体核验都固定为 `operator`，不能仅扩展MM13的 `audiences` 就宣称客户作业接通。根须从原客户身份／Core范围重建当前 `client` 主体，并与MM13本人报告投影、原委托及原作业共享同一事务；本域不把客户替换为员工或构造身份方法。

## 直接消费者与验证入口

[module-http.ts](module-http.ts)导出 `MULTIMODAL_PUBLISHING_READ_HTTP` 和 `createPublishingReadHttpHandlers`，只选择 [http.ts](http.ts) 声明的后台查询与4项客户GET别名。普通描述保留原对象及schema身份；客户描述沿原对象显式补 `audience: "client"`，保留 `targetAudience: "client"`。所有解析和业务调用继续复用原绑定器。

[nest.ts](nest.ts)导出 `PublishingReadController`，使用原 `cores/multimodal` 前缀、两个 [HTTP注入token](../../subdomains/http-runtime.ts) `MULTIMODAL_HTTP_SERVICE`／`MULTIMODAL_HTTP_PRINCIPAL` 和 `invokeMultimodalHttp`，逐项调用同一根 `MultimodalService.publishing`。所有查询均为GET并带 `Cache-Control: no-store`；没有复制旧控制器、创建发布服务、会话、权限或事务。以下普通方法及所列参数已在该增量控制器声明；[原Nest](../../nest.ts)从同一根子域注册聚合其控制器，实际HTTP仍须原宿主核收。

| 方法／描述键 | GET路径 | 增量控制器参数 |
| --- | --- | --- |
| `notificationCategories` | `notification-categories` | `@Query` |
| `notificationRecipients` | `notification-recipients` | `@Query` |
| `notificationControls` | `notification-controls` | `@Query` |
| `notificationControl` | `notification-controls/:recordId` | `@Param` |
| `notificationVersions` | `notifications/:recordId/versions` | `@Param`、`@Query` |
| `reportCalendar` | `report-subscription-calendar` | 无 |
| `reportSubscriptionControls` | `report-subscription-controls` | 无 |
| `reportSubscriptionControl` | `report-subscription-controls/:recordId` | `@Param` |
| `reportDeliveries` | `report-subscriptions/:recordId/deliveries` | `@Param`、`@Query` |
| `newsSubscriptionControl` | `news-subscription-control` | 无 |

客户新增4项只读别名保持原独立描述及绑定器出口，同名方法由增量控制器声明，仍带原 `audience=client`／`targetAudience=client`。本子域已静态登记，[isMultimodalCustomerPath](../../customer-center.ts)只允许对应固定GET和UUID参数形态，继续经原本人Guard。它们没有新的POST、作业执行或批准执行入口。

| 客户Nest方法 | [本域HTTP](http.ts)描述／处理器出口 | GET路径 |
| --- | --- | --- |
| `selfReportSubscriptionControls` | `MULTIMODAL_PUBLISHING_CLIENT_CONTROL_HTTP`／`createPublishingClientControlHttpHandlers` | `my/messages/report-subscription-controls` |
| `selfReportSubscriptionControl` | 同上 | `my/messages/report-subscription-controls/:recordId` |
| `selfReportDeliveries` | `MULTIMODAL_PUBLISHING_CLIENT_DELIVERY_HTTP`／`createPublishingClientDeliveryHttpHandlers` | `my/messages/report-subscriptions/:recordId/deliveries` |
| `selfNewsSubscriptionControl` | `MULTIMODAL_PUBLISHING_CLIENT_NEWS_CONTROL_HTTP`／`createPublishingClientNewsControlHttpHandlers` | `my/messages/news-subscription-control` |

[module.ts](module.ts)导出 `publishingReadModule`，ID为 `communications-publishing-reads`。`PublishingReadModuleContext` 只接已创建的根 `publishing` 引用，`createServices` 返回同一引用；它不是早期财务服务工厂，不能放进 [subdomains/services.ts](../../subdomains/services.ts) 在根发布服务创建前执行。贡献使用原权限，providers、权限增量和service HTTP均为空；OpenAPI保留原schema交根转换器，后台仅声明既有 `admin/communications/publishing/index.tsx` 入口。

[纯HTTP聚合](../../subdomains/http.ts)登记上述读取路由，[子域注册](../../subdomains/registry.ts)消费本模块控制器／资产。[中心路由](../../publishing-http.ts)从同一读口声明排除本子域的后台读口，保留原16项普通入口及8项客户别名，避免重复路由与OpenAPI；[原Nest](../../nest.ts)旧方法保持原入口。本模块 `assets` 包含本README和三个模块的源码／JS／声明，已有后台及身份／批准直接依赖由[标准包清单](../../manifest.ts)静态声明。登记不证明实际身份、HTTP、SQL或页面验收。

[统一仓储](../../publishing-storage.ts)把原发布域收据写入既有 `communications_result`，原 `/operations/:operationId` 与客户恢复入口均读取同一账。[当前来源](../../publishing-sources.ts)复用原订单、客服、报告、门户及每位接收人的当前身份，保存后由原同步handoff核精确收件集合；公告候选使用同源 `noticeRecipient`，不能从已存偏好生成身份。[正式021迁移](../../../migrations/001-postgres-baseline.sql)保存发布版本与订阅，不读取本目录schema说明，不因新模块重写原CHECK或追加宽表结果。

官网宿主已合并固定 `/my/messages/` 允许表、`createMessagesPublishingAccess` 及正式 `./client-publishing` 出口，继续使用同一个会话和操作存储。后台 `publishingPages` 与原消息详情展示相同服务投影；撤回、失效或撤权不继续释放历史正文。

周期报告的 [原作业参加者](../report-jobs/README.md) 用 caller Native 复用 `AutomationRulesApplication.save/publish/disable`。[根宿主](../../platform-host.ts)在选择原通信自动化装配时，以同一静态动作目录创建 `createCoreAutomationDelegation`，再将原规则访问、报告来源、jobs／participant交给同一通信自动化贡献；[报告上下文](../../report-jobs-host.ts)持原Core租户锁、原审计／handoff和末次复权，不另开业务事务。普通报告用户只消费已登记报告动作的消息／报表权限、当前本人确认与原委托；未选Core范围的默认 `withAutomationDelegate` 仍要求 `system:integration:manage`，不能给订阅者补管理权限或用同形对象假造委托。

月计划复用[原公共日历合同](../../../../core-contracts/src/automation.ts)的 `monthDays` 和[原报告计划](../report-jobs/plan.ts)的 `monthDays:[1]`，不在页面或本域增加调度器。正式宿主仍须选择同版动作／参加者并运行原scheduler／AsyncJob；源码装配不证明真实身份、SQL提交／回滚、周期执行或站内投递已验。MM13 的[当前报告来源](../../reporting/subscriptions.ts)只支持 operator 企业报告，客户报告仍缺正式范围投影，不能替换身份。缺参加者时确认／生成继续拒绝；T30的公共Task/Step批准装配与真实C05核收另随Agent入口接线。

后台[订阅编辑](../../../admin/communications/publishing/reports.tsx)只采用本页原对象的operator预览；占位、刷新、错误或未清的原提交结果不更换编辑基准，保存也核同一对象及当前读取。未保存输入和原修订继续保留，版本冲突仍由原服务判定，不拿新查询修订自动覆盖旧草稿。

`communications/publishing/approval`、内部 `approved-call`、`notice-recipients` 的源码／声明／产物，以及后台 `controls.tsx`、`deliveries.tsx`、`history.tsx`、`plan.tsx`、`receipt.tsx` 已进入[原标准包资产清单](../../manifest.ts)，分别属于原批准、身份及页面的直接依赖。批准工厂从本目录 `index.ts` 导出，Core根出口和 `package.json` 尚未登记其服务器出口；中心在同包内部装配，外部宿主消费前仍须明确服务器出口，不能深层导入源码。内部登记能力不作为包出口发布。`createPublishingC05ApprovedCall` 仍需原宿主供给当前 `resolve` 和真实C05实例，不能以本域类型兼容或收据证明替代Task/Step的完整装配。

必要离线类型入口为 `scripts/check-selected-prisma-types.cjs --deps <只读依赖目录> --mode platform --config packages/multimodal-core/admin/tsconfig.json`，显式包含公共 `vite-env.d.ts`、`assets.d.ts`、本目录 index/client 及后台贡献。官网贡献在正式 client-publishing 出口登记后用其原 tsconfig 同组核对。检查器不落盘或连接业务，不证明实际SQL、C05、作业、页面或渠道验收；这些须在原宿主和原验收环境完成。

本增量子域沿同一检查器使用 `--mode platform --config packages/multimodal-core/tsconfig.json`，显式检查 `module-http.ts`、`nest.ts`、`module.ts`；只读依赖和内存声明不重建共享client／dist。该检查只覆盖源码类型，根静态聚合、标准包、真实身份／报告／批准／作业仍按上文由原宿主集成核收。

## 普通审核与订阅读取装配

[普通审核路由](./review-http.ts) 的提交审核和退回动作已由[静态 HTTP 登记](../../subdomains/http.ts)及[子域登记](../../subdomains/registry.ts)纳入原 Guard／OpenAPI／Nest 入口。[控制器](./review-nest.ts)只调用根原有的 `publishing` 实例；申请使用 `notifications:manage`，退回使用 `notifications:publish`，退回不要求新业务准入。保存、提交、退回、通过及人工站内发送继续复用原操作号和不可变版本。

[官网消息来源](../../portal-communications.ts)在原 Native 中调用本域 `newsSubscribers`，复用本人新闻订阅的索引、修订与分类核对；合作消息仍沿原申请人与办理人关系，原消息队列继续逐收件人取得当前身份和业务对象权。候选订阅不授予发送权。周期报告的真实委托、客户字段来源和 C05 持久批准仍须由原宿主提供，缺失时不可用。
