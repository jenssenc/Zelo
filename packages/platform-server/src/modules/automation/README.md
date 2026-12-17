# 可靠事件与自动化

本模块把原业务提交可靠交接到原AsyncJob，按不可变规则版调用已登记Core动作或交付站内通知。默认零Core也能建立定时站内通知，worker默认关闭。它不依赖模型，不执行用户脚本、任意HTTP/SQL，不代替Core业务校验、批准和原结果账。

## 正式接点

| 用途 | 正式导入与实现 |
| --- | --- |
| 事件和对象信封 | `@rental-os/core-contracts/events`：[静态登记](../../../../core-contracts/src/events.ts) |
| 平台来源事件 | `@rental-os/core-contracts/platform-events`：[独立来源与联合信封](../../../../core-contracts/src/platform-events.ts) |
| 动作、规则、计划 | `@rental-os/core-contracts/automation`：[原权威合同](../../../../core-contracts/src/automation.ts) |
| 管理输入和同源文档 | `@rental-os/core-contracts/automation/http`：[严格输入](../../../../core-contracts/src/automation-http.ts) |
| 页面状态投影 | `@rental-os/platform-contracts/automation`、`/events` |
| 一次静态装配 | `@rental-os/platform-server/automation`：[工厂](runtime.ts)、[模块与HTTP](http.ts) |
| 提交与恢复 | [事件](events.ts) → [领取](queue.ts) → [原动作与结果](engine.ts) |
| 管理与观察 | [规则](rules.ts)、[列表](observations.ts)、[暂停/恢复/清理](controls.ts) |

一个应用根调用一次`createPlatformAutomation({ database,identities,principals,diagnostics,cores?,platform?,worker? })`，供给已有数据库、原PlatformIdentityRepository/PlatformPrincipalAuthority和诊断Recorder。通过PlatformAutomationModule.register注册返回实例，其他模块导入同一DynamicModule并注入PLATFORM_AUTOMATION取得同一handoff。不另建连接池、会话或Recorder。

[公共API](../../../../../apps/platform-api/src/app.module.ts)沿原Guard、生命周期和数据库挂载。selected宿主静态供给PlatformHostContribution.automation的imports/inject/useFactory，返回AutomationCoreParticipants。worker缺省关闭；独立根使用同一工厂接既有模块。HTTP不能注册执行代码。AUTOMATION_DIAGNOSTIC_OPERATIONS由宿主一次登记；采样不是提交收据。

selected贡献的`modules(platform,diagnostics,automation)`第三参数提供同一个`automation.runtime/token`。业务模块导入runtime并注入token，取得原事务handoff；已有只接前两个参数的贡献保持兼容。不要在业务模块再次调用工厂建立第二调度实例。

## Core接入

1. 用固定manifest调用registerCoreEvents、registerCoreAutomationActions，核同ID、实现版本与权限。字段最多32个有限标量，payload最多8000字符，未知字段拒绝。目录声明不授数据或动作权限。
2. sources为Core登记confirm(transaction,event,receiptReference)，在**传入的原业务事务**核正式事实、对象版本和允许字段。业务变更后同事务调用runtime.handoff.append；交接失败须向原事务传播，不可捕获后仍提交业务。
3. 原收据已提交时，用静态AutomationReceiptSource调用scanOriginalReceipts。来源稳定排序/可重复读、有真实收据，每批50条；事件与下一游标同事务提交。未知版本/失败保留原游标，不跳收据。
4. cores.assertDefinition核当前Core开通/成员和字段权限；eventFields在原动作事务核对象ACL并返回可读字段；assertExecution在详情/通知读时核源对象与目标结果ACL。后两者接收正式`AutomationObservationPurpose`：`business`供新动作/未派发实例，`original_receipt`仅用于已持久派发实例的原结果观察。Core停用阻止新动作，仍保留的原结果读权不借道业务准入；当前委托人、对象/字段ACL、数据可读版本与末次复权仍须全部成立。管理权限和事件订阅不代替这些权威。
5. 动作withCurrentAuthority取得原授权事务；prepare核批准并给摘要；execute用稳定actionKey调用原动作；readOriginalResult只查该键收据。取得事务前只传最小执行定位，字段和输入复权后才交动作。原动作须以本键幂等，保持当前Core/对象/批准围栏到实际有界提交，不在回调退出后派发。

事件含发生时间、稳定ID、对象revision及root/cause/depth。无序源不承诺全局顺序；object_sequence从1开始，按租户/Core/容器/对象/事件类型维护连续序号。迟到/断档不回退位置，实例转待处理。多个版本可静态共存；订阅版本不符保留引用等待处理，未登记的信封版本在交接入口拒绝。

## 平台来源与经营通知

平台能力通过 `registerPlatformEvents` 登记稳定 `source`、实现版本、事件版本、最小字段和原读权限，提供独立 `zelo-platform-event-1` 信封。它没有 `coreId`、容器或Core清单。Core事件继续使用原信封、解析顺序、对象键和指纹。联合合同通过 `format` 区分两类；下游必须先判来源，不能把平台事件当Core事实。

静态 `AutomationPlatformParticipants.sources` 提供 `authority.confirm`、`assertDefinition` 和 `eventFields`：分别在原提交Native核事实、当前会话核发布许可、原委托事务核对象与字段。原事件登记不授新动作或跨租户权限。第一版 `platform_event` 触发器仅支持原站内通知，不取得任何Core动作权；规则管理仍要求原 `system:integration:manage`，经营来源另核 `rental-os:subscription:view`。

[经营模块](../commerce/README.md#经营事件与通知)贡献开通、账单、付款、退款、订阅和期限事件；公开API根显式连接同一commerce实例和automation handoff。可选 `collect(originalTx, tenantId, definition)` 仅由原scheduler有界读取期限事实，同事务交接，无网络运输、新worker或第二事件账。定时和平台期限观察共用每轮20条候选及持久公平游标；未选此参加者保持原定时路径。

原存储 `automation_events.coreId` 是兼容索引列：Core保留原值，平台来源保存保留前缀 `platform:<source>`（source最长48，完整值不超过64）。它不能通过合法Core ID校验，也不向公开响应投影为Core。公开事件摘要用 `sourceKind:"platform"`、`source`；原Core摘要字节结构保持。没有新增迁移或改历史行。

经营付款可能在租户冻结后确认，平台权威仍可在原事务登记事实与订阅引用。普通显式入队、领取、新通知与原结果读取继续按各自原当前主体门槛，不因已入事件账恢复权限。

定时/期限候选在原20项上限前排除非active租户，领取队列也在原32租户上限前排除非active租户；两者取得Tenant锁后仍复核当前状态和暂停标志。选中后冻结/失权的调度候选只回滚自身，继续其余候选，不推进失败计划游标。未知数据库、结构或提交错误在有限批次后返回脱敏失败；不会据此重试或把该项计作成功。可选worker每轮分别办理调度与已持久队列，即使调度失败仍让engine按自己的原权限领取/核原结果，整轮最多报告一次`automation_worker_unavailable`。原公平顺序、领取fence和已派发unknown只读恢复保持。

## 下游持久交接与保留

正式出口 `@rental-os/platform-server/automation` 提供 `AutomationOutboundHandoff<Tx>`、`AutomationEventRetention<Tx>` 和 `AutomationExecutionRetention<Tx>`；宿主在一次性 `createPlatformAutomation({ …, outbound, eventRetention, executionRetention })` 装配中静态登记。每组各最多8个唯一参加者，标识须为有限小写登记码；装配冻结方法和列表，不接受HTTP动态注册，缺省为空时保持原行为。

- `append(originalTx, event, state): Promise<void>` 在原业务权威确认、事件判重和规则实例登记后调用，与业务、事件、收据游标及下游引用共同提交或回滚。仅追加有限的持久引用，不能外发、开根事务或执行新业务。重复事件直接返回原结果，不重新调用参加者，不因配置更新补订阅。`state` 是原 `recorded/late/sequence_gap` 事实，后两者及订阅版本不匹配不能自动外发。
- 下游发布配置、冻结订阅/目标不可变版本与交接须采用同一Tenant锁顺序及唯一约束；只保存事件引用不授予payload读取权。实际派发/核原结果仍须当前主体、对象/字段与目标版本复权，不把原事务成功当外部交付成功。
- `retain(originalTx, tenantId, eventId): Promise<boolean>` 在原清理事务和同一Tenant锁内只读下游引用；任一参加者返回 `true` 即跳过该事件。异常或非布尔返回使本轮事务回滚，不能作为“无依赖”删除；无网络I/O，不能只靠FK异常阻止整批删除。
- `executionRetention.retain(originalTx, tenantId, executionId): Promise<boolean>` 在删除通知、原execution和AsyncJob之前检查其下游引用。任一 `true` 同时保留这三者和原结果；异常/非布尔返回同样回滚。仅保留事件无法保护先被清理的执行外键，引用execution的宿主必须装配本参加者；公共模块不硬编码协作或其他业务表。

Webhook、协作等下游应在未完成、unknown或仍需原键核对时保留引用；终结后仍保留覆盖本模块90天去重/审计窗口所需的引用，仅在自己的正式保留策略允许释放且不再需要事件与原字段权威时解除。下游清理和解除引用也须沿同一Tenant锁；随后原prune才可删除事件。静态参加者是完整宿主装配的一部分，停用连接或worker不能卸掉保留检查。备份须包含下游引用及配置版本，恢复时保留检查先于清理/外发启用。

## 受权管理

前缀`/api/platform/automation`，租户运营会话要求原system:integration:manage，SaaS不能代租户执行。管理前后复验原会话/账号/角色。发布者本人是明确委托人，worker逐次核其当前角色、Core、对象、批准。[HTTP清单](http.ts)和宿主`/api/openapi.json`提供同源输入和权限。

Core自己的明确业务入口可静态调用[原权威工厂](authority.ts)`createCoreAutomationDelegation`，以同一动作目录的coreId／actionId／version签发范围。范围只核原账号和角色、该动作全部业务权限，以及宿主提供的当前Core准入／成员／对象权威；原结果读权限必须是动作已登记权限的非空子集。工厂私有登记拒绝同形输入；一次宿主装配还核同版动作及匹配参加者，不从客户端接入或新增身份、权限表。

该范围的`management(principals)`只供Core的窄业务服务复用原规则保存／发布／停用，仍持原会话锁和末次复权；通用HTTP实例继续要求system:integration:manage。脱离会话执行时，`withDelegate`核同一Native上的原execution／不可变version、委托人、动作、版本摘要、actionKey和attempt；原结果读取另须已有dispatchedAt。原用户行、请求和当前权限在异步回调后继续复核，Core参加者仍核自己的确认、派发和业务收据。未静态选入范围的动作及通用通知保留原管理委托。

`AutomationRulesApplication.disable`可单独消费权威的`withDisable`；Core范围按显式`disablePermissionCodes`和当前Core权威核本人的原发布规则、不可变版与同版动作，再停用新实例。停用权限须是动作已登记权限的非空子集，省略时仍要求动作全部权限；它不能用于保存、发布或执行。这样业务用户失去生成报告的权限后，仍可按本人消息管理权暂停原订阅。通用管理及未提供该可选方法的权威保留原`withCurrent`行为。

- GET catalog/state/rules读目录、worker/暂停状态、规则元数据，目录不是获权证明。
- POST rules/validate传{definition}得规范定义和摘要；POST rules存停用草稿；PUT rules/:id必带当前revision。
- POST rules/:id/publish传{revision,hash}追加不可变版并启用；后续编辑只改草稿。每租户100规则，每规则1000发布版。
- POST rules/:id/disable阻止新实例与新派发，已派发按原结果收尾。响应仅id/revision/enabled/publishedVersion；停用止损不授予草稿/字段读权，完整定义须重新GET复权。同源 `AutomationRuleDisabledSchema` 供服务、OpenAPI和页面消费；沿Nest原POST状态201和原data/requestId信封。
- POST schedule/preview预览有限日期、时区/DST政策，不执行。
- GET events/executions扫描最多50条并剔除无权对象，允许空页带nextCursor。详情提供原版、原键、attempt、批准和结果引用，不返回payload/输入/原始错误。
- POST advance传{limit:1..20}推进本人租户一轮，不常驻启worker；动作仍按发布委托复权。
- GET inbox读本人仍有对象权限的站内通知，沿原NotificationSendLog，无邮件/SMS运输；通用通知日志不释放正文。

## 计划、领取和恢复

计划为每日/指定星期和分钟，保存IANA时区与起止时间。可选`monthDays`只接受不重复的1～31自然日，与weekdays同时按目标当地日期过滤；省略时保留原日／周定义，短月没有的日期跳过，不顺延。不存在时刻跳过，重复时刻显式选earlier/later；补跑为skip（最近60秒）、latest或bounded（最多24次/168小时），重叠为skip或queue_one。政策必填，[预览/计算](schedule.ts)共用；游标和实例同事务提交。

| 边界 | 限值 |
| --- | --- |
| 租户未终结积压/并发 | 2000/5，unknown和在途仍占并发 |
| 规则积压/并发/每分钟派发 | 1～1000 / 1～5 / 1～60 |
| 尝试/初始退避/上限 | 1～5 / 1～3600秒 / 1～86400秒 |
| 因果链深度 | 1～8，同一根事件不自动再次触发同规则 |
| 领取/核对间隔 | 60秒/30秒，到期不授重复动作权 |
| 单轮查询 | 32租户候选、每租户20个规则首项，推进持久公平位置 |

状态/attempt/result只在AsyncJob；关联表存规则版/触发键/动作键及claim/fence/lease。动作前独立持久化派发标记，原动作事务再核领取/启停。过期或失应答只读原结果，不换键、不以空结果推断未执行。只有原动作明确not_submitted、声明允许且未耗尽时才有限退避重试；核对路径不自动重发。

cancel在未派发时终结，已派发只记取消请求；reconcile安排查原结果；resume仅继续未派发且依赖/准备/批准待核的同实例。派发标记事务COMMIT失应答时，错误收尾在原锁内读取持久dispatchedAt：存在则unknown并只核原结果；无可靠读取时保留原领取供恢复，不清标记或重派。迟到、断档、不兼容、重试耗尽要处理原来源/结果，不能靠继续越过。reprocess要求原实例已终结、事件在7天窗口、显式新UUID、当前更高发布版和摘要；生成独立执行保留旧账，unknown/在途不能绕过。新版本请求失应答沿`POST executions/:id/reprocess-result`传原requestId/version/definitionHash只读原定位，不另起UUID或重派。

通用JobLedger不创建/执行automation.execute、comment.mention或正式business-components.mention-reference，也不释放其payload/result；旧80条列表与10条手动运行不承担此调度。

## 数据与运维

第16份[前进迁移](../../../../../apps/platform-api/prisma/migrations/20261129010000_public_automation/migration.sql)和公共数据候选0.1.11新增AutomationEvent/ObjectPosition/ReceiptCursor/Rule/RuleVersion/Execution/Tenant七模型，复用原AsyncJob/NotificationSendLog/OperationLog，历史SQL不改。旧AI/MCP候选声明`<0.1.11`时仍拒绝新版，须另核新兼容组合。

retention/prune每轮检查最多50个90天前已终结实例、50个无执行/因果引用旧事件，覆盖7天重放期。有静态保留参加者时逐项通过上述检查，响应额外给出相应的`retainedExecutions`/`retainedEvents`；`executions`/`events`仅计实际删除数。扫描位置与本轮删除保存在同一原OperationLog清理审计，按结束/登记时间及ID继续；永久保留的最老50条不会挡住后续候选。扫描到底后下一轮从头复核已释放引用。同毫秒审计用内部序号区分，createdAt保持真实采样时间；时钟回退或游标损坏拒绝本轮。位置不是授权，每次仍核原终态、引用和当前参加者，失败整轮回滚。无保留参加者不启用游标、不增加原响应字段。

重叠策略直接skipped的实例在原入队事务记finishedAt；unknown/manual/在途、收据游标和连续序号不按TTL删。规则历史在明确上限内保留；租户永久删除须独立处理原引用，不级联抹结果。

## 页面与正式业务接手例

管理页从`@rental-os/platform-admin/automation`导入`AutomationPage`，交宿主`createPlatformAdminApplication({ …, automationPage: AutomationPage })`显式选装。沿原会话/租户/权限，无默认模型依赖；规则、执行、最少事件元数据和本人通知分开。保存与发布分步、编辑使摘要失效，失败不显示成功。正文不进入浏览器永久缓存；只有失应答的新版本请求定位按原账号保存，之后只读同一请求结果。

[records正式例](../../../../example-records-core/README.md#记录事件与自动化)提供真实原业务提交→事件→通知/归档动作→原收据接线；其宿主已显式选装管理页。零Core宿主可选择同一页面使用定时通知，未选装的宿主不出现菜单。页面/业务实际验收与静态检查分别记录。

备份含七表、原任务/通知/操作账、Core收据、身份/角色和迁移账的一致快照。恢复空目标保持worker关闭，在开放管理前将已有automation_tenants.paused设true，不清dispatch/claim或重置attempt。备份后外部结果可能不在快照，须以同键和原Core核对，缺证据保持unknown。明确核准后才按租户解除pause，state展示两层开关。停用/缺Core保留原事件和结果。

类型复用scripts/check-selected-prisma-types.cjs；数据库/HTTP用明确独占合成库。类型、OpenAPI和预览成功不等于真实Core执行、并发或页面验收。
