# CRM API 宿主

同仓双Core入口可通过 `FEDERATION_PUBLIC_ORIGIN` 静态选装[租户第三方与企业登录](../../packages/platform-server/src/modules/federation/README.md)。同一个Rental认证仓储安装唯一联邦会话参加者，协议入口沿原精确路由、Guard和请求生命周期。浏览器使用同源 `/api`，生产须配置实际HTTPS origin；开发入口只允许其原loopback Web origin。未提供该选项时维持原关闭行为；它不自动选装服务身份或Webhook。

源码已与底座及两个 Core 纳入同一个 Zelo workspace。日常使用根 `dev:prepare` / `dev:api`，沿本树生成 Client、完整包校验和原 Auth/Guard/请求生命周期；不再依赖其他仓或 output 中的源码快照。生产入口及固定包校验保持。

根 `dev:prepare` 按根 `package.json` 与 npm 锁中一致的工作区选择，准备 Rental＋CRM、Rental＋多式联运或三 Core 组合。编译、清单／OpenAPI、完整包、迁移材料、准备收据和源码监听使用同一选择；未选 CRM／多式联运时不加载或编译其适配叶，也不读取它的包材料。API 与 Web 的未选 Core 必须同时声明为可选 peer，根锁须配套，Web 须使用同锁的选择入口。缺少选择模块、可选 peer 或所选适配源码时拒绝。原 Client 核验和 TypeScript 诊断保持，错误的静态导入仍会失败。单 Rental 沿原独立宿主或下述固定普通候选启动。

已有 `prisma-development/core.deployment.lock.json` 与 `output/development/workspace.json` 时，先核两者原身份，保留全部原 Core 及顺序，再把新选 Core 追加到末尾；删除工作区不能隐式卸载原 Core。锁和收据有一份缺失时拒绝按新装覆盖，已有迁移原文先全部核对，之后才写准备材料。写入前同时核准备工厂返回的锁与实际锁文件包含同一底座、全部包和原顺序；旧编译产物忽略选择参数时拒绝写入。源码监听期间根工作区、npm 锁、配对宿主声明或准备工具改变会停止继续构建／启动，修改完成后须重新进入原开发入口，使 Node 加载同一版生产者。该流程不检查或改写现库；前进版本和数据仍须走下述基线、迁移及采用步骤。

普通源码的 `dev`／`dev:api` 在当次准备后也等待同锁同端口的实际 API 监听回执，再启动配对 Web。源码重建前先通过同一 `graceful-v1` 通道停止准入、排空原应用并确认进程退出；排空未确认时以失败停止，不继续覆盖编译产物或重启。首次构建前即固定编译输入摘要并开始监听，构建后和 API 监听后再次核对；构建或监听期间的源码保存先排队，变化时先重建后继，避免两个启动／重建并行或启动混合产物。`dev:prepare`、打包子进程和源码监听共用这一输入清单，包含所选项目的源码、配置、原迁移、公共 `tsconfig.base.json` 及参与原构建的 `packages/rental-core/clients`；打包前及发布锁／准备收据前均核同一次摘要。热更新编译失败继续保持 API 停止，输入字节发生变化后才重试。源码路径没有固定候选的运行上下文，不因此生成或声称固定上下文回执；单独 `dev:admin` 仍由操作者配对现有 API。

共用的 `config/environment.cjs` 加载器源码也进入制备输入及工具复核。修改配置加载或公共字段投影的实现后，重新进入原开发入口，使 API 与 Web 使用同一版加载器；实际进程配置仍由操作者沿原入口提供。

监督器已登记的候选未协商 `graceful-v1` 时，仍按原有界进程信号结束，但不会把退出码或进程消失判作已确认排空；整体关闭返回失败，原请求及业务结果须另核。这也适用于候选先于父进程退出的情况，不能据此放行后继重建或安全重发。

同一子进程只保留一份关闭等待，源码重建和统一退出均收取全部 API/Web 关闭结果。一项关闭抛错、信号或 IPC 控制失败时，不继续覆盖编译产物或启动后继。回执监听保留到进程及 IPC/stdio 的 `close`，不在较早的 `exit` 事件撤下。原关闭预算结束后尝试强制结束，仍只给五秒等待完整退出；缺少确认事件时报告该 PID 的退出未确认并以失败结束。进程已退出而通道尚未关闭时，也只有五秒的最后等待，不向已退出进程重发信号。信号发送、超时或进程错误均不构成退出／排空成功，操作者须先核该本次句柄的归属和状态。

新的源码准备还会通过[原包保全接点](../../scripts/development-core-archives.cjs)，将当次打包器的全部 Core TGZ 保存到 `output/development/core-archives/`。包文件使用 `<Core ID>-<完整包摘要>.tgz`，同字节只存一份；正式归档索引使用 `index-<开发锁摘要>.json`，其路径与摘要写入当次 `workspace.json.coreArchives`。部署材料直接从这些 TGZ 读取，公共 schema／SQL 使用同一份 Prisma 输入快照。打包前固定完整工作区源码摘要，保全原包前和发布锁前复核后台、说明、包资产及生产工具，并逐字节核对实际完整包与当次 TGZ；并行保存或编译使材料变化时拒绝发布，保存完成后重新运行原准备入口。已有归档或索引不同即拒绝覆盖；后续源码准备先核上一份已登记原包。它们是本机原锁的恢复输入，后续准备失败时也保留，不作为临时文件自动删除。该记录仍为 `release: false`，底座摘要仍仅表示原 Prisma 输入。

[普通源码发布器](../../scripts/development-workspace-publication.cjs)只在开始替换准备文件时，于本树 `output/.tmp/development-workspace-publication/` 独占记录本次变动文件的前后字节，锁和收据最后写入。每份文件先写临时文件、同步并核原目标，再原子替换和回读；全部完成后删除本次临时记录。普通写入失败时恢复原字节并仍以失败退出。进程强制结束或文件被接手而未能恢复时保留该目录；普通准备、启动、迁移入口及旧锁读取均拒绝使用未完成发布。该目录由原准备进程持有，不能手工清掉以绕过检查。

新版发布记录同时列出本次原先不存在的部署目录。创建后把目录身份同步追加到同一临时目录的 `directories.jsonl`，再写该目录内的文件。回滚恢复原文件后，只逐级删除记录匹配且已为空的本次目录；目录被替换、出现其他文件或身份记录不完整时保留并报错。旧版发布记录仍可读取，缺少目录身份时不能自动删除遗留迁移目录或声称完整恢复。

清理临时记录前，发布器先把已核目录身份原子并入 `publication.json`，同步并回读后才删除旁文件。进程在这段清理中退出时，主记录仍能独立提供恢复依据；原文件、目录身份和恢复摘要继续核验，不能根据旁文件已删除认定发布或恢复完成。

只有 `prepare` 完成本次编译后才发布准备文件。发布前后均复核同次编译输入、工作区源码与完整 Core 包，并回读实际准备目录。发布期间源码或包变化时，按原记录恢复本次改动文件并以失败退出，已保全原包继续保留。

```powershell
node scripts/dev-workspace.cjs recover-source-preparation --check
node scripts/dev-workspace.cjs recover-source-preparation --rollback --journal-sha256 '<上条检查返回的完整摘要>'
```

`--check` 不写文件；存在待处理记录时退出 `1`，返回 `ownerRunning`、`conflicts`、`journalSha256` 和本次新建目录及其记录摘要。恢复前须确认原准备进程已退出；`--rollback` 拒绝仍在用的 PID、错摘要、链接、越界路径及前后版本以外的文件，不覆盖人工改动。恢复仅撤销该次准备文件发布，保持已保全 TGZ、原历史迁移和业务库；不会回退已编译源码、生成 Client 或运行进程。恢复成功后需沿 `prepare` 重新核定当前源码，不把 `previous-source-preparation-restored` 当作启动或数据库就绪。记录损坏或文件冲突时保持原位，由安装负责人沿原材料处理；该恢复命令不用于普通固定候选或 v3 候选。

独占材料写入在首次写出字节前失败时，也会核本次文件身份后清理自己的空残留。进程强制退出留下的 `replacement.tmp` 可作为原写入的空前缀处理；恢复前仍核发布记录、进程已退出、暂存文件身份及已登记前后字节。正式锁、schema、归档和运行材料的空文件继续拒绝，不能据此补成已发布或就绪。

独立入口在组合层显式选择 `@rental-os/crm-core`；Rental 多 Core 入口按完整部署锁选择 CRM 和多式联运。二者复用公共平台的身份、Guard、请求上下文、数据库、Core 准入与成员分配。CRM 业务、SQL、迁移和页面仍由独立 Core 包持有；公共底座不反向导入 CRM，也不依赖 Rental 数据。

独立 CRM [装配](src/assembly.ts) 和复用 Rental 宿主的[双 Core 装配](src/rental-collaboration.ts) 均提供公共企业工作能力配置与本人能力目录，不再仅依赖零 Core 应用工厂。二者分别复用原租户权限与 Rental 的原经营空间精确投影。服务使用同一认证、数据库、订阅和部署准入；未登记能力模板时返回空目录，不从前端预设生成可执行模板，也不启用模型或另建任务账。

## 入口与事务

- [main.ts](src/main.ts)只在显式运行时读取进程指定的部署锁，检查 Node 与合同版本后启动 Nest；API 前缀为 `/api`。导入不启动，入口不读取环境文件，不执行迁移。Nest 装配失败以拒绝返回原进程出口，报告稳定失败和非零退出码，不调用 `process.abort()`；应用创建后的失败仍沿同一 `app.close()` 排空，不将退出视为业务回滚。
- [assembly.ts](src/assembly.ts)核对实际安装的完整标准包与公共数据基线，组合公共 Core 服务和 CRM。HTTP 绑定与 CRM 初始化使用同一个 `composePlatformCoreBindings` 实例，原 opaque 事务句柄经该实例解析；事务中的部署观察复用原连接。
- [app.module.ts](src/app.module.ts)连接公共 Auth/Guard、CRM HTTP、同源 OpenAPI 和权限目录。宿主仅登记清单中的权限元数据，不自动授予任何角色、租户或成员。
- [lifecycle.ts](src/lifecycle.ts)持有唯一数据库生命周期：停止接收新请求，等权限初始化、Guard 和完整处理器结束，HTTP 关闭后断库。客户端放弃响应不取消已派发的业务操作。
- [CRM Core](../../packages/crm-core/README.md)提供业务实现，[CRM 管理端](../crm-admin/README.md)提供独立 Web 装配。

默认宿主提供首次绑定、配置、本人客户、联系人及联系偏好、基础资料共享、销售流程与商机、手工活动、客户及商机待办、附件 API、原服务记录/跟进查询与原操作核对。跨 Core 服务记录和跟进由下述正式协作参加者提交；缺少来源参加者保持不可用。线索、持久提醒、自动化获客和 Agent 继续建设。

## 可选 Rental 服务协作

[rental-collaboration.ts](src/rental-collaboration.ts)消费两个独立包的正式出口，沿 Rental 唯一 Auth/Guard/Client 和绑定事务实例装配 CRM、公共自动化与协作。默认单 CRM 不导入 Rental；显式安装同源 `@rental-os/rental-api`、`@rental-os/rental-core` 后使用：

```powershell
npm run build:collaboration -w @rental-os/crm-api
npm run start:collaboration -w @rental-os/crm-api
```

双Core构建消费原 `build-selected-prisma.cjs`，须先按Rental原入口生成宿主专属Client并将 `RENTAL_PRISMA_CLIENT` 指向该目录的绝对 `index.d.ts`。不使用默认 `node_modules/.prisma`。本仓日常开发由[同仓入口](../../scripts/dev-workspace.cjs)准备当前源码与锁；[历史固定准备器](https://github.com/JinPen-G/Zelo-crm-core/blob/ede37ac62c42777b385ed56d94e01d2c47eb8829/scripts/prepare-workspace.cjs)保留独立仓发行材料；新装迁移材料沿 `apps/rental-api/dist/prepare-deployment.js <公共发行JSON> <Rental完整包> <新迁移目录> --additional-core <CRM完整包>` 生成，公共及各Core SQL仍归各自原账。

启动沿 Rental 的 `DATABASE_URL`、`AUTH_TOKEN_SECRET`、`RENTAL_DEPLOYMENT_LOCK`、`RENTAL_AI_MODE=disabled` 正式进程配置，不读 `.env`、不迁移或默认授予成员。部署锁必须是同一次公共底座＋Rental＋CRM完整包与原迁移准备的组合。CRM 采用清单声明的完整前进 SQL，公共协作迁移须已按所选公共数据计划正式登记并经原物理观察；类型检查不能替代该前置。

先给操作者当前双方 Core 成员资格、客户主关联及原动作/字段权限，再沿原绑定入口初始化 CRM。后台明确建立原 Rental 订单与已有 CRM Customer 的关系；无关联/多关联进入待人工。通过原自动化页保存并发布 `ruleDefinitions()` 给出的两条规则，委托为发布人。普通 `order.settle` 的同事务原成功收据触发 `order.settled`，随后原 Activity 与 Task 分别提交。默认 worker 关闭，沿受权 `/api/platform/automation/advance` 有界推进，不在启动时自动发布规则。

目标暂不可用时，原事件和执行先留下同一协作定位；实际业务事务仍核当前双方权限。后继失败只接续后继原步骤；已派发只查询原键/收据。修正关系不改已采用版本，停用 Core 保留当前仍获权原结果读取，撤回成员或对象权后拒绝读取。删除预检保留协作引用，不把缺表或观察失败判作没有历史依赖。

双Core宿主在同一自动化实例静态装配协作 `executionRetention` 与 `eventRetention`，清理前核当前租户的原执行/事件引用。时间线所需事件及成功步骤引用继续保留；只有引用按正式生命周期释放后才交原有界清理器处理，不删除第18外键或另记成功账。

### 现有多 Core 组合启用公共 AI

[共享协作宿主](src/rental-collaboration-host.ts)保留 CRM、可选多式联运、自动化、协作、连接器、客户身份、联邦登录和显式选装的服务身份／Webhook。普通入口与[公共 AI 入口](src/rental-collaboration-ai-main.ts)共用这一服务图；AI 入口从 `@rental-os/rental-api/ai-app-module` 同时取得装配工厂、HTTP 参加者、启动函数和令牌，避免普通 `dist` 与 `dist-ai` 的 Symbol 混用或重复创建认证和数据库。公共底座不据此导入行业包。

同仓制备固定候选时，[CRM 选择](src/crm-host-selection.ts)和[多式联运选择](src/multimodal-host-selection.ts)按完整原锁加载适配器。支持 Rental＋CRM、Rental＋多式联运以及三 Core 组合；Core、HTTP 与 OpenAPI 的登记顺序沿锁。只有单 Rental 时仍使用 Rental 自己的前后台。未知 Core、重复 Core、缺 Rental 或未配齐的正式包仍拒绝整组，不能为准备新候选裁掉已安装 Core。

未选 CRM 时，不编译或携带 [CRM 适配叶](src/crm-collaboration-core.ts)，不加载其声明、业务服务、页面、协作建议或服务读口。`crm` 和 `ruleDefinitions` 为未提供；自动化仍通过 [Rental 原事件接点](src/rental-automation.ts)保留同事务结算事件，站内通知须核原成员、规则委托、事件／收据、当前对象及字段权限，未登记行业写动作。多式联运继续提供原通信、客户身份及保留参加者。所选 CRM 的两步服务协作、原服务身份／Webhook、联邦和卸载依赖保持同一原服务图。

[固定候选准备器](../../scripts/rental-host-activation.cjs)只用固定提交和所选完整包编译协作启动叶、基线观察器及所选适配器；不再把独立 CRM 宿主的所有源码纳入协作构建。未选包须在 API／Web 元数据及同一 npm 锁中声明为可选 peer，不能保留必需依赖再靠运行时忽略。直接 `build:collaboration`／`build:collaboration-ai` 检查配置所列的全部适配源码；只安装部分 Core 的交付应走下方按完整锁选择的固定候选入口。运行闭包只允许已登记选择模块跳过未选适配器，其余缺失依赖仍失败；选中后继续核完整 pin、正式出口、同一绑定与所选 Client。前后端及元数据必须同次固定，不能复制活动文件到成品补洞。

固定 Web 的准备与回读使用同一配置依赖核对：按原 TypeScript 解析器递归核 `extends`（含数组）及 `references`，只接受候选内已登记的相对 JSON 配置。缺件、循环、非相对依赖或越界立即拒绝，不能回退读取活动工作区；CRM 继承的 `apps/platform-admin/tsconfig.json` 继续取自完整底座归档。此核对不运行 Vite，也不替代实际前后台启动验收。

准备与回读还核对该组合的实际浏览器入口及其相对模块，包括动态 `import()` 的字面路径、CommonJS 相对模块和 Vite 配置通过 `createRequire` 读取的辅助文件。静态导入未选择的 CRM／多式联运包、无法核定的动态 `import()` 路径或缺少同次模块时直接拒绝；`?raw`／`?url` 只核资源字节，不把文本当作代码。协作入口使用固定 `config/workspace-source.cjs` 和同锁的可选 Core Web 装配，单 Rental 继续使用自己的入口。检查不执行配置，也不代替实际 Vite 构建或监听。

启用前沿 Rental 的[存量能力准备流程](../rental-api/README.md#已有标准多-core-安装启用公共-ai)取得完整 v3 锁、原迁移与物理基线、公共 AI 完整包和同次 Client，并完成已批准的增量迁移。构建与启动入口为：

```powershell
npm run build:collaboration-ai -w @rental-os/crm-api
npm run start:collaboration-ai -w @rental-os/crm-api
```

构建仍要求 `RENTAL_PRISMA_CLIENT` 指向已核宿主 Client 的绝对声明路径，启动要求 `RENTAL_AI_MODE=enabled`、`RENTAL_DEPLOYMENT_LOCK` 指向完整 v3 锁，以及 `RENTAL_PUBLIC_AI_DATA_PACKAGE_DIR` 指向完整固定包。该入口不生成 Client、不迁移、不初始化旧库、不授予能力或自动调用模型；普通入口仍拒绝可选数据能力。多式联运仅在锁中选择时加载其正式可选包，身份、通信与 HTTP 继续经过原权威。

`bootstrapRentalCrmActivatedAi` 的静态 `standardConversations` 以及显式 v3 启动叶的 `RENTAL_AI_STANDARD_CONVERSATIONS` 均使用原已发布模板、模型政策及明确资源限额。进程配置使用非空 JSON 数组，逐项包含 `id`、`resourceLimits`、`serviceModes`、`roles`，可选 `modelChoice: "organization_only"` 只收紧模板的显式模型覆盖；省略时保留旧模板的原身份。规格与[原模板选择](../rental-api/README.md#标准能力与原runtime配对)相同。`AI_NATIVE_RUNTIME_PUBLICATION` 提供匹配的原发布配置。须先固定已声明 `entries.ai` 的 Rental 包；共用模板准备函数还核实际贡献中的原计划 renderer 与所选底座合同为同一实例，并复核原 Runtime 没有剥离模型选择上限，新装与存量启用保持同一要求。现有普通包缺该声明或实际贡献时，沿原 Core 前进升级，保留 v3 的原 pin 约束。未选择模板时普通业务仍可用。模板仍须企业配置与成员分配，CRM／多式联运依其已装配能力使用，公共 AI 没有附带 MCP 参加者。安装诊断读取完整 v3 原账及各 Core 事实。

本宿主按已核固定实现把所选 CRM／多式联运声明为绑定级初始化：CRM 原业务初始化发生在租户绑定事务，多式联运没有独立全局初始化器。安装观察保留 `scope: binding` 与 `state/receipt: not_checked`，不补造成功；当前成员的绑定、权限与配置仍按原 scope 读口检查。Rental 保持原安装级初始化读口。静态 `activationInitialization` 可逐项覆盖额外 Core 的声明，安装级必须提供原事务读取器；未知、重复或替换 Rental 均拒绝。通用合同与诊断不包含这些行业名称，也不替企业完成业务绑定。

#### 同仓公共 AI 开发入口

固定源码及底座归档须配齐以下正式出口，`exports.types` 和适用的 `typesVersions` 同步指向对应 `.d.ts`。底座两包的声明取自所选完整底座，Rental API 声明取自同次固定宿主源码；仅添加源码文件不足以让包消费者加载它。

| 包声明 | 正式子出口 → 运行文件 | 使用入口 |
| --- | --- | --- |
| [core-contracts/package.json](../../packages/core-contracts/package.json) | `./capability-activation` → `./dist/capability-activation.js` | 普通原账观察、普通前进与 v3 |
| [core-host/package.json](../../packages/core-host/package.json) | `./mysql-capability-activation` → `./dist/mysql-capability-activation.js` | 原账及物理结构观察 |
| [rental-api/package.json](../rental-api/package.json) | `./activation-baseline` → `./dist/activation-baseline.js` | 普通宿主观察与后继准备 |
| 同上 | `./ai-activation-bootstrap` → `./dist-ai/ai-activation-main.js` | v3 启动及标准模板选择 |
| 同上 | `./ai-activation-deployment` → `./dist-ai/ai-activation-deployment.js` | v3 增量材料生产 |

固定观察器和候选制备在编译前核上述所需运行出口；隔离 v3 schema 准备也在写入前核同一来源的声明。缺失或解析到另一文件时，错误指出包声明及所需目标，先修正固定来源再重新准备。普通路径不要求两个 AI 出口；此预检不修改已有候选，也不代替原类型编译、完整包、所选 Client 或运行闭包核验。

旧同仓开发锁可用 `node scripts/dev-workspace.cjs check-platform-baseline` 核对。该命令用原 `workspace.json`、当前锁和原 Prisma 字节复算旧摘要，区分旧开发材料与完整底座归档，并逐个核对旧锁所选的完整 Core 包。原包缺失或摘要不同会列为 `unavailable` 并退出 `1`。旧开发摘要不能用于 v3。以原底座来源下的前进版本固定提交，以及对原开发安装实际取得的基线，准备普通 v1 候选：

```powershell
node --max-old-space-size=8192 scripts/dev-workspace.cjs capture-platform-baseline --name local-before `
  --lock-sha256 '<正在使用的旧 v1 锁摘要>' --source-commit '<已集成观察器的固定普通宿主 SHA>'
node --max-old-space-size=8192 scripts/dev-workspace.cjs prepare-platform-baseline --candidate local-v1 `
  --baseline (Join-Path $PWD 'output/development/ai-baseline-local-before.json') --source-commit '<前进版本的底座完整源码 SHA>'
node scripts/dev-workspace.cjs check --platform-baseline local-v1
node scripts/dev-workspace.cjs check-startup --platform-baseline local-v1
```

只读采集由安装负责人使用进程变量 `ZELO_ACTIVATION_BASELINE_DATABASE_URL` 指定已授权的本机 MySQL 只读账号。命令核当前锁摘要和所选宿主，在一个 `RepeatableRead` 事务中读取原账与实际结构。采集文件绑定当时的 v1 锁摘要，控制台只输出文件路径、摘要和数量。普通候选已实际采用后，用 `capture-platform-baseline --name local-adopted --platform-baseline local-v1 --lock-sha256 <当前 v1 锁摘要>` 重新采集；读取前后均核同一上下文中的观察器、完整包、运行解析及两份 Client，材料变化则拒绝写出基线，成功输出另带该 `contextSha256`。原采集文件格式保持，不能把上下文摘要或旧采集当作当前数据库状态。重采、Rental 前进和 v3 准备均核对前一候选记录的原账摘要，保留原迁移行的 ID、时间和顺序。非链内的标准 v1 锁可用 `--previous-lock <绝对路径>` 选择，采集前须核同完整底座归档，可用 `--platform-archive <绝对路径>` 指定既有归档。链内后继候选要求使用与所选普通锁绑定的文件。

旧宿主尚未编译观察器，或其活动 Core 目录已经偏离原包时，`--source-commit` 选择已集成正式观察器源码的完整提交。先执行 `check-platform-baseline --source-commit <该提交 SHA>`，在不连接数据库的情况下编译并装配原读口；成功结果的 `observer.database` 仍为 `not_checked`。该提交的公共合同和依赖锁须与原包配套，不能把旧源码树直接配上新 Guard 引用。采集使用同一参数，在内存中编译普通宿主读取器，核同旧锁绑定的原 Prisma 字节、现有固定 Core、依赖锁和两个所选 Client。固定目录只枚举所选归档与本次编译产物，不合并活动文件。这个路径不重建旧工作区的 `dist`、Client、锁或包。只有编译产物及实际安装目录仍与原包相符的旧宿主才可省略此参数。

已有本地固定观察器 Git tree 时，可在旧锁的 `check-platform-baseline` 或 `capture-platform-baseline` 使用 `--observer-tree <完整 tree SHA>`。两入口均与 `--source-commit` 二选一，仍核原包、原 Prisma、依赖锁和所选 Client；预检只编译并装配读取器，不连接现库。工厂必须实际返回可调用的原读口，不能以出口存在或模块加载成功代替装配。采集结果单列 `observerTree`，该 tree 不具有发行提交身份，不能作为普通前进或 v3 候选的 `--source-commit`。旧库已完成的采集无需因补齐此入口重新执行。

如果工作区中的已装 Core 字节已变化，上述检查、从固定源码采集、普通候选准备及回退核对优先读取原开发收据已登记的全部 TGZ；索引须绑定当前原锁及相同的 Core 顺序。也可显式传入与旧锁完全一致的原 TGZ：每个 Core 使用一次 `--previous-core-archive '<Core ID>=<绝对 TGZ 路径>'`，可以同时提供 Rental、CRM 与多式联运；旧用法 `--previous-rental-package <绝对 TGZ 路径>` 等价于选择 Rental。未显式提供且原收据未登记归档的 Core，继续从当前工作区按原 pin 复算；已登记归档缺失时不会改用当前源码。各入口仍核完整归档摘要、文件集合及原清单，保留当前工作区文件。旧收据不补写新字段或按同版本源码重造旧包。找不到匹配的原包时，准备停止；同版本、相同清单或相同 SQL 不足以还原包身份。

准备时显式提供且核验通过的各 Core 原 TGZ，会原样登记到新候选的归档索引并由上下文固定。普通底座后继、Rental 前进和 v3 准备继续保留这些已登记的原 TGZ。Rental 自身前进时仅用原打包器本次产物替换它的登记。准备与回读均核完整 SHA-256、锁内 pin 及展开文件逐字节一致，错配、重复登记或已登记文件缺失均拒绝。没有登记 TGZ 的旧普通候选仍可按其完整展开包核对。从固定普通候选制备后继时，可恢复其未登记的 TGZ。恢复出的完整压缩字节必须匹配原锁摘要，只写入新候选。

普通及 v3 的准备和 `check`，以及 v3 的 `migration-plan`，均按锁顺序返回 `coreArchives`，逐项给出 Core 身份、版本、完整包摘要，以及已核 TGZ 的 `reference` 和绝对 `file`。`check` 将这些已核材料连同 `lockSha256`、`contextSha256` 和原账摘要输出为 JSON；`status: materials-verified` 只确认材料，`database` 与 `listening` 保持 `not_checked`。旧候选从未登记原 TGZ 时，后两项为 `null`；不表示已保存可供恢复的原归档。已登记 TGZ 缺失或不匹配会直接失败，不能降为 `null`。这些材料结果不确认服务或数据库已就绪。

普通和 v3 发布器在写入上下文后，复用启动器的完整材料核对，重读全部已登记文件、完整 Core、Web、目录及工作区链接，再核实际运行解析、依赖锁与本次上下文身份。三个准备入口向同一发布器提供原锁、已核前任及采集文件的复核函数，发布开始和结束均重读这些输入；缺少复核函数时在写入前拒绝。发布阶段只做只读回读，不建立文件监控或启动进程；出现缺件、额外目录或替换时进入原失败清理，不输出准备成功。运行监督器仍使用同一核对器监控后续变化。发布器、普通准备器和完整材料核对器须成组更新。

候选核对器在异步读取、启动配置检查或显式数据库观察结束后，重新核上下文内全部文件、各 Core 完整 pin、原迁移目录、外部依赖身份及实际解析；选了 Web 才复核其固定源码和链接。输出的 SQL、schema、Client 或归档在核对期间变化就失败，额外迁移目录同样拒绝。带原采集文件的 `migration-plan` 另核采集文件字节未变，不把旧采集当作当前数据库状态。普通后继准备、重采与恢复在前后边界复用本进程原核对器签发的完整材料复核闭包；该闭包只在内存，不写入 JSON、不补锁或回执。候选核对器和普通准备／恢复脚本须成组更新，不能仅用锁与上下文的摘要核对替代完整材料复核。

新 v3 和新装 AI 开发候选在发布材料前，通过[原 HTTP 装配预检](../../scripts/rental-ai-http.cjs)读取本次编译的 `ai-http-policy.js`，执行原处理器审定，并构造启动时实际使用的 AI、停新、任务历史、原收据与平台管理选择器；缺模块、选择器、清单没有真实路由或仍有 `pending` 时直接拒绝。路由集合沿原 AI 选择器取得，包含继承到员工上传模块的检查证据处理器。v3 的构建记录 `aiHttpPolicy` 固定该模块字节、实际 Controller 顺序、路由数、路由元数据及上述选择结果的摘要，以及原检查操作选择。`check` 和 `check-startup` 从同一候选解析模块并重算，已有记录不一致即拒绝，输出 `httpPolicy.state: handlers_reviewed`；此状态只证明处理器已审定，不证明数据库、权限、模型或业务执行就绪。历史 v3 未记录该字段时只核实际固定模块，`buildReceipt: not_recorded`，不补写旧候选或伪造记录。普通无 AI 候选不加载该图；`migration-plan`、显式 `activation-db-status` 及单独材料核验保留 `httpPolicy.state: not_checked`，不让 HTTP 装配故障阻断原数据诊断。恢复检查仍将当前运行文件与现库分别标为未核。该辅助模块同时进入原制备输入和运行工具监控，不能只更新核对器而遗漏其源码。

新 v3 的数据核对复用[固定数据选择读口](../rental-api/src/ai-activation-materials.ts)和[多 Core 选择](src/rental-collaboration-selection.ts)，不通过 AI 或协作 HTTP 根模块装配。普通[基线入口](src/rental-collaboration-baseline.ts)也消费同一 Core 选择。实际启动仍从原公开出口复用这些函数；不另建数据计划、Client 或身份。制备时要求两份所选数据叶都有同次编译产物，核对器再从候选读取；`dataSelection` 输出实际模块来源。历史 v3 缺少这些独立叶时保留其原冻结入口，不能据此宣称具有新隔离边界。固定锁、完整材料、Client、原账与物理核验保持；缺包或材料漂移仍拒绝，独立读口不免除数据门禁。集成这项时须把两个新源码纳入同一固定来源，不能只投影启动文件的转导出。

单 Rental 与各协作组合也共用原规则／日历、开业提案和登记审计接线。所选宿主在原 Auth／Task／来源读口中保留真实 Guard ALS，独立旧宿主保持原隔离；原关联请求及 R1 准备的事务、操作号和 unknown 不改变。租户登记／通知草稿 controller 从原 Runtime 装配，同实例观察回调通过 `AI_NATIVE_ENTRY_OBSERVATION` 在当前 Auth／Tenant／Core 短事务中追加原审计；缺回调不回退到直接数据库追加，明确失权不被审计失败改成临时不可用。原通知保存及保存收据仍由业务事务负责，不外发通知；拒绝和回执丢失都不证明业务回滚或允许重发。具体原源码和限制见 [Rental 宿主说明](../rental-api/README.md#已有标准多-core-安装启用公共-ai)。完整制备仍须通过实际 HTTP 处理器审定、数据与版本门禁，不能以这些接点存在确认运行就绪。

新普通与 v3 候选还在同一内存编译器中，以所选 Web 的原完整 tsconfig 做无输出类型核对。Web 源码先进入固定目录视图，合同声明来自当次底座编译及固定 Core，Client 使用同次实际选择；缺声明不能借活动 `dist` 或未选 Core 补齐。编译失败不发布候选。构建记录的 `web.types` 固定原配置、输入集合摘要、根／来源数和零诊断／零磁盘输出；`check` 与 `check-startup` 的 `webTypes` 为 `recorded`，表示记录了当次检查，当前文件仍须通过完整材料核验。历史候选缺记录为 `not_recorded`，不补写；API-only 为 `not_checked`，不要求未选 Web。此项不构建前端发行物，也不证明页面、数据、模型或业务已经运行。

已有固定候选可单独复验同一个 Web 类型门禁，不需要重制候选、读取环境或启动 API/Vite：

```powershell
node --no-compilation-cache --max-old-space-size=8192 scripts/dev-workspace.cjs check-web-types --directory '<固定候选绝对目录>' `
  --deps '<受管 node_modules 绝对目录>' --lock-sha256 '<候选锁完整 SHA256>' `
  --context-sha256 '<候选上下文完整 SHA256>'
```

该入口先核候选内登记的材料、全部 Core 完整 pin、Web 选择、两个真实 Client 和编译器，再以这些字节执行原完整 tsconfig。构建记录须对应实际普通或 v3 安装模式；历史普通 `build-1` 与全量归档的 `build-2` 均保留原格式，未知或错配格式直接拒绝。受管依赖的外部包身份须与候选 npm 锁相同，工作区版本从候选读取。检查后重读候选材料与依赖锁；有原 `web.types` 时必须匹配真实计算结果，缺记录则返回 `buildRecord: not_recorded`，不补写任何候选文件。`web-types-verified` 只表示本次无输出类型检查通过，数据库与监听均为 `not_checked`；完整归档、迁移、HTTP 装配和实际启动继续使用各自原入口核验。

单 Rental 和协作 API 的直接启动及后续运行观察，还按原上下文逐字节核运行材料，包括 API、AI Runtime 和两个 Client；相同解析路径或版本不能替代此检查。原归档索引须同时登记完整底座、全部 Core 和公共 AI 包，各份 TGZ 均核原摘要；只将同一轮真正核过的归档从运行文件读取集合中排除，其他同后缀材料仍须核上下文。环境、私有资料和安装缓存不能列作候选材料。运行文件缺失或变化时不确认运行身份；完整包和物理计划仍可核定时，安装观察保留独立数据库结论，不将两者合并为就绪。

[直接启动的运行来源核验](../rental-api/src/ai-activation-runtime-evidence.ts)在首次启动与每次后续运行观察中，都重读完整原 Core TGZ、公共 AI TGZ 及其固定索引。归档缺失或摘要不符时不再确认运行材料；原账与物理观察仍可独立返回其结果。不能用展开包未变、首次启动通过或旧进程仍在运行，替代当前恢复归档的核验。

新候选最后写入 `rental-host.context.json`，同步文件后回读同一文件身份及完整字节，并再次核当前 npm 依赖锁相容，才返回准备摘要。上下文写入或回读失败仍按原候选清理路径退出；被其他写入者接手的文件保留并报错，不能报告 `prepared`。这一发布核对不修改已存在的候选。

普通候选的 `check`／启动预检按正式锁逐项核对实际部署目录、MySQL 迁移执行器和全部原 SQL 摘要，再与同次上下文比对。普通前进与普通／v3 恢复沿同一目录读口核原账和增量；缺文件、额外文件或空目录、链接均拒绝。该核对只读取材料，不补写旧候选，也不表示现库迁移状态已经检查。

原可变源码准备在替换前拒绝额外迁移目录，发布完成前按原工厂输出核对整个实际目录。`migration-status`／显式 `migrate` 在执行 Prisma 前后也核同一准备目录、原锁／收据及所选 Client schema。准备材料在命令期间变化即以失败退出；这不表示已执行的 SQL 被回滚，须先沿原账与结构核明状态。入口不自动重试或准备新材料，迁移仍由安装负责人另行授权。

普通底座前进、Rental 前进与 v3 准备均沿前任锁的完整 Core 顺序生成新锁和归档登记，不把 Rental 自动移到首位。宿主把该顺序传给原 `createRentalDeploymentFiles` 的 `coreOrder`；运行时的数据观察、服务注册和权限清单也沿同一锁排列，绑定仍使用每个 Core 的唯一实例。缺项、重复或未知 Core 直接拒绝。未传顺序的原新装调用继续使用 Rental 在前、额外 Core 按显式选择排列的默认行为。

新普通候选使用 `rental-host-baseline-build-2` 构建记录，逐项保存并核对全部 Core TGZ 的路径与完整摘要，顺序和锁一致。首个旧开发锁转换也保全全部原包：缺少已保存 TGZ 时，只能从已通过完整 pin 核验的展开字节恢复，且恢复后的完整摘要必须等于原 pin。不能恢复就拒绝发布，不改 pin 或省略该 Core。隔离 v3 schema 与完整 v3 准备先核直接普通前任的同次构建记录；新格式的任何 Core TGZ 缺失均拒绝，不从展开包补齐。旧 `rental-host-baseline-build-1` 候选继续按原归档范围核验，缺少的 TGZ 仍返回空值；不回填旧索引、上下文或构建记录。准备器、检查器与恢复入口须一起更新，旧检查器不能消费新格式。

该命令复用正式底座源码导出和升级预检，要求公共数据计划、组合 schema、历史迁移和全部 Core pin 保持原值，并使用绑定旧 v1 锁 SHA-256 的原采集文件。首个普通候选只前进底座版本：固定提交的根 `package.json` 与 `package-lock.json` 的 `version` 和 `packages[""].version` 必须一致，新版本须在所有已装 Core 的兼容区间内。其 npm 锁仍须配对各原 Core；Rental 要前进时使用下一阶段的固定提交。输出 `output/development/platform-baseline-local-v1/`，包含新普通锁、固定普通宿主及 Web 源码、完整归档及登记、原锁和 `rental-host.deployment-provenance.json`。状态为 `pending`，新增迁移为零。安装负责人先核同一安装的原账、实际物理结构及可用回退材料，再沿 `node scripts/dev-workspace.cjs start --platform-baseline local-v1` 验证新普通宿主。实际采用后重新采集原账与物理基线。若 Rental 原包已有标准入口，可以直接使用该普通 v1 锁准备 v3。

已经采用固定普通候选后，仍用 `prepare-platform-baseline` 前进底座，显式增加 `--platform-baseline <已采用普通候选>`。材料从该前任的锁、完整归档、全部 Core 和两份 Client 读取，不再依赖旧可变开发目录；不能同时指定 `--previous-core-archive` 或 `--previous-rental-package`。前任先通过完整 API/Web 核对，采集基线须绑定它的锁且保留原账身份。固定提交中的底座版本仍须严格前进，原公共 Prisma 全部字节、组合 schema、SQL 和其他 Core pin 保持不变，外部 npm 依赖闭包也须与原安装相容。后继记录 `previousContextSha256`，支持下述同一普通回退入口；已登记的全部 Core 原 TGZ 随同保留，后续 v3 准备继续核该来源。

```powershell
node --max-old-space-size=8192 scripts/dev-workspace.cjs prepare-platform-baseline --candidate local-platform-next `
  --platform-baseline local-v1 --baseline (Join-Path $PWD 'output/development/ai-baseline-local-adopted.json') `
  --source-commit '<保留原数据和 Core 的底座前进版本完整 SHA>'
node scripts/dev-workspace.cjs check --platform-baseline local-platform-next
```

这一路也可从已采用的 Rental 前进候选继续；使用其名称、锁绑定的重新采集文件和准确 npm 工作区版本。准备仅产生 `pending` 候选，不切换现有进程或改写原账。需要改变 schema、迁移或当前外部依赖安装时明确拒绝，改走各自原升级步骤。

若原 Rental 缺 `entries.ai`，从已采用的普通候选单独准备同源的前进版本。先确认该普通前任的完整底座归档已提供 `@rental-os/platform-contracts/ai-task-plan` 的正式类型、运行出口及原计划成果合同。缺少合同须先沿普通底座前进入口准备并采用兼容底座。所选 Git 提交中，Rental 的 `package.json`、`src/core-identity.ts` 的 `RENTAL_CORE_VERSION` 及根 npm 锁的工作区版本须一致。各工作区的 Rental 固定版本和链接须指向该新版本。编译前拒绝改写、删减或追加 Rental 原 SQL，也要求 Rental 原 schema 和迁移锁字节保持不变。仍使用原组合 schema 和两个 Client。

```powershell
node --max-old-space-size=8192 scripts/dev-workspace.cjs prepare-rental-baseline --candidate local-rental `
  --platform-baseline local-v1 --baseline (Join-Path $PWD 'output/development/ai-baseline-local-adopted.json') `
  --source-commit '<Rental 前进版本的 Zelo 完整源码 SHA>'
node scripts/dev-workspace.cjs check --platform-baseline local-rental
```

准备器按原打包工厂生成实际含 `dist/ai.js` 出口的完整标准 Rental 包，并由原 Core 升级预检核同底座、CRM、多式联运等其余 pin、原 schema、SQL 与历史账。输出仍是无 AI、零新增迁移的普通候选。新 Rental 的原 TGZ 保存在候选的归档目录，准备结果返回 `rentalArchive`、`rentalArchiveReference` 和 `rentalSha256`。普通 `check` 核归档登记和摘要；随后准备 v3 的隔离 schema 或完整候选时，还核该归档和已采用的 Rental 工作区一致。按普通入口验证并采用 `local-rental` 后，用新锁摘要重新采集，再以该候选内 `apps/rental-api/prisma-deployment/core.deployment.lock.json` 作为 v3 的 `--previous-lock`。如果目标变更数据，另走原迁移升级流程。

**普通宿主回退核对。** 准备成功后、切换前，留存控制台返回的 `lockSha256`、`contextSha256`、`previousContextSha256`（从固定普通前任制备时）和准备时使用的原采集文件。下述命令只读核对两组普通候选的前后台、直接前任关系、原 schema、SQL 和完整历史账。它返回所核前任的 `coreArchives`、`checkStartupArgs` 和 `startArgs`，由安装负责人确认现库仍兼容后核启动配置，再停止当前 API/Web、成对切回、重查登录及业务入口。命令不会停服务、检查现库或作迁移回退。

新格式的普通候选在完整 `check-recovery` 中也须通过全部 Core TGZ 核验。`--previous-runtime-only` 保留后继运行材料损坏时的恢复路径：核后继固定锁、构建记录和归档声明，但只验证直接前任的实际运行材料与归档，不为后继 TGZ 或现库就绪出具证明。

```powershell
node scripts/rental-platform-baseline.cjs check-recovery --candidate local-rental `
  --lock-sha256 '<local-rental 准备结果的 lockSha256>' --context-sha256 '<其 contextSha256>' `
  --baseline (Join-Path $PWD 'output/development/ai-baseline-local-adopted.json') `
  --previous-candidate local-v1 --previous-context-sha256 '<local-rental 准备结果的 previousContextSha256>'
```

如果后继普通候选的 API 或 Web 文件已损坏，但其固定锁、上下文、准备记录及原数据目录全部保留，可在上面命令加 `--previous-runtime-only`。此时核对直接前任的完整前后台，以及两组候选的原账、schema 和全部 SQL；后继的运行材料标为 `currentRuntime: not-checked`。锁、收据或原数据材料有缺件或错配时仍拒绝给出回退入口。只有安装负责人确认现库仍可由前任读取后，才能执行返回的启动命令。

普通 `--previous-runtime-only` 与 v3 恢复共用固定宿主选择核对：当前上下文的 API 入口、完整 Core pin／顺序、两份 Client 目录及构建记录必须与所选完整锁一致。只跳过损坏运行文件的实际读取，不跳过这些固定声明；正确的前任不能为错宿主或缺失 Client 声明背书。该核对仍不确认后继运行或现库兼容。

普通底座前进、Rental 前进和 v3 准备在编译后、发布候选前重新核原采集文件摘要；准备期间替换采集文件会拒绝发布。普通与 v3 恢复在返回入口前再次核对本次实际读取的准备／构建记录、schema、SQL 及归档，并核原采集文件摘要未变。跳过后继运行材料的模式只复核用于恢复证明的材料，保留 `currentRuntime` 和 `database` 的未检查状态。采集文件未变也只证明所选固定证据，实际现库兼容仍须由安装负责人另行确认。

从首个普通候选回到旧开发现场时，选择 `local-v1`、其锁与上下文摘要、原 `local-before` 采集文件，省略 `--previous-candidate` 和 `--previous-context-sha256`；需要核原 Core TGZ 时传入各 `--previous-core-archive`。这一路只验证旧锁、原运行收据、完整 Core 和原数据材料，返回 `separate-paired-runtime-required`。切换前必须另外保留并实证旧 API/Web 的可重启组合。默认 `npm run dev` 会从当前源码重建，不能用它重放旧锁或替代回退材料。已经应用 v3 增量时不能用普通回退核对替代数据库兼容与已批准的恢复流程。

公共 AI 开发候选沿[原开发入口](../../scripts/dev-workspace.cjs)和[存量准备器](../rental-api/src/ai-activation-deployment.ts)生成。先准备真实输入：

- 当前安装的完整 v1 锁以及全部原 Core 的完整包和 TGZ。传入已采用普通候选内的 v1 锁时，准备从该候选核底座归档及原 Core。链外标准安装准备 v3 时，以 `--previous-core-archive '<Core ID>=<绝对 TGZ 路径>'` 逐个提供原 TGZ。底座归档可以从原锁记录的本地 Git 固定源码取得，也可用 `--platform-archive` 指定。底座须提供 `@rental-os/core-contracts/capability-activation` 与 `@rental-os/platform-core-host/core-package-deployment` 的 v3 观察出口。
- 采集文件保留[普通协作宿主的基线入口](src/rental-collaboration-baseline.ts)返回的 `{ originalMigrations, observed }`。单 Rental 用 `@rental-os/rental-api/activation-baseline` 的 `createRentalActivationBaseline(currentLock)`，协作宿主用 `createRentalCrmActivationBaseline(currentLock)`。读取器由安装负责人传入同一只读 `RepeatableRead` 事务。链外固定的标准安装仍可导入这些读取器产生的原 JSON。准备时复核基线对应的原包与完整历史。
- 同仓从实际运行根维护 npm 锁，并保留每个已装 Core 的工作区声明和锁内链接，包括已选的多式联运。`@rental-os/public-ai-data` 的开发依赖用 `file:../../packages/ai-native-data`，其 peer 版本须与 `packages/ai-native-data` 的 SDK 版本一致，根锁和实际安装都须把该别名链接到同一个工作区。合并 SDK 更新时保留原 Core 的锁项，不能用缺少已装 Core 的根锁替换当前组合。
- 本仓固定源码提交和按其根 npm 锁已安装的依赖。编译使用固定底座归档，公共 AI 数据、Rental 扩展和协作后端来自所选提交。公共 Client 沿已采用普通候选或本工作区的 `apps/platform-api/generated/client`。下方第一条命令在隔离目录输出 `schema.prisma` 和 `activation-client-source.json`，后者固定原 v1 锁、底座、全部 Core、源码提交、npm 锁和 schema 的身份。若从已采用普通候选制备，还会核外部依赖相容并固定其 `previousContextSha256`；即使 schema 相同，也不能使用另一普通候选的隔离输入。它使用与完整准备相同的 `--previous-lock`、`--source-commit` 和可选归档参数。随后沿已批准的原 Prisma 生成入口制备该隔离目录的 Client。`--rental-client` 指向同一隔离目录的 `generated/client/index.d.ts`；原输入记录、schema、生成的运行文件和本机引擎均须保留到候选发布。不要使用普通宿主的 Client 目录。如果输入变化或缺少记录，用新名称重新准备隔离 schema 和 Client。成功发布并回读候选后，隔离输入由创建者清理，候选继续使用自身固化的运行材料。

```powershell
$previousLock = '<原 v1 锁绝对路径>'
$sourceCommit = '<完整源码 SHA>'
node scripts/prepare-selected-prisma-schema.cjs --mode rental-ai-public --candidate-client local-v3 `
  --previous-lock $previousLock --source-commit $sourceCommit
# 经授权使用上一步返回的 schema 生成 Client 后，再准备完整候选。
node --max-old-space-size=8192 scripts/dev-workspace.cjs prepare --ai public --candidate local-v3 `
  --previous-lock $previousLock --baseline '<原账和物理基线 JSON 绝对路径>' `
  --rental-client '<所选 Client 的 index.d.ts 绝对路径>' --source-commit $sourceCommit
node scripts/dev-workspace.cjs check --ai public --candidate local-v3
node scripts/dev-workspace.cjs migration-plan --ai public --candidate local-v3
```

从固定普通候选制备时，先核其整个 API/Web，确认两者可复用完全相同的外部依赖锁，且从前任读取的 Client 文件与其固定上下文一致。前任上下文摘要记为 `previousContextSha256`；锁摘要相同也不能另换前任。两份候选仍使用各自锁定的工作区包。共享外部依赖如需变更，应先保全并验证原配套依赖的恢复路径，再规划切换。

`prepare` 在编译前先核两个 Client 的实际 schema，完整启用准备器还须复算出与隔离准备相同的 schema。准备和复验都静态读取两个 Prisma 运行入口，要求入口真正交给 Client 的内嵌 schema 与同目录 `schema.prisma` 逐字节一致。通过后在 `output/development/public-ai-local-v3/` 发布一份新候选。候选包含原 v1 锁、完整 v3 锁、原迁移和新增 SQL、公共 AI 数据包、固定 Core、两个 Client、固定 Web 源码、运行依赖闭包，以及完整底座和全部原 Core TGZ 的归档登记。`rental-host.context.json` 与 `rental-host.deployment-provenance.json` 按实际材料生成。`rental-host.build-provenance.json` 保存已核对的隔离输入记录、构建输入和待应用目录。`check` 用候选自身材料复核该记录，并核 Core 配对、Web 入口、公共界面和实际模块解析。共用安装中的外部包须核同原锁指定的版本、来源、完整性及依赖声明。结果仍为 `deployment: pending`。准备和检查均不生成 Client、安装依赖或办理数据库操作。

同一索引还登记当次公共 AI 数据打包器返回的 TGZ。候选检查复核其完整摘要，并与 `public-ai-data/` 对照实际文件；直接启动也复核归档索引和 TGZ 的摘要。

原准备读取器同时返回其实际核过的完整运行上下文摘要，供候选核对器及直接 v3 启动消费。即使原锁和准备清单摘要相同，来自另一份上下文的准备证据仍拒绝；该内部摘要不写入公共安装响应、部署锁或迁移账。

如果现场需要使用标准对话，迁移前由安装负责人运行显式启动预检：

```powershell
node scripts/dev-workspace.cjs check-startup --ai public --candidate local-v3 --standard-conversations required
```

它沿 `start` 的同一开发配置入口，核候选实际锁、API 启动参数、所选原模板及 Runtime 发布配置。启用标准对话时，实际 Rental `/ai` 出口须与固定清单的入口为同一文件，选中模板的正式贡献须登记同次底座的原计划成果合同。预检只列出已核模板 ID；显式配置模型选择上限时，另以 `standardConversationModelChoices` 列出对应模板 ID 与 `organization_only`，不输出发布配置或模型引用。该记录只确认配置保留；实际目录的 `choicePolicy` 仍由原获权读口按当前企业模式产生。所选完整底座缺少对应正式目录合同会拒绝，不从活动工作区补声明。固定候选的启动和只读安装观察使用两个 Client 各自生成的 native library 引擎，拒绝 `PRISMA_QUERY_ENGINE_LIBRARY` 和 `PRISMA_QUERY_ENGINE_BINARY` 的路径覆盖。`PRISMA_CLIENT_ENGINE_TYPE` 可不设置，设置时须为 `library`。省略 `--standard-conversations required` 时允许未选择模板，并报告 `not_selected`。预检不连接数据库、不启动 API 或 Web，也不调用模型。`database` 和 `listening` 仍为 `not_checked`，部署仍为 `pending`。原 `check` 不主动加载开发环境文件。实际 v3 启动须收到同一锁、上下文和端口的监听回执以及 `graceful-v1` 协议，才会继续启动配对 Web。

预检还从候选的原标准模板准备工厂生成 `standardConversationExpectation`，只包含模板的准确版本、原摘要及发布快照摘要，表示本次启动的预期装配。新 API 在监听后，从唯一 Rental 宿主实例的真实 AI 绑定与已登记贡献报告 `standardConversations`，并核全部 Core 的原顺序；单 Rental 和无 CRM 的协作组合使用同一取证接点。监督器核完全相同的模板与发布快照，再复检同一启动配置，随后才启动配对 Web。标准模板已选择但候选缺实际回执、丢失某模板、使用不同模型政策身份或发布快照时，沿原失败清理结束本次配对，不自动换候选或重发业务。旧普通及未选模板的候选仍可沿原监听协议使用，缺少新字段时不宣称模板已装配。这条同锁 IPC 证明不等于当前企业授权、模型、预算或业务就绪。

完成另行批准的迁移后，可用 `node scripts/dev-workspace.cjs start --ai public --candidate local-v3`。也可用 `api` 或 `admin` 只启动对应进程。原锁选择单 Rental 时使用 Rental API 和后台，选择 Rental 加 CRM／多式联运时使用同一协作 API 和后台，保留全部所选 Core。API 消费候选的 v3 锁。Vite 从同一候选目录启动，核固定 Web 源码、公共后台和 Core 包，对照候选的原 v1 锁。锁、数据包和 Client 的环境参数如已设置，须与候选路径相同。默认使用候选的本地归档登记。也可同时指定 `CORE_PACKAGE_STORAGE_ROOT` 和 `CORE_PLATFORM_PACKAGE_REFERENCE` 继续使用原受管存储，所登记底座须和候选 pin 完全一致。更换固定源码时须准备新候选，再排空现用候选并切换。普通开发继续使用原 `dev:prepare`、`dev`、`dev:api`、`dev:admin` 和原热更新流程。

固定候选的 `start` 和 `api` 会重新核验本次实际启动配置。后台核实际选中的入口和各 Core 的正式后台出口，浏览器只走同源 `/api`，代理指向本次 API 的回环地址与端口。固定候选的 `VITE_API_BASE_URL` 若已设置，须为 `/api`。现场必须有标准对话时，在公共 AI 启动命令上也加 `--standard-conversations required`，避免预检后配置变化导致以空模板启动。`start` 在启动 Vite 前等待本次 API 发回监听端口和已读取锁的摘要；`api` 也等待该回执。随后通过[固定 Web 启动接点](../../scripts/development-candidate-web.cjs)加载原 Vite 配置，仍使用 `runner` 和所选模式；Vite 本进程在实际绑定所选回环端口、复核同锁上下文及实际 `/api` 代理后才发回 Web 监听回执。监督器收取同一锁、上下文和端口的回执，再复核材料，不靠终端的 ready 文案或旧端口响应确认本次 Web。锁变化、回执不匹配、子进程退出或等待超时时，命令退出并结束本次启动的进程。单独运行 `admin` 只启动并确认本次后台，需要同一候选的 API 已启动；它不确认外部已运行的 API。监听回执只确认本进程已绑定端口，不代表页面转换、登录、权限、数据或模型就绪。

监督器在预检前固定部署锁与运行上下文摘要，预检后和 API 监听后复核同一字节，再放行本次 Web。配套新候选的关闭通道、监听及关闭回执另带 `contextSha256`；API 在读取原锁、确认关闭通道和回报监听时复核它，已协商后缺失或不匹配的回执均拒绝。监听确认后的同类回执仍核原锁、上下文、端口和已协商协议；错误回执会标记失败并结束配对，即使关闭已开始，也不能被后继正确回执或正常信号覆盖。这样不能在同锁下换一份 Client／运行清单／Web 来源上下文继续启动。旧候选仍接受原同锁协议，并明确输出“API 未提供上下文回执”；只有监督器的前后材料检查通过，不表示旧 API 执行了新检查。新入口必须由固定源码重新制备，已有候选保持原样。

同次固定启动还通过[运行材料监控](../../scripts/development-candidate-integrity.cjs)固定原监督器、候选核对器、Web 启动接点及其直接 CJS 工具。预检和监听前后复核工具字节，运行期间监控它们的目录；工具被替换、缺失或监控失效时停止本次 API/Web，不让二次预检或 Web 子进程加载另一版工具继续配对。修改完成后重新进入原启动入口。此处只核运行工具，不把活动工作区的版本或整份根 npm 锁要求成候选的固定源码；外部依赖身份仍沿原锁核验。

新普通前进和 v3 制备还会在读取前任之前固定本进程的制备工具，包括原构建器、固定源码读取器、内存构建、原包保全及发布器。编译、归档和发布前后复核同一字节；变化时停止发布，不能将前半段旧工具与后半段新工具合成一个候选。构建记录的 `preparationTools` 列出实际工具文件摘要、普通／标准 Rental／公共 AI 选择及文件集合摘要。新装 `package-rental-host.cjs --development` 也使用同一捕获器，在工作区准备、编译及运行包归档前后复核，并把实际记录写入原构建来源；已有发行重放不增加该字段或改变原归档。`check`、`check-startup` 和材料诊断核记录结构、集合摘要与入口选择，输出 `recorded`；历史候选没有记录时为 `not_recorded`，不补写。只核前任的普通／v3 恢复入口也核后继已记录的工具结构、集合摘要和实际选择，不能借跳过损坏的 API/Web 放过错配记录。该字段记录制备进程当时的工具，不能当作固定业务源码、Core TGZ、签名或运行就绪；之后修正核对器也不要求当前工具与历史制备工具相同。当前启动工具仍由上一段的独立监控核验。

完整预检后，[候选材料监控](../../scripts/development-candidate-integrity.cjs)固定本次 API、两个 Client、完整 Core 文件、目录及已选工作区链接。API 监听后再用同一启动配置和标准模板要求复检实际材料，随后才启动 Web；运行期间材料漂移或监控失败会沿原关闭通道结束本次配对进程。`api` 只核已选 API 材料，不读取或要求未选 Web；`start` 和 `admin` 同时固定完整 Web 材料。`node_modules` 中的 Vite 缓存不进入文件摘要，已选工作区链接仍核原目标；外部依赖继续由原候选核对器核实际锁与解析。停止进程不表示原业务已回滚，也不授权重发未知操作。

API 与 Web 的监听回执都只确认当时的实际监听。配套新 API 继续观察原 HTTP 服务器；双方监听器错误或意外关闭时，分别发送 `zelo-candidate-api-listener-failed` 或 `zelo-candidate-web-listener-failed` 同锁故障通知，沿原生命周期停新、排空并以失败退出。监督器收到后结束配对进程，不等故障方排空完成才停止另一侧；最终仍须另核原关闭回执与实际退出，不把通知当成已排空。正常停止不误报监听关闭；完整 API 排空回执还要求原应用的服务器确已停止监听。进程仍存活或原 `app.close()` 单独返回不能代替这一检查。

API 和 Web 的监听等待分别从各自子进程创建后开始，默认各 45 秒。API 包含模块加载、完整 Core 包核验、Nest 装配和原初始化；Web 包含原 Vite 配置加载、服务创建及实际监听。固定候选冷启动诊断可在本次 `start`、`api` 或 `admin` 命令加 `--startup-timeout-ms 120000`；只接受 45000～180000 的整数毫秒，分别限制本次所启动进程的等待，仍须收到同锁、同端口的实际 IPC 回执，成功时报告等待耗时，不自动重试。若 API 日志停在 `RentalDatabaseModule`／`ConfigModule dependencies initialized` 且尚无 `RentalAssemblyModule` 完成，先定位同步固定包核验与应用装配；这些模块日志只证明 provider 已构造，数据库显式连接及原账／权限初始化由后续生命周期承担。已出现完整路由映射而未监听时，再核原初始化与监听阶段。延长等待不能证明冷启动根因或代替数据门禁。

新固定候选在初始化前通过 `zelo-candidate-api-control` 确认同锁、所选端口的 `graceful-v1` 关闭通道，启动器据此也能在尚未监听时请求排空。该消息不启动 Web、不改变监听期限；旧版在监听回执中协商该协议的候选继续兼容。成对退出先通知 API，同一生命周期立即停止准入与后续权限预热、作业启动，等待已经进入的初始化／监听步骤返回，再执行原 `app.close()`，核入口、在途请求、作业和数据库的唯一生命周期、关闭回执及实际进程退出。终端信号和监督器失联也进入同一关闭流程；停止准入或后续排空失败都不能报告完整清理，启动失败即使清理完成仍以失败退出。30 秒内未能完成则结束本次子进程并以失败退出，明确报告排空未确认。旧候选没有该协议时仍使用原进程信号路径，并明确告知无法确认排空；不修改或补写旧候选。监听前超时也不证明初始化或排空已完成。上述关闭均不能作为业务回滚、原操作未执行或可自动重发的依据。

固定 Web 接点也通过自己的 `graceful-v1` 通道处理停止、终端信号和监督器失联。先停止后续启动，等待已进入的创建／监听返回，再调用原 Vite `close()` 并核监听已结束，发送同锁关闭回执；监督器另等实际进程退出。配置加载、监听或发送回执失败仍以失败退出，排空缺回执或超时不能报告完成。普通可变源码的 Vite 启动仍沿原 CLI，此接点只用于已完成完整预检的固定候选，不连接业务、迁移或模型。

监听确认后仍持续观察 API／Web 的同锁关闭回执及控制通道。任一组件报告关闭、排空未确认或失联，监督器都结束本次配对，并另等真实退出；完整关闭回执不替代退出码。固定 Web 的 HTTP 监听非预期关闭或报错时也进入同一流程，不因 Vite 的其它资源仍存活而继续显示本次监听可用。关闭期间新出现的失败保留非零退出；一项监控或子进程关闭抛错仍尝试其余清理，不重建、不重启或重发业务。

旧普通候选仅提供监听回执时，监督器在完整复检后可沿原路径显式释放监听通道，该次释放不会触发失联清理；它不具有持续关闭协议，实际退出和未确认排空仍按原规则处理。新协议或其它意外断线不能使用这个兼容例外。

`migration-plan` 输出完整 schema 的路径和摘要、原账数量及摘要、v1 和 v3 锁与上下文摘要、准备清单及 `migration_lock.toml` 摘要，以及新增 SQL 的顺序、路径和摘要。计划、启动和原安装诊断共用实际迁移目录核验，缺文件、目录有额外项或入口为链接时拒绝该准备材料。安装负责人在排空窗口确认备份可恢复，针对同一原 v1 锁重采原账与结构，再运行 `migration-plan --ai public --candidate local-v3 --baseline <重采 JSON 绝对路径>`。命令逐条核重采原账与 v3 锁，并通过原观察合同复验所供物理基线。未传文件时 `baselineCheck` 为 `not_checked`。核对通过后只使用同一候选的完整目录；部署仍为 `pending`，迁移沿原授权办理。

如果服务尚未启动或启动失败，安装负责人可通过 `ZELO_ACTIVATION_BASELINE_DATABASE_URL` 指定已授权的本机只读账号，直接观察固定 v3 候选对应的数据：

```powershell
node scripts/dev-workspace.cjs activation-db-status --ai public --candidate local-v3 --lock-sha256 '<实际 v3 锁 SHA256>'
```

命令先核候选、锁及本次所选 Client，再在一个只读观察事务内沿原启用观察器核原迁移账和实际结构。与普通 `capture-platform-baseline` 共用的连接入口在构造 Client 前，复用候选解析器核 Prisma 5.22.0 的实际生成入口、内嵌 schema 和本机随包引擎；旧开发和显式标准锁观察也执行同一核验，拒绝调用参数或进程中的引擎路径／模式覆盖。读取结束后复核这三份材料，变化即拒绝发布观察结果。固定候选还复核底座归档、实际准备目录、全部 Core、Client 与 npm 模块解析。原账和结构均验明时 `database.state` 为 `verified`，其余数据库结果退出 `1` 并提供原观察原因和各组成部分的检查状态。候选仍为 `pending`，初始化、登录与权限仍须由实际宿主验证。此命令不启动服务，也不执行迁移或回退。

连接和观察异常另报告脱敏阶段：`client_load`、`read_only_session`、`observation`、`material_recheck` 或 `disconnect`。稳定原因区分连接权限／不可用、连接等待超时、只读会话未核定／变化和 Client 材料变化；Prisma `P2028` 只表示事务不可用，不据此推断一定超时、回滚或可以重试。`read_only_session` 失败先核本机账号及会话只读条件，`observation` 失败沿原账与物理读口定位，`material_recheck` 失败回到固定候选材料检查。原错误只保留在内部 `cause`，命令不打印连接、SQL 或业务正文。观察和断连同时失败时保留原观察阶段，并明确连接关闭未确认；已有读取结果不能作为成功返回。

固定候选启动失败时，先保留原候选及启动参数。`zelo-candidate-api-startup-failed` 会标明实际失败阶段：`configuration`、`lock`、`materials`、`registration`、`assembly`、`initialization`、`listen` 或 `receipt`。配置或材料失败先复跑 `check-startup`；v3 初始化失败时用 `activation-db-status` 只读核对账和结构，普通候选沿 `capture-platform-baseline --platform-baseline <已采用候选>` 核原账；`listen/port_in_use` 先核端口占用归属。若另报 `zelo-candidate-api-cleanup-failed`，先确认本次启动的进程和原生命周期已退出，再尝试切换。监听回执只在核对 HTTP 服务器实际绑定地址后发送其实际端口。

准备 v3 后、切换前，保存 v3 的 `lockSha256`、`contextSha256`、`previousContextSha256`、`baselineSha256` 与制备时使用的原采集文件。此入口只适用于从固定普通候选制备的 v3。切换前核对一次；需要恢复时也可运行：

```powershell
node scripts/rental-platform-baseline.cjs check-activation-recovery --candidate local-v3 `
  --lock-sha256 '<local-v3 准备结果的 lockSha256>' --context-sha256 '<其 contextSha256>' `
  --baseline '<local-v3 制备时使用的原采集 JSON 绝对路径>' `
  --previous-candidate local-rental --previous-context-sha256 '<local-v3 准备结果的 previousContextSha256>'
```

命令核验普通前任的完整 API/Web、v3 固定的原锁字节、两边的原迁移账和 SQL，以及 v3 准备清单和增量 SQL。v3 声明的宿主入口、全部 Core pin、两个 Client 和 `runtime-source.json` 必须与同一锁及直接前任配对；本宿主只接受已登记的 Rental 后置扩展。它使用普通前任的已核合同复验 v3 的完整底座、全部 Core TGZ 与公共 AI TGZ。Core 归档的展开字节须与普通前任一致，公共 AI 归档须与同次数据包一致。隔离 Client 的来源使用与 schema 准备、候选检查和直接启动相同的记录，核对直接前任上下文、全部 Core、固定源码、npm 锁和完整 schema。它不加载或核定 v3 的 API/Web 与 Client 运行文件，返回 `previous-runtime-verified` 时，`currentRuntime` 和 `database` 仍为 `not-checked`。`preparedAdditions` 是准备时的增量数，不能据此判断现库执行了多少。提供的是制备时的采集文件，不能用它证明切换失败之后的现库状态。

`preparationSha256` 固定本次已核准备清单。`migrationPlan` 提供原 schema、迁移执行器的完整路径、字节数与摘要，以及每条新增 SQL 的原顺序、完整路径、字节数和 `checksum`／`sha256`；这些信息取自原 v3 合同和已经逐字节核验的准备目录。当前运行文件损坏时仍可审阅这份材料。计划不表示迁移已执行，也不授权执行、重发或回退；现库状态仍须沿下述原观察与恢复流程核定。

安装负责人先暂停写入并确认本次增量没有执行，再对同一现库沿 `capture-platform-baseline --platform-baseline <直接普通前任>` 按其锁摘要重新观察并核原账与物理结构。仅在确认现库仍与原锁兼容后，才将锁、Client 和归档配置指回该前任，执行返回的 `checkStartupArgs` 和 `startArgs`。如果增量已启动、执行状态不明，或出现 `ledger_conflict`、`migration_incomplete`、`physical_mismatch`，先沿原收据、实际结构和已批准的备份恢复流程核定。普通观察检查原结构，不能证明某条失败的增量 DDL 未生效；不得据此重发迁移、重新初始化或直接切回。恢复后再核登录、Core 切换与原业务入口。

### 显式服务身份与原事件出站

`composeRentalCrmCollaboration().serviceIntegration` 给出所选 Core 的 `participants.cores`、`participants.operations` 与 `connectors`。`rental/order.settled/v1` 读取原订单完成事件；选择 CRM 时另提供 `crm/service.recorded/v1`，读取原 Activity 及其受权 Rental 来源。未选择 CRM 时不登记该服务、连接器或 OpenAPI。只接受显式选定对象，字段从各 Core 同源 schema 选取；服务主体始终是 `ServicePrincipal`，负责人仅用于当前委托复权。未登记普通订单、客户、Activity 或 Task 写操作，也没有入站写连接器。

选装入口 [rental-external-integrations-main.ts](src/rental-external-integrations-main.ts) 调用 `rentalCrmCollaborationModule(lock, { externalIntegrations: {} })`，将这组 `participants` 传给公共 `createPlatformServiceIdentities`，把 `connectors` 传给 `createPlatformWebhooks`。模块通过Rental的 `additionalHttp(assembly, platform)` 复用唯一公共模块、数据库、原 `PlatformAuthenticationRepository` 与 `SecretBox`；经营模块只创建一份 `PLATFORM_COMMERCE`，服务占用登记沿 `serviceIdentityCommerceAuthority()`。不另建缺extension的身份仓储，不把Rental负责人变成AutomationActor。上述工厂、Guard、模块及OpenAPI分别沿 `@rental-os/platform-server/service-identities`、`/external-webhooks` 正式出口组合。

沿已有 `build:collaboration` 构建后，显式运行 `node apps/crm-api/dist-collaboration/rental-external-integrations-main.js`。进程配置与普通双Core入口相同，须先准备包含公共第19迁移的固定三仓组合和原库账；入口不执行迁移或开户，不自动授予服务配额、创建连接或启用投递。普通 `start:collaboration` 和单CRM构建继续关闭该选装，不新增安装依赖。

同一Webhook实例的 `application.outbound` / `application.retention` 经宿主的可选 `outbound` / `eventRetention` 交给**这个**自动化实例。闭包在接收请求前由唯一Nest provider完成，缺件抛错；既有协作execution/event保留参加者仍登记。`createPlatformDiagnosticsRuntime` 创建一份有界Recorder，自动化与Webhook复用同一实例，采样和worker默认关闭。受信调用方可显式使用 `bootstrapRentalCrmExternalIntegrations({ network, diagnostics })`；`network` 仅接受正式 `StaticIntegrationNetworkPolicy` 的精确独占origin/IP，不能从环境或租户输入取得内网例外。默认仍拒绝私网，未选择联邦登录或任何入站行业写操作。

请求沿原 Rental 身份 middleware、精确分流和生命周期，选装 Guard 只接受所选 Core 实际登记的服务 POST 及原签名接收 GET/POST；错误方法、未登记服务、staff 路径均不借用该入口。服务管理和 Webhook 管理仍走当前人类租户权限，服务凭据不能进入普通人类 API。原 Nest `rawBody:true` 与 Webhook 控制器直接消费原始 Buffer，签名／时效／限流及持久回执仍由公共实现负责。

公开输入是各Core的 `RentalServiceCompletionReadSchema` / `CrmServiceRecordedReadSchema`；正式HTTP路由分别为 `/api/integrations/services/rental/order.settled/v1` 与 `/api/integrations/services/crm/service.recorded/v1`。原服务凭据、租户头、租约和服务范围仍由公共运行器验证。当前合成库定向证据只覆盖Core参加者的当前成员/对象/字段及原事实读取，不包括第19迁移、真实凭据管理或外部Webhook投递。

当前公开接线仍为开发候选；原独占合成库已验证真实双Core原业务、撤权/停用、部分成功和unknown同键恢复。最终纠错/分页/排队换会话页面尚未实页复验；API、内存行为及构建分别留证，不能互相替代。验收组合须列明三个仓库完整固定SHA，无模型调用、外发、发布或生产迁移证据。

## 固定材料与准备

独立 CRM 宿主只接受一个租户范围的 `crm` Core，不接受额外 Core 或未装配的数据能力；多 Core 宿主沿上文的完整选择。独立部署须使用同一组固定材料：公共底座发行 JSON、完整 CRM 标准包、由二者生成的 `core.deployment.lock.json`。实际 npm 解析的 CRM 包须含清单声明的编译入口、后台源码、API 资料和原始迁移，并通过 `requireCorePackagePin` 完整摘要核验；仅有源码、版本号或单独的 `dist` 不足以启动。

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
