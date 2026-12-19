# example-records

`@rental-os/example-records-core` 是租户范围的通用业务构件接手例（由正式生成器生成后扩展），包含真实 PostgreSQL 读写、列表/详情/新建/编辑/归档页面、同源 HTTP/OpenAPI、标准包命令和可启动的 API/后台宿主。底座依赖固定于[提交 df0308ae33d8a66cc09b688a9fcb5f3c54301a02](https://github.com/JinPen-G/Nativark/blob/df0308ae33d8a66cc09b688a9fcb5f3c54301a02/packages/core-contracts/README.md)，精确版本、公开手册摘要与命名空间保存在 [core.scaffold.json](core.scaffold.json)。使用者不需要维护者的私有资料。

记录默认仅创建者可读写；创建者具备 `example-records:item:share` 才能显式设为租户内获权成员可读，修改仍限创建者。其他租户始终不可见。SaaS 管理员不取得业务身份。包内没有账号、密钥、业务 Seed、默认角色授权、AI 工具或第二套认证实现。

生成器和清单的底座范围均为 `>=0.2.2 <0.4.0`，公共 Core 合同为 `>=0.1.1 <0.2.0`。0.3 系列的安装入口沿用同一公共合同、授权和原迁移；本 Core 仍按自己的组合准备部署锁与数据，不能套用零 Core 的安装/升级计划。兼容范围不替代固定源码、完整包摘要和实际宿主核验；0.4 及以后须重新核定。

## 在固定公开底座开发

将本包放在所选底座的 `packages/example-records-core`，显式加入根 `package.json.workspaces`。所有 `@rental-os/*` 依赖都使用同一底座中的 workspace，不能把私有 workspace 版本号当作 npm 公网发行。外部依赖版本从同一根 npm v3 锁提取；生成器不修改根 package/lock，也不执行安装。

在获得本地依赖和独立数据库环境的操作许可后，按同版锁流程运行 `npm install --package-lock-only --ignore-scripts`、`npm ci --ignore-scripts`。公共 Client 使用唯一 `apps/platform-api/prisma/schema.prisma`；本 Core 的六张表沿参数化 SQL 读写，不需要另造或扩展公共 Prisma 模型。以下命令在源码工作区根执行，实际数据库配置由部署者提供：

```sh
node node_modules/@prisma/engines/scripts/postinstall.js
npm run prisma:generate -w @rental-os/platform-api
npm run build -w @rental-os/platform-api
npm run build -w @rental-os/example-records-core
npm run lint -w @rental-os/example-records-core
npm run lint:admin -w @rental-os/example-records-core
node packages/core-contracts/dist/capabilities.js --repo packages/example-records-core --query ItemService --json
```

上面的引擎准备是 `npm ci --ignore-scripts` 后显式运行同一锁版本的 Prisma 安装步骤，可能从官方来源下载当前平台二进制；它不连接数据库。目标为离线环境时，先按部署方受管工具链准备同版引擎，不能复制另一工作树正在使用的 Client 或 dist。

本包的 `lint` 会读取本包 `dist` 供 API 宿主解析；首次使用先执行 `build`，后续修改沿 build → lint → lint:admin。无需连接业务库的源码检查也可复用底座的 `scripts/check-selected-prisma-types.cjs --mode platform --config <本包或host的tsconfig路径>`。类型检查通过不代表实际数据库或页面通过。

| 修改对象 | 唯一入口与边界 |
| --- | --- |
| 字段、状态与输入 | [contracts](src/contracts.ts)，所有请求严格校验，不接受客户端 tenantId/createdBy |
| 业务与幂等 | [service](src/service.ts)，本人范围、修订条件、归档后不可编辑；同键同输入读取原结果 |
| 持久化与审计 | [postgres](src/postgres.ts)，原身份锁后取得租户业务锁；条目、回执、平台审计同事务 |
| 原平台接入 | [platform-host](src/platform-host.ts)，原身份/权限/Core准入/成员/订阅/绑定，不实现新 Guard |
| 数据就绪和移除 | [data-plan](src/data-plan.ts)、[server](src/server.ts)，原迁移摘要、公共结构观察器及移除依赖读取 |
| HTTP 与接口资料 | [http](src/http.ts) 的方法、路径和 schema 同时供 [Nest](src/nest.ts)、[OpenAPI](src/openapi.ts) 使用 |
| 记录页面 | [admin](admin/index.tsx)，消费公共 business-components 页；字段和传输页也由同一公共包提供 |
| 显式宿主组合 | [API装配](host/api/src/assembly.ts)、[模块](host/api/src/app.module.ts)、[Web入口](host/admin/src/main.tsx) |
| 清单与原迁移 | [manifest](src/manifest.ts)、[SQL](migrations/001-items.sql)，已应用迁移只追加，不能修改原文 |

## 制作并准备标准包

提交本 Core 实际源码，固定仓库 HTTPS 地址和完整 SHA。`package.json.version` 与 `CORE_VERSION` 保持一致；Core 来源属于自己的项目，不能用底座 SHA 代替。以下第三个参数是生成时同源的 `packages/core-contracts/README.md`，打包按保存的 LF 文本摘要核验。

```sh
npm run pack:core -w @rental-os/example-records-core -- <Core仓库HTTPS地址> <完整Core提交> <同源底座接入README绝对路径> <既有父目录中的新包.tgz>
```

打包先编译 Core 与 API 宿主，再复用正式 `corePackageFiles`、`inspectCorePackageFiles`、`renderCoreGuide` 和 `createCoreArchive`，只包含清单声明的文件，拒绝覆盖已有输出。归档含 API 的实际 JS、页面源码、OpenAPI、CORE_GUIDE、说明、许可与原迁移，不携带底座实现或 node_modules。单独读取元数据可用 `npm run metadata -w @rental-os/example-records-core -- openapi` 或 `-- manifest <Core仓库HTTPS地址> <完整提交>`。

部署者在另一份同源、干净的公开底座中准备自己的依赖、公共 Client 和公共 API 构建。把 Core tgz 带入该工作区，宿主版本 JSON 取真实底座发行的 `versions`，包括实际 platform/contract/node/capabilities；不使用占位摘要或浮动 main。将标准包准备到该底座的**既有 `packages` 目录**，以保持公开 UI 构建配置的相邻包关系：

```sh
node packages/core-contracts/dist/prepare-install.js <Core.tgz> <SHA256> <底座根/packages绝对路径> <宿主版本JSON>
node packages/core-contracts/dist/check.js <返回的directory> --host <宿主版本JSON> --json
```

准备命令返回 `prepared / already_prepared` 与 `deployment=pending`，不会安装依赖、连接数据库或运行包代码。将返回的实际包目录（`packages/<ID>-<版本>-<摘要>`）加入该独立宿主根 workspaces，并按同源锁流程准备依赖。不要同时保留另一个同名源码包，不覆盖开发者的原目录，也不在已准备包中重建 API；其声明文件必须保持标准包原字节。两端实际解析的 `@rental-os/example-records-core` 都须指向此完整标准包。

## 准备数据和运行宿主

[部署准备命令](host/api/src/prepare-deployment.ts)接收正式 `CorePlatformReleaseSchema` 发行 JSON、同一已准备 Core 目录与新部署目录。底座发行资料沿[公共 API 的固定发行入口](https://github.com/JinPen-G/Nativark/blob/df0308ae33d8a66cc09b688a9fcb5f3c54301a02/apps/platform-api/README.md#固定发行与部署锁)取得；实际公共数据计划须匹配。下面的命令在独立宿主根执行：

```sh
npm run prepare:deployment -w @rental-os/example-records-core -- <固定底座发行JSON> <已准备Core目录> <新部署目录>
```

返回的新目录包含 `core.deployment.lock.json`、数据源 schema 和公共原迁移加本 Core 原迁移，仍为 pending。数据库先区分空库、已初始化且兼容、未知或不兼容旧库；读失败不是空库，未知旧库停止并沿原升级办法处理。账号与准入顺序对照[固定公共安装说明](https://github.com/JinPen-G/Zelo/blob/e42ffbe38a5f31b3080aa51310f208a96f835d37/apps/platform-api/README.md#从诊断到初始化与就绪)，实际依赖仍以本包固定的底座材料为准。该说明中的 `platform`/`public-ai` 安装命令只处理各自组合；`selected-core` 不代办本 Core 的迁移和账号步骤，继续使用下面的组合 schema 与原公共初始化。

只有在明确获准的目标环境，才执行组合迁移及公共初始化：

```sh
node node_modules/prisma/build/index.js migrate deploy --schema <新部署目录>/schema.prisma
npm run initialize -w @rental-os/platform-api
```

公共初始化只创建原 SaaS 主体，不创建业务租户、条目或 Core 授权；已有账号沿原初始化合同保留，不重置密码。当前进程提供自己的 `DATABASE_URL`、`AUTH_TOKEN_SECRET`；初始化时另提供 `SEED_PLATFORM_PASSWORD`。本包不读取 `.env`，不要将这些值写入源码或归档。

PowerShell 设置当前进程的固定锁后，两端使用同一个标准包启动；Bash 用等价的 `export CORE_DEPLOYMENT_LOCK=...`。下面的启动命令会监听端口并访问配置的业务库，须在获准环境执行。

```powershell
$env:CORE_DEPLOYMENT_LOCK = '<新部署目录>/core.deployment.lock.json'
npm run start:api -w @rental-os/example-records-core
# 在另一个相同配置的终端：
npm run build:admin -w @rental-os/example-records-core
npm run dev:admin -w @rental-os/example-records-core
```

API 默认 3000，`API_PORT` 可显式调整；Web 默认 5177，`ADMIN_PORT` 可调整，开发代理 `API_PROXY_TARGET` 默认 `http://127.0.0.1:3000`。浏览器固定请求同源 `/api`；正式 Web 部署使用同源 API 或受控反向代理。API `TRUST_PROXY_HOPS` 默认 0，只有核定代理跳数的环境才配置。Vite 不读取 `.env`、不公开进程密钥，只向浏览器提供通过包摘要核验的清单。

Web 命令固定使用 Vite 的 `--configLoader runner`，让公共 `@rental-os/platform-admin/vite` 的 TypeScript 配置及其相对导入由同一加载器处理。直接调用 `vite build`、`vite preview` 或开发命令时也须保留此参数；默认 bundle 加载器可能把公共 TS 出口外部化，导致 Node 报 `ERR_MODULE_NOT_FOUND`。不应为此修改底座源码导入或复制公共配置。

同源workspace的开发服务器若把公共合同的CommonJS产物作为浏览器ES模块加载，可能报告“does not provide an export”。可使用已构建产物的原预览入口核实页面：先执行上面的 `build:admin`，再在独立宿主根运行 `node node_modules/vite/bin/vite.js preview --configLoader runner --config <已准备Core目录>/host/admin/vite.config.mts --host 127.0.0.1 --port 5177 --strictPort`，保留同一个部署锁与API代理设置。预览是明确启动的本地验证服务，不替代正式反向代理部署；不要通过改包字节或关掉锁核验绕过模块问题。

启动前会拒绝 Core 标识、版本、源码来源或完整字节与锁不一致的包，以及 Node/合同版本不符的组合。原 `CoreHostPermissionStartup` 在监听前登记本清单的精确权限目录；登记不是角色授权。[唯一生命周期](host/api/src/lifecycle.ts)等待原权限登记、Guard 和完整处理器结束，HTTP 关闭后释放同一数据库池，客户端断线不取消已派发的事务。

## 准入、授权、使用和停用

公共健康入口是 `/api/health`，本宿主组合资料是 `/api/openapi.json`。管理请求都复用[正式管理合同](https://github.com/JinPen-G/Nativark/blob/df0308ae33d8a66cc09b688a9fcb5f3c54301a02/packages/core-contracts/src/management-http.ts)，字段与错误从该版本 OpenAPI 读取：

1. SaaS 管理员登录并完成原首次改密，读取 `POST /api/platform/core-host/deployment-admission/read`，指定 `coreId: "example-records"`。仅确认尚无记录时，用唯一 `operationId`、`expectedRevision: 0` 向 `deployment-admission` 显式登记 `accepting`。已有 stopped/修订保持原事实；失应答只查 `deployment-admission-operations/read`。
2. 经公共租户管理创建业务租户和首个管理员，再从“租户 Core 授权”开通本 Core。租户管理员登录，在角色权限中显式选择 `example-records:item:read`、`example-records:item:create`、`example-records:item:update`、`example-records:item:archive` 所需项，在人员管理中分配角色，并在“成员 Core 分配”分配自己和业务成员。每项使用其适用身份，SaaS 会话不能调用条目业务。
3. 已分配的租户管理员进入“条目设置”，通过原绑定服务完成首次设置；重复进入只读取原绑定。成员随后可使用列表、新建、详情编辑与归档。列表搜索和总数来自同一数据库观察，后台不生成替代业务数据。新建仍受原订阅新业务准入约束。
4. 成功写入返回原 `{data,requestId}` 信封内的 `operationId` 与条目快照。网络错误、超时或500不证明没有提交；页面保留原操作键并只调用 `POST /api/cores/example-records/components/record/receipt`（`{id: 原键}`）。暂不可用时继续保留定位，不换键重发。精确拒绝、旧修订与未知结果分别处理。
5. 停用与重开仍走原租户 Core 授权入口：先读 `tenant-grants/read`，按当前修订显式更改并核原收据；成员撤回使用 `member-assignments`。停用不删除绑定、条目或原回执，重开不重新分配已撤回成员。普通业务继续核 Core/成员/权限；原回执入口只在当前精确读权限、原绑定、本人对象及原操作者均成立时读取历史结果，不恢复业务执行权。

Core 已提供真实历史与未归档依赖检查。完整移除还需要平台任务、回调及历史依赖权威：宿主通过 `composeApplication` 的 `platformRemoval` 参数接入原 `CorePlatformRemovalSource` 后，才有完整 `removal/read`；默认未提供时保持不可用，不把停用视为排空或删除许可。

本模板接入的是正式 Core 管理与 CLI 包准备。在线版本发现、付费授权及 AI 不在此宿主中装配；没有权威时不可用。静态包准备不代表迁移、部署准入、授权、绑定或业务已经成功。

## 通用构件接入

生成来源继续保存在 [core.scaffold.json](core.scaffold.json)。本例新增部分使用同一候选中的 `@rental-os/core-contracts/business-components`、`/business-components-http`、`@rental-os/platform-server/business-components`、`@rental-os/platform-core-host/business-components` 和 `@rental-os/platform-admin/business-components`；原 df0308 仅是生成器基线，运行新构件须使用包含这些出口的固定候选，不能拿旧底座单独运行。固定提交和完整包摘要共同决定实际组合，不用浮动 main。

- [business-definition](src/business-definition.ts) 声明稳定对象/字段ID、分组、条件、动作和适用端 `admin`。`review` 分类必须填写说明；普通、导入和批量均调用同一个 [ItemService](src/service.ts)，没有行业替身。
- [business-components](src/business-components.ts) 实现服务端查询、当前对象ACL、业务动作、原收据、查重事实和迁移范围。通用模块不查询示例表；另一Core提供自己的参加者和同名命名空间SQL。
- [platform-host](src/platform-host.ts) 复用原主体/角色锁、Core成员/准入/绑定，Core动作及扩展值在同Native事务提交。不会以视图、提及或前端隐藏字段自授权。
- [admin](admin/index.tsx) 只登记列表、新建、详情、字段和传输路由，设置页继续使用原Core绑定。原生成器CRUD HTTP不再并行安装；唯一 [HTTP](src/http.ts) 与 [OpenAPI](src/openapi.ts) 使用同一请求/响应schema。
- [files](host/api/src/files.ts) 接入原 FileStorageApplication、当前存储配置、签名、唯一数据库和审计。未配置或未通过原真实连接检查时不可上传；不会启用模拟文件。

扩展字段最多32个，定义及值均有修订。Core只允许选择声明的普通/敏感权限方案；敏感方案需要 `example-records:item:private`。配置权不代替字段读写权。改名保留标识，停用保留历史；类型/必填/枚举变化和重新启用都先扫描作用范围，按当前完整规则复核旧值，明确填写不兼容值并确认同一影响摘要。停用期间改过规则不能在重新启用时跳过迁移。示例仅允许迁移本人对象，遇其他创建者的数据拒绝；扩大迁移权须在业务Core提供正式参加者。历史按当前字段ACL投影，旧标签和类型来自保存时快照。旧表单提交明确拒绝。

列表使用服务端分页、类型化AND/OR条件和排序；最多100条/页、24个条件节点、3层组合、4个排序。个人与租户共享视图保存同一查询和列；共享不扩权，不可用字段使旧视图要求修复。筛选/排序不能猜测隐藏字段。

## 批量与文件传输

CSV/XLSX导入只新增，使用当前字段模板、显式表头映射和重复跳过；最多2MiB、500行、64列，每格4000字符。XLSX只接受单个可见工作表中的静态文本/数值/布尔值；日期填写 `YYYY-MM-DD`。宏、公式、外链、加密和异常压缩拒绝。CSV导出转义公式前缀，XLSX导出将文本保存为字面单元格。

预览保存文件摘要、映射、定义版本、查重/对象事实以及逐行原键；不写业务行。确认先复核整批依据，每行提交前继续检查当前权限与原Core规则。已占用或unknown的行只读原收据，超时/刷新/取消不产生再次派发权。取消仅处理尚未提交行。部分成功保留逐行结果，最近本人批次可以重开；同一批次继续未执行项需用户明确操作。

导出按当前筛选或选择生成一致截点，在交付CSV/XLSX时再次复核字段版本和每个对象权限。批次输入和导出正文保留24小时；到期不可确认/下载，访问传输入口时有界清除过期正文，原批次/行键及结果留存。生产宿主可在自己的维护窗口调用同一 `redactExpired`，本包不另起后台调度。配置迁移最多扫描5000对象、显式迁移值最多500项；超限需要业务Core分阶段处理。

## 附件与评论

对象的 `comments` / `attachments` 分别选装。关闭评论后，HTTP/OpenAPI与直接服务只允许删除已存在且当前有权的评论，保留受权历史/原键收据；禁止新增、编辑和新提及。关闭附件后撤下新上传入口，原文件权威也拒绝新会话，已存在且输入、归属一致的本人原会话可继续核对/完成，旧绑定可下载、解绑和回收。善后仍执行当前对象ACL和原文件状态，不因停用能力自动重发unknown；有历史或在途依赖时须保留宿主参加者。后台能力关闭后仍显示本机已保存的原评论/上传核对入口；无本机待核对引用的历史维护使用上述受权API。

对象权限作用于评论、历史、提及与下载。评论最多200条/对象、4000字/条、10个提及；作者可编辑/删除，其他成员需moderate权。每次编辑有原操作键和历史修订，删除不物理抹除审计。提及只接受当时同租户、已分配Core、具备读取权的成员。示例可把本人记录显式共享后提及另一成员；取消共享、撤回成员/读权或删除评论后，站内“我的提及”不再释放正文。

提及在同一事务的原 `NotificationSendLog` 和 `AsyncJob` 保存稳定引用，状态为queued，没有正文、sentAt或外发成功。受权站内读取是本片实际消费入口，外部渠道未装配。本宿主不安装通用jobs手动执行入口；其他宿主必须将 `business-components.mention-reference` 保留给受控消费者，不能交旧mock执行器。

附件上传沿原15分钟会话和20MiB上限，一次PUT后以原会话冻结、同事务绑定；失应答先查原创建键/会话，不能重新PUT。解绑立即拒绝新的下载引用，原文件沿原清理器显式回收；已派发删除unknown只查原对象。原签名下载有效期5分钟，已签发URL的存活窗口沿原文件合同，不宣称撤权能使已签URL即时失效。记录归档保留附件及历史，本例没有硬删除对象入口。未完成暂存沿原 `FileStorageApplication.cleanup`，宿主自己的维护生命周期必须保留对象范围，不能跨Core扫文件。

停用不删除六张自有表、评论、批次或原账；存在这些数据时移除检查保留history阻断。正式安装/迁移/卸载沿原Core管理，通用包零Core时没有示例表依赖。

## 正式动作与同事务交接

独立消费者从 `@rental-os/example-records-core/business-components` 取得 `createRecordsBusinessPort<Tx>`，其 `apply` 与 `receipt` 是同一 `BusinessObjectPort` 的正式动作/原结果接点。`@rental-os/platform-core-host/business-components` 的 `createPlatformBusinessExecution` 提供 `run` 和 `join`；已有受控事务使用 `join` 复核原主体、Core、绑定及字段权，不新开嵌套事务。普通页面、导入和批量仍通过 `BusinessComponentsService`，不能直接调用低层参加者绕过扩展版本。

`createRecordsBusinessPort` 的 `audit(tx, StoredReceipt)` 在业务行、原操作回执写入后、同一事务提交前调用。正式事件参加者沿该 `tx` 登记最少引用，同时保留原平台审计；异常使业务和交接一起回滚。`StoredReceipt` 从包主出口发布，含原操作键、操作者、输入指纹和记录当时的版本/快照。回放原键读取已有回执不会重复调用此参加者。记录快照不自动成为可公开事件正文，接收者须重新核当前对象和字段权限。

## 记录事件与自动化

本宿主显式装配 [automation](src/automation.ts)，正式出口为 `@rental-os/example-records-core/automation`。需包含公共数据 **0.1.11 / 16份迁移**、正式events/automation及business-components窄出口的同一固定底座。历史0.1.10组合不含自动化表，不能只复制页面或新脚本运行；旧AI/MCP候选兼容范围保持，不在此例选装。新的标准包白名单含此适配的源码、JS及声明，原两份Core SQL/原账保持。

事件 `record.changed@1` 使用原操作键的SHA-256建立稳定ID，含最少 `recordId/revision`，按对象修订从1连续编号。正式收据在同事务确认，不释放标题、描述、扩展字段或用户正文。当前对象/字段和Core准入在新动作与普通事件读取时复核；已派发实例的核对、详情和通知收据按 `original_receipt` 观察用途复核本人原结果读权、对象/字段ACL及绑定数据版本。只停Core不清除仍合法的原结果读权，真正撤销读权仍拒绝且不重派。取消共享或撤权不释放历史对象定位。自动化引出的变更保留原root/cause/depth，同一因果链不会自动再次触发同规则。原提及账 `business-components.mention-reference` 由自己的受权入口消费，不交自动化或通用mock jobs。

正式动作 `record.archive@1` 沿 `BusinessComponentsService` 的准备/执行/原收据，仍检查本人对象、归档状态、对象修订、扩展定义和字段权限。输入为 `recordId`、`revision`、`definitionRevision`；后者须来自当前“记录字段”的正式定义修订，变化后旧规则拒绝。自动化长动作键按同源 `recordsAutomationOperationId` 确定映射为原Core允许的36字符键，准备/执行/恢复始终用同一值；没有失败后换键。此动作不自动重试；原结果未知只读原收据。

1. 按前文完成真实包/部署锁、18份组合迁移、Core准入、租户授权、成员分配、角色与首次绑定。租户委托还须有 `system:integration:manage` 及所选记录动作权限。SaaS不能代租户发业务。
2. 本包后台显式贡献“自动化”页面。建立事件规则，选择“记录已提交”，条件 `revision = 1`，动作“通知本人”；保存、校验后发布。通知只经原账送达站内，不调用邮件或模型。
3. 建第二条同源事件规则，条件同上，选择“归档本人记录”：recordId来源选事件字段recordId、revision选事件字段revision、definitionRevision填写已核定义修订。发布不会授予额外业务权。
4. 通过原“业务记录”页面新建记录。原收据、事件和两条实例在业务提交事务中保存。默认worker关闭；到自动化页明确“推进一轮”，核记录已归档、站内通知以及原结果引用。定时通知可独立建立，先预览时区/DST/有限补跑与重叠策略，再发布。
5. 重新打开页面仍读原实例。失应答、进程重启和租约到期不自动重发动作；详情提供原动作键和只读核对。停用规则或撤回成员/Core权阻止新动作，历史保留；不要以取消请求断言业务已回滚。

部署装配见 [assembly](host/api/src/assembly.ts) 和 [app.module](host/api/src/app.module.ts)：一个数据库、一个诊断Recorder、一个自动化runtime。后台委托在原账号/角色锁内调用原Core准入及业务构件，不伪造浏览器会话。主链的公开管理/恢复入口与保留政策见[自动化说明](../platform-server/src/modules/automation/README.md)。

类型、静态标准包检查与真实PostgreSQL 17/浏览器/S3证据分别登记；源码存在不等于实际验收完成。本例不包含真实账号/凭据，不部署外网，也不改变前批四端客户端合同。
