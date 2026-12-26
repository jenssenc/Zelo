# 多式联运 API 宿主

薄装配只选择 `@rental-os/multimodal-core`。原公共 API 提供 Auth、Guard、ALS、数据库、账号、租户、Core 授权／成员分配／绑定；行业服务由本 Core 提供。零 Core 的原宿主和其他 Core 不受影响。

当前 Core 数据版本为 `0.2.1`。PostgreSQL 17 新库依次执行 001 基线和 002 业务迁移，已有 `0.2.0` 库按[数据升级说明](../../packages/multimodal-core/README.md#数据和标准包)追加 002。宿主通过[平台事实适配](src/platform-facts.ts)提供当前租户、原事件、通知和 Webhook 的固定接点，Core 只查询自己的表。默认来源参加同一 Native；独立来源仅开放读取，跨池写入须由正式 Outbox 宿主承担，缺装配保持拒绝。

`withMultimodalPlatformFacts(database, source)` 的来源工厂兼容原 Native，也可返回固定版本的 `{ targetVersion, bridge, tenantId? }`。平台节点登记 `createMultimodalPlatformFactHandlers` 的原固定目录；日期参数先成为 ISO UTC 文本，返回的 SQL 日期字段恢复为原 DTO，并复读版本和摘要。按 code 查询租户的 `platform_host.2` 须由原绑定提供准确 tenantId；缺来源、断线、错误摘要或未登记 fact 明确拒绝，不返回空数组。当前三个通知写口在独立来源下仍拒绝，须接入正式 Outbox；签名、实时复权及提交租约由实际平台宿主提供。[读口与写入边界回归](test/platform-facts-bridge.test.cjs)保留原 Native 和独立平台池的断言。

权限目标 `identity.permission_target` 与官网开户准入 `portal.account_tenant`、`portal.account_grant` 依赖原事务持锁。宿主只在同一事务中提供这三个读取接点，独立来源会在查询前被拒绝。事件批量读取按 ID 排序后复核摘要。

先在已授权环境准备原公共数据与本 Core 标准包；[制备入口](src/prepare-deployment.ts)只生成固定部署锁和原 Prisma 迁移组合，不执行迁移。标准包内 `core.manifest.json`、`openapi.json`、迁移和编译资产须与 API 和后台选用的相同固定版本一致。

```sh
npm run build -w @rental-os/multimodal-api
MM_POSTGRES_PLATFORM_SOURCE="$PLATFORM_SOURCE_COMMIT" npm run test:postgres-services -w @rental-os/multimodal-api
node apps/multimodal-api/dist/prepare-deployment.js <固定底座发行JSON> <已准备Core包目录> <新部署目录>
```

实际启动另行明确授权及环境后，以进程环境提供 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`CORE_DEPLOYMENT_LOCK`，运行 `npm run start -w @rental-os/multimodal-api`。不读取 `.env`。启动会通过原入口登记本 Core 权限定义，但不会授予角色、执行迁移、创建租户、企业或成员。生命周期沿原示范等待权限登记及在途请求，之后断开唯一数据库池。

在开发或测试环境中，官网和独立 API 使用同一份 `MULTIMODAL_WEB_TENANT_CODE` 绑定站点。[官网控制器](src/website-content.ts)提供内容列表、当前发布详情、分类、评论、版本目标和班期六个 GET 接口。服务端按站点绑定核对租户、Core 授权和数据版本，复用官网渠道限流。生产环境和缺少站点绑定时关闭这六个接口。

[原服务回归](test/postgres-services.test.cjs)须显式选择已核平台源码提交 `PLATFORM_SOURCE_COMMIT`，使用本树已提交、已构建的 Core 与真实公共依赖。测试在独占 `zelo_pg_pm_mm_service_*` 临库落原迁移账，分别核对默认 schema 与 `core_multimodal` 的非 UTC 身份、准入、绑定、客户项目及合同、共同计划和运单草稿、拒绝与原收据；库和安装临目录经 finally 清理。人工测试输入不代表实物收货、调度、支付、保险或外部签署已完成，测试不执行生产发布。

接口根路径 `/api/cores/multimodal`；标准 Core 管理及范围接口沿公共宿主。业务页面先通过租户授权→成员分配→绑定，使用显式 `multimodal:*` 权限。停用部署后原操作收据仍按当前身份、原绑定和企业对象权限读取。

客户入口显式选择同版公共`PlatformClientAuthModule`、`withPlatformClientGuard`及`composePlatformClientCoreHttpAccess`，复用同一账号仓储、数据库、Auth算法和生命周期。客户与operator仍使用各自的正式主体锁；客户仅取得本人业务权限，企业成员及对象范围由Core再次核验。仅签发会话不分配Core或企业权。原公开认证路径为`/api/platform/client-auth`，业务走已登记的client路由；参见[官网装配](../multimodal-web/README.md)。普通入口未装配 AI、支付、短信及真实外部系统。

### 周期报告与定时发布

在负责本库自动化执行的多式联运宿主上显式设置 `MULTIMODAL_AUTOMATION_WORKER_ENABLED=true`，才会在权限登记完成后启动[原平台作业](../../packages/platform-server/src/modules/automation/worker.ts)。[宿主装配](src/assembly.ts)与报告订阅、官网定时发布共享同一套调度和持久队列，每五秒检查一次。[宿主关闭](src/lifecycle.ts)时停止领取并等本轮处理结束后再断库。默认关闭时仍可保存和确认订阅，计划发布后须由启用作业的宿主实际推进。投递结果以获权读取的原报告及本人站内收据为准。

### 货主任务选装数据

从[公共 AI 制备入口](../../scripts/prepare-platform-public-ai.cjs)取得固定零 Core 锁和含客户账号迁移的 `ai-native` 数据包，再和含查运任务入口的同版多式联运标准包一起交给[选装制备](src/client-ai-data.ts)。在当前专用构建树准备相容 SDK 并完成普通宿主依赖构建后，先编译数据制备命令：

```sh
npm run build:client-ai-prepare -w @rental-os/multimodal-api
npm run prepare:deployment:client-ai -w @rental-os/multimodal-api -- <绝对公共AI锁路径> <绝对AI数据包目录> <绝对多式联运包目录> <当前apps/platform-api下的新绝对目录>
```

输出保留平台、Core 与 AI 原 SQL、迁移名及摘要，状态为 `prepared / pending`。用其中的 `schema.prisma` 在本树生成 `apps/platform-api/generated/client`；Core 的行业表继续走原 SQL 仓储。不要覆盖公共基线 schema 或借用其他构建树的 Client。可选启动命令 `npm run start:client-ai -w @rental-os/multimodal-api` 额外要求 `CORE_DEPLOYMENT_LOCK` 是制备输出的绝对锁路径，`PLATFORM_AI_DATA_PACKAGE_DIR` 指向所选固定数据包。它会核包与生成 Client 的组合，继续共用普通宿主的数据库和认证。`clientAiData.assertAvailableIn` 使用原事务的迁移账及物理结构，普通业务不增加 AI 数据依赖。

在本树生成所选 Client 后，使用 `npm run build:client-ai -w @rental-os/multimodal-api` 编译选装宿主。选装宿主在 `/api/cores/multimodal/my/transport/tasks` 登记 `prepare`、`preparation-receipt`、`create`、`creation-receipt`、`execute` 和 `result` 六个 POST。创建使用本人原客户会话、当前合同、已发布的 `multimodal.shipper` v1 和原 `ai.native.use` 订阅权益；同一个原操作号只能保存同一份输入。创建回执证明 Task 和首个 Run 已登记。`execute` 只接受原 `taskId`，沿原 Runner 的首个运行租约执行业务只读查询；已经进入执行的原运行只观察，不发起第二次执行。遇到中断或不确定结果，使用原号回读 `result`，该方法核当前合同读权和执行时的原投影，不因后续合同修订重跑原查询。只释放已完成计量的原成果，并沿本人合同的公开运输字段。普通人工业务仍沿现有入口。

租户管理员在选装宿主通过 `GET /api/platform/multimodal/transport-task-publication` 读取当前发布，`POST` 同一路径按原修订显式发布或撤回，`POST /operation` 子路径按原操作号查询回执。默认只发布 `multimodal.shipper` v1 的 `multimodal.transport.track` v1；管理员可在保存命令中明确传 `projectExplanation: true`，同一政策追加 `multimodal.order.explain` v1。旧政策和未传该选项的新政策不取得 T04 权限；已启用 T04 后的后续保存须明确保留或撤回该选项。使用原租户设置权限、Task 计划政策及审计，无默认发布、无模型调用。已有其他工具的政策不会被覆盖。撤回拒绝新查运任务，已登记的原回执仍须按当前合同读权核对。

承运商入站查询在[原模块](src/app.module.ts)消费公共`PlatformServiceIdentitiesModule`、原经营权益、Guard及唯一数据库。静态路由为`POST /api/integrations/services/multimodal/carrier.query/v1`，提供本方合同、项目摘要及原办理结果三项明确能力。服务身份管理沿`/api/platform/service-identities`；须先准备连接草稿，再授权原连接、绑定服务身份并核验启用。当前账号/Core成员/企业关系、连接范围、原映射版本和字段交集在原Native重新核定，保留真实service主体与公共审计。未登记服务写入，不能把负责人当人工执行人。文档与运行路由同源，未提供服务配额或配置不会自动获得权益；宿主构造不创建凭据或连接。

原委托发出事件通过[Core参加者](../../packages/multimodal-core/src/integrations/carrier-webhooks/README.md)接入唯一公共Webhook实例。该实例与服务身份共用数据库、认证、经营权益和SecretBox；[事件装配](src/assembly.ts)将其outbound／retention接原自动化的同事务交接与保留。公共管理、手动advance、同号核对、Guard及OpenAPI沿正式出口登记，[启动入口](src/main.ts)保留签名所需rawBody。静态连接器仅允许commission.issued/v1出站；服务范围选择原合同及有限字段，不提供入站业务执行。默认没有worker，构造宿主不创建连接或外发；签名接收或远端accepted/pending不代表本平台委托已接受。真实凭据、SQL、投递和接收方回执仍须在获准环境核验。


同一 T05 还接受 `customer_project_tracking`：项目 ID、准确项目修订及合同页偏移来自原项目页。执行读取同一 Native 内的普通项目参加者；成果按项目和最多五份当前可读合同返回。原结果回读另核其中每条原运踪事件的当前合同承载关系，后续修订本身不抹去历史快照。合同收据的原字段保持兼容，项目收据显式标记类型；两者沿原发布、原 Task/Run/Step、计量及加密成果，不增加数据库迁移或另一套执行入口。

T04 的 `customer_project` 输入接受本人来源份额、项目修订、章节及有界分页，仍使用六条原任务接口。创建键和步骤引用为 `transport-t04:<原请求ID>`，不与 T05 的原号混用。执行沿同 Native 普通项目/合同读口，结果回读逐项目、合同及运单复权；项目升级后可读仍获权的历史快照。不会因响应不确定、撤回发布或重新打开页面自动重派任务。


### 承运商工具发布

同一选装入口通过[承运商发布参加者](src/operator-ai-transport-publication.ts)及[原operator路由](src/operator-ai-transport-publication-http.ts)登记 `GET /api/platform/multimodal/carrier-task-publication`、同路径 `POST` 和 `POST /operation`。当前完整租户配置管理员明确选择 `multimodal.carrier` v1 的已声明 R0／R1 工具、期限和累计资源政策，沿原计划政策与操作审计保存；缺政策默认不发布，客户、受限空间和未经授权的配置请求不能进入。

该配置不授予企业／合同／字段读写权，不执行工具、不自动启动 Task，也不登记 R2／R3 模型动作。原 Task 创建及执行仍须当前权益、已绑定的实际工具来源和成果门禁；缺任何参加者保持不可用。发布或撤回均按原修订及原操作号核对，历史回执读取原保存快照，响应不确定或查无回执都不能换号重发。货主原六条任务接口及其单独发布政策保持，普通未选装 AI 的宿主不新增依赖。

### 承运商任务执行与恢复

同一选装宿主通过[承运商任务服务](src/operator-ai-transport.ts)与[承运商任务 HTTP 入口](src/operator-ai-transport-http.ts)登记七条受控 operator 路由：`POST /api/platform/multimodal/carrier-tasks/{prepare,preparation-receipt,create,creation-receipt,execute,recover,result}`。入口复用原 operator Guard、`createPublicTenantTaskAuthority`、商业权益锁、`operatorTransportNative` 10 项原服务桥和 `operatorTransportDraftReceipts` 草稿收据核对。未装配的服务（线路搜索、资源窗容量、自动化政策）保持 fail-closed 拒绝，不注册 R2/R3 模型执行；R1 草稿步骤的成果回读与中断恢复均在同 Native 复核原操作收据及完整计量，不换号重发。
