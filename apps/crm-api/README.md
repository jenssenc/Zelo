# CRM API 宿主

当前 PG17 宿主保留固定 `f44b26d6754d1096882dde7209b57cf302bfe49d` 多 Core 装配，并纳入 CRM 收口 `ef1ca69935c900fb6fda6a5ebfb4231b47623a5e` 的 `0.16.0` 业务。迁移沿 [CRM PG17 基线](../../packages/crm-core/README.md)，不采用后续未收口检查点。

[公共事实适配](src/crm-platform-data.ts)供给 Core [事务窄端口](../../packages/crm-core/src/platform-data-port.ts)。默认 L1 来源复用原 Native、Auth 数据、成员分配和自动化/协作账；`createCrmPlatformData(factory)` 可由宿主注入固定版本的 `PlatformFactBridge`，独立平台池或远程来源登记 `createCrmPlatformFactHandlers` 的固定处理器。桥接只传 fact 与普通 JSON 参数，原执行游标和 ID 片段先在宿主解码，不远传 SQL 或函数。

执行列表先按原状态、委托和双游标读取平台候选，再从 Core 本地核当前客户归属、合并及归档条件，过滤后继续扫描补足原分页。共享成员、事件保留、触达待核及移除计数也分别读取本地业务和平台事实，跨界组合释放前复核本地范围及平台版本/摘要；缺源、断线或漂移拒绝结果。业务 SQL 无固定 Schema 前缀，原身份、业务规则与审计仍走正式入口。[固定读口与故障回归](test/platform-data-bridge.test.cjs)不代替独立宿主的实际装配和执行租约验收。

原公共部署准入读取也经该事务端口调用正式 `createPostgresCoreDeploymentAdmission`，避免在 Core 的独立 Schema 中查找公共事实。目标更新沿同源合同改为 `POST /cores/crm/agent/goals/:goalId/update`，修正与查询路由的政策重叠；本域 Controller/OpenAPI/页面已同步，原管理权、修订及操作键不变。该路径用于尚未发布的 PG 组合。

必要 SDK 来源为固定 PG03 `fb436a94773216001d695466c463f74e79574d4f` 的九出口严格闭包，产物只在本树生成；完整 SDK 其他入口诊断另由提供方处理。根锁与 `0.16.0` 版本差异由集成统一对齐，本分支不改根锁。以下旧阶段说明不表示本次 PG17、真实渠道、浏览器或发布已验。

同仓双Core入口可通过 `FEDERATION_PUBLIC_ORIGIN` 静态选装[租户第三方与企业登录](../../packages/platform-server/src/modules/federation/README.md)。同一个Rental认证仓储安装唯一联邦会话参加者，协议入口沿原精确路由、Guard和请求生命周期。浏览器使用同源 `/api`，生产须配置实际HTTPS origin；开发入口只允许其原loopback Web origin。未提供该选项时维持原关闭行为；它不自动选装服务身份或Webhook。

源码已与底座及两个 Core 纳入同一个 Zelo workspace。日常使用根 `dev:prepare` / `dev:api`，沿本树生成 Client、完整包校验和原 Auth/Guard/请求生命周期；不再依赖其他仓或 output 中的源码快照。生产入口及固定包校验保持。

普通源码与固定候选的 `start`／`api` 默认等待 45 秒取得同锁、同端口的本次 API 监听回执。定位启动迟缓时可显式传 `--startup-timeout-ms 120000`，允许范围为 45000～180000 毫秒；成功报告实际等待时间，超时仍关闭本次子进程。该参数只改变单次观察窗口，不自动重试或代替监听证据。按日志区分 Core 装配、生命周期数据库连接、路由映射和监听阶段。

本应用在组合层显式选择 `@rental-os/crm-core`，复用公共平台的身份、Guard、请求上下文、数据库、Core 准入与成员分配。CRM 业务、SQL、迁移和页面仍由独立 Core 包持有；公共底座不反向导入 CRM，也不依赖 Rental 数据。

Core/API/Admin `0.16.0` 候选装配[线索触达与审核](../../packages/crm-core/README.md#线索触达与审核)、[线索派发](../../packages/crm-core/README.md#线索派发与共享频控)、[原邮件反馈](../../packages/crm-core/README.md#线索原邮件反馈)、[线索模板与有界授权](../../packages/crm-core/README.md#线索模板与有界授权)及[有限线索获客序列](../../packages/crm-core/README.md#有限线索获客序列)。客户与线索由一个原持续触达Worker消费，共用运行、步骤、收据、额度、派发和共享频控。待核报告也持久停止后继，unknown只核原结果；线索公共规则生产尚未接入，不能自造来源。SMTP及Worker仍须原开关和真实通道显式选装，真实外发未验。当前数据0.15.0，须已具056迁移及兼容数据语义，56 SQL保持；读范围0.1.0≤version<0.16.0，Core0.15及更早包不能直接读取升级后的数据回退；本候选未安装，不改变当前运行宿主。

[客户维护分群](../../packages/crm-core/README.md#客户维护分群)由同一个CRM实例提供，`segmentAutomation` 的实际动作与执行保留器加入同一公共Automation实例，不新增队列或Worker。每日计算沿原规则/当前委托及同事务围栏，只保存入退组和原计算依据；名单不授触达许可。单CRM和显式双Core组合均登记该真实参加者，缺配套时拒绝组合。实际Worker未运行时页面禁止发布，现有运行包未更新。

[客户维护触发](../../packages/crm-core/README.md#客户维护触发)由同一CRM automation provider聚合原创建事件权威与七类有限维护条件，单CRM和双Core消费同一正式参加者，不跨provider猜测来源授权。原公共Worker在同一原触发事务调用[维护动作](../../packages/crm-core/README.md#客户维护动作)，建立原客户待办或逐关系模板的有限排期；实际派发仍由同一个原持续触达Worker消费，渠道/Worker不可用时禁止发布外发动作；维护日期保存、纠正、撤销及原结果沿同一身份、事务和审计。原触发或外发引用未核去向时阻断合并，日期沿下述受权去向处理。当前候选未安装，不更新在用端口或运行包。

0.10.0已提供[到期依据合并去向](../../packages/crm-core/README.md#到期依据合并去向)，在同一原客户合并事务逐项关闭或保留受权日期，保留来源证明、原历史与收据。沿现有53条SQL，新增JSON来源/引用类别，无新DDL；该版数据读范围0.1.0≤version<0.11.0，0.9及更早读者不能直接读取0.10数据回退。原维护触发和外发引用仍阻断合并；候选未安装。

[人工接管与明确恢复](../../packages/crm-core/README.md#维护人工接管与明确恢复)由同一维护服务提供，接管沿原公共规则停用服务、持久控制事实和共享触达来源观察；期限到达不自动解除。恢复消费服务器保存的当前候选预览、当前原规则修订及显式发布执行权，只建立新的未来版本。控制事实、原范围、配方修订、公共发布、收据与审计同事务，旧运行/unknown继续原结果核对；不新增Worker、网关或发送账。当前候选未安装，原运行端口未更新。

独立 CRM [装配](src/assembly.ts) 和复用 Rental 宿主的[双 Core 装配](src/rental-collaboration.ts) 均提供公共企业工作能力配置与本人能力目录，不再仅依赖零 Core 应用工厂。二者分别复用原租户权限与 Rental 的原经营空间精确投影。服务使用同一认证、数据库、订阅和部署准入；未登记能力模板时返回空目录，不从前端预设生成可执行模板，也不启用模型或另建任务账。

## 入口与事务

`0.15.0` 的 [公共研究Task来源](../../packages/crm-core/README.md#原公共研究-task)消费同一原租户任务权威及严格事务边界，只创建公共Task/Run元数据并保存CRM原版本关联。当前默认单/双Core组合未选装这套公共AI生产参加者，未启动Runner、模型或外发；不能把可选工厂当作宿主已可执行Agent。原来源、明确执行权、原键恢复与移除unknown边界由Core提供，不加入底座分支。

`0.16.0` 的 [原研究Run准备](../../packages/crm-core/README.md#原研究-run-准备)由同一Task来源明确选装完整公共AI Client、当前主体和真实研究参加者，接入原输入/计划发布、claim/聚合转换及累计准备计量。默认组合仍未选装完整Agent，未登记Step或启动Runner、模型/外发，无新HTTP；已保存准备不表示工具或模型执行。原结果与租约收尾继续核本人原引用，期限结束不重置原资源。数据0.15.0、读范围[0.1.0,0.16.0)，56 SQL不变；本候选未安装，不改变运行服务。

`0.14.0` 同一平台实例提供 [agentGoals](../../packages/crm-core/README.md#agent-目标与候选计划)，沿原Auth/Core/成员/数据门槛保存本人目标、受控发现/分群/资料范围、复核与人工处理边界、原问题回答和研究计划候选。十二条HTTP及OpenAPI同源，来源失效后只提供最小定位及受权重填，不返回旧正文。普通目标读写不借agent:run，实际研究工具仍另核显式执行权；默认provider复用原发现来源工厂和分群权威，不授连接或外发。未装配模型、批准或Runner，未变更运行服务。数据0.13.0是原JSON语义升级，55份原SQL字节不变，未执行持久迁移。

`0.12.0` 同一 CRM 平台实例新增 [aiResearch](../../packages/crm-core/README.md#crm-agent-受控研究工具)，提供原客户/线索权威下的选定资料读取。明确选装公共 AI Native `0.2.1` 时，宿主可通过 CRM `/ai` 的 `createCrmAiResearchExecutor` 接入原租户任务权威与计量执行者；当前默认单/双 Core 宿主仍未装配完整 Agent 任务生产、Runner、Gateway、批准或模型调用。本片数据仍0.11.0、原54迁移不变，不修改运行服务或将候选当作已安装。

- [main.ts](src/main.ts)读取进程指定的部署锁，检查 Node 与合同版本后启动 Nest；API 前缀为 `/api`。入口不读取环境文件，不执行迁移。
- [assembly.ts](src/assembly.ts)核对实际安装的完整标准包与公共数据基线，组合公共 Core 服务和 CRM。HTTP 绑定与 CRM 初始化使用同一个 `composePlatformCoreBindings` 实例，原 opaque 事务句柄经该实例解析；事务中的部署观察复用原连接。
- [app.module.ts](src/app.module.ts)连接公共 Auth/Guard、CRM HTTP、同源 OpenAPI 和权限目录。宿主仅登记清单中的权限元数据，不自动授予任何角色、租户或成员。
- [lifecycle.ts](src/lifecycle.ts)持有唯一数据库生命周期：权限初始化后启动显式选装的Worker；停止接收新请求，等Worker、Guard 和完整处理器结束，HTTP 关闭后断库。客户端放弃响应不取消已派发的业务操作。
- [CRM Core](../../packages/crm-core/README.md)提供业务实现，[CRM 管理端](../crm-admin/README.md)提供独立 Web 装配。

默认宿主提供首次绑定、配置、本人客户、联系人及联系偏好、基础资料共享、销售流程与商机、手工活动、各主关联待办、持久提醒、线索状态/原子转化、历史管理与选定记录交接、受权查重、CSV 批次、冻结预览与逐行执行/恢复、受权CSV导出、客户合并预览/确认、附件 API、原服务记录/跟进查询及原操作核对。查重只返回各域当前可读的候选，基础共享不扩大联系方式读取范围。合并由同一CRM实例显式装配，预览至少要求数据0.1.32；提交至少要求0.1.33、两客户本人归属、显式合并权及引用写权。自己的assembly用公共文件表提供原在途上传观察，不改冻结文件身份；缺该参加者禁止提交。接口及未验范围见[客户合并](../../packages/crm-core/README.md#本人客户合并预览)。跨 Core 服务记录和跟进由下述正式协作参加者提交；缺少来源参加者保持不可用。自动化获客、客户维护和 Agent 继续建设，当前候选与未验范围见 Core 说明。

[CSV 导入运行](../../packages/crm-core/README.md#csv-批次与冻结预览)由单 CRM 的 assembly 显式装配，复用当前公共文件配置、事务和冻结应用。兼容数据、真实文件配置及显式启用的[导入worker](src/import-worker.ts)同时可用才开放逐行提交。worker复用当前成员/绑定与原领域命令；停止先排空在途工作，再释放数据库。取消、原行核对及获权结果报告不依赖文件可用或worker启用；确定未提交的拒绝行可追加关联修订，已有执行保持停止，须明确继续。修订至少要求数据 `0.1.30`。以下可选双 Core 宿主尚未接入该运行时，相关导入接口保持 503，不以 HTTP 政策登记代替参加者装配。

[CSV导出](../../packages/crm-core/README.md#受权-csv-导出)同样复用该文件参加者，数据至少为 `0.1.31`，显式导出权限与原对象/字段读取权取交集。准备不上传，明确生成保存原请求及派发围栏后办理原文件；已派发未知只核对同一公共文件，不再派发原上传。生成请求收据不表示文件ready；下载重核实际覆盖对象和字节依据，不返回签名URL。每个运行实例同时处理最多2次生成/核对/下载。以下可选双Core尚未装配该运行时，其导出接口保持503；实际提供者和新候选安装仍待验证。

[客户与线索归档恢复](../../packages/crm-core/README.md#客户与线索归档恢复)至少要求数据 `0.1.34`。本宿主从公共文件表读取本租户CRM的在途上传主关联，最多501条，由Core核完整范围及上限；不读取签名或文件内容。归档还核所有负责人的商机/待办、在途预览和未知导入，恢复重新核接收资格。以下可选双Core宿主未提供该观察时保持不可用，不以登记路由代替真实参加者。

[首次自动跟进](../../packages/crm-core/README.md#新客户首次自动跟进)由单CRM `assembly` 显式连接同一个公共Automation实例和CRM参加者。手工、导入及转化创建客户的原收据与最小事件同事务交接，模板配置与原键沿CRM门面复用公共规则；数据至少 `0.1.35`。后台只核原发布委托的当前成员、绑定和本人对象，内部动作调用原待办，不制造会话或授予角色。

API通过[所选参加者装配](src/automation-participants.ts)登记同一锁内的真实事件与动作，再交同一个公共Runtime。原来源确认、字段投影和定义/执行授权回到原参加者；未确认的组合拒绝。单CRM设置 `CRM_AUTOMATION_WORKER_ENABLED=true` 后由宿主生命周期启动公共Worker，缺省关闭，不开放全租户推进或控制路由。以下双Core已合并原服务协作与CRM首次跟进，须由受控宿主用 `automationWorker` 参数显式选装同一Worker；不拆分共享队列。API允许获权发布不可变版本，后台页面在执行未运行时禁用发布；发布或已排队均不表示已完成业务。公共Worker与来源版本数据库临时表已验证首次执行和重建Runtime后原键读取，操作系统重启、完整多Core联验、常驻部署及真实触达仍待验证。当前Core/API/Admin及数据为 `0.7.0`，本候选未更新运行包。

[本人执行视图与控制](../../packages/crm-core/README.md#本人自动化执行记录与控制)沿同一个公共规则和执行账，在CRM客户归属、模板映射及发布委托范围内查询、停止和请求核原结果。控制另需显式 `crm:automation:control`，公共状态、CRM控制收据及审计同事务提交；至少需要数据 `0.1.36` 和035迁移。已派发停止保留原结果，不重发动作，也不开放全租户队列控制。原控制收据只返回最小定位和当时状态，worker关闭不阻断原收据核对。

[触达意图与逐次审核](../../packages/crm-core/README.md#触达意图与逐次审核)由同一Core实例提供本人关系内的固定邮件内容、审核及原收据接口。意图至少需要数据 `0.1.37`，[派发与频控](../../packages/crm-core/README.md#触达派发与频控)至少需要 `0.1.38`。单CRM以 `CRM_OUTREACH_SMTP_ENABLED=true` 显式选装底座SMTP运输适配，缺省关闭，触达控制另默认总停发；配置需当前默认邮箱已通过原真实连接测试及当前显式权限。派发只在原短事务提交后进行，围栏/unknown不换键、账户或通道重发，SMTP受理不表示送达。[有界模板授权](../../packages/crm-core/README.md#触达模板与有界授权)由同一Core实例装配，需要数据 `0.1.39`。固定授权可准备逐次审核或自动批准的原意图，派发前重核原授权及当前使用/批准/发送资格；没有新发送账。[有限持续触达](../../packages/crm-core/README.md#有限持续触达)由同一实例的原委托、意图及派发围栏持续消费，需要数据 `0.1.40`；当前人类明确建立的排期由下述Worker选装。[公共触达规则](../../packages/crm-core/README.md#公共触达规则)沿同一个公共Automation实例和同一CRM参加者建立原有限委托，至少需要数据0.1.41。单/双Core都登记真实动作及其原执行保留观察，缺实际通道不能发布。单CRM须选装同一个公共规则Worker和有限触达Worker；可选双Core尚未装配SMTP及有限触达Worker。[受信反馈](../../packages/crm-core/README.md#受信邮件反馈)消费公共服务身份与同一CRM实例，原邮件关联、退订及停止同事务；Agent可信生产入口、真实邮箱连接器及通道联验仍缺。

## 可选 Rental 服务协作

[rental-collaboration.ts](src/rental-collaboration.ts)是普通协作入口，[共享宿主](src/rental-collaboration-host.ts)沿 Rental 唯一 Auth/Guard/Client 和绑定事务实例装配实际选择的 Core。当前支持 Rental＋CRM、Rental＋多式联运及三 Core 组合；默认单 CRM 不导入 Rental。CRM 与多式联运分别通过[CRM 选择器](src/crm-host-selection.ts)和[多式联运选择器](src/multimodal-host-selection.ts)加载，未选中时不读取其实现或登记其 HTTP。显式安装同源 `@rental-os/rental-api`、`@rental-os/rental-core` 后使用：

```powershell
npm run build:collaboration -w @rental-os/crm-api
npm run start:collaboration -w @rental-os/crm-api
```

组合构建消费原 `build-selected-prisma.cjs`，须先按 Rental 原入口生成宿主专属 Client 并将 `RENTAL_PRISMA_CLIENT` 指向该目录的绝对 `index.d.ts`。不使用默认 `node_modules/.prisma`。本仓日常开发由[同仓入口](../../scripts/dev-workspace.cjs)根据工作区及原开发锁选择编译适配器，保留已安装 Core 和原顺序；固定候选从同一批原包选择源码，不借未安装 Core 的残留声明补齐。原 `build:collaboration` 直接构建配置包含两个适配叶，适用于已提供对应依赖的开发检出；选择部分 Core 时使用同仓准备或固定候选入口。[历史固定准备器](https://github.com/JinPen-G/Zelo-crm-core/blob/ede37ac62c42777b385ed56d94e01d2c47eb8829/scripts/prepare-workspace.cjs)保留独立仓发行材料；新装迁移材料沿 `apps/rental-api/dist/prepare-deployment.js <公共发行JSON> <Rental完整包> <新迁移目录> --additional-core <CRM完整包>` 生成，公共及各 Core SQL 仍归各自原账。

旧同仓开发锁准备前进候选前，先运行 `node scripts/dev-workspace.cjs check-platform-baseline`。若本地包文件已随开发改动，可用 `--previous-core-archive 'rental=<原 TGZ 的绝对路径>'` 提供与原锁完全相符的归档。预检校验生成收据、公共 Prisma 原文和各 Core 完整包，通过时仍显示 `deployment: not-prepared`。下一步由固定源码观察器和 `ZELO_ACTIVATION_BASELINE_DATABASE_URL` 指定的本机只读连接采集原迁移账和物理结构。

可给预检加 `--source-commit <固定提交 SHA>` 或 `--observer-tree <固定本地源码树 SHA>`，在采集前核对该观察器能否从所选原包装配。二者只选其一。观察器须包含配套公共合同及正式宿主出口；固定包目录不从活动源码补文件。`observer.database: not_checked` 表示只得到可调用观察器，未连数据库或确认原迁移账。

启动沿 Rental 的 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`RENTAL_DEPLOYMENT_LOCK`、`RENTAL_AI_MODE=disabled` 正式进程配置，不读 `.env`、不迁移或默认授予成员。部署锁必须是同一次公共底座与全部所选 Core 完整包、原迁移准备的组合。各 Core 采用清单声明的完整前进 SQL，公共协作迁移须已按所选公共数据计划正式登记并经原物理观察；类型检查不能替代该前置。无 CRM 时，[Rental 事件参加者](src/rental-automation.ts)仍提供原结算事件及当前获权的站内通知，不注册 CRM 写动作或生成回访规则。

### 已有组合的公共 AI 与固定材料

[存量 AI 入口](src/rental-collaboration-ai-main.ts)与普通入口复用同一个服务图，只替换已核的 AI 数据、安装观察和 Runtime 参加者。它要求完整 v3 锁、同源公共数据包、两个所选 Client、全部原 Core 包及实际原账／物理结构。候选核对与直接启动都必须使用准备读取器实际核过的同一份运行上下文；相同部署锁不能代替上下文核对。标准能力由原发布配置显式选择，启动不迁移、不初始化、不授予成员，也不调用模型。单 Rental 沿自己的[激活入口](../rental-api/src/ai-activation-main.ts)，本宿主不把其他行业塞入公共平台。

普通前进、标准 Rental 前进和 v3 准备均经[原准备器](../../scripts/rental-host-activation.cjs)核固定正式出口、外部依赖锁、前任上下文及原 Core TGZ。标准 Rental 候选保存原打包器的 TGZ 和索引；后继只读取已登记且与 pin、完整展开包一致的归档，不修补旧候选或重新计算同版本摘要。[隔离 schema 入口](../../scripts/prepare-selected-prisma-schema.cjs)将原锁、前任上下文、固定源码、npm 锁和完整 schema 一起绑定到隔离 Client 来源。

[普通前进与恢复](../../scripts/rental-platform-baseline.cjs)支持从已核普通候选继续前进底座，以及独立检查普通或 v3 候选的直接前任。所有输出仍是准备或只读证据，数据库兼容、备份和实际切换另行核定。运行中候选保持不可变；源码准备的锁／收据通过[同一发布入口](../../scripts/development-workspace-publication.cjs)成对写入，未完成发布必须沿原检查／回退入口处理。启动监督器核同锁、上下文和端口回执；已协商的关闭通道等待原应用排空，进程退出本身不证明业务回滚或可以重发。

先给操作者当前双方 Core 成员资格、客户主关联及原动作/字段权限，再沿原绑定入口初始化 CRM。后台明确建立原 Rental 订单与已有 CRM Customer 的关系；无关联/多关联进入待人工。通过原自动化页保存并发布 `ruleDefinitions()` 给出的两条规则，委托为发布人。普通 `order.settle` 的同事务原成功收据触发 `order.settled`，随后原 Activity 与 Task 分别提交。默认 worker 关闭，可沿受权 `/api/platform/automation/advance` 有界推进；受控组合显式选装唯一 `automationWorker` 后持续推进已登记的服务协作和CRM首次跟进，不在启动时自动发布规则。

目标暂不可用时，原事件和执行先留下同一协作定位；实际业务事务仍核当前双方权限。后继失败只接续后继原步骤；已派发只查询原键/收据。修正关系不改已采用版本，停用 Core 保留当前仍获权原结果读取，撤回成员或对象权后拒绝读取。删除预检保留协作引用，不把缺表或观察失败判作没有历史依赖。

双Core宿主在同一自动化实例静态装配协作 `executionRetention` 与 `eventRetention`，清理前核当前租户的原执行/事件引用。时间线所需事件及成功步骤引用继续保留；只有引用按正式生命周期释放后才交原有界清理器处理，不删除第18外键或另记成功账。

### 显式服务身份与原事件出站

`composeRentalCrmCollaboration().serviceIntegration` 给出两Core各自的 `participants.cores`、`participants.operations` 与 `connectors`。`rental/order.settled/v1` 读取原订单完成事件；`crm/service.recorded/v1` 读取原Activity及其受权Rental来源。只接受显式选定对象，字段从各Core同源schema选取；服务主体始终是 `ServicePrincipal`，负责人仅用于当前委托复权。订单与原服务记录仍是只读投影；CRM另登记下述受信原邮件反馈操作，普通订单、客户、Activity和Task不开放服务写入口。

选装入口 [rental-external-integrations-main.ts](src/rental-external-integrations-main.ts) 调用 `rentalCrmCollaborationModule(lock, { externalIntegrations: {} })`，将这组 `participants` 传给公共 `createPlatformServiceIdentities`，把 `connectors` 传给 `createPlatformWebhooks`。模块通过Rental的 `additionalHttp(assembly, platform)` 复用唯一公共模块、数据库、原 `PlatformAuthenticationRepository` 与 `SecretBox`；经营模块只创建一份 `PLATFORM_COMMERCE`，服务占用登记沿 `serviceIdentityCommerceAuthority()`。不另建缺extension的身份仓储，不把Rental负责人变成AutomationActor。上述工厂、Guard、模块及OpenAPI分别沿 `@rental-os/platform-server/service-identities`、`/external-webhooks` 正式出口组合。

沿已有 `build:collaboration` 构建后，显式运行 `node apps/crm-api/dist-collaboration/rental-external-integrations-main.js`。进程配置与普通双Core入口相同，须先准备包含公共第19迁移的固定三仓组合和原库账；入口不执行迁移或开户，不自动授予服务配额、创建连接或启用投递。普通 `start:collaboration` 和单CRM构建继续关闭该选装，不新增安装依赖。

同一Webhook实例的 `application.outbound` / `application.retention` 经宿主的可选 `outbound` / `eventRetention` 交给**这个**自动化实例。闭包在接收请求前由唯一Nest provider完成，缺件抛错；既有协作execution/event保留参加者仍登记。`createPlatformDiagnosticsRuntime` 创建一份有界Recorder，自动化与Webhook复用同一实例，采样和worker默认关闭。受信调用方可显式使用 `bootstrapRentalCrmExternalIntegrations({ network, diagnostics })`；`network` 仅接受正式 `StaticIntegrationNetworkPolicy` 的精确独占origin/IP，不能从环境或租户输入取得内网例外。默认仍拒绝私网，未选择联邦登录或任何入站行业写操作。

请求沿原Rental身份middleware、精确分流和生命周期，选装Guard只接受实际登记的两个服务POST及原签名接收GET/POST；错误方法、未登记服务、staff路径均不借用该入口。服务管理和Webhook管理仍走当前人类租户权限，服务凭据不能进入普通人类API。原Nest `rawBody:true` 与Webhook控制器直接消费原始Buffer，签名/时效/限流及持久回执仍由公共实现负责。

公开输入是各Core的 `RentalServiceCompletionReadSchema` / `CrmServiceRecordedReadSchema`；正式HTTP路由分别为 `/api/integrations/services/rental/order.settled/v1` 与 `/api/integrations/services/crm/service.recorded/v1`。原服务凭据、租户头、租约和服务范围仍由公共运行器验证。当前合成库定向证据只覆盖Core参加者的当前成员/对象/字段及原事实读取，不包括第19迁移、真实凭据管理或外部Webhook投递。

当前公开接线仍为开发候选；原独占合成库已验证真实双Core原业务、撤权/停用、部分成功和unknown同键恢复。最终纠错/分页/排队换会话页面尚未实页复验；API、内存行为及构建分别留证，不能互相替代。验收组合须列明三个仓库完整固定SHA，无模型调用、外发、发布或生产迁移证据。

### 受信原邮件反馈

单CRM通过 `CRM_OUTREACH_FEEDBACK_ENABLED=true` 显式选装原公共服务身份与 Commerce 权益权威，复用本宿主唯一数据库、认证、Guard和CRM实例。`outreach.feedback/v1` 接关联回复/退订/送达报告，`outreach.bounce/v1` 接永久退信；请求和最小结果沿[Core同源合同](../../packages/crm-core/src/outreach-feedback-contracts.ts)，宿主只登记[服务OpenAPI](src/service-feedback-openapi.ts)。默认关闭，缺实际服务权益不可调用；该开关不连接邮箱、不启用外发或解除CRM总停发。

双Core的[CRM服务组合](src/service-participants.ts)将原 `service.recorded` 与反馈登记到一个CRM权威，每个操作仍回原参加者复权。原Rental服务参加者保持，CRM反馈不借Rental对象/空间。同一服务权威另登记outreach.feedback.pending/v1与outreach.bounce.pending/v1，至少需数据0.1.43；[待核报告](../../packages/crm-core/README.md#待核邮件报告)保存原内容和来源，原服务用原正式反馈入口完成关联。数据0.4.0另登记lead.outreach.feedback/v1、lead.outreach.bounce/v1及各自.pending/v1，按操作名限定选定线索。当前支持选定客户/线索及完整运输引用，邮箱扫描、提供者验签、未知对象及缺引用的入站处理尚未实现。停止/拒绝与原事件同事务，原SMTP unknown仍需核原结果，不自动重发。

### 获客被动接入

单CRM用 `CRM_ACQUISITION_INGRESS_ENABLED=true` 显式选装[获客计划与候选池](../../packages/crm-core/README.md#获客计划与来源候选池)的原公共服务身份与Commerce。它与邮件反馈共用唯一运行时，实际操作及OpenAPI按两个独立开关选择；只开获客不登记反馈，只开反馈不登记获客。默认关闭，缺真实服务权益保持不可用；开关不启动主动发现或外发。

候选人工核定保留最新原报告和独立修正快照，核定值供同一事务内的原客户/线索查重消费，字段与对象权限仍回原业务权威。核定和查重需要数据0.1.45；旧绑定拒绝新核定，原操作仍可核对。数据0.1.46增加按不可变发布规则的显式评分及命中理由，重新核定失效当前评分，读取核原规则与依据。数据0.1.47增加[唯一接纳与负责人分配](../../packages/crm-core/README.md#获客计划与来源候选池)：复用同一事务的原线索、联系点、首次待办和分配服务；销售失效或疑似重复只保存本人待处理意图。父收据/审计之后仍重核原操作者、目标销售和原业务观察，失败整笔回滚。原联系方式保持未知联系依据，原键只核旧结果；真实来源与获客触达尚未完成。

## 主动发现来源与Worker

[受控发现排期](../../packages/crm-core/README.md#受控主动发现排期)需要数据0.1.48。`crmApplicationModule`接受静态来源工厂，传入同一个公共ServiceIdentity管理实例的访问器；Core的公开工厂核真实持久连接和原服务范围，宿主不构造第二个身份运行时。只因选装发现来源，不会开放被动获客HTTP入口；该入口仍由原独立开关控制。

[发现Worker](src/acquisition-discovery-worker.ts)由 `CRM_ACQUISITION_DISCOVERY_WORKER_ENABLED=true` 与实际来源共同选装，默认关闭。生命周期在权限目录完成初始化后启动消费，停止时排空在途查询及原结果记录后断库。已派发原查询只核对，不按超时、停止或重入新发。缺来源或Worker时禁止新排期，原状态与收据仍可受控读取；本应用当前未配置真实发现连接器，开关不授真实来源、外发或安装许可。

`acquisition.candidate/v1` 只接原服务明确获权的本人发布计划与来源字段。原事件去重、跨计划最小结果、累计配额和冻结发布核定由Core执行；源报告不创建正式线索或联系许可。至少需要数据 `0.1.44`，旧绑定在新表读取前拒绝。双Core当前未选装该入口，不以单CRM接入或文档路径代替实际组合。请求/结果消费[Core同源合同](../../packages/crm-core/src/acquisition-contracts.ts)。

多式联运可通过同一协作宿主显式选装：[固定装配](src/multimodal-core.ts)只接受部署锁中已核完整的`multimodal`标准包，使用原租户身份读取、主体锁、事务内部署观察、Core授权与绑定。数据计划、HTTP、OpenAPI和Nest模块一起登记；缺少包或原事务观察即拒绝。未选择时不加载该包，也不改变原Rental与CRM服务协作。此接线不迁移数据、不授予demo或其他租户权限；仍需逐步完成原部署准入、租户授权、成员分配和多式联运业务绑定。

选择多式联运时另沿同一原公共账号仓储显式装配`PlatformClientAuthService`及客户Core准入，精确客户认证／业务路径进入原公共请求生命周期；不进入Rental自己的客户认证或空间权限。客户Guard、ALS及同事务主体锁使用固定client受众，普通operator入口保持原授权。客户页面与后台仍消费同一多式联运服务和原收据。

## 固定材料与准备

宿主只接受一个租户范围的 `crm` Core，不接受额外 Core 或未装配的数据能力。部署须使用同一组固定材料：公共底座发行 JSON、完整 CRM 标准包、由二者生成的 `core.deployment.lock.json`。实际 npm 解析的 CRM 包须含清单声明的编译入口、后台源码、API 资料和原始迁移，并通过 `requireCorePackagePin` 完整摘要核验；仅有源码、版本号或单独的 `dist` 不足以启动。

先按[公开接入手册](https://github.com/JinPen-G/Zelo/blob/bfaa1bfe752ec2e0f10ad4a0086251dae751d524/packages/core-contracts/README.md)和[平台 API](https://github.com/JinPen-G/Zelo/blob/bfaa1bfe752ec2e0f10ad4a0086251dae751d524/apps/platform-api/README.md)准备固定公共包、公共数据库 Client 与依赖，再构建本宿主。`build` 仅编译本应用，不重建已核定的 CRM 包。标准 CRM 包的生成入口见其 README；应在独立准备目录安装和核验，不能覆盖正在使用的包字节来临时补齐材料。

```powershell
npm run build -w @rental-os/crm-api
node apps/crm-api/dist/prepare-deployment.js '<固定底座发行JSON>' '<完整CRM包目录>' '<新部署目录>'
```

[prepare-deployment.ts](src/prepare-deployment.ts)只在新的目标目录生成固定部署锁和公共＋CRM Prisma 迁移组合，不执行安装、迁移或数据库连接。生成目录是部署材料，尚未代表数据库已就绪。部署者须另行执行原受控迁移流程，并核定公共表、CRM 自有表和完整迁移原账。

## 启动与开通

环境值由部署方通过进程提供。`DATABASE_URL`、`AUTH_TOKEN_SECRET`、`CORE_DEPLOYMENT_LOCK` 必填；`API_PORT` 默认 `3000`，`TRUST_PROXY_HOPS` 默认 `0`，只接受范围内的十进制整数。`DATABASE_CONNECT_ON_START=true` 可显式提前连接，权限目录初始化本身也会访问数据库。`CORE_PACKAGE_STORAGE_ROOT` 指定公共包管理材料目录。

完成 CRM 数据版本 `0.1.18` 的部署和绑定核定后，可为单 CRM 宿主设置 `CRM_TASK_REMINDERS_ENABLED=true`。执行器默认关闭，只生成持久站内提醒。宿主关停会等待已派发的生成事务结束，再释放数据库连接。多进程使用同一业务排期键去重。

CSV逐行执行要求CRM数据至少 `0.1.29` 与实际文件配置，由部署方显式设置 `CRM_IMPORT_WORKER_ENABLED=true`；默认关闭，不自动迁移或提交预览。原输入及行操作固定，用户取消、失权或源故障后保持停止，恢复条件仍须明确继续；已提交和unknown行不能换键重做。新候选尚未取得安装/重启及真实提供者验收。

单CRM的持续自动化由 `CRM_AUTOMATION_WORKER_ENABLED=true` 显式选装，至少要求首次跟进数据 `0.1.35`；本人执行视图和控制还要求 `0.1.36`。Worker每5秒有界推进原公共队列，复用原发布委托、当前成员与对象权；停止先等在途运行结束，再一次断库。该配置不启用任何真实外发通道，也不创建或发布规则。

有限外部触达由 `CRM_OUTREACH_WORKER_ENABLED=true` 显式选装，默认关闭，且须同一实际通道、数据 `0.1.40`、原发布模板及本人有限委托。每5秒最多推进5项，派发前复验原资格；停止等待在途运输及结果记录，再释放数据库。该开关不配置SMTP、不解除租户停发、不发布模板或建立委托。

```powershell
$env:CORE_DEPLOYMENT_LOCK = 'C:\crm-host\prepared\core.deployment.lock.json'
npm run start -w @rental-os/crm-api
```

权限登记在启动时只执行一次，也可由部署者显式运行 `npm run register:permissions -w @rental-os/crm-api`。该命令核固定包并同步清单权限，结束时释放连接；它不授予角色、不迁移、不启用 CRM。

部署者完成真实数据库准备后，SaaS 管理者登记部署准入并给租户开通 CRM，租户管理者分配 CRM 成员及业务角色。首次绑定还要求操作者具备公共租户管理资格且本人已分配 CRM；日常配置另核 `crm:settings:manage`。授权收回、CRM 停用、修订冲突和未知结果均由原服务边界处理。未知结果只用原操作键核对收据，不能换键重发。

宿主挂接公共 Core 包管理 HTTP 和 OpenAPI，但默认组合未提供部署执行器或编译材料读取器，安装/升级执行保持不可用。可由受控组合通过 `CrmCorePackageOptions` 注入实际实现；不能将页面或接口存在当作升级链路已接通。完整发行打包、升级与恢复属于后续交付。

## 验证范围

源码类型检查使用现有离线入口，不加载启动文件、环境文件或真实数据库：

```powershell
node scripts/check-selected-prisma-types.cjs --deps '<已有 node_modules 绝对路径>' --mode platform --config apps/crm-api/tsconfig.json
```

本次 Core/API 正式 `npm run build -w` 均退出 0；[CRM 原离线自检与 PG17 实库自检](../../packages/crm-core/README.md#验证与发行)分别核十五组原行为，以及双 Schema 的真实服务、原收据、拒绝/撤权、提醒和获客草稿读写。使用固定 PG03 九出口真实源码严格闭包，完整 SDK 其他出口仍由提供方核收，根锁与 `0.16.0` 集成差异保留。

实库身份入口为明确夹具，公共身份、角色、成员和审计来自原表；不代替完整签名 Auth、独立角色/RPC、多 Core 组合、真实来源/渠道、模型、重启、标准包启动及浏览器验收。本阶段没有独立运行包发布证据。

### 续租来源

在[显式 AI 组合](src/crm-collaboration-ai.ts)中，可通过服务端环境变量 `CRM_RENEWAL_WATCH_ENABLED=1` 启用销售助手的[持续委托](../../packages/crm-ai-adapters/src/renewal-watch.ts)。后台默认关闭。成员可在「我的工作 → 持续委托」选择本人负责的客户，设置截止时间和周期次数，选择周一至周五北京时间 09:00 或关联订单结算后核对。每次核对使用一个调用额度，只统计已获权关联订单中未来七天约定到期的数量。生成方案、审批和创建待办沿原任务分别办理。

后台每分钟有界读取原委托和有效事件，按北京时间计算预算周期，按原事件键去重。同窗口合并的结算事件共享一轮 Task、Run 和只读 Step。每条事件均可核对原派发。客户、订单或可见范围变化后只展示能复核的结果。关闭巡检后仍可按本人当前权限核对原操作、暂停和撤销委托。

持续委托列表和详情只读核对本次生效以来的触发与原派发。定时委托回看最近七天并显示下一计划时刻，结算委托按当前可见订单、完成时刻和原收据核对。待派发、已过窗口未见派发、依据待核对分别显示，查看记录不会补跑或消耗巡检额度。

巡检次数按派发记录和同事务的原任务逐笔核对。详情显示本期统计区间与剩余次数，跨期后需要刷新。额度用完时，只有在有效期内还有下一预算周期才提示等待下期。合并事件只计一次，缺少同批首事件的派发记录时显示待核对。

同锁选中 CRM 与 Rental 且两端提供成员读取接口时，[组合宿主](src/rental-collaboration-host.ts)通过 [CRM 适配](src/crm-collaboration-core.ts)提供内部 `renewalReads`。在当前成员的原事务内读取明确关联的客户与订单，交付前必须用 `revalidateOn` 复读。关系覆盖只限于本次可核窗口。此读口不产生业务事件，不创建客户待办，不持有后台持续授权。原服务完成自动化独立运行。
