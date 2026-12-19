# 周期报告原作业参加者

本目录为 MM20 的 `ReportJobs` 提供原自动化参加者。本人确认订阅后，由原 scheduler → AsyncJob → engine 调 MM13 同事务生成报告，并经原 MM20 事件和收件链投递。没有新调度器、任务身份、业务操作账或消息表，也没有启动 worker。普通人工订阅仍使用现有页面和服务，关闭 AI 不影响该路径。

当前计划映射支持后台获权企业的日、周、月报告。根源码已将原 Native、当前 Core 权威、本人持久规则委托和报告参加者装入同一宿主；实际身份、持久调度、报告生成和投递仍须成组核验，不表示 MM20 验收通过。

## 入口与原生产者

[index.ts](index.ts) 为同包静态装配出口。调用链如下：

1. 原 [Publishing 服务](../publishing/service.ts) 保存订阅、核当前用户/企业/报告权限、读取预览摘要，再调用 [MultimodalReportJobs](jobs.ts) 的 `confirmIn`。`pauseIn` 同样在原订阅写事务内办理。
2. [createReportRuleCommands](rule-commands.ts) 使用正式 `AutomationRulesApplication` 的 save/publish/disable。给原类注入仅加入 caller Native 的 `$transaction` 适配，保留原身份、定义授权、乐观版本、不可变发布版及审计；这里不写公共规则表，也不另开根事务。
3. 原 [scheduler](../../../../platform-server/src/modules/automation/scheduler.ts) 计算日历，原 [queue](../../../../platform-server/src/modules/automation/queue.ts) 将规则版本/触发键保存至 `automation_executions` 和 `AsyncJob`。原 [engine](../../../../platform-server/src/modules/automation/engine.ts) 先 prepare、持久派发，再在执行事务内复查 prepare 后 execute；恢复只调 readOriginalResult。
4. [createReportJobParticipant](participant.ts) 读取原规则/版本/AsyncJob、确认收据和当前订阅，经原 `MultimodalPublishingService.runReportSubscription` 调 [createReportingSubscriptionSources](../../reporting/subscriptions.ts)。MM13 的 `authorizeReportIn/saveReportIn/readReportIn` 使用同一 Native、仓储和当前范围。
5. 报告写原 MM13 快照，业务结果写唯一 `multimodal_operations.communications_result`，消息写原 PublishingEvent/handoff/收件关系。`assertReceived` 必须核实本人一条原站内接收，事务才能返回成功。

普通后台继续消费 [reports.tsx](../../../admin/communications/publishing/reports.tsx) 的草稿、预览、确认、暂停和原操作恢复。本目录不新增页面、HTTP 作业执行入口或客户报告投影。

## 已有存储与候选边界

本目录没有 `schema.sql` 或独立Postgres仓储。[records.ts](records.ts)只读原公共规则／版本／执行／租户控制及AsyncJob；[rule-commands.ts](rule-commands.ts)经正式 `AutomationRulesApplication` 在caller Native写原规则，作业派发仍归原scheduler／engine。结构来自[公共自动化迁移](../../../../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql)、[公共AsyncJob迁移](../../../../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql)及[原执行租户唯一键](../../../../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql)，不是本域新表：

| 原表 | 原键与引用 |
| --- | --- |
| `automation_rules` | `(tenantId,id)` 主键；本人创建、当前修订、enabled及publishedVersion来自原行 |
| `automation_rule_versions` | `(tenantId,ruleId,version)` 主键；同租户rule外键，保存不可变definition／definitionHash与delegateUserId |
| `automation_executions` | id主键、actionKey唯一键、`(tenantId,id)`唯一键及`(tenantId,ruleId,ruleVersion,triggerKey)`唯一键；外键引用原AsyncJob、Tenant、规则版本和可空事件 |
| `automation_tenants` | tenantId主键读取原paused控制；外键引用原Tenant |
| `AsyncJob` | 原id主键与tenant外键；执行读取必须同时核j.id=e.id、j.tenantId=e.tenantId及jobType，不以jobId代替租户或当前授权 |

这些公共外键保持原 `ON DELETE RESTRICT / ON UPDATE CASCADE` 和 `utf8mb4_unicode_ci`。报告订阅及版本继续使用[021发布迁移](../../../migrations/001-postgres-baseline.sql)，金额／报告快照仍由[MM13原仓储](../../reporting/postgres.ts)负责；已登记的 `report_subscription` 收据保留原 `communications_result`。本目录没有需另建的调度／尝试／结果表或物理列增量；033+新领域收据仍由中心按独立表登记，不追加操作结果宽列或重写全局CHECK。只用[原结构解析器](../../../../platform-core-host/src/postgres-structure.ts)离线核对，不执行DDL、复制公共表或修改原作业账。

原执行读取的status／attempt／maxAttempts来自同一AsyncJob连接，不是 `automation_executions` 新列；当前确认及运行的版本、修订和授权仍分别来自原规则／版本／订阅。物理键存在不证明普通用户已获作业委托或客户报告投影。

## 静态装配合同

[module.ts](module.ts)导出 `reportJobsModule`、`createReportJobsServices`、`REPORT_JOBS_AUTOMATION_ACTIONS` 及准确的 `ReportJobsModuleContext<Native>`／`ReportJobsModuleServices<Native>`。工厂显式接 `ReportJobNatives`、`ReportRuleCommands`、MM13适配后的 `ReportingSources`、`ReportJobAuthority` 和必需原clock，保留 `Native extends AutomationTransaction` 泛型，不把真实宿主Native擦成unknown或另包事务。reporting是[Publishing端口](../publishing/ports.ts)的同源合同，由[MM13 createReportingSubscriptionSources](../../reporting/subscriptions.ts)提供，不是直接传MM13数据集来源或新建报告服务。

一次工厂调用只创建一份 `MultimodalReportJobs(natives, commands, reporting)`，原 `createReportJobParticipant`直接收到这一份jobs、原authority及clock；返回的 `jobs/participant`分别交Publishing和原自动化装配，不能各调工厂建立两份作业。jobs原构造器没有clock参数，clock只按原参加者签名转交，不启动计时器。工厂不读取权限、执行规则、获取Native或调用报告端口；当前委托及运行复权仍在原参加者／原服务内。

`reportJobsModule`的ID是 `communications-report-jobs`，按原 `SubdomainModuleContribution`提供非HTTP服务工厂；http／service HTTP／controllers／providers／权限增量均为空，OpenAPI返回undefined。合同必需的adminEntry引用已有 `admin/communications/publishing/index.tsx`，根保留原页面注册，不因此注册新页或重复加载原发布贡献。assets声明本README及12个源码模块的源码／JS／声明，共37项；根[子域目录](../../subdomains/registry.ts)与[清单](../../manifest.ts)已登记这些资产，没有新增运行器。

`REPORT_JOBS_AUTOMATION_ACTIONS`只有同一原 `REPORT_SUBSCRIPTION_ACTION`对象，已由根[通讯目录](../platform.ts)加入同一个多式联运 `CoreAutomationContribution.actions`。根合入这项动作及工厂返回的原participant，不另外创建第二个coreId=multimodal贡献、registry、scheduler或worker。工厂在同一根MM13实例和报告适配端口就绪后执行一次，Publishing继续共享该reporting与jobs；早期财务工厂不使用空端口消除构造依赖。

| 出口 | 中心供给与消费者 |
| --- | --- |
| `reportJobsModule`／`createReportJobsServices(context)` | 非HTTP子域及同一jobs／participant的明确工厂；五个原输入必需，由根一次创建后分别交Publishing和原自动化参加者。 |
| `REPORT_SUBSCRIPTION_ACTION`／`REPORT_JOBS_AUTOMATION_ACTIONS` | 已加入同一个 `CoreAutomationContribution`，动作 `report.subscription.generate@1`；权限为 messages read/manage、reporting read/reports，`original_authority`，`retry: never`。本模块不登记第二贡献；registry与原自动化参加者由根静态组合。 |
| `MultimodalReportJobs(natives, commands, reporting)` | 实现原 [ReportJobs](../publishing/ports.ts) 三个方法，传给 `MultimodalService` 的 `publishingHost.jobs`。`reporting` 必须来自现有 MM13 `createReportingSubscriptionSources`，不能传始终允许或空成功的实现。 |
| `createReportRuleCommands({authority, events, actions, access})` | `authority` 用原 `PlatformAutomationManagementAuthority`及原工厂签发的本Core动作范围；registry 与宿主同一版本；`access` 由[access.ts](access.ts)实现原 `AutomationRuleAccess`。确认时核原草稿／暂停版，通用规则入口只核已持久确认的活动版，保留当前Core／对象／字段检查，不读取公共实例的私有属性。 |
| `createPostgresReportJobNatives()`／`ReportJobNatives.withNative(context, work)` | [natives.ts](natives.ts)消费原 [withMultimodalNative／multimodalNative](../../postgres.ts) 的 repository→Native 登记，核当前tenant／user／principal。相同 `context.store` 必须映射回 participant 正在使用的那个 Native 对象；不得从输入字段构造事务或重开连接。 |
| `createReportJobAuthority({database, identities, core, delegation})` | 原数据库、原用户读取器和 `ReportCoreNativeAuthority.withCurrentIn`。根传入正式 `createCoreAutomationDelegation` 签发的本人报告动作范围，核当前真实operator与原执行／不可变版；未选范围时仍走原 `withAutomationDelegate`，不制造会话或系统管理员。 |
| `ReportCoreNativeAuthority.withCurrentIn(native, user, invocation, purpose, work)` | 中心在所给 Native 内接原 Core 当前准入/可读数据版本、租户锁、仓储、审计及消息 handoff，回调后 flushCommunications 和末次复权。prepare/execute 用业务授权；read_original_result 用原结果读取授权。 |
| `createReportJobParticipant({jobs, authority, clock?})` | 加入原 `createPlatformAutomation(...cores.participants)`；不得另外建 engine、scheduler、worker。clock 与原 Core 时钟一致，正式运行使用真实时钟。 |

原 [service.ts](../../service.ts) 构造 `this.reporting` 后调用一次 `createReportingSubscriptionSources`，再经根提供的 `createReportJobs` 将同一报告端口交给Publishing和jobs。`jobs`与`createReportJobs`同时提供会拒绝，不为解构造顺序创建第二份报表运行器。`ReportJobAuthority` 的回调交还 Native 而非包装对象，因为原 engine 在它上面复核委托和派发 fence。

原 [createPostgresMultimodalExecution](../../postgres.ts) 拥有 authorize → Core 租户锁 → repository → flush → revalidate 的完整事务边界。根[report-jobs-host.ts](../../report-jobs-host.ts)把原数据库回调中的真实Native登记到仅在该回调存活的WeakMap，普通Core执行和报告参加者共用这个数据库桥。作业的 `createReportCoreContext` 复用当前用户／Core绑定投影、原租户锁、仓储、审计／事件和flush／末次复权，不调用会另开根事务的普通 `execution.run`。

原规则管理、worker执行和结果读取仍分别核当前权限。普通报告用户经本Core窄入口确认计划，要求messages read/manage与reporting read/reports，不取得通用自动化HTTP的system管理权。暂停本人原规则只要求messages read/manage及当前Core准入；只有原 `AutomationRulesApplication.disable` 使用这个减权入口，不能借它保存、发布或执行。已派发结果经原确认、不可变规则版、原期间业务号和MM13当前读取权核对，失去新报告保存权不自动失去原结果读权。

## 原 Native 映射

[createPostgresReportJobNatives](natives.ts)的无参数入口准确返回 `ReportJobNatives<MultimodalSqlTransaction>`。原SQL Native的 `$queryRaw`／`$executeRaw` 可兼容正式 `AutomationTransaction`，仍是同一个对象；映射不新建仓储、连接、事务或计时器。Publishing的窄store只作为原WeakMap的查询键，未登记对象及复制的仓储对象拒绝；不会因字段同形而取得Native。

映射要求原 `access.principal` 存在，并与 `context.principal` 的tenantId／subjectId／audience、access的tenantId／userId对齐。回调前后核原store／access／principal引用、字段及Native登记；宿主额外来源返回之后也先复核，再交业务回调。主体、仓储或登记变化拒绝。原 [jobs.inInvocation](jobs.ts) 的 `actual === native` 核对继续保留，本映射不替换participant收到的原Native。

需要保留更强的宿主Native类型时，显式传 `PostgresReportJobNativeSource<Native>` 给 `createPostgresReportJobNatives(original)`；`Native` 同时兼容原SQL及AutomationTransaction。`original.nativeIn(current, context)`只能从原宿主的当前真实事务取得已核类型的同一引用，返回undefined时明确未接，返回另一对象拒绝。无参数入口不承诺 `AutomationIdentityTransaction` 的身份数据方法；本模块不补造这些方法、不用Native泛型断言或unknown双重断言。真实身份型Native、当前委托及原Core复权仍由根提供，原登记本身不代替事务寿命、权限或业务写入围栏。

## 原调用绑定

[platform.ts](platform.ts)在进入原身份读取前固定本次invocation指纹；取得原Core上下文后固定principal／access的内容指纹和原引用，并核store登记的Native。contextIn每次取回都核原请求、purpose、当前主体／范围及登记；原Core回调、身份复权异步返回后，在原事务返回前再次复核。共享对象的嵌套修改不能成为新的调用或范围授权。

[jobs.ts](jobs.ts)在进入原Native映射前保存同样的调用及上下文依据，业务回调和映射异步返回后均复核。invocation只返回冻结的外层视图，原context／invocation引用继续传给消费者；内部purpose及复核方法不交给调用方。原请求、权限数组、范围或Native登记变化拒绝，退出时仍释放本次绑定。普通用户持久委托、日历及客户报告继续按下述原门槛办理。

## 版本、期间与恢复

- [plan.ts](plan.ts) 只接受固定的 14 项标量输入。输入保存本人、企业、订阅修订、原确认 operationId、报告类别/筛选及时间；模板、渠道、计划与执行限制由服务固定，不接受 URL、SQL、脚本、模型正文或金额。
- 日报每天、周报周一、月报每月首日在 `Asia/Shanghai 08:00` 触发，生成上一完整日/周/月，截止时间为原 `scheduledFor`。月报在原 `kind=daily` 计划仅添加 `monthDays:[1]`；省略该字段的日/周定义字节及指纹保持原样。当前订阅合同没有可配置时刻，本映射固定 08:00；部署前页面应说明该时间及原 `latest` 补跑政策（最多 168 小时内最近一次，重叠 queue_one），不能暗示补齐每个漏期。
- `ReportJobBinding.revision` 是原规则不可变发布版本，不是订阅 revision。暂停恢复保留原 ruleId，再发布绑定新确认的规则版；原异步实例继续持有旧版，不随订阅编辑更新。
- 运行授权核原租户/本人、订阅/发布版/摘要、原确认收据、当前企业报表权、scheduler 触发键与 actionKey、日历时刻及首次派发。原确认 receipt 必须已提交为 `report.confirmed`；规则文字不是批准。
- `reportPeriodOperationId` 从 tenant + subscription + 原半开期间生成稳定 UUID 格式业务号，不随重启、作业号或恢复后的规则版更换。金额、缺项和查询快照全部由 MM13 保存；缺金额保留 null。
- [result.ts](result.ts) 优先读原 `reportPeriodOperation` 和原收据，逐份核 MM13 当前可读投影与原收件。暂停后仍可按当前读权读取已完成结果；撤权或字段收窄拒绝，不能继续返回旧报告正文。
- 同期间已有派发但尚无可核原结果时，[records.ts](records.ts) 只查原 executions/versions/AsyncJob，返回原业务号的 unknown；恢复/另存规则版不得绕过它重新生成。单个 unknown 的恢复路径只读原号，超时、暂停或取消都不证明已回滚。
- 后续期间仍由原 scheduler 推进；本目录没有自重试、补跑循环或进程计时器。外部 email/SMS/App 渠道不参与报告发送，本域保持原 in_app 合同。

## 需中心协调的真实缺口

1. **普通用户持久委托。** 正式 [authority.ts](../../../../platform-server/src/modules/automation/authority.ts) 的 `assertAutomationUser/withAutomationDelegate` 要求 active operator 且有 [PLATFORM_AUTOMATION_PERMISSION](../../../../platform-contracts/src/automation.ts)（`system:integration:manage`）；原 engine 也独立调用该检查。因此当前仅持有这项原权限的真实订阅者可走本适配；普通财务/业务用户仍被拒绝。本域没有给用户加管理权限。最小公共条件是原 automation 提供受控 Core 动作的持久本人委托，绑定当前用户/tenant/Core/确认操作/不可变规则版和动作范围，并在管理发布与每次执行/结果观察时复权；不能仅绕过本目录一次检查。
2. **月周期日历与运行版本。** 正式 [AutomationScheduleSchema](../../../../core-contracts/src/automation.ts) 的可选monthDays仅接受不重复的1～31自然日，数组1～31项；原 [schedule.ts](../../../../platform-server/src/modules/automation/schedule.ts)在目标当地日期与weekdays同时过滤，复用原预览／调度、时区和DST政策。月份没有指定日期时不顺延，原补跑窗口继续生效。月报动作period choices直接消费原monthly枚举，映射固定monthDays:[1]，沿原scheduler／AsyncJob及稳定期间业务号。中心须将同版公共合同／日历与本域动作共同装配；旧宿主不支持monthDays时不能安装月计划。真实调度／业务生成及原收件仍未验，不以合同和预览可用冒充运行完成。
3. **同 Native 宿主和注册。** 根已按上表提供 `ReportCoreNativeAuthority`、原 `AutomationRuleAccess`、repository映射、报告端口和静态贡献，复用原 `AutomationRulesApplication` 的save/publish/disable及本人Core动作委托。源码装配不证明真实Auth、SQL提交／回滚、scheduler／AsyncJob或报告投递已验。
4. **客户报告。** 当前 [MM13 subscriptions](../../reporting/subscriptions.ts) 仅 operator 企业报告，client 无正式范围/字段投影；本参加者拒绝 client，不能把客户换为 operator。页面时间/补跑说明、中心业务接线、正式包登记及运行环境验证仍由中心完成。

## 必要验证与边界

原Native映射的本片检查显式覆盖natives.ts／index.ts／module.ts，沿原服务端配置和上述检查器，在stdin／内存供给[正式公共AI数据出口](../../../../ai-native-data/src/public-data.ts)的 `PUBLIC_AI_DATA_FILES → createPublicAiDataContribution → composePublicAiPrismaSchema`。2026-12-07实际退出0：TypeScript5.9.3／Prisma5.22.0、3入口／1183源码／0诊断／0落盘；公共脚本、生成声明入口及原noEmit保持。

一次最小stdin通过原createPostgresMultimodalRepository创建并登记只读fixture仓储，核默认和宿主收窄端口均返回同一原Native，复制／未登记仓储、错用户／缺主体／错受众、回调中主体变化、额外源未接或返回另一对象均拒绝；原jobs.inInvocation继续拒绝actual与participant Native不一致。具名出口及34项唯一静态资产通过。SQL／另开事务／规则命令／报告调用／HTTP／落盘均0；fixture仅核原登记与引用，不证明真实Auth、身份型Native或报告生成。本片未重跑此前原作业行为及模块构造的已绿冒烟。

非HTTP模块与原导出入口的此前检查使用现有服务端配置：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/report-jobs/module.ts packages/multimodal-core/src/communications/report-jobs/index.ts
```

2026-12-07该入口退出0，TypeScript5.9.3／Prisma5.22.0、2入口／1128源码／0诊断／0落盘。一次stdin引用核验调用原jobs构造器及原participant工厂各一次，确认返回值共享jobs、原natives／commands／reporting／authority／clock，index出口及待合并动作均为同一原引用；非HTTP／空权限增量和31项静态资产核对通过。输入端口为明确拒绝的离线引用fixture，端口及clock调用均0，没有执行权限、规则、SQL或作业，不代表同Native真实宿主、普通用户委托、月报或客户范围已接通。原八源码及其他冻结片保持，未重复下述历史行为冒烟。

2026-12-05 使用原 `scripts/check-selected-prisma-types.cjs`，参数为 `--deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/report-jobs/index.ts`。检查器先已核为内存声明/noEmit，不触发客户端生成、应用启动或连接。

首次当前入口检查为 1 root / 855 sources / 0 diagnostics / 0 diskOutputs。补齐跨规则版 unknown 防重后的复查覆盖 857 sources，本目录无诊断，但整入口失败于并行只读文件的 4 项空值类型错误：`handovers/context.ts:41`、`waybills/service.ts:34/92`、`waybills/trips.ts:66`。未修改这些冻结文件，也未过滤错误或宣称最终整入口通过。

短 inline Node 冒烟直接转译本树源码，复用正式规则校验/日历、`AutomationRulesApplication`、`MultimodalPublishingService`、`MultimodalReportingService` 及 `createReportingSubscriptionSources`，以明确内存仓储和身份 fixture 核：固定标量往返、日/周时刻、同期间业务号、月报/client 拒绝、同 Native 确认/发布/暂停/恢复、一次报告/一次事件、缺数为 null、暂停后读原结果、撤权拒绝，以及 unknown 不再生成。没有添加测试文件或测试框架。

该冒烟不覆盖真实 Auth/ALS、普通用户持久委托、数据库 SQL/锁/回滚、原 scheduler/AsyncJob 端到端运行、实际站内收件、前后台实页或部署。最终类型统计及本组文件摘要留本对话；这不是静态成功冒充业务验收。未创建临时文件、服务或后台进程，未改冻结目录、中心/包/正式迁移，未暂存/提交/推送。

核对的正式来源以本次源码 SHA-256 固定（共享树仍可由负责人推进，不以活动 HEAD 代替文件证据）：

| 相对 packages 的源码 | SHA-256 |
| --- | --- |
| `core-contracts/src/automation.ts` | `cdc0be9a96283de6536bc73d658a6b0cccb561b551c89977f1b391e5c6ec4f76` |
| `platform-server/src/modules/automation/authority.ts` | `1b3523b606bd919409caa43fa74870560921a1323d0adc77af543be4677c8b0e` |
| `platform-server/src/modules/automation/rules.ts` | `1f0acbc71b9ce041b5f45515b531a4f1a7c626b231ee0eb6cf40c4111edeae7c` |
| `platform-server/src/modules/automation/schedule.ts` | `f66f256500e860c1fb2b54e5a4e63c13eb091192d851c4beec84bc2708ad04d4` |
| `platform-server/src/modules/automation/engine.ts` | `4e85bdcca9b012aa71eae7897822b793c8886f749d3616b4c7536da80f2404b6` |
| `multimodal-core/src/communications/publishing/ports.ts` | `16b27ecb2f399cdeb159a11a2972e29904e712f35248480736fceb63ac8971d4` |
| `multimodal-core/src/communications/publishing/service.ts` | `71f38f1b1565d8ccb798bb9722067a4b68630aba807ca9ae65e8f41dd1f93682` |
| `multimodal-core/src/reporting/subscriptions.ts` | `0b2df2a5c112b83e948530a4d549dda950dea4f4ff7349d476646dd7deb9e854` |
