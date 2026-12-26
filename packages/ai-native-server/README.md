# Zelo 公共 AI 服务端

`@rental-os/ai-native-server/collaboration-plan` 按固定续租模板核对提案、依赖和原派发记录，生成受限的计划修订及原客户待办意图标识。默认单人协调，多角色模式只支持客户、租赁、政策知识三项分析。已派发或结果未明的节点保留原绑定。宿主必须核验当前权限、计划修订、原批准与业务收据，本模块不启动任务或创建待办。

<a id="agent-service-boundaries"></a>

## Agent 公共执行与原结果规范 v1

[目录请求](../platform-server/src/ai-gateway/provider-discovery.service.ts)、[原生受控传输](../platform-server/src/ai-gateway/model-egress.transport.ts)、地址和响应上限由 `@rental-os/platform-server/ai-gateway` 统一提供。本包保留原导入路径。使用已保存密钥时仍由[企业模型配置](src/runtime/tenant-model-config.service.ts)核实原修订和准确目的地；模型推理仍受原任务、能力和财务授权约束。

普通宿主的[一次性目录检查](../platform-server/src/modules/platform/provider-directory.ts)通过[公共设置政策](../platform-server/src/modules/platform/platform-settings-http-policy.ts)登记。`GET /api/platform/model-directory/access` 只核当前企业管理员或租户全范围的 `system:params:manage`，不访问供应商。`POST /api/platform/model-directory/models` 仅接收[本次地址、协议、确认的目录 URL 和临时密钥](../platform-contracts/src/ai-provider-discovery.ts)。发往供应商的请求只能是同一 URL 的一次 GET，禁止重定向，不携带业务正文。使用短事务在出站前、DNS 解析后和返回前复核身份；网络期间不持有数据库锁。单进程内每个租户一次只能发起一个请求，每 60 秒窗口最多六次。该限制不是供应商账单上限。既不接受已存密钥引用，也不写入配置、创建任务或颁发能力凭据。

[签名对象读取](src/runtime/model-egress.transport.ts)只接受完整对象材料。拒绝范围响应头、重复编码头和非原样编码，限制长度并逐字节核对实收长度。调用方仍要核对成功状态、预期类型、大小、对象版本与摘要。该检查不授予读取或向模型发送材料的权限，也不适用于流式模型的分块事件。

所有宿主复用 [Core 能力合同](../core-contracts/src/ai.ts)、[配置 HTTP](../core-contracts/src/ai-http.ts) 与本包[正式出口](package.json)。[后台登记](../platform-admin/README.md#agent-contributions-v1)决定能呈现什么。是否可以执行，必须由本次请求走以下原有服务端边界决定。下表为接入要求，实际可选模块按固定宿主与发布版本核实。

| 阶段 | 公共服务与必须核对的事实 | 业务 Core 提供的依据 |
| --- | --- | --- |
| 发布与准入 | 先核已安装 Core、精确贡献版本与 schema，再核模板、场景、配置修订和当前成员目录。通过 `/request-binding`、`/execution-context-validation` 绑定请求身份 | 声明受众、所需页面、权限、允许工具与最大范围。组织配置只能收窄，任何客户端传入的成员、角色、模型和对象均不可直接采信。 |
| 输入与外发 | 文件、知识、历史和表单引用按原来源、版本和读取权限重新取材。输入发布、提供方计数和实际派发均要有目的地及字段外发依据 | 提供原对象、字段白名单、脱敏投影与当前修订。文件权限不能替代目标地址的传输许可。未获许可时只允许原页查看。 |
| 计划与草稿 | 用 `/task-transactions`、`/task-steps`、`/runtime/plan-graph-replan` 关联原 Task、Run、Step 和计划修订。模型输出先按原合同解析 | 提供可验证的业务事实与草稿。改对象、数量、价格、收件人或有效期时重核差异和受影响批准，绝不把自由文本当命令。 |
| 模型与预算 | `/gateway-admission` 核当前模型权限、路由、凭据、计价与可用余额。`/runtime/budget/public-budget-ledger` 负责财务，`/task-resource-ledger` 负责资源 | 限定可用模型、输入用途和资源上限。明确选择失效时要求用户重新选择。禁止静默换模型、私设计费或恢复时重置消耗。 |
| 人的决定 | `/approval-persistence` 与 `/runtime/gui-takeover-fence` 核当前操作者、目标、操作键、原修订及有效期。接管后核对在途操作与续接均要求宿主在原事务提供 `readOriginalInFlightKeys` | 确认、批准、接管、恢复和实际执行业务分开。旧的批准不能放行新内容。停止接收、撤销后续派发和已产生的业务效果必须区分。 |
| 执行与证据 | 经 `/runtime/capability-execution-channel` 回到原受控服务，通过 `/task-measured-effects` 和 `/runtime/original-result-reads` 核对效果 | 仍由原服务执行并返回原对象版本、操作号和结果引用。重复提交按原幂等规则处理。超时、断线、进程退出和丢失响应均不证明未执行。 |
| 历史与协作 | `/task-observation`、`/runtime/original-task-recovery-read` 逐次复核本人、参与或审批关系及源记录权限 | 原 Task 可见不代表客户、文件和资金明细可见。明确撤权移除相应内容，暂不可读标注不完整。停新与原键恢复按正式处理器分别准入。 |
| 成果与跟进 | `/runtime/goal-delivery-coordinator` 按原结果核验目标，`/delegation` 只在授权期限、触发和限额内恢复 | 提供可核对的完成条件、停止条件和差异说明。部分成功保留未完成项，确认收据不证明目标已达成。定时或事件触发也需要当前授权。 |

**接入验收** 至少区分仅 GUI、已登记无发布、可获权读取、可准备、已批准、已执行、有原收据、已验证目标。对照申请与撤权两种身份状态，记录版本、任务和原操作对应关系。失败须能回到原键查证。诊断仅保留必要标识与错误分类，禁止记录凭据、原始提示词、客户正文和私有附件。进程健康、接口可达、登录成功、业务读取及交易成功应分别验证。

### 能力执行与停新后的核对

[公共协调器](src/runtime/capability-execution-channel.ts)只接收宿主从正式登记、原身份和当前租户配置生成的元数据。不要直接传入带 schema 或执行函数的完整贡献。接入前需提供以下信息。

- 模板与配置的 `templateDigest` 必须相同，配置所属 `tenantId` 从原租户记录取得。按 Core、模板标识、准确版本、配置修订和成员分配核对。能力声明保留 `scopeKinds`。主体提供已授权的 `businessScope`，租户范围为 `{kind:'tenant'}`，容器范围为 `{kind:'container',type,id}`，逐项核对原容器类型和标识。登录空间不能自动推断业务范围。缺少这些信息时旧快照不能启动新操作。
- 从每个写入动作沿 `reconcileRead` 找到同一登记、装配和租户允许集合内的只读终点，每一跳均要求当前范围及读权。需要检查点、强制审批或条件审批的动作由 `assertActionEvidence` 回查原证据并验证条件，按原操作、对象、版本、输入摘要和主体核对，缺失或不符须抛错。未接该权威时，协调器只允许预览。提交时各读取器和证据核验须使用传入的同一事务，业务服务继续负责对象权限、幂等和实际写入。
- 查询、模拟和草稿不占用正式提交事务。保存草稿须提供原 `idempotencyKey` 并交原服务使用。调用方须处理 `FastPathExecutionResult` 新增的草稿 `AI_RESULT_UNKNOWN` 分支。草稿或提交结果未知时，只用原键和登记的读取能力查询。停新后仍以历史准确版本、当前读权和原业务收据恢复，不重新执行写入。权限或范围在回读期间改变时不交付旧内容。

## 长期委托与事件唤醒

[委托存储](src/delegation/prisma-delegation-mandate.store.ts)由宿主传入当前租户和受权事务。复用 SystemParameterSet，按租户、类型与原键指纹隔离委托及操作。每个委托只保留一条当前定义，按版本条件更新。操作回执只保存恢复该次状态需要的字段和定义摘要，同事务内提交。确定的修订冲突、终态拒绝和非法状态转换可按原键查询。无权限、缺记录或事务失败不补造拒绝凭证。

[本人委托读取](src/delegation/prisma-delegation-mandate.store.ts)使用原租户事务及委托头记录。`listOwnedMandates` 在分页前按当前本人、受众、业务范围、委托状态及可选模板筛选，逐项核原收据读取权及归属。续页绑定同一范围、条件和锚点修订。返回历史定义不产生派发权，也不推断调用费用和最近运行结果。宿主须自行提供真实的身份、范围及预算读取。

`readDelegationActivePeriodsOn` 供宿主在本人原收据授权事务内核对历史。按最近 32 个生效修订的原回执还原委托有效区间，排除被拒绝的控制命令。缺版、主体不符或定义摘要不同会中断核对。历史区间只用于检查既有触发和回执。

[委托服务](src/delegation/delegation-mandate.service.ts)要求原操作记录保存管理主体、受众、操作种类、请求摘要和委托快照。重复命令先核当前管理权，再核原主体、原键及修订。失应答时只读 `readOriginalOperation`，当前收据权和原发起人都匹配才返回该次操作的结果修订。缺回执或旧记录缺主体时保持未核实。原回执不授权派发，也不代表当前状态。

同一委托的首次唤醒和重复事件由 `createPrismaDelegationWakeupStore` 锁定原委托头，按租户、委托和事件键保留去重定位。只保存唤醒及派发引用，不复制事件正文、任务或业务结果。调度方必须在同一事务内登记原 Run，不可提前调用外部服务。按原事件读取 `readOriginalWakeup` 时复核本人和原收据权限。已派发及未确认的结果均须原任务来源复核同一任务和轮次，缺少证据不补发。此接点不安装调度器或生成业务事件。

[事件桥](src/delegation/event-wakeup-bridge.ts)只接收原可靠事件或计划。宿主须在同一事务内对租户、委托、事件键串行去重，首次读取无记录时也要防并发。提供 `verifyTriggerIn` 复核原事件、范围、最新事实与因果链，保留根因，链满时停止自动扩展。槽位、预算或生效期限不可核实就不拉起新运行。派发端须使用原派发键及业务权限，未决结果只允许核对。上述端口不自动启用任何宿主或静态自动化规则。

`authorizeMandateDispatchIn` 和 `dispatchWakeupRunIn` 通过 `wakeupLimit` 传递单次上限与周期剩余额度的较小值。调用、输入和输出 token、同币种最小货币单位分别核对。仅已确认为无模型路径的只读巡检可用零 token 额度。宿主按本轮限额执行，模型调用仍须经原 Gateway 预占和结算。

宿主在原账用量中提供 `effectivePeriodCalls` 时，派发先取其与原委托周期上限的较小值，再扣除已用次数。该字段为零时停止派发，额度格式异常时等待核对。已保存的原委托和历史用量各自保留。创建和恢复在核权后再次核对截止时间，恢复时刻以完成核权的时间为准。

原账提供 `period.start` 和 `period.end` 时，服务核对用量读取前后的时刻，事件桥在复核最后一条触发后再次核对该周期。到达周期结束时刻即停止当前派发，下一轮沿原事件键重读可用额度。

公共 `0.2.1` 服务包提供模型配置、SaaS 设置、Task／Run／Step、会话与原结果、唯一 Gateway 及预算账、通用审批、知识和正文保留。业务 Core 的场景、工具、授权、业务执行和结果字段由其所属宿主提供。

### 公共客户账号 Agent

`@rental-os/ai-native-server/public-tenant-task-authority` 显式导出 `createPublicClientTaskAuthority`。客户官网使用[公共 client 认证及主体锁](../platform-server/src/modules/client-auth/README.md)，在原 Guard／ALS 请求内绑定原 bearer；后台继续使用 `createPublicTenantTaskAuthority`。客户账号是 `user/userId + client + tenant`，原行业 `customer/customerId` 不迁移、不复用 ID，客户不能采用 workspace 或平台管理身份。原 Task／提案／批准／Gateway 的归属指纹保留 audience 和 actor kind，因此同一个 User 的后台任务和客户任务仍隔离。

客户工厂必须提供 `clientPermissions(database, { tenantId, userId }, transaction?)`：所属 Core 从传入数据库读取当前客户成员、权益及已发布场景，只返回明确的客户能力名；不能从后台角色、请求体或模型生成权限。投影固定为 `dataScope: own`、空地点范围，不接受通配权限。`assertTaskAction`、`assertReference` 继续核原对象、字段、工具发布、批准、数据准入和原键；写入时所有参加者使用传入的同一 Native，权限变化使当前绑定失效，不能替旧任务换身份继续。后台管理配置及公共文本诊断仍只接受 operator。

客户数据须选择[数据 SDK](../ai-native-data/README.md) `0.2.17`／能力发行 `0.2.16`／数据 `0.2.1`，并在装配时调用 `assertPublicAiClientAccountData(contribution)`，再通过原部署锁、迁移账和物理观察提供 `assertDataAvailable`。零 Core 数据观察可显式设置 `clientAccounts: true`。旧数据包仍可读取，缺客户账号迁移时不能启用客户任务；不能修改 initial SQL 或用虚假的 availability 回调绕过。

同一 bound 可接原 `task-persistence`、`task-runner-resources`、`task-measured-effects`、批准仓储及 `createPublicTenantTaskGateway`；Gateway 仍按原 Task、保存输入、当前场景、预算、数据和能力证据准入，在最后派发的同一 Native 读取真实 audience。原操作查询保持 Task 归属，不用新调用替代 unknown。这个工厂不自动注册客户 HTTP、工具或产品页面；具体 Core 还须提供上述真实参加者和客户操作界面，并核真实宿主完整流程。现有管理工作中心不能改成货主助手或作为其验收替代。

使用 `public-package.cjs` 的 `publicAiClientPaths(ts, client, expectedSchema, readFile)` 核宿主已选择的公共 AI Prisma Client，并将返回值传给编译 `tsconfig.public.json` 的 `compilerOptions.paths`。`expectedSchema` 来自同一宿主底座及固定公共 AI 数据贡献。该检查只读已生成声明，不生成 Client。

用 `assemblePublicAiPackage('server', sources, emitted, ts)` 从同一固定源码、包相对材料和本次 `dist-public` 相对输出组装安装文件，可交现有确定性归档入口。服务端构建仅使用公共依赖。[package.json](package.json) 和 [package.public.json](package.public.json) 使用同一公共身份和显式出口；[tsconfig.json](tsconfig.json) 与 [tsconfig.public.json](tsconfig.public.json) 编译相同入口，输出目录分别是 `dist` 和 `dist-public`。旧兼容 `0.1.0` 由独立 Rental 仓库的固定快照提供，既有安装继续使用原包、原锁和原收据。

- `public-platform-model-settings` 以原 Auth、Guard、主体锁和同一数据库观察安装数据。可读旧操作收据，保存不取得模型调用或业务授权。
- `public-tenant-model-settings` 提供原租户设置读写、旧配置审阅、原键收据、模型目录和协议识别。将 `PublicTenantModelSettingsModule.register` 接到同一公共服务模块及 Client，工厂返回 `{ db, assertDataAvailable }`。用 `withPublicTenantModelSettingsHttpAccess(existingHttpAccess)` 注册原租户权限；在公共 SaaS 模型及财务文档后调用 `createPublicTenantModelSettingsOpenApi(document)`。租户管理员须同时具有已有 `system:params:manage` 和完整租户数据范围，保存须带 `operationKey`。目录读取只提供元数据，模型能力与额度继续按原准入检查。
- `public-platform-finance` 在同一宿主上显式登记原八条 SaaS 财务路由。向 `PublicPlatformFinanceModule.register` 提供同一个 `PlatformServerModule` 和数据库模块，工厂返回 `{ db, profileId, assertDataAvailable }`。`profileId` 由服务器固定选择，`assertDataAvailable` 使用同一个所选数据能力的原账与结构观察。用 `withPublicPlatformFinanceHttpAccess(existingHttpAccess)` 登记原 Guard 政策，并用 `createPlatformFinanceOpenApi(existingDocument)` 合并同版文档。
- `model-configuration` 供宿主接原租户和平台配置服务，写入依赖真实的当前事务参加者。
- `task-persistence` 复用原 Task/Run 仓储和结果读取。宿主注入当前动作权限、原输入和独立收据权威，使用与原预算账相同的 `createAiTaskTransactionBoundary()`。新建和领取受当次事务约束；原结果继续由宿主按来源和字段权限投影，读取不会启动任务。
- `task-resource-ledger` 以同一严格事务边界维护 Task 的累计步骤数、调用数、活动耗时和输出字节。注入当前 Scope、已保存的计划上限及原计量证据。宿主须分别核新工作和原结清的权限，并在写入时复用传入事务。此出口可供 Runner 装配；Gateway 继续拥有模型金额账。
- [本地幂等工具](src/runtime/runner/task-measured-effects.ts)可在服务端登记 `commitWithResult: true`。仅限严格事务工厂、已登记的同库动作和原三项资源预占。工具须在传入的事务中完成业务提交与收据核对，计量仓储在同一事务写入原步骤结果。应答丢失时只读原结果，缺少完整计量时继续待核。
- `task-runner-resources` 将原计划、准备、预占和计量接到 `createPersistentAiTaskRunner` 的 `plan` 与 `resources`。使用同一严格事务边界和当前请求的 `resourceScopes`，通过 `bindEffectEvidence` 绑定原计量证据。领取恢复与释放租约也使用当次 Task 事务权威。实际工具、步骤转换与唯一 Gateway 仍由宿主显式登记。

公共 Runner 的根计划、准备政策及准备／执行区间交接前读取，在一次原 Native 参加者内逐次核对 scope、持有者、计划和资源来源，避免同一次观察反复开启权限事务。已有 Native 的调用继续复用该连接；旧 `nativeScope=false` 消费者保持原路径。此窗口只读，不调用持有者的 no-op 更新，不包裹预算提交、计量交接或业务／模型执行。原主体锁、逐次复权、5 秒仓储事务与原计量起点保持；观察耗时仍计入累计资源，不缓存授权或用扩大额度处理 unknown。

原资源来源检查直接采用本次 Native 持有者校验刚读取的 Run 来源字段；两步间没有写入或外部回调。原输入收据、父 Run、原计划及末次持有者仍逐项核对，返回字段不作为后续调用的授权缓存；旧根读取保留原独立查询。

严格资源工厂的准备交接及执行区间轮换，将原持有者／计划／来源观察与随后原 `access→policy` 前置读取放在同一有界 Native。普通 work 目的的完整计划／来源部分按一次有界原读取组进行首尾当前授权，减少组内同目的的重复完整 access；组外当前授权保持原位。读取结束后才进入原账的独立写事务，close/open、计量样本、marker 和 ledger 写入不进入读窗。未显式装配此能力的旧消费者仍走原独立读取，读窗异常不回根或重开原区间。

计划／来源组只由原 strict 工厂发给原消费者的不透明参加者启用，私有登记核定原仓储实例和事务边界，任意同名方法、子类或请求布尔值均不生效。首尾分别调用原完整 scope／action／identity 权威，并核相同 scope、绑定及 Task；组内保留 Task／Run 所有权、状态、取消、修订、holder／fence、期限、计划 schema／hash 与原来源 receipt／request／parent／origin／额度上界校验，末次按当前时钟重验。原 planAuthority 使用同一 Native，所有数据完成出口复权后才交出，不保留跨读取授权。原 reconciliation 政策在 preparation、metadata 之后，另用独立参加者读取空期限 accounting 的计划／来源，首尾均为原 settle_released_run 权威；终态、已释放和仍持有的原行条件不变，不以当前新工作准入抹除旧账。非空期限、recovery_time、准备阶段 requirePrepared=false 及外部 controlResourceOrigin 保持原完整路径，不因查询失败切回旧路径。两个目的不互授权限，不开放一般 callback、业务／模型／金融调用或账写入，5 秒事务及原15秒计量不变。

准备阶段使用单独的 strict 私有参加者，绑定原 preparation 实例、计划仓储与事务边界。begin 只有连续的执行资格／定义／来源读取按 work 目的进行首尾当前授权；没有提供定义时仍读取真实保存计划。admission 及后续 predecessor reconcile、marker、initialize、reserve 和关联更新保留原复权与写入边界。原 measure 在已持有的 writer Native 内，依次完成 settle 目的保存计划读取及其出口复权、work 目的来源读取及其出口复权，再调用原 admission；settle 使用 originalOnly，不替换为活跃计划准入。accounting／已释放原结果和外部来源参加者继续旧路径。读取失败不交出半成品、不回退，采样位置、ceil、原收据摘要、CAS 和提交后交付不变。诊断的 preparation_initial_read 只计最前一段纯读取，不代表整个 resources.begin 的成本。

`public-tenant-task-authority` 在已锁定当前主体的 PostgreSQL Native 上显式采用两组有限只读投影：canonical scope 与 Task 原归属、canonical scope 与原 action policy。两组各自核前后真实身份，外层保留两轮动作复验；相邻身份边界仅按下节明确合并，主体锁及事务末次复验不变。原宿主 `assertTaskAction` 位于两组之间，不跨此调用复用 scope 或政策。LEFT JOIN 分别保留缺 scope、缺 Task、缺政策的原拒绝语义，原归属谓词、到期、JSON 权限和 revision 校验不变。普通 ORM／根读取及其他 scope 消费者保持原实现，查询失败不回退或缓存授权；此投影不改变事务、计时或原账。

同一 Native action.resolve 的两轮 owner 入口，可消费外层刚实读的身份一次。权限名称回调在本轮身份实读之前求值；身份交出后到 owner 消费之间只有同步校验，没有 I/O、await 或宿主回调。凭据绑定原 Native／identities／exact 检查实例、当前 resolve、taskId／operation 和轮次，消费后删除，未消费便跨微任务失效。并发和嵌套 resolve 使用独立调用上下文，不能交换凭据；请求 context、同名方法、子类或伪造对象不能选用。owner 出口、宿主业务校验、policy 前后身份、两轮政策对照及最后独立身份实读均保留；本次没有合并 policy 出口与 final 身份，因为原 Promise 返回链存在等待边界。root／legacy 继续原路线，已选凭据失败不回退。不把身份或授权保存在请求／事务缓存中，也不改变任何写事务、账或计时。

正式 tenant Native 的 `resourceScopes` 对 write／read／settle／settle_released_run 采用一次完整 action 作为本次受权读取：完整 action 从两次减为一次，宿主业务检查从四次减为两次；留下的一次 action 内两轮 owner→host→policy、现场身份与最终权限／到期检查均保持。scopeId 仅从两轮已通过完整归属谓词的真实 owner 行取得，两轮 policy 实际读到的 canonical scope.id 也必须分别与它精确相同且非空；第二轮 host／policy 后、原 final identity 前还按原归属谓词重读窄 Task 行及关联 canonical scope 原字段，拒绝同 Native 内归档或改变 scopeId／owner／audience，不增加第三次 host。最终身份与政策核对通过后才交付。模块私有一次结果绑定 exact Native、identity、factory、当前调用、任务、操作和目的，消费即失效；嵌套／并发调用隔离，不接受请求字段或同名方法，也不缓存跨读取授权。交付处再次确认原 grants 仍登记同一 Native authority、请求未关闭，并按当前时钟解析 context。root／legacy／recovery_time 保留原前后完整 action、Task 查询及恢复租约核对；已选新路径失败不回退。写事务、租约、原账和计时没有随该读取语义调整而改变。

宿主先调用 `ports = bound.measuredEffects(db, transactions, originalRootObservationOptions)`，再把同一 `ports.actions`、`ports.execution` 与 `nativeEffectReads: { authority: ports.authority, tools: [{code, version}] }` 一起传给 `createPublicAiTaskMeasuredRunnerPorts`，仅登记该宿主的非模型、非确认工具。权威凭据由原 tenant bind 私有登记，绑定确切的数据库、strict boundary、actions 与 execution 生产者；同库其他参加者、额外拒绝包装或同名方法不匹配时明确拒绝，不能跳过其限制。工厂创建的精确 Task／evidence 实例与 strict boundary 绑定一次参加者，不能用同名方法或请求标记启用。所有非A/B根动作继续使用宿主显式传入并冻结的原观察选项；工单沿 `TICKETS_AI_TRANSACTION` 的 ReadCommitted／maxWait 2500／timeout 15000，不能因选装而改变metadata、claim/release、recovery及交付路径。A段在一个5秒 Native内执行原 transition_task 授权、Task归属及原Step/actionId/工具版本/inputRef读取。工具登记解析在A段退出后执行。B段在clarifications读取后独立进入另一Native，现场执行原 bound.actionOn、绑定比较及assertExecutable的Task/Run/租约复核，退出后才调用真实execute。A不授予B权限，两段不缓存或减少原完整action；模型、confirmation、未登记工具及legacy保持原路径，进入新路径失败不回根。marker/artifact/账写、工具/模型回调均不进入这两段；capture原起点、signal、工具排除规则和5秒/15秒额度保持。可选有限 `effectDiagnostic` 分别标出step读取、工具登记、仓储capture入口和执行前读取，不能把整个effects.execute耗时称为仓储capture耗时。

[已保存计划的资源政策读取](src/runtime/runner/persisted-plan-resource-policy.source.ts)仍先核原准备政策、再读取获权Task元数据，随后读取计划和原资源来源。宿主可显式提供 `actions.readMetadataInTransaction(taskId, tx)`，在同一原 strict 参加者中调用当前 `bound.actionOn(tx, taskId, 'read_metadata')`。原metadata仓储保留前后权限与绑定检查，空行或查询失败也先复权。只有原仓储登记此能力、准备和计划参加者齐备时，正式资源工厂才把这组读取及 ledger 的 `access→policy` 前置接入一个5秒 Native；不通过同名方法猜授权。缺件的旧宿主在装配时沿原根路径，已进入Native后的错误不能回退。

该只读观察在 initialize/reserve/rotate/record/reconcile 等原账提交前结束；普通计量与原账核对保持各自模式、原保存上限及指纹。原写事务、Task/Run锁序、CAS、逐份收据结算及交付前复权不变，外部evidence/Gateway/financial和业务回调不进入观察。原准备与步骤的15秒区间继续包含观察耗时，不能以此重发unknown或重置累计额度。

`load` 的当前访问、原政策、Task、预算及持有者读取也在同一个已显式登记的观察内完成，最后重新比较当前授权绑定。它不预占或结清资源；未登记参加者的旧宿主保留原根读取，已进入 Native 的异常不能回退。

原 ledger 的初始化、预占和逐份结清提交后，预算回读与原交付复权也使用同一已登记的只读 Native；原写事务已在此前结束，三个资源仍各自结算。Run 释放沿原 `release_run` 前置权限、独立 CAS 和交付复权；释放后的 `completeAfterRelease` 仅把原 accounting 持有者观察与 `access→policy` 前置合入一个读 Native，随后仍由原独立写事务锁 Task→Run→budget、采样并结清。开始时间、工具区间扣除、5秒事务和15秒区间保持，交付失败或超时仍按原键处理 unknown。未显式选择此观察的旧装配保持原路径。

[原工具计量收据](src/runtime/runner/task-run-evidence.repository.ts)逐份在一次只读 Native 内核当前结清权限、原计划、Artifact／Charge／Step 绑定及末次持有者，不合并资源结算或改变证据哈希。发现原 Gateway 调用时先退出观察，再从当前授权开始走完整模型收据路径；财务证据读取不进入这个 Native。原 capture、业务执行及 ledger 提交继续使用各自边界，读取失败或提交应答不明不允许重发动作。

执行前的 scope／计划／Step 与资源原收据定位也沿正式 strict 工厂显式选择只读观察；工具目录查询留在前后两组读取之间，模型准备和实际工具调用不入窗。capture 的时钟从第一组读取前开始，原 marker 和 Artifact 各自提交后重新核交付权；原准备／编排计时收据的前后授权与哈希保持。工单宿主另显式把 Runner 的 `readMetadata(taskId, tx)` 交给原已登记的 `read_metadata` 参加者；未登记能力或 Native 已失效时拒绝，省略 tx 的旧调用保持原路径。

逐份 ledger 结清的外部证据先在观察外读取，再核原 charge 与 `access→policy`。正式 strict 工厂持有原 `TaskRunEvidenceRepository` 时，可将该实例的非模型原收据读取与这段前置合为一个5秒 Native：模块私有登记核同一数据库、scope／计划权威及事务边界，ledger 另核同一政策来源，不接受同名方法、子类、可注入回调或序列化标记。无外部 controlResourceOrigin 的 exact 原实例，其非模型收据组按 settle 目的首尾完整当前授权，保留原计划、Artifact／Step／Charge 绑定、哈希、长度与计量和各处 held 行检查。它与后续 accounting 政策组分别完成出口复权，不共享授权；三个资源仍分别提交、分别交付复权，原计时和15秒区间不变。`overhead:`、`preparation:` 与未登记外部证据保持原路径。读到真实 Gateway 标记时完成当前读组出口核验，仅返回内部路线信号，退出 Native 后从当前授权重新走完整模型收据；查询异常、失权或 unknown 不能触发回退，Gateway／financial 与所有写入均不进入这个观察。

- `task-steps` 将原 Step 登记、转换和回执接到同一 Runner。实例要求宿主的原证据、当前动作与收据权限、明确发布的工具及版本。写入复用原事务和原 CAS，重开只观察已登记 Step；提交后撤权保留原操作待核对。
- `task-measured-effects` 在实际调用前保存原开始标记，测量原注册工具的活动时间与正文 UTF-8 字节，并与同一 Runner 资源账结清。恢复只读原 Artifact。模型步骤须接原 Gateway 调用准备与同一账本的 `readDispatch`，该模块不会选供应商或派发模型。
- `gateway-admission` 提供租户级原调用的 `admission` 和 `dispatch` 参加者。使用同一严格 Task 事务边界和当次 `identities`，新建与领取须先绑定原 Invocation、当前主体、配置及期限；只有原令牌可以记录其终态。实际发送仍需原 Gateway 的路由、单账和末次授权。
- `public-tenant-gateway` 将已发布文本步骤的原输入、当前路由及预算接入 C03 和原单账。向 `createPublicTenantTaskGateway` 提供同一次已绑定的 `public-tenant-task-authority`、同一个 Task 边界、进程共享容量门、当前预算动作／权益判断、正式连接和注册协议适配器。将 `invocations`、`tools` 和 `dispatchEvidence` 交给原 Runner 测量。`recovery` 只按原调用读账，或按原已证明的未发／用量办理释放与结清。
  - [平台托管](src/runtime/budget/public-tenant-gateway-accounting.ts)要求租户已经采纳有效的金额费率。[价格读取](src/runtime/budget/prisma-gateway-price-store.ts)沿 `platform-rate:<原价格记录 ID>` 比对原平台审核的场景、模型配置、价格版本、计费维度、有效期和来源摘要。调用过程不能代替租户采纳价格。
  - [宿主](src/public-tenant-gateway.ts)可注入服务端 `readCertifiedInputBound`，类型为 `TenantGatewayInputBoundSource`。只有本次调用尚无原凭据时才查询。入参限于范围和调用定位、登记与意图摘要、配置摘要、价格版本和摘要、输出上限、适配器输入摘要。该只读查询不接收正文、凭据或数据库事务，不得发送模型请求。返回值须符合[输入上界合同](src/runtime/budget/gateway-pricing-evidence.ts)，逐项绑定上述入参，提供来源、版本、文档摘要、有效期及正数上界，方法为 `certified_tokenizer_bound`。
  - 查证前后在原任务事务中核权。原凭据只能读取，不能用新值覆盖。缺少有效证明时拒绝新金额预留。供应商估算不能替代该证明。预算事务复核本次派发准入和期限，既有回执、释放与结清继续按原键处理。企业自带密钥沿用调用次数额度，供应商自付费用不受该次数额度封顶。
- `model-configuration` 的 `createPublicTenantInvocationConfiguration` 读取原租户模式和加密 BYOK 连接，平台托管连接沿 `PrismaPlatformModelConnection`。两者均需当次执行权。管理设置、正常请求路由、场景输入发布、有效能力证明及正式费率／输入上限由现有授权入口提供。
- `model-adapters` 注册原 Chat Completions、Responses 和 Messages 编解码器及受控 HTTPS，从服务端挂到同一 Gateway。普通文本和流式沿原错误、取消、用量和终态合同。媒体、结构化结果及 Embedding 探测按显式协议选项启用，仍须当前能力证据。业务工具由其 Core 贡献，不从模型文本注册。
- `public-tenant-task-authority` 用原签名请求、原主体锁和已保存的 Task action policy 提供当前动作与同事务复核。宿主必须固定实际权限、已发布场景和对象来源，注入真实 `assertTaskAction`、`assertReference` 和数据观察，并在请求结束关闭请求绑定。此入口不登记 HTTP 或任何默认场景。
- `public-ai-work-center` 将 `PublicAiWorkCenterModule.register` 接到选装宿主原 `PlatformServerModule` 和 Client。用 `withPublicAiWorkCenterHttpAccess` 和 `createPublicAiWorkCenterOpenApi` 登记同源权限与接口。工作中心入口须有完整租户数据范围与 `system:params:manage`；首次明确创建对话，在原主体锁与同一事务内登记真实 tenant scope、会话及原操作收据。尚无 scope 的历史/政策读取只返回正式空页/未发布，读取不创建记录，查询异常或不匹配的 scope 仍拒绝。文本执行另需在期 `ai.native.use` 订阅权益、已保存的 BYOK 配置、显式文本检测许可和有期限的计划政策，再沿受理、Task 创建和显式启动执行原文本挑战。公共结果只返回原诊断结论。保存、启动或派发失应答时按原定位读取，`reconcile` 只采用原 Run 和效果证据。
- `runtime/budget/public-budget-ledger` 供正式 Gateway 接入原预算账本。新预占和派发需要同一个 Task 事务边界；平台预算、费率和额度 HTTP 本身只管理原政策及人工操作收据。
- `runtime/original-result-reads` 和 `runtime/original-task-recovery-read` 只观察真实原结果；租约、审批、原账和发布字段仍由原权威核对。缺当前授权或原证据时不可用。

工作中心与受控 MCP 的公共读取使用 `@rental-os/platform-contracts/ai-work-center` 的 `AI_PUBLIC_WORK_CENTER_ORIGINAL_READS` 和 `AI_PUBLIC_WORK_CENTER_SCHEMAS`。其中 Task 摘要、Task 结果、会话摘要、会话原结果均只接受定位字段。已安装的公共诊断仅办理 BYOK 文本检测。平台托管执行需接入经审阅费率与原调用的可信输入上限，其他业务场景继续由 Core 提供。

默认首页使用的 `POST /ai-native/task-center/textPreparation` 沿原工作中心主体和数据门禁，只观察原 `ai.native.use` 权益、有期限的发布政策、当前配置和原文本许可。响应只说明能否准备新工作，`execution` 始终为 `not_granted`。原记录独立可读；此观察不建立会话、Task 或预算预留，不解密凭据、不调用模型，也不替代正式受理和派发核验。

公共文本会话在创建时由服务端保存能力版本，新增轮次在准备、事务重核和CAS中验证该绑定；调用者不能传入或改写版本。列表和详情同时返回版本及其可用状态，缺版本的历史头不从当前注册或后续轮次回填，也不继续受理新请求。同一admissionKey的已受理请求先走原收据读取，历史原请求、Task和结果仍按原ACL观察，不能用换键或新会话重试unknown。

该生产者要求[公共数据候选0.2.2及配套Client](../ai-native-data/README.md)。新页面能读取旧服务的响应，但服务端和公共工作中心页面须成套更新；旧页面的严格schema不保证认识新增字段。当前变化只约束既有文本诊断会话，未实现业务Core的coreId、presetId、templateDigest绑定或企业模板执行接线。数据候选号不代表服务包已发行，完整构建与实际迁移仍须在正式交付前核定。

`start` 和 `reconcile` 的 `AiPublicTaskExecution` 返回原 Task 快照。Runner 要求人工接管时，快照附带 `runner.nextAction = manual_handoff` 和原运行计量观察。`pending_original_time` 表示该 Run 仍有待核的活动时间占用。已核结果通过原 `resultId` 读取，Task 状态继续按原快照展示。调用方应保留原定位并交人工核对；合同不会为此授予重新启动或重派权限。

## Core 宿主的 Task 状态提交

### 协作计划与原 Task 核验

`collaboration-plan` 发布固定续租模板、计划提议校验以及协作创建、节点派发和原待办意图的稳定键。服务端先选模板和单／多模式，再校验闭合的模型提议；同一计划内只有一个汇总负责人，专业节点最多三个角色，每角色最多一个补充节点。已知派发和结果待核的节点在修订时都保留原节点及依赖。

原租户 Task 权威提供两个服务端同事务参加者。`prepareCollaborationPlanOn` 要求拥有该 Native 的原主体授权，核对负责人 Task 及已关联的专业 Task 是否属于同一真实 tenant AI scope、同一原发起成员、固定场景及预期创建键。持久化消费者须在同一事务以当前修订与领取竞争，并从原存储读取既有计划与所有可能派发记录。`observeCollaborationGrantSourceOn` 提供原会话引用和受限期限候选，供后续单次委托存储使用。候选期限取已确认任务期限、访问授权、数据库会话和原动作政策中最早的一项。

`collaboration-persistence` 在原 Task 创建事务内登记根协作与单次委托，追加不可变计划、同 scope 节点及原 Task 派发关系。计划修改、取消和派发登记共用根行锁及修订；同次计划请求失应答后按原修订和输入摘要读取已接受结果。派发租约最多30秒，只表示调度持有者，不能替代原 Run 租约或证明外发结果。当前读口重新检查节点来源权限，响应不含会话与委托定位。

工厂必须绑定当前请求的原 tenant 权威及同一严格事务边界；`registerRootOn`／`registerDispatchOn` 只在原创建的 `registerActions` 完成后参加同一 Native。原成员显式重新认证续接时，先核原 Task、Step、Run、批准消费、资源占用和 Gateway 原账已无待核效果，再撤销旧委托并生成原操作键的新委托；不会清空额度或重派。取消只撤委托、停止新工作，既有 Task 和收据保留。普通 Native 仍为5秒，未改变原计量事务边界。

本节接口目前用于服务端装配，需要公共 AI 数据 `0.3.1`／SDK `0.3.2` 的固定迁移和物理观察。开启执行前仍需接入真实 Core 来源、模板政策、后台原会话复权及原预算准入。请求绑定对象不能交给 worker。原 Task 状态的输入等待、批准等待分别沿 `waiting_input`、`waiting_confirmation`；依赖子结果使用原 `waiting_external`，实际挂起、恢复与结清仍需调度消费者接入。

`collaboration-resource-budget` 与 `collaboration-model-budget` 分别给原资源仓储和原 Gateway 账提供同事务总额门禁。装配者从已确认、不可变的原输入读取根总限额与专业任务合计限额；专业上限必须小于根上限，差额留给负责人。两种工厂绑定同一数据库和严格事务边界，返回的参加者凭证不能由普通对象替代。资源凭证通过 `createPublicAiTaskRunnerResources`／`createPublicAiTaskMeasuredRunnerPorts` 的 `collaborationBudget` 传入；模型凭证通过 `createPublicTenantTaskGateway` 的同名选项传入。续租场景漏接时拒绝记账准入。

原资源账所有写路径按原主体 → tenant AI scope → 协作根 → Task／Run／原预算的顺序取锁，预占及时间区间轮换在同一事务核总额；原未知占用继续计入，原结清不受新工作额度门禁影响。Gateway 仍使用唯一预占与流水，沿原 Run／Invocation 关系统计根与专业 Task 用量；释放必须有原终结流水，unknown 仍保占用。金额、calls、tokens 不混算，原单任务配额与原租户财务政策同时生效。这些工厂不创建后台作业、不构成真实并发或模型验收。

协作用量读取、新预占和派发共用原调用与预占的逐笔核对。首次预占只允许当前登记的调用等待入账。派发还要核对同一调用的待派发额度。其他调用缺账或配置版本不一致时，余额显示为待核，停止新派发，原结算仍用原操作键办理。

从正式出口导入安全提交工厂，并复用同一请求的绑定和 Task／Step／Gateway 事务边界。

```ts
import { createPublicAiTaskTransitions, createPublicAiTaskRunnerOutcomePort }
  from '@rental-os/ai-native-server/task-transitions';

// authority 来自当前原 Guard／ALS 下 taskAuthority.bind(request, signal)。
// tasks 是相同权威、数据库和严格 transactions 的 task-persistence 实例。
const transitions = createPublicAiTaskTransitions({ db, transactions, authority });
const taskOutcome = createPublicAiTaskRunnerOutcomePort(transitions, tasks);
// 将 taskOutcome 交给 createPersistentAiTaskRunner 的原装配。
// 请求结束后沿原 finally 关闭 authority。
```

宿主仍须提供真实的 `assertTaskAction`、`assertReference`、主体锁和数据观察。工厂先核原动作，在 Serializable 事务中进入原 Native 参加者，再按原 Step 事实、Task revision、Run lease/fencing 和事件游标提交。启动使用 `transition_task`；原结果聚合与 external 恢复使用 `read_step_terminal`，事务内通过同一绑定的 `actionOn` 读取，提交后再次核结果交付权。

宿主可显式选择 `createPublicAiTaskRunnerOutcomePort(transitions, tasks, { observeMetadata: true })`，把终态提交前的原 metadata 与 `read_step_terminal` 观察放入一个5秒 Native。此选项只接受正式转换工厂持有的参加者，metadata 由同一请求权威下的原仓储读取，保留前后 `read_metadata` 及空行／异常后的复权。观察结束后才进入原写事务；提交和交付仍各自核当前权限，waiting_external 的 resume 与终态仍是两份原 CAS 收据。省略选项保持原路径。

`createPublicAiTaskTransitions` 可选 `diagnostic` 仅在每个 Native 结束后给出固定阶段、耗时、有限错误码和写入尝试／回调完成标记，不传对象定位、正文或授权内容。它用于区分观察、原提交和交付失败；外层 Runner 的5秒等待与原编排剩余仍同时生效，诊断结果不证明回滚或允许重发。

Runner 原有可选 `diagnostic` 同时观察准备计量的原单时钟样本及交接的有限失败码，用于区分区间超额与原事务错误。剩余额度不足时还报告原 remaining 样本的总时长、已排除工具时长和原预留，不增采样或改变舍入。该回调不停止计时或补建收据；报告失败不影响原结果，未知仍只能查原键。

轮换参加者的可选诊断只报告相邻检查点耗时：读窗进入、原计划与来源、access／policy、读窗关闭、writer 回调进入及原 close 前读取。进入读窗的时间还包括 strict 前置核验，不能当作纯连接等待；这些检查点使用独立观察时钟，不改变原 close/open 的采样、权限或提交顺序，也不提供恢复或重派依据。

`transition(command)` 接受原 taskId、expectedRevision、目标状态、reason 和完整 lease。它仅处理 queued／running／waiting_external 的原 Runner 转换，目标为 running／succeeded／partially_succeeded／failed／waiting_external。人工输入、批准确认和取消仍走各自原专用仓储。公共工作中心使用同一工厂。

提交应答丢失或提交后撤权返回 `AI_RESULT_UNKNOWN`、`retryable=false`、`nextAction=reconcile`。保留原 Task／Run／Step 定位，通过原 `task-persistence` 和 `task-observation` 读取事实；不得换键重派或以错误证明回滚。该出口不写业务结果或模型金额账。

### 原计划的结构化成果

`TaskPlanObservationReader` 与 `createPublicTaskObservation().plans` 从[原计划观察](src/task-observation.ts)读取持久 Task／Run／Step，保留保存的 planHash、taskRevision、registrationRef 和原结果定位。原 `read_metadata`、`read_events`、`read_step_terminal` 权威围住同一只读快照，交付前再核当前权限；不创建计划或执行账，也不调用模型。

交付使用 `@rental-os/platform-contracts/ai-task-plan` 的 `AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.schema.parse(output, taskId)`，与Core贡献的 `original-task-plan / workflow` 共用同一严格载荷。schema不承担身份或来源授权，Core的原读口与前端当前范围／水位检查继续保留；超限、未发布及已清理分别表示，计划和步骤状态不推出业务成功或财务结清。这里只提供真实数据接点，实际通用视图须由共享后台适配，其他结构化成果须有各自原生产者。

### 目标结果核验的 Core 接入

`@rental-os/ai-native-server/task-observation` 的 `TaskGoalVerificationReader` 统一读取原目标条件、计划图、步骤和成果绑定，实现见[公共目标核验](src/runtime/task-goal-verification.reader.ts)。Core 只登记自己的 `TaskGoalEvidenceSource`，读取原业务事实及收据，不复制 Task 核验流程。

- 来源按准确的 Core、能力 ID／版本、条件种类、证据规则和原输入／Step 来源登记。Step 来源还须声明准确工具代码／版本。重复登记、缺少工具或不兼容的证据种类拒绝；不存在的来源明确 `unavailable`，不根据名称、URL、模型文本或当前 Core 版本猜测历史语义。Core 升级须保留旧版本的实际读取器，新增兼容版本须明确登记。
- 公共层固定原计划的当前有效节点和 Step；分析成果须通过原结果仓储核 Artifact、内容摘要和完整计量，Core 再核源材料及 ACL。原输入交付由 Core 读取准确请求／回答收据，正式业务提交由原 Core 收据证明，不能拿 Step 成功替代。输入资料是脱离内部快照的只读消费材料，不赋予读取或执行权限。
- 首读及交付前复读已核实来源；临时读取失败或不合法证据仅撤下对应条件，其他独立条件仍可见。当前主体／范围拒绝、Task／计划修订变化或同一证据内容变化撤回整份观察。复读转为不可用、待核或过期时同步降低该项状态；只有全部已声明条件可核实才标记 `satisfied`。复读不是重试执行，整条读取沿原5秒等待与取消边界，来源须响应传入的 `signal`。
- 公共工厂 `createPublicTaskObservation` 可显式传 `verification: { db, sources }`，同时提供 `planDb`；三个数据库引用必须是同一选定实例。其 `verification({ taskId }, signal)` 复用当前读权和原计划读取。需要投影原人类目标的 Core 可直接创建 reader，`readPlans` 仍须消费同一原数据库、原输入和当前权限。该接点不自动新增 HTTP、Guard、菜单或业务写入。
- 受限来源场景通过 `verification.resultSources` 传入原成果仓储的来源复核参加者。销售助手核验模型交付前须在同库复读原客户、订单、知识权限和各岗位来源。缺少参加者时对应成果不可核实。

当前证据合同覆盖分析成果、原输入草稿和原 Core 提交；`external_terminal` 尚无终态证据合同，保持不可核实。核验不更改 Task 状态、不结算金融账、不调用模型，也不表示任意 Core 已完成实际接入。原 HTTP 响应 schema 不变，新增单条件校验复用[公共目标核验合同](../platform-contracts/src/ai-goal-verification.ts)。

### 原输入交付的 Core 接入

同一 `task-transitions` 出口提供 `completeOriginalInputDeliveryIn` 和 `readOriginalInputDeliveryCompletion`，实现见[原输入交付参加者](src/runtime/task-original-input-delivery.ts)。这是租户范围内、单一 `scheme_output` 条件的原人类回答交付接点。多条件、正式业务提交、外部终态和已开始执行的 Run 不走此入口。

- Core 在自己的原业务事务中，先于业务父锁进入同一个 `createAiTaskTransactionBoundary`，再以同一 Native／正文视图调用交付入口。`withRequiredHeldAiTaskTransaction` 核真实持有的参加者；即使旧宿主允许未选择 AI 的普通业务，也不能跳过本交付授权。异常必须传出，使业务与 Task 的修改一起回滚。
- Core 提供当前原业务权限、准确操作／结果定位及完整原输入和人类回答谱系验证；版本、金额、审批及行业事实仍由 Core 裁定，不能提供恒真验证器。平台核冻结目标和条件、原输入修订／摘要、未启动后继、原 Run／Step、累计计量、Task／Run CAS，并写原 `task.transition` 事件中的 `originalInputDelivery` 见证。没有新队列、执行账、模型调用或金融结清。
- 恢复先通过 Core 当前原收据权威读取准确业务结果，再调用只读完成观察。没有准确事件只表示完成未观察到，不允许补写、换键或重做业务；模型文本、方案存在或页面状态均不能作为完成证据。

此公共实现不导入 Rental／CRM／多式联运，Core 及能力标识来自已保存目标。当前实际源码消费者为 [Rental 原报价适配](../rental-legacy-ai-server/src/runtime/scenes/saved-quote-completion.ts)，其旧专属事件仍由适配读取。其他 Core 接入仍须提供自己的真实业务权威；公开接点和类型通过不代表这些 Core 已完成接线或实库验收。

## 审批、知识与保留

`createPublicAiTaskPersistence({ resultSources })` 对续租协作正文新增强制来源门禁，原单项/批次读取均在交付前复核服务器完整输入依赖，模型删除引用不减少权限。缺少参加者、版本不支持或来源撤权拒绝正文，unknown保留无正文状态；其他场景保持原读取。见[原结果读取器](src/runtime/runner/ai-task-result.repository.ts)。来源清单持久化与真实Core/知识参加者仍须装配，不能用恒真回调代替。

原动作批次协调由正式 `runtime/goal-delivery-coordinator` 出口提供。`createApprovedCommitDispatcher` 必须装配 `originalOperations`，从原 Core 的既有操作、Task／Run／Step 与收据权威读取当前状态；定位同时绑定租户、原运行、步骤、能力版本、载荷摘要和原幂等键。没有原来源时拒绝构造，不保存内存执行账，也不提供本地 `recordReconciledOutcome` 改写 unknown 的入口。

原来源的 `assertCurrent` 负责当前读权与准确收据复核；`assertDispatchableIn` 必须使用提交通道传入的同一原事务，锁定并检查原步骤／租约／操作，幂等动作与原收据仍由 Core 原子提交。空查询、TTL 或超时不能证明未派发。提交返回值须再次与当前原收据核同；已进入执行器后的异常、收据失配或复读失败保留 unknown 和原核对口，停止后续步骤。GUI 围栏与业务依据在事务内执行前再次检查。该接点不自动装配宿主或登记业务能力，真实 Core 参加者和原 Runner 的生产配对仍须明确提供。

- [approval-persistence](src/approval-persistence.ts) 和 [runtime/public-approval-persistence](src/runtime/public-approval-persistence.ts) 复用原提案版本、批准、单次消费、CAS 与原收据。宿主提供原对象权限和同事务业务参加者。
- [knowledge-persistence](src/knowledge-persistence.ts) 保留原知识版本、索引、来源 ACL、记忆与撤回规则。源文件及读取权威由宿主显式注入。
- [platform-retention](src/platform-retention.ts) 和 [runtime/platform-retention-http](src/runtime/platform-retention-http.ts) 使用原删除账、正文保护与恢复屏障。观察保持只读，维护在原 Native 事务中末次核权；提交未知按原键读取。
- [task-observation](src/task-observation.ts) 按当前权限读取原 Task、事件及保存计划；[runtime/public-rental-adapter-ports](src/runtime/public-rental-adapter-ports.ts) 提供 Core 适配需要的窄事务与结果端口，其源码仅依赖公共合同与服务。

`TaskPlanObservationReader` 使用原 `read_metadata`、`read_events`、`read_step_terminal` 权威包围一次 RepeatableRead，只读原 Task／Run／Step 和 `AiTaskRunPlan`。保存计划按原哈希校验，登记状态按原 actionId／工具版本关联；不读取或执行动作输入、模型结果和审批正文，不从当前配置补造历史计划或资源额度。原正文保留标记只显示内容已清理。运行／步骤超出合同窗口时返回 `limit_exceeded`，不交付局部成功。原人类目标由所属 Core 在当前原输入 ACL 下独立供给，不能从模型回答或预设目标回填。

[原计划仓储](src/runtime/runner/task-run-plan.repository.ts)可在同一 `AiTaskRunPlan.payload` 保存正式 `goalPlan`，不创建第二份 Task、计划表或执行账。宿主的 `prepareGoalPlan` 仅为新计划提供原来源绑定，已有计划不补填；带绑定的计划在发布和每次新工作检查时必须经过 `authorizeGoalPlan`。旧宿主仍只需原授权和准备端口，缺少新绑定权威时不能执行扩展计划。JSON 入库前重验封闭 schema 与原指纹；准备阶段从同一原对象 schema 明确排除 `taskRevision` 和 `goalPlan`，不取得目标执行权。原结果结清及恢复只读沿原政策，不能拿当前新工作配置抹去旧占用。

计划观察可呈现保存的目标定位、版本图及预期完成条件。目标正文不复制到计划，原输入被清理后也不能从计划还原；图上的保留标记和 Step 状态不构成目标核验收据。实际完成条件验证及局部重规划的发布仍须所属宿主的原证据与当前权限。

`createPublicTaskObservation` 可显式传入同一个所选数据库的 `planDb` 后使用 `plans({ taskId })`；省略时该读口明确不可用。只读计划不是新执行、通用规划器、目标完成条件或 Gateway 财务额度。公共工厂不默认登记 HTTP；业务宿主仍需配对当前 Guard／DTO／OpenAPI、当前对象授权和敏感正文读取审计。

## 源码与构建边界

[公共保留清单](public-source-files.json) 列出本包的 TypeScript 源、metadata、构建配置、装包函数和说明。入口清单继续标识原7个后继出口，已在正式 metadata 中完整登记；投影仅接受与之完全一致的声明。通过 `projectPublicAiServerSources(sources, ts)` 取得同一次固定公共投影，再以所选115模型 Client 编译和装包。

直接宿主见 [公共 API 选装入口](../../apps/platform-api/src/ai-main.ts)及[公共数据准入](../ai-native-data/README.md)。服务端依赖公共 `platform-contracts`、`platform-server`、NestJS Common、Ajv、Ajv Formats、Zod 和宿主的 Prisma 5.22 Client。包本身不提供依赖默认混合 Client 的构建钩子，固定宿主构建沿 [prepare-platform-public-ai](../../scripts/prepare-platform-public-ai.cjs)。

业务兼容源码和测试由[独立 Rental 仓库](https://github.com/JinPen-G/Zelo-rental-core)维护。源码迁移期间保留清单外的旧叶供固定对照，统一移除由集成方在原兼容验证闭合后办理。公开使用只依赖清单内的源码和正式出口。

`collaboration-policy` 校验有限并发、期限、纯读重试、角色配额、上下文/输出、模型总额与专业份额，并把创建时政策保存在协作根。`createPublicAiCollaborationBudgets` 从该原快照绑定两类原账参加者；补充分析与同角色首节点共用角色额度。`collaboration-settings` 的读/保存/停用沿原租户配置主体参加者办理，宿主须检查真实路由和工具登记；未提供这些检查不可启用。默认单 Agent，显式多 Agent仍须当前原权限。管理页面和 HTTP 按宿主选装。

协作派发登记、获批待办从等待恢复和 `collaboration-persistence.claimDispatch` 都在原 scope 和协作根锁下核对并发。等待人工时释放空闲槽，未决步骤、可能生效的动作和外部待核占用沿原证据处理。新分析只接受未开始的原首轮。执行获批待办时还须核对当前审批版本、原动作指纹及未执行的待办步骤。续签和恢复都沿用原任务、操作键和余额。启动证据、资源占用或结果待核时，先核原账。`bindPublicAiCollaborationDispatchAuthority` 返回的领取权威只在原绑定内有效。

续租从审批等待恢复时，宿主将原任务修订和当前业务核验交给 `claimDispatch`，在同一事务内核对并发、恢复原运行并领取派发。旧任务若只完成了恢复，只有核实派发与运行租约均已结束、原分析已结算、待办从未开始且无计量或审批占用，才按空闲计算。再次领取仍要核对当前依据、审批、额度及并发。

`reconcileApprovedWait` 仅供原负责人核对进程中断的待办。以原任务、运行、审批修订和摘要定位，核对原分析、未启动的步骤及原账。恢复等待、回收过期租约和推进围栏在同一事务内完成，恢复后仍须单独确认执行。

`runtime/plan-graph-replan` 按原账扣除已用资源和新计划的步数、模型调用次数。传入 `attestedCheckpoints` 时按 `JSON.stringify([coreId, checkpointId])` 定位。只有在目录内唯一的检查点名才可单独使用。重规划时，直接和间接依赖的保留步骤均需已核实的 `originalReceiptRef`。

审批关口须由宿主在对应能力版本登记 `approvalGate`。新动作使用原关口时，宿主须核对原批准仍适用于当前对象、内容和依据，再在 `revalidatedApprovalGates` 中传入 `JSON.stringify([原关口节点 ID, 新动作节点 ID])`。计划检查通过后仍需原审批消费和实时权限。

### 跨业务跟进的原资料与审批收据

[知识来源读取](src/runtime/knowledge/knowledge-native-sources.ts)沿调用者的同一事务核对当前成员、每个来源的原空间、已发布版本及文件权限。显式选择至多六份片段，结果不超过 64 KiB。未选择资料时不补造依据。返回前复读原片段，执行前仍须调用 `revalidateOn`。

[原审批消费](src/runtime/approval-consumption-persistence.repository.ts)在同一受控事务内提供 `authorizeOn`、`recoverOn` 和 `replayOn`。执行先复核原任务和批准，再由 Core 办理。恢复核对原操作、审批消费和业务收据，未观察到结果不授权重发。这些内部接口不启动任务，不发布 HTTP 路由。
