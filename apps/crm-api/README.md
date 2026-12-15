# CRM API 宿主

同仓双Core入口可通过 `FEDERATION_PUBLIC_ORIGIN` 静态选装[租户第三方与企业登录](../../packages/platform-server/src/modules/federation/README.md)。同一个Rental认证仓储安装唯一联邦会话参加者，协议入口沿原精确路由、Guard和请求生命周期。浏览器使用同源 `/api`，生产须配置实际HTTPS origin；开发入口只允许其原loopback Web origin。未提供该选项时维持原关闭行为；它不自动选装服务身份或Webhook。

源码已与底座及两个 Core 纳入同一个 Zelo workspace。日常使用根 `dev:prepare` / `dev:api`，沿本树生成 Client、完整包校验和原 Auth/Guard/请求生命周期；不再依赖其他仓或 output 中的源码快照。生产入口及固定包校验保持。

普通源码与固定候选的 `start`／`api` 默认等待 45 秒取得同锁、同端口的本次 API 监听回执。定位启动迟缓时可显式传 `--startup-timeout-ms 120000`，允许范围为 45000～180000 毫秒；成功报告实际等待时间，超时仍关闭本次子进程。该参数只改变单次观察窗口，不自动重试或代替监听证据。按日志区分 Core 装配、生命周期数据库连接、路由映射和监听阶段。

本应用在组合层显式选择 `@rental-os/crm-core`，复用公共平台的身份、Guard、请求上下文、数据库、Core 准入与成员分配。CRM 业务、SQL、迁移和页面仍由独立 Core 包持有；公共底座不反向导入 CRM，也不依赖 Rental 数据。

独立 CRM [装配](src/assembly.ts) 和复用 Rental 宿主的[双 Core 装配](src/rental-collaboration.ts) 均提供公共企业工作能力配置与本人能力目录，不再仅依赖零 Core 应用工厂。二者分别复用原租户权限与 Rental 的原经营空间精确投影。服务使用同一认证、数据库、订阅和部署准入；未登记能力模板时返回空目录，不从前端预设生成可执行模板，也不启用模型或另建任务账。

## 入口与事务

- [main.ts](src/main.ts)读取进程指定的部署锁，检查 Node 与合同版本后启动 Nest；API 前缀为 `/api`。入口不读取环境文件，不执行迁移。
- [assembly.ts](src/assembly.ts)核对实际安装的完整标准包与公共数据基线，组合公共 Core 服务和 CRM。HTTP 绑定与 CRM 初始化使用同一个 `composePlatformCoreBindings` 实例，原 opaque 事务句柄经该实例解析；事务中的部署观察复用原连接。
- [app.module.ts](src/app.module.ts)连接公共 Auth/Guard、CRM HTTP、同源 OpenAPI 和权限目录。宿主仅登记清单中的权限元数据，不自动授予任何角色、租户或成员。
- [lifecycle.ts](src/lifecycle.ts)持有唯一数据库生命周期：停止接收新请求，等权限初始化、Guard 和完整处理器结束，HTTP 关闭后断库。客户端放弃响应不取消已派发的业务操作。
- [CRM Core](../../packages/crm-core/README.md)提供业务实现，[CRM 管理端](../crm-admin/README.md)提供独立 Web 装配。

默认宿主提供首次绑定、配置、本人客户、联系人及联系偏好、基础资料共享、销售流程与商机、手工活动、客户及商机待办、附件 API、原服务记录/跟进查询与原操作核对。跨 Core 服务记录和跟进由下述正式协作参加者提交；缺少来源参加者保持不可用。线索、持久提醒、自动化获客和 Agent 继续建设。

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

先给操作者当前双方 Core 成员资格、客户主关联及原动作/字段权限，再沿原绑定入口初始化 CRM。后台明确建立原 Rental 订单与已有 CRM Customer 的关系；无关联/多关联进入待人工。通过原自动化页保存并发布 `ruleDefinitions()` 给出的两条规则，委托为发布人。普通 `order.settle` 的同事务原成功收据触发 `order.settled`，随后原 Activity 与 Task 分别提交。默认 worker 关闭，沿受权 `/api/platform/automation/advance` 有界推进，不在启动时自动发布规则。

目标暂不可用时，原事件和执行先留下同一协作定位；实际业务事务仍核当前双方权限。后继失败只接续后继原步骤；已派发只查询原键/收据。修正关系不改已采用版本，停用 Core 保留当前仍获权原结果读取，撤回成员或对象权后拒绝读取。删除预检保留协作引用，不把缺表或观察失败判作没有历史依赖。

双Core宿主在同一自动化实例静态装配协作 `executionRetention` 与 `eventRetention`，清理前核当前租户的原执行/事件引用。时间线所需事件及成功步骤引用继续保留；只有引用按正式生命周期释放后才交原有界清理器处理，不删除第18外键或另记成功账。

### 显式服务身份与原事件出站

`composeRentalCrmCollaboration().serviceIntegration` 给出两Core各自的 `participants.cores`、`participants.operations` 与 `connectors`。`rental/order.settled/v1` 读取原订单完成事件；`crm/service.recorded/v1` 读取原Activity及其受权Rental来源。只接受显式选定对象，字段从各Core同源schema选取；服务主体始终是 `ServicePrincipal`，负责人仅用于当前委托复权。未登记普通订单、客户、Activity或Task写操作，也没有入站写连接器。

选装入口 [rental-external-integrations-main.ts](src/rental-external-integrations-main.ts) 调用 `rentalCrmCollaborationModule(lock, { externalIntegrations: {} })`，将这组 `participants` 传给公共 `createPlatformServiceIdentities`，把 `connectors` 传给 `createPlatformWebhooks`。模块通过Rental的 `additionalHttp(assembly, platform)` 复用唯一公共模块、数据库、原 `PlatformAuthenticationRepository` 与 `SecretBox`；经营模块只创建一份 `PLATFORM_COMMERCE`，服务占用登记沿 `serviceIdentityCommerceAuthority()`。不另建缺extension的身份仓储，不把Rental负责人变成AutomationActor。上述工厂、Guard、模块及OpenAPI分别沿 `@rental-os/platform-server/service-identities`、`/external-webhooks` 正式出口组合。

沿已有 `build:collaboration` 构建后，显式运行 `node apps/crm-api/dist-collaboration/rental-external-integrations-main.js`。进程配置与普通双Core入口相同，须先准备包含公共第19迁移的固定三仓组合和原库账；入口不执行迁移或开户，不自动授予服务配额、创建连接或启用投递。普通 `start:collaboration` 和单CRM构建继续关闭该选装，不新增安装依赖。

同一Webhook实例的 `application.outbound` / `application.retention` 经宿主的可选 `outbound` / `eventRetention` 交给**这个**自动化实例。闭包在接收请求前由唯一Nest provider完成，缺件抛错；既有协作execution/event保留参加者仍登记。`createPlatformDiagnosticsRuntime` 创建一份有界Recorder，自动化与Webhook复用同一实例，采样和worker默认关闭。受信调用方可显式使用 `bootstrapRentalCrmExternalIntegrations({ network, diagnostics })`；`network` 仅接受正式 `StaticIntegrationNetworkPolicy` 的精确独占origin/IP，不能从环境或租户输入取得内网例外。默认仍拒绝私网，未选择联邦登录或任何入站行业写操作。

请求沿原Rental身份middleware、精确分流和生命周期，选装Guard只接受实际登记的两个服务POST及原签名接收GET/POST；错误方法、未登记服务、staff路径均不借用该入口。服务管理和Webhook管理仍走当前人类租户权限，服务凭据不能进入普通人类API。原Nest `rawBody:true` 与Webhook控制器直接消费原始Buffer，签名/时效/限流及持久回执仍由公共实现负责。

公开输入是各Core的 `RentalServiceCompletionReadSchema` / `CrmServiceRecordedReadSchema`；正式HTTP路由分别为 `/api/integrations/services/rental/order.settled/v1` 与 `/api/integrations/services/crm/service.recorded/v1`。原服务凭据、租户头、租约和服务范围仍由公共运行器验证。当前合成库定向证据只覆盖Core参加者的当前成员/对象/字段及原事实读取，不包括第19迁移、真实凭据管理或外部Webhook投递。

当前公开接线仍为开发候选；原独占合成库已验证真实双Core原业务、撤权/停用、部分成功和unknown同键恢复。最终纠错/分页/排队换会话页面尚未实页复验；API、内存行为及构建分别留证，不能互相替代。验收组合须列明三个仓库完整固定SHA，无模型调用、外发、发布或生产迁移证据。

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

Core 的 SQL、事务与绑定行为继续使用其现有内存测试。生命周期可用受控数据库/权限端口验证排空和失败行为，但这些证据不替代真实 Auth、MySQL、迁移、标准包启动或浏览器首次配置验收。本阶段没有独立运行包发布证据。

### 续租来源

同锁选中 CRM 与 Rental 且两端提供成员读取接口时，[组合宿主](src/rental-collaboration-host.ts)通过 [CRM 适配](src/crm-collaboration-core.ts)提供内部 `renewalReads`。在当前成员的原事务内读取明确关联的客户与订单，交付前必须用 `revalidateOn` 复读。关系覆盖只限于本次可核窗口。此读口不产生业务事件，不创建客户待办，不持有后台持续授权。原服务完成自动化独立运行。
