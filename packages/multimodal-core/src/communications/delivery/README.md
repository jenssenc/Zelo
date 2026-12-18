# 原业务短信适配

本目录消费底座已有短信运输，连接 MM20 的原事件、当前受众、原手机号和投递结果；原操作的脱敏结果由本域独立收据参加者保存。没有 Provider SDK、验证码、私有供应商配置页面、通用消息账或第二运行器。普通办理和 Agent 都不能提交任意手机号、正文、模板编码、Provider 或 URL；人工作业关闭 AI 后仍可使用。

## 入口与实际来源

| 本模块文件 | 职责与消费者 |
| --- | --- |
| [contracts.ts](contracts.ts)、[rules.ts](rules.ts) | 固定有限投递引用、模板/配置/许可版本、原结果及摘要；`smsDeliveryId` 由租户、原事件、接收人及 audience 生成，换操作号或模板不产生第二份短信 |
| [service.ts](service.ts) | `prepareIn` 同事务准备；普通 `prepareSms/dispatchSms/querySms/page/originalReceipt`；`recordAcceptanceIn/recordDeliveryIn` 供原真实回执参加者。实际短信运输不置于持锁数据库事务内 |
| [postgres.ts](postgres.ts) | `PostgresSmsRepository` 在中心提供的同一 Native 查询原 `automation_events`、`NotificationTemplate`、`multimodal_message_recipients`，写原 `NotificationSendLog`；原日志结构保持。`decodeSmsReceipt` 保留旧操作行结果投影兼容，新增收据走独立参加者 |
| [operations.ts](operations.ts)、[schema.sql](../../../migrations/001-postgres-baseline.sql) | `createSmsOperations` 参加原操作索引、独立脱敏收据及原审计；`decodeIndependentSmsReceipt` 供原号恢复同源解码。schema仅声明一张新收据表，正式迁移及根登记由中心处理 |
| [ports.ts](ports.ts)、[sources.ts](sources.ts) | 当前对象与岗位、客户/operator 身份、原手机号、SMS许可/黑名单、逐主体配置、批准模板、原限频窄口；`createMessageSmsSources` 只从已存在的原站内收件关系给出候选，不因此授予短信许可 |
| [platform.ts](platform.ts) | `createPublicSmsTransport` 直接调用正式短信运行；`createSmsAutomationParticipant` 贡献原 handoff/retention；`assertSmsCanDisableProvider` 合并到原配置依赖参加者 |
| [http.ts](http.ts)、[index.ts](index.ts) | `SMS_DELIVERY_HTTP`、`createSmsDeliveryHttpHandlers` 及原领域导出；增量控制器与模块声明见下文，中心负责静态登记 |
| [后台贡献](../../../admin/communications/delivery/index.tsx) | `smsDeliveryPages()` / `smsDeliveryAction(eventId)` 复用 CorePage/CoreList、确认、会话/HTTP/缓存和唯一原操作 Hook；只提供原事件的准备、一次发送及查回执，不管理供应商 |

核定来源为当前仓内 `@rental-os/platform-server` 0.1.0 的正式出口与实际源码，不能只凭包版本推断宿主接通：

- `/integration-sms` → [TenantIntegrationRuntimeService](../../../../platform-server/src/modules/integrations/tenant-integration.runtime.service.ts)：`sendNotificationSms(tenantId, phone, templateCode, variables, variableNames, idempotencyKey)`；`queryNotificationDelivery(tenantId, phone, providerMessageId, sentAt, provider)`。发送成功仅表示受理，最后送达另查。
- `/notification-delivery` → [结果与 unknown 身份](../../../../platform-server/src/common/notification-delivery.ts)。只消费原提供方响应，不调用通知管理的模拟发送。
- `/tenant-integration`、`/integration-store` → [原配置应用](../../../../platform-server/src/modules/integrations/tenant-integration.service.ts)及[同事务依赖参加者](../../../../platform-server/src/modules/integrations/integration-store.ts)。凭据、测试、Provider选择及限频能力保持原归属。
- `/automation` → [AutomationOutboundHandoff / AutomationEventRetention](../../../../platform-server/src/modules/automation/events.ts)。原 handoff 已核原事件和同事务事实；重复事件不再调用下游，`late/sequence_gap` 不生成自动短信。
- `/notifications` → [NotificationLedgerRepository](../../../../platform-server/src/modules/notifications/notification-ledger.ts) 和公共 [NotificationTemplate / NotificationSendLog](../../../../../apps/platform-api/prisma/schema.prisma)。原日志的 requestJson 可被管理页投影，因此手机号和变量只用原 `/secret-box` 加密保存，页面只取脱敏投影。没有短信正文或完整号码的公开读取接口。
- 实际消费者 [RentalBusinessNotifications](../../../../rental-core/src/business-runtime-ports.ts)、[Rental 原派发/查回执](../../../../platform-server/src/modules/public-rate-limit/README.md) 已使用同一短信运行。其业务 outbox、限频和认领属于 Rental；本Core不复制或调用其租赁业务状态机。

## 薄子域贡献

[module-http.ts](module-http.ts)导出 `MULTIMODAL_SMS_DELIVERY_HTTP` 和 `createSmsDeliveryModuleHttpHandlers`，只将原 `SMS_DELIVERY_HTTP` 四项与原处理器映射为具名子域键。schema、路径、权限、purpose和原 `targetAudience`保持，显式增加同一 `audience: "operator"`；没有客户别名或新的原操作恢复路径。

| 子域键 | 原描述／处理器键 | 方法与路径 | 原purpose |
| --- | --- | --- | --- |
| `smsDeliveryPage` | `page` | `GET sms-deliveries/events/:eventId` | `original_receipt` |
| `prepareSmsDelivery` | `prepare` | `POST sms-deliveries/prepare` | `business` |
| `dispatchSmsDelivery` | `dispatch` | `POST sms-deliveries/dispatch` | `business` |
| `querySmsDelivery` | `query` | `POST sms-deliveries/query` | `original_receipt` |

[nest.ts](nest.ts)的 `SmsDeliveryController` 使用原 `cores/multimodal` 前缀、[HTTP接点](../../subdomains/http-runtime.ts)的 `MULTIMODAL_HTTP_SERVICE`／`MULTIMODAL_HTTP_PRINCIPAL` 及 `invokeMultimodalHttp`。参数、正文和身份继续进入原绑定器；全部入口 `no-store`，三个POST明确200。控制器只访问注入根对象的 `smsDelivery`，没有创建服务、渠道、授权或操作缓存。

[module.ts](module.ts)导出 `smsDeliveryModule`，ID为 `communications-sms-delivery`；`SmsDeliveryModuleContext.smsDelivery` 是准确的 `MultimodalSmsService` 类型。根[服务工厂](services.ts)在原消息权威建立后消费显式 `SmsDeliveryHost`，根服务的 `smsDelivery` 只返回同一实例；缺宿主时明确拒绝，不能用其他服务、强转或宽松来源补齐。`createServices`只返回该引用，不能在根实例尚未创建时放入早期服务工厂执行。模块不新增权限／providers／service HTTP，OpenAPI交原转换器；后台入口仅声明既有 `admin/communications/delivery/index.tsx`，模块资产与新增工厂、仓储及独立收据资产由根清单统一登记。

中心须在[纯HTTP聚合](../../subdomains/http.ts)登记四项描述，在[子域注册](../../subdomains/registry.ts)登记控制器／资产，并处理包出口。当前根HTTP／旧控制器没有这四项短信入口，无根旧短信键可排除；不要把原域的通用 `page/prepare/dispatch/query` 键直接并入根映射。原收据／迁移／统一operations恢复和真实短信来源仍由中心接入。薄模块存在不证明已接通或实际发送；缺依赖继续保持原拒绝。

## 独立领域收据参加者

`createSmsOperations(native, tenantId, writable, original)` 满足原 `SmsOperations`，直接交给 `PostgresSmsRepository` 的 `original` 参数。`SmsOperationsSources.enterprise(native, tenantId, enterpriseId)`须沿传入同一Native查真实企业；`audit(native, stored)`须参加原审计。没有默认企业、缺失审计后备或新事务。根PrismaClient被拒绝，原只读事务只可查询，保存在任何查询或写入前拒绝只读及错租户输入。

保存先用原 `SmsReceipt` 强校验完整脱敏正文、原办理人／指纹和operator受众。prepare的对象是原eventId，包含1～100条不重复投递；dispatch/query只包含与对象相同的一条投递。每条原版本须可安全表示，状态、原因、preparedHash和原查询状态保留；不读当前日志补造历史结果。企业范围从同Native依赖读取并核原tenant／id后，只将原企业快照交[统一操作索引](../../operation-index.ts)保存为 `enterprise_snapshot`；公共范围保持企业与快照为SQL NULL，不调用企业查找或伪造主体。

写入顺序为原 `saveMultimodalOperationIndex(..., "sms_delivery", ...)`→`multimodal_sms_delivery_receipts`→原审计，全部使用传入Native；本域不再INSERT旧 `multimodal_operations`。统一索引只保存原tenant／operation／actor／request_sha256、真实企业快照及storage_kind，不保存业务状态。独立表的 `result_json` 严格只有既有 `SmsReceipt`，没有手机号、模板变量、加密载荷或企业快照；本域独立列保存对象／事件／动作／audience、投递数量／完整投递行SHA-256、schema_version=1及保存时间。统一索引与独立INSERT均须影响一行；唯一键、SQL或审计失败原样传播到外层事务，不回收原号或另开事务补写。

`operation(id)`从 `multimodal_operation_index` 按原tenant／operation唯一号LEFT JOIN独立表，以request_sha256 AS fingerprint、enterprise_snapshot AS result保留原解码别名，并带storage_kind。`decodeIndependentSmsReceipt`先消费原统一索引解码，再核完整独立sms列、企业快照及JSON投递行。已登记storage_kind=sms_delivery却无正文拒绝；legacy历史登记行仅有相符本域正文才能recorded，其他领域定位无本域关联且所有sms列均NULL时为other。局部空值、混域、错tenant／操作／办理人／指纹、错动作／事件／对象／数量／完整摘要、结构版本或无效保存时间均拒绝，不降为成功。缺索引为absent，不能据此重发。JSON可为原驱动对象或字符串；公共企业值必须为SQL NULL。历史正文不调用当前企业查找，当前对象／岗位复权仍由原 `receiptIn` 负责。

[schema.sql](../../../migrations/001-postgres-baseline.sql)及[037首次迁移](../../../migrations/001-postgres-baseline.sql)保留原14列、索引及首次创建时指向operations的外键，不改历史SQL或[030旧CHECK](../../../migrations/001-postgres-baseline.sql)。统一索引创建、旧键回填及独立表FK改接由中心039前进迁移处理；未安装对应数据版本的宿主须由根拒绝准入，不能仅凭源码或参数冒烟宣称公共范围已经持久可办。不得写旧communications_result或伪造企业。

本目录[index.ts](index.ts)导出两个运行时接点及 `SmsOperationsSources`／`SmsReceiptRow` 类型，并公开原薄模块与服务／仓储工厂。根清单已登记operations源码／JS／声明、[037正式迁移](../../../migrations/001-postgres-baseline.sql)、原operationReceipt的sms JOIN及同一根smsDelivery；037的CREATE TABLE与本目录schema候选同字节，未执行SQL。旧公共投影解码器不作为新收据写入参加者。

## 已有结构与候选边界

[postgres.ts](postgres.ts)消费以下四张存量表；新的独立收据候选见上节，不复制公共DDL或另建事件／收件／发送日志：

| 原表及正式来源 | 仓储使用的键与关系 |
| --- | --- |
| `NotificationTemplate`，[公共通知迁移](../../../../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql) | 以 `(tenantId,code)` 唯一键读取原模板；id为原主键，tenant外键使用公共 `RESTRICT/CASCADE` |
| `NotificationSendLog`，同上 | 原id主键保存稳定短信投递ID；`(tenantId,businessType,businessId)` 是普通查询索引，不能冒充唯一键。原templateCode没有模板外键，模板／配置版本仍由固化binding及当前来源核对 |
| `automation_events`，[公共自动化迁移](../../../../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql) | 原 `(tenantId,id)` 主键读取同Core事件及其信封／状态／收据；公共事件继续由原生命周期参加者保留 |
| `multimodal_message_recipients`，[008消息迁移](../../../migrations/001-postgres-baseline.sql) | 原 `(tenant_id,event_id,user_id,audience)` 唯一键确定已存在站内接收；它不授予SMS许可，且没有跨公共字符排序的事件外键 |

公共表沿 `utf8mb4_unicode_ci`，本Core收件表沿 `utf8mb4_bin`；本域只按原字段查询，不创建跨排序外键。日志 `requestJson/responseJson` 存原binding／outcome，SQL CAS仍核preparedHash与outcome修订，JSON字段不是新增结果列。结构核对复用[原解析器](../../../../platform-core-host/src/postgres-structure.ts)及已提交公共迁移；短信领域收据的同Native参加者仍由中心登记，不能因这四张存量表齐备就声称已持久发送或实际送达。

## 同事务准备与当前授权

根仓储通过[storage.ts](storage.ts)把 `store.smsDelivery` 挂到原 `createPostgresMultimodalExecution`，原Native的企业查询、`createSmsOperations`和审计交同一 `PostgresSmsRepository`。原 `smsAuditProjection`、`receiptIn` 继续使用；新增原号解码走 `decodeIndependentSmsReceipt`。旧 `decodeSmsReceipt` 保留 `communicationResult` 投影兼容，新增参加者不写communications_result或旧operations。本包装移除公共NULL特设拒绝，仍保留原只读／租户／Native围栏；统一原号、039安装与宿主数据版本准入由根处理，不追加宽表结果列、不改历史迁移，也不以本包装可调用证明真实公共发送已通过。

普通准备先核 `messages:manage`、原事件/对象读权和 `SmsSources.assertSenderIn`。企业是租户内业务主体，必须来自原事件及当前成员岗位；监管全量读不取得企业发送权。`assertObserverIn` 单独处理获权监管/业务查看，`recipientIn` 必须取得真实 client/operator 当前身份，不能转换受众或从用户ID自授权。根审计适配按独立收据中的每条投递ID及真实修订逐条写入原业务审计，并共用保存收据的Native事务；准备批次不取最大修订或伪造一个事件版本，任一审计失败由原事务整体回滚。

`createMessageSmsSources` 的候选取原 `multimodal_message_recipients`，最大100人，去重后逐人重核原业务和字段访问。与原 inbox handoff 组合时，顺序须为 inbox 在前、sms 在后，保持相同 Native；人工准备也只读原关系。SMS未获权的人不会因为收到站内消息自动获短信许可。自动化 `context` 返回当前已授权经营主体；没有批准自动政策时返回 null，不拦截原业务或隐式升级为 system 用户。

`resolveIn` 是可信服务端参加者，返回当前原手机号依据、规范号码、独立SMS许可/退订黑名单与内容过滤结果、企业到租户默认配置的明确映射、原模板及服务商批准依据。原 `NotificationTemplate` 的 id/code/updatedAt、enabled、SMS渠道、trigger 及整体摘要都现场回读核对。变量只允许 `eventTitle/reference/revision`，全部取原事件，不接受模型财务数值或任意正文。`news` 另要求 marketing 许可。

准备使用原 SecretBox 加密号码和变量；持久内容包含原事件引用、有限受众、当前配置/模板/许可/手机号版本与HMAC手机号摘要。缺配置、模板、许可、公共运行或围栏分别存 `not_configured/blocked/not_connected`，不写模拟成功。人工重新准备只更新从未派发的同一个投递ID，保留原操作历史；已派发原项不能因重新准备换配置或扩受众。

## 一次派发与回执

1. `dispatchSms` 在原事务重新核当前来源、岗位、对象/字段、受众、手机号、许可、模板和配置版本，调用原 `reserveIn` 占用短信限频/预算；缺此正式接点不能用内存计数或恒真替代。
2. 先 CAS 保存 `delivery_uncertain`、派发时间及唯一原操作，再提交事务。此时并不声称已发送。相同原操作重放只返回原收据；另一操作遇该派发事实拒绝。进程在提交或应答间退出也不能把记录排回可发送状态。
3. 原事务提交后，通过 `createPublicSmsTransport` 只调用一次原 `sendNotificationSms`，idempotencyKey 恒为该投递ID。HTTP断线、Provider异常、本地结果保存失败均保留原号，不自动重试或换Provider。原操作收据固定表示本次派发已登记，当前渠道状态另读 `page`。
4. `configured=true`、原Provider和回执号均吻合时才保存 accepted。`querySms` 用原Provider、原号码快照、原派发时间及原服务商号查询；查询失败保留已知状态并标 `lastQueryStatus=unknown`。没有服务商号时公共API无法按业务键查找，保持待核，通过原已验证回执接点补证，不重新发送。
5. `recordAcceptanceIn` / `recordDeliveryIn` 仅供宿主原真实运行及已验签回执调用，不注册为HTTP输入。宿主须先按原稳定投递键核租户、Provider和签名，再给同Native context。重复终态不写新版本，迟来pending不覆盖终态；矛盾终态保留原事实并标冲突。全程不调用 `receive`、`stageEvent` 或生成第二站内消息。

`createSmsAutomationParticipant` 仅贡献准备和事件保留，不创建 worker/调度器。中心若需要自动发送，应沿原公共作业调用上述相同动作和稳定业务键，不把handoff事务当外发线程。原事件保留参加者在存在任一公共短信记录时返回 true；有界清理策略由中心原公共保留流程整合，不能先清原事件再保孤立回执。

## 中心依赖与已核定缺口

| 接点 | 现场证据与最小所需动作 |
| --- | --- |
| 固定原配置发送/查询 | 当前 `sendNotificationSms` 内部只调用 `runtimeConfig("sms", tenantId)`，不接收Provider或配置版本；query可传Provider但仍读取该Provider的当前配置。配置保存的 `assertOriginalProviderIdentity` 对sms直接返回，切默认也不核SMS待投递依赖。因此仅比较Provider再调用存在竞态。中心需协调原运行公开“固定 configId/provider/revision/identityReference”接点，或提供真正覆盖调用的 `SmsConfigurationFence.withOriginalConfiguration`，不能用读前对比或恒真围栏。现有代码缺围栏直接 not_connected，未冒充已实发 |
| 逐主体选择 | 公共 `tenant_integration_configs` 按 tenant/capability/provider 管理，发送只选租户默认；本Core要求企业到该配置的明确授权映射。共用同一租户出口须由 `resolveIn` 核明；企业独立签名/商户式多配置目前不是该短信运行的现有能力 |
| 原手机号与SMS许可 | 当前 MM20 `MessageSubscription.channels` 只有 in_app，原客户会话也不承诺提供已验证短信号码。中心扩原订阅/许可接点并复用原身份联系方式，接 `recipientIn/resolveIn`；禁止从企业联系人、地址簿或operator手机号猜客户号码。本目录没有另造订阅 |
| 模板与服务商审核 | 公共 `NotificationTemplate` 当前只有内容/类别/trigger/channels/enabled/updatedAt，无服务商模板码、变量顺序、签名审核版本。中心提供原受控模板映射的 `approvalReference/providerTemplateCode/variableNames`，配置保存仍归原公共能力。不能把 `enabled` 当服务商审核完成 |
| 原限频/预算 | `integration-sms` 是运输，不提供Core业务限频占用；Rental 的 `reserveSmsRate` 不是公共出口。中心接原许可/频率来源到 `reserveIn`，缺能力时明确拒绝发送 |
| 停用/轮换 | 将 `assertSmsCanDisableProvider` 合并到原配置business参加者，原其他模块检查不能被替换；它会阻止 queued/uncertain/accepted/pending 的停用。SMS身份轮换/切默认目前未调用该参加者，需上述固定配置接点共同覆盖 |
| 原装配 | 根已接原service／同Native仓储／独立领域收据／HTTP／Nest／OpenAPI／包出口与admin总装，保持033+收据规则。HTTP是 `[GET] sms-deliveries/events/:eventId`、`[POST] sms-deliveries/{prepare,dispatch,query}`；原消息详情添加 `smsDeliveryAction(message.eventId)`。真实宿主须供齐上述来源；源码装配不代表真实发送、公共NULL兼容或页面验收完成 |

业务准备/普通页面可集成，真实发送能力仍取决于以上公共接点、企业配置和真实授权。批量CSV、上行短信与智能内容过滤未由本目录实现，仍沿原需求的独立能力边界；不因短信底座已有运输就声称这些已具备。

## 必要验证

执行前读过原脚本，使用主仓 node_modules 只读依赖。现有内存类型入口：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/delivery/index.ts
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/admin/tsconfig.json packages/platform-admin/src/vite-env.d.ts packages/platform-admin/src/assets.d.ts packages/multimodal-core/admin/communications/delivery/index.tsx
```

2026-12-05 服务端检查1根/877源码，后台检查3根/1462源码，均0 diagnostics、0 diskOutputs；TypeScript5.9.3、Prisma5.22.0，platform schema SHA-256 `c61401d40b46307ea4ddd096df001abdc95c8d9f35565a23e9586db9cdcbd719`。首轮误用后台配置检查Nest公共出口产生decorator诊断，已改用原服务端配置；本模块类型和UI错误已修复。

独立收据和原导出入口使用同一内存检查器：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/delivery/operations.ts packages/multimodal-core/src/communications/delivery/index.ts
```

2026-12-07该入口2根/1128源码、0 diagnostics、0 diskOutputs。一次stdin参数／解码冒烟核prepare／dispatch／query、absent／other／recorded、同Native企业及审计、公共SQL NULL、完整投递摘要与错域／局部空值拒绝，根Client和只读保存拒绝，索引／独立收据／审计失败传播。候选一表14列／两索引／一外键与固定已提交36迁移的原operations列类型、排序及父键一致；仅离线参数和结构证据，没有执行SQL、连渠道或核真实事务回滚。

新增薄模块使用同一服务端配置，与[客服草稿子域](../support-drafts/README.md#薄子域贡献)合并核对，不能只检查尚未导出薄模块的原index：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/delivery/module-http.ts packages/multimodal-core/src/communications/delivery/nest.ts packages/multimodal-core/src/communications/delivery/module.ts packages/multimodal-core/src/communications/support-drafts/module-http.ts packages/multimodal-core/src/communications/support-drafts/nest.ts packages/multimodal-core/src/communications/support-drafts/module.ts
```

2026-12-07该入口退出0，6根/1131源码、0 diagnostics、0 diskOutputs。一次stdin薄装配核九项同源描述、19个schema引用、原注入token和根服务引用，四GET／五POST均no-store、五POST明确200。八次原execution离线拒绝映射403，客服发送缺原sender映射409，坏正文映射400；没有进入领域依赖或真实渠道。短信query的路由仍为原messages:manage，原服务首个读取事务仍为messages:read，本模块不改这两个边界。

一次短内存冒烟使用离线 fixture 验证失应答只有一次运输调用、相同操作重放/换号不重发、accepted不等于delivered、重复终态和迟来pending不新增消息。真实SMS调用数0、磁盘输出0；该冒烟不证明真实送达。

没有新增测试脚本/依赖/临时环境，没有读.env、开服务、浏览器、真实HTTP/DB/SMS或执行迁移。中心装配、真实数据库并发/回滚、配置切换围栏、实际页面、真实短信与回执仍未验，不据静态检查声称MM20完整验收。
