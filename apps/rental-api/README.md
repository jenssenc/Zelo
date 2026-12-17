# Rental 独立 API

普通入口使用同一所选 Prisma Client 连接 Zelo 公共能力与 Rental 业务。授权、订单、库存、原收据和后台所用接口仍走原处理器。新装 AI 是显式选择；普通入口不会加载 AI 或 MCP。

[宿主装配](src/assembly.ts) 同时提供公共企业工作能力配置和本人能力目录，复用当前数据库、原账号、Core 目录及事务内的部署观察。Rental 的目录与能力发现使用同一个[原经营空间权限投影](../../packages/rental-core/src/core-session.ts)，不会把租户管理员的宽权限当成空间业务权限。配置服务不加载 AI Runtime，也不创建模型、任务或默认模板；未贡献标准能力的 Core 返回空目录。实际 AI 执行仍需独立装配与原任务授权。

可选跨Core宿主通过 `composeRentalApplication` 的静态 `receiptCommitted` 将原成功收据交给同一事务参加者，并通过 `extendCoreHttp` / `extendRemoval` 组合公共协作路由与删除前依赖观察。额外租户Core的 `bind(context)` 使用 `context.resolveTransaction` 解析该宿主唯一绑定实例发出的活跃句柄；不能另造绑定运行时或断言请求对象为事务。普通入口不提供这些扩展时保持原服务图，CRM只在独立宿主选择，不进入Rental领域依赖。

`createRentalHostModule` 只创建一份 `PlatformServerModule`，通过 `additionalHttp(assembly, platform)` 交给选装模块复用；原单参数回调仍兼容。受信源码可通过 `assemblyDependencies` 注入同一Recorder，通过 `platform.imports / commerce / guardProvider` 装配原公共选项；`applicationsProvider` 仍固定读取原 `host.platform`，不允许替换成第二Auth/Client/保险箱。可选 `externalHttp.registered(method,path)` 与同一 `routesToPlatform` 供原请求middleware和Guard共同使用，只登记实际服务操作及签名接收的精确方法/路径，不接受宽前缀放行。原请求排空、staff路由隔离与 `rawBody:true` 保持；签名由原Webhook控制器核原字节。`createRentalHostOpenApi` 的末项 `{ commerce:true }` 只由实际选装经营模块的宿主传入。默认普通/AI宿主不传这些选项时行为不变。

先按照[双仓准备步骤](https://github.com/JinPen-G/Zelo-rental-core#源码开发工作区)从固定版本准备 `host` 或 `full`，在解包后的组合根目录安装锁定依赖并执行 `npm run check:types`。构建前按[宿主开发说明](https://github.com/JinPen-G/Zelo/blob/6c41063f8be4d3ac02d4857c87ec2712a5aa6755/apps/rental-api/README.md)分别准备公共与所选 Rental Client，明确设置 `RENTAL_PRISMA_CLIENT` 后执行 `npm run build`；不要使用默认 Prisma Client。构建无需启动服务。部署和运行 `npm run start -w @rental-os/rental-api` 还须准备固定 Core 包、部署锁、数据库和原迁移账。

## 固定双仓普通开发运行包

同仓源码的 AI 宿主通过开发依赖 `@rental-os/public-ai-data` 指向本树的 `packages/ai-native-data`，与公共包的正式名称共用同一物理目录和运行模块。沿根锁安装开发依赖后使用；`dev-workspace` 在构建前核对别名、锁和实际目录，缺失或越树即停止，不复制 SDK 源码，也不根据现有 `dist` 猜测版本。独立固定来源的准备器会移除该开发链接，显式选装 AI 时仍使用原 vendor SDK、归档摘要及来源收据。

首次准备 schema 使用 [原准备器](../../scripts/prepare-selected-prisma-schema.cjs)：`platform` 是公共模型，`rental` 是普通组合，`rental-ai` 保留历史混合 AI 数据，`rental-ai-public` 组合公共 AI 数据与原 Rental 扩展。后两者不互相回退；新同仓历史包读取 `packages/rental-legacy-ai-data`，旧固定检出仍读取其原路径。公共模式复用 [纯组合器](src/ai-data-schema.ts)，[原扩展出口](src/ai-data-extension.ts)继续提供同一 API。此步骤不读环境、不生成 Client、不迁移或修改部署锁；schema 相同也不能代替所选数据包、迁移账与实际启动核收。

从已按锁准备编译依赖的 Zelo Git 根目录运行以下命令。两个 SHA 都使用完整提交；归档路径须为尚不存在的绝对路径。`6c41063f8be4d3ac02d4857c87ec2712a5aa6755` 是已包含该工具的 Zelo 示例提交。

```sh
node scripts/package-rental-host.cjs --development --repo <Zelo目录> --repository https://github.com/JinPen-G/Nativark --commit <Zelo完整SHA> --core-repo <Rental目录> --core-commit <Rental完整SHA> --output <新归档绝对路径.tgz>
```

解包后按归档 README 安装原锁依赖、生成两份所选 Client、验证运行包和迁移。只对为本次启动准备的空 MySQL 库应用归档内 `apps/rental-api/prisma-deployment` 的迁移；该开发入口不接管旧库。设置该库的 `DATABASE_URL` 与本机 `AUTH_TOKEN_SECRET`，按归档步骤初始化。`RENTAL_AI_MODE=disabled`、`RENTAL_DEPLOYMENT_LOCK` 指向随包锁的绝对路径，启动 `node apps/rental-api/dist/main.js` 后检查 `/api/health`。API 和后台须使用同一个包与锁。开发归档不满足正式版本 Tag 或服务器更新资格。

固定候选及显式 v3 的[启动器](src/bootstrap.ts)在进入配置、锁、材料、模块登记、Nest 装配、初始化、监听和回执阶段时，向 stderr 输出 `zelo-candidate-api-startup-phase`。每条只含阶段及进入 bootstrap 后的累计耗时；入口静态模块导入发生在此计时之前，后续动态导入计入所在阶段。失败记录另含该阶段耗时和固定原因码。日志表示已进入阶段，监听成功仍须原 `app.listen` 完成；由同仓监督器启动时还须同锁同端口 IPC 回执。被外层超时结束时，可据最后一条定位尚未返回的阶段。阶段日志不重试、不延长监督器预算、不输出配置或原始异常。此能力须随固定源码重新制备，不能给已有候选补写编译文件。原候选的单次等待预算及已有 Nest 日志定位见 [CRM 宿主说明](../crm-api/README.md#同仓公共-ai-开发入口)。

普通直接启动与固定候选都显式关闭 Nest 的 `abortOnError`：装配失败返回原启动调用者，由原 CLI 报告非零退出；应用创建后的失败仍尝试同一 `app.close()`。进程退出不表示业务已回滚或允许重发，缺少监听及排空回执时仍保持未确认。

同仓监督器可显式协商 `graceful-v1` 进程控制。应用及选装入口创建后、初始化前先回 `zelo-candidate-api-control`，只确认同锁、所选端口的关闭通道可用，不证明已经监听。初始化或监听期间收到停止请求、信号或监督器断线时，立即通知同一生命周期停止准入、后续权限预热和作业启动；已进入的步骤仍等待原调用返回，再阻止后续监听并沿原应用的一次 `close()` 排空。已派发的操作不会因停止请求被视为撤销。监督器不因关闭通道回执而启动 Web 或延长原监听预算。实际监听仍须原地址检查与独立的 `zelo-candidate-api-listening` 回执。

新监督器同时固定 `rental-host.context.json` 的摘要，通过 `ZELO_DEV_API_CONTEXT_SHA256` 传给本次子进程。配套新入口在读取部署锁、确认关闭通道和回报监听时重核这两份材料，三个 IPC 回执均携带所选上下文摘要；监督器在预检后和启动 Web 前也复核原字节。锁相同而 Client、运行清单或 Web 来源改变的上下文不能续接本次启动。旧候选未提供该字段时只报告同锁回执及监督器前后材料核对，不补写旧候选或声称 API 已核上下文。此参数不替代完整候选校验、数据库观察或监听回执。

新监听回执的 `standardConversations` 从实际 `RENTAL_HOST_ASSEMBLY` 取得，核完整 Core 集合、原顺序和 AI 模式，以及 AI 绑定使用同一 Rental、Guard、数据库、配置和锁。已选标准模板时，从该实例的已登记贡献和 `standardPublication` 取得模板版本、原 `coreAiTemplateDigest` 及发布快照摘要；不将环境配置或预检状态抄成运行结果。监督器将它与原工厂生成的 `standardConversationExpectation` 精确比对，监听后再用同一启动配置复检，匹配后才启动配对 Web。配置了标准模板或要求必选模板时，旧候选缺少这条实际回执会拒绝；沿新固定源码制备新候选，不补写旧文件。未选模板及普通无 AI 候选仍可兼容原监听回执，缺字段不表示模板已装配。该证明只覆盖静态装配，不授予企业／成员权限，也不证明当前模型、预算或业务执行可用。

成功监听后保持同锁 IPC，关闭请求只接受原锁摘要和所选端口，已协商上下文时还须携带相同摘要；重复请求、信号与监督器断线共用原关闭 Promise。关闭回执只在该生命周期返回后报告，不替代原业务收据；启动失败即使清理完成仍以失败退出。没有监督器或旧监督器未协商时保留原信号行为；协议不会从 HTTP、页面或模型输入开启。应用尚未构造完成或原初始化一直未返回时不能确认排空，外层有界退出仍报告未确认。宿主入口、请求、作业或断库失败均不报告完整排空。监督器有界等待及旧候选的未确认状态见上述宿主说明。

已协商的 API 在监听回执后继续观察同一 HTTP 服务器。意外关闭或监听器错误报告 `zelo-candidate-api-listener-failed`，先发同锁故障通知，并停止原生命周期的新请求、排空同一应用。监督器收到通知即结束配对 Web，另等原关闭回执与实际进程退出；故障通知不证明已排空。退出仍为失败，不自动重启或重做业务。正常关闭先设置停止状态，关闭事件不会被误报为故障；原 `app.close()` 返回后还须确认服务器已停止监听，才能回报完整排空。

显式 fresh 与 v3 的启动入口均使用所选 Client 随包的 library 引擎。`PRISMA_QUERY_ENGINE_LIBRARY`、`PRISMA_QUERY_ENGINE_BINARY` 或其他 `PRISMA_CLIENT_ENGINE_TYPE` 会在读取部署锁、装配和连接前被拒绝；没有监督器也执行此项核对。该核对不生成引擎或 Client，不把一份正确的 schema 旁文件当作实际引擎来源。

已协商协议且选装 HTTP 入口时，入口只包装原 `close()`，先排空入口再关闭应用；进程控制统一处理信号、回执和退出，避免入口自行退出抢在关闭回执之前。父进程发现子进程已经退出时仍核同锁回执及退出码，缺少回执不能按进程消失报告完整排空。该行为须进入新固定候选，不能补写旧运行产物。

### 交互事务的宿主预算

`RENTAL_TRANSACTION_TIMEOUT_MS` 可在进程配置中显式设置为 **5000～30000 的整数毫秒数**。未设置时不注入 `timeout`，继续使用 Prisma 原默认值；空值、非整数或越界值在构造 Client 时明确拒绝。配置只在构造时读取，不加载 `.env`，不提前连接数据库。构造参数 `transactionOptions` 内的显式选项优先，单次 `$transaction` 的显式选项仍按 Prisma 原规则优先；`maxWait`、隔离级别、唯一 Client 和生命周期不变。

在已获授权的独占环境中，若原当前授权、迁移账和物理检查受默认 5 秒交互事务上限影响，可明确设置 `RENTAL_TRANSACTION_TIMEOUT_MS=30000` 并核实际整次请求耗时。该配置不缓存或省略准入检查，不改变 HTTP 等待期限、幂等或原收据。超时、取消及 `503` 不证明动作未发生；先保留原操作键并读取可信结果，不自动换键重发。达到 30 秒仍不足时须定位事务或调用原因，不能继续放宽上限。

## 新装 Rental 与公共 AI

在包含 v2 构建工具的固定 Zelo 检出，执行上面的命令，在 `--development` 后追加 `--fresh-ai`。用同一组 Git SHA 和 `--fresh-ai --profile host` 准备后台源码。API 运行包保存两个来源、编译证明、公共 AI 数据包和四阶段原 SQL。迁移组成由同次正式准备材料和完整部署锁确定；公共数据 `0.1.14` 与 Rental 数据 `0.1.16` 的声明为公共 19、Rental 16、公共 AI 1、Rental 扩展 1。旧发行按各自原锁核对。 Rental 资产经营扩展沿原订阅权益开通，默认关闭；普通页面和命令重核当前权益，本人原操作收据沿当前权限独立恢复。数据就绪不代表已向租户开通。

### 历史 AI 快照的固定兼容覆盖

[源码清单](https://github.com/JinPen-G/Zelo-rental-core/blob/7d4629235f8b27387400376966e140ec448e8c5b/rental.source.json) 的 `freshAiCompatibility` 登记三份 [Rental 覆盖源码](https://github.com/JinPen-G/Zelo-rental-core/tree/7d4629235f8b27387400376966e140ec448e8c5b/compatibility/fresh-ai/)。准备器先完整校验 `ce0abd68583889c07a5aa52bee287396b81a349a` 的 821 份旧 AI 服务源码及原摘要，再核每个目标的原文件摘要与固定 Rental 提交中的覆盖摘要。仅底座 `0.3.0`、公共 AI 数据 SDK `0.2.15` 的显式 `--fresh-ai` 组合选用这些覆盖。普通与历史组合仍取原快照。开发来源回执 `development.workspace.json` 同时记录补片的 Rental 仓库、完整提交、路径、摘要及被覆盖的原来源，后续运行包沿同一准备和打包入口生成。

支付与核心事实适配通过 `@rental-os/rental-core/server-fact-context` 复用原 ALS 的 `getRentalHumanRequestIdentity`，服务主体在进入人类业务上下文前明确拒绝。历史工作中心的 `diagnostics` 沿当前 Task 原读取权限复核；该宿主尚无诊断参加者，返回 `AI_RESOURCE_UNAVAILABLE`，实际诊断结果需由正式宿主登记提供。

使用专用空库，按包内说明生成两份 Client、应用完整锁声明的迁移并初始化 SaaS。设置 `RENTAL_AI_MODE=enabled`，`RENTAL_DEPLOYMENT_LOCK` 指向完整 v2 锁，`RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR` 指向同包的 `public-ai-data`。先执行 [品类初始化](src/ai-fresh-initialize.ts)，再运行 [新装入口](src/ai-fresh-main.ts)。后台使用同一部署锁、数据包及已核标准 Rental 包，执行 `build:fresh`。旧库继续使用原 SQL、原锁与原账，不能直接重跑新装材料。

AI 后置扩展按锁内 Rental 数据版本选择前置：旧 `0.1.0/0.1.1` 保持原范围，`0.1.4` 保留独立的 `>=0.1.4 <0.1.5` 声明，追加调拨的 `0.1.5` 使用 `>=0.1.5 <0.1.6`，追加经营档案的 `0.1.6` 使用 `>=0.1.6 <0.1.7`，取得凭证的 `0.1.7` 使用 `>=0.1.7 <0.1.8`，经营批次的 `0.1.8` 使用 `>=0.1.8 <0.1.9`。后继明确登记 `0.1.9/0.1.10/0.1.11/0.1.13/0.1.14/0.1.15/0.1.16` 各自精确补丁区间；未登记版本拒绝。准备、运行选择及数据观察使用同一版本，仍核完整迁移摘要与实际物理计划，不改旧 SQL、来源或已发行锁。

当前新装扩展为 [20261127000000](prisma/ai-extension/20261127000000-initial.sql)。它只修正 MySQL 对中间 `CHECK` 布尔类型的要求，末态约束与原方案相同；前版 [原 SQL](prisma/ai-extension/20261126000000-initial.sql) 及其 [来源](prisma/ai-extension/provenance.json)保留，不作为可执行的新装文件。

扩展的公共 AI 发行前置只接受已核 `0.2.0 / 0.2.2 / 0.2.4 / 0.2.6 / 0.2.8`，各自使用精确补丁区间；后两版分别来自固定 Zelo `7f77c3218fced0cf2624a3e5a8cb4f3c9c1f84c8` 和 `784ded68c08a06ff5e5bc63f7dc7955abe0dc947`。这些发行仍使用原公共 AI 数据版本 `0.2.0`、同一 schema、SQL 与来源摘要；Rental 后置扩展及其原账也保持原字节。SDK `0.2.7 / 0.2.9` 与数据发行是不同版本，不能互换。 后继明确接受已冻结商业基线对应的 `[0.2.10, 0.2.11)` 与协作基线对应的 `[0.2.12, 0.2.13)`，分别消费同源 SDK `0.2.11 / 0.2.13`；后置扩展数据和SQL仍不变。未登记的后续发行仍拒绝；此范围声明不替代所选底座、锁、后置迁移账及实际物理结构检查。

外部接入固定 Zelo `59c911cc9ec7adcfd8c06cb673cb3361b116c672` 的公共 AI 数据发行精确接受 `[0.2.14, 0.2.15)`，对应同源 SDK `0.2.15`、公共数据 `0.1.14`；原 AI 数据版本仍为 `0.2.0`。本项不接受未知 `0.2.x`，也不改变任何原 schema、SQL、来源摘要或已应用账。

会话版本候选新增公共发行 `0.2.22`／SDK `0.2.23`／数据 `0.2.2` 的精确映射，并保留 `0.2.16/0.2.18/0.2.20` 的原客户数据映射。`createRentalAiMysqlPlans`要求贡献与指定发行的数据合同一致，扩展观察按实际选定数据版本标记；省略发行仅允许原 `0.2.0` 数据。原Rental扩展schema和SQL保持，旧锁不自动换版本，历史混合AI与任一已知公共数据版本的切换仍需专用桥接。此处只是固定材料与准入兼容，不代表旧Rental业务会话已经获得Core模板绑定或完成迁移验收；服务包、Client及完整宿主组合仍需配套核定。

任务参与和监督读取候选增加公共发行 `0.2.24`／SDK `0.2.25`／数据 `0.2.3`。Rental 后置扩展只接受 `[0.2.24, 0.2.25)` 这一新增范围，公共底座数据版本上界仍为 `0.1.17`（不含）。`0.2.22` 继续对应原 `0.2.2` 数据和 SDK `0.2.23`。新版本须以实际包、所选 Client 和原迁移账核定。

### 标准能力与原Runtime配对

`createRentalAiHostModule` 的源码选项 `standardConversations` 接收已有工作模板的选择，每项含 `id`、原 `resourceLimits`、允许的 `serviceModes` 和 `roles`，可选 `modelChoice: "organization_only"` 只收紧该模板的显式模型覆盖，不能指定 Provider、改变企业模型配置或放宽原路由。类型从 `@rental-os/rental-api/ai-app-module` 复用；不接收工具执行函数、schema 副本、Provider 端点或凭据。省略该字段保留旧模板的原政策身份，不补默认值。该选择要求非 legacy 宿主核定 `0.2.22` 的完整 `0.2.2` 数据或 `0.2.24` 的完整 `0.2.3` 数据，可使用 `FreshRentalAiSelection` 或 `ActivatedRentalAiSelection`。显式 v3 进程入口还接受 `RENTAL_AI_STANDARD_CONVERSATIONS`，复用同一模板、发布配置和资源验证，并核原工厂实际保留了每个模板的模型选择上限。单独提供前端能力菜单或普通部署锁不能开启此路径。

同仓旧包没有标准 AI 出口时，先沿 [普通 v1 前进 Rental](../crm-api/README.md#同仓公共-ai-开发入口) 制备并采用实际同源前进包。这一步核对原数据和其他 Core，并产出可固定的清单与完整包摘要。随后 v3 增量准备保留该新基线的全部 pin。

新普通候选的 `rental-host-baseline-build-2` 记录绑定全部 Core TGZ，普通准备、检查和完整恢复共同核验。隔离 v3 schema 和完整 v3 准备先核直接普通前任的同次构建记录；新格式缺少任一 Core TGZ 时拒绝，不从展开包补齐。旧候选保留原归档范围，不补写材料；只有完整展开包能恢复出与原 pin 完全相同的 TGZ 时，才可在新的前进候选中保全它。恢复到前任仍须另核同一现库的兼容性，不以归档齐全证明数据就绪。

固定 v3 运行文件不可用时，沿[原恢复检查](../crm-api/README.md#同仓公共-ai-开发入口)核对直接普通前任和准备目录。结果中的 `preparationSha256` 与 `migrationPlan` 提供已核 schema、迁移执行器及新增 SQL 的顺序、路径和摘要，便于免启动审阅。该检查不核现库执行状态，不授权重发迁移或自动回退。

新 AI 宿主的原任务历史选择器与 Rental `application-access` 围栏须同源配套。宿主只登记已审定的精确 POST 读取处理器，Core 工厂继续核原 Task、来源和当前 `accepting`／`stopped` 状态。该接点需要 Rental 0.2.3 或更高版本，固定旧包缺少实现时须先前进 Core；普通无 AI 包仍沿原业务门禁运行。

[参与关系读取](../../packages/rental-legacy-ai-server/src/runtime/task-center-participants.controller.ts)的 `read`、`operation` 两条精确 POST 也属于原任务历史集合。停止新业务时仍可在当前原授权有效、部署为 `accepting`／`stopped` 的条件下读关系或核同一原操作号；部署状态未知、Core 停用、身份／绑定或原读取政策失效均拒绝。`replace` 继续要求原新业务准入和 CAS，不加入历史集合。这两条读取不属于可绕 Core 停用的善后收据例外，也不因宿主登记而启用缺少原数据版本的关系能力。

`workspace` 属于原任务历史读取，不能借独立收据例外绕过部署停止状态核对。原 `result`、`stopReceipt`、`decisionReceipt` 和 `inputReceipt` 仍保留各自收据读权；历史读取的精确方法、Task／来源权限与当前范围继续独立检查，部署状态未知不当作已停止。

[AI HTTP 发布清单](src/ai-http-policy.ts)和[同源 OpenAPI](src/ai-openapi.ts)还登记原 `task-control-fence/read`、`command`、`operation` 三条 POST 路由。读取状态和原操作回执使用原 Task 的 `read_metadata` 与当前身份，在精确历史读取集合内；控制命令继续要求原入口权限、`transition_task`、当前 Task 范围和 CAS，不进入历史或独立收据例外。原 Runtime 持久化控制状态及确定性拒绝回执，GUI 查看不暂停任务，unknown 不自动重发。构建须配齐正式 Controller、原 provider 和公共 `runtime/gui-takeover-fence` 出口，不借其他工作树的产物补模块。这是原 Task 的控制接点，不新增任务或业务执行账。

同一发布清单完整挂载[原会员姓名流程](../../packages/rental-legacy-ai-server/src/runtime/member-name.application.ts)，OpenAPI 复用其原请求和响应合同。配置由 `AI_NATIVE_RUNTIME_PUBLICATION.configurations.memberName` 的 `enabled`、`sceneCode` 和 `sceneVersion` 提供；缺配置时保持关闭，声明 HTTP 入口不启用原场景、Task 政策或审批。查询和差异审阅不创建任务，准备、确认执行、重新准备和显式启动审阅继续沿原会员 Guard、Task/Run/Step、版本及 Core 收据。部署停止后的例外仅含 `read` 和 `reconfirmation/read` 两个原读取处理器，不包含准备或执行，也不扩大任务历史闭集。普通无 AI 宿主不挂载这些路由，原会员 GUI 保持独立可用。

发布清单还登记[原规则草稿](../../packages/rental-legacy-ai-server/src/runtime/task-rule-draft.application.ts)、[原日历草稿](../../packages/rental-legacy-ai-server/src/runtime/task-calendar-draft.application.ts)及[原任务恢复](../../packages/rental-legacy-ai-server/src/runtime/task-center-recovery.application.ts)的实际前端读口。列表、差异预览和原收据读取不创建任务或执行业务；`save` 仅保存原 Core 草稿，`entry` 明确创建原关联请求及其 Task，`prepare` 则沿当前发布准入和有界 R1 提案 Runner 生成新的原提案，不调用模型或发布生效配置。规则与日历的保存开关仍分别来自 `businessRuleDraft`、`calendarDraft` 的原 `saveEnabled` 配置，缺配置保持关闭。完整宿主必须先通过全部处理器审定，规则和日历的准备／来源应用尚未保留标准请求的原身份时明确拒绝，不以类型通过或已登记 HTTP 证明可启动。已审定的原列表和操作读取才可进入部署停止例外；Core 停用后的独立读取只接受已审定的 `operation`、`preparationOperation`、`entryOperation`。任务恢复的 `snapshot`、`receipt` 保留原读取，`target`、`recover`、`takeover` 不获得该例外，恢复仍核同一 Task/Run/Step、原修订与租约。

这些原工作流在标准宿主中须保留已选中的 Guard ALS，再由原 Auth／Guard 复权；独立旧宿主的空身份隔离不能直接套用到标准请求。登记页面入口的[观察审计适配](src/ai-entry-audit.ts)只消费同一个已绑定请求，在原 Auth/Tenant/Core 短事务追加原 OperationLog，通知保存回执仍在原业务事务内。只有原 Runtime 消费该审计回调后，operator 登记入口与通知草稿才可挂载；仅标注 `audited-read` 或存在该适配源码不表示完整功能已装配。

任务与会话页使用的[管理员原读政策](../../packages/rental-legacy-ai-server/src/runtime/task-read-policy.application.ts)和[本人原读政策](../../packages/rental-legacy-ai-server/src/runtime/task-original-read-policy.application.ts)也通过同一清单挂载。`inspect` 只审阅已有三项读取政策，`enable` 按原 CAS 显式续期，`operation` 读取原逐项收据；续期不授予模型调用、业务执行或审批权限。部署停止时仍要求当前身份、原 Task/Run/来源和 Core 授权，只允许 `inspect`、`operation`；`enable` 保留原接受准入及同事务提交要求。Core 停用后只开放 `operation` 读取，不开放续期。部分提交或 unknown 仅观察原收据，不自动补齐其余政策或重新派发。两种角色入口保留各自原 Guard、源数据权限和同一原操作账。

任务页的[原开业提案入口](../../packages/rental-legacy-ai-server/src/runtime/task-opening-proposal.application.ts)也在宿主清单中逐项登记。列表、预览和原操作读取不推进任务，明确准备才沿原关联 Task 与有界 R1 Runner 生成提案，不能保存或发布生效配置。该应用尚未保留标准宿主的原 Guard 身份时，四个处理器保持未审定；完整 AI 装配明确拒绝，不让已挂载 provider 或已配置入口伪装成就绪。普通无 AI GUI 不导入这一服务图。

独立公共 SDK 由[原投影工厂](../../packages/ai-native-server/public-package.cjs)读取[公共清单](../../packages/ai-native-server/package.public.json)、[公共编译配置](../../packages/ai-native-server/tsconfig.public.json)及原补充入口清单。固定源码已声明 `runtime/gui-takeover-fence` 时，[宿主打包器](../../scripts/package-rental-host.cjs)在编译前核该正式公共出口、类型映射和投影源码，编译后再核实际 `.js`／`.d.ts`；只有工作区出口不足以交付 SDK。未声明该接口的历史固定来源保留原包范围，不能给旧发行补声明或换 pin。出口门禁只确认这组材料配对，SDK 实际编译、所选 Client 与运行仍须原构建和启动核收。

[同实例组合](src/ai-composition.ts)从原 `AI_NATIVE_RUNTIME_PUBLICATION` 读取配置，由 [原生产者](../../packages/rental-legacy-ai-server/src/runtime/rental-standard-conversations.ts)提供对应工具校验和实际模型政策。原 `conversations` 与所选 `orderModel/quoteModel/openingModel` 配置须有效且启用；模式和角色只能收紧，资源上限全部明确提供，不使用样例数字或默认额度。标准模板与原 DI 工厂共享同一不可变发布快照，原 Gateway 当前配置、能力、价格和预算仍在调用前核定。模型政策定义变化会改变模板摘要，旧会话不能静默换用新政策。

模型目录的 `choicePolicy` 由原获权读口按当前企业模式与实际模板上限产生；平台管理路由和企业只允许组织路由不等于选定某个永久可用模型。固定 Runtime 发布这项解释字段时，原生产入口先核完整底座的正式目录合同含对应可选字段；缺少时须沿普通底座前进流程采用同源合同，不能把活动 `dist` 加进旧包。启动预检的 `standardConversationModelChoices` 只列出已解析并保留的模板限制，不代表模型、数据或执行已就绪。

组合把 [Rental Core AI 贡献](../../packages/rental-core/src/ai.ts)交给原部署注册，再把同一 `aiConfiguration` 权威、实际范围／模型政策与正文数据库绑定到原会话及任务工厂。企业启用、员工分配、原场景／任务／计划政策和业务权不由装配创建。历史没有绑定的会话不回填；已绑定输入漏装参加者拒绝新工作，原历史／unknown及结清路径继续独立核对。

固定 [Core 打包工厂](src/package.ts)接受显式 `standardAi: true`，声明 `entries.ai=dist/ai.js` 并要求实际构建文件。开发打包命令可在 `--development --fresh-ai` 后加 `--standard-ai`，只选择包含版本及绑定字段的完整公共 AI 数据候选。准备器核固定底座实际编译的 `@rental-os/platform-contracts/ai-task-plan` 合同，以及固定 Rental 编译的标准贡献工厂，沿同次源码生成新包。新装与存量 v3 选择标准模板时，共用模板准备函数核对该工厂产出的 `artifactRenderers` 使用同一原计划合同；缺少贡献或来自另一合同实例时拒绝装配，不能只凭入口或工厂存在判作可用。该声明本身不启用模板、模型或业务执行。

通过原 `dev-workspace.cjs` 启动固定单 Rental 或协作候选时，API 与 Web 分别提供同锁、同上下文的实际监听回执；Web 仍使用所选固定 Vite 配置并核本次 `/api` 代理。两侧监听均不等于登录、业务、数据或模型就绪。原监督器在失败时按各自同锁关闭通道成对结束本次进程，详见[配对启动与恢复](../crm-api/README.md#同仓公共-ai-开发入口)；不探测旧服务来替代本次回执。

第一方源码可以从 `@rental-os/rental-api/ai-fresh-bootstrap` 调用 `bootstrapFreshRentalAi(platformRetention, standardConversations)`，或从原模块工厂配对同一选择。默认 `ai-fresh-main` 不传标准选择，不据环境或 HTTP 内容生成模板。实际启动前仍需同次固定包、所选 Client、原迁移账／物理结构及当前授权；源码与离线类型检查不能代替本机登录、真实模型或业务收据验证。

[20261127000000 来源记录](prisma/ai-extension/20261127000000-provenance.json)保留原摘要 `618895a8c8bc99d7c03ca3dd86f4fc0fd609eab2d143b0dd03450070e149e24e`。其中旧 `packages/ai-native-data/prisma/schema.prisma` 是历史来源定位，不是当前新装加载路径；不能因同仓改目录重写原 provenance 或调整校验摘要。实际公共贡献与 Rental 扩展继续由 [原组合器](src/ai-data-extension.ts)加载。

### v2 安装观察接点

`@rental-os/rental-api/ai-app-module` 导出 [FreshRentalAiSelection](src/ai-fresh-selection.ts)。`lock` 返回完整 v2 锁的副本；`inspect(transaction)` 每次核实际 Rental/能力包，并复用原 `phasedData` 的迁移顺序、摘要和物理检查，返回 `CoreDataObservation | null` 及后置扩展的原收据、`CoreMigrationExecution | null`、`CorePhysicalDataObservation | null`。缺账、冲突、未完成和读取失败使用固定原因码，不返回原数据库错误，也不推断允许重跑。`data().phasedData` 仍只在整条原门禁通过时返回准入观察。

同一出口的 [readFreshRentalClientObservation](src/ai-installation-observation.ts) 与启动入口共用所选 schema、实际加载 Client 模型及 `AiConversation` 的版本／模板绑定字段检查。所选 schema 含任务读取关系时，还核 `AiTaskReadRelation` 的实际字段和存储映射，以及 `AiTask` 的反向关系；旧数据不要求新模型或字段。任何错配都会拒绝启动。`readFreshRentalInitialization(database, transaction)` 只读原 SaaS 初始化状态/收据和 Rental 内置品类对象。调用者须使用同一数据库、原身份围栏和一致读取事务，分别报告 Client、包、原账、物理、初始化证据；这些事实不代表服务已运行、部署准入或成员业务授权。

显式 fresh、非 legacy 的 AI 宿主挂载 `GET /api/platform/core-installation/status`，不接受查询参数，响应禁止缓存。合同复用 `@rental-os/core-contracts/phased-installation`；当前 operator/SaaS 身份和 `system:tenant:manage` 权限由原 Guard 与同一 RepeatableRead 事务前后复核。实际包、Client、原账、物理结构和初始化分别报告；读取失败返回固定原因码及 null/not_checked，不执行初始化或迁移。

新装 v2 与存量 v3 的安装观察均先核当前完整 Core／能力包及 Rental 扩展。缺少这些物理计划来源时，数据库与初始化保持未核，不使用进程构造时缓存的计划报告就绪；输出前仍重读同一材料，核对期间发生变化则返回 `deployment_changed`。

完整包或物理计划在观察期间失效时，安装状态沿原合同返回 `deployment_changed` 或 `observation_unavailable`，不发布等待前的数据库结论；数据库与初始化保持未核。状态读取结束仍须同一 SaaS 身份在原事务内复权，不能把授权失效包装成可读取的诊断结果。

原准备读口还在读取前后核运行上下文的完整字节，并将实际上下文摘要留在内部材料证据中。安装观察和候选核对据此识别同一锁／准备清单下的运行上下文替换；公共安装响应、原锁和迁移账不增加字段，不把该摘要作为运行或数据库就绪证明。

公共运行身份沿包管理原配置 `CORE_PACKAGE_STORAGE_ROOT` 和 `CORE_PLATFORM_PACKAGE_REFERENCE` 读取受管归档索引。索引须指向同一完整锁的底座归档；底座六包入口、原 `rental-host.context.json`、准备回执与完整 v2 部署锁必须相符。缺归档或运行依据时标记 `runtime_identity_unverified`，不能把锁声明当实际运行结果。普通无 AI 与 legacy 宿主不挂载此路由，v1 包管理继续拒绝完整 v2 组合。

本候选使用包含完整 v2 读口与 SDK 同源映射修复的固定 Zelo `5a6bbbf7593414a122a060018cb1abd87f1c20bf`。开发组合不具备正式发版或服务器迁移许可。

## 显式选装 MCP（仅新装开发）

在同一打包命令上使用 `--development --fresh-ai --mcp`。配套源码也要使用同一组 SHA 和 `--fresh-ai --mcp --profile host`。只对 `utf8mb4_unicode_ci` 的专用空库应用 **14 公共 → 8 Rental → 1 公共 AI → 5 MCP → 1 Rental 扩展**，以本次完整锁为准。沿包内步骤设置 `RENTAL_MCP_DATA_PACKAGE_DIR`，指向实际随包的 `packages/mcp-server` 绝对目录；再用 `dist-mcp/mcp-fresh-initialize.js` 初始化，启动 `dist-mcp/mcp-fresh-main.js`。AI-only、普通库、旧混合库及旧发行的 23 条 MCP 链不能换锁直接采用这条新链。

该开发启动叶只核验 MCP 原账与物理结构，默认不挂 MCP HTTP。需对外接入时，第一方源码显式调用 [bootstrapFreshRentalMcp(sources)](src/mcp-bootstrap.ts)。`SelectedRentalMcpSources` 由原权威供给：AS 当前元数据，目录真实发布、输出字段投影和分类计量，及需启用的原验证来源。可选报价只在取得原对象 Guard、同事务历史读者、原键目标和外发策略后登记。Web 登录、通用目录与数据库表存在本身都不会开放这些能力。[同实例装配](src/mcp-host.ts)

[MCP fresh 启动叶](src/mcp-fresh-main.ts)只在显式运行时调用原 bootstrap，导入不会启动服务。普通、AI fresh、v3 和 MCP 入口分别沿所选锁运行，不通过模块导入或源码检查隐式进入启动；原命令直接运行仍需完整材料与独立执行授权。

- [启动](src/main.ts) → [宿主装配](src/app.module.ts) → [同实例应用](src/assembly.ts)与[所选数据访问](src/database.ts)
- [实际 HTTP 策略](src/http-policy.ts)、[兼容路径和 OpenAPI](src/openapi.ts)
- [部署材料准备](src/prepare-deployment.ts)只产出待部署材料，不连接、迁移或改写原账；[公开包工厂接点](src/package.ts)复用领域包的实际文档与构建材料。

旧组合和已发布版本继续使用各自固定来源。本目录不是独立安装目录，构建和运行命令统一在准备后的组合中执行。

## 已有标准多 Core 安装启用公共 AI

固定候选的 Web 可沿 [开发入口](../../scripts/dev-workspace.cjs) 单独执行 `check-web-types --directory <候选绝对目录> --deps <受管 node_modules 绝对目录> --lock-sha256 <完整 SHA256> --context-sha256 <完整 SHA256>`。它使用候选登记的 Web、完整 Core、两个实际 Client 及同一编译器，以原完整 tsconfig 做无输出类型检查；先拒绝与普通或 v3 安装模式错配的构建记录，保留旧普通候选的合法格式。不生成 Client，不加载 API/Vite，不连接数据库，也不补写旧候选记录。有原类型记录必须匹配，缺记录明确返回 `not_recorded`。按 [协作宿主说明](../crm-api/README.md) 的完整命令禁用 Node 编译缓存并指定检查所需堆预算；材料选择与结果边界也在该说明中。

普通标准多 Core 库追加公共 AI 使用独立的[存量准备器](src/ai-activation-deployment.ts)、[固定选择](src/ai-activation-selection.ts)和[显式启动](src/ai-activation-main.ts)，不进入本节 mixed 过渡或 fresh 初始化。准备器从完整原 v1 锁、原账和物理基线形成 v3，保留 Rental 与所有额外 Core，公共数据／原 Core SQL 不变，只列出新增能力及 Rental 自有扩展。准备与启动从同一份原 SQL 和来源构造物理核验计划及后置迁移声明；新增目录与计划不一致时不发布候选。额外 Core 沿原固定包、tenant/raw SQL 参加者接入，不复制其身份、服务实例或数据。

本版 AI 宿主需要 Rental `0.2.3` 或更高版本的任务历史读取合同。原 `0.2.2` 包仍可用于普通无 AI 宿主；隔离 v3 schema 及存量准备在编译或发布前明确拒绝旧版本。须先沿[普通 Rental 前进](../crm-api/README.md#同仓公共-ai-开发入口)准备并采用兼容包，再按实际采用的新普通锁取得基线；不能借 v3 更改旧 pin 或从活动 `dist` 补新声明。

旧源码开发锁先用[原入口](../../scripts/dev-workspace.cjs)的 `check-platform-baseline` 核定。输出的 `forwardInputs` 根据这份实际锁给出当前底座版本、前进版本下界、各 Core 的底座兼容区间，以及标准 Rental 的版本和入口声明。`contribution: not-checked` 表示尚未核实际标准贡献；版本和声明符合也不代表模型、能力或数据已可用。先采集绑定该锁摘要的基线，再制备并采用完整普通底座，按采用后的新锁采集，之后才单独前进标准 Rental。标准 Rental 采用后仍按其新锁采集，再进入 v3 增量准备。旧采集或未采用候选不能替代当前锁；同版本缺入口须前进包版本，不能补写原包或借 v3 换 pin。

底座前进的固定提交须同时声明根 `package.json`、`package-lock.json.version` 和根包条目的同一前进版本，并保留原 Core 的工作区版本、依赖及顺序。标准 Rental 前进使用下一份固定提交，配齐 `packages/rental-core/package.json`、`src/core-identity.ts` 的 `RENTAL_CORE_VERSION`、根锁对应工作区版本和全部直接引用；其余 Core、原 schema 和 SQL 保持原身份。准备器仍核真正的完整底座、实际标准贡献与全部 TGZ，不从活动工作区补材料，不为缺失的固定来源猜版本或摘要。

`@rental-os/rental-api/ai-activation-deployment` 提供准备函数，`/ai-activation-bootstrap` 提供受控宿主调用。启动读取固定的 `rental-activation-ai-runtime-1` 来源材料、完整公共 AI 包及同次生成 Client；选择通过后才进入原生命周期，实际数据仍须完整原账和物理检查通过。标准对话可使用 `activated` 选择；`activated` 与 `fresh` 或 `legacy` 不能混选。此启动叶只装配公共 AI；MCP 必须另由正式 MCP 宿主提供完整参加者，不因准备了 MCP 材料便开放接入。

同仓[准备与启动](../crm-api/README.md#同仓公共-ai-开发入口)按原锁选择前后台。只安装 Rental 时启动 `apps/rental-api/dist-ai/ai-activation-main.js` 和 Rental 后台。选择 Rental＋CRM、Rental＋多式联运或三 Core 时使用共享协作宿主，只加载所选 Core 的适配器，前后台及可选 peer 声明须同次配对。其他没有对应静态装配的组合会拒绝准备。两种 API 都在启动前复核底座归档、准备记录、扩展来源、原包和所选 Client。即使直接启动，也须用候选目录内的 v3 锁和登记的宿主入口；启动器按原运行清单核实际模块位置与两个 Client，外部依赖还须匹配候选的 npm 锁和实际安装版本。API、AI Runtime、Client 及随附文件还须逐字节符合原上下文摘要，不能只凭同一路径或包版本确认运行身份；后续运行观察复用同一核验。归档由各自原读口核摘要，不重复读取；上下文不得指向环境文件、私有 docs、Git 或安装缓存。直接启动和安装诊断都从候选的 `rental-host.build-provenance.json` 复核隔离 Rental Client 的来源，缺记录或与当前候选错配时不确认运行身份，不必保留原隔离目录。解析到其他检出或其他 npm 安装即拒绝。

启动时在一个 `RepeatableRead` 事务中读取原迁移账和物理结构，前后核对所选数据包；未通过时不进入权限初始化或原作业。已有请求事务的观察继续使用原事务，不另从连接池读取。事务核验不能代替维护窗口中对并发 DDL 的控制。

需要保留额外 Core 协作、联邦登录或公共服务模块的宿主，可从 `/ai-app-module` 同源取得 `composeRentalAiApplication`、`createRentalHostModule`、`createRentalAiHttpModule`、HTTP 政策／OpenAPI、启动函数及 `RENTAL_HOST_ASSEMBLY`。AI 装配继承原同事务事件、会话、HTTP 和卸载依赖接点；HTTP 参加者只连接同一已建业务图，不能再次组装数据库或认证。完整消费示例见 [CRM 多 Core 入口](../crm-api/src/rental-collaboration-ai-main.ts)及[共享组合](../crm-api/src/rental-collaboration-host.ts)。普通入口不导入 AI，构建和实际数据库验收分别进行。

显式 activated 宿主挂载同一 `GET /api/platform/core-installation/status`，通过[存量诊断适配](src/ai-activation-status.ts)保留完整 v3 原账身份、实际安装包、Client、后置扩展与初始化。运行身份以前后复核本次启动实际验证的上下文、部署锁和模块解析为准。运行证据只接受同一启动核对器实际创建的对象；核对器持有原锁的私有快照，观察返回前再核本次锁，形似的适配器或调用方改动不能补成已核证据。缺少启动证据或当前解析无法核验时，只要物理计划所需的原 Core、能力包和 Rental 扩展仍可核对，就保留独立的数据库观察；运行 Client 仍未核验。缺少这些计划材料时，数据库和初始化留为未核验，不使用启动时缓存的计划报告迁移就绪。发现部署材料在观察中变化时返回 `deployment_changed`。它和新装诊断共用当前 SaaS 身份与同事务复权，响应禁止缓存；原 v1 升级及 v2 新装入口不扩大执行范围。额外 Core 的静态 `activationInitialization` 可提供安装级原事务读口，或明确声明 `scope: binding`；后者不接受读口，在安装观察中保持 `not_checked`，业务事实另由当前成员原 scope 读口核定。省略范围沿用安装级语义，缺参加者仍阻止安装就绪；重复、未选 Core 或替换 Rental 原观察均拒绝，不凭表存在或某个 Core 的状态代填。

运行材料须来自同一次真实制备：原宿主 context 的 `ledgerVersion: 3`／`installation: activate-capability`、同标记准备记录、完整部署锁与文件摘要，以及 `rental-activation-ai-runtime-1` 来源须核同。存量准备器还返回公共 `CoreInstallationPreparationSchema` 格式的 `preparation`，直接由已核完整文件计算；宿主应将该原值连同实际文件纳入同次构建的清单，不手写已准备状态。诊断读取器兼容既有 Rental 准备记录，并对新的通用记录逐字节重新核完整文件集合、SQL 和锁。原打包器的准备描述也从实际完整锁推导安装方式，不能把 v3 标成新装。

原开发入口可制备完整 v3 候选并核对实际运行材料，见[同仓公共 AI 开发入口](../crm-api/README.md#同仓公共-ai-开发入口)。固定 Web 检查包含实际入口、相对动态导入和 Vite 配置的相对辅助文件；缺件不借活动源码补齐。准备清单和静态检查只确认候选材料。v3 恢复另核完整归档、原账及 `runtime-source.json`，并配对所声明的宿主入口与两个 Client；它只核前任运行材料，不把后继声明或旧采集当作后继运行和现库兼容证明。源码装配中的 `fresh`／`activated` 必须是各自原选择器实例，`activated` 与新装或 `legacy` 互斥；原显式旧账路径可以用真实 `fresh` 仅提供固定数据计划，原账和物理准入继续由真实 Legacy 读取器核定，不挂新装状态或初始化。标准模板仍不接受旧账路径，无效的新装描述不能回退到旧 mixed 路径。本地启用须沿原账、物理结构、备份与迁移批准办理。通用准备与原账读取由公共包负责，行业扩展仍归 Rental。

免启动只读观察沿 [原连接入口](../../scripts/rental-platform-baseline.cjs) 报告 `client_load`、`read_only_session`、`observation`、`material_recheck` 或 `disconnect` 失败阶段及稳定原因，不输出连接或 SQL。只读会话无法核定、会话变化或所选 Client 材料变化仍直接拒绝；事务不可用不等于已回滚。断连失败也会拒绝返回成功，并保留之前的观察失败。完整输入及定位步骤见 [协作宿主说明](../crm-api/README.md)。

原规则／日历的准备、来源入口及开业提案共用当前所选 Guard 的真实 ALS，[规则准备](../../packages/rental-legacy-ai-server/src/runtime/task-rule-draft-preparation.composition.ts)、[日历准备](../../packages/rental-legacy-ai-server/src/runtime/task-calendar-draft-preparation.composition.ts)、[规则来源](../../packages/rental-legacy-ai-server/src/runtime/task-rule-source-entry.composition.ts)、[日历来源](../../packages/rental-legacy-ai-server/src/runtime/task-calendar-source-entry.composition.ts)及[开业提案](../../packages/rental-legacy-ai-server/src/runtime/task-opening-proposal.application.ts)在原 Auth、Task／Run、来源版本和提交审计之后复核该请求仍有效。独立旧宿主继续使用空身份隔离；无有效请求桥的所选宿主拒绝，不复制身份补权。读取不会创建任务；显式准备／来源登记仍沿原关联请求、Task 和 R1 提案流程，保留原操作号与 unknown，不发布业务配置或调用模型。

租户宿主挂载原登记入口及通知草稿的六条操作，沿 [原 controller](../../packages/rental-legacy-ai-server/src/runtime/scenes/registered-entry-action.controller.ts) 和 [原请求应用](../../packages/rental-legacy-ai-server/src/runtime/scenes/registered-entry-action.application.ts) 消费真实资源、密封 Action 和原草稿收据。[原 provider](../../packages/rental-legacy-ai-server/src/runtime/ai-native-application.providers.ts)的可选 `AI_NATIVE_ENTRY_OBSERVATION` 由 [同实例 AI 装配](src/ai-composition.ts) 提供，调用现有 [观察审计](src/ai-entry-audit.ts) 在当前 Auth／Tenant／Core 短事务内追加原事件；业务草稿的保存审计仍在原保存事务。所选租户宿主缺回调，或提供回调却缺少有效 Guard，均在原操作开始前拒绝；独立旧宿主保留原审计路径。原操作或审计的明确失权继续返回原拒绝，供消费者撤下材料，不能改成临时不可用。回执丢失不触发第二次审计追加或自动重发，通知读取仍按原键恢复，保存不发送通知；失权也不证明已保存的业务回滚。这些端点不隐式启用其他端的登记能力。

固定候选在完整预检后由[原监督器](../../scripts/dev-workspace.cjs)监控本次 API、Client、完整 Core 文件和已选工作区链接；API 监听后沿同一启动配置复检，再放行配对 Web。`api` 不要求未选 Web，`start`／`admin` 固定完整 Web 材料。发现漂移或监控失败时只关闭本次进程，保持原候选与账，不把退出当作业务回滚或可重发证明。

## 旧 mixed 库的显式过渡

旧库不使用任何新装执行目录。受控宿主从正式 `@rental-os/rental-api/app-module` 或 `/ai-app-module` 导出的 [LegacyRentalDataSelection](src/legacy-data-selection.ts) 选择旧账模式，传入完整固定部署锁和底座源码归档原字节；归档SHA须等于该锁。所选Core仍由原安装包读取器核清单、来源和摘要。普通、新装与MCP默认入口不改变；旧库模式当前只支持单Rental及可选AI，MCP必须另有旧账/结构映射，不能借空库链启用。

[七表预检](src/legacy-public-upgrade.ts)读取完整原Prisma账和物理目录。260成功＋1指定恢复回滚只返回 `requires_original_three`，须先另获批准执行原三份历史增量；到263成功＋1原回滚且七表不存在才返回 `ready_for_seven_tables`。`selection.publicUpgrade().files()`给出原公共Core访问、绑定、限流三份SQL及MySQL锁文件；它们只有七表CREATE，不包含完整public initial。追加后必须有三条原名/原摘要成功账并通过七表字段/索引/CHECK检查；部分DDL、缺账、未完成账或摘要变化均拒绝继续。该方法不执行SQL、不写或resolve原账。

运行通过 `RentalAppModule.register({lock,aiMode:"disabled",legacy:selection})`；已选AI时沿原 `createRentalAiHostModule({lock,fresh:materials,legacy:selection,...})`，其中 `fresh`只提供已核新版本材料和物理计划，运行时明确使用legacy原账读取器，不能调用新装initialize。AI还须由同一正式数据/扩展材料的 `createRentalAiMysqlPlans`供给 `additionalPhysical:[{owner:"rental-ai-extension",read:plans.extension.readPhysical}]`。每次准入检查旧完整账、追加账及公共/Rental/所选AI/扩展实际物理合同，保留旧表与原账；不生成新装appliedMigrations。物理合同不等价时报告具体owner并停止，不能把七表完成视为整个组合已可运行。

[可信管理应用](src/legacy-access-management.ts)由[同一宿主](src/assembly.ts)构造，[管理HTTP](src/legacy-access-http.ts)仅在显式旧库模块挂载。所有路由为POST，根前缀 `/api/platform/rental-legacy/`，文档来自同一登记表。当前operator签名、原会话及租户管理权限必须有效：

| 操作 | 路径 | 原身份与输入 |
| --- | --- | --- |
| 准备租户授权 | tenant/prepare | SaaS与system:tenant:manage；tenantId |
| 准备成员/绑定 | members/prepare | 当前租户管理员或all范围且system:user:manage；空对象 |
| 补缺租户授权 | tenant/adopt | 同SaaS；confirmed、operationId、expectedRevision |
| 补缺成员分配 | members/adopt | 同租户管理；加userId |
| 建立原范围绑定 | bindings/adopt | 同租户管理；可选原workspaceId |
| 读原授权收据 | tenant/operation | 同SaaS；tenantId、原operationId |
| 读原成员收据 | members/operation | 同租户管理；userId、原operationId |
| 读原绑定收据 | bindings/operation | 同租户管理；可选workspaceId、原operationId |

`confirmed`由最近一次准备结果取 `tenantId/sourceFingerprint/coreFingerprint`。按租户授权→重新准备→逐成员分配→重新准备→逐范围绑定处理；每次调用均使用原expectedRevision和独立稳定operationId。原disabled/revoked记录保留，原角色、组织、地点和空间数据不重建，现有行业initializer不运行。失应答只查原operationId；不存在收据不证明可换键重做。

上线审批须固定双SHA/包摘要/完整锁、当次一致备份及恢复证明，再依次批准原三DDL、七表追加、只读桥接观察、单项授权映射及同锁API/Web切换。本工具不授权这些线上动作。旧镜像回退必须先核它能读取升级后的库且停止所有新旧写方；不删除新表或新收据来伪装回退，数据库恢复另走经验证的备份恢复。未完成的原unknown继续按原键调查，不因切换重发。

当前同仓资产经营组合使用 Rental 数据 `0.1.16` 和十六份 Rental 原迁移。公共 `0.1.14` 的 AI 组合为公共19、Rental16、公共AI1、Rental扩展1，共37条；MCP等选装项由完整锁另计，旧发行继续使用其原迁移账。数据观察不能仅凭开发版本号宣布就绪。

- [固定组合与成员区间](../../packages/rental-core/admin/catalog/README.md#固定组合与成员区间)核当前成员范围、原来源修订与有效区间，不改变库存。
- [实收取得成本](../../packages/rental-core/admin/catalog/README.md#实收取得成本)从实际接收份额办理确认、更正和当时已知口径；[工单成本](../../packages/rental-core/admin/work-orders/README.md#已验收工单成本)另核原验收及独立成本权限。
- [原租金归集](../../packages/rental-core/admin/orders/README.md#原始净租金)先核原费用与交接区间，随后确认冻结权重；[续租归属](../../packages/rental-core/admin/orders/README.md#续租费用与逐件归属)沿原五条业务路由消费独立或全期差额，原现金归属另行办理。

上述入口同时核当前业务权限和默认关闭的资产生命周期 Pro。本人原操作收据按当前范围独立恢复，unknown不换键重发，原Core停用恢复集合仍为90个处理器。本次迁入不改旧发行清单、旧SQL或历史Tag，也不构成发布、业务库迁移或租户开通。
