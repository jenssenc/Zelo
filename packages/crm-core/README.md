# 销售 CRM Core

当前 PG17 候选以固定收口 ef1ca69935c900fb6fda6a5ebfb4231b47623a5e（Core/API `0.16.0`、数据 `0.15.0`）为业务来源，并三方保留底座 `f44b26d6754d1096882dde7209b57cf302bfe49d` 的多 Core 选择器、协作宿主和续租读口。研究目标沿用原 Run 准备入口。销售助手续租跟进在[选装组合宿主](../crm-ai-adapters/README.md)中接入模型分析、原审批和本人待办。

[PG17 初始基线](migrations/001-crm-pg17.sql)含完整 120 表、919 列、325 索引、134 CHECK 和 159 内部外键，跨平台/其他 Core 外键为零。补齐 44 个外键子列索引、75 条非负约束及一个既有主键超集的等价唯一索引。原 56 份迁移只在固定 Git 来源保留；当前新链用于新 PG17 库，后续只追加，不改历史原账。

[物理观察](src/data-plan.ts)核固定字节并通过 `current_schema()` 读取真实结构。默认及 `?schema=core_crm` 已取得相同结构 SHA-256 `9dd7665e76aa1810d111b442e3e9db1c7cf3b7800db2f02f33e09f6d6fe66814`；基线 SQL SHA-256 `e603698efb9cd71bf6da0d1f4ca822acee8233827049a67f329eacdb712b42a0`。

业务日期使用 UTC `TIMESTAMP(3)`。Prisma 的 Date 参数原生为带时区类型，SQL 显式投影到 UTC，避免非 UTC 会话把原值偏移；排期修订使用 BIGINT，缺失或损坏仍按原合同拒绝。设置专属观察保留原三表范围与 `0.1.0` 观察版本，同样复用官方 PG 元数据校验。

公共用户、成员、自动化和协作原账由宿主注入[公共事实窄端口](src/platform-data-port.ts)，Core 原始 SQL 只访问自身表。缺注入拒绝执行；端口不授业务权限，原审计、幂等键、撤权复核及未知结果核对沿原入口。[CRM API 实现](../../apps/crm-api/src/crm-platform-data.ts)保持固定参数化 SQL 和原事务。独立角色、远程复权及跨实例 Outbox 仍须宿主后续装配，本地组合不代替这些验收。

构建消费固定 PG03 SDK `fb436a94773216001d695466c463f74e79574d4f` 的 CRM 九出口严格闭包和本树官方 Prisma Client；完整 SDK 其他入口仍有提供方诊断。根 npm 锁保留 CRM `0.1.26`/API `0.1.25` 条目，集成由负责人统一对齐，本分支不改根锁或降业务版本。

以下功能与旧版本说明来自固定源码；旧迁移链接指向原件，来源阶段数据库/页面证据不代替本次 PG17 验证。

同仓迁入基线为原 `Zelo-crm-core` 固定提交 `ede37ac62c42777b385ed56d94e01d2c47eb8829`；双 Core 宿主同时保留固定 `f6196e6cba2309e285ca7c631385634c3ba84e80` 的装配。其后 `58b540bb26bad4c40415526935b259ebd038ce19` 的线索活动与待办成果、`a0b34e2055b86e724c35c9fe56b47ef73595e9bc` 的未完归属处置检查点，按增量接回本仓，保留宿主改动、原许可和所有既有 SQL 字节。原仓保留历史，后续开发以本仓为入口；检查点中的未完功能须另完成验证，不能作为验收或发行。

本包源码已迁入 Zelo 同仓 `packages/crm-core`，同仓宿主在 `apps/crm-api` / `apps/crm-admin`。日常使用[根开发入口](../../README.zh-CN.md#同仓开发-rental-与-crm)，不复制底座到 Core 仓；以下已部署版本说明保留其历史验收边界。

`@rental-os/crm-core` 是独立、租户范围的销售 CRM。公共平台提供身份、成员授权、绑定事务、后台外壳及审计；CRM 拥有业务合同、配置、数据迁移和页面。公共平台不导入本包，宿主按所选组合显式装配。

当前 `0.16.0` 开发候选包含首次设置、本人客户、企业联系人、关系内联系偏好、基础资料共享、销售流程发布、商机推进与关闭历史、附件 API、手工活动及其附件、客户和商机待办、客户综合时间线、持久站内提醒、客户与待办交接，以及线索建档、状态、公海领取、本人联系点、线索活动/附件/待办、原子转化、归属变更中的逐项任务去向、已转化线索纠错说明与历史管理归属交接。转化可逐条交接选定活动版本和附件，原主关联保留；客户与线索可以按当前对象和联系字段权限查重，CSV 批次可保存、冻结源文件、逐行预览与执行，并取消、核对、修正确定拒绝行和明确继续，结果报告保留原行及修订链。线索、客户、企业联系人关系和商机可按当前获权完整查询及所选字段准备 CSV，明确生成、核对原文件并受控下载。本人客户可核对合并引用预览，明确六类字段去向后确认合并；当前引用、旧标识映射、严格联系偏好与原结果同事务提交，历史和文件冻结身份保留。客户与线索已提供受控归档和恢复，开放商机、全部负责人待办及在途操作会阻断，原状态、归属与历史保留。[新客户首次自动跟进](#新客户首次自动跟进)已接原事件与待办，持续Worker由宿主显式选装；[触达意图](#触达意图与逐次审核)支持固定邮件内容和逐次审核，[线索触达与审核](#线索触达与审核)沿线索自身联系点接入同一意图账，[派发与频控](#触达派发与频控)已接独立SMTP适配及原派发围栏，[固定模板与有界授权](#触达模板与有界授权)可按原授权准备自动批准的固定意图，[有限持续触达](#有限持续触达)由显式选装Worker消费；[公共触达规则](#公共触达规则)已接原规则执行器建立同一有限委托。[线索原邮件反馈](#线索原邮件反馈)已接原服务报告、待核及旧内容停止；[线索模板与有界授权](#线索模板与有界授权)和[有限线索获客序列](#有限线索获客序列)共用原授权、额度、运行及派发账；[客户维护分群](#客户维护分群)保存受控条件、不可变发布和当前获权的入退组事实；[客户维护触发](#客户维护触发)将七类条件接入原事件和每日规则，保存原触发及有来源的到期依据；[客户维护动作](#客户维护动作)在同一原事务建立待办或逐关系有限触达；[人工接管与明确恢复](#维护人工接管与明确恢复)持久暂停原配方后继，按当前候选和授权发布新未来版本。真实来源/邮箱连接器、完整Agent执行宿主及真实外发尚未完成。团队范围、完整自动化获客、自动化客户维护和 **CRM Agent** 继续按后继切片交付。此前双 Core 预览固定 Rental `0.2.2`＋CRM `0.1.18`；宿主负责人正在迁入统一 Zelo workspace 并改为源码热更新，新运行来源由该宿主核定。CRM `0.1.18` 已通过标准包冷安装、真实 Auth/PostgreSQL 业务冒烟及 Web 生产构建；本候选尚未安装，后续候选的宿主联验、提醒进程重启、活动附件真实存储及页面验收待完成。

CRM Agent 的目标能力是接受业务目标，分析获权资料，拆解并执行计划，根据客户回复调整后续行动，持续完成潜客发现、资料补全、触达转化及客户跟进、复访和沉默唤醒。计划、工作记忆、等待与人工接管须可持久恢复；真实业务结果以原领域和渠道收据为准。范围内自动执行须有明确委托、额度与停止条件，超范围动作重新核定批准。

Agent 工具和销售策略由本 Core 提供，宿主通过公开出口组合公共 Runner 与原 AI Native 的 Gateway、预算、批准和持久化参加者。`0.12.0` 新增[受控研究工具](#crm-agent-受控研究工具)及独立 `/ai` 入口，同一固定来源的公共 AI Native `0.2.1` 依赖闭包已完成内存构建；`0.15.0` 提供[原公共研究Task](#原公共研究-task)的元数据生产与恢复，`0.16.0` 提供[原研究Run准备](#原研究-run-准备)的输入、计划与累计资源参加者。工具步骤、实际研究执行、模型规划、预算/批准和 Runner 宿主仍须接通并验收。手工 CRM 可独立于模型运行，完整 CRM 交付仍须包含 Agent 的实际获客与维护闭环。

## 入口与依赖

| 正式出口 | 用途 |
| --- | --- |
| 根出口、`/server` | 清单、生命周期与领域配置服务；无自动宿主注册 |
| `/contracts` | CRM 的请求、响应和运行时校验 |
| `/http`、`/openapi` | 同源 HTTP 政策及接口资料 |
| `/postgres` | 参数化 SQL 仓储、事务、物理结构与移除依赖观察 |
| `/platform-host` | 真实公共身份、Core 使用权、绑定和审计适配 |
| `/events`、`/automation` | 本域客户创建事件、首次跟进、有限触达、维护分群及维护触发动作参加者；公共规则/队列由宿主统一装配 |
| `/ai` | 明确选装的 CRM 研究合同、原输入准备、公共Task元数据生产/恢复与Native计量工具适配 |
| `/nest` | 由宿主显式注册的 HTTP 模块 |
| `/admin` | 客户、线索、商机、活动、待办与配置页面贡献，使用公共 React/UIArc 页面与表单 |
| `/collaboration` | 显式来源参加者、CRM原动作/收据与同事务后继事件；不导入Rental |
| `/timeline-contracts` | 服务记录、跟进、受权时间线及原收据的同源校验 |
| `/package` | 生成并检查标准 Core 归档 |

领域入口只消费 `core-contracts`、Zod 和 Node 标准库。SQL、Nest、公共身份及 React 依赖位于对应适配出口，不依赖 Rental 或行业 Prisma 模型。可选 `/ai` 适配消费公共 AI Native `0.2.1` 的正式出口及同一公共 AI schema；普通 CRM 入口不加载它。构建先准备所选正式公共包，`npm run build` 只编译本包，不触发公共包重建。

## CRM Agent 受控研究工具

`crm.customer.context.read@1.0.0` 与 `crm.lead.context.read@1.0.0` 只读取本人主关联以及明确选择的联系人、活动和待办，每类至多十条。输入固定对象及修订，不接受任意地址或额外字段；结果附原对象、主关联、修订和观察时间，将资料标记为不可信业务数据，不输出联系点、金额或附件正文。关系结束、撤销、转交、归档、合并或修订变化后，旧选择整次拒绝，不隐式扩展研究范围。

[纯合同](src/ai-research-contracts.ts)由 `/contracts` 和 `/ai` 提供；[输入准备](src/ai-research-input.ts)返回规范化内容、所需权限与原指纹。默认[平台组合](src/platform-host.ts)提供 `aiResearch`，复用当前公共身份、原客户/线索仓储与同事务复权。读取须 Agent 读权和显式 `crm:agent:run`，管理或通配权限不能替代执行权。

在同宿主装配 Rental 时，[续租跟进](admin/renewal-review.tsx) 通过 [原成员读口](src/renewal-reads.ts) 复核客户与最多十条显式映射的订单。选定的到期字段按起点含、终点不含的时间范围核对。关联覆盖不足或缺日期时需人工补查。销售助手的只读核对入口需启用并分配 `renewal-review@1.0.0` 和当前成员明确的 Agent 执行权限。用户可直接在客户待办页手动安排本人行动。

[组合宿主](../crm-ai-adapters/README.md)还可选装 `follow-up@1.0.0`，沿企业策略交办单岗位或多岗位分析。在[原任务](admin/renewal-task-record.tsx)查看各岗位依据和实际调用模型，修改跟进安排并提审，按本人原批准创建一条跟进待办。人工接管和 Agent 执行共用同一业务操作键。持续委托须另行选择客户、触发条件、期限和巡检预算。

选择多助手后先核对岗位与预算，再按需要缩小专业分工。`POST agent/renewals/prepare` 和 `POST agent/renewals/assign` 共用可选的 `specialists` 字段，省略时沿用原分工。调整后须重新核对，登记时提交原核对摘要对应的完整选择。政策知识岗仅在选定已发布片段后可用。销售助手始终负责汇总，未分配给知识岗的已选片段由销售助手直接核对。

已登记计划读取权限的任务可通过 `GET agent/renewals/:taskId/plan` 和 `GET agent/renewals/:taskId/verification` 核对计划和交付条件。两处读取都核当前来源权限与原任务版本。方案、待办收据和模型账分别显示，历史任务保留原收据入口。

[待决定事项](admin/renewal-work.ts)区分需补资料、待审批、已批准待执行、人工接管待办理和结果待核。审批材料带原决定状态 `approvalState`。执行前须重新读取同一版本，检查原派发、运行占用和待办收据。接管事项按本人控制修订核对，保存后回到原收据。

[待办提醒](admin/task-reminders.tsx)按当前成员的读取资格展示「任务待处理」和「委托动态」。两个视图复用工作台的原事项和巡检收据。标为已读只更新原提醒。

带 `renewal` 的手动创建在[原待办事务](src/customer-task-service.ts) 中按版本复核客户、整个获权窗口及所选订单。原操作号和完整输入绑定，失去应答后按原操作读取 CRM 收据。返回助手后可复读同一笔待办及历史。该收据只证明已创建待办。

宿主选装同一固定公共 AI 数据、`createPublicTenantTaskAuthority.bind` 的真实原主体和严格任务事务边界后，调用 [createCrmAiResearchExecutor](src/ai-research-native.ts)，把它交给公共计量工具执行者。适配核已保存 Task/Run/Step、研究场景版本、原 action/input/policy、期限和 fencing，并在释放前再次核定；未派发或 unknown 的步骤不能借此执行。适配不创建任务、保存批准、调用模型、写业务或恢复 unknown，默认单/双 CRM 宿主尚未装配完整 Agent。

`0.12.0` 研究工具切片仅新增源码模块与清单入口，CRM 数据仍为 `0.11.0`、读范围仍为 `[0.1.0,0.12.0)`，54 份原 SQL 未变，无新增迁移。公共 AI 闭包构建、必要类型及单连接临时表 SQL 冒烟分别留证；明确身份/安装夹具不代替完整 Auth、实际安装、重启、模型/渠道或端到端 Agent 验收。候选未安装。

源码链路：[HTTP声明](src/http.ts) → [Nest适配](src/nest.ts) → [配置服务](src/service.ts) → [窄端口](src/ports.ts) → [PostgreSQL](src/postgres.ts)。[平台适配](src/platform-host.ts)提供当前身份与授权租约，[生命周期](src/server.ts)在原绑定事务中初始化；[后台页面](admin/index.tsx)是直接消费者。

## Agent 目标与候选计划

`0.14.0` 在 `/cores/crm/agent/goals` 保存本人获客/维护目标及候选研究计划。目标可选择当前本人客户/线索、受控发现画像或本人已发布分群，分别保存允许来源及字段、候选/客户人数上限、期限/复核周期、成功口径、分项资源限额、联系目的/渠道/频率、期望审核模式、人工处理点和停止条件。来源规格只来自宿主登记的原工厂；实际连接和查询执行权仍由原发现计划及 ServiceIdentity 核定，选择目标不产生连接或批准。

[目标服务](src/agent-goal-service.ts)沿当前原身份、CRM成员、绑定与显式管理权保存，读取及提交末次再次核定当前来源。[范围观察](src/agent-goal-boundary.ts)核原分群修订与不可变发布，并保持原名单/活动字段权限；当前已实现研究工具的联系人、活动、待办选择每类至多十条，计划不能扩大这些选择。步骤有限、唯一、无环；每次保存留不可变目标/计划快照，修改目标清除当前计划及旧回答正文，并保留计划版本计数。

PG 组合的目标更新使用 `POST /cores/crm/agent/goals/:goalId/update`，沿原 `crm:agent:manage`、修订、操作键及收据办理。原动态 POST 与 `/agent/goals/query` 重叠，会使底座 HTTP 政策登记失败；同源合同、Controller、OpenAPI 和本域页面已同步收窄更新路径，查询仍要求 `crm:agent:read`。该调整属于尚未发布的 PG 组合，旧运行版本继续由原固定来源说明定位。

缺项一次只返回一个有原修订的问题。补充回答绑定原问题及目标修订，同时校验所问结构字段已补齐；单独一段文字不能授执行权或清除缺项。回答、版本、原收据及审计同事务保存，unknown只核原操作。源转交、归档、合并、修订变化或来源移除后，普通读取不返回旧正文；最小定位入口只返回本人目标ID/修订/状态，可重新填写当前获权目标或归档。历史可逐页读取版本元数据，原收据仅回最小ID/动作/修订，不放旧范围或回答正文。

[正文页](admin/agent-goals.tsx)、[范围字段](admin/agent-goal-boundary.tsx)及[原操作引用](admin/agent-goal-operation.tsx)沿底座CorePage、表格、表单、记录布局、SaveButton和ConfirmAction，浏览器只留operationId。UI规范只消费[底座正式接入](../platform-admin/src/core/README.md#ui-与-token-接入)。当前输入状态为目标草稿待补充，模型规划、官方知识、原Task输入等待、批准及Runner生产仍未接通；填写完整也不会创建Task、调用模型、获客或外发。

本片不新增DDL，55份原SQL及迁移身份/摘要全部保持。数据升至0.13.0、读范围[0.1.0,0.14.0)；新边界编辑须兼容数据及真实范围观察，旧0.12绑定仍可读取原草稿/最小收据，不能写入新边界。旧定义不注入新字段默认值，原definitionHash及原操作指纹保持。旧Core0.13及更早包不能直接读取升级后数据回退。候选未安装；类型、同源合同及连接内临时表验证不代替完整Auth、FK、多连接、模型/通道、重启、浏览器、安装或发行验收。

## 原公共研究 Task

`0.15.0` 的 [createCrmAgentResearchTaskSource](src/agent-task-native.ts) 由 `/ai` 明确选装。宿主先准备同一公共 AI schema/Client、严格 `createAiTaskTransactionBoundary`、CRM目标服务与原审计，再将来源的 `assertReference/assertTaskAction` 交给同一 `createPublicTenantTaskAuthority`。它的 `bind` 只消费这一个公共工厂从原签名请求绑定的权威；绑定退出后不可复用。不替代Auth、数据准入、模型、预算、批准或Runner。

当前仅接受完整的本人明确对象研究草稿和原计划修订，发现查询及外发上限必须为零。创建另核显式 `crm:agent:run`、当前成员/CRM准入、数据至少0.14.0及当前来源；普通目标管理不授创建权。固定原创建键包含租户、本人、目标修订和计划版本，同一目标修订最多关联一个原Task/Run。公共Task/Run、CRM不可变关联、仅有的元数据政策和原审计在公共创建事务中一同保存；提交末次复核来源、身份以及原queued/未启动/未取消/围栏零的Task和Run。没有登记claim、transition、模型、工具步骤或外发权限，返回execution=unavailable。

`create` 重复同一原版本返回原任务；结果不明时使用 `readOriginal`，不换键或重新建任务。原结果只返回当前本人原目标的版本/Task/Run引用及公共元数据，不返回旧目标或客户正文。目标改动、来源转交或原期限到达后仍可核最小原结果；元数据政策保留原目标截止时间，到期不续期，原结果读权与执行权分别核定。not_observed/unknown均不可据此认定未消耗或可重派。

[056迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/056-agent-research-tasks.sql)只增加CRM原Task引用表，不复制公共运行状态、预算或资源账，也不硬绑可选AI表的外键。前55份SQL字节和迁移身份不变；数据0.14.0、读范围[0.1.0,0.15.0)，Core0.14及更早包不能直接读取升级后数据回退。移除观察在原关联存在时保留历史，并明确原公共运行尚未观察的unknown阻碍。默认单/双Core宿主尚未选装完整公共AI，未新增HTTP或执行页面；候选未安装，未执行持久迁移或改变运行服务。

## 原研究 Run 准备

`0.16.0` 在原Task来源的 `runPreparation` 参数中明确选装[准备参加者](src/agent-run-native.ts)。参数必须提供同一个完整公共AI Client、原当前主体、真实CRM研究读取及[有限时长/输出上界](src/agent-run-contracts.ts)。目标来源另核数据至少0.15.0、显式Agent执行权、当前成员/准入、完整本人目标及原计划版本；普通目标管理和元数据读取不授准备权。未选装时保留原元数据行为，既有仅元数据Task不补登记执行政策。

选装后的新Task只登记原claim、聚合transition、租约关闭及最小原结果读权，政策与CRM原关联一同创建。`bind(...).runPreparation` 提供公共计量资源/效果端口、原Task聚合端口及 `prepare(taskId, runId)`。后者返回由公共 `withAiTaskHeldPreparationDefinition` 登记的服务端回调，交给原Runner持有的准备阶段；构造回调不获取租约、不开始计量、不执行工具。当前尚未登记Step参加者或启动Runner，返回的execution仍为unavailable。

原步骤按依赖拓扑排序，同层沿原顺序；不增加对象或步骤。工具输入只保存规范化选定对象/资料ID及原修订，固定registrationRef、输入ID、指纹、工具/政策版本及原期限，不复制客户正文。步骤和模型调用上界沿原目标，时长及输出上界由宿主明确给定并有界校验；模型tokens和费用继续归原Gateway，不混入任务资源计数。

回调通过公共 `plans.savePlan` 在同一原事务保存全部工具输入、不可变Run计划和审计。当前来源、主体、原Task/Run、租约/围栏及输入在发布末次重核；已保存计划的再次使用还核全部原输入，缺失或变化拒绝。同键重复发布只读原事实，不追加输入或审计。累计准备时间与预占/结算复用公共资源账，完整原准备回执只核原计量；未完成或unknown不重新准备，不以新holder、目标修订或额度重置消除原债。

新工作仍受原目标deadline限制。已选装Run的元数据、原计量和租约收尾政策只用于当前本人/原引用，并继续核当前角色、成员及CRM绑定；目标变更或期限到达不抹除原资源事实，也不续期新claim或transition。原结果不释放旧目标或客户正文。移除仍保留未决运行unknown，不能因准备成功称已排空。

本片不新增DDL，56份原SQL、迁移身份及摘要全部保持。数据0.15.0、读范围[0.1.0,0.16.0)，旧Core0.15及更早包不能直接读取升级后数据回退。默认单/双Core宿主未选装完整公共AI，无新增HTTP或页面；候选未安装，未改变运行服务。完整Auth、持久FK、多连接/重启、工具执行、模型/来源/通道、浏览器及发行另按原门槛验收。

## 宿主装配

按固定版本的[公开 Core 接入手册](https://github.com/JinPen-G/Zelo/blob/80a46c8e61fba39a470756e02c30cd8477543f64/packages/core-contracts/README.md)准备公共底座和显式部署锁。仓库提供独立 [CRM API 宿主](../../apps/crm-api/README.md)与 [CRM 管理端宿主](../../apps/crm-admin/README.md)，在组合层选择本包；本包不默认加载到零 Core 应用。宿主源码接线与离线验证不替代真实安装、数据库和浏览器验收。

后台遵循本仓[职责边界](../core-contracts/README.md#后台接入的职责边界)、[UI/token 接入](../platform-admin/src/core/README.md#ui-与-token-接入)与[公共组件规范](../platform-admin/AGENTS.md)。页面消费公共 `/core`、`/ui`、`/styles`，业务保存与提交使用原异步生命周期；Shell、主题、容器、公共按钮语义、会话与 QueryClient 由底座统一提供。CRM 为租户范围，不登记 Rental 经营空间。同仓检查使用实际选定的公共源码，先前固定 SDK 的验证仍只证明原候选，不代替当前宿主验收。

1. 从已检查的 CRM 标准包取得清单；对当前代码使用 `createCrmManifest` 时，必须传真实固定源码仓库和提交。使用 `createCrmHttpContribution` 登记受控 HTTP 政策，数据库观察接入 `readCrmPhysicalData`。
2. 使用 `composeCrmPlatformHost`，注入公共数据库、用户、审计、订阅与部署可用性；`deploymentForTransaction` 复用当前原事务，避免持锁时重新等待根连接。
3. 使用公共 `composePlatformCoreBindings` 的实际返回值，将其 `resolveTransaction(handle, scope)` 传给 CRM。它必须与 HTTP 绑定入口的运行时是同一个实例。注册表、部署目录和运行时可在宿主同步构造阶段通过闭包连接，构造结束前不能接收业务请求。不要把 opaque 句柄强制转换为数据库客户端，不在 initializer 中开启新事务。
4. 公共 `composePlatformCoreApplication` 的返回类型未暴露事务解析器；消费方可使用细粒度公共组合，并让 `application.management.bindings` 指向上一步实际运行时。不能从另建的绑定实例解析已有句柄。配置接口装配 `CrmHttpModule.registerFactory`，同一 `service/principals` 供 HTTP 使用，继续保留公共 Guard 和响应信封。
5. 后台通过 `registerCoreAdminPages([{ manifest, contribution: createCrmAdmin() }])` 将页面交给 `createPlatformAdminApplication`；Vite、主题和样式沿公共 `platformAdminVite()` 与正式样式出口，不新建后台壳。

首次绑定由公共租户管理资格、CRM 成员分配及订阅准入决定；配置管理权不能代替绑定资格。初始化在同一事务建立默认来源“手工录入”、流程版本 1 及“需求确认 → 方案沟通 → 商务协商 → 待决策”四个开放阶段。公共绑定、初始化事实、绑定收据和审计一起提交或回滚。

日常配置须当前 `crm:settings:manage`，只修改业务时区和默认币种，不授予对象读权、不编辑公共角色、不修改已有流程版本、来源字典或历史快照。首版录入币种为 CNY、HKD、USD、EUR、JPY、GBP、SGD、AUD、CAD、TWD；没有换汇、税费或支付计算。销售流程通过下文的独立版本发布入口维护；来源编辑仍待后续实现。

## 数据与恢复

[原迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/001-crm.sql)保留三个配置表及原摘要；[客户增量](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/002-customers.sql)和[服务跟进增量](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/003-service-followup.sql)分别增加客户主关联与原操作、Activity/Task及原操作表。主键、索引、关联与每条业务查询均含租户边界。迁移必须经过所选 Core 的原部署流程，不能追加到零 Core 平台迁移或应用启动逻辑。

[成员引用增量](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/004-platform-member-ids.sql)将七个成员引用列扩大为200字符，沿公共 `MemberCoreAssignmentSchema` 接受正常建号的 `user_` 前缀。CRM自有对象及原操作ID仍限制36字符，账号与权限仍由原平台决定。部署先执行这份前进迁移，再启用0.1.3；旧三份SQL和历史收据不重写，不在应用启动时自动执行DDL。

[物理观察](src/data-plan.ts)先核全部已登记SQL摘要，再将显式InnoDB与早期省略外键动作的写法转换为公共结构解释器支持的等价表示；PostgreSQL原账和迁移字节不改。实际引擎、列、索引、CHECK与外键仍须从当前数据库核定，不能只凭迁移成功放行。

客户修改使用 `POST /api/cores/crm/customers/:customerId/update`，与列表查询的 `/customers/query` 明确分开；HTTP政策、Nest、OpenAPI和后台沿同一合同，不能依赖路由登记顺序区分读取与修改权限。

## 企业联系人

企业客户详情进入“企业联系人”，可查有效和已结束的关系，按修订修改称呼、职务及业务角色，保留离职前的关系记录。新增可创建最小自然人，或明确引用当前获权的个人客户或企业联系人。两家企业引用同一人时，各自的资料独立编辑，列表与原结果只返回当前关系字段。

[同源路由](src/contact-http.ts)由独立宿主显式装配，[领域服务](src/contact-service.ts)先锁当前本人范围内的企业客户，再写关系，[PostgreSQL 适配](src/contact-postgres.ts)同事务写原收据及公共审计。查阅需要客户和联系人读权限，写入另外核对应创建或修改权限。已结束的关系只读，后续重新任职可用原身份创建新关系。归档客户不能新增、引用或编辑联系人。

[联系人前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/005-contacts.sql)自数据版本 `0.1.4` 生效。

## 联系方式与偏好

从客户资料或企业联系人进入“联系方式与偏好”，录入邮箱或含国家代码的电话，按邮件、电话或短信分别记录销售跟进、服务或营销的联系依据。新地址的联系依据为未知。停用后保留历史，并允许补录明确拒绝。

[联系点服务](src/contact-point-service.ts)要求当前获权客户和独立的联系点权限。企业联系人还需当前联系人读取权限。登记联系依据时保存来源、发生时间、录入人和修订，追加原记录，并同事务保存原收据和审计。按地址或待核定范围暂停其他关系的触达需专门权限。其他关系的确认接口只返回该用途的当前判断。普通编辑保留原拒绝，重新核定暂停范围的流程仍待接入。

[联系点迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/006-contact-points.sql)自数据版本 `0.1.5` 生效。当前判断接口核查联系依据，外发由自动化执行链负责派发前权限复核、审批、频率限制和真实回执。

## 线索与公海

“线索”入口可建档、修改需求和下次联系时间、核定依据后开始跟进、标无效及沿原编号恢复。线索可暂不确定企业或个人身份；建档不会自动产生客户或自然人。开始跟进选择已发生的接洽，或当前有效的销售跟进联系路径。路径核定仅记录原联系点及修订，不产生电话、邮件或活动事实。转化通过下文的预览与原子提交完成。

分配须核接收人当前账号、CRM 成员分配以及线索读取、维护和跟进权限。退回公海保留原资料和历史，清除待联系时间。公海只显示未分配、未归档的新建线索摘要；领取同时核原归属、状态和修订。全租户读、租户分配、公海读、领取与退回分别核显式权限，公共 `all` 或客户共享不自动授予这些能力。

[同源合同与 HTTP](src/lead-http.ts) → [线索服务](src/lead-service.ts) → [PostgreSQL 执行](src/lead-postgres.ts)由独立宿主装配，[页面](admin/leads.tsx)沿同一权限和原操作核对。线索、版本、原收据与审计同事务，列表与总数处于同一配置行锁观察边界。分配后旧负责人不能读取完整资料，但仍可按本人原键核对最小收据。数据版本 `0.1.20` 增量见 [021-leads.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/021-leads.sql)。

## 线索联系方式与依据

本人线索可在转化前独立录入邮箱或电话；租户线索读取权不开放他人的联系点。新地址默认 unknown，依据按渠道、用途和拒绝范围记录，普通编辑不能解除明确拒绝。停用保留原证据，无效或归档线索仍可补录拒绝，已转化线索的联系点只读。

[同源 HTTP](src/lead-contact-point-http.ts) → [联系点服务](src/lead-contact-point-service.ts) → [原线索事务参加者](src/lead-contact-point-postgres.ts)，由[后台页面](admin/lead-contact-points.tsx)消费。原收据只返回操作、线索、联系点、动作和修订；失应答按原编号核对。地址级或未核定范围的拒绝需要显式权限，[地址判断](src/contact-destination-postgres.ts)同时消费客户和线索的原拒绝，只返回判断，不释放其他关系资料。旧绑定数据不查询新的线索联系表。

跟进资格在同一事务重查主线索、有效联系点、销售跟进允许依据和地址拒绝，再保存线索、原版本、收据及审计。数据版本 `0.1.21` 增量见 [022-lead-contact-points.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/022-lead-contact-points.sql)，前 21 条 SQL 字节保持。Core/API/Admin 类型、AntD lint、同源路由与真实 PostgreSQL 连接内临时表冒烟通过；单连接授权夹具不代表完整 Auth、并发或页面验收。

## 线索转化

[转化页面](admin/lead-conversion.tsx)先确认主体类型，明确新建客户或关联本人同类型的有效客户，再选择企业联系人及可选商机。个人客户复用客户自身的自然人身份；企业联系人可明确新建身份、关联该客户的已有关系，API 还支持复用当前获权身份来源。新建线索可以直接转化，无须补造一次跟进。无效、归档、未分配或已转化线索不能转化。

[同源 HTTP](src/lead-conversion-http.ts) → [转化服务](src/lead-conversion-service.ts) → [原事务参加者](src/lead-conversion-postgres.ts)复用客户、联系人、商机、联系点和客户待办的原用例。预览只保存方案，五分钟内提交仍须重核原线索、目标修订、关系、有效来源、销售流程及当前权限；创建资格由对应领域逐项核定。消费预览、各对象、原线索版本、唯一转化映射、收据及审计一起提交，失败全部回滚。相同操作返回原映射，同一线索不会二次建出客户。

每次显式选择至多 50 个原联系点及目标关系。无法确认同一联系对象的允许依据保持未知；当前地址拒绝阻止继承允许，明确拒绝保留并优先于目标已有允许，新建停用点保持停用。映射保留原点及修订、原证据来源，未选项留在线索。原下次联系日期可保留，也可明确按原时间建立本人客户待办。历史继续按原线索授权查看，目标关系不自动获得历史。活动与附件须在本次预览中明确选择，历史管理归属另经专门命令交接，见下文。

数据版本 `0.1.22` 增量见 [023-lead-conversions.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/023-lead-conversions.sql)，前 22 条 SQL 保持。0.1.25 的 Core/API/Admin 类型、AntD lint、108 条同源 HTTP/OpenAPI/Nest 路由、公共结构解释和独占 来源版本临时表原子冒烟通过。真实 Auth、多连接并发、浏览器和新版本标准安装尚未验。

## 线索活动、附件与待办

线索详情提供[手工活动](admin/manual-activities.tsx)、[线索附件](admin/lead-attachments.tsx)和[线索待办](admin/customer-tasks.tsx)入口。活动仍按已发生事实、原版本和原收据记录；附件消费原公共文件会话及 CRM 字节释放前授权。线索处于无效、归档或已转化状态时，不接受普通新活动、改期或附件写入，原记录沿当前本人范围读取。租户线索读取权不开放其他人的这些记录。

待办的[同源合同](src/lead-task-contracts.ts) → [服务](src/lead-task-service.ts) → [原线索事务仓储](src/lead-task-postgres.ts)保留独立主关联、修订、排期、处置原因与审计。转化须完整列出当前全部未完待办，逐项选择原线索保留、转交客户、转交本次新建商机、实际完成或取消。目标待办复用对应原用例，保留原截止与提醒时间；源版本、最小映射、原收据及审计一起提交或回滚。已转化线索仅能完成或取消与原转化匹配的保留待办。仅保留不改变排期修订，已有提醒继续沿原编号展示，不重复生成。

线索标无效、分配、退公海及恢复在[原服务](src/lead-service.ts)中处理完整未完待办方案。[页面](admin/leads.tsx)按当前本人范围读取全部待办，逐项选择保留、转派、实际完成或取消并填写依据；遗漏、重复、旧修订均拒绝。保留须仍为原负责人，退公海不能留下未完待办；转派接收人额外核待办读取/处理权限及 CRM 成员资格，提交前再次复验。线索、待办、原版本、确定性的子操作编号和审计同事务；原操作成功后，即使负责人已经变化，原操作者仍可按原键核最小收据。空方案保持升级前的请求指纹。

转派只变处理人和业务修订，原截止、提醒时间与排期修订保留；旧接收人不再读取详情，新接收人按原排期补提醒。线索租户读权不授予待办处置依据：线索历史仅对当前负责人且具备待办读权返回方案，其他获权读者只见线索流转。数据候选 `0.1.24` 标识新增版本 JSON，不增加 DDL；全部 24 条迁移保留原字节与摘要，其中待办表来自 [024-lead-tasks.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/024-lead-tasks.sql)。写入新处置记录后，旧版不认识新增动作与字段，不能仅替换旧代码回退，须按原部署流程核定数据与代码配对。

同仓类型、同源接口和单连接 来源版本临时表事务冒烟通过，身份/审计参加者为明确夹具；未替代完整 Auth、外键、多连接、浏览器或新版本安装验收。历史不会因转化自动扩大可见范围，记录交接只包含明确选定的原记录。

### 转化中的活动与附件交接

[转化页面](admin/lead-conversion.tsx)可各选至多50条当前获权的活动和附件，填写交接依据并核预览。未选项留在原线索；选中活动仅交接当前修订快照，附件须另选。交接须当前原负责人、显式 `crm:lead:handoff-records`、活动读权及目标客户维护权；附件还须原附件下载权。相同名称或附件所属活动不能代替逐条确认。

[记录合同](src/lead-record-contracts.ts)与[转化参加者](src/lead-conversion-postgres.ts)保存原活动版本、文件冻结摘要、来源主关联、客户、转化ID及依据。记录交接引用与客户/联系人/可选商机、待办去向、原结果、收据和审计同事务；修订或权限变化整笔回滚，原操作键不重复交接。活动和公共文件的原绑定不改写。

[客户交接记录页](admin/lead-record-history.tsx)经当前本人客户及活动/附件权限读取明确选中的快照，时间线也只投影这些活动。接收人不需要借用源线索访问权，其他源记录仍不可读。附件仍通过原公共存储取得冻结字节，在释放前再次核当前客户、权限、交接引用及文件依据，不返回签名URL。失去客户归属或文件权限后，旧入口失效。

[026-lead-record-handoffs.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/026-lead-record-handoffs.sql)新增不可变交接引用，对应数据 `0.1.27`；前25条SQL和身份不变。新交接入口在该数据版本以前不可用；升级前未消费的转化预览须重新生成，已经确认的原操作继续核原结果。交接引用参与移除阻断；文件回收调度和真实提供者验收仍待原附件任务，不能将引用删除或活动交接视为字节复制成功。当前已做类型、合同及临时表事务/时间线冒烟，未做真实文件存储、持久迁移、安装或浏览器验收。

### 已转化线索纠错说明

已转化线索详情可追加说明及核定依据，须当前本人历史管理归属、线索读权和显式 `crm:lead:correct`。专门 [纠错入口](src/lead-service.ts)只追加版本、原收据和审计，并递增修订；[仓储](src/lead-postgres.ts)核定原转化结果及关联，不改变原线索业务事实或客户、联系人、商机映射。目标资料仍经目标对象原权限维护。归档、未转化、原转化结果不一致或修订变化时拒绝；提交前撤权使整笔回滚。

页面沿底座公共 Form、SaveButton、ConfirmAction 与未保存提示；未知结果只按原操作键核对，不保存纠错正文到浏览器日志。数据候选 `0.1.25` 用于新动作及版本 JSON 的读取门禁，原 24 条 SQL 不变。旧代码不认识新增历史动作，回退须按原部署流程核定代码与数据配对。本片已做类型、同源接口、组件检查和临时表事务冒烟，尚未完成真实宿主/浏览器验收。

### 已转化线索历史管理归属

已转化线索由原负责人开始管理历史，随后可经显式 `crm:lead:handoff-history` 交给当前有效 CRM 成员；接收人须有线索读权与显式纠错权限。候选查询、提交及提交前复权都核当前资格。详情显示原销售负责人和历史管理人，交接前明确确认接收人、原因和范围。新管理人可从本人列表进入线索资料、流转历史和转化映射；纠错和继续交接仍核各自权限。

历史管理单独保存，不改原销售负责人、客户归属或转化结果。活动、附件、联系点和待办仍核原对象权限；线索历史的待办方案仍只投影给具备待办读权的原负责人。交出者仅凭旧交接关系不能继续纠错或再次交接；原操作收据保留最小核对能力。再次交接使前任失去该管理关系授予的读取，其他独立权限仍单独核定。

[025-lead-history-owners.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/025-lead-history-owners.sql)新增可空历史管理列及租户内索引，旧行不改写，前24条SQL保持原摘要。源码0.1.29的线索业务须先完成数据0.1.26前进迁移；直接读取旧操作账的入口仍可按原最低版本核结果。写入新历史字段后不能直接回退到旧代码。迁移只在临时表验证，本候选未执行持久迁移、安装或浏览器验收。

## 客户资料共享

具备公共租户管理资格及 `crm:access:manage` 的 CRM 成员可在“客户共享”授予或撤回基础资料读取。可授范围来自本人负责的客户，或持有明确 `crm:customer:read-tenant` 且公共数据范围为 `all` 时的本租户客户。受邀成员仍须当前可用、已分配 CRM 并持有客户读取权限。

列表、数量和详情使用同一授权条件。撤回和成员重新分配可使旧共享失效。共享只覆盖客户基础资料，编辑、企业联系人、联系方式、活动和附件继续由自身权限和关系决定。授权与原收据、审计同事务。此版本采用显式成员共享，团队映射继续后置；负责人转交使用下文的专门交接命令。迁移见 [008-customer-access.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/008-customer-access.sql)。

## 销售流程版本

在“CRM 设置 → 销售流程版本”调整开放阶段的名称、顺序、默认概率和进入条件，填写原因后发布新版本。当前支持预计金额和预计成交日期两种进入条件。旧版本完整保留，页面可读版本内容及发布记录。

发布基于打开编辑时的配置修订。版本定义、发布记录、当前版本、原收据和审计同事务提交。发布应答未知时沿原操作编号查询。新建商机采用当前版本，在途商机继续使用原版本。迁移见 [009-pipeline-publications.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/009-pipeline-publications.sql)。

## 客户商机

从本人负责的客户详情进入“商机”，可直接建档、修改预计成交日期和获权销售字段、查看并调整阶段。建档与推进核验该版本的阶段条件，跨阶段跳转或回退另需权限和原因。新阶段默认采用该阶段的概率，手动覆盖需权限和原因。预计金额使用最多两位小数的十进制字符串并附币种，未填与零额分别保存。

列表和详情按租户、当前客户及商机负责人核权。金额、概率与覆盖原因按字段授权返回。当前状态、阶段轨迹、原操作及审计同事务保存。已发布流程不会改变在途状态。迁移见 [010-opportunities.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/010-opportunities.sql)。

关闭商机时选赢单或失单。赢单填写成交金额、币种和文字依据，零额须说明原因。失单填写原因，可补竞争对手或备注。保存后冻结关闭时的预计值、阶段、负责人、结果及记录时间。日期按租户本地日期核对，新建记录另外保存建档时的本地日期。0.1.9 的历史记录在关闭时用当前租户时区换算原建档时间。

持重开权限的成员可引用当前关闭结果重开，选择当前流程的开放阶段并说明纠正误关闭或恢复原购买计划。重开保留历史快照及预计值，默认采用目标阶段概率。关闭快照的金额继续按字段授权返回。迁移见 [011-opportunity-close-results.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/011-opportunity-close-results.sql)。

持有 `crm:opportunity:migrate` 的成员可逐笔迁移仍开放的旧版本商机。先选择当前发布版本的目标阶段，查看原阶段、进入条件缺项和获权概率变化。预览单独保存一份指纹，调整目标或刷新预览会替换它。提交按预览锁定的原版本、阶段及修订核对，在持有当前流程配置锁时再验证目标版本与条件。同一事务消耗该预览、写入新的阶段进入时间、阶段历史和原收据。失败保留原商机，同键可核对原结果。迁移后采用目标阶段默认概率，原预计金额与历史不改写。新增列见 [012-opportunity-migration-preview.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/012-opportunity-migration-preview.sql)。

商机可关联企业客户下的联系人或个人客户本人，登记参与角色及选中的关系联系点。读取仍同时核商机、客户、联系人和联系点权限。结束联系人关系或停用联系点后，后台保留关联并停止显示对应联系值。更新沿商机修订和原操作执行，关闭后的参与信息只读。联系点关联用于定位关系，实际联系仍须按渠道和用途查询当前联系依据。数据表见 [013-opportunity-stakeholders.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/013-opportunity-stakeholders.sql)。

“商机”菜单提供本人开放商机列表和按版本分组的阶段看板。看板只展示本人负责的有效客户及获权销售字段，按版本和商机编号分页。历史版本有开放商机时可切换。卡片拖动带入目标阶段和原修订，原商机工作页确认后调用同一阶段命令及原操作核对。也可打开任意卡片，通过“调整阶段”操作。看板查询索引见 [014-opportunity-board-index.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/014-opportunity-board-index.sql)。

商机可创建和处理本人待办。关单表单展示当前未完待办，并逐项选择保留、完成或取消。完成和取消需要说明，处置目标按原任务修订复核。关闭、任务更新、处置结果、附件依据和原收据同事务。保留项仍为未完状态，重开不更改历史任务。已关闭商机仍可新建及处理待办。见 [016-opportunity-tasks.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/016-opportunity-tasks.sql)。

## 手工活动

客户和商机详情进入“活动记录”，登记电话、会议或沟通，查看历史并按当前修订修正摘要或撤销。参与者只表达发生事实。首次登记时间由服务端产生，摘要修正与撤销保留原发生时间、原版本及原因；关闭后的商机可以继续跟进，销售结果保持原快照。归档客户下的活动只读，历史查询须明确包含归档范围。

[同源合同与 HTTP](src/manual-activity-http.ts) → [活动服务](src/manual-activity-service.ts) → [PostgreSQL 适配](src/manual-activity-postgres.ts)由独立宿主装配，[后台页面](admin/manual-activities.tsx)消费同一合同。活动按一个主关联核当前客户和商机负责人，不从历史记录人取得访问权，也不因客户基础资料共享而开放活动。

登记、修正或撤销前持久保存原操作编号，应答未知时从同一对象入口核对。确认的收据和当前活动分别读取。活动、版本、原收据与审计同事务提交，释放或提交前重新检查当前主体。数据版本 `0.1.16` 增量见 [017-manual-activities.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/017-manual-activities.sql)。

## 客户待办

客户详情的“待办”入口提供下一步行动、截止时间、完成与取消，以及修改和改期。处理人由服务端设为当前有效成员；创建需要独立的创建与处理权限，修改和改期需要更新权限。列表按截止时间和编号稳定分页，页面依据服务端读取时点显示逾期。每个客户最多保留 100 个未完待办。

[销售助手原任务](admin/renewal-task-record.tsx)按本人创建操作号分别读取原收据和[当前待办](src/customer-task-service.ts)。当前版本读取要求 CRM 业务准入、本人客户和待办读取权，核实最新修订后展示改期、完成或取消结果。客户合并后沿原映射定位获权主档，创建收据保留原客户编号。权限变化或版本缺失时单独保留可核实的原收据。

[同源合同与 HTTP](src/customer-task-http.ts) → [待办服务](src/customer-task-service.ts) → [PostgreSQL 适配](src/customer-task-postgres.ts)由独立宿主装配，[后台页面](admin/customer-tasks.tsx)消费同一合同。访问仍核当前客户主关联、成员和对象权限，基础资料共享不开放待办。客户归档后禁止写入，历史读取须显式选择归档范围。

修改保留当时的标题、截止时间、处理结果、记录人和原因。业务、版本、原操作收据与审计同事务提交；应答未知时只核原操作。安排客户或商机的存量跟进不占用新业务准入。数据版本 `0.1.17` 增量见 [018-customer-tasks.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/018-customer-tasks.sql)。

## 持久站内提醒

“我的待办”和公共“我的工作”的 CRM 本人待办来源，直接读取原客户及商机未完任务，不依赖提醒执行器或提醒是否到期。入口为 `POST /api/cores/crm/tasks/mine/query`，沿当前 CRM 成员、`customer:read`、`task:read` 与原负责人范围；商机还须 `opportunity:read`，客户交接后只按原有效保留投影读取。基础客户共享不授予待办访问权。原任务读口要求可读数据版本至少 `0.1.17`；持久提醒读口仍要求 `0.1.18`，不因聚合待办而变更绑定或放宽提醒门槛。

两类任务按截止时间、类型、主对象及任务编号共同分页，每页最多 50 条，使用返回的 `next` 作为下一次 `after`。每页重新核当前权限和原任务，返回最小摘要；查看进入原客户待办或商机页面，处置仍由原命令、修订及收据负责。聚合不保存第二份任务，不读取已完成或已取消任务，也不包含跨 Core 服务跟进待办。

客户和商机待办按 CRM 配置时区输入截止时间与可选提醒时间，省略提醒时间时使用截止时间。独立 CRM 宿主可显式启用提醒执行器。候选任务在生成事务内核对当前接收人、客户或商机、成员资格、部署准入和原绑定。排期修订与接收人共同决定唯一生成键。改期失效旧排期，完成和取消停止生成，已生成的当前排期提醒保留为已处理。

提醒列表仅展示当前获权的本人待办，已读按原编号持久记录。宿主未启用执行器时，列表显示生成状态。实现见[提醒事务](src/task-reminder-postgres.ts)、[同源路由](src/task-reminder-http.ts)和[提醒页面](admin/task-reminders.tsx)。数据版本 `0.1.18` 增量见 [019-task-reminders.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/019-task-reminders.sql)，保留前 18 条迁移。

原提醒页同时登记公共工作台通知入口，沿同一页面权限及 `0.1.18` 可读门槛。旧 `0.1.17` 绑定仍可读本人待办，但提醒入口明确提示需升级；工作台不会改写绑定、触发提醒生成或把未就绪当作零条通知。

## 客户与待办交接

客户详情的“客户与跟进交接”先列出该客户、全部商机和未完待办。逐项选择交接后的负责人及待办保留、转交、实际完成或取消，填写原因后取得预览。提交重新核定对象修订、关系与联系点、接收人的当前成员资格和必要权限，原子消耗预览。客户、商机、待办、限定关系投影、原收据和审计同事务提交，失败全部回滚。已发生的活动保留原作者和发生时间，按当前主关联授权读取。

客户和商机转交分别需要显式 `crm:customer:transfer`、`crm:opportunity:transfer`。管理非本人对象还需公共 `dataScope=all`、显式 `crm:customer:read-tenant` 和 `crm:opportunity:transfer-tenant`，基础资料读取或共享不能代替交接资格。接收人候选只返回获权范围内的最小成员信息，提交再次核资格。

保留原商机负责人时，仅授该商机使用的客户名称、已选业务联系人及指定联系点。投影绑定当前客户和商机负责人、成员分配修订及关系修订；修订或资格变化后停止释放旧联系值。普通客户、联系人和联系点入口不因此扩大范围，保留商机也不能用于新建他人客户商机。关闭商机可交接管理归属，关闭快照与历史成交依据保持。待办保留必须在交接后仍可合法办理，否则需转交、完成或取消。原服务跟进待办须通过其获权来源处理，不自动转交跨 Core 服务权限。

[同源交接路由](src/customer-handoff-http.ts) → [交接服务](src/customer-handoff-service.ts) → [事务与原收据](src/customer-handoff-postgres.ts)，由[后台交接页](admin/customer-handoff.tsx)消费。派发前只保存原操作编号，未知结果沿本人原收据核对，成功后失去客户读权也不换键重做。数据版本候选 `0.1.19` 增量见 [020-customer-handoffs.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/020-customer-handoffs.sql)。保留前 19 条 SQL 字节；升级须先核原账并按正式部署流程前进，不能用旧应用直接读取新结构或重写迁移账回退。

当前已通过 Core/API/Admin 类型检查及独占演示 PostgreSQL 的连接内临时表冒烟，覆盖原子回滚、接收人撤权、原键恢复、限定联系投影、关闭快照、提醒接收和成员修订失效。测试身份与审计为参加者，尚未完成新版本标准安装、真实 Auth 宿主联验及浏览器验收。

## 客户综合时间线

本人客户详情可按记录类型与日期查看活动和待办的变更、商机阶段、关闭及重开。已接入来源权威的宿主还可展示当前获权的服务协作记录。时间线沿当前客户、商机、待办接收人及原服务范围读取，仅返回获权摘要，金额、概率与文件沿各自详情授权。分页按原观察时间和稳定游标读取，下一页只基于可见记录生成。

[同源 HTTP 合同](src/customer-history-http.ts) → [只读服务](src/customer-history-service.ts) → [PostgreSQL 原事实查询](src/customer-history-postgres.ts)，由[独立宿主适配](src/platform-host.ts)提供当前授权，[后台入口](admin/customer-history.tsx)消费同一合同。查询使用既有数据版本 `0.1.17` 的表。

## 受权查重

[查重页面](admin/duplicates.tsx)填写名称、主体类型及可选邮箱/电话，读取当前可见的客户与线索候选。[同源合同](src/duplicate-http.ts) → [查重服务](src/duplicate-service.ts) → [SQL读取](src/duplicate-postgres.ts)不会创建、关联或合并记录。名称仅统一空白与大小写，邮箱和含国家/地区代码的电话复用原联系点规范化；不删企业名称词、不按相同地址认定同一主体，也不继承联系允许。

查询需要 `crm:data:deduplicate`，另核各域当前读权。[授权装配](src/duplicate-platform.ts)复用原客户和线索权威；基础资料可按原显式共享/租户权限显示名称候选，联系方式匹配仍只使用本人可读的有效点，企业联系关系另需联系人读权。原销售负责人和已转化历史管理负责人对联系点的范围保持区分。响应列明本次可用范围，不返回联系方式正文、隐藏对象计数或其他租户资料；当前无候选不证明不可读范围没有重复。

候选包含当前可读的归档记录，类型未核明时只作提示；同名企业和个人不自动合并。SQL先过滤资格再按记录类型/ID分页，游标绑定条件与当前范围，释放前复权。页面输入变化和失败隐藏旧结果，动作/表单/表格继续消费底座原适配。查重不直接合并，也不隐式upsert；客户详情可进入下文的合并引用预览。登记标识字段仍待后继能力。

0.1.31的类型、组件、同源合同和独占来源版本临时表冒烟通过，数据仍为 `0.1.27`，26条原SQL及迁移身份保持。没有执行持久迁移、替换运行包或检查浏览器；完整Auth、多连接和页面验收仍须原门槛。

## CSV 批次与冻结预览

[导入合同](src/import-contracts.ts)、[原用例](src/import-runtime.ts)和[批次页面](admin/imports.tsx)先保存本人批次，再通过公共文件应用上传并一次冻结 CSV。`crm:data:import` 不授予客户、线索或联系人领域权限；预览和行正文继续使用当前领域资格，其他负责人的批次不可读。当前创建固定为本人负责人，其他负责人须通过原分配用例处理。

UTF-8 CSV 上限为 1MB、500 个数据行、32 列，支持 BOM、引号和引号内换行。模板/映射版本、原文件摘要、行键、规范化意图指纹及原操作号固定，非空未映射列明确拒绝。支持线索、企业/个人客户创建意图、正式客户引用和企业联系人关系；名称不会自动关联，同一 `personKey` 只有一个声明，首个联系人及其企业父行是后继关系的明确依赖。预览不创建客户或 Person，不接受同意证明和历史审计。

[新迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/027-import-batches.sql)增加五张批次/源/预览/行/原收据表，数据版本前进到 `0.1.28`，前 26 条 SQL 字节和迁移身份保持不变。换源清除当前预览指针，保留旧源和旧预览。外部字节读取不持业务锁，回来核原文件、配置、批次修订和当前主体后才保存预览；原键回读先于存储读取。

### 逐行执行与恢复

[执行服务](src/import-execution-service.ts)保存原预览的委托和行占用，复用[原领域参加者](src/import-execution-platform.ts)中的 Customer、Contact、Lead 用例。行创建、原领域收据、行结果及审计同事务；企业父行和 Person 声明确认成功后才执行依赖关系。Person ID 只用于服务端关联，返回映射仍按当前对象归属及领域读权投影，转交后隐藏旧结果正文。

[028前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/028-import-execution.sql)增加执行、行结果、控制和尝试四表，扩展批次状态与公共成员ID长度；数据版本为 `0.1.29`，前27条SQL及迁移身份不变。提交后锁定原源和预览，旧预览计数仍表示校验事实，执行计数来自独立行结果。`0.1.32`没有执行状态读取实现，已有执行事实时不能仅切换旧包作为数据回退。

只有实际文件配置、兼容绑定数据及显式装配的 worker 同时可用时才返回 `executionAvailable=true`。单CRM宿主通过[原组合](../../apps/crm-api/src/assembly.ts)和[导入worker](../../apps/crm-api/src/import-worker.ts)选装；默认关闭。提交、继续和每行派发核原冻结字节，外部读取不持业务锁，返回后再核文件配置、当前成员/权限、绑定与引用修订。运行不签发operator会话，不借集成管理权或管理员身份。

取消只停止未派发行，已提交记录保留；处理中和unknown只核原行键。占用等待期仅决定何时核对，不证明未提交。恢复读取原领域账并在原行锁内撤销旧占用，确定未提交后仍须人工明确继续；取消、失权、Core停用或源不可用导致的停止不会在条件恢复后自动续跑。worker关闭或文件不可用时，原控制收据、取消和核对仍由已装配执行参加者办理。客户端引用只保留原操作号，未知结果不换键重派。

### 拒绝行修正与结果报告

[修订服务](src/import-revision-service.ts)只为确定拒绝或依赖未满足且确定未提交的行追加已核定意图。原文件、预览、根行键、原操作号及原指纹保留；新行键、父修订和新领域操作号存入[不可变修订账](src/import-revision-postgres.ts)。无执行实例的已校验批次也能修正，不必先提交全部拒绝的预览。处理中或unknown须先核原操作并撤销旧占用，已提交行禁止修正。普通执行状态写入不能换修订指针。

修正不创建业务对象，已有执行保持停止；用户明确提交或继续后才执行新意图。引用父行保存当时操作号与指纹，父行修正后原联系人行不会自动改绑，须独立确认关联修订。正式客户引用只读当前本人原对象并固定修订，不隐式更新或新建。无效或当前无权的原正文不回填修正表单。

[结果报告](admin/imports.tsx)列示原预览计数、当前全批次计数、状态筛选、原行和有效修订、当前获权结果及修订历史。翻页核同一批次修订，变化后重新读取；对象转交或领域失权后隐藏名称、依赖、结果和修正原因。报告及修正准备不依赖文件运输或worker启用，实际派发仍要求原文件和worker可用。此报告是获权查询，业务CSV文件沿下节的独立导出入口处理。

[029前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/029-import-row-revisions.sql)增加原行修订表，数据版本为 `0.1.30`，前28条SQL字节与身份不改。已有修订事实时，旧包不认识修订指针及停止原因，不能只换旧包作为数据回退。Core/API/Admin类型、公共组件、同源接口和来源版本数据库单连接临时表冒烟通过；可选双Core宿主仍未装配导入运行时。完整Auth、真实提供者、外键、多连接、进程重启、浏览器、安装与发行仍未验，不能把功能实现当作完整CSV验收。

## 受权 CSV 导出

[导出合同](src/export-contracts.ts) → [原对象查询](src/export-source-postgres.ts) → [任务与原请求](src/export-service.ts) → [公共文件组合](src/export-runtime.ts) → [后台](admin/exports.tsx)。数据至少为 `0.1.31`，由[030前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/030-export-jobs.sql)保存导出任务和原请求账，前29条SQL及迁移身份保持不变。CSV正文不存任务表，也不保存到浏览器操作账。

导出须显式 `crm:data:export`，再与当前线索/客户/联系人/商机读取权取交集；通配权限不能替代导出资格。联系人仅导出本人企业关系及允许读取的联系点，商机金额/币种和概率另核原显式字段权限。客户沿原本人、基础共享或租户资料谓词，不因导出获得新的关系读权。

准备锁定完整查询、字段、观察时间、实际来源及父关系/联系点的修订、授权指纹、CSV摘要和长度。上限为500行、20MB、1小时；超过完整结果上限整体拒绝，不将当前页或部分字段包装成完整文件。CSV使用UTF-8 BOM和统一引号转义，公式前缀按文本保护；未知金额为空，币种独立列出，不汇总或换汇。

明确生成时重读原查询和来源修订，变化则重新准备，不覆盖旧文件。CRM在原上传前保存派发围栏，文件键固定为 `crm-export:<原任务ID>`。未派发可明确继续并使旧执行失效；已派发或结果未知只完成/核对原公共文件，不重派原上传或另建会话。公共冻结仍按同一原文件的冻结目标办理。`generation_requested`仅证明请求已保存，`ready`才表示文件真实激活与CRM绑定已经在同一事务完成。

下载只复核原文件实际覆盖对象，不把后来出现的新记录加入旧文件。对象或父关系转交、联系字段撤权、文件/配置摘要变化及过期都会阻止释放；字节在外部读取后再次核权限、长度、摘要和当前覆盖对象。JSON内容与二进制下载共用同一释放入口，不返回存储签名URL、不支持Range，响应为private/no-store。生成、原文件核对和下载共享每个运行实例最多2个并发处理的位置。

`/cores/crm/exports`提供本人任务、准备、原请求核对、明确生成/停止、原文件核对及下载；四类业务入口可保存当前筛选下的完整查询。页面沿底座Form/Table/RecordDetailLayout、SaveButton/ConfirmAction/ActionButton和原请求客户端，不另建壳或UI规范。单CRM宿主复用原公共文件参加者显式装配；未配置真实存储时新文件不可用，可选双Core宿主尚未装配导出运行时。当前类型、组件、同源接口与单连接来源版本临时表/内存运输冒烟通过；真实Auth/提供者、外键、多连接、重启、浏览器、新候选安装及发行未验。

## 本人客户合并预览

[合同](src/customer-merge-contracts.ts) → [服务](src/customer-merge-service.ts) → [原引用观察](src/customer-merge-postgres.ts)及[引用提交](src/customer-merge-commit-postgres.ts)，由[当前授权](src/customer-merge-platform.ts)和原宿主事务装配。预览至少要求数据 `0.1.32`；实际合并至少要求 `0.1.33`、明确客户修改权、引用写权及原在途上传观察。缺少当前资格或宿主参加者时 `commitAvailable=false`。准备、读取、确认合并和两类原收据共用同源HTTP/Nest/OpenAPI。

两条记录须当前本人负责，专门 `crm:data:merge` 必须显式授予。预览按稳定ID顺序锁定客户及Party，保存客户修订、主体观察、字段冲突、当前授权和引用摘要。联系人、联系点、商机、活动、待办、附件及原线索转化/交接只列获权标识和修订，不返回引用正文或金额。不可读引用、其他自然人关系、联系人碰撞、共享/投影扩张、服务来源和未完成的客户上传分别阻断；超过500条获权引用整体拒绝。预览30分钟有效；过期、失权或变化隐藏旧正文。

确认合并须分别选择名称、来源、经营阶段、地区、行业和标签去向，并确认同一主体。联系人保留旧复合外键锚点，在主客户建立同Person的当前关系；联系点、商机、活动和待办只迁当前关联。相同联系点采用严格限制：拒绝优先，未知不继承允许，已停用点不复活。待办保持原排期与提醒键，合并不会制造新的到期提醒。[032前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/032-customer-merge-results.sql)保存不可变合并结果、字段与引用前后证据、客户/Party及联系点映射；前31条SQL及迁移身份不改。

[旧标识定位](src/customer-merge-location.ts)核原合并证明并限制深度，最终主客户重新核当前权限；旧客户禁止新业务，不自动重定向业务写入。原收据、成交快照、转化/交接、活动与待办历史以及公共文件businessId保持原文。原上传人可以经公开文件回执接点核对已激活附件，旧客户的新上传仍拒绝。误合并不提供一键拆分。原合并键只回原结果，异内容或为同预览替换键拒绝；全部当前引用、映射、结果和审计在同一事务完成，提交前复验。

[页面](admin/customer-merge.tsx)从本人客户详情进入，沿底座Form/Table、SaveButton、ConfirmAction、原请求账及会话生命周期搜选主客户、核字段/联系限制并确认。两类请求分别保留原操作号，unknown只核原结果。类型、组件、同源接口与独占来源版本临时表必要冒烟通过；身份/审计为明确夹具，临时表重复引用使用同列副本。完整Auth、真实外键、并发、浏览器和新候选安装未验。

## 客户与线索归档恢复

[客户合同](src/customer-archive-contracts.ts) → [服务](src/customer-archive-service.ts) → [事务适配](src/customer-archive-postgres.ts)使用显式 `crm:customer:archive`、`unarchive` 和原修订；线索沿[原领域服务](src/lead-service.ts)与对应显式权限办理。通配权限不替代专门动作。租户治理另须 `all`、显式本域 `read-tenant` 与 `archive-tenant`，基础资料共享不授予归档权。数据至少为 `0.1.34`，客户事件由[033前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/033-record-archives.sql)追加保存，线索复用原版本及收据。

[依赖观察](src/record-archive-dependencies.ts)在原父对象事务内检查所有负责人的开放商机、未完客户/商机/服务待办、有效转化和合并预览、处理中或未知导入结果，以及客户、商机、线索和关联活动的在途上传。未知导入通过原领域操作收据定位，不能因目标ID未写回行结果就忽略。宿主提供公共文件表的最小主关联观察，缺少参加者或超过500条无法完整核定时拒绝归档；不取消其他人的任务或替未知操作推断结果。

归档保留原ID、经营阶段、线索状态和转化映射，不删除历史或关闭商机。客户恢复重新核定原负责人；未转化线索可明确选择有效负责人，改变归属另需分配权。已转化线索由当前历史管理人办理，恢复不改变原销售负责人。已并入客户不能恢复。原客户、成交快照、活动、文件及操作历史保留，提交前操作者和恢复接收资格再次校验，失败全部回滚。

[客户归档页](admin/customer-archive.tsx)及[线索详情](admin/leads.tsx)沿底座详情、Form、ConfirmAction、原请求与操作账办理；回车不绕过确认，unknown只核原号。普通列表隐藏归档对象，可显式读取历史；归档客户的商机、活动和待办不接受新的业务写入。客户综合时间线显示最小归档事件并保持原 `asOf` 边界。

单CRM宿主已装配在途上传观察；可选双Core宿主未装配时归档保持不可用。类型、组件、同源路由及独占来源版本临时表必要冒烟通过；完整Auth、外键、多连接、真实文件、浏览器与新候选安装未验。

## 新客户首次自动跟进

[事件贡献](src/events.ts)与[自动化参加者](src/automation.ts)复用底座正式 `/events`、`/automation`：手工创建、CSV导入和线索转化中新建客户，都在原创建事务交接最小 `customer.created` 事实。既有客户不补发事件。每名负责人维护一个[首次跟进模板](src/automation-rule-service.ts)，草稿、不可变发布版本和队列由原公共实现保存；CRM只保存本人映射、原配置收据和每客户一次的业务凭据。

模板只支持待办标题与创建后1～720小时跟进。发布人必须具原 `system:integration:manage`、显式 `crm:automation:read/publish/run` 和当前客户/待办执行权；读写草稿分别核本人read/manage，不取得后台执行权。实际动作重新核当前成员、绑定、原发布委托和本人客户，并调用原客户待办服务。已有未完待办或未撤销活动时跳过，同一客户的事件重放或新规则版本不会再建首次待办。已派发未知只按原actionKey和领域收据核对，缺结果继续unknown。

数据至少为 `0.1.35`；[034迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/034-first-followup-automation.sql)增加本域模板、配置收据和业务凭据，前33条原SQL不变。[API宿主](../../apps/crm-api/README.md)自 `0.1.41` 统一登记所选事件、动作及原来源权威，并由生命周期显式选装同一个公共Worker。单CRM使用 `CRM_AUTOMATION_WORKER_ENABLED=true`；可选双Core已合并服务协作和本模板，通过宿主参数启用，均缺省关闭。公共队列不按Core拆分，未提供原权威的组合拒绝。来源版本数据库临时表与公共Worker已验证自动建立待办，以及重建Runtime后按原键读取且不重复派发；操作系统重启、常驻部署、完整多Core、真实通道或完整自动维护仍待验收。

[自动跟进页](admin/automation.tsx)位于 `/cores/crm/automation`，沿底座Form、SaveButton、ActionButton、ConfirmAction及原会话/操作账。可保存、预览和停用本人规则，后台未运行时明确提示并禁用发布；配置unknown只核原操作编号。没有新增CRM UI规范或外壳。候选页面与版本不代表运行环境已更新。

## 本人自动化执行记录与控制

[执行门面](src/automation-execution-service.ts)在当前本人客户、原模板映射和发布委托的交集内查询执行记录，按创建时间和原执行编号稳定分页，可筛选公共状态及归档客户。详情只投影当前客户名称、原规则版本、状态、原因、时间和派发次数；事件正文、任务结果与其他Core执行不由此接口释放。读取仍核当前自动化、客户和待办权限。

请求停止与请求核对另须显式 `crm:automation:control`，同事务调用底座原 `AutomationRulesApplication.cancel/reconcile`，保存控制收据和审计。未派发可取消；已派发保留 `cancel_requested` 与原结果核对，停止不证明已提交待办回滚。核对不增加尝试次数，不创建替代动作。同键异参拒绝，失应答只读取原控制收据，读取原收据不要求仍有控制或运行权。

[执行页](admin/automation-executions.tsx)贡献 `/cores/crm/automation/executions` 与详情路由，复用底座Table、RecordDetailLayout、RecordFacts及原异步确认动作。控制引用按租户、成员、Core和执行隔离，只存原操作号；失败或当前归属变化时不显示旧正文。执行视图至少需要数据 `0.1.36` 与[035迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/035-automation-execution-operations.sql)，原34条SQL不改。候选已取得类型、同源接口及单连接来源版本临时表验证，常驻worker仍关闭，完整Auth、并发、浏览器、真实通道及新候选安装仍待验收。

## 触达意图与逐次审核

[触达服务](src/outreach-service.ts)在本人客户或企业联系人关系内固定邮箱、联系证据修订、消息目的、正文和有效期。准备、批准与取消分别要求当前显式 `crm:outreach:*` 动作权及原关系读取权，通配管理权不代替这些触达权限。允许仍须来自本关系已核定的联系依据；其他客户或线索的地址级拒绝继续生效。联系点、客户或关系修订以及有效期变化后，旧内容不能批准。

意图、版本、原操作与审计同事务提交；相同原键回原结果，失应答只核原操作。批准或取消不能修改固定内容、收件人、来源及有效期。待审核和已批准意图会阻断客户归档及合并；取消后原内容仍可在最终客户的当前本人关系读权内核对。

至少需要数据 `0.1.37` 和[036迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/036-outreach-intents.sql)，前35条原SQL不变。[后台页面](admin/outreach.tsx)从联系方式入口提供准备、列表、详情、审核和原键核对，复用底座组件、会话与动作生命周期。批准只保存审核事实；派发另走下述当前授权、限制和通道。数据尚未提供派发记录或宿主未选装通道时，页面保持不可用，不用批准状态推导邮件已发。本候选未安装。

## 线索触达与审核

[线索触达服务](src/lead-outreach-service.ts)从当前本人线索和其联系点固定邮箱、目的、联系证据修订、正文与有效期，复用客户的意图、版本、操作和审计账。准备、批准、取消要求当前线索/联系点读权及显式触达动作权；通配或租户线索读取不授其他负责人触达。未核定身份、未知联系依据、无效/已转化/归档线索不可准备，地址级拒绝继续生效。资料、联系点或内容变化后旧批准失效；未处理意图阻止转交、无效、转化、归档和历史管理交接。

[同源接口](src/lead-outreach-http.ts)提供选项、列表、详情、准备、审核、取消及原操作核对。选择项使用 `GET /leads/:leadId/outreach-options`，与原意图 `GET /leads/:leadId/outreach/:intentId` 分开登记，避免公开政策重叠；[页面](admin/lead-outreach.tsx)从本人线索详情进入，沿底座既有表单、列表、详情和动作生命周期。浏览器仅保存原操作编号。[线索派发](#线索派发与共享频控)另核当前通道、资格和频控，准备或批准不表示邮件已发；[原邮件反馈](#线索原邮件反馈)另核受信服务和原运输关联，有限线索序列及真实渠道验收仍由后继切片完成。

需要数据 `0.2.0` 与[046前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/046-lead-outreach-intents.sql)，它为原意图表增加互斥的客户/线索主关联，前45条SQL及原客户JSON、收据保持。旧 `0.1.x` 读者的数据范围上界为 `0.2.0`，升级后的库不能直接换回旧包；回退须采用获准的数据恢复方案。本候选尚未安装，已做类型、同源合同、UI静态及独占来源版本临时表必要验证；身份/权益夹具、单连接和剥离外键不代替完整Auth、真实外键、多连接、外发、浏览器或发行验收。

## 线索派发与共享频控

[线索派发服务](src/lead-outreach-delivery-service.ts)核当前本人线索、显式发送权、原固定批准、联系依据修订、租户停发及CRM时区，复用客户同一[提交后运输流程](src/outreach-dispatch.ts)、[频控与结果账](src/outreach-dispatch-postgres.ts)及[SMTP适配](src/outreach-smtp.ts)。客户、联系人、线索及不同规则共用租户/地址/目的占用，未决围栏和unknown不会因跨日释放。短事务保存唯一围栏、原请求和审计，提交成功后才运输；账户或权限在提交前变化会回滚全部事实。

[同源接口](src/lead-outreach-delivery-http.ts)提供实际通道/频控选项、明确派发、原运输结果与最小收据。[意图详情](admin/lead-outreach.tsx)沿底座确认动作和原journal完成提交，unknown只读原键，切换账户或读取失败隐藏旧正文。SMTP受理与送达分开，取消不能承诺撤回邮件。原终态可继续线索交接，未决派发继续阻断；接收人不自动取得原发送人的意图正文。

线索派发至少需要数据 `0.3.0` 和[047前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/047-lead-outreach-delivery.sql)，它为原派发表增加互斥的线索关联。前46条SQL、客户原意图/派发及操作收据字节保持；旧 `0.2.x` 读者上界为 `0.3.0`，不能直接读取升级后的库或换旧包回退。当前 `0.7.0` 候选读范围为 `0.1.0≤version<0.8.0`；[线索原邮件反馈](#线索原邮件反馈)另需048迁移，[有限线索获客序列](#有限线索获客序列)另需050迁移。本候选未安装，实际SMTP及真实获客/维护闭环仍待完成；通道和持续Worker默认未选装，租户触达总停发。

## 触达模板与有界授权

[模板合同](src/outreach-template-contracts.ts)、[应用](src/outreach-template-service.ts)和[事务适配](src/outreach-template-postgres.ts)固定本人客户或企业联系人关系、一个已获权邮箱、联系证据修订、目的、模板变量、有效期和额度。新模板默认逐次审核；发布生成不可变的模板版本与授权依据，不修改草稿正文、不续期或重置额度。内容或关系变化后须创建新模板，旧授权不能新准备或派发。

模板的读取、创建、发布、撤回及使用各需显式 `crm:outreach-template:*` 权限。发布另核原 `system:integration:manage`；自动模式还须当前显式 `outreach:approve`、`outreach:send` 与 `outreach-template:use`。发布管理权不代替执行权，范围仍限原授权人的本人关系。撤回只记录原停止事实，已派发结果与历史继续保留。

仅支持当前获权的 `{{customerName}}` 和关系内 `{{contactName}}`，插值后重新校验正文与邮件标题。逐次模式进入原待审核意图；自动模式按原发布依据直接批准固定意图。两种模式共用[原意图账](src/outreach-postgres.ts)、[派发围栏与频控](src/outreach-delivery-postgres.ts)，不另外记发送账。原键只读原结果；已提交的意图总额度不因取消或确定未受理返还，原授权的滚动24小时派发额度与租户、地址/目的共享限制取交集，unknown不按跨日释放。

模板可由当前获权会话准备意图，或通过[有限持续触达](#有限持续触达)由原持久委托消费；[公共规则](#公共触达规则)已复用同一有限委托，Agent可信生产入口仍未装配。页面按实际宿主显示持续消费状态。现有派发入口在围栏前复核原授权、当前批准/使用权及联系资格，撤回或变化后拒绝新发送。需要数据 `0.1.39` 与[038迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/038-outreach-templates.sql)，前37条原迁移不变。[模板页面](admin/outreach-templates.tsx)复用底座表单、详情、动作和原操作引用。

本片已通过Core/API/Admin类型、同源合同与资产检查、AntD lint以及独占来源版本临时表必要验证；运输为明确夹具，不是实际SMTP、完整Auth/并发、浏览器、安装或发行验收。自动化获客、客户维护及CRM Agent继续按后继原任务交付。

## 线索模板与有界授权

[线索合同](src/lead-outreach-template-contracts.ts) → [服务](src/lead-outreach-template-service.ts) → [事务适配](src/lead-outreach-template-postgres.ts)，复用客户同一[模板版本、用途及收据账](src/outreach-template-ledger.ts)。模板限当前本人已核定线索和一个已允许联系的邮箱，仅支持 `{{leadName}}`；草稿、发布、撤回、期限及总额度沿原模板合同。发布后内容和额度不可改写，已发布授权须先撤回才能改变线索归属或销售状态。

逐次模式准备待审核意图；有界自动模式根据原发布依据批准 revision 1 的固定意图。使用及派发都重新核显式模板使用、批准、发送权限、原版本、当前关系/偏好、有效期、用途占用和共享频控。待核报告、回复、退订或撤回阻止旧内容继续；相同原键只读原结果，不返还已占用总额度或重发邮件。

[模板页面](admin/outreach-templates.tsx)分别登记客户/联系人和线索正文，沿底座表单、详情、保存和确认动作；选择项按各自同源HTTP方法读取。线索序列入口按当前绑定和实际Worker状态开放，缺通道或消费者时不可启动。数据 `0.5.0` 需要[049前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/049-lead-outreach-templates.sql)，仅扩展原模板表的互斥关联；前48 SQL及客户公开JSON和原收据保持。旧0.4.x读者上界为0.5.0，升级后不能直接换旧包回退。必要类型、公开路由注册、UI lint及单连接来源版本临时表已验证；完整Auth、真实外键、多连接、实际SMTP、浏览器、安装和发行仍未验。

## 有限线索获客序列

[线索合同](src/lead-outreach-run-contracts.ts)与[人类门面](src/lead-outreach-run-service.ts)为原已发布模板提供本人排期、列表/详情、暂停、明确新时间继续、停止及原结果核对。客户与线索共用原运行、步骤、版本、收据、额度和派发账，由一个[持续触达执行者](src/outreach-run-service.ts)及宿主原Worker消费。后台使用公共持久委托并重核当前成员、角色、准入、绑定和原关系；不借客户权限或Rental经营空间。

逐次审核保留同一已准备步骤，有界自动模式沿原固定发布依据；unknown只核原派发围栏，暂停/恢复不能换键重发。恢复须明确新时间及当前资格，不补发过期积压。手工沟通、受信回复、退订和原待核报告停止后继；待核状态保持 `feedback_pending`，正式关联后才记录确认的回复或拒绝。停止后的unknown仍保留原结果核对。未结束序列阻止线索归属、销售状态及转化，撤回模板不抹去原序列或步骤。

[共用页面正文](admin/outreach-runs.tsx)新增线索排期、列表及详情，沿底座组件、动作生命周期和原journal；页面只显示当前获权结果和实际Worker状态。[同源HTTP](src/lead-outreach-run-http.ts)提供八个入口，公共规则自动生产线索序列尚未接入，不能自造来源。数据至少 `0.6.0`，需[050前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/050-lead-outreach-runs.sql)；原49条SQL及客户运行JSON/收据保持，当前读范围上界为 `0.8.0`。旧0.5.x读者不能直接读取升级后的数据。必要类型、公开路由/结构核对、UI lint及单连接来源版本临时表已验证；真实来源/SMTP、完整Auth/外键/并发、浏览器、安装和发行仍未验。

## 有限持续触达

[有限委托服务](src/outreach-run-service.ts)消费一个原已发布模板及固定本人关系，明确安排1～20次、间隔24～720小时，全部时间在原授权期限内。逐次审核模式等待原意图批准；有界自动模式沿原发布授权准备并批准，随后调用同一个派发服务和共享频控。每步准备/派发键固定，重新创建服务实例仍读原运行与步骤，不产生第二个发送账。

人类建立排期须当前显式 `crm:outreach-run:schedule`、自动化运行与原关系/触达资格。后台沿公共受信委托和当前账号/角色锁重验原持久运行，不构造用户会话。Core准入、成员、绑定或触达控制修订变化阻止旧委托续跑；新客户手工沟通、关系变化、授权撤回和到期停止后继。领取租约只防竞争，过期不证明未发。

暂停和终止持久化，原手工派发入口也核原运行状态；明确继续只重排未来时间并保留原已准备意图，不补发过期积压。已跨派发围栏和unknown只核原结果，不能暂停后重发。停止发生在运输中仍保存通道真实受理与计数，保持停止且不执行后继；受理不表示送达。

至少需要数据 `0.1.40` 和[039迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/039-outreach-runs.sql)，前38条原SQL保持。单CRM宿主用 `CRM_OUTREACH_WORKER_ENABLED=true` 显式选装[有界Worker](../../apps/crm-api/src/outreach-worker.ts)，默认关闭；权限初始化后启动，关停排空在途再断库。模板和[委托页面](admin/outreach-runs.tsx)显示实际未选装/停止/运行状态，只消费底座表单、表格、详情与原动作生命周期。

当前支持获权人员明确建立排期，或由[公共规则](#公共触达规则)消费同一原委托。[受信邮件反馈](#受信邮件反馈)已接关联、去重和立即停发；Agent可信生产入口、真实SMTP/邮箱连接器、主动发现及完整自动客户维护仍须后继原任务。已做类型、同源合同、清单/SQL核对及单连接来源版本临时表必要验证；明确身份/运输夹具、剥离FK不替代完整Auth、多连接、操作系统重启、浏览器、新候选安装或发行验收。

## 公共触达规则

[规则门面](src/outreach-automation-service.ts)沿原获权会话，将一个已发布模板、本人客户或企业联系人关系和未来时点登记到公共 Automation。CRM只保存原映射、期间归属与最小操作收据，公共规则及版本、CRM映射和审计同事务提交。首次时点精确到分钟，唯一60秒窗口只建立一个有限委托，错过后不补积压。

[动作参加者](src/outreach-automation.ts)登记真实 outreach.schedule-template@1，在原公共执行事务核规则版本、原时点、actionKey、委托修订、固定模板与当前资格，再调用[同源委托提交](src/outreach-run-schedule.ts)。人类与公共规则按租户、联系关系、目的和原首次时点共用处理键，负责人、规则或模板不同不产生另一份该期间的处理归属。旧未登记处理键的委托仍检查原期间。Agent参加者尚未接入，当前不能视为完整规则/Agent协同已交付。

停用、修改公共规则、停止原执行或撤回当前资格均阻止新生产及后继派发；已跨围栏的结果保留。原结果只回同一已提交委托，服务重建、unknown或停用不会重新创建；不以租约或超时判定可重发。归档、合并及移除观察包含已发布规则和未结束原任务。

需要数据0.1.41和[040迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/040-outreach-rule-production.sql)，前39条SQL与原迁移身份保持不变。[客户/联系人规则页](admin/outreach-rules.tsx)从模板进入，提供发布、稳定分页、详情、停用及原操作核对，复用底座既有表单、详情、表格和动作生命周期。单CRM消费须显式选装同一个公共 Automation Worker和原有限触达Worker；通道缺失时不能发布。双Core虽登记同一参加者，未配置实际CRM通道及有限触达Worker，发布保持不可用。

必要离线类型、211条同源HTTP/Nest/OpenAPI、资产/迁移及独占来源版本临时表验证已通过。领取元数据与身份/运输为明确夹具，未验证原claim CTE、多连接、真实SMTP、操作系统重启、浏览器、新候选安装或发行；真实回复/退订、主动发现、完整维护及Agent仍按后继任务实施。

## 受信邮件反馈

[反馈服务](src/outreach-feedback-service.ts)在公共服务身份的同一事务中接纳已关联原邮件的回复、关系退订、送达报告及永久退信。原 intent、派发键、Message-ID、SMTP账户/配置摘要、收件地址和时间须一致；服务必须限定选定客户及字段，当前负责人仍有本人关系和显式反馈权限。永久退信另需显式地址抑制权。服务身份、当前权益、凭据、范围和最终复权由底座原实现承担，不制造人类会话。

来源事件按租户、通道、账户及来源事件号唯一。原凭据轮换可回同服务的原结果，异参或其他服务不能借同键重做。回复、退订与[旧内容屏障](src/outreach-feedback-observation.ts)使对应有限委托停止；退订只拒绝原关系/目的，永久退信按原偏好账抑制该邮箱全部 email 目的。偏好证据明确服务来源和授权负责人，服务审计的执行人仍为服务。反馈不更改原 SMTP 运输结果；停止后仍能核对原未知派发，不能恢复后继或换键再发送。

需要数据 `0.1.42` 和[041迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/041-outreach-feedback.sql)，前40条原 SQL 保持。单CRM用 `CRM_OUTREACH_FEEDBACK_ENABLED=true` 显式装配公共 ServiceIdentity、原 Commerce 和两条服务操作：`crm/outreach.feedback/v1` 与 `crm/outreach.bounce/v1`。默认关闭，缺实际服务权益保持不可用。可选双Core将反馈与原服务记录合为一个CRM服务权威。连接器应先核验真实邮箱/供应商来源，再提交原关联；[待核邮件报告](#待核邮件报告)已支持选定客户范围内完整原运输引用的报告及原服务回读；邮箱扫描、未知客户归属和缺少原消息引用的入站接纳仍未实现，不能将本入口当作真实通道连接器已完成。

[反馈页面](admin/outreach-feedback.tsx)提供本人客户/联系人列表、详情和原触达导航，复用底座正式列表、详情及动作组件。读取失败或失权不释放旧正文，回复只作为纯文本。必要类型、213条同源业务路线、两条同源服务路线、清单/迁移及公共凭据链的 来源版本临时表验证通过；身份/权益夹具、单连接及剥离外键不代替完整 Auth/Commerce、真实邮箱、浏览器、新候选安装或发行验收。

### 待核邮件报告

[待核原账](src/outreach-feedback-pending-postgres.ts)接纳原受信服务提供的完整消息引用，先保留尚未核定关联的报告。每个选定客户/联系人范围最多100项未完成报告，原来源键与正式反馈共用；异参或其他服务不能替换原内容。待核回复/退订/永久退信会暂停该关系与地址的模板使用、批准及派发，送达报告只待核定。待核状态不改联系偏好、SMTP结果或客户事实，且不会按TTL自行解除。

同一服务沿原正式反馈入口回读原intent、派发、账户和收件地址，核定后在同一事务记录反馈、停止/拒绝、关联结果及服务审计。原报告不改，结果定位到正式反馈；回读失败保持待核，当前凭据/权益/负责人/对象仍须复权。待核报告阻断归档、合并和客户交接，原操作收据继续沿原读取范围。

需要数据 `0.1.43` 和[042迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/042-outreach-feedback-pending.sql)，旧绑定不查询新表；原41条迁移身份和SQL字节保持。[客户/联系人待核页](admin/outreach-feedback-pending.tsx)从反馈列表进入，提供状态筛选、稳定分页、原报告详情和正式关联结果导航，消费底座同一会话与原列表/详情组件。

客户报告须由原服务选定且具完整运输提示；[线索接点](#线索原邮件反馈)另核线索本人的主关联。未知客户/线索、缺少消息引用及人工修正关联尚须后继入口，不能伪造原引用使输入通过。必要类型、215条同源业务路线、四条服务操作、资产/迁移及单连接来源版本临时表回读验证通过。缺失原记录由明确临时表夹具模拟，不代替真实邮箱、多连接、完整Auth/Commerce、浏览器或安装验收。

## 线索原邮件反馈

[线索反馈合同](src/lead-outreach-feedback-contracts.ts)扩展同一[反馈服务](src/outreach-feedback-service.ts)和原反馈/待核账，保留线索主关联及原运输引用。四个客户服务操作保持，新增 `crm/lead.outreach.feedback/v1`、`crm/lead.outreach.bounce/v1` 及各自 `.pending` 操作；操作名分别限定客户或线索范围，不以相同对象ID跨域取权。服务凭据与权益、选定字段、当前本人线索、显式反馈权和原邮件账户/派发键/地址共同成立才可记录，永久退信另核显式跨关系地址抑制权。

待核回复、退订或永久退信先阻断该线索的旧内容、派发和交接，核定原关联后保留原报告及正式结果。回复停止旧内容，退订拒绝原关系/目的，永久退信沿原偏好账抑制该地址的全部email目的；反馈不修改SMTP运输结果。unknown仍只核原派发键，不换键再发。数据至少0.6.0时，待核报告也持久停止原有限线索序列，正式关联后保留已受理计数和原步骤；`stoppedRuns` 返回实际停止数量，不冒充确认回复。

线索反馈至少需要数据 `0.4.0`，[048前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/048-lead-outreach-feedback.sql)只为原反馈及待核表增加互斥客户/线索关联，前47条SQL及原客户事件键、JSON、收据保持。旧绑定不查询新列，线索反馈至少需要0.4.0；旧0.3.x读者拒绝新数据，不能直接换旧包回退。单CRM沿原 `CRM_OUTREACH_FEEDBACK_ENABLED` 显式选装同一公共服务运行时；缺实际服务权益或真实连接器不能接纳提供者报告。

[反馈正文](admin/outreach-feedback.tsx)和[待核正文](admin/outreach-feedback-pending.tsx)复用底座原组件，分别登记客户和线索页面；线索触达详情提供获权入口和停止原因。类型、258条同源HTTP/Nest/OpenAPI、8个服务操作、资产及原迁移核对、单连接来源版本临时表必要验证通过。身份/权益和运输为明确夹具、剥离外键；真实邮箱来源验证、缺运输引用的受权关联、版本化有限线索序列、完整Auth/真实外键/多连接、浏览器、安装和发行仍未验收。

## 获客计划与来源候选池

本人获客计划保存企业/个人画像、行业、地区、规模、需求与联系人职能关键词、排除条件，以及期限和累计候选/报告上限。草稿可编辑；显式发布保存不可变版本和当前成员、Core准入、绑定及动作委托。暂停后须重新发布未来接入，累计数量保留，过期来源报告不补接。计划只有实际接纳来源报告后才进入运行。

当前来源为受控 `service_api` 被动接入。宿主显式启用后，原公共服务身份可在已选本人计划和获权字段内调用 `acquisition.candidate/v1`；请求不能指定租户、负责人或权限。同一服务/事件回原最小结果，同键异参拒绝；同源外部ID跨计划只返回 `duplicate_source`，不释放其他计划的候选编号或资料。关闭接入不删除人类可读的历史。

每个来源字段保存取得时间、核验声明和证据引用。首次字段保持，补全报告独立追加；来源声明 `source_verified` 不等于CRM人工确认或联系许可。候选匹配只说明画像条件，不是成交概率；人工排除或待核判断不被后续报告解除。候选/报告、累计数量、原操作和审计同事务保存，提交前重新核定当前资格及实际不可变发布行。

本人可用显式 `crm:acquisition:verify` 按最新原报告和当前客群核定资料，保存报告摘要、逐字段人工值、修正项、依据和核定人。新报告不覆盖人工值；来源出现新差异后持续待核，来源改回旧值也不自动解除。重新核定表单保留已有人工值，清空的来源字段仍有原报告可查。`verified` 只表示资料已核定，不保证评分达门槛、接纳为线索或取得联系许可。

核定后的业务查重在同一当前事务内调用原客户/线索查重服务，继续核原对象、关系和联系字段权限。只返回获权候选与匹配种类，不自动关联或合并；没有匹配不证明其他范围没有重复。最终撤权拒绝释放，候选修订或查询范围变化需重新查询。

[同源合同与HTTP](src/acquisition-http.ts) → [获客服务](src/acquisition-service.ts) → [原账](src/acquisition-postgres.ts)，由[获客页面](admin/acquisition.tsx)提供计划列表、草稿、发布/控制、候选池及来源报告。页面消费底座同一会话与正式组件。需要数据 `0.1.44` 和[043迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/043-acquisition-candidates.sql)，前42条原SQL及迁移身份保留，旧绑定不查询新表。

人工核定及以其为依据的查重需要数据 `0.1.45`。数据 `0.1.46` 新增显式规则评分：草稿配置九种有限条件的权重与门槛，无默认评分；总权重不超过100且条件不重复。发布后配置冻结，显式 `crm:acquisition:score` 根据核定字段保存规则/核定摘要、得分、门槛及逐项理由。达到门槛为 `ready`，仍待正式线索接纳；分数不代表成交概率或触达许可。重新核定会移除当前评分，原版本账保留；来源差异或客群重发后须按当前资料重新核定。读取评分快照核原发布规则和核定依据，当前资格在释放与提交前复验。

数据 `0.1.47` 和[044迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/044-acquisition-admissions.sql)增加唯一[候选接纳原账](src/acquisition-admission-postgres.ts)。显式 `crm:acquisition:admit` 要求当前核定、原冻结规则评分达标、未来首次任务、原有效来源及新业务准入；[线索参加者](src/acquisition-lead-participant.ts)在同一宿主事务内调用原线索创建、联系点、待办及归属分配用例。联系方式按核定值建档，联系依据保持未知；不创建Person或授予营销许可。目标销售的原线索/待办权限、CRM分配及当前启用状态在提交前重新核验。

销售失效进入本人待分配队列，疑似重复进入同一种待核状态，不创建销售记录，也不返回隐藏对象编号、字段或计数。待核页面可查看当前获权的关联建议；修正资料前须取消原意图。重新分配须显式选择未来任务时间，同一原键仍只核旧结果。暂停停止新接纳，结束来源接入仍可处理已收集的合格候选；计划归档和Core移除都观察未处理意图。已接纳结果不可改写，后续来源只追加建议，不修改原销售事实或联系许可。

[获客页面](admin/acquisition.tsx)提供原接纳结果、负责人/来源/首次任务表单，以及 `/cores/crm/acquisition/assignments` 本人待分配与待核列表。沿底座原表单、列表、保存、确认与会话边界，浏览器只存原操作编号。前43条SQL字节和身份保持；必要类型、同源接口及单连接来源版本临时表验证已通过，明确身份/权益夹具及剥离FK不替代完整Auth、真实外键、多连接、浏览器或发行验收。

[受控主动发现排期](#受控主动发现排期)已提供固定查询、游标和原页恢复，[有限线索获客序列](#有限线索获客序列)沿原已发布模板执行；真实来源连接器、公共规则自动生产线索序列及完整真实转化仍未完成。候选不能直接触达，被动API及明确接纳不代表完整自动获客。此源码候选未安装或更新运行包。

## 受控主动发现排期

数据 `0.1.48` 和[045迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/045-acquisition-discovery.sql)增加发现委托与原查询账。[排期服务](src/acquisition-discovery-service.ts)要求显式 `crm:acquisition:discover`、原计划的发布/接纳委托及实际运行的发现消费，固定客群版本、来源/连接版本、字段、有效期、未来时间、间隔和上限。每页最多30条，同一计划最多累计100次查询；另建排期、停止或恢复不清零。继续另核控制权，原收据保存后仍重核两项权限。

宿主只能用公开 `/platform-host` 的[来源工厂](src/acquisition-discovery-source.ts)登记静态来源。工厂复用同一个公共 `ServiceIdentitiesApplication.withConnection`，核原服务、当前负责人、所选计划和字段范围。连接参加者须在原事务内观察实际持久配置、版本与来源额度；供应商查询和原结果核对在短事务外执行，不接受浏览器提供任意URL、服务主体或凭据。当前默认宿主没有真实来源，能力保持不可用。

[查询仓储](src/acquisition-discovery-postgres.ts)先保存唯一围栏及累计次数，再调用来源。进程重入对已有issued只核原查询，超时/取消只产生unknown；未知页不得放弃、换键、换连接或据租约过期重新搜索。取得原页后，通过同一服务身份调用原候选接纳用例，逐项保存原来源报告和收据；即使最后一次额度已占用，也可明确接纳已取得的原页。未开始证明从原查询终态读取，继续须指定未来时间，次数不退；明确放弃已取得未接纳页后，新查询须另建排期。计划归档和Core移除保留未决围栏。

[获客页面](admin/acquisition.tsx)从计划详情进入 `/cores/crm/acquisition/:planId/discovery`，提供排期、暂停/停止、明确继续、放弃原页及原查询核对。浏览器不接收游标、连接引用、委托摘要或原页正文，操作引用只存operationId。UI沿底座正式组件、表单与动作生命周期；来源、Worker或数据未就绪时显示实际不可用状态。必要类型、同源接口及独占来源版本临时表验证已完成，身份/权益/连接夹具、单连接及剥离FK不替代真实来源、完整Auth、重启、浏览器、安装或发行验收。

## 触达派发与频控

[派发服务](src/outreach-delivery-service.ts)与[SQL适配](src/outreach-delivery-postgres.ts)要求数据 `0.1.38` 及[037迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/037-outreach-delivery-controls.sql)。触达默认总停发；当前租户治理人须获得显式 `crm:outreach:configure` 后保存限制。派发另核显式 `crm:outreach:send`、本人关系、原固定批准、联系资格、配置修订和CRM当前时区的安静时段。配置读取和管理不授予客户正文或发送权限。

同一CRM设置锁串行联系拒绝与派发占用，地址及目的共用频控，规则来源和负责人不分账。未核定的围栏及unknown持续占用，不因超过24小时而消失；已确认受理按原发生时间计入滚动窗口，确定未受理不计占用。一个意图只有一个派发键，换操作号也不能重发。短事务保存围栏、原收据与审计后才调用运输；提交失应答不会进入运输，后续只读原键。已跨围栏的取消不能证明邮件撤回；未知结果继续阻断客户归档/合并，已核定终态保留原事实。

[SMTP适配](src/outreach-smtp.ts)只消费底座正式 `tenant-integration` / `integration-smtp`，核当前默认且已通过真实连接测试的配置，固定账户修订及严格静态网络政策，不借公共或Rental发送台账。SMTP没有原生幂等或原结果查询，未知只能人工核对；受理与送达分开，当前结果的 `deliveryConfirmed=false` 表示没有送达确认。[受信邮件反馈](#受信邮件反馈)已接原消息关联与立即停发；真实SMTP/邮箱连接器及Agent可信生产入口仍待完成；[公共规则](#公共触达规则)沿同一触达账消费。

[触达控制页面](admin/outreach-controls.tsx)显示总停发、限制和实际CRM时区；原意图详情提供明确派发与原运输结果读取。页面使用底座原表单、按钮、确认、会话及操作引用，不另建UI规范。单CRM宿主通过 `CRM_OUTREACH_SMTP_ENABLED=true` 显式选装，默认关闭；可选双Core宿主尚未装配此通道。已做类型、同源接口、独占来源版本临时表和明确运输夹具验证；真实渠道、完整Auth/多连接、浏览器、新候选安装及发行未验。

## 客户维护分群

[合同](src/segment-contracts.ts)、[门面](src/segment-service.ts)和[仓储](src/segment-postgres.ts)提供本人分群草稿、当前名单预览、固定发布、停用、成员分页及原操作核对。条件限定客户类型、生命周期、来源、人工标签、建档天数和距有效联系天数。有效联系只取当前本人客户/商机的有效销售活动及已确认邮件回复；SMTP受理不算联系，从未联系以客户建档时间为依据。单次候选上限100，超限整次拒绝，不保存部分名单。

[原动作参加者](src/segment-automation.ts)通过公开自动化规则、持久委托及同一公共Worker执行 `customer.segment.evaluate@1`。CRM设置决定业务时区；每日期间精确到分钟，错过不补算。原规则、版本、期间键、准备摘要和派发围栏全部吻合才保存计算结果及入退组。同一客户每个发布版本只入组一次，退出后不自动重入；原unknown只读原执行结果，不重建期间或换键执行。停用保留发布、成员与原结果。

名单和总数同时核当前本人客户、原发布条件及历史联系依据的当前来源权限；客户/商机转交、合并或失权不会释放旧成员正文。分群不修改人工标签、生命周期事实或联系许可，也不直接发送邮件。未来维护步骤仍须使用原触达意图、授权、共享频控和反馈账。显式 `crm:segment:read/manage/publish/run` 与客户、联系字段及原自动化权限取交集；后台不伪造用户会话。

[页面](admin/segments.tsx)贡献 `/cores/crm/segments`、`/new` 和已登记详情，复用底座表单、列表、详情布局及保存/确认动作；条件变化清除旧预览，浏览器只保存原operationId，未知结果阻止新提交。分群从Core/API/Admin及数据0.7.0提供，需要[051前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/051-customer-segments.sql)，前50 SQL不变。读范围0.1.0≤version<0.8.0，0.6及更早读者不能直接读取升级后的数据。当前读范围及维护增量见下节。本候选未安装；跟进/复访/唤醒的原动作见下节，人工接管及真实回复/重启闭环仍未完成。

## 客户维护触发

[合同](src/maintenance-contracts.ts)、[门面](src/maintenance-service.ts)和[仓储](src/maintenance-postgres.ts)提供本人维护草稿、条件预览、不可变发布、停用、当前获权触发分页及原操作核对。支持新客户欢迎、待办到期、N天未联系、指定销售阶段停留、赢单后复访、沉默唤醒及有明确来源到期日的续约。欢迎只消费原客户创建收据和未来创建事件，不回放旧名单；其他条件使用原每日规则，错过原分钟不补积压。

[动作参加者](src/maintenance-automation.ts)与首次跟进聚合成同一个CRM provider，复用原创建事实权威、公共规则、持久委托、队列和Worker。原发布版本、事件/期间、actionKey、准备hash与派发围栏一致后才保存触发事实；同一对象、版本和原依据只触发一次，条件退出后不会自动重入。改期、有效新联系、阶段变化、重开或到期纠正使原依据失效。unknown只读原核定结果，停止保留原执行路径，不换键重做。

续约仅消费本人明确录入并有来源、说明和核验状态的[到期依据](admin/maintenance-dates.tsx)。保存、纠正、撤销及原版本历史同事务审计，不猜合同期限、不修改商机或销售事实。客户和来源权限在名单与总数分页前重核，转交不继承原执行权；不投影商机金额或概率。触发事实与原动作映射分别保留，后继动作见下节；没有真实通道与回复/恢复验证，仍不能称完整自动维护已交付。

[维护页面](admin/maintenance.tsx)沿底座公开表单、列表、详情与保存/确认生命周期，贡献维护列表、新建、详情及客户到期依据入口；本机只保存原operationId，读取失败或身份变化隐藏旧正文。需要数据0.8.0及[052前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/052-customer-maintenance.sql)，前51 SQL保持。0.8读者范围为0.1.0≤version<0.9.0，0.7及更早读者不能直接读取升级后数据；当前读范围见下文。移除保留原配方/触发/日期及未结束执行；0.10已提供[到期依据合并去向](#到期依据合并去向)，原维护触发引用仍阻断。候选未安装，真实Auth、多连接、常驻/重启、来源/通道、浏览器及发行仍未验。

## 客户维护动作

数据0.9.0可在原配方中明确选择内部待办或有限触达。[动作适配](src/maintenance-actions.ts)只调用原客户待办、模板与有限排期服务；[不可变映射](src/maintenance-effect-postgres.ts)为每个原触发保存一个确定操作键及原任务/run收据。已有待办、同关系/目的的活动序列或原期间处理归属会抑制重复动作；无匹配授权的客户明确等待授权，不借用其他客户的模板。

外发选择当前本人每个客户/联系人已有的已发布授权，冻结原修订、内容hash、用途、期限、次数和间隔。欢迎先建立负责人任务；其他配方可复用逐次审核或有界自动模式，原持续Worker才准备/派发同一意图，共享原额度、审批、频控、派发围栏及反馈。原公共Worker、实际渠道与持续Worker须就绪才发布外发动作，配置开关不授真实外发权。

[来源观察](src/maintenance-action-observation.ts)同时核原规则/执行、触发依据和当前维护委托。改期、联系/阶段变化、转交、退出、停用、过期或撤权阻止后继，包括手工派发入口；已跨围栏的发送仍只核原结果，不能换键或补过期积压。missing/unknown映射不重新执行。旧0.8发布没有action时继续仅核触发，原指纹不变。

页面复用底座正式表单、选择器、列表与动作，展示原结果并导航已注册任务/run详情。配方和授权列表在分页/计数前核当前关系与字段，不返回转交后的旧目标。动作另须显式crm:maintenance:act，不由普通设置或配方管理权推导。

需要[053前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/053-maintenance-actions.sql)，仅增加原触发到任务/run的映射表，前52 SQL字节和身份不变。0.9读者范围0.1.0≤version<0.10.0，旧0.8及更早读者不能直接读取该版升级数据回退；当前范围见[人工接管与明确恢复](#维护人工接管与明确恢复)。本候选未安装；必要源码/临时表验证不代替真实渠道、人工接管、进程重启、Auth、多连接、浏览器与完整CRM验收。

## 到期依据合并去向

数据0.10.0的[客户合并预览](admin/customer-merge.tsx)逐项列出当前获权的源到期依据。提交须为每一条选择保留或撤销并核原修订；缺明确日期读/管理权、修订变化或主客户容量不足均拒绝。保留会关闭源依据，在主客户建立确定ID的新依据，保存原合并、源客户和日期引用；撤销仅关闭源依据，不丢弃历史。

[日期合并适配](src/maintenance-date-merge.ts)与原客户合并共用同一事务，保存原日期、修订和收据摘要，复核新修订、派生收据及原证据后提交。新依据的[来源核定](src/maintenance-merge-origin.ts)沿原不可变合并账，不接受客户端自填来源。日期更正保留原来源；联系许可和维护执行资格仍另行核验。

合并后的[原日期入口](admin/maintenance-dates.tsx)只供历史核对，定位最终主客户并重新核当前本人权后读取；新业务继续拒绝旧客户ID。主客户新依据可以导航核对原依据及修订。当前没有交接方案的维护触发及外发引用仍阻断合并，不因日期方案而开放旧执行。

本版没有新增DDL，53条原SQL字节、摘要和身份保持。新增合并引用类别及JSON来源字段使0.9及更早读者不能直接读取0.10数据回退；0.10版读范围0.1.0≤version<0.11.0。候选未安装，必要验证仅覆盖源码、日期/原合并写入SQL及临时事务夹具；完整合并查询、真实FK/锁/多连接、渠道、重启、浏览器及发行仍须对应验收。

## 客户附件

独立 API 宿主通过[附件路由](src/attachment-http.ts)提供客户附件清单、上传会话、原操作查验、冻结完成、受控下载和解除关联。上传支持 PDF、JPEG、PNG 和纯文本，每个文件限 10 MiB。调用方先创建上传会话，用签发的 PUT 写入原暂存对象，再提交原会话完成上传。失应答按原操作或会话编号核对。

[附件运行时](src/attachment-runtime.ts)复用公共文件生命周期。文件激活、CRM 关联和审计同事务提交。下载通过始终需要当前对象授权的接口返回完整文件，单个 API 实例同时处理至多四个下载。读取在事务外完成，核对长度与冻结摘要后再次检查当前对象权限、文件、绑定和存储配置。解绑保存原操作和冻结记录。

[附件迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/007-attachments.sql)对应数据版本 `0.1.6`。客户、商机、手工活动与线索的附件 API 已装配到独立 CRM 宿主，各入口仍核自身对象与数据版本。普通客户/商机附件的上传和关联管理页面及清理调度待接入。

### 手工活动附件

手工活动的附件沿活动所属客户、商机或原线索授权。撤销或归档后只允许获权读取，已转化原线索的普通附件写入保持关闭。上传走原公共会话，文件冻结、关联和审计同事务提交。客户端按原操作键核对未知结果。解绑将文件移出当前清单，已获权人员可从活动附件历史读取原冻结文件。详见[附件页面](admin/activity-attachments.tsx)与[附件授权](src/platform-host.ts)。

### 商机成交附件

商机附件要求当前客户与商机负责人范围，以及独立的附件权限。通过当前商机的附件 API 上传并冻结文件后，赢单表单可从普通附件中选择至多 10 个文件。关闭事务核对同对象的活跃绑定和文件冻结摘要，将引用和关闭快照同事务提交。原文字依据仍可独立保存。

普通解绑移除普通清单和下载路径。原关闭结果保留该文件引用和摘要，重开及随后关单保留各次依据。历史入口重新核商机、文件和当前权限，从后台下载时，借公共 JSON 请求信封交付原字节。API 也提供完整二进制响应。两条历史入口复用同一校验和审计。迁移见 [015-opportunity-close-files.sql](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/015-opportunity-close-files.sql)。

## 原服务完成与跟进

[collaboration](src/collaboration.ts) 的 `createCrmServiceCollaboration` 接收来源Core正式清单、完成事件、当前对象投影和 `confirm` 原事实参加者；标准公共服务只持有引用。Rental场景使用其正式 `createRentalServiceCompletion`，完成终点是原 `order.settle` 成功收据。客户由用户明确选择，缺失或多关联保存待人工状态，绝不按名称或联系方式建客户。

同出口的 [createCrmMemberCustomerReader](src/customer-collaboration.ts) 专供普通成员只读协作，复用原客户授权、当前本人/显式共享范围与姓名字段权限，归档客户不可用于新分析。[createCrmRenewalMappingReader](src/renewal-reads.ts) 直接消费该参加者、原 `rental.service-followup@1` 定义及 Rental 的 `memberObject`/正式字段投影，在调用者的原事务读取显式映射订单；`revalidateOn` 重读整个客户与映射快照，新增/删除关系或原字段变化均拒绝沿用旧依据。缺关系保持空来源，覆盖不足保持 `partial`；不会遍历全客户、猜测关联或创建待办。

宿主装配需显式提供当前原 `principals/access/audit`、同源映射定义及 Rental 成员参加者。这组读口不使用 `system:integration:manage`，不装配自动化管理权，不保存会话token。普通请求读口已具备独立服务消费者；后台单次委托、AI工具/来源持久化及宿主HTTP仍须另外接入，不能把类型通过当成真实续租全链验收。

活动与跟进分别调用 [CrmTimelineService](src/timeline-service.ts)，在各自原事务内写业务、收据、审计及必要后继事件。`activity.recordService` 只接受原协作上下文中已确认的来源事实；`task.createFollowUp` 保留同一客户、Activity、映射版本和原动作键，接收者限当前本人且仍有CRM成员、客户主关联和 `crm:task:process` 权限。跟进标题及1～30个24小时间隔由发布规则明确固定，截止时间从原Activity登记时间计算，重开不顺延。

宿主先构造同一个CRM实例，用闭包将 `timelineParticipants` 接回该实例，再建立同一个公共自动化与协作runtime；`handoff()` 必须指向该自动化实例。所有闭包须在接收请求前完成，缺参加者拒绝。`ruleDefinitions` 只返回待确认规则，不自动保存、授权、发布或运行。发布继续由当前本人沿原自动化API办理。

公开自动化动作采用小写稳定码 `activity.record-service`、`task.create-follow-up`，静态目录、规则和参加者沿同一映射；领域服务及其原收据动作名保持 `activity.recordService`、`task.createFollowUp`。普通服务调用不能通过提供动作码取得协作授权。

当前双方成员、对象及字段权限在列表、详情、动作和原结果读取中重核；有CRM读权不等于有Rental源订单读权。Core关闭新业务后允许的原收据仍沿当前成员及对象读权，不能从unknown再建服务记录。原动作键通过固定摘要映射满足CRM标识长度，准备、执行、恢复使用同一映射；每个协作只允许一个Activity及一个后续Task。页面从客户详情进入“服务记录与跟进”，只读核对两步原收据；失败或未知的步骤在公共协作页接续。

显式服务身份通过同一 `composeCrmPlatformHost().serviceReads` 及来源Core的 `services.confirm` 接入 `createCrmServiceCollaboration({ serviceReads })`，返回 `services`；缺任一参加者保持未装配。只登记 `crm / service.recorded / v1`，对象范围必须显式选客户，字段仅 `collaborationId/activityId/customerRevision`。管理者和负责人均须当前CRM成员、客户主关联及原活动/待办读权；投影再次核原Activity、原事件摘要和Rental来源事实，撤销源侧读权也会拒绝。服务读口使用 `CrmServiceRecordedReadSchema`，不调用人类会话或自动化执行入口；`crm.service-recorded@1` 连接器只出站，不接受外部创建Customer、Activity或Task。

独占合成PostgreSQL已验证普通41字符成员创建本人客户、原Rental结算至Activity/Task、部分成功及提交后失应答按原键恢复，结果仍各一条；31条映射与30版历史的API分页已完整读取。最终纠错/分页等页面尚未复验，不能用上述API或构建结果代替页面验收。服务身份/Webhook参加者的验证范围随宿主固定来源说明，公共协议与外部接收结果由其原运行器核定。

当前最小来源投影仅含完成事实与引用，无客户电话、邮箱、金额或任意URL。源Core撤权、删除或依据不可读时，时间线和通知消费者也不得再释放存储的源引用；本候选没有外发、联系客户或自动执行跟进内容。

HTTP 路由为 `GET /api/cores/crm/settings`、`POST /api/cores/crm/settings`、`GET /api/cores/crm/operations/:operationId`，全部仅面向 `operator`。首次绑定仍走公共绑定接口。配置页的 `purpose: configuration` 只控制页面准入；配置 HTTP 使用 `business`，原收据使用 `original_receipt`。

配置更新先核原权限，再锁配置行；业务修改、收据和审计同事务。请求包含原 `expectedRevision` 与 `operationId`，同键同内容读取原结果，不同内容拒绝。返回读取结果和提交写入前都重新核权限。原收据须当前管理权且属于本人，停用后的核对不重新开放普通业务。

日常配置在请求派发前将最小原操作编号存入按租户、成员、Core 和操作意图隔离的浏览器存储；不保存表单或凭据。Web Locks 防止同浏览器多个标签页换键提交同一未决意图。存储不可用或结果未知时暂停新提交，刷新或重新进入后先核原结果；收据暂不可用不表示未提交。首次绑定复用公共 `useCoreBinding` 的会话内原操作引用及绑定唯一性。

业务就绪实际读取配置、有效默认来源与被引用流程版本。缺失、损坏或读取失败保持不可用，物理结构和迁移账仍由宿主另行核定。移除检查保留配置、流程和原收据依赖，不因停用删除历史。

## 安装兼容

`0.1.18` 修正尚未安装的第 10～18 项候选迁移标识，改用 `crm.w0010` 起的固定宽度序号，使原 Prisma 安装器按声明顺序执行。第 1～9 项身份及全部 SQL 原字节、摘要保持。数据版本仍为 `0.1.17`。旧 `0.1.9`～`0.1.17` 开发候选未通过完整安装预检，不作为升级基线；若手动应用过旧标识，须先核原账，不能覆盖账或直接重放。

## 验证与发行

续租协作可从 `/collaboration` 使用 [createCrmRenewalTaskParticipant](src/renewal-task.ts) 加入原 Native；不另开连接、不生成批准。原 `creationReceipt` 按创建输入的原指纹回读，只需当前原结果资格，Core 停用后不重新进入创建路径。回调结束后待办句柄失效，遗落的异步调用导致原事务失败。选装的 [CRM AI 适配](../crm-ai-adapters/README.md) 连接原批准消费与该参加者；普通 HTTP 继续使用原自开事务执行器。

先在本工作树按原 npm 锁准备所需公共依赖、同一来源的 SDK 和本树官方 Client，再执行：

```sh
npm run build -w @rental-os/crm-core
npm run build -w @rental-os/crm-api
node packages/crm-core/test/settings.test.cjs --deps /absolute/path/to/existing/node_modules
CRM_PG_PSQL=/absolute/path/to/PG17/psql node packages/crm-core/test/postgres.test.cjs
node scripts/check-selected-prisma-types.cjs --deps /absolute/path/to/existing/node_modules --mode platform --config packages/crm-core/admin/tsconfig.json
```

`settings.test.cjs` 复用原内存构建器，按正式包配置编译六个包并验证十五组提交、回滚、幂等、修订、隔离、就绪、HTTP/OpenAPI 和归档行为，最终退出 0；SQL 运输和授权租约为明确夹具，全部产物在内存。隔离核验固定 SDK 时，`CRM_PG_SDK_ROOT`、`CRM_PG_CLIENT_TYPES` 和 `CRM_PG_OFFLINE_PRELOAD` 可显式指向本树真实来源与官方声明，不能指向其他工作树。

Core/API 正式 build 均退出 0，消费固定 PG03 九出口的 830 个真实源文件严格闭包，诊断与 emit 均为 0。完整 SDK 其他出口的 11 个提供方诊断仍未核收。后台类型入口依赖公共后台源码 SDK；本次只核目标更新消费者语法及路径，未宣称后台整包类型或浏览器验收。

`postgres.test.cjs` 在创建资源前断言 PostgreSQL 主版本 17，用原平台基线与 CRM 基线建立独占 `zelo_pg_pm_crm_*` 库，分别验证默认及 `?schema=core_crm`。Auth 入口为明确夹具，当前用户、角色、权限、成员和八条审计来自原公共表与同一物理事务；CRM 设置、客户、线索、客户/线索待办、获客草稿均由正式服务创建。覆盖真实读写、原收据、异主/跨租户/修订拒绝、末次撤权回滚、提醒生成/已读幂等及排期损坏/缺字段拒绝。非 UTC 会话核 UTC 时钟及日期，物理观察核零跨界 FK。测试 Client 只在原子创建成功后取得清理权；finally 独立尝试全部 disconnect、DROP、复查及目录移除，失败汇总后返回失败。已有目录占用反例已验证保留原字节。

构建后使用 `node dist/metadata.js manifest <仓库HTTPS地址> <固定提交>` 或 `openapi` 生成元数据；使用 `package <仓库HTTPS地址> <固定提交> <底座来源JSON> <新包.tgz> --source-repo <CRM Git根目录> --platform-repo <底座Git根目录>` 生成标准归档。两个仓库使用绝对路径，准备后的CRM源码须与固定Git原字节一致；公共接入手册只从指定底座提交读取，不要求独立CRM仓库持有底座历史。命令不覆盖已有归档。迁移摘要随原字节核验，归档只收清单声明文件，不包含根 `docs/`、测试依赖、环境或用户数据。

本次实库不代替完整签名 Auth、独立角色/RPC、多 Core 组合、渠道/模型、重启、浏览器和标准包安装/升级/恢复验收；这些边界沿原后继责任核定。没有运行包发布证据。

## 维护人工接管与明确恢复

[维护服务](src/maintenance-service.ts)接受本人对原配方发布范围的人工接管，记录处理人、原因、计划期限和不可变范围，沿原公共规则停用服务暂停后续触发。原有限触达在派发前消费同一配方屏障；已经派发或待核的结果保留原键，计划期限到达仍保持暂停。接管要求显式 `crm:automation:takeover`，普通配方管理或通配权限不能替代。该范围仅覆盖原配方及其触达后继。

恢复前由服务器读取当前获权候选、草稿及原规则修订，[控制适配](src/maintenance-control-postgres.ts)每份配方只保存最近一次五分钟预览的修订与摘要。明确恢复另核当前管理、发布及执行权限，候选、预览或规则变化时拒绝提交；恢复发布新的未来版本，不重新启用旧运行或重发unknown。公共规则在门面外变化后也必须按当前原规则修订重新预览及发布，不能把额外版本当作CRM批准。

[原维护页面](admin/maintenance.tsx)与[接管表单/历史](admin/maintenance-takeover.tsx)复用底座的正式表单、列表、确认、保存及动作生命周期，不建立CRM样式或UI规范。原操作引用只保存operationId，失败读取隐藏旧正文。人工控制历史按当前原范围和字段权限读取，普通维护读者不自动获得控制原因。

数据 `0.11.0` 新增[054前进迁移](https://github.com/jenssenc/Zelo/blob/ef1ca69935c900fb6fda6a5ebfb4231b47623a5e/packages/crm-core/migrations/054-maintenance-takeover.sql)的三张控制/历史/预览表，前53份SQL及迁移身份保持。当前范围0.1.0≤version<0.12.0，0.10及更早读者不能直接读取升级后数据回退。Core/API/Admin类型、同源HTTP/OpenAPI/资产及单连接临时表必要验证通过；真实Auth/FK、多连接、常驻重启、真实渠道、浏览器、安装与发行仍须原验收。本候选未安装。

同出口的 [createCrmMemberCustomerReader](src/customer-collaboration.ts) 专供普通成员只读协作，复用原客户授权、当前本人/显式共享范围与姓名字段权限，归档客户不可用于新分析。[createCrmRenewalMappingReader](src/renewal-reads.ts) 直接消费该参加者、原 `rental.service-followup@1` 定义及 Rental 的 `memberObject`/正式字段投影，在调用者的原事务读取显式映射订单；`revalidateOn` 重读整个客户与映射快照，新增/删除关系或原字段变化均拒绝沿用旧依据。缺关系保持空来源，覆盖不足保持 `partial`；不会遍历全客户、猜测关联或创建待办。

宿主装配需显式提供当前原 `principals/access/audit`、同源映射定义及 Rental 成员参加者。这组读口不使用 `system:integration:manage`，不装配自动化管理权，不保存会话token。普通请求读口已具备独立服务消费者；后台单次委托、AI工具/来源持久化及宿主HTTP仍须另外接入，不能把类型通过当成真实续租全链验收。

续租协作可从 `/collaboration` 使用 [createCrmRenewalTaskParticipant](src/renewal-task.ts) 加入原 Native；不另开连接、不生成批准。原 `creationReceipt` 按创建输入的原指纹回读，只需当前原结果资格，Core 停用后不重新进入创建路径。回调结束后待办句柄失效，遗落的异步调用导致原事务失败。选装 AI 宿主仍须在同一事务中连接[原批准消费](../ai-native-server/src/approval-persistence.ts)与该参加者。普通 HTTP 继续使用原自开事务执行器。
