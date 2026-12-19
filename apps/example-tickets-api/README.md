# 公共底座与工单 Core 示范宿主

这个组合只选择 `example-tickets`，不构建或导入Rental。公共登录、租户 / 人员角色、外观、身份与数据库从独立公共包复用，工单领域 / 迁移 / HTTP属于工单Core。默认无Core仍用 [公共宿主](../platform-api/README.md) 的独立命令。

## 单工单的五步

以下步骤在独立宿主的所选源码根目录办理，实际依赖和运行版本由固定发行锁确定。公共包提供同一身份、数据库和外壳，工单包提供业务及页面。

| 步骤 | 操作 | 出口 |
| --- | --- | --- |
| 1 | 按[公共 API](../platform-api/README.md#默认零-core-的五步)准备独立配置与公共 schema / Client，再构建本宿主 | 本树唯一公共 41 模型 Client 和公共 / 工单 API 编译产物 |
| 2 | 按[公开打包和安装准备](../../packages/core-contracts/README.md#打包与本地安装准备)取得完整固定工单包 | `prepared / already_prepared`、完整包摘要及待部署目录 |
| 3 | 以[固定底座发行 JSON](../platform-api/README.md#固定发行与部署锁)及同一工单包执行下方准备命令 | 新目录中的 `core.deployment.lock.json`、所选公共数据计划的迁移（当前 PostgreSQL 17 数据 `0.2.0` 为独立初始基线）与工单 2 份迁移（001、003） |
| 4 | 在目标环境应用组合迁移、初始化公共账号、装配同一标准包并登记精确权限 | 公共 / 工单物理观察可核同，权限目录包含 7 项工单权限 |
| 5 | 两端使用同一包和锁，启动 API / Web，再核部署准入、授权及绑定 | SaaS 显式登记所选 Core 的部署准入并开通租户，租户管理员分配自己和成员及角色，首次设置后完成业务链 |

工单三张业务表由本 Core 的参数化 SQL 适配读写，两条宿主路径均从 `apps/platform-api/prisma/schema.prisma` 生成公共 Client。准备目录中的 `schema.prisma` 为原迁移命令提供数据源，Client 的生成来源仍为上述公共 schema。[公共数据库](../platform-api/src/database.ts) · [组合迁移生成器](../../packages/core-contracts/src/deployment.ts) · [工单 SQL 适配](../../packages/example-tickets-core/src/postgres.ts)

API 启动读取当前进程 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`CORE_DEPLOYMENT_LOCK`。锁中 Node 和 Core 合同版本须与当前进程实际版本一致，宿主在装配前拒绝不匹配的锁。权限登记读取同一进程的 `DATABASE_URL` 与 `CORE_DEPLOYMENT_LOCK`，初始化口令沿公共宿主步骤提供。锁路径取步骤 3 返回的实际 `core.deployment.lock.json`，包管理的归档存储及当前底座引用见下方配置。Web 的公开基址和代理另按[工单后台](../example-tickets-admin/README.md#本地使用)供给。

反向代理部署可设置进程配置 `TRUST_PROXY_HOPS` 为非负安全整数，默认 `0` 不信任转发头。只在 API 无法绕过代理直达、代理链跳数固定且入口代理正确重写转发头时，按实际跳数配置（例如单层受控代理设为 `1`）。公共限流继续使用 Express 据此解析的 `request.ip`，不直接采信任意 `X-Forwarded-For`，演示预约仍为每地址 5 次 / 600 秒，邀请阈值也保持原规则。非法配置在创建应用前拒绝。[启动实现](src/main.ts)

| 阅读路线 | 入口 |
| --- | --- |
| 固定包和部署准备 | [准备命令](src/prepare-deployment.ts)、[包核验](src/deployment-package.ts)；不安装或执行DDL，成功只显示pending |
| Core权限登记 | [显式命令](src/register-permissions.ts)核相同包/锁后，在同一公共库事务登记七项工单权限；不自动授权或改角色 |
| 受控组合 | [装配](src/assembly.ts)、[Nest模块](src/app.module.ts)；只选择一个Core，版本与包摘要固定，公共与业务使用一个数据库实例，持主体锁的部署观察复用当前事务 |
| 唯一生命周期 | [启动/排空](src/lifecycle.ts)、[启动失败关闭](src/main.ts)；权限登记、原Guard和完整处理器结束后，HTTP关闭再断同一池；断线不取消原业务 |
| 当前准入 | [公共Core宿主](../../packages/platform-core-host/README.md)、[工单标准宿主](../../packages/example-tickets-core/src/platform-host.ts)；当前账号 / Core授权 / 成员分配 / 订阅 / 绑定与业务权限 |
| 实际数据 | [平台数据计划](../platform-api/src/platform-data.ts)、[工单物理检查](../../packages/example-tickets-core/src/postgres.ts)；原Prisma账和实际结构分别核验 |
| 当前版本与更新材料 | [实际读取源](src/core-package-sources.ts)；核固定底座归档、六公共运行包、完整工单包及原迁移观察 |
| 业务与界面 | [工单README](../../packages/example-tickets-core/README.md)、[业务HTTP](../../packages/example-tickets-core/src/nest.ts)、[四页贡献](../../packages/example-tickets-core/admin/index.tsx) |

SaaS 的四组 Core 包管理 Controller 也从同一[应用工厂](src/assembly.ts)取得数据库、账号和真实工单注册目录。包管理与工单 HTTP 政策通过公共组合接点供给同一个 Guard，包接口资料并入本宿主 OpenAPI。[公共包管理装配](../../packages/platform-core-host/src/core-package-assembly.ts)

配置 `CORE_PACKAGE_STORAGE_ROOT` 为宿主独占的绝对目录，按[包管理存储约定](../../packages/platform-core-host/src/core-packages/README.md)准备原归档、发行和候选目录。`CORE_PLATFORM_PACKAGE_REFERENCE` 指向该目录 `archives/index.json` 中与启动锁完全相同的底座源码归档引用；实际 Nest 装配将两项配置传给当前版本及更新材料读取源。

完整工单包的首次核验与更新材料二次读取使用同一展开包归档校验，支持 Windows 制备后在 Linux 读取；只接受原 helper 已定义的 gzip OS=3/10 差异，文件内容或其他压缩头变化仍拒绝。固定底座下载归档继续按原压缩字节严格核 SHA-256。

读取源从六个公共包的正式静态入口核 `platform-host.context.json` 同源编译证据。普通工单要求`host=example-tickets`及`apps/example-tickets-api/prisma-deployment/core.deployment.lock.json`等于当前锁；显式AI路线要求`host=example-tickets-ai`、固定`dist-ai/ai-main.mjs`入口和`apps/platform-api/prisma-deployment`中的完整锁/schema。AI静态宿主从已核数据包调用正式组合器，核所有上下文文件及`data-capabilities/ai-native`全部字节。实际公共schema、原SQL和完整工单包也须同源。MCP运行归档尚无正式选型，不能用源码启动冒充当前包材料。版本读取复用原Prisma账及物理观察，更新材料读取不查库；缺证据保持 unavailable，不一致则拒绝。候选准备仍是待部署状态。[公共数据计划](../platform-api/src/platform-data.ts)

## 工单MCP安装材料

纯读取MCP使用独立选装包与公共Client，不需要AI数据模型、平台模型或云模型预算。先构建同一固定源码的公共/工单包与MCP 0.1.3包，再执行`npm run build:mcp -w @rental-os/example-tickets-core`和`npm run build:mcp -w @rental-os/example-tickets-api`。MCP完整材料须按其`package.json.files`和全部`dist`收集，保留原LICENSE/README/元数据与五份SQL；`createMcpDataRelease({source, files})`会拒绝不完整、不同版本或摘要不符的材料。保存该正式出口返回的完整发行JSON，包含固定来源、全部文件摘要和能力包摘要；依赖安装目录不能冒充该材料包。

```sh
npm run pack:core:mcp -w @rental-os/example-tickets-core -- <Core仓库HTTPS地址> <固定完整SHA> <底座来源JSON> <新工单MCP包.tgz>
# 按正式prepare-install/check取得完整包目录后，五个参数均使用当前宿主内的绝对路径：
node apps/example-tickets-api/dist-mcp/prepare-mcp-deployment.mjs <底座发行JSON> <MCP固定发行JSON> <完整MCP包目录> <完整工单MCP包目录> <apps/platform-api下的新部署目录>
```

[准备器](src/prepare-mcp-deployment.mts)复用正式包摘要、兼容及迁移生成入口，生成v1部署锁、同库公共15份/Core 3份/MCP 5份迁移和公共schema。当前工单候选0.3.0的MCP数据版为0.2.1，普通及内置AI数据版为0.2.0。历史`001-tickets.sql`及`002-tenant-mcp.sql`逐字不变，分类字段仅追加`003-ticket-category.sql`。MCP五表只互相引用，按Core迁移顺序执行，运行准入另核MCP能力的完整原账及物理观察。所有授权、发布、目标和绑定表初始为空，不seed角色或通配权限。

MCP使用平台能力包的`readPlatformDataCapabilityPackage`逐项核发行材料，工单使用`readCorePackageFiles`核Core清单。MCP包没有`core.manifest.json`，不能给它调用Core专用读取器；仅有repository/commit的来源JSON也不能代替完整发行JSON。源码构建时可从`npm pack --ignore-scripts --json`取得完整文件表，对解包目录沿`readCorePackageOrdinaryFile`和原归档大小上限读取，再交`createMcpDataRelease`核定；[现有CI](../../.github/workflows/zelo-core-starter-ci.yml)包含同一公开流程。

当前workspace的npm包不自动带入仓库根`LICENSE`。完整材料须另外从同一固定提交取得该许可证，置于MCP材料根并纳入上述文件表及发行摘要；不能省略许可或沿用其他版本材料。

该入口只准备新目录，返回`prepared/deployment:pending`，不连接数据库或执行迁移。API、权限登记与后台核包都从同一部署锁取得能力版本。下方提供显式服务和人工页面步骤；[固定源码的独占CI](https://github.com/JinPen-G/Zelo/actions/runs/46166122244)已通过tenant MCP真实OAuth、字段审核、同库读取与原累计限额。它验证显式源码宿主，不代表MCP运行归档、发行或部署已完成。普通业务仍可独立运行。

### 启动与人工授权

获准的新装环境应用准备器返回的schema迁移，并沿普通入口初始化、登记部署准入、租户授权、成员分配和绑定。将同一完整工单MCP包供给实际workspace后，使用公共schema生成唯一Client；普通工单及MCP共用原Auth和同一数据库。`DATABASE_URL`须明确`connection_limit>=2`，原OAuth/业务事务与持久计量短事务使用不同连接。

```sh
# 以下三个配置路径均为部署者已核定的绝对路径；不会自动迁移或创建默认发布。
export CORE_DEPLOYMENT_LOCK=/absolute/source/apps/platform-api/prisma-deployment-mcp/core.deployment.lock.json
export PLATFORM_MCP_DATA_PACKAGE_DIR=/absolute/complete-mcp-package
export TICKETS_MCP_CONFIGURATION=/absolute/private/tickets-mcp.json
npm run start:mcp -w @rental-os/example-tickets-api
```

`tickets-mcp.json`为闭合配置：`enabled`、精确HTTPS根`origin`、本次部署审核到期秒数`reviewedUntil`；旧配置字段`tableCollation`按正式配置schema保留兼容，PostgreSQL 17物理状态由当前schema和固定SQL计划读取，不以该字段推断就绪。TLS入口按该origin转发`/mcp`、`/oauth/*`、`/.well-known/*`、普通`/api/*`及同源后台；保留核定Host，禁止不受控请求绕过代理。路由、Origin和注册回调不接受通配符。配置失效停止新访问，原结果回读/撤回仍核当前原身份。

SaaS管理员沿同源OpenAPI的`/api/cores/example-tickets/mcp-clients/{read,save,operation}`显式登记public client、精确回调、两个工单scope与到期时间，使用原注册CAS和操作收据。租户管理员再调用`/api/cores/example-tickets/mcp/publish`，明确客户端修订、scope、字段策略、到期时间与发现限流；当前`system:params:manage`在同事务复核。注册和发布各自不能生成个人grant。所有写入沿原operationKey/operationId，失应答只读原结果。

外部客户端从正式`/oauth/authorize`发起PKCE S256请求，服务检查原注册后跳转同源`/cores/example-tickets/mcp-authorization`。用户沿原登录进入，核对范围后明确同意或拒绝；同意只保存grant，不执行工单。用户读取原grant，在页面审核实际待外发字段并绑定原工单，然后选择“返回原客户端”，由原AS签发一次code。客户端沿`/oauth/token`换取受限凭据，再调用`/mcp`。字段审核、调用与返回都复核当前权限、发布及原计量，客户端模型自付，不需要平台AI权益或模型预算。

未登录时，工单宿主用公共`RouterBridge`在当前标签内保留这个固定人工页的请求，原登录成功后返回同一入口，不自动准备或同意。该导航暂存不包含code/token，也不跨标签或账号保存；若在登录期间刷新或关闭了标签，请从原客户端重新打开授权入口。已提交的同意仍按原记录回读，不能据入口丢失推断未授权。

[显式宿主](src/mcp-main.mts) · [人工页面](../example-tickets-admin/src/tickets-mcp.tsx) · [同源控制面合同](../../packages/example-tickets-core/src/mcp-http.ts) · [原目标/额度及未验边界](../../packages/example-tickets-core/examples/ai-integration/README.md#tenant-mcp-参加者)

## 可选工单AI宿主

AI根通过 `@rental-os/platform-server/diagnostics` 的 `createPlatformDiagnosticsRuntime` 一次创建共享runtime，给原数据库接入有限查询观察，并将同一recorder注入工单请求。原 `TicketsApplicationLifecycle` 仍唯一管理启动、排空与断库；不创建第二Client，不复制公共全局维护HTTP。普通工单不选此runtime。进程显式设置 `PLATFORM_DIAGNOSTICS_ENABLED=true` 后采样，省略或 `false` 为关闭；非法值拒绝启动。默认仅本进程关联，不携带SQL参数、正文、凭据或跨租户父关联。

`task-diagnostics` 仍须原Task读取权、当前工单ACL及交付前复权。页面“没有样本”可能是未启用、保留窗口或进程重启，不能据此认为原动作未执行；任务、批准、原结果和累计账始终沿原权威读取。

默认 `start` 保持普通工单。显式 `npm run build:ai -w @rental-os/example-tickets-api` 编译选装入口，`npm run start:ai -w @rental-os/example-tickets-api` 使用同一启动、关闭、原Guard与数据库实例。前置是同一固定源码的公共AI Client、`ai-native-server@0.2.1`、`ai-native-data@0.2.7`及含`entries.ai`的完整工单`0.3.0`候选包；普通/内置AI工单数据版本为`0.2.0`，须追加分类迁移003。构建顺序先完成公共AI服务端与工单`build:ai`，再构建本宿主普通入口和AI入口，不能用普通41模型Client启动AI入口。

`CORE_DEPLOYMENT_LOCK`须只选择同一工单AI标准包与单个公共`ai-native`数据能力，`PLATFORM_AI_DATA_PACKAGE_DIR`为该数据包的绝对目录。启动核完整包和部署锁，业务请求在同一原事务内复核公共AI原迁移账及物理结构。沿同一公共初始化、部署准入、租户授权、成员分配和工单绑定步骤，不创建默认权益、工具发布、额度或角色。当前示例为无模型的内置业务任务，不要求平台模型连接或云模型预算；原Task累计资源仍适用。[装配入口](src/ai-main.mts) · [完整AI请求与原结果说明](../../packages/example-tickets-core/examples/ai-integration/README.md#完整宿主的接点)

普通工单的准入按清单读取平台、本Core及其正式数据依赖；AI权威另在自己的每次原事务边界完整核平台、公共AI数据及能力声明的Core前置，不额外扫描无依赖工单表。组合预检仍读取全部所选能力。这只减少无依赖表的重复物理扫描，不缓存就绪观察、权限或迁移结果；MCP选装包声明了MCP依赖，工单准入也必须读取该能力。

同一真实 Native 事务内，[物理观察适配](src/physical-observation.ts)先以零行 SELECT 取得所选实际表的事务期元数据锁，再复用该事务已经取得的完整结构观察。PostgreSQL 的 ACCESS SHARE 锁在事务结束前阻止冲突 DDL；新事务和根 Client 每次重新观察。原 `_prisma_migrations`、身份、授权、政策和业务依据仍由原权威逐次读取，不缓存 ready 或放宽原准备计时／事务超时。此适配只接静态数据计划的结构查询，不接受请求提供的 SQL 或表名。

选装 AI/MCP 时，[静态宿主](src/assembly.ts)显式选择原 `PlatformIdentityRepository.findUserByIdInPostgresTransaction`，把每次当前身份复验的多层关系读取合为一条 PostgreSQL 查询。每次仍从同一 Native 重读活跃用户/租户、组织、新旧角色及全部权限，继续由原平台映射处理角色顺序、停用和数据范围；不缓存身份或权限。原会话、主体锁、各前后复权和计时保持；普通工单与根 Auth 仍走原默认读取，Native 失败不回退根路径。

固定源码先用[公共AI准备器](../../scripts/prepare-platform-public-ai.cjs)取得同源SDK、公共数据包和零Core+AI锁。选用者在自己的独占构建目录供给该SDK，按它的组合schema生成本宿主唯一Client，再构建本包与工单AI包。原公共`apps/platform-api/prisma/schema.prisma`保留，不能用组合schema覆盖公共基线。工单`build:ai`明确使用`apps/platform-api/generated/client`；不生成另一Client或依赖其他工作树的产物。

完整工单AI标准包经过原`prepare-install`与`check`后，使用新的正式准备入口。命令均在同一固定源码根执行，下列四个参数必须改为实际绝对路径。

```sh
npm run build:ai -w @rental-os/example-tickets-core
npm run build -w @rental-os/example-tickets-api
npm run build:ai -w @rental-os/example-tickets-api
node apps/example-tickets-api/dist-ai/prepare-ai-deployment.mjs \
  /absolute/public-ai/apps/platform-api/prisma-deployment/core.deployment.lock.json \
  /absolute/public-ai/public-ai-data /absolute/prepared/example-tickets \
  /absolute/source/apps/platform-api/prisma-deployment-tickets-ai
```

[准备命令](src/prepare-ai-deployment.mts)核同一完整数据包与工单AI入口、原公共数据基线和兼容范围，输出原公共/Core/AI迁移及同源组合schema，保持原SQL与账名。目标必须为当前`apps/platform-api`下的新目录，以沿原生成器使用同一个Client；已有目录拒绝覆盖。命令不安装、连库或执行DDL，输出只表示`prepared/deployment=pending`。获准部署时对返回的schema执行原`migrate deploy`，按上述同一部署锁、数据包目录、初始化与普通Core授权步骤启动`start:ai`，再显式发布工具和资源限额。历史混合库不能按本新装组合重建。

本入口已提供同源HTTP、原数据观察与页面动作。完整检出使用下述正式运行包命令，打包器从锁中的固定Git来源重新准备公共AI SDK，不接受活动目录混装或自报摘要。`--platform-package`须为同一固定来源经`export-platform`取得、与公共AI锁中底座摘要相同的归档；输出保留唯一115模型Client的schema、完整选装材料和运行证据，不包含Rental。编译和打包不代表真实迁移、镜像或A04验收。

```sh
node scripts/package-platform-host.cjs --host example-tickets-ai \
  --public-ai-repo /absolute/fixed-zelo-checkout \
  --lock /absolute/source/apps/platform-api/prisma-deployment-tickets-ai/core.deployment.lock.json \
  --platform-package /absolute/releases/platform-source.tgz \
  --platform-client /absolute/source/apps/platform-api/generated/client/index.d.ts \
  --tickets-package /absolute/prepared/example-tickets --output /absolute/new-tickets-ai-host.tgz
```

运行包入口为`apps/example-tickets-api/dist-ai/ai-main.mjs`，`CORE_DEPLOYMENT_LOCK`指向包内`apps/platform-api/prisma-deployment/core.deployment.lock.json`，`PLATFORM_AI_DATA_PACKAGE_DIR`指向包内`data-capabilities/ai-native`；Dockerfile已设置后两项。取得包管理当前材料还须沿上文登记同一底座归档与引用，不用运行收据代替标准包。MCP独立使用tenant参加者，内置AI证据不冒充MCP验收。

### 首次开通与原任务

先沿[普通工单授权步骤](#登记授权与使用)完成部署准入、租户开通、成员分配和绑定。执行成员需要明确的工单 `read` 与 `start` 权限，且须为目标工单的受派者或具有原分派权限的管理者；创建、分派或关闭另按普通工单权限办理。以下三层条件分别设置，服务启动不会代办：

| 办理者 | 正式入口与条件 | 核对结果 |
| --- | --- | --- |
| 具有 `system:tenant:subscription:manage` 的 SaaS 管理者 | 沿[原订阅接口](../../packages/platform-server/src/modules/subscription/README.md)核目标租户有效服务期，并将公共目录的 `ai.native.use` 作为已发布、无行业品类限制的功能；目标租户须由套餐或显式 `feature-grants` 取得该权益 | `GET /api/platform/subscriptions/:tenantId` 的实际服务状态与功能权益；缺目录、未发布、期限不足或未授权时，工单 AI 状态返回 `entitlement_denied` |
| 具有 `system:params:manage`、完整租户数据范围和工单读取准入的租户管理员 | `POST /api/cores/example-tickets/ai/publication` 读取当前政策，再向 `/ai/publish` 提交唯一 `operationId`、原 `expectedRevision`、明确 `enabled`、`expiresAt` 与资源 `limits`；首次无政策时修订为 `null` | 发布只登记 `example-tickets.ticket.start` 版本 `1`，不会批准任务。失应答按相同 `operationId` 调用 `/ai/publication-operation`，不生成第二次发布 |
| 当前获权工单成员 | 在同一标准包的工单详情读取可选 AI 状态；`available` 后由本人明确准备事实、创建任务、准备提案、批准原内容，最后单独执行 | 批准后工单仍为 `open`；执行沿原 Runner、同事务批准消费与普通工单 `start`，原结果中业务收据与任务计量分别核对 |

表中 `/ai/*` 均位于 `/api/cores/example-tickets` 下。订阅目录与服务期沿原管理合同维护，不能用工单发布代替权益授权；订阅办理失应答先读取原租户办理记录，不盲目重复开通。工单发布字段以[同源 schema](../../packages/example-tickets-core/examples/ai-integration/tickets-publication.mts)为准。`limits` 分别为 `maxSteps`、`maxCalls`、`maxConcurrent`（当前为1）、`maxTotalMs`、`maxStepMs`、`maxOutputBytes`，由管理员明确选择；准备与编排也计入同一Task累计资源，不只计算业务工具时长。原准备区间上限为15000ms，设定总资源不意味着获得新的准备区间或执行权。

工单详情的按钮按[同源 HTTP 合同](../../packages/example-tickets-core/src/ai-http.ts)调用 `prepare-input → create-task → prepare-approval → decide → execute`。`decide` 绑定已查看的原提案ID、修订和内容摘要；工单修订、受派者、权限或政策变化后须接受原权威拒绝。刷新和“核对原任务”只使用原 `operationId`、`inputRef`、`taskId/runId` 读取 `original-input`、`original-task`、`approval` 与 `result`，不会再准备或执行。原结果不明、原记录尚未观察到或累计额度不足时，保留引用并停止下一次写入；缺收据不证明可以换键重做。该流程不配置或调用模型，纯读取 MCP 仍使用上方独立装配与个人授权流程。

AI宿主的失败日志仅记录固定动作、阶段及允许的错误码；连接等待、事务超时或写冲突可另记录`P2024`、`P2028`、`P2034`及对应的操作种类、模型表名、事务标记和耗时。事务过期时只提取驱动给出的时限与经过毫秒数。MCP控制面记录请求/响应阶段及tenant、注册表、合同或存储错误分类；协议读取另记录当前 grant、发布及读取参加者的固定分类与经过毫秒数，便于定位协议折叠的不可用。日志不包含SQL、参数、身份、正文或完整异常，也不能证明事务已回滚。收到`AI_RESULT_UNKNOWN`或`MCP_RESULT_UNKNOWN`仍保留原任务和操作键，沿原结果入口核对，不重新准备或执行。

在已授权的独占诊断环境可显式设`TICKETS_AI_COST_DIAGNOSTICS=1`，每个进程最多输出24份准备、执行、原观察及结果请求的成本摘要。只记录AI请求所持数据库端口的事务数量、同一Client内原Prisma调用按结构/迁移账/身份/授权/依据/任务分类的次数和累计耗时，以及结构观察按真实Native和固定plan的命中/根读绕开次数；不输出SQL、参数、对象引用或凭据。调用数以Prisma请求为单位，含关联查询的单次请求不冒充一条底层SQL；耗时为可能重叠的累计观察，不能相加推算业务时长。它不改事务参数、原计时、权限或重试，默认不启用。

同一开关还记录原 Task 终态的有限阶段观察：metadata／当前权限、原 Native 提交、交付复权，以及 Runner 失败时提交调用是否仍未返回。每个请求最多32条，只读原 `remaining` 返回值以标明外层实际等待上限，不额外采样或重置计量。写回调完成而交付未核时仍为 unknown；这些诊断不是原收据，不授权重发。

准备与轮换诊断另以非重叠检查点区分交接前阶段、读窗进入／原计划与来源、当前 access／policy、读窗退出、原 writer 进入及计量前读取；同一检查点附带上述有界分类计数，差值用于定位该段调用量。读窗进入包含连接取得和 strict 前置检查，不能直接解释为纯连接或锁等待；Prisma 请求耗时也包含驱动排队，不能冒充数据库实际执行时间。诊断时钟不供给原计量，所有观察成本仍自然计入原区间。

释放后结清还分别记录 `release`、`released_preread`、`released_to_measure`、`released_transaction`。`released_measurement` 复用原结算采样，列出同一区间的墙钟经过时间、原已排除工具时长、实际计量和原预留上限；Task终态提交后的释放及复权仍计入原区间。累计用量不能代替该区间耗时，Task成功也不能清除尚未结清的预留。观察只在上述显式诊断中启用，不输出对象引用、SQL、正文或凭据；回调失败不改变原结果。

## 独立后端运行包

独立运行包由 [公共宿主打包器](../../scripts/package-platform-host.cjs) 选择此组合。完成下述构建及部署锁准备后，在本仓库根目录执行；把示例绝对路径替换成同一固定组合的实际材料路径。

```sh
node scripts/package-platform-host.cjs --host example-tickets --lock "/absolute/prepared-tickets/core.deployment.lock.json" --platform-package "/absolute/releases/platform-source.tgz" --platform-client "/absolute/rental-OS/apps/platform-api/generated/client/index.d.ts" --tickets-package "/absolute/prepared/example-tickets" --output "/absolute/releases/example-tickets-host.tgz"
```

运行包 Dockerfile 固定 Node 24.13.0，底座发行的 `versions.node` 须与它一致，合同版本沿同一正式出口。全部材料及输出路径须为绝对路径，`--platform-client` 必须指向执行脚本的本树 `apps/platform-api/generated/client/index.d.ts`，`--tickets-package` 使用已核定的完整工单包目录，`--output` 必须是尚不存在的 `.tgz`。依赖默认读取本树 `node_modules`，需指定已有依赖目录时追加 `--deps "/absolute/managed/node_modules"`。包保留完整工单包、组合迁移和公共观察所需原SQL，不加载Rental或AI，打包与材料核验不代表真实迁移、镜像构建或部署已经完成。

## 准备标准包与部署锁

准备项目锁定依赖及公共 Client 后，构建示范宿主。

```sh
npm run prisma:generate -w @rental-os/platform-api
npm run build -w @rental-os/example-tickets-api
npm run lint -w @rental-os/example-tickets-api
```

取得一个与当前源码 / 合同兼容的标准工单包，按 [Core准备链](../../packages/core-contracts/README.md#打包与本地安装准备) 核验并解包。包内须有实际dist、清单、同版本OpenAPI / 指南 / README / 许可和迁移。安装准备的宿主版本 JSON 取同一底座发行的完整 `versions`，含实际 platform / contract / node 和能力映射，字段沿[公共版本合同](../../packages/core-contracts/src/compatibility.ts)。用底座实际发行资料JSON与已准备Core包生成新部署目录。

```sh
node apps/example-tickets-api/dist/prepare-deployment.js <固定底座发行JSON> <已准备工单包目录> <新部署目录>
```

底座发行JSON使用正式 `CorePlatformReleaseSchema`，包含真实来源提交、整体摘要、平台 / 合同 / Node版本及当前公共数据计划，不能使用`latest`或占位摘要。结果返回 `core.deployment.lock.json` 与所选公共迁移加2份工单（001、003）的Prisma迁移组合；原SQL字节 / 摘要保留，输出路径不得覆盖已有部署。准备命令不连接数据库、不执行Core安装脚本。

## 登记、授权与使用

在获准独立数据库部署环境，使用同一组合的 schema 路径执行 `node node_modules/prisma/build/index.js migrate deploy --schema <新部署目录>/schema.prisma`，再运行 `npm run initialize -w @rental-os/platform-api` 创建SaaS主体。Core迁移原账名称固定为 `core.example-tickets.tickets.initial`，与运行观察相同，实际成功收据由原 Prisma 迁移账产生。当前进程提供同一独立库的 `DATABASE_URL`、初始化所需 `SEED_PLATFORM_PASSWORD`、认证所需 `AUTH_TOKEN_SECRET`，并将 `CORE_DEPLOYMENT_LOCK` 指向准备命令返回的固定锁。

运行依赖中的 `@rental-os/example-tickets-core` 必须是这份已准备包的相同字节。源码检出的 npm workspace 解析到 `packages/example-tickets-core`，部署者在独占宿主中将同一待部署包的[完整声明文件集](../../packages/core-contracts/src/package.ts)供给该实际解析目录，再构建 Web 和启动 API，已有作者稿先保全并核定去向。独立后端运行包已把完整标准包放入这个 workspace。公共 / 工单 API 的编译步骤在包供给前完成，保留所选包的实际 dist 和资料字节。宿主启动前重新核包与锁的ID / 版本 / 来源 / 摘要，实际公共和工单表 / 迁移状态还须通过准入检查。源码目录只有TS或缺清单时拒绝运行，不将作者的源码测试称为包已安装。

同一部署环境完成公共库初始化后，显式登记标准包声明的工单权限。命令读取当前进程的 `DATABASE_URL` 和 `CORE_DEPLOYMENT_LOCK`，不会加载环境文件。它会写公共Permission目录，须在获准的部署环境执行；重复执行保留原ID和角色关联，冲突整笔回滚。

本宿主的标准 Nest 模块在 HTTP 监听前，通过同一 `CoreHostPermissionStartup` 和公共库 Serializable 事务登记已核包清单。构造模块期间不查库，显式初始化与 Nest 钩子共用原 Promise。唯一[宿主生命周期](src/lifecycle.ts)在初始化前接管公共数据库的连接/关闭钩子；停止时先阻止未开始的登记和新请求，等待同一在途登记、原 Guard 与完整处理器，HTTP dispose 后再断开同一池。并发关闭共用原排空和断库结果，启动入口在 init/listen 失败后关闭同一个应用。客户端断线只弃置响应，原处理器继续到完成或失败；多值、文件和原错误仍交原 HTTP 出口。

显式命令可用于部署阶段提前核对。新增工单权限只进入可配置目录，角色和成员分配仍经原接口办理；生命周期包装调用同一个原 `PlatformAuthGuard`，不复制或放宽授权。[标准启动接线](src/app.module.ts) · [公共启动对象](../../packages/platform-core-host/src/core-host.module.ts) · [数据库归属接点](../platform-api/src/database.ts)

```sh
npm run register:permissions -w @rental-os/example-tickets-api
```

成功输出 `status=registered`、所选Core版本与 `permissions=7`，随后权限树可读到精确工单权限。新增`example-tickets:ticket:categorize`须显式分配给需要修改分类的角色，不因升级默认授予。登记失败时核包摘要、权限归属/类型及数据库，不能跳过门禁或用通配角色补成功。该命令不应用迁移、创建业务数据或授予租户/成员Core。

权限登记成功后，执行 `npm run start -w @rental-os/example-tickets-api`，再按[同包工单 Web 步骤](../example-tickets-admin/README.md#本地使用)启动界面。

当前 SaaS 管理者先通过 `POST /api/platform/core-host/deployment-admission/read` 读取工单部署准入。新部署尚无记录时，使用唯一 `operationId`、`expectedRevision: 0` 显式向 `POST /api/platform/core-host/deployment-admission` 提交已核定的 `accepting` 状态，并读回当前修订与原操作收据。已有 `stopped` 或其他修订按原事实办理，未知应答沿 `POST /api/platform/core-host/deployment-admission-operations/read` 只读核对。请求及错误字段从同版本[管理 HTTP 合同](../../packages/core-contracts/src/management-http.ts)与[部署准入说明](../../packages/platform-core-host/README.md#部署准入与存量切换)读取。该状态由同库原配置行持久化，工单新绑定及普通业务在原事务内复验。

部署准入、实际数据、租户授权、成员分配和绑定分别核定。完成部署准入登记后，SaaS管理员先创建测试租户，再使用 `/api/platform/core-host/tenant-grants` 开通工单，租户管理员给本人及需要的成员分配Core与工单角色，再办理首次绑定。业务入口是 `/api/cores/example-tickets/...`，支持创建 / 分派 / 开始 / 关闭及分页 / 原收据。包 / 注册、租户授权、成员分配、绑定 / 数据就绪分别成立。[同源接口资料](../../packages/example-tickets-core/src/openapi.ts) · [快速指南](../../packages/core-contracts/README.md#五步快速接入)

正式包已在独立 Windows 宿主完成按锁文件安装、唯一公共40模型Client、公共与工单原迁移、真实 API 启动和业务冒烟。验证覆盖 SaaS 授权、成员分配、首次绑定、创建/分派/开始/关闭、修订及同键冲突、租户隔离、成员撤权、Core停用/重开和原收据；数据库与 API 重启后原绑定、业务和操作结果保留。包检查仍独立核缺失及篡改材料，不以业务成功放宽来源或摘要。工单完整后台、同宿主双Core、Linux镜像和发布分别验收。

## 验证入口与前置卡点

公开标准包使用 `node packages/core-contracts/dist/check.js <已准备工单目录> --host <同版宿主版本JSON> --json` 核清单、入口和兼容。必要类型沿[内存类型入口](../../scripts/check-selected-prisma-types.cjs)的 `--mode platform --config apps/example-tickets-api/tsconfig.json`。原运行包 runner 同时编译旧双 Core 宿主，应在[完整历史检出 `46db0945…`](https://github.com/JinPen-G/Zelo/tree/46db0945dee92ac916f7265e95948943fc8b641d)运行 `node tests/rental-host-package.test.cjs`。该版的单工单材料用例覆盖完整包、唯一公共 Client、实际根装配、缺失及篡改材料拒绝。

首次绑定或普通业务因部署准入 unknown 拒绝时，先按上述 SaaS 管理步骤读取并核定原状态。缺 Client 先回公共 schema 生成步骤，缺清单或包摘要不符核同一待部署包与实际解析目录，公共数据版本不符核固定发行与本宿主原计划，权限目录缺项使用同一部署锁登记。绑定和原操作返回未知时保留原键，沿[只读结果及当前事实](../../packages/core-contracts/README.md#core-管理-http-合同)核对。单工单的独立安装、原迁移、业务HTTP及持久重启已有实际冒烟；完整工单Web、双Core和独立升级继续按各自组合核收。
