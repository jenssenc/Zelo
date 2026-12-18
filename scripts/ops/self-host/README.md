# 自部署诊断与恢复

适用路径为 Linux amd64、Docker、PostgreSQL 17 与 Node 24.13.0。先按[公共宿主安装说明](../../../apps/platform-api/README.md)使用固定源码、正式锁/迁移及独立数据库；Core/AI使用所属宿主的完整固定组合。这里不替代[原固定镜像部署](../deployment/README.md)，也不把开发构建直接部署到服务器。

本机维护先运行 `node scripts/ops/platform-doctor.cjs --steps`。需要读取真实库时显式选择原 `--profile` 与 `--database`；需要服务状态时使用原 `--service` 或新的 `--diagnostics`。命令默认不初始化、不迁移、不读取 `.env`。当前维护会话的分层状态和性能采样协议见[诊断入口](../../../packages/platform-server/src/diagnostics/README.md)。

部署时分别准备公开域名和可信 HTTPS 反向代理、明确的代理跳数、原邮件/文件配置、独立保管的加密密钥，以及单独的备份存储。健康检查只表达进程存活；安装账、文件可读、邮件可达、租户/成员授权和业务状态须分别核对。未配置邮件/对象存储不允许用假成功替代。网络或授权故障按原操作/结果读取，不能换 ID 重发。

## 从零开始自部署

先选择材料：已有正式 Release 时核原 Tag、完整提交和下载摘要；自行评估源码候选时，按[正式源码导出](../../../packages/core-contracts/README.md#单独取出底座源码)取得一个固定提交的零 Core 归档。根版本号、分支推送或源码导出成功均不表示已发布。本指南使用原命令，不提供未经核收的镜像或下载地址。软件许可见包内 `LICENSE` 和各保留第三方许可；模型、邮件及业务 Core 的服务和授权另行配置。

以下在**零 Core 源码归档的解包根**执行，先通过受控进程环境提供 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`SEED_PLATFORM_PASSWORD`，值及规则见[公共 API 配置表](../../../apps/platform-api/README.md#默认零-core-的五步)。`.env.example` 仅作字段参考，不把模板密码用于部署，也不复制成会被 Prisma 隐式读取的 `.env`。完整 Git 检出的根包装器使用另一套 `ZELO_PLATFORM_*` 配置，不能混用两种根命令。

```sh
node scripts/ops/platform-doctor.cjs --profile platform --steps
npm ci
npm run db:generate
npm run build
node scripts/ops/platform-doctor-install.cjs status --profile platform
```

首次 doctor 缺依赖、Client 或构建产物会报告缺项；只运行到上一步不会写数据库。`status` 真正读取原账和物理状态，取得空库或兼容前缀的 `migrationApproval` 后，核准目标与迁移范围再继续：

```sh
node scripts/ops/platform-doctor-install.cjs migrate --profile platform --approve <本次migrationApproval>
node scripts/ops/platform-doctor-install.cjs initialize --profile platform
node scripts/ops/platform-doctor.cjs --profile platform --database --steps
npm run dev
```

`npm run dev` 供首次验证，启动已构建 API 和 Vite 后台：API 默认3000、后台默认5176。用租户编码 `platform`、账号 `admin` 和本次提供的初始口令登录，先完成改密；重复初始化保留原口令。SaaS 管理员创建业务租户与首位管理员，后者用返回的一次性口令登录并改密。初始化不创建业务租户、Core 或默认模型；未知结果先读原状态，不能改密码后反复初始化。

正式 Linux 运行沿[独立后端运行包](../../../apps/platform-api/README.md#独立后端运行包)制备 Docker 上下文，公共 Web 使用同次 `apps/platform-admin/dist` 并由受管 HTTPS 代理提供同源 `/api` 和 SPA 路由回退；不要把 Vite 开发服务作为生产入口。镜像构建、迁移、启动和验收分别办理，源码归档不附带已安装依赖、生成 Client 或业务数据库。

| 下一步 | 原入口与实际边界 |
| --- | --- |
| Admin 与首次租户管理 | [后台使用](../../../apps/platform-admin/README.md#本地使用)；零 Core 可登录和管理公共设置，业务目录为空 |
| Agent 与模型 | [公共 AI 选装](../../../apps/platform-api/README.md#选装公共-ai-管理)及[Web入口](../../../apps/platform-admin/README.md#选装公共-ai-管理)；未选装不挂工作中心，已选装但缺模型/权益/政策仍不可执行，切模式不调用模型 |
| 业务 Core | [五步接入](../../../packages/core-contracts/README.md#五步快速接入)；固定标准包/部署锁/专属 Client，再核部署准入、租户授权、成员及对象范围，保存候选不是安装完成 |
| MCP | [正式选装合同](../../../packages/mcp-server/README.md)；须由所选宿主装配 OAuth、当前授权、计量及工具，默认公共 API 和公共 AI 启动不自动开放 MCP |
| 排错、备份与恢复 | 本文下方正式入口；诊断默认只读，恢复进独占空目标，外发保持关闭 |
| 升级或发行接手 | [当前/候选及原结果](../../../apps/platform-api/README.md#单对象升级与中断接续)、[发行顺序](../deployment/README.md#自部署开源版发行接手)；先核兼容与可恢复备份，失应答不换键重做 |

选装 AI、MCP、独立 Core 的准备器和源码不属于零 Core 包的依赖闭包；上述链接在发行包中指向相同固定源码。取得该固定完整检出及相容的正式材料后再执行所属准备命令，不能把当前源码中的可选入口误作已安装模块。公共模型以[所选 schema](../../../apps/platform-api/prisma/schema.prisma)为准，数据版本、迁移集合与摘要统一读取[数据计划](../../../apps/platform-api/src/platform-data.ts)；不要把下文历史演练的计数当成当前安装清单。

## PostgreSQL 客户端与隔离恢复

运维客户端默认使用 `OPS_POSTGRES_CONTAINER`（默认 `rental-os-postgres`），内部端口 5432；宿主映射由 `POSTGRES_HOST_PORT`、`POSTGRES_BIND_HOST` 明确指定，只接受 IPv4 回环绑定。需要宿主原生客户端时，将 `POSTGRES_BIN_DIR` 指向受管绝对目录；macOS 可使用 `/Applications/Postgres.app/Contents/Versions/17/bin`。每次操作先核 psql/pg_dump 与实际服务端的主版本，口令只经子进程 `PGPASSWORD` 环境传入，不进入连接参数。

管理动作须显式配置不同于应用账号的 `OPS_ADMIN_USER` / `OPS_ADMIN_PASSWORD`，不使用初始化口令或应用账号兜底。只新建并登记本次独占的专用克隆库，创建时关闭连接；先撤销 PUBLIC 的数据库连接，再开放管理连接并收紧 schema 权限。通过原恢复/隐私屏障后才授予应用连接、表及序列权限。保留库也要回收临时授权；异常或断线按原库名和原记录核查，不换库名重发。

`preflight`、`backup`、`restore-drill`、`release-gate`、`upgrade-drill`、`restore-source` 等旧 CLI 仍在环境加载与子进程前停用；本次引擎改造不恢复其业务入口。零 Core 安装与备份继续使用上文正式 doctor / platform-backup 入口。

## 推荐操作顺序

1. 固定正式源码/标准包、完整组合锁、Node与PostgreSQL版本；按[公共宿主五步](../../../apps/platform-api/README.md#默认零-core-的五步)准备独立库和Client，显式迁移/初始化后运行状态诊断。生产运行包沿同文的“独立后端运行包”使用原Docker构建入口，不能把当前测试目录变成部署路径。
2. 数据库只暴露给所选应用网络；应用置于已有受管HTTPS代理之后，域名证书、可信代理跳数与允许来源明确配置。将[公共Web](../../../apps/platform-admin/README.md)的API代理指向同一宿主，实际核HTTPS登录/首次改密与当前权限。外部域名/证书仍由部署方维护，不是doctor可自动开通的服务。
3. 在原[集成配置](../../../packages/platform-server/src/modules/integrations/README.md)维护邮件和文件提供者及独立SecretBox密钥。连接检查后再由受权用户完成实际邮件收取和[文件上传/下载](../../../packages/platform-server/src/modules/files/README.md)；连通不代表已发信或具有业务文件权限。恢复前固定文件字节的一致点，跨存储快照缺件时停止完整恢复声明。
4. 升级前保留原运行目录/锁/配置和已恢复验证过的备份；先读原doctor升级计划的当前/候选版本、兼容范围和迁移差异，再沿[安装升级入口](../../../apps/platform-api/README.md)批准固定候选。失败先读同一阶段结果；数据不兼容时禁止只切旧应用，恢复必须进本章规定的独立目标。
5. 按下方预算在自己的固定数据规模演练恢复。先从隔离目标核数据库/文件/密钥/授权/原结果，再由部署负责人批准服务切换与重新开放派发；旧快照之后的外部操作沿原账核对，不能因为目标恢复成功自动补发。

| 现象 | 正式定位与处理入口 |
| --- | --- |
| health正常但无法使用 | 比较六层状态及各自时间；安装/迁移/权限缺项沿原doctor修复入口，不用health替代ready |
| 查询慢或连接排队 | 显式开启有界采样，区分query、transaction与含BEGIN的connection_wait，核`runtimeSettings`和当前池/超时；先查慢原操作，不无限加时或增加连接掩盖 |
| 作业积压/结果不明 | 核原job状态、有限计数下界和最老等待时间；默认公共宿主没有常驻worker，queued不等于已执行，unknown沿原ID核对 |
| 诊断401/403 | 重新核当前会话/SaaS维护权；不借旧报告、脱敏关联ID或普通租户同名角色扩大权限 |
| 观察丢失/跨重启断关联 | 核采样、容量、保留期和独立关联密钥；样本缺失不代表原动作未执行 |
| 备份摘要、解密或来源失败 | 停在写入前，核原包、独立密钥与完全同版材料；不改摘要绕过 |
| 恢复中断或目标非空 | 保留该目标核对部分结果，另准备明确独占空目标；不覆盖重跑、不回写迁移账 |
| 邮件/存储/选装Core不可用 | 回到所属提供者/宿主的实际配置、凭据批准及完整观察；无可靠证据保持unknown/unavailable |

## 脱敏诊断包

先将 `node scripts/ops/platform-doctor-observe.cjs` 的 JSON 输出保存到本机受控目录。执行 `node scripts/ops/platform-doctor-bundle.cjs preview --input <绝对JSON>` 阅读完整内容与 SHA-256；确认后使用 `save --input <同一JSON> --directory <已有独占目录> --sha256 <预览摘要>` 保存一个本地 `.json` 包。内容变化会拒绝保存，不从磁盘补采日志或配置。

包只含版本/锁摘要、六层状态、当前采样政策与最多200条脱敏观察，文件上限1MiB。没有 Token、连接串、原始SQL/参数、HTTP或模型正文、业务行、环境文件及任意日志；只读预览不会上传。诊断包也包含运行信息，提供给他人须由维护者自行审阅和明确选择。

使用 `inspect --directory <同一目录> --sha256 <同一摘要>` 复读并校验，24小时后拒绝普通读取。诊断命令不创建常驻清理线程；创建者须在排错结束或24小时内显式执行 `delete`，它只删除同目录下已核摘要的单个诊断包，不递归删目录。创建者同时删除原观察JSON；下载副本同样按保留期限处理。

## 备份与恢复边界

连接串可显式选择 `?schema=<安全标识符>`，省略时使用默认 Schema。表与原账查询使用无前缀双引号名称，元数据按 `current_schema()` 读取；导出仅选该 Schema。恢复要求源与目标 Schema 名相同、目标数据库全部用户对象为空；同一导入事务先移除已核空 Schema，再由原生 dump 重建，失败则一起回滚。未知结果仍只核同一目标，不覆盖重跑。

零Core公共schema使用 `node scripts/ops/platform-backup.cjs --help`，工具入口支持Linux/macOS/Windows，要求Node22.12～24和PostgreSQL 17客户端；生产部署仍按本文固定Linux环境核收。固定归档`--root`须与正在恢复的备份完全相同；只使用显式文件根，包与密钥必须在该根之外。`PLATFORM_BACKUP_DATABASE_URL`/`PLATFORM_RESTORE_DATABASE_URL`分别定位源/独占目标，`PLATFORM_BACKUP_KEY`为独立32字节随机密钥的64位hex表示，不读`.env`。源须通过原安装/物理/账号观察，存在尚未支持的视图/触发器/函数/外部表等对象的组合拒绝，不能擅用零Core方案恢复选装数据。

Windows 的 `ops:postgres:setup` 仅核已安装的 `psql` / `pg_dump` 主版本，客户端目录可经 `POSTGRES_BIN_DIR` 显式选择。`ops:postgres:backup` 接受 `Root`、`Files`、`Output`、`Maintenance` 和 `Quiesced`；`ops:postgres:restore` 接受 `Root`、`Files`、`BackupFile`、`Sha256`、`Maintenance` 和 `Isolated`，两者均调用同一公共备份入口并保留退出码。连接和密钥只经原进程配置传入，不接受口令参数；无参数或 `-Help` 只显示帮助。

先停止源应用写入/worker/外部派发，再执行 `backup --root <同版归档> --files <原文件根> --output <新包> --maintenance <批准引用> --quiesced`。维护声明须有实际停写依据；工具在已停写窗口核对同一 PG 数据快照和所选表集合，比较前后文件和表清单，并将原SQL、原迁移/完整逻辑数据摘要、固定源码、文件字节与摘要封入AES-256-GCM包。SQL/文件各不超过64MiB、文件不超过4096个、加密包不超过192MiB。原业务文件须在停写窗口，无法保证文件一致时不要声称完整备份。

`inspect --input <包> --sha256 <原摘要>` 只显示脱敏规模/来源/一致点。`restore --root <同版归档> --files <独占空目录> --input <包> --sha256 <原摘要> --maintenance <批准引用> --isolated` 先经原安装读取确认独占空库，拒绝同源、非空或不兼容版本；随后使用原恢复内核校验原生 SQL 并固定目标连接，导入原账、核所有逻辑数据及文件字节、再核原物理/安装。最后同事务撤销旧访问/刷新会话，并按实际已安装表暂停automation、作废联邦流程/票据并停用提供方、停用Webhook连接，复读后在`accessIsolation`报告实际状态。旧版未安装的能力返回`not_installed`，不要求先升级。业务/事件原结果、sending/unknown、attempt、原动作键、稳定绑定及SecretBox密文不修改、不重发。中断可能留下部分目标，不能覆盖重跑，先查同目标再准备另一个明确独占空目标。

公共数据版本和 PG 初始/前进迁移集合取同次正式数据计划，不沿用历史迁移数量。恢复后的联邦提供方与Webhook连接需维护者重新核元数据/当前授权/原目标版后显式开启；automation沿原管理入口解除暂停。既有联邦`maintainers_only`政策和恢复维护者保持，不能为了登录恢复成任意密码入口。上述持久停用不代替隔离网络和关闭宿主worker，也不声称恢复完整AI或业务Core数据；服务凭据、邮件/支付配置不能凭解密成功自动恢复外发。

恢复结果为 `restored_pending_application_verification`，不会自动启动应用或取得业务执行许可。继续在隔离网络用新认证密钥办理原登录/权限、SecretBox配置解密、原文件/结果核对。加密包记录7天到期；创建者按本机批准的保留策略删除确切包，保留至少一份经实际恢复的有效备份。备份密钥与原配置密钥均须独立保管，不能放进文件根/诊断包；实际远端对象存储须使用所属提供者已固定一致点的文件导出，不把元数据当文件字节。

恢复沿[原恢复内核](../restore-core.cjs)校验 PostgreSQL 17 plain SQL。`pg_dump --format=plain --no-owner --no-privileges --quote-all-identifiers --inserts` 不携带 `--create`；新库由获准管理动作创建，导入用 `psql --single-transaction`，启用 `ON_ERROR_STOP` 并关闭错误回滚续跑。CREATE/DROP/ALTER DATABASE、源库限定、连接/包含文件/执行外部命令及动态 SQL 均拒绝；原生 restrict/unrestrict 和 COPY 数据结束符按词法处理。业务字符串、美元引用、普通注释与原迁移字节保持不变。源/目标采样分别连接，先核 `current_database()` 原结果，不用跨库表引用；缺样、计数无效或事务错误立即失败。

备份须覆盖同一一致点的数据库和原文件字节；独立保管加密备份密钥及原 SecretBox 配置密钥。单独数据库 SQL、文件摘要或命令退出0不能证明可恢复。正式恢复只能进入明确独占的空目标，先核版本、固定来源、原迁移账和物理结构。旧应用不支持备份的数据结构时拒绝直接回退；应用切换与数据恢复分开批准。

恢复目标先关闭 worker、调度器、Webhook、邮件/模型/支付/包部署等外部派发，并在隔离网络运行。解密成功仅证明密钥与旧密文相容，不授予当前外部权限。重核原会话、账号/角色、文件元数据与字节，以及操作/事件/任务的原结果；unknown 只能沿原 ID 读回，不自动重试或补发。

## 独占合成演练的固定预算

以下是本方向演练前固定的可测规模与目标，**不是已通过的结果或服务 SLA**。实际结果与差距须随完整恢复证据登记。

| 项目 | 固定选择 |
| --- | --- |
| 源码 | 从本方向固定 Git 提交的正式底座归档制备，不携带私有 docs/旧环境 |
| Linux / Node | Docker linux/amd64；`node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f` |
| PostgreSQL | 原生 `postgres:17`，部署前固定并回读实际镜像摘要；客户端与服务端都核主版本 17 |
| 资源上限 | 单 PostgreSQL容器2 CPU/1 GiB；工具/API容器2 CPU/2 GiB，源与恢复目标分别独占 |
| 数据规模 | 1000条合成原 AsyncJob 记录、1000条原操作日志、1 MiB 文件；原初始化账号、原加密配置、明确成功/unknown原结果各保留 |
| 一致点 / RPO | 停止本目标所有写入/派发后取数据库与文件同一备份；目标丢失0条该一致点前已提交记录 |
| RTO | 目标120秒，从已备份材料开始装载独占空目标，到数据库/文件/配置/授权/原结果与登录检查完成；不包括首次拉镜像/安装依赖 |
| 诊断开销 | 同一限定读负载，采样前后增加耗时目标不超过5%，每请求额外 p95 不超过1ms；分别记录样本数、实测与超限原因 |
| 临时根与归属 | 当前任务树 `output/.tmp/zpa05-self-host`；容器/网络/卷统一 `zelo-zpa05-*` 并标记任务身份；不共享业务目标 |
| 退出清理 | 成败均停止/删除本任务容器、网络、卷及临时根；只保留脱敏的最小结果。旧前批拒删清单与唯一交付物不在本次清理范围 |

演练不连接共享库、原服务器或外部业务服务，不使用真实账号/密钥。安装和构建允许取得锁定工具依赖；进入备份恢复与结果核对阶段后使用内部网络。未测项目、缺少真实组合观察、清理失败分别记录，不合并写成已通过。

<a id="已测诊断范围"></a>

## 历史证据与 PostgreSQL 验证范围

原引擎的诊断、恢复规模、超限、修复及清理受阻证据保持在[固定历史原稿](https://github.com/JinPen-G/Zelo/blob/4889d53b63003f48fa1604756eeab62a2d4ba7a2/scripts/ops/self-host/README.md)。其中 `f08a9d29298244eedbfae1df1545195e4b4867a8`、`73e9247550b5586a156ca77578c3b99eb7bedd0f`、`a54d03b2a843afdde66e4a7aae3fdab7c9547763`、`69fea980d69a9f2983ba673ef323a537960214a9` 的原材料与结论均不改写，也不作为 PostgreSQL 17 的实库验收。历史完整恢复曾超出 120 秒，后续限定规模才满足目标；原清理受阻事项仍沿原清单处理，不能视为已经删除。

PostgreSQL 17 须使用新初始迁移链、同次发行材料和独占目标重新核安装、账号、权限、物理结构、完整逻辑数据、原迁移账、文件及恢复后原结果。运维单测只证明合成配置和脚本边界；实际 PG 客户端/服务端、镜像、业务登录、RPO/RTO、外部提供者与发布仍分别取得证据。旧应用和旧迁移不在 PG 空库中自动重放。
