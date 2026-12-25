# Core 接入契约

> **强制红线总纲**：新 Core 接入、路由挂载、前端 UI 边界与 Agent 技能暴露的硬性标准及自动化阻断门禁，见 [Core 强制接入规范](CORE_INTEGRATION_STANDARD.md)（执行 `npm run core:gate -- packages/<core> --verify-exports`）。

**首次接入或升级** 先查[公共能力接入与升级规范](#platform-capabilities)，再按[岗位助手登记](../platform-admin/README.md#agent-contributions-v1)选择只读、目标准备或正式会话。

**业务页接入 Agent** 请先阅读[公共后台接入规范 v1](../platform-admin/README.md#business-agent-v1)。标准租户工作台由底座默认提供。Core 在原获权业务组件中通过 `@rental-os/platform-admin/core` 的 `CoreAgentReference` 声明可选的订单、运单或设置项引用。正式对话、工具、审批与结果另按当前业务合同登记。不得复制一套侧栏、模型连接、权限或执行账。

可靠事件与自动化使用窄出口`/events`、`/automation`和`/automation/http`，共用原manifest、对象引用、版本与权限。明确的平台能力来源使用独立`/platform-events`，不构造Core ID或清单，也不取得Core动作权限。[接入和恢复说明](../platform-server/src/modules/automation/README.md)覆盖同事务事实交接、静态动作权威、原结果恢复及下游执行/事件引用保留；目录登记不授业务权限。

每个 Core 在同一准确 manifest 版本下只登记一份完整事件贡献，可在 Core 内聚合各子域声明；`CORE_EVENT_DEFINITION_LIMIT` 为256，按事件类型与版本计数，不能拆成同 Core 多份贡献绕过上限。一次注册最多100个 Core，完整目录最多 `CORE_EVENT_REGISTRY_LIMIT`（10,000）项，维持原总容量边界。重复的 Core／类型／版本、未声明权限或版本不符仍拒绝整次装配。解析按准确三元键索引，返回副本保留原顺序且不泄露可修改的内部目录。该容量只针对静态事件定义，不增加单次投递、Webhook订阅、调度批次、字段或信封大小。

这个包让底座和业务 Core 使用同一份清单、版本规则和对象引用。正式入口为 `@rental-os/core-contracts`；目录检查使用 Node 专用出口 `@rental-os/core-contracts/package`。包不导入 Rental、Nest、Prisma 或模型 SDK。

这个包提供清单/页面/服务端合同、包检查、OpenAPI 贡献组合、独立升级预检及本地/固定 GitHub Release 包准备。[公共宿主适配](../platform-core-host/README.md)负责真实身份、租户授权、成员分配、绑定和HTTP接入；默认无Core宿主消费空目录，所选Core由固定包与部署锁装配。开发新Core从下面的五步开始，本手册与代码一起公开发布。

<a id="platform-capabilities"></a>

## 公共能力接入与升级规范 v1

接入新业务时，先用下表确定谁负责事实、谁提供交互、哪些条件必须由宿主满足。公共包提供的是可复用接口。标为「默认」的功能随标准宿主提供，仍受当前身份和范围限制。「按需」表示依赖已选模块或渠道，缺失时保留手动路径并说明缺项。「业务」表示原 Core 拥有业务规则和结果，不能在公共层再实现一份。下表中的子路径以所列包的正式出口为准，源码链接仅供定位。

| 能力与交付方式 | 底座入口 | Core 的责任与拒绝条件 |
| --- | --- | --- |
| 身份与登录 · 默认 | [platform-server](../platform-server/README.md) 的 `/auth-session`、`/request-identity`、`/principal` 和 [后台 runtime](../platform-admin/src/runtime) | 复用一次登录和请求身份。切换成员、租户或重新登录，撤下原授权数据和在途响应。浏览器缓存、角色名称和助手均不能产生身份。 |
| 客户、员工、服务身份 · 按需 | [客户合同](../platform-client-contracts/README.md)、[客户登录](../platform-client-auth-web/README.md)、[客户界面](../platform-client-web/README.md) 和 `platform-server/service-identities` | 明确 audience、本人或企业委托关系。客户与后台分别登记读写入口，严禁复用运营会话给客户授权。服务身份不得代某位员工审批。 |
| 组织、空间与对象 · 默认 | [Core 清单](src/manifest.ts)、`platform-server/organization-location-scope`、`/permission-match` 和 [后台 Core](../platform-admin/src/core/README.md) | 登记最小动作权限、容器及对象读取。列表、详情、导出和写入均复核当前范围。容器暂不可用只撤下相关来源，不能扩大成租户范围。 |
| 导航、工作台与消息定位 · 默认 | [页面合同](src/admin.ts)、[导航](src/navigation.ts)、`platform-admin/application`、`/core` | 提供稳定页面 ID、父子关系、可用入口及原读取器。恢复筛选和游标前核身份与范围。使用已登记路径生成目标，外部链接、模型文本不能充当导航指令。 |
| 表单、列表、详情与样式 · 默认 | [公共 UI](../platform-admin/README.md)、`platform-admin/forms`、`/ui`、`/theme`、`/locale` | 提供字段、枚举、校验、原版本和业务文案。沿用主题、键盘焦点、响应布局、未保存保护与加载、空、失败、拒绝状态。对象切换后清除失效表单。 |
| Agent 全部工作入口 · 默认 | [岗位、技能与原任务](../platform-admin/README.md#agent-contributions-v1)、[业务页引用](../platform-admin/README.md#business-agent-v1)、[服务端边界](../ai-native-server/README.md#agent-service-boundaries) | 贡献业务角色、技能、受控动作、引用和原凭证。只读、准备目标和可执行分别登记。缺模型、授权或执行器时保留原 GUI，禁止用展示结果替代原结果。 |
| HTTP、错误与审计 · 默认 | [服务合同](src/server.ts)、[公共协议](../platform-contracts/README.md)、`platform-server/request-id`、`/operation-log` | 绑定 handler、方法、受众、权限和请求响应 schema，更新同源 OpenAPI。写入保留原操作键和收据。日志只含必要定位，禁止凭据、原文件和未脱敏正文。 |
| 文件、媒体和知识 · 按需 | `platform-contracts/files`、`/file-content-binding`，`platform-server/files`、`/media` 与 `ai-native-server/knowledge-persistence` | 登记业务归属、用途、版本、大小与类型。上传、绑定、预览、下载、引用和模型外发分别核权。文件名、临时地址和浏览权限不授予外发权。 |
| 消息、通知与协作 · 按需 | `platform-server/messaging`、`/notifications`、`/notification-delivery` 和 [协作合同](src/collaboration.ts) | 给出收件人依据、模板和原对象。区分草稿、批准、发送和送达。点消息或共享任务后复核原权，退出或撤权后不能继续读缓存。 |
| 事件、自动化与作业 · 按需 | [事件](src/events.ts)、[自动化](src/automation.ts)、`platform-server/jobs`、`/official-calendar-reader` | 注册对象版本、事件标识、触发条件和原命令。按来源去重，触发时重新取权。定时规则、个人委托和人工确认分开，禁止页面定时器代替可靠调度。 |
| 外部渠道、密钥与回调 · 按需 | `platform-server/tenant-integration`、`/secret-box`、`/outbound-url`、`/external-webhooks`、`/connectors` | 声明所需渠道和允许的操作。凭据留服务端，目标、签名、重放、超时和原回调收据由受控入口处理。未配置时禁止切换到隐式账户。 |
| 订阅、支付与用量 · 按需 | `platform-server/subscription-reader`、`/commerce`、`/integration-payment`，`platform-contracts/ai-usage`、`/ai-finance` | 权益、业务金额、支付回执、模型预算与任务限额分别核算。Core 对订单和结算负责，支付结果取原渠道凭证。拒绝或未知不得记作零、退款或成功。 |
| 业务执行与恢复 · 业务 | [Core Host](../core-host/README.md)、[安装与运行](../platform-core-host/README.md)、`ai-native-server/runtime/original-result-reads` | 原业务服务校验资格、金额、库存和冲突。核对 Task、Run、Step、原操作与对象修订。断线按原键查证，禁止换键重发。 |
| 安装、升级与回退 · 按需 | `core-contracts/package`、`/archive`、`/deployment`、`/phased-installation`、`/capability-activation` | 固定清单、包版本、依赖和部署锁，核对 API、Web、Client 与迁移历史。安装不等于启用。停新保留获权原记录，状态未知不放行新执行。 |

### Agent 动作与结果读取

在 `@rental-os/core-contracts/ai` 使用 [recoverableCoreAiCapabilities](src/ai.ts) 检查**已按权限和模板限制筛选**的能力列表。每个 `draft` 或 `commit` 都要能沿 `reconcileRead` 在同一列表内按 `id` 和 `version` 找到只读终点。缺少读取项、同版本多义、读到非只读动作或形成循环时，相关动作不可用。独立的读取和模拟仍可保留。该函数不判断对象权限，也不授予执行权。

企业管理员看的是模板声明，成员看的是[当前实际范围](../platform-core-host/README.md)。右栏按[页面和资源登记](../platform-admin/src/features/workbench/README.md#agent-behavior-v1)缩小可用范围。升级时同时核对宿主和后台使用的合同版本；新版本不能借另一个版本的读取项恢复旧操作。

### 新增功能的交付顺序

1. 在[现有目录](src/development.ts)查职责、消费者与正式出口。已有公共能力缺参数时扩展原合同。确属业务特有的部分留在 Core，公共包不得按具体业务名称分支。
2. 在原模块说明中登记用途、版本、受众、输入输出、权限和范围、持久化与副作用、原收据、失败恢复及停用行为。更新同一份生产者、校验器、消费者和包导出。新能力所需的系统配置和默认状态须可发现。
3. 兼容扩展用可选字段并给旧输入保留原语义。破坏性改动按版本策略提供迁移路径、读旧记录能力和回退条件。不能沿用同一版本改变安全语义或把未知值解释为允许。
4. 用实际宿主分别核对未选装、单 Core 和多 Core。验证正常读写、同成员切换范围、撤权、过期回执、断线恢复和旧入口。只记录确实跑过的范围。涉及数据迁移、收费和对外动作需另有授权与现场证据。

## 运行时 AI 标准能力与企业配置

### 一个 Core 的多个岗位与技能

业务 Core 新增助手时，须在浏览器和服务端都能加载的模块里，用 `@rental-os/core-contracts/ai` 的 `defineCoreAgentDirectory` 声明一份岗位目录。岗位 ID 用于后台导航，在同一宿主内须唯一。服务端 `registerCoreServers` 和后台装配都会拒绝跨 Core 的岗位 ID 冲突。名称、说明及各语言译文都要包含有效文本。技能 ID 对应本 Core 的 `presets[].id`，不同 Core 可以使用同名技能。每个模板版本按 `id + version` 引用一项或多项 `capabilities`。多个模板可以复用同一个底层能力。

```ts
import { defineCoreAgentDirectory } from "@rental-os/core-contracts/ai";

export const agentDirectory = defineCoreAgentDirectory({
  version: 1, coreId: "support",
  assistants: [
    { id: "support-service", name: "客服助手", description: "查工单和准备回复", skills: ["lookup", "reply"] },
    { id: "support-review", name: "质检助手", description: "汇总待复核事项", skills: ["review"] },
  ],
});
```

把同一 `agentDirectory` 交给服务端 `CoreAiContribution` 和[后台登记](../platform-admin/README.md#agent-contributions-v1)。每个技能在本 Core 只有一个默认岗位，岗位最多 64 个，每岗最多 64 个技能。目录允许预留未发布的技能。登记时会拒绝跨 Core 的目录、重复归属和目录之外的模板或会话绑定。能否使用取决于当前部署、企业配置、成员权限和原业务检查。修改岗位文案可沿用原模板摘要。改变工具、权限、审批等模板内容仍须发布新模板版本。旧版贡献可以省略目录，使用新字段时需先升级配套合同和宿主。

`@rental-os/core-contracts/ai` 的 [CoreAiContribution](src/ai.ts) 描述版本化能力、固定工具引用、业务权限与范围、刚性检查点、工作模板、结构化成果及提案目标。它与开发期源码扫描索引分别使用。Core 在清单声明 `entries.ai` 后，宿主还须将可信代码导出的贡献显式传给 [registerCoreServers](src/server.ts) 的 `ai` 字段。装配检查准确版本、所属命名空间、清单权限、范围和恢复路径；失败不发布部分目录。旧宿主省略 `ai` 时保持原服务注册行为，不自动启用业务执行。

标准模板给出允许工具、模型策略、资源上限、强制范围及审批。企业仅可修改 `configurable` 指定项目，并且只能收紧：工具和模型取子集、资源不超过原上限、强制范围和审批不可移除。保留写入能力时必须保留其原结果读取能力。`resolveCoreAiPreset` 返回的 `executionGranted: false` 明确表示这些只是限制，身份、对象/字段/用途、批准、模型可用性和资源账仍须服务端重新核验。策略名称与资源键由宿主映射到原正式登记，不能拿一段声明替代执行者。

企业配置绑定 `coreId/presetId/templateVersion`，请求含 `expectedRevision`、唯一 `operationId`、启停、原成员/角色 ID 与限制，租户只从原会话取得。版本使用原配置表有符号整数范围，保留不可变操作收据的版本空间。模板内容或 Core 实现版本变化需发布新模板版本，旧对话与旧操作不能静默换绑。停用、未知结果读取和业务执行权限是不同接点。

同一 `/ai` 出口的 `CoreAiConversationBindingSchema` 描述原会话的不可变能力绑定：准确 Core／模板版本、模板摘要、原租户及 operator 主体、创建时观察的配置修订。绑定由服务端在原会话创建事务内生成并保存；原会话头继续拥有会话 ID、AI scope 和业务范围。该对象不是 HTTP 请求、授权票据或权限快照，不能从菜单、URL、模型内容或当前配置推断历史绑定。历史无绑定记录不得自动补绑；原收据与历史读权独立保留。

后续受理与工具调用必须读取原会话绑定并重核当前配置。配置修订可以前进，执行限制采用当前值；模板版本、摘要与主体不能改变，配置回退拒绝。`CoreAiToolReferenceSchema` 复用能力声明中的原工具代码及版本，支持按实际调用的准确工具检查限制，不能用“此模板仍有其他工具可用”代替本次调用许可。实际会话存储、场景／工具登记及 Runtime 消费仍须由原生产者接通。

模板可用 `conversationScene: { code, version }` 显式映射原 Runtime 场景。该映射参与模板摘要，企业不能修改；不声明时不能作为该 Runtime 的可创建会话模板。`CoreAiConversationAuthority<Native>` 只提供同一原事务内的捕获、当前配置及准确工具限制读取。原会话请求仅传 `CoreAiPresetReference`，租户、主体、摘要与配置修订均由服务端捕获；字段存在不代表任何宿主已安装执行器。

`CoreAiConversationPresetSchema` 是原绑定的浏览器安全投影，只含 Core、模板标识、准确版本与摘要，不含主体、分配或执行权。本人能力目录可返回已声明的原 `conversationScene`，消费者不得按展示名猜场景。原会话历史按准确模板引用在服务端过滤后分页；历史摘要仍不是新轮次或模型派发许可。[原会话合同与校验](../shared/src/ai-conversation-draft.ts)

第一方 [Rental 标准贡献](../rental-core/src/ai.ts)及 [原 Runtime 生产者](../rental-legacy-ai-server/src/runtime/rental-standard-conversations.ts)展示实际配对：从原场景／工具 schema 和同一发布配置生成声明，具名模型政策包含定义摘要，原资源上限由可信宿主明确提供。[宿主](../../apps/rental-api/README.md#标准能力与原runtime配对)再连接企业配置、原会话、Task／Step及Gateway消费者。该示例不要求公共底座依赖Rental，其他Core仍须提供自己真实的政策与执行者。

`CoreAiConversationToolSelection` 保留同一会话绑定、当前配置、准确工具对应能力和 `minimumApprovalRequired` 下限。Runtime 在原步骤启动、模型准备与调用前消费，不能将一个布尔值当作人类批准。宿主只映射已登记的资源键及其原单位到既有计划／累计账；不支持的键或尚无对应审批消费者的工具保持不可用，旧收据读取仍按原权限办理。模型及范围策略必须另接其原消费者，单项工具检查不表示所有政策已接通。

`@rental-os/core-contracts/ai/http` 的 [唯一管理合同](src/ai-http.ts) 提供已有配置分页、模板列表、当前配置、变更和原操作查询，并生成同源 OpenAPI。已有配置目录保留已撤下模板的精确版本，每页最多100条摘要，不含人员分配与限制正文；游标不是授权或跨页快照。HTTP只返回模板元数据，不传输入/输出 schema 对象或执行函数。[公共配置服务](../platform-core-host/src/platform-core-ai-configuration.ts) 和 [存储适配](../platform-core-host/src/core-ai-configuration.store.ts) 消费原身份、租户锁、配置表及审计，无新数据库迁移。本合同版本为1；包发行版本与部署组合在候选发布时一起核定，源码出口不代表运行宿主已升级。

同一出口的 `CORE_AI_MEMBER_CAPABILITIES_HTTP` 是员工本人目录，与管理员配置读口分开。请求只选择Core，租户和员工取原会话；返回当前启用、明确分配且经当前业务权限过滤的精确模板版本／配置修订、目标预设与工具摘要，不含其他成员和配置操作。`requiresApproval`保留模板及企业增加的批准要求；`state: configured`和`executionGranted: false`不证明运行时、模型、对象或工具可执行。缺失、停用、版本摘要变化或未分配的配置不进入本人目录。

管理接口装配与工具执行装配分别核收：仅注册贡献或成功保存企业配置，均不能证明对话持久化、原 Runner 调用前/恢复时检查、业务审批和真实成果已接通。Core 必须通过原工具注册提供实际实现；缺少生产者保持不可用。

## 单独取出底座源码

已检出的维护者仓库可以从一个完整 Git 提交导出零 Core 源码包。先构建本包，再运行以下命令，将 `<完整SHA>` 替换为要交付的已提交版本。

```sh
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/export-platform.js --repo . --repository https://github.com/JinPen-G/Nativark --commit <完整SHA> --out <新tgz绝对路径>
```

解包后包含公共 API、公共后台、平台包、UIArc 源码和许可、公共数据库链及必要配置。独立后端运行包所需的具名打包脚本也随源码提供，按[公共 API 的运行包步骤](../../apps/platform-api/README.md#独立后端运行包)使用。根 workspace、默认构建/启动命令和 npm v3 锁文件按同一闭包生成。包内 README 给出安装、初始化和启动步骤，`platform.source.json` 保存固定来源及文件摘要。现有输出文件会被拒绝，不读取工作区未提交代码。[发行实现](src/platform-source.ts) · [命令入口](src/export-platform.ts)

`@rental-os/core-contracts/platform-source` 也提供文件集与归档接口，可用于源码发行。它只准备源码；运行环境和业务 Core 由使用者按接入说明配置。

上面的直接 Node 命令在源码根执行，避免 npm workspace 改变相对路径基准；沿原 `npm run export:platform --` 入口时，`--repo` 和 `--out` 都使用绝对路径。自部署从随包的[安装与运维导航](../../scripts/ops/self-host/README.md#从零开始自部署)开始，[发行接手](../../scripts/ops/deployment/README.md#自部署开源版发行接手)区分源码、运行包、固定 Release 和已部署版本。只导出已提交文件，README 未随源码提交时不会进入该固定包。

零 Core 源码包包含上述两份运维说明、doctor/安装/升级、诊断包和备份恢复的具名脚本、公共 schema/迁移、配置模板及原许可；脚本依赖和数据仍按同一次固定来源检查。私有 `docs`、`output`、实际 `.env`、依赖目录与生成产物不入包。未选择的 Core/AI/MCP 与完整仓库发行工具保留同提交的公开链接，按需取得固定源码；源码包不是镜像或已运行的安装。历史归档继续按其原字节、来源和锁核验，不能用新导出结果覆盖已发布同版本资产。

Rental 与 CRM 的日常开发已迁入同一个 Zelo workspace，分别位于 `packages/rental-core` 和 `packages/crm-core`；可启动宿主位于 `apps/`。从根目录使用 `npm run dev:prepare` / `npm run dev`，后台直接监听当前源码。第三方独立 Core 和历史固定双仓准备入口仍保留原协议；同仓布局不授权 Core 改写公共外壳、token、身份或其他 Core 的业务表。生产归档继续固定来源和完整包摘要。

### 开发源码与安装目录

`packages/<core>-core` 是本仓维护的源码 workspace，`apps/` 是显式装配它们的宿主与客户端。从 GitHub Release 安装的标准包由 `prepareCoreInstall` 放到管理员配置的安装根，子目录固定为 `<Core ID>-<版本>-<SHA256>`；同一项目内可以保存安装目录，但必须作为忽略的运行材料，与源码隔离。包准备成功仍是 `deployment: pending`，后续须核原部署锁、兼容性、数据库迁移及租户/成员授权，不会仅因解包就加入导航或获得业务权限。

安装和更新不得覆盖已有源码 workspace、已发布包或其他摘要目录；也不自动把第三方 Git 仓库并入本仓。需要自行开发第三方 Core 时，明确迁入固定源码并保留许可、历史来源及独立版本，再按本仓开发/发布流程处理。Core 无论来自哪里，都只贡献业务正文与获权入口，服从下文的底座 UI/token 和 Core/空间导航契约。

<a id="core-quick-start"></a>

## 五步快速接入

准备所选宿主支持的 Node、npm 锁定依赖和独立 PostgreSQL 17 开发库，环境配置见[公共 API 五步](../../apps/platform-api/README.md#默认零-core-的五步)。默认无Core的[API宿主](../../apps/platform-api/README.md)和[后台宿主](../../apps/platform-admin/README.md)提供公共框架。[安全生成命令](#安全生成最小-core)会创建含持久化 API、页面和宿主材料的本人条目 Core；也可[取得固定工单示例](#取得固定工单示例)参考其他业务。运行前置沿各宿主说明准备。

1. **从最小Core确定业务和标识。** 以工单包为参考，在自己的Core中实现实体、状态、校验和存储。维护[业务合同](../example-tickets-core/src/contracts.ts)、[清单](../example-tickets-core/src/manifest.ts)及[独立迁移](../example-tickets-core/migrations/001-tickets.sql)，更换Core ID、名称、版本和业务字段。Core自行选择租户或自己的容器范围；会员、库存、金额等领域规则由业务决定。清单使用本文的唯一schema，固定声明来源、兼容范围、权限、入口和数据版本。
2. **提供同源服务与API。** 参考[服务](../example-tickets-core/src/service.ts)、[HTTP合同](../example-tickets-core/src/http.ts)、[服务端贡献](../example-tickets-core/src/server.ts)和[Nest适配](../example-tickets-core/src/nest.ts)。复用公共当前身份、Core授权与成员范围，业务再校验角色、对象及提交条件；OpenAPI从同一请求/响应schema生成。Core可以省略AI贡献，普通业务仍按原权限工作。
3. **声明页面和本页主按钮。** 参考[工单四页](../example-tickets-core/admin/index.tsx)，从 `@rental-os/platform-admin/core` 使用 `CorePage`、`useCoreForm`、`CoreList` 和 `useCoreRequest`。声明路由、父级、权限和页面动作，复用框架侧栏、面包屑、主按钮、表单反馈及缓存隔离。页面通过已注册映射导航，避免自行复制外壳或请求客户端。宿主接入见[工单Web的三处装配](../../apps/example-tickets-admin/README.md#接入只看这三处)。
4. **构建并检查固定标准包。** 包含 `core.manifest.json`、实际入口、同版本 `openapi.json`、生成的 `CORE_GUIDE.md`、README、LICENSE及所声明迁移。先提交自己的源码，再按[工单打包说明](../example-tickets-core/README.md)构建并生成一个新包；用下面的共用检查核清单、路径、入口和兼容。安装准备和更新预检分别见本文后面的说明，未知结果沿原包或操作读取。
5. **只在宿主装配，然后授权使用。** 参考[工单API装配](../../apps/example-tickets-api/src/assembly.ts)和[Web入口](../../apps/example-tickets-admin/src/main.tsx)，将受控Core贡献交给公共宿主，两端使用同一标准包和部署锁。按[服务端步骤](../../apps/example-tickets-api/README.md)准备迁移、初始化公共账号并登记精确权限。首次部署由SaaS管理员先读取 `deployment-admission/read`；仅确认尚无记录时，以唯一 `operationId` 和 `expectedRevision: 0` 登记已核定的 `accepting`，再读当前修订及原操作收据。已有状态或未知应答按[正式部署准入步骤](../../apps/example-tickets-api/README.md)核对，不自动覆盖或重发；同源入口见下方[管理HTTP合同](#core-管理-http-合同)。随后SaaS管理员授权租户，租户管理员分配成员及业务角色，再完成Core绑定与业务设置。部署准入、包、租户授权、成员分配和业务就绪分别成立。

```sh
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/check.js <已解包Core目录> --host <宿主版本JSON> --json
node packages/core-contracts/dist/capabilities.js --query CorePage --json
```

验证至少覆盖业务正常操作、未授权/跨租户拒绝、同请求键读取原结果、单Core停用与重开，以及不选该Core时公共登录和设置可用。服务端事务、授权与原收据负责正确性，界面防重不能替代它们。底座和Core各自发布新版本，使用同一版本锁预检；数据迁移保留原文，升级不重置用户配置或授权。

<a id="core-agent-template"></a>

## 交给开发Agent的任务模板

开工时对照[公共能力分工表](#platform-capabilities)，逐项写明复用出口、业务归属及未配置时的处理。交付时附现有宿主的验证范围与未验项，尤其区分页面可见、原任务可读和业务已执行。

将下面的文本和目标业务要求一起交给Agent。无需提供维护者的内部开发文档。

```text
请在这个仓库开发一个业务Core。
先读 packages/core-contracts/README.md 的五步快速接入，
若工单目录尚未取得，先按同手册“取得固定工单示例”准备。
再按需要查看 packages/example-tickets-core 和两个工单宿主的真实入口。
Core ID、业务范围、字段、动作与角色按我提供的业务要求定义。
复用正式平台合同、身份、存储协调、后台外壳、表单、列表和请求工具。
页面路由与主按钮用正式贡献声明，只修改Core及明确的宿主装配配置。
请求/响应和OpenAPI使用同一schema，权限、对象、事务与幂等在服务端校验。
AI工具可选，不提供时不要扫描API或数据库自行补工具。
同步源码职责和Core README，生成标准包、CORE_GUIDE.md与API资料。
每个完整切片只做必要类型检查和一次相关冒烟，不新增大量测试脚本。
交付包版本/摘要、实际修改入口、验证结果和未验条件。
安装、迁移、服务启动与真实业务连接按我明确授权的环境执行。
```

### 快速路径之外按需查阅

查功能从下方能力索引开始；查字段和注册规则沿正式源码；查宿主、数据或界面分别看对应模块README。后续章节提供包检查、服务端/HTTP/页面贡献、独立更新和GitHub发现的详细参考。

## 安全生成最小 Core

在固定公开底座工作区准备同版开发依赖并构建本包后，可直接使用包内命令。`platform-source.json` 是显式提供的来源 JSON，包含 `repository` 和 40 位小写 `commit`；官方底座的稳定来源使用 `https://github.com/JinPen-G/Nativark`。Git 工作区须位于该提交，接入合同、根锁与共用 TS 配置没有未提交差异；公开底座归档则按原 `platform.source.json` 回执核来源和合同文件摘要。命令不访问网络。

```sh
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/create.js --plan --workspace . --target packages/acme-notes-core --id acme-notes --package @acme/notes-core --platform-source platform-source.json
node packages/core-contracts/dist/create.js --workspace . --target packages/acme-notes-core --id acme-notes --package @acme/notes-core --platform-source platform-source.json
```

也可从包脚本运行：`npm run create -w @rental-os/core-contracts -- --workspace ../.. --target packages/acme-notes-core --id acme-notes --package @acme/notes-core --platform-source <来源JSON绝对路径>`。npm 在包目录执行脚本，路径按该目录解释。`--help` 显示同一用法；成功 stdout 为 `created` JSON，包含真实目标、文件集合及命名空间；失败退出 1，并给出文件、字段及修复方向。

先用 `--plan` 查看目标、全部新文件/摘要、命名空间和副作用。该命令只读，不建立锁或目录；确认后将返回的 `fingerprint` 传给同命令的 `--expect-plan <摘要>`。生成时重新核定来源、文件、目标及同名冲突；摘要变化退出且不写文件。命令不覆盖已有内容、不安装依赖、不执行迁移或授予角色。原不带预览参数的显式生成命令保留兼容。

生成器只在所选工作区的 `packages/<新目录>` 写入模板，目标须不存在或为空的普通目录。目录名使用小写字母、数字和单个连字符；包名采用小写 `name` 或 `@scope/name`，不使用范围/版本后缀。Core ID 沿正式 schema，并限定派生 PostgreSQL 表名及约束名不超过 63 字符（当前模板的 Core ID 最多 44 字符）。目标或其父路径经过链接、存在同名 npm 包/已登记 Core、已有未装配的同 ID 模板时，均拒绝生成。

| 命名空间 | `acme-notes` 的生成结果 |
| --- | --- |
| HTTP | `/api/cores/acme-notes/items` |
| 精确权限 | `acme-notes:item:read`、`acme-notes:item:create`、`acme-notes:item:update`、`acme-notes:item:archive` |
| OpenAPI | `acme-notes.list.Response` |
| 原迁移账名称 | `core.acme-notes.items.initial` |
| PostgreSQL 表 | `core_acme_notes_items`、`core_acme_notes_locks`、`core_acme_notes_operations` |

同一工作区的生成操作使用 `packages/.core-scaffold.lock` 独占锁。常规失败只回退本次创建的文件和目录，保留调用方原有空目录；崩溃遗留锁须核定原操作已退出后处理，命令不自动抢占、重命名或覆盖已有成果。冲突检查读取正式 workspace 能力目录以及 `packages/`、`apps/` 的直接子包，未知动态身份须先在所属 Core 的正式清单中明确，不把生成器当作全局 Core 名称注册中心。

产物包含业务 schema、参数化 PostgreSQL 读写与原操作回执、原平台身份/Core/成员/审计接入、同源 Nest HTTP/OpenAPI、四页后台、清单、独立 SQL、标准打包及部署准备命令，以及 API/Web 显式宿主材料。业务只读写本租户当前成员创建的条目，编辑和归档检查修订号。未知写入结果保留原键，页面只查原回执；已确认提交后的刷新错误单独处理。模板没有账号、密钥、业务 Seed、默认角色授权或 AI 工具。

`core.scaffold.json` 保存底座完整来源、七个公共 workspace 和外部依赖的精确版本，以及公开手册的 LF 文本摘要。公共包元数据与外部解析版本都核同一根锁；迁移继续核原字节。Core 自己的发行来源在提交实际源码后传给清单/打包入口，生成时不伪造发行 SHA。

生成器与生成清单共同支持底座 `>=0.2.2 <0.4.0`、Core 合同 `>=0.1.1 <0.2.0`；0.3 系列新增安装工具仍沿用这些公共接点及原迁移。范围只声明兼容，实际包与宿主必须固定到同一来源并完成下述检查；0.4 及以后继续拒绝，须另核合同与运行组合。含 Core 的数据计划由生成宿主准备，不套用零 Core 安装/升级计划。

生成后按本 Core README 显式加入所选底座 workspace、核对锁并准备开发依赖。公共包使用所选固定底座的同名 workspace，不能把版本号当作 npm 公网发行。生成器不改根 package/lock，不复制底座或作者环境，也不安装依赖。标准包仍复用 `corePackageFiles`、`inspectCorePackageFiles`、`renderCoreGuide`、`createCoreArchive` 及原 `check`/`prepare-install`；部署准备复用原 `createCoreMigrationDeployment`，只产生 pending 材料。

Node 开发调用使用 `@rental-os/core-contracts/scaffold` 的 `planCoreProject`、`createCoreProject` 与 `CoreScaffoldOptionsSchema`。`createCoreProject(options, expectedPlan)` 可绑定已查看计划。该出口需要本包的 TypeScript 开发依赖供现有能力索引使用，公共运行时总出口不加载生成器。[生成实现](src/scaffold.ts) · [CLI](src/create.ts) · [最小模板](templates/minimal/README.md.tpl)

### 编程 Agent 的同源变更计划和 AI 输入校验

能力发现继续调用原 `capabilities.js`，例如 `--owner packages/ai-native-server --query task --json` 或 `--owner packages/example-tickets-core --query TICKETS_START_TOOL --json`。返回的包版本、Git 修订、未提交标记、正式出口和源码位置是本次检出的事实；工具目录不代表工具已发布、可调用或有权使用。私有 `docs/`、业务凭据和数据库均不是开发入口的必要材料。

已有模块变更用两个公开检出比较，不加载它们的业务模块：

```sh
node packages/core-contracts/dist/plan.js --before <原公开检出目录> --after <候选公开检出目录> --owner packages/example-tickets-core
```

该命令消费原能力索引，返回增加/删除/变化、前后版本和文件摘要、已定位的直接消费者、未解析范围、公开说明与计划摘要。只读计划不改文件、不迁移、不调用模型；`review_required` 不能当作兼容或上线通过。消费者列表最多展示原索引的五个位置，完整计数仍保留；类型、实际宿主和历史绑定须核定。退出码 `0` 表示当前选择无变化且资料完整，`1` 表示需核对，`2` 表示参数或资料错误。程序入口是 `@rental-os/core-contracts/development-plan` 的 `planRepositoryDevelopmentChange`。

`@rental-os/core-contracts/development-ai` 提供 `validateAiDevelopmentInput` 和同源 `AiDevelopmentValidationSchema`：传入工具自己的原 Zod schema 和公开源码定位，得到模块、字段、有限错误码、原因和修复方向。它不回显输入值、未知字段名或任意 refinement 文案；复制诊断使用返回的有限投影。校验不读取事实、不保存输入、不批准或执行。实际示例见[工单调试入口](../example-tickets-core/examples/ai-integration/README.md#工具接入调试)。

生成 README 给出开发构建、固定标准包、干净公开宿主准备、组合迁移、初始化、两端启动、显式准入/授权/绑定及停用/重开的步骤，也包含只改 Core 的“说明包含”筛选扩展。API 与 Web 在启动/构建前核同一个标准包和部署锁；实际迁移账/结构通过原观察器读取，权限目录登记不会授予角色，停止时等待原在途事务再断开唯一数据库。生成、编译、静态包检查与注册分别有自己的结果，真实持久化、页面、授权拒绝与生命周期仍须在获准环境核收。

[生成 Core CI](../../.github/workflows/zelo-core-starter-ci.yml)给出可复现的完整命令：从固定公开源码归档生成、按本 Core README 扩展、制作/准备标准包，再用独占 PostgreSQL 17 和临时身份运行正式 API/后台。它复用镜像预装的 Chrome/ChromeDriver 做必要页面操作，保留 HTTP 权限拒绝及停用/重开和进程重启回读；不连接部署者已有数据库、不携带真实供应商凭据，任务材料退出时清理。生成的临时 Core Git 提交仅用于 CI，不是可下载的公开发行。

## 取得固定工单示例

零 Core 底座归档中的公共手册引用完整源码的工单示例。在底座根目录执行下面的 Git 命令，取得固定公开版本到相邻目录，原路径及许可证随示例保留。该提交的工单版本为 `0.1.2`。[固定工单原稿](https://github.com/JinPen-G/Zelo/tree/2e6e1714eae13e556a75b63d71070a147e8b1932/packages/example-tickets-core)

```sh
git clone --no-checkout https://github.com/JinPen-G/Zelo.git ../zelo-reference
git -C ../zelo-reference sparse-checkout init --cone
git -C ../zelo-reference sparse-checkout set packages/core-contracts packages/example-tickets-core apps/example-tickets-api apps/example-tickets-admin
git -C ../zelo-reference checkout --detach 2e6e1714eae13e556a75b63d71070a147e8b1932
git -C ../zelo-reference rev-parse HEAD
```

在尚未包含示例目录的独立底座中，将以下三份目录放到根目录下的同名路径。开发自己的 Core 时，从这些入口替换业务标识与实现。

| 取得的目录 | 底座根下的放置路径 | 用途 |
| --- | --- | --- |
| `../zelo-reference/packages/example-tickets-core` | `packages/example-tickets-core` | 领域、合同、迁移、后台贡献与标准包 |
| `../zelo-reference/apps/example-tickets-api` | `apps/example-tickets-api` | 服务端装配、部署锁与授权 |
| `../zelo-reference/apps/example-tickets-admin` | `apps/example-tickets-admin` | 同包后台装配 |

运行源码示例时，在根 `workspaces` 的原公共目录列表中追加这三个路径，按同版包声明核对公共依赖，并在这个独立宿主准备根锁文件及开发依赖。获得安装授权后，可运行 `npm install --package-lock-only --ignore-scripts` 更新该组合的锁，再用 `npm ci --ignore-scripts` 安装锁定材料。公共 Client、Core 标准包及部署锁按[工单服务端步骤](../../apps/example-tickets-api/README.md#单工单的五步)准备，后台消费同一包。[工单后台步骤](../../apps/example-tickets-admin/README.md#本地使用)

随包指南使用所选底座来源的 Git 原文，取得和构建前置见[指南生成](#生成随包指南与归档)。示例来源、自己 Core 的发行来源和底座来源分别固定，构建及打包按对应 README 办理。

## 找到平台已有的功能

开发 Agent 可以先按任务查询，再打开结果给出的源码和接入资料。在已准备依赖的源码根目录构建本包后运行以下命令，PowerShell 与 Bash 使用相同参数。

```sh
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/capabilities.js --query SaveButton --json
node packages/core-contracts/dist/capabilities.js --query 工单 --kind page --json
node packages/core-contracts/dist/capabilities.js --id "api:GET:/api/auth/me" --json
node packages/core-contracts/dist/capabilities.js --owner example-tickets --json
```

在底座源码归档或 Rental 开发归档的根目录使用 `npm run capabilities` 时，传入 `--repo ../..`。npm 在 `packages/core-contracts` 目录执行该脚本，这个参数定位源码工作区根。

```sh
npm run capabilities -- --repo ../.. --query SaveButton --json
```

每项结果包含名称、类型、归属、版本、源码路径和行号、正式导入或 HTTP/页面入口，以及可用的文档链接和原声明元数据。公共导出还给出直接导入计数和前5个源码位置，可以从已有消费者了解用法。统计支持具名和默认导入、namespace 的确定成员，以及字面量 `import()` / `require()` 的解构和成员读取。同一 namespace 绑定重复读取同一导出只计一次。动态模块名、动态成员名及整模块传递保持未展开，`directImportsStatus=not-indexed` 的零计数表示缺少可定位的本仓声明。查询默认返回20项，使用 `--limit`（最多100项）和 `--offset` 分页，`nextOffset` 给出下一页位置。`--owner` 按输出中的准确归属筛选，`--kind` 支持 `module`、`export`、`ui`、`page`、`api`、`extension`。`--repo` 可显式指定本次源码根目录。

索引从查询根包与 workspace 的正式出口、TypeScript 导出与源码说明、Controller 路由、后台 `APP_ROUTES`、Core 清单与页面贡献和 UIArc 来源清单读取。查询根的 `package.json` 有 `exports`、`main` 或 `types` 时，会登记根包及当前源码，归属为 `.`，来源路径为 `package.json` 和 `src/...` 等根相对路径。独立 Core 可省略 `workspaces` 或使用空数组，显式选择根及重复 workspace 只登记一次。workspace 支持 `packages/*` 等一层通配目录，以及底座源码发行中的 `packages/core-contracts` 等显式目录。正式出口按实际条件和构建目录映射到源码，`rootDir` / `outDir` 使用原 TypeScript 配置及其本仓继承配置；配置不可读取时保留未解析出口，不用历史生成物补成源码。兼容转接参与符号解析，直接导入统计读取已发现根包和 workspace 的 `src`。局部别名沿导入文件所属的原 TypeScript 配置解析。Controller 与旧后台路由只从本次所选 workspace 取得，零 Core 底座和所选 Core 的来源分别保留。源码新增或迁移后再次查询即可反映变化。新增 Core 使用自己的正式包出口、清单、页面和 API 贡献登记能力，宿主可通过 `@rental-os/core-contracts/development` 的 `describeCoreDevelopmentCapabilities` 取得同源目录，查询合同由该出口提供。[能力目录实现](src/development.ts)

显式 `source/` 子路径按包的正式出口参与查询，保留原符号、消费点和对应模块说明。`declarationStatus` 标明本仓源码、样式资产、外部依赖或未解析来源，`typeOnly` 沿原声明区分类型与运行值。模块条目的 `sourceAssets` 列出已定位的样式出口及原文件，状态为 `source-asset`，可按完整导入路径查询。通配出口需从模块条目的包声明选择确定入口。查询面向开发资料，当前业务 Agent 的工具目录和执行权限由原发布、租户 Core 授权、成员分配及 Guard 裁定。

Core 条目读取正式清单声明中的静态标识、版本、范围和依赖，页面与 HTTP 条目附同一清单出处及包版本。构建时注入的来源、动态权限和未解析字段保留在 `unresolvedMetadata`。`httpContract.schemas` 定位 Controller 使用的合同，`openapiSource.schemas` 定位正式操作表的请求、参数和响应说明。公共操作表按同源 `/api` 路径及 `Platform.*` schema 名连接资料，公共与 Rental 各使用自己的正式 schema 聚合。

清单的唯一直接 `assets` 属性经完整静态读取（`indexed` 且无 `issues`）和原清单资产 schema 校验后，登记在 `details.manifest.assets`，表达式与出处保留在 `details.assetsSource`。工单清单的字面量数组及字符串映射可按原声明展开；动态资产、无效路径和可能发生的未知覆盖仍保留缺口。构建时注入的 `source` 及其他动态字段分别核对，资产目录不代表实际归档、安装或运行已经验证。[资产合同](src/manifest.ts)

页面的唯一直接 `permissions` 属性经完整静态读取（`indexed` 且无 `issues`）和正式页面权限 schema 校验后，以 `details.permissions` 提供原权限数组；空数组同样保留。`details.permissionsSource` 保存该表达式、声明及可定位的字段出处。动态 action、无效权限或页面对象可能发生的未知覆盖继续留在 `unresolvedMetadata`；表达式能读取不代表整个页面属性已确定，索引结果也不授予访问权限。[页面权限合同](src/admin.ts)

Core 页面聚合从正式 `/admin` 出口的唯一直接返回对象，沿实际引用的本地 const 与导入工厂追到直接数组；不执行工厂，也不登记未引用的描述表项。受限工厂中的 const 绑定只接受局部箭头组件或正式 `CoreAdminContribution` 工厂，其他控制流和语句保留具体来源。页面 spread 的确定字段复用原静态读取与页面 schema。确定对象表经 `Object.values` 和单参数同步箭头函数 `map` 返回的页面数组也复用同一读取器：表达式回调沿原规则读取，块体仅接受“组件表按确定键选择原组件引用 → 局部无参同步箭头组件 → 唯一直接返回描述 spread 和该组件”的结构。组件表的未知覆盖、访问器、延迟写入以及额外调用、异步或控制流继续拒绝，不执行组件体。每页的 `details.descriptorSource` 只保留本项 schema、`arrayIndex`、裁剪后的 `fieldSources`、`unresolvedFieldSources` 与缺口，字段指针以本页为根；其中未解析字段的准确出处也加入本页 `sources`，整表 AST 的 `sourceFields` 不进入页面搜索。已确定的父级、菜单和用途随条目提供。Rental 直接数组、工单和支付对账的表达式映射、会员和经营页的受限块体映射均可定位；权限转换、组件上下文和注入版本分别保持来源。未知覆盖使标识、路径或名称不可证明时不登记旧页面入口。源码登记与实际宿主运行分别核验。

`details.implementationVersionSource.contributions` 只保留本页实际经过的贡献工厂中唯一版本属性的表达式和出处；shorthand 沿 checker 的值符号定位工厂参数。当前扫描范围内、符号确认属于该工厂的直接调用提供实参表达式与源码行，spread 或缺参使位置不确定时保留缺口。这些出处也加入本页 `sources`；它们不解析注入的版本值、不执行宿主调用，也不证明运行注册。未选入 workspace 的宿主不会被补入调用资料。

字段读取保留原 `expression`、声明和引用。字面量、静态对象/数组、常量及本仓单一返回表达式可给出 `schema`，`fieldSources` 用 JSON Pointer 定位其中已有字段的源码行，引用条目同时提供递归 schema 和各自缺口。`unresolvedFieldSources` 保留读取器已跟踪、且该字段或其子字段仍有缺口的属性指针与源码行；它不补字段值、不改变状态，也不从未引用表项补造出处。仅确定的有限数字加减可静态展开；未知操作数、隐式转换、其他运算或非有限结果保留缺口。`Object.values` 的字段与嵌套缺口按真实属性枚举顺序转换为数组索引，外层 spread 继续按最终位置换算。原必填、可空、默认值、单位及描述随声明读取。`sourceFields` 列出原 AST 的字段表达式和出处，Zod 的 `omit`、校验或转换仍沿原表达式核对。动态调用、展开、计算键、递归表达式及原宽泛对象分别列出原因，状态为 `source-reference`。未知展开可能覆盖的早期属性从已展开结果移除。缺少本地引用时标记 `not-indexed`。`schemas.parameters.schema` 给出从正式参数声明和同源生成器规则读取的路径/查询列表。公共显式列表覆盖推导，Rental 显式路径参数保留自己的限制，生成器只补缺少的路径项。查询 schema 的原枚举、范围和默认值随资料提供；来源见 `sources`。字符串字面量数组经单参数同步箭头函数 `map` 生成的参数列表也可静态读取，并只追踪所选字段的 schema；读取器不执行表达式，其他动态映射继续保留来源缺口。未知列表、schema 或覆盖继续列入 `parameters:source-reference`。[静态字段读取](src/repository-openapi.ts)

显式全局 `undefined` 的请求/响应 schema 采用原生成器的缺省分支，括号和类型断言沿同一读取。局部同名绑定和动态表达式保留源码与缺口，缺少响应字段资料时继续标为待核对。[可选字段读取](src/repository-openapi.ts)

可确定的 `Object.assign`、同模块顺序明确的顶层后置组合、本地同步纯函数和成员引用按最后覆盖顺序读取，字段出处跟随最终声明。未知来源可能覆盖的旧字段会失效，后续明确字段仍可定位。循环、未知写入、访问器或无法确定的组合保留实际来源与缺口。基础常量读取不重放 const 对象的后置写入，以 `post-write:<源码路径>:<行号>` 保留实际出处，并移除不能证明为最终值的初始化结果。写入前可证明的快照保留，同语句、跨模块和延迟读写的时序保持未解析。调用传出的已确定标量保持原值，可变引用按实际成员路径定位。动态索引保留所在层级，后续确定字段用于排除不重叠写入。动态索引后的标量子值须由原常量每个可选分支的已知字段证明，未知字段与对象引用继续保留缺口。完整对象读取仍核全部潜在写入，未知动态值和对象逃逸保留缺口。页面 schema 成员选择复用同一 const 归属，受影响的子字段保留准确缺口与原指针，其余确定字段仍可定位。上述有限组合继续由静态字段读取器解释。它按同一时序边界处理同语句写入与延迟读写，保留实际写入出处，不把初始化值标为完整字段结果。扫描不会执行这些调用。

schema 引用支持由局部 `const` 和单一返回表达式组成的同步纯声明工厂。`Object.fromEntries(Object.entries(table).map(([name, schema]) => [键表达式, schema]))` 按原对象键的枚举顺序和最后覆盖定位所选 schema，保留命名空间实参、原 schema 与字段出处。纯度核对包含全部实参和局部初始值。动态键、未知展开、访问器、工厂内写入、异步、控制流和有副作用的声明在结果中给出具体缺口。[schema 聚合读取](src/repository-openapi.ts)

循环写入和转换的所选原输入通过引用条目的 `inputSchemas` 提供，包含原字段、赋值和转换声明的出处。最终引用与转换结果沿原解析状态表示，原 JSON-Schema 的 `const`、可空和数值界限随输入资料保留。聚合定位和原字段展开使用有限遍历预算，超限时保留源码和具体缺口。[原输入资料定位](src/repository-openapi.ts)

正式操作表的同步表达式箭头函数 `map` / `flatMap` 沿原数组成员展开，支持标量、简单元组解构及确定数据对象的 `Object.entries` / `Object.values`。嵌套映射和 `flatMap` 的一层数组展开保留原元素顺序，生成参数绑定原 AST。元组绑定与数组展开按原位置读取，空位导致位置未解析时保留来源状态。外层 `map` 按原语义跳过接收数组的空位。原静态资料优先登记，绑定结果只补缺少的接口资料，并连接当前 Controller 入口。所选合同成员、条件选择和已确定左值的 `??` 沿原字段读取，已知 `null`、显式全局 `undefined` 及经成员归属核实缺少的字段采用原后备表达式。未知成员、动态列表、对象表访问器或覆盖、接收数组后置写入、异步、回调副作用及未支持的绑定继续保留来源缺口。操作名可定位时，schema 聚合与字段完整性仍分别标出实际状态。[操作表字段定位](src/repository-openapi.ts)

静态标量数组的 `map` / `flatMap` 保留原接收对象的路径。回调取得原数组、对象元素、动态回调和实际成员写入仍保留来源缺口。Controller 的实例方法沿实际父类源码读取，同名覆盖、getter 和属性遮蔽按子类声明处理，动态父类保留准确缺口。继承接口同时给出原方法和子 Controller 的出处。同一 HTTP 入口的多份声明合并来源，共用字段缺口登记一次。[路由与继承读取](src/repository-index.ts)

已解析的函数参数沿原声明定位实际成员使用。异步客户端读取 `declaration.path` 和 `declaration.method` 时，路径与方法的静态值仍可定位，`request`、`response` 子对象的解析调用保留各自字段的来源缺口。直接改写字段、传出对象、动态成员写入或访问器仍按原引用风险处理。[参数成员定位](src/repository-source.ts)

`openapiSource.controllerParameters` 将列表连接到实际 Controller 参数。类型、可选标记、`defaultExpression` 和静态 `declaredDefault` 沿原声明提供，`defaultStatus` 及 `defaultIssues` 说明动态默认值。无参 `@Query()` 引用本仓可静态枚举的平面DTO时，字段名逐一对应已有正式参数，保留原类型、可选标记、校验/转换表达式与源码行号；该对应不从DTO另生成schema。DTO 的继承、泛型、构造/方法、计算或静态字段、动态Query名、默认与pipe继续标明来源缺口。品类候选 `operation` 的可选string、upgrade/restore及默认upgrade沿正式HTTP声明读取。生成器字段与Controller声明可分别核对，实际输入转换及业务限制继续由原入口执行。[公共订阅参数消费](../platform-server/src/modules/subscription/subscription-platform.controller.ts) · [Rental参数生成规则](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/http-openapi-contract.ts)

Controller 参数与请求体沿路由索引的同一父类遍历连接原方法。参数条目和请求体条目的 `controller` 指向使用该方法的子 Controller，原参数的类型、默认值和装饰器保留各自出处。尚无 OpenAPI 字段声明时，参数出处保存在 `controllerSource.controllerParameters`，请求体沿 `controllerRequestBodies` 保存，`apiFieldsStatus` 为 `source-reference`，缺少响应资料的原因位于 `controllerSource.issues`。[继承方法来源](src/repository-source.ts) · [字段连接](src/repository-openapi.ts)

`controllerRequestBodies` 定位原 `@Body()` 参数及其 DTO 属性、类型、默认表达式和装饰器，`fieldNamesStatus` 只说明字段名称是否能静态定位。DTO 资料保持 `source-reference`，JSON Schema 的完整性沿 `schemas` 中的 `status` / `issues` 判断。正则字面量的 `.source` 和所选静态约束读取原声明；动态构造、继承、泛型及运行转换保留缺口。未索引引用的 `mapSources` 指向实际 schema 聚合入口，`schema-map:source-reference` 表示聚合尚未展开，`schema-reference:not-indexed` 表示静态集合缺少所选引用。请求体字段资料与返回体、校验和业务运行分别核对。[请求体与引用读取](src/repository-openapi.ts)

`openapiSource.errorResponses` 提供原操作表显式错误响应的状态码、说明、schema 和字段出处。字符串 schema 按状态码连接到 `schemas` 中的原定义与递归引用，内联 schema 沿原表的字段及引用读取。动态错误表、成员覆盖和缺失引用在该资料的 `status` / `issues` 中保留，请求、成功响应和生成器默认分支按各自来源核验。[原错误响应生成](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/http-openapi-contract.ts)

`openapiSource.requestOptions` 从原操作的外层展开读取正文必填、媒体类型和 multipart 编码，保留原值、字段及覆盖来源。字符串按原值读取，动态写入和无法核定所属接口的覆盖保留 `source-reference`。`requestRenderer` 定位公共和 Rental 原生成器的正文条件、缺省必填及媒体类型，最终正文沿对应生成器核对。[公共正文生成](../platform-server/src/platform-openapi.ts) · [Rental 正文生成](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/http-openapi-contract.ts)

`openapiSource.responseOptions` 提供成功码、原始响应媒体类型、响应头、302 跳转、限流和不可用原因的原值、表达式、字段及默认出处。媒体类型和说明字符串按原值读取，嵌套 schema 引用继续沿原定义定位。省略的客户端限流选项使用原 `clientOperation` 的默认表达式，显式 false、未知覆盖和成员写入分别保留准确结果。`responseRenderer` 定位所属平台或 Rental 原渲染函数、默认表达式和按源码顺序排列的响应声明。其 `source-reference` 状态保留原响应组合与宿主转换的核对入口，独立贡献的可用性转换沿同源函数读取。[公共响应生成](../platform-server/src/platform-openapi.ts) · [Rental 独立贡献](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/http-openapi.ts)

`apiFieldsStatus=indexed` 表示已登记字段资料可静态读取。正式接口贡献的 `details.openapi` 保留请求体、参数、响应、递归引用和 JSON Pointer，原 `x-schemaStatus`、`x-schemaGaps` 继续表达字段完整性。Controller/DTO 对照、动态资料与实际运行按各自入口核验。CLI 显示来源、状态和缺口，`--json` 保留完整资料。

CSS 转导出在本仓资产存在时登记 `declarationStatus=source-asset`，`sources` 同时保留资产和转导出位置。外部转导出沿所属包的依赖声明登记 `external-dependency`，包括先通过本地命名导入再导出的类型；`reexport.dependency` 给出包名、版本范围和声明出处。其实现与运行支持由原依赖提供。其余缺少本仓目标的转导出保留正式导入、原模块和本地位置，`declarationStatus=unresolved` 与对应 `issues` 同时出现。

例如，查询工单分派接口。

```sh
node packages/core-contracts/dist/capabilities.js --id "api:POST:/api/cores/example-tickets/tickets/{ticketId}/assign"
```

结果从 [TicketsController.assign](../example-tickets-core/src/nest.ts) 定位 [TICKETS_HTTP.assign](../example-tickets-core/src/http.ts) 的 params、body 和 response；body 保留 `AssignTicketSchema.omit({ ticketId: true })` 原表达式，并链接 [AssignTicketSchema](../example-tickets-core/src/contracts.ts)。同一合同供 [OpenAPI 生成器](../example-tickets-core/src/openapi.ts) 使用，已登记贡献中的 Request/Response 引用可按 `details.openapi.schemas` 打开。业务调用继续沿 [TicketsService.assign](../example-tickets-core/src/service.ts) → [TicketRepository](../example-tickets-core/src/service.ts) → [PostgreSQL 私有适配](../example-tickets-core/src/postgres.ts)，范围和原操作说明见 [工单模块](../example-tickets-core/README.md)。

输出固定 `audience=development` 和 `source.snapshot=working-tree`。查询根自身具有 `.git` 且原生 Git 工作树根与查询根一致时，提供当前修订和 `source.workingTreeChanged`。后者表示扫描时是否有未提交修改，当前修订只标识已提交部分。归档或独立子目录省略这两个字段，Git 根不一致则拒绝读取。`coverage` 列出实际扫描的来源，并从 Git 跟踪的 workspace 与独立客户端包清单标明未检出的 `notPresent`；已检出但不属于当前扫描范围的独立包标为 `partial`。静态解析缺口通过 `issues` 表达。源码声明、宿主登记和运行验证分别核定，API 的 `registration` 标记源码或明确宿主登记，UIArc 条目标记为保留源码。用途/约束优先读取准确的源码注释和模块 README，缺少说明的条目保留准确入口供后续整改。

扫描只解析仓库内的声明资料，动态函数和自定义表达式保持待核对。已使用的 `Object.freeze` 通过语法读取参数，扫描过程调用原注册函数的次数为零。普通查询退出0，`--check` 遇到 `issues`、`partial` 或 `notPresent` 退出1，用法/读取失败退出2。`--json` 的标准输出为一份 JSON。源码索引的TypeScript工具是开发依赖，使用包含开发依赖的源码环境运行。

## 先检查一个 Core 包

在已按仓库锁文件准备依赖的工程根目录运行，PowerShell 与 Bash 用法相同。

```sh
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/check.js <解包后的Core目录> --json
```

包根需要 `core.manifest.json`、`README.md`、`LICENSE`、随版本生成的 `CORE_GUIDE.md`，以及清单中列出的入口、资源与迁移。第一条命令只编译本包；第二条只读文件，没有下载、解压、加载业务模块或执行迁移。

提供宿主版本资料后，可以进一步检查兼容范围和必需能力。

```sh
node packages/core-contracts/dist/check.js <解包后的Core目录> --host <宿主版本JSON> --json
```

宿主 JSON 的结构为 `platform`、`contract`、`node` 三个实际发行版本和 `capabilities` 能力版本表。没有实现对应公共能力时，能力表不填该项。字段定义分别见[宿主资料](src/compatibility.ts)、[唯一清单 schema](src/manifest.ts)；类型由 schema 推导，不另维护一份字段定义。

`@rental-os/core-contracts/deployment` 提供 `createCoreMigrationDeployment`，将固定底座原迁移与锁中Core标准包组为一份新的Prisma迁移目录。它核包摘要、版本、全部声明文件和原SQL，Core原账名称由 `corePrismaMigrationName` 单源生成，排序不符合原链会拒绝。结果仅内存文件，由明确部署准备命令写入独占新目录；不执行SQL、不补账、不覆盖活动组合。[源码](src/deployment.ts) · [工单准备命令](../../apps/example-tickets-api/src/prepare-deployment.ts)

`writeCoreMigrationDeployment(directory, files)` 将这些文件排他写入绝对路径下的新目录，最后写部署锁。两个宿主的准备命令共用这个写入器。写入失败时只清理本次创建、身份和内容仍一致的文件及空目录，保留并行写入或被改写的内容；全部写成后即使结果输出失应答，也保留原候选，按原目录和锁核对。[Rental准备命令](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/prepare-deployment.ts)

输出中的 `scope` 固定为 `package-static`。`compatibilityChecked=false` 表示未指定宿主资料。退出码 `0` 表示所选静态检查通过，`1` 表示包不合格，`2` 表示命令用法或读取失败。机器读取时使用上面的 `node ... --json`，标准输出只有一份 JSON。

| 常见结果 | 处理方式 |
| --- | --- |
| `manifest_invalid` | 按 `field` 定位必填字段、版本格式、未知属性或重复声明 |
| `file_unavailable` | 将声明的入口和交付文档放入包内；不要用本机绝对路径引用 |
| `path_outside` / `linked_path` / `path_collision` | 使用普通包内文件，清除上级路径、符号链接和大小写冲突 |
| `checksum_mismatch` | 核对迁移原文和发布清单，不能改已应用迁移来适配旧包 |
| `platform_version` / `contract_version` / `node_version` | 选择在所声明兼容区间内的底座、合同与 Node.js 版本 |
| `missing_capability` / `capability_version` | 准备实际需要的公共能力，或选择兼容 Core；不填假能力让检查变绿 |

检查读取不含凭据的来源元数据。清单解析前限制为 256 KiB，迁移和 OpenAPI JSON 单文件上限 32 MiB；其余入口和资源只查文件元信息。检查对象应是本次独占、内容不再变化的解包目录，部署前仍须核对整个发布包摘要。该工具不审核业务代码，也不把清单来源视为代码可信证明。

宿主构建或启动前，可从 `/install` 调用 `requireCorePackagePin(directory, pin, hostVersions)`，核实际标准包的ID、版本、固定来源和全部声明文件摘要。前后端使用同一个部署锁；函数只读核验，不执行包代码、安装或迁移。[工单Web配置](../../apps/example-tickets-admin/vite.config.ts)与[API适配](../../apps/example-tickets-api/src/deployment-package.ts)共同消费这一实现。

## 命名、版本与权限

- Core ID 使用小写字母、数字和连字符，例如 `rental`、`example-tickets`，不使用租赁品类编码充当 Core 类型。
- 当前合同版为 `0.1.1`。支持确定的三段数字发行版本；兼容区间使用包含下限的 `minInclusive` 和不含上限的 `maxExclusive`，不解释 `latest`、npm 范围或预发行标签。
- 底座发行、Core 实现、合同和数据各有自己的版本。清单和宿主资料先经各自 schema 解析，再调用 `checkCoreCombination` 检查组合；它支持空组合，也拒绝同 ID 的两个实现、缺能力和不兼容版本。
- Core 权限声明由本地 `resource` 与 `action` 组成，`corePermissionCode` 输出 `<coreId>:<resource>:<action>`。这是权限目录的声明，不会授予任何角色；旧 Rental 权限保持原兼容适配。
- 业务可以只以租户为范围，也可以声明自己的容器类型。容器 Core 同时提供租户级业务时，显式声明 `tenantScope: true`，并将合同兼容下限设为 `0.1.1` 或更新版本；省略该字段仍要求提供容器。租户、各容器分别建立绑定，权限不能互相推导。对象键同时包含 Core、租户、容器与对象类型/ID；它只定位对象，不能作为授权证据或替换历史幂等键。
- `admin`、`openapi`、`ai`、`jobs`、`events` 均为可选入口；未提供 AI 不要求写空工具。已声明入口必须存在。业务是否可用仍由后续真实装配、注册、授权和就绪决定。

兼容修复保留既有字段和正式出口。需要改变字段语义、必需贡献或移除出口时，先提高合同版本，在 Core 清单中声明新的兼容下限，并给出替代入口和迁移步骤。弃用期间沿已有窄转接消费同一实现；移除后的旧组合由版本预检明确拒绝，不按默认值补成兼容。业务数据迁移仍只追加原链，程序或数据回退按已有观察及恢复条件办理。

## 给 Core 附上 API 说明

在清单 `entries.openapi` 指向一份包内 JSON，内容使用标准 OpenAPI 3.0 的 `paths` 和 `schemas` 两个集合。`schemas` 对应最终文档的 `components.schemas`，字段不再维护第三套私有 DTO。该 JSON 应从 Core 实际接口合同生成或与其一同验证，不能把没有实现的路由写成已经支持。

- 新接口路径位于 `/api/cores/<coreId>/...`，`operationId` 和 schema 名以 `<coreId>.` 开头。
- 每个操作写明 `summary`、`responses` 和显式 `security`；其余 OpenAPI 标准字段可描述参数、请求体、错误和示例。公开接口使用空 `security`，仍须由真实 Controller/Guard 实现对应政策。
- `$ref` 只使用本地 `#/components/schemas/...`，引用本 Core 或平台公共 schema；不能借另一个 Core 的 schema 隐式取得依赖。检查不访问外部 URL。
- 包检查会读取该 JSON 并核对归属和最小文档字段。该检查不替代完整 OpenAPI 规范校验、Controller/DTO 对照和实际接口验证。

宿主从正式出口调用 `CoreOpenApiContributionSchema.parse` 和 `composeCoreOpenApi(platformDocument, selectedCores)`。只有所有贡献无冲突时才返回 `document`；失败返回定位明确的 `issues`，不修改原文档。结果用于实际 `/api/openapi.json` 与同版本离线输出。公共、Rental 和工单宿主消费同一组合器，挂载集合由宿主提供。[公共文档](../../apps/platform-api/README.md) · [Rental 文档](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/openapi.ts) · [原组合](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/contracts/openapi-document.ts)

简单Zod3请求/响应可用正式出口 `coreOpenApiSchema(schema)`生成OpenAPI 3.0字段。当前支持普通对象、字符串/数字/布尔、枚举/基础字面量、数组、判别联合、可选/可空/默认值和已列明的基础校验；未知类型、refine/transform等额外逻辑明确拒绝，不静默丢规则。字段默认值须是可序列化纯值；业务前提仍在操作说明中表达。实际消费者见[工单HTTP合同及生成器](../example-tickets-core/src/openapi.ts)，Controller同片核对路径、输入与输出，生成成功不代表接口已经部署。

保留 Rental 旧路径时，受控宿主可给检查器/组合器传入属于该 Core 的精确 `METHOD /path` 白名单；这个例外由宿主维护，不在 Core 清单中提供，也不会创建或放宽任何路由授权。静态检查命令默认使用新 Core 命名空间。原组合通过[同源文档适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/contracts/openapi-document.ts)维持原 operationId、schema 名称及已挂载旧路径，兼容映射不改变原接口授权。

## 提供服务端贡献

包的 `entries.server` 指向本 Core 的服务端入口。受控宿主从该入口直接导入真实实现，并把实例作为 `CoreServerRegistration.server` 传给 `registerCoreServers(registrations, hostVersions)`。检查器没有 `load(path)`，不会拿清单中的字符串直接执行代码。

[服务端合同](src/server.ts)要求贡献的 `coreId`、`implementationVersion` 与清单一致。它只承担公共生命周期需要的窄接点，订单、工单等业务 API 继续使用各自的类型化 Controller/应用服务。

| 接点 | Core 提供什么 | 宿主负责什么 |
| --- | --- | --- |
| `resolveScope` | 根据当前主体验证本 Core 的租户/容器范围，返回绑定、拒绝或未建立绑定 | 原认证、租户 Core 授权、适用成员分配；不能把客户端提交的标识视为可信身份 |
| `readReadiness` | 读取当前业务配置，返回就绪、明确缺项或不可用 | 分别表达授权、绑定和业务就绪，不因注册成功就显示业务可用 |
| `initialization`，可选 | 仅需要初始业务事实时提供；用 `defineCoreInitializer` 按自己的 schema 解析输入一次 | 锁定原操作、当前权限和候选绑定，在同一事务内写绑定、业务初始事实及审计；提交后发布可见变化 |
| `assessRemoval`，可选 | 返回在途、unknown、回调、作业和历史读取阻碍 | 汇合平台自身依赖；缺少检查器或存在阻碍时不能移除代码 |

`registerCoreServers` 支持空组合和多个不同 Core，检查失败返回 `issues`，不会返回部分注册表；成功返回 `registrations`。注册不会调用上述业务方法，也不会创建数据库记录、路由、定时任务或 AI 工具。实际 Nest 组合与持久化由[公共 Core 宿主](../platform-core-host/README.md)和所选 Core 适配供给。注册函数本身不办理初始化、迁移或代码加载。

需要任务推进的 Core 可以从 `@rental-os/platform-server/ai-runtime` 使用原公共 Runner，把自己的受控工具接到业务效果端口，由宿主供给当前授权、正式计划、原租约、仓储和累计资源。这个入口不依赖 Rental，工具发布、模型 Gateway 和业务批准仍按各自实际接点办理；没有 AI 贡献的 Core 不需要实现这些端口。[公共任务 Runner 接入](../platform-server/src/ai-runtime/README.md)

若原人类回答直接完成一个已声明的方案交付，Core 可接 `@rental-os/ai-native-server/task-transitions` 的[原输入交付参加者](../ai-native-server/README.md#原输入交付的-core-接入)：平台维护任务状态、计量和事件，Core 核自己的权限、原输入及原业务收据。必须使用同一已持有的事务参加者，不能把模型判断、对象ID或页面完成状态当作证据；正式业务提交、多个条件和外部终态不会自动获准。未接真实权威的 Core 保持不可用，无须复制 Rental 的状态机。

目标条件的只读核验沿 `@rental-os/ai-native-server/task-observation` 的[公共核验读取器](../ai-native-server/README.md#目标结果核验的-core-接入)。Core 按准确能力／版本、证据规则和工具登记原事实读取器；平台复用原计划、Step／Artifact、当前读权和交付前复读，不包含行业判断。未登记来源不可核实，历史规则不随当前 Core 版本静默替换。部分来源故障只撤下对应证明，权限或版本冲突撤下整份观察。它不完成 Task、不结金融账，也不凭 `external_terminal` 条件声明推断外部终态。

[授权与生命周期 schema](src/lifecycle.ts)分别定义租户 Core 授权、成员分配、绑定、就绪和原操作引用。已保存事实的修订从 1 开始；变更请求的 `expectedRevision=0` 只表示记录尚不存在。成员分配请求不包含 `tenantId`，由当前租户身份确定管理边界。合同不定义 Core 独立到期日，统一期限继续由原订阅服务维护。

`CorePrincipal` 仅是原认证服务解析后的主体定位，不携带可自报的权限数组。`CoreTransaction` 是宿主事务回调内的临时句柄，适配器只解析成当前 Core 的受限仓储，回调结束后失效；类型标记不能替代运行时校验。[平台绑定适配](../core-host/README.md#首次绑定与原结果)已有同事务初始化及私有句柄解析，实际宿主必须供给原身份与当前部署，缺失时不得以清单或本地缓存补授权。

停用只关闭对应普通业务和新 Agent 任务；数据、绑定、成员撤权及原收据继续保留。恢复先读取原绑定并复核当前条件，不调用首次初始化。`CoreOperationReference` 只定位原操作，不能根据超时、程序重启或再次开通认定旧操作未执行。

## 登记Core的HTTP政策

Core从实际接口方法/路径及权限声明生成 `CoreHttpContribution`，宿主调用 `registerCoreHttpRoutes([{ manifest, contribution }])`。每条声明本Core相对路径、精确动作权限、原认证audiences、business/original_receipt及是否新增业务；注册不调用Controller、授权角色或执行业务。[HTTP政策合同](src/http.ts)

结果成功时提供 `registry.resolve(method, path, audience)`，path为原宿主归一、剥离 `/api`后的路径。未知方法/路径/分面不返回政策；同一路径参数与静态段重叠、重复标识、未声明权限或错误Core/版本拒绝，失败不返回部分目录。大小写匹配和GET的隐式HEAD沿原Express语义，GET/HEAD政策不得重叠；参数值仍由所属Controller/schema校验。旧Rental路径沿原兼容政策，新Core不声明旧路由例外。

[工单示范](../example-tickets-core/src/http.ts)的 `createTicketsHttpContribution()`直接从TICKETS_HTTP生成九条政策，Nest和OpenAPI仍消费同一声明；分页与旧数组读取共享本Core读取权限。实际部署目录在创建时通过可选 `http`接收贡献，主应用Guard统一消费目录及当前原身份准入；新增Core无需修改Guard内的逐业务判断。未知政策或无贡献的路径保持原默认拒绝。[宿主接线](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/core-host/README.md#core业务http准入)

## Core 管理 HTTP 合同

`CORE_MANAGEMENT_HTTP`给出当前平台管理面的十四个操作，Controller和 `createCoreManagementOpenApi()` 共用同一份方法/路径与schema。前缀为 `/api/platform/core-host`，目录、授权/成员/绑定变更、部署准入、当前事实、原操作收据及移除预检分别有自己的入口。[HTTP合同](src/management-http.ts) · [接口资料生成器](src/management-openapi.ts)

| 操作 | 方法与相对路径 | 原管理要求 |
| --- | --- | --- |
| 当前Core登记目录 | GET `registered` | SaaS管理员与租户管理权 |
| 租户Core开通/停用 | POST `tenant-grants` | SaaS管理员与租户管理权 |
| 成员Core分配/撤回 | POST `member-assignments` | 本租户账号管理权 |
| 首次绑定/复用绑定 | POST `bindings` | 本租户管理权、当前Core/成员使用权和初始化范围 |
| 原初始化操作只读核对 | POST `binding-operations/read` | 当前租户管理权与本人原操作 |
| 当前租户Core授权及修订 | POST `tenant-grants/read` | SaaS管理员与租户管理权 |
| 当前成员Core分配及修订 | POST `member-assignments/read` | 本租户账号管理权 |
| 当前Core范围绑定及修订 | POST `bindings/read` | 本租户管理权 |
| 原租户Core授权操作只读核对 | POST `tenant-grant-operations/read` | 当前SaaS管理权与本人原操作 |
| 原成员Core分配操作只读核对 | POST `member-assignment-operations/read` | 当前租户管理权与本人对该成员的原操作 |
| Core移除阻碍只读预检 | POST `removal/read` | 当前SaaS管理员与租户管理权限 |
| 登记/变更当前部署的Core准入 | POST `deployment-admission` | 当前SaaS主体与 `system:tenant:manage` |
| 当前部署的Core准入及修订 | POST `deployment-admission/read` | 当前SaaS主体与 `system:tenant:manage` |
| 原部署准入操作只读核对 | POST `deployment-admission-operations/read` | 当前SaaS主体、`system:tenant:manage` 与本人原操作 |

`coreManagementHttpPolicy`用于原Guard消费准确方法/路径的管理政策。当前API有对应Controller/原主体服务组合，实际主Guard/AppModule接线沿PCH宿主片办理。[API适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/core-host/README.md)

成功响应沿原 `{ data, requestId }` 信封，原键冲突与对象修订冲突返回409，当前权限不足403，部署/数据未就绪503，输入400和会话401分别表达。初始化配置由所选Core自己的schema解析，接口资料链接该Core配置说明。目录投影只给正式显示字段，完整清单沿受控注册维护。

提交管理变更前，页面先使用对应只读入口取得当前修订。返回 `recorded` 时使用事实中的 `revision`，尚未建立记录返回 `unavailable`，初次变更使用0。读取始终核当前主体和管理权限，停用/撤回状态及旧收据仍各自保留。绑定读取按租户/Core/容器定位，原操作核对继续使用单独的原收据入口。

变更结果未知时，保存原operationId并调用对应的原操作只读入口。`recorded`返回原操作结果，之后另读当前事实；`unavailable`只表示暂未取得收据，不证明旧操作未提交，不能自动重发。原结果读取不创建锁行、事实或审计。[后台管理适配](../platform-admin/src/core/README.md#管理core开通与成员分配)提供相同流程。

移除预检读取 `CoreRemovalObservation`，状态为blocked或clear。Core的assessRemoval与平台实际准入/任务/回调/作业/历史依赖共同核对；缺检查器、未确认停新或依赖不完整均blocked。clear只说明当前只读观察无阻碍，实际部署须复核并执行停新/排空，不是删除/迁移许可，也不删除业务数据。[宿主检查](../core-host/README.md#移除代码前读取依赖)

## 读取当前成员可用的Core

`GET /api/platform/core-host/session-context`返回当前operator会话的Core目录，合同为 `CORE_SESSION_HTTP` 和 `CoreSessionContextSchema`。只投影本人获分配且租户已开通的已登记Core、原授权/成员修订及当前角色持有的本Core精确权限；租户管理者另得到可分配候选，候选不授予本人业务使用权。[会话目录合同](src/session-http.ts)

`cores=[]`是合法结果。`tenantHasRegisteredGrant=false`表示当前租户没有已登记Core的开通授权，可提示联系SaaS管理员；为true且本人集合为空时可提示联系租户管理员分配。部署、绑定、业务就绪与对象范围由各自真实接点继续核验，目录不声称所有业务已经可执行。`canUseCorePage(context, coreId, permissions)`只检查当前目录中的成员使用权和精确页面权限，宿主还须核定其余准入条件。

接口资料由 `createCoreSessionOpenApi()` 同源生成。实际原会话读取与独立Controller已提供，原Guard须将这一条GET明确登记为已登录operator的自助入口，主AppModule和OpenAPI总组合仍沿宿主公共窗口办理。SaaS全部登记目录与租户成员自助目录分别使用各自入口。

## 读取Core范围与业务就绪

`POST /api/platform/core-host/scope/read`接收 `coreId` 与Core需要时的 `container`，主体由原会话确定。返回unbound或bound；bound包含当前绑定及Core真实返回的ready/configuration_required/unavailable。读取不会首次初始化、补默认配置或执行业务。[范围HTTP合同](src/scope-http.ts) · [服务端范围合同](src/server.ts)

宿主先核当前成员使用权，再调用已登记Core的 `resolveScope` 和 `readReadiness`，返回前重新核原身份/授权和绑定修订、数据版本。Core返回绑定必须属于原租户和所选范围。范围服务拥有自己的事务，宿主不在调用它时跨事务持有人员锁；最终业务请求仍须原Guard/服务端再次授权。`createCoreScopeOpenApi()`提供同源接口资料，主组合/Guard接线沿公共窗口办理。[API适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/core-host/README.md#当前core范围与就绪)

## 声明页面与操作

### 后台接入的职责边界

Core 只声明本域页面、导航描述、业务权限与动作。独立宿主通过 `registerCoreAdminPages`、`createPlatformAdminApplication` 和正式 `Shell` / `getCoreContainer` 接点装配；安装 Core 不授予修改底座源码的权限。发现公共容器或设置入口缺失时，先核实际安装的底座提交、标准包、部署锁和浏览器加载产物，再在底座修复公共问题，不在 Core 中复制一套外壳、CSS 或认证来补洞。

- **公共外壳由底座拥有。** 左栏、面包屑及主操作栏、右侧工作区的背景/边框/圆角、收展、账号菜单与版本标识均沿公共组件。页面只填业务正文和已有动作槽；不能自行移除内容容器、覆盖全局面板样式或给整页再套一层替代外壳。自定义 `layout.wrapContent` 属宿主责任，须保留同等容器和布局语义，不能返回裸正文造成默认样式失效。
- **公共设置随底座保留。** 登录成员能打开个人外观、动效和音效；租户圆角等共享设置另核当前管理权限。Core 的角色/菜单不能隐藏整张个人设置页，也不能以放开个人设置为由放开租户配置写权。
- **视觉与会话保持同源。** 页面通过 `@rental-os/platform-admin/ui`、`/core` 和 `/styles` 消费组件、表格、主题、间距及动作生命周期。不修改 vendor、不复制底座设计变量，不创建第二份登录、token 存储、刷新运输或查询缓存。
- **UI 由底座统一接管。** Core 不建立自己的主题、按钮色板、圆角、字号、间距或动效体系。主操作、次操作、危险操作使用公共按钮的语义属性；不得以 inline style、utility class 或 Core 全局 CSS 覆盖其颜色、hover、focus、disabled、loading 等状态。业务状态色和图表色只从底座语义 token 或正式适配取得，不能用固定红／绿／蓝代替状态。新增业务布局样式须在本 Core 命名空间内，只消费已有 token；缺少语义先扩展底座正式出口，不从 vendor 或底座内部深层路径取值。具体入口与示例见 [UI 与 token 接入](../platform-admin/src/core/README.md#ui-与-token-接入)。
- **版本来自已安装材料。** 底座显示自身构建版本；每个 Core 显示其已核清单的实现版本。不可用底座版本代替 Core 版本，或用活动源码/手填版本冒充浏览器实际安装的包。
- **多 Core 必须完整装配。** 后端与前端核同一部署锁；前端登记每个已选 Core 的实际页面贡献、必要 Provider 和当前范围。只给 API 加第二个 Core、后台仍只有第一个 Core 的页面，不算完成。一个 Core 一组自有表和前进迁移，底座公共表共用；不得让 Core 覆盖其他 Core 的表或直接用对方内部表代替受权接口。
- **Core 与空间分层切换。** 底座选择当前获权 Core，左栏只呈现其业务菜单；公共管理和显式跨 Core 协作独立保留。每个 Core 的空间由所属受权适配供给并分别保留，不能把第一个 Core 的空间标题／ID套给其他 Core。租户级 Core 不虚构空间。切换偏好仅用于定位，选项、直接链接及每次业务请求仍复核当前授权；撤权或失效偏好不得恢复旧访问。
- **本地开发入口显式选装。** 快捷填号、演示密码设置沿原宿主公开接口与服务端环境门禁，只对负责人指定的本地开发环境启用。不把演示账号、密码、数据库种子或密码重置后门加入 Core 标准包。

交付前须在真实安装宿主同时检查：右侧容器的实际背景/边界/圆角与收展、深浅及窄屏、个人设置可达与租户设置权限、底座及各 Core 独立版本、全部已选 Core 的菜单/页面、当前用户切换与撤权。使用原组件和原 API 核行为；构建成功、类型通过或单页截图不能代替该组接入验收。[React 接入细则](../platform-admin/src/core/README.md#宿主只装配一次) · [公共后台组件规范](../platform-admin/AGENTS.md)

[页面合同](src/admin.ts)已提供 `CorePageDescriptorSchema`、`CoreAdminContribution`、`CorePageAction` 和 `registerCoreAdminPages`。路由描述中的ID/局部路径、名称、可选父级与菜单、权限是同一份数据；组件由Core代码直接绑定。统一注册后路径位于 `/cores/<id>/...`，重复页面、同形路径、缺上级/循环或清单未声明的权限会拒绝，失败不返回部分注册表。

`purpose: "configuration"`仅用于Core自己的配置页面，获权且范围读取成功后可在未绑定/未就绪时进入；默认页面要求真实ready。`coreNavigationEntries`从当前本人Core/页面权限过滤菜单，`coreBreadcrumbEntries`沿同一父级链生成名称与允许的链接，无权父级不带可访问链接。[导航生成](src/navigation.ts) · [React路由适配](../platform-admin/src/core/README.md#宿主只装配一次)

`purpose: "original_read"` 声明受信任的独立原记录读页；该组件只能消费所属 Core 已审核的只读端口，不挂载新建、审批执行、恢复或显示回报器。原服务端必须在读取前后复核当前身份、精确权限、容器/字段/对象范围及撤权，并明确允许暂停新业务后的该项读取；HTTP 方法、UI 禁用或此标签本身均不是服务端授权。`canReadCorePage` 仅检查当前仍启用的租户授权、成员分配、页权限及已知 `accepting`/`stopped` 部署状态，`unknown` 拒绝。`canUseCorePage` 保持原执行准入，停新不放开普通页面。

普通页面可用 `originalReadPage: "本Core原记录页ID"` 声明停新或配置未齐时的详情回退。注册要求目标为独立原记录读页、对象参数完全相同且不能继续回跳；路由保留原定位参数。历史页不读取或伪造新业务 readiness/binding，其原端口独立重新授权实际范围。`coreOriginalReadPage`/`coreAccessiblePage` 供当前注册表的只读来源和导航消费；不能用它们代替新业务授权。实际消费者见 [Rental 原任务页](../rental-core/admin/task-center/OriginalTaskPage.tsx)。禁用租户 Core 授权后少数精确收据的服务端恢复特例不扩大为本目录的历史列表权限。

原通知或审核列表可在同一页面描述中声明 `workEntry: { kind: "notifications" | "approvals", data? }`，由公共工作台汇集入口。`data` 是该页所需的可读数据版本范围（`minInclusive`/`maxExclusive`）；不声明时仍须原 Core 绑定及就绪。入口不能指向配置页或带对象参数的详情页，缺省不参与聚合。平台沿原成员/页面权限、当前范围和声明版本判断可达性，点击再次核验；登记不授予额外权限、不创建通知或审批副本，也不能用平台管理通知日志代替普通成员收件箱。[接入与处理边界](../platform-admin/src/core/README.md#通知与审批入口)

例如，工单的路由元数据可以写成下面这样；这里只演示已实现schema的描述，不是完整可运行页面。

```ts
const route = CorePageDescriptorSchema.parse({
  id: "tickets",
  path: "/tickets",
  title: { default: "工单", translations: { "en-US": "Tickets" } },
  menu: {},
  permissions: [{ resource: "ticket", action: "read" }]
});
// 在本Core中绑定实际组件：{ ...route, component: TicketsPage }
```

每个页面只声明自己的操作，`CorePageAction`区分四类。

| kind | Core提供 | 框架适配应采用的既有行为 |
| --- | --- | --- |
| `navigate` | 已登记页面目标及参数 | 导航，不显示业务写入成功 |
| `open` | 打开本页表单/弹窗的方法 | 只打开，不提前提交 |
| `command` | 返回真实Promise的业务方法，可选确认内容 | 既有动作/确认按钮、加载/结果反馈及重复点击保护 |
| `save` | 本页Form及有明确字段类型的onSave | 原SaveButton先校验再单次保存，与回车提交共用 |

例如“新建工单”是 `kind: "open"`，由本页提供 `open`，`emphasis: "primary"` 表达主操作；无需自行指定CSS。动作可声明附加权限和当前不可用原因。`resolveCorePageLocation`只按已登记目标编码参数，不能导航任意外部URL；注册或路径存在均不授予当前用户访问权。

React 的 `CoreAdminPageAction` 还可声明 `slot`。省略时使用主操作栏，返回用 `"navigation"`，刷新等工具用 `"tools"`，都保留同一权限与页面生命周期。Base0.1.9 提供 `"content:<名称>"` 正文槽位，动作声明 `slot: "content:quote"`，同一 `CorePage` 的卡片中用 `<CorePageActions slot="content:quote" />` 放置该动作。`CorePageActions` 与 `CoreAdminActionSlot` 从 `@rental-os/platform-admin/core` 正式导入，使用正文槽位的 Core 在 `compatibility.platform.minInclusive` 声明至少 `"0.1.9"`。页签和查询视图交给 `CorePage.view`，需要同行工具时使用 `toolsPlacement="view"`。能力查询使用 `--query CorePageActions` 或 `--query CoreAdminActionSlot` 定位正式出口、源码与资料。[正文动作例子](../platform-admin/src/core/README.md)

描述、注册、路径解析和[公共React页面适配](../platform-admin/src/core/index.ts)由同一合同提供。零Core、工单及Rental宿主共用公共应用工厂、页面注册表及授权目录；左栏、面包屑行、铃铛、休息和收展由公共壳提供。没有业务工作区时，收展按钮仍可打开准确空态。Rental旧深链接通过受控兼容入口使用自身当前身份。字段类型、动态动作和表单Promise留在Core/React代码中，API和数据库继续核验当前主体与业务范围。

Rental 的商品、订单、养护、会员及经营页面通过 `createRentalAdminContribution(version, contexts)` 合入同一 Core。工作台和报表由 `useOperationsContext` 提供当前会话、业务范围、客户预览与已认证的 JSON / CSV 请求，页面复用同一外壳和原按钮；无需修改底座内部。[统一贡献](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/index.tsx) · [工作台三步接入与原权限](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/operations/README.md#接入与旧宿主)

Rental 的会员、渠道等页面使用独立租户绑定；订单等空间业务使用 `rental-workspace` 容器绑定。标准 [服务端贡献](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/server.ts) 和 [平台适配](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/platform-host.ts) 共用原当前账号、Core 授权、成员分配及绑定，空间业务额外核原空间成员和已保存配置。宿主供给同一数据库及真实部署观察，组合工厂本身不创建空间或开通租户。[原组合工厂](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/core-host/original-rental.ts)

## 组合 Prisma 源码

使用 Prisma 的宿主从 `@rental-os/core-contracts/prisma` 导入 `composeCorePrismaSchema`，传入公共源码和所选 Core 的贡献。

```ts
const schema = composeCorePrismaSchema(publicSchema, [
  { id: manifest.id, schema: coreSchema, publicRelations },
]);
```

Core 提供自己的 `model` / `enum`。`publicRelations` 按公共模型名列出需要追加的关系字段，例如 `{ Tenant: ["tickets Ticket[]"] }`；关系目标必须属于这个 Core，公共列、默认值、索引及生成器仍由底座维护。字段、模型或 Core 标识重复，覆盖公共声明或包含未知顶层语句时，组合在生成客户端前拒绝。空贡献数组生成公共源码，多个 Core 复用同一入口。

公共表需要追加真实外键时，宿主从已校验的 Core 迁移调用 `postgresForeignKeyExtension(sql)`，将结果传给 `createPublicPlatformDataPlan(keys)`。结构观察会核对这些约束的原列、目标与删除/更新规则；额外外键或缺少所选约束都不能冒充就绪。[结构接点](../platform-core-host/src/postgres-structure.ts) · [公共数据计划](../../apps/platform-api/src/platform-data.ts)

组合函数只返回源码。宿主在自己的客户端输出目录执行原 Prisma 校验与生成，部署迁移仍从固定包和版本锁准备；既有组合库继续核原迁移账与历史恢复依据。[源码](src/prisma.ts) · [迁移准备](src/deployment.ts)

Rental 已提供自己的完整业务 schema、关系贡献和 PostgreSQL 数据计划。宿主用 `createRentalPrismaContribution` 组合源码，将 `createRentalPostgresDataPlan().publicForeignKeys` 交给公共计划，再用两份计划观察原迁移账；Core 作者无需将业务模型复制到平台 schema。[Rental三步数据接入](../rental-core/prisma/README.md)

## 分别更新底座或一个 Core

底座与 Core 的关系类似操作系统与应用。Core 基于底座的正式 API 和公开能力扩展，底座与 Core 分别维护、发布和更新版本。

<a id="stable-release-source"></a>
### 更名后的稳定发行来源

官方底座的发行身份继续使用 `source.repository = "https://github.com/JinPen-G/Nativark"`，后续新版本也保持该值。源码 clone、浏览和品牌显示使用 `JinPen-G/Zelo`；两者用途不同。`source.commit` 始终是本次实际发行的完整 Git 提交，版本和摘要必须对应新包。首次安装和已有 Nativark 来源安装使用相同的官方发行身份，避免下一次更新因品牌更名更换信任来源。

维护者先在 Zelo 仓库固定已提交源码和新的发行版本，按本文开头 `export:platform --repository https://github.com/JinPen-G/Nativark --commit <完整SHA>` 导出，再按宿主原打包步骤生成同源运行包并发布新版本。生成的 `platform.source.json`、发行资料及候选锁须保持该稳定来源，不覆盖旧版本资产、Tag 或历史收据。示例只说明发行规则，不表示已有未发布版本可下载安装。

已有安装按以下步骤前进：

1. 读取原活动锁的 `platform.source.repository`。值为上述 Nativark 来源时，选择同来源的新官方底座包，核实际发行提交与 SHA-256；Core 包、用户配置、授权和历史数据沿原引用保留。
2. 从新包实际资料形成 `{ "kind": "platform", "release": <新底座发行资料> }`，并从目标环境原数据观察接点取得当前迁移账。用下方 `plan-update.js <当前锁JSON> <升级请求JSON> <数据观察JSON> --json` 预检；只有得到合法候选后，才沿原四步部署交接构建、迁移和切换。
3. 返回 `source_conflict` 时停止采用该候选。不要手改活动锁、伪造包来源或把新旧 URL 加入任意等价表；先选择与原安装相同稳定来源的发行。若已有自建安装曾使用 Zelo 或其他来源，需要由该来源维护者提供同来源的新发行；跨来源迁移目前没有自动协议，必须另行核定可信来源、原锁、数据和审计方案。

`source_conflict` 比较及历史 Nativark 包/锁保持原样，GitHub 仓库重定向也不会自动获得来源迁移权。独立 Core 继续使用各自原发行仓库标识，不因底座改名重写 Core 清单。[实际来源检查](src/update.ts) · [固定源码导出](src/export-platform.ts) · [原部署交接](../platform-core-host/src/core-package-preparation/README.md)

### 依赖公共数据能力的新装迁移

业务扩展依赖公共能力所建表时，通过[分阶段准备器](src/deployment.ts)锁定原 Core 和能力的前置版本、迁移 ID 及摘要。原公共、Core、能力的目录与摘要不改；新增扩展按 `post-capability.<coreId>.<migrationId>` 放在它们之后，回执保留实际所有者、固定来源、原文件与 `_prisma_migrations` 账名。

`lockVersion: 2` 目前只供新装材料准备。旧运行与升级入口会拒绝这类锁；存量库继续使用 original lock 和原账，不能把旧执行记录替换成新装初始迁移。宿主仍须完成自己的部署与物理核验。

### 已有标准安装追加可选能力

从 `@rental-os/core-contracts/capability-activation` 使用[存量准备器](src/capability-activation.ts)。输入包括原 v1 锁、完整成功原账、同次物理基线、全部原 Core 包、新增能力包及必要的 Core 自有后置扩展。输出为独立 `lockVersion: 3`、完整迁移目录和 `pending` 新增清单，状态仍为 `prepared / pending`。普通 v1 和新装 v2 读取器继续拒绝 v3，不将新候选当成已经部署。

该入口保持底座、Core 和已装能力的版本、来源、包摘要与 SQL 不变；只追加未选择的能力。历史跨模块顺序按原账保留，每个模块内部顺序仍须准确匹配原合同。新目录必须位于旧目录链之后，不能夹带 Core 升级、移除功能、转换 mixed 库或修补未知账。原账记录的 ID、名称、摘要及起止时间进入固定选择，失败、未完成、重复、回退或未知记录均拒绝准备，不能伪造或 `resolve` 为完成。

生产者使用[原账与物理基线读取器](../core-host/src/postgres-capability-activation.ts)，在同一受控事务取得观察，迁移前重新核对。准备材料不提供执行许可，不替代备份、迁移排他窗口、实际新增 SQL 的批准及同源 Client 构建；读取前后核账不能单独证明没有并发 DDL。新增能力后置扩展仍由其 Core 维护，不将行业表放入公共平台。

只读安装接口复用 [`phased-installation`](src/phased-installation.ts) 正式出口：`CoreInstallationLockSchema` 保留完整 v2 或 v3，原 v2 封套兼容。v3 的 `database.originalMigrations` 必须来自本次原库读取并与锁内历史身份逐项一致；缺失或冲突不能判定数据就绪。诊断还须逐项核全部实际包、登记、Client、后置物理版本及各 Core 初始化，不把某个行业的成功当作整组成功。`platform-doctor --service` 使用相同合同，不把 `base` 交给普通升级执行器。

`initialization.cores[].scope` 区分安装级 `installation` 与业务绑定级 `binding`，省略时保持旧的安装级语义。范围由可信宿主按所选固定 Core 的实际初始化职责声明，不能由客户端选择或从表存在推断。绑定级在安装观察中必须保持 `state/receipt: not_checked`，不得携带改密结论；它不阻断安装完成，但业务可用性仍须另读当前成员的 Core scope、权限与配置。安装级缺读口或缺选中 Core 仍阻止就绪，平台账号始终须按原主体和审计核验。

同一正式出口的 `createCoreInstallationPreparation({ lock, files })` 供各宿主在原组合器产出完整 schema 后生成通用准备清单，合同为 `CoreInstallationPreparationSchema`。它逐项核完整锁原文、PostgreSQL 迁移锁、全部 SQL 原摘要及 v3 历史身份，拒绝漏项、额外文件、重复目录和越限材料；安装方式从完整锁推导。它只在内存描述实际候选字节，不写库、不生成构建上下文或实际迁移收据，`prepared / pending` 不表示已启用。宿主仍须核 schema 的正式来源、实际 Client、同源运行包、当前授权和原库状态。该准备契约不依赖任何业务 Core。

### 核对旧 Rental 混合库

以下保留 [46db0945 固定版本的历史预检](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/scripts/check-rental-legacy-migrations.cjs)。原 MySQL 8.4 已归档，命令与结构参照仅用于核查该历史版本；当前 PostgreSQL 17 新装使用自己的空 schema 基线与原迁移账，不套用这组旧库材料。

从与原镜像同版的备份恢复隔离库后，用[旧库预检](../../scripts/check-rental-legacy-migrations.cjs)识别已知的 260 或 263 条原迁移账。使用能够观察完整结构元数据的连接，采集期间停止结构变更。命令只读迁移账及 MySQL 结构；历史 B02 来源只读取数量。

```sh
set -o pipefail
node scripts/check-rental-legacy-migrations.cjs --sql \
  | mysql --defaults-file="$readonlyClientConfig" --database="$restoredDb" \
      --batch --raw --skip-column-names --default-character-set=utf8mb4 \
  | node scripts/check-rental-legacy-migrations.cjs --check
```

`forward_plan` 仅列出固定旧组合的三条待执行原 SQL；`mixed_current` 表示完整 263 条原账和物理结构吻合。两种结果均为预检（退出码 `0`），不批准升级，也不允许换成 v2。`1` 表示账、已知恢复记录或结构不吻合，`2` 表示读取或输入错误。预检使用 Linux MySQL 8.4.11 的固定结构参照；其他补丁版本产生结构指纹差异时须核清差异，不能用当前结构替换参照来通过预检。实际切换还要用固定 API/Web 镜像和同版备份验证业务读写及回退，原账继续保留。

### 通用升级预检

底座默认保持既有公开 API 兼容。废弃或移除旧 API 时，发行说明须写清兼容范围、废弃说明和迁移方法，兼容承诺以声明范围为准。当前装配按 Core 的 `compatibility.platform`、`compatibility.contract`、`runtime.node` 和必需能力版本预检，区间采用 `minInclusive` / `maxExclusive`。[组合预检](src/compatibility.ts) · [版本范围](src/version.ts)

先构建本包，再用实际发行元数据和迁移账快照执行只读预检。

底座源码发行版本取[根包](../../package.json)的 `version`；Core 实现版本取自己的正式清单，Rental 的来源是[发行身份](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/core-identity.ts)。源码或产物变化时使用新发行版本，合同与数据版本按各自变化维护。只更新底座时复用原 Core 包、提交和摘要；只更新一个 Core 时保留原底座与其他 Core 的固定引用，避免把未变更模块按新仓库提交重新打包。

```sh
node packages/core-contracts/dist/plan-update.js <当前锁JSON> <升级请求JSON> <数据观察JSON> --json
```

三份输入分别按[升级合同](src/update.ts)中的 `CoreDeploymentLockSchema`、`CoreUpdateRequestSchema`、`CoreDataObservationSchema` 解析。当前锁固定底座与每个 Core 的发行版本、提交、包摘要及兼容资料；升级请求选择 `platform`、一个 `core`，或已选装的一个 `platform-capability`。数据观察由目标环境原迁移账提供，包含实际数据版本与有序迁移摘要，不能复制清单当作数据库已完成的证明。本命令不连接数据库。

检查依次核对来源与不可变发行、全部选中模块的版本兼容、数据可读性和迁移历史。已发布迁移只追加，不能改原文件、顺序或摘要。若有新迁移，实际数据须先处于当前发行的完整基线，数据版本必须前进；中断或记录矛盾时先核对原迁移，不自动重做。

普通更新保留Core的业务范围声明及原绑定。租户范围与容器范围互换、容器类型更名，以及增加或取消 `tenantScope` 都返回 `scope_changed`，即使实现和数据版本前进也不能借这一入口转换。需要改变范围时，先核定原绑定、数据和权限的专门迁移方案；兼容的同范围修复继续按原更新路径办理。

新宿主的迁移观察还提供 `execution`。原迁移账和物理结构核同后使用 `state: "ready"`，执行中、失败和未知分别使用 `running`、`failed`、`unknown`，携带原迁移标识/摘要，以及已知的语句进度、物理观察摘要和固定恢复SQL。出现未完成状态时预检返回 `migration_incomplete`，原DDL部分提交必须先根据真实结构与原执行收据处理。恢复SQL来源和摘要须核定后按目标环境授权执行，完成物理回读和原迁移账登记后重新观察。旧调用方的缺省字段沿原完整基线约束兼容，新宿主始终显式提供状态。[迁移观察合同](src/update.ts)

成功结果的 `status` 分为 `unchanged`、`candidate`、`migration_required`。`candidate` 是返回值中的新锁，原输入文件及未选择更新的 Core／能力保持；`migrations` 指出所属模块和待执行链，不表示已经应用。`owner=platform` 表示底座，`owner=core:<id>` 表示业务 Core，`owner=platform-capability:<id>` 表示选装公共数据能力，名称相同也不混用。

| 拒绝结果 | 需要处理的内容 |
| --- | --- |
| `source_conflict` / `release_changed` / `release_metadata_changed` | 核对原来源；同版本提交、包摘要或元数据变造须重新发布新版本 |
| `core_not_installed` / `core_identity` | 新增 Core 先走安装；更新不能换成另一 Core |
| `capability_not_installed` / `capability_identity` | 新增公共数据能力须先准备固定包和组合，不能借更新更换能力标识 |
| `scope_changed` | 业务范围或容器类型改变须先核定原绑定、数据和权限迁移，不能作为普通版本更新 |
| `platform_version` / `contract_version` / `missing_capability` | 核对整个候选组合的兼容范围与必要公共能力 |
| `data_unavailable` / `data_observation_conflict` | 从真实迁移账取得完整一致的版本与摘要 |
| `migration_changed` / `migration_history` / `migration_baseline` | 原迁移链须不可变；先核对历史或未完成迁移 |
| `migration_incomplete` | 原迁移仍在执行、失败或未知，先核物理状态及固定恢复条件，完成后重新读取迁移账 |
| `other_module_not_ready` | 当前其他模块的迁移未完成，不能借此次更新一并隐式升级 |
| `release_rollback` / `data_rollback` | 使用已有验证的程序/数据恢复方案；这个命令只准备前进升级 |

退出码 `0` 表示预检通过，`1` 表示候选被拒绝，`2` 表示输入/用法或读取失败。这个阶段只输出候选，后续沿[已有四步部署交接](../platform-core-host/src/core-package-preparation/README.md)回读原准备SHA、保留原完整包与候选锁、生成宿主完整schema并核锁一致，再交原打包器；还须核对用户改动、在途/历史执行依赖，按授权执行迁移、组合构建与切换并取得实际验证。锁文件不存用户配置、Key 或租户授权；本工具不自动写文件或部署，也不能据此宣称更新已经成功。

### 选装公共数据能力

AI 等公共数据能力通过可省略的 `lock.dataCapabilities` 选择，单独固定版本、实际发行来源、完整包摘要、schema／迁移和公共／Core 数据前置。[能力合同](src/data-capability.ts)不将能力注册成业务 Core，也不发布业务工具或自动启动作业。旧锁省略此字段时保持原组合。

Node 出口 `@rental-os/core-contracts/platform-data-package` 提供 `readPlatformDataCapabilityPackage(directory, release)` 和 `requirePlatformDataCapabilityFiles(files, release)`，只读取明确文件、校验整个归档与逐文件摘要，不执行包代码或 SQL。宿主兼容检查使用 `coreDeploymentHostVersions(lock)`，数据前置使用 `checkPlatformDataCapabilities(lock)`；缺选装能力仍按原 `manifest.requires` 兼容规则拒绝。

两个读取入口对已展开的固定包使用同一归档核验。跨 Windows/Linux 读取时，仅兼容原确定性 gzip 头的 OS 字节 `10`/`3` 差异，文件集合、逐文件摘要及其余归档字节仍须匹配原发行。下载的压缩包始终由 `readCoreArchive` 按原完整字节 SHA-256 严格核验。

`createCoreMigrationDeployment({ lock, platform, cores, dataCapabilities })` 中的能力字节 Map 必须与锁中所选集合完整一致，部署顺序为公共 → `core.*` → `platform-capability.*`。能力迁移用自身 ID 命名空间，保留原摘要与顺序；未选材料、缺包或摘要变化都会拒绝。只有所选数据所有者的真实物理观察和原执行账均就绪，才通过宿主数据门禁。[迁移组合](src/deployment.ts) · [原账观察](../core-host/README.md#读取原迁移账与实际结构)

独立更新请求使用 `{ kind: "platform-capability", capabilityId, release }`，观察项位于 `dataCapabilities` 并包含必需的 `execution`。预检保留底座与其他 Core／能力，拒绝改写已发布迁移、同版本资料变造、降版、缺观察及unknown。[AI数据包示例](../ai-native-data/README.md)

### 显式按数据目标准备迁移

从同一 `@rental-os/core-contracts/deployment` 出口使用 `CoreDataTarget` 和 `createCoreMigrationDeploymentByTarget`。可信宿主必须提供与锁中 Core 集合完整对应的 `coreTargets: ReadonlyMap<string, CoreDataTarget>`；每个 Core 只能选择 `platform` 或自己的 `core:<id>`。目标是明确的部署选项，不从 URL、schema 名或包内容推断。原 `createCoreMigrationDeployment` 保持 L1 调用方式。

```ts
const bundles = createCoreMigrationDeploymentByTarget({
  lock, platform, cores, dataCapabilities, coreTargets,
});
const platformBundle = bundles.get("platform");
const coreBundle = bundles.get("core:example-tickets");
```

返回值按目标保存 `{ target, files, migrations }`，`migrations` 包含原所有者、ID、Prisma 账名和 SQL 摘要。每个 `files` 只含该目标的迁移，以及同一原完整锁和 PostgreSQL 迁移元文件。公共数据能力始终在平台目标；共享 Core 留在平台，独立 Core 的束不带平台或其他 Core 的 SQL。宿主分别选取独占的新候选目录，沿原 `writeCoreMigrationDeployment(directory, bundle.files)` 写入；迁移束本身不提供运行 Client 或执行许可。

准备先复用原完整包、锁、迁移顺序与字节检查，再核拆分目标的原建表材料和外键依赖。跨目标外键、固定关系 schema、缺同目标原表或无法静态核定的动态 SQL 均拒绝。能力材料的 Core 前置必须与能力同在平台；`postCapability` 仍保留原 v2 及原账名，其 Core 与能力分离时拒绝准备。未改写任何原迁移，当前 Rental 及其 AI 扩展仍只声明 L1 支持。

这只提供分目标材料与[原账观察接点](../core-host/README.md#显式按数据目标观察)。连接池、平台事实桥接、本地 Outbox、移除和恢复核验由宿主分别完成，不能据准备成功或自定义 schema 建表宣称 L2/L3 运行就绪。

## 生成随包指南与归档

`CORE_GUIDE.md` 从本README的五步快速入口和Agent模板生成。传入Core清单与含 `repository` / `commit` 的底座来源JSON。CLI在自身 `packages/core-contracts/dist` 所在的源码根执行 `git show`，该根须有来源JSON指定的提交及这份公开手册。使用底座归档时，先取得对应公开 Git 检出，并在该检出准备本包的锁定开发依赖和构建产物。[固定原文读取](src/generate-guide.ts)

在该 Git 检出根执行以下命令，将 `<完整SHA>` 替换为底座来源JSON中的同一提交。清单和来源JSON使用绝对路径。

```sh
git rev-parse --show-toplevel
git cat-file -e "<完整SHA>^{commit}"
git cat-file -e "<完整SHA>:packages/core-contracts/README.md"
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/generate-guide.js <Core清单JSON绝对路径> <底座来源JSON绝对路径>
```

命令只向标准输出写Markdown，不覆盖包内已有指南。程序内可从正式出口调用 `renderCoreGuide(manifest, guideDocument, platformSource)`。标准包资料可通过 `pinCoreDocumentationLinks` 单独指定包的源码来源，包内资料跟随Core提交，公共资料仍固定到底座支持提交；公开手册及源码引用固定到指定提交，服务端、后台、API及已声明可选贡献链接到包内入口。README/LICENSE也可从生成指南直接打开。缺少原文锚点会拒绝生成，指南保留对应版本的支持状态。页面接入见[公共后台包](../platform-admin/README.md)和本文页面声明章节。

打包时复用正式出口 `pinCoreDocumentationLinks(text, sourceFile, source)`，以原源码文件路径解释相对链接并固定到本次提交，保留外链、围栏及行内代码示例。抽出的章节锚点指回公开手册；完整README可传第四参数true保留本页锚点。链接越出固定源码仓库时拒绝，生成过程不访问网络或执行文档命令。[生成源码](src/guide.ts) · [工单打包消费者](../example-tickets-core/src/package.ts)

Node专用出口 `@rental-os/core-contracts/archive` 提供 `createCoreArchive(files)` 与 `readCoreArchive(bytes, expectedSha256)`，采用USTAR+gzip。相同文件按固定排序、权限和时间打包；校验整个压缩包SHA-256后返回内存文件。首版最多5000文件，包含清单、README/LICENSE/CORE_GUIDE.md、入口、迁移与资源的去重集合；清单资源和归档共用同一总数上限。单文件32MiB、解压总量128MiB，只接普通文件，不接PAX/软硬链接、目录条目、重复或越界路径。包内禁止实际 `.env`、Git元数据和node_modules；保留 `.env.example` 模板入口。

## 打包与本地安装准备

将清单中的入口、迁移和资源，以及README/LICENSE/CORE_GUIDE.md放在一个固定的Core交付目录。源文件、依赖声明及其他构建材料需要随包交付时，在清单`assets`显式列出；打包只读取声明集合，不扫描整个工作区。

```sh
node packages/core-contracts/dist/pack.js <Core交付目录> <新包路径.tgz> [宿主版本JSON]
node packages/core-contracts/dist/prepare-install.js <Core包.tgz> <SHA256> <既有独占待部署根目录> <宿主版本JSON>
```

输出包的父目录和待部署根目录须由部署者预先选定并存在，均使用不经过链接的普通目录。第一条命令拒绝覆盖已有包，输出JSON中的`sha256`用于第二条命令；第二条先检查整个压缩包、同一清单/文件/API规范及宿主兼容，全部通过后才写待部署目录。包不允许夹带未声明文件，不执行包内源码或安装脚本。

正式包的子路径类型同时通过exports/typesVersions提供，当前Node/CommonJS构建和NodeNext消费都从发布元数据定位，不使用深层源码别名。Node文件系统/归档接点仅从对应子路径导入，公共运行入口仍不加载这些开发工具。

准备结果为`prepared`或`already_prepared`，`deployment`始终为`pending`，并给出实际目录、Core ID、版本与摘要。目录使用该发行的完整摘要区分；重复操作核对原文件字节后复用，已有目录被用户修改、缺文件或出现链接时明确拒绝覆盖。失败只清理这次创建的暂存目录，不改活动组合或其他已准备版本。两个命令成功退出0，输入/兼容/文件失败退出1并在stderr说明原因；成功stdout只包含JSON。

程序调用使用Node专用`@rental-os/core-contracts/install`出口的`packCoreDirectory`和`prepareCoreInstall`。解包文件检查与原目录检查共用[包检查实现](src/package.ts)。此阶段已具备本地文件准备，后续仍需受控组合构建、迁移/数据核对、实际部署注册，再办理租户授权与成员分配；包完整性不能证明代码已经审核。

[工单示范](../example-tickets-core/README.md#构建与打包入口)提供pack:core命令，将固定源码构建、清单/API/手册生成及声明文件收集合成一个包。作者从同一标准复用所需步骤，平台安装仍只读检查标准文件，不执行包内打包命令或脚本。

## 从 GitHub 固定发行准备

Core 作者先按前面的命令生成标准包，文件命名为 `<Core ID>-<版本>.tgz`，例如 `example-tickets-0.1.1.tgz`。在公开仓库创建 `v0.1.1` Tag 和非预发行 Release，将这个包作为 Release 资产上传。同仓多个 Core 使用 `example-tickets/v0.1.1` 形式的独立 Tag；清单中的 `source.repository` 和 `source.commit` 对应该仓库和 Tag 实际指向的提交。包内清单可在构建阶段注入固定来源，避免用未提交工作区或 `target_commitish` 的分支名替代提交。

部署者先读取选定发行，将输出 JSON 保存为一份固定来源记录。下面的命令显式访问公开 GitHub，无需本机 Key；命令不读取环境变量或 Git 凭据来访问私有仓库。

```sh
node packages/core-contracts/dist/github-release.js inspect <owner/repo> <Core ID> <版本> [Tag]
node packages/core-contracts/dist/github-release.js prepare <固定Release JSON> <既有独占待部署根目录> <宿主版本JSON>
```

未传 Tag 时使用 `v<版本>`。`inspect` 输出源仓库、Core/版本/Tag、实际提交、Release/资产 ID、字节数及 GitHub 的 SHA-256 摘要。`prepare` 在下载前后分别回读固定资料，核对同一 Tag、Release 和资产，再将包传给原 `prepareCoreInstall`；包内 ID、版本、源仓库和提交必须完全相符。所有检查完成才写候选目录，结果仍为 `deployment=pending`，不会自动启动业务或覆盖当前组合。

| 获取结果 | 处理方式 |
| --- | --- |
| 缺固定资产/摘要、草稿或预发行 | 上传上述命名的完整标准包并发布正式版本；旧资产没有 GitHub 摘要时，可改用已核定 SHA-256 的本地包入口 |
| `release_changed` | Tag提交、Release/资产ID或包资料已改变，停止当前准备；核对来源并选择新版本，不覆盖旧固定记录 |
| `rate_limited` / `network` / HTTP失败 | 按提示稍后手动重试，已准备版本与当前业务保持可用 |
| 包来源不符/摘要不符/不兼容 | 回到作者发行与宿主版本资料检查，不能直接绕过本地包检查 |

Node专用出口 `@rental-os/core-contracts/github` 提供 `inspectGitHubCoreRelease`、`prepareGitHubCoreRelease` 及两份输入 schema。两条命令成功退出0，失败退出1；成功stdout只有JSON，失败stderr不包含响应正文、签名下载URL或凭据。下载有时间/大小上限，仅跟随GitHub受支持的HTTPS资产地址，失败没有落地半包。固定内容的检查不证明发布者或代码已经审核。

仓库可添加 `zelo-core` Topic 供发现入口检索。Topic 不发布版本、不安装也不授权。GitHub 行为依据[按 Tag 读取 Release](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name)、[资产与摘要](https://docs.github.com/en/rest/releases/assets#get-a-release-asset)、[读取引用](https://docs.github.com/en/rest/git/refs#get-a-reference)和[附注 Tag](https://docs.github.com/en/rest/git/tags#get-a-tag)。

### 私有固定发行的服务端合同

私有来源只支持 GitHub.com 上显式选定的固定 Release 资产，不参加公开 Topic 或仓库清单发现。`GitHubCoreReleaseSelectionSchema` 可显式携带 `visibility: "private"`；对应 pin 必须同时带 GitHub 实际数字 `repositoryId`。省略这两个字段仍是原公开 pin，原公开引用与摘要不变。私有仓库更名、转移、ID、Tag、提交或资产变化须停止并重新核定，不沿公开 Rental 更名特例放行。

服务端调用 `inspectGitHubCoreRelease(selection, fetcher, credential)`、`downloadGitHubCoreRelease(pin, fetcher, credential)` 或 `verifyGitHubCoreRelease(pin, fetcher, credential)`。`credential` 为仅在服务端瞬时使用的 `{ repository, token }`，必须由宿主先核当前 SaaS 管理身份、已启用的加密来源配置和允许仓库范围。它不属于 pin、清单、原候选、锁或浏览器响应。合同层不读取本机环境、Git 凭据或用户登录信息；缺显式凭据时私有读取返回 `source_denied`。

凭据输入复用 `GitHubPrivateTokenSchema`，有界接受最长 4096 字符的 opaque 或 JWT 格式，拒绝空白和控制字符，不按长度认定真实权限。GitHub 的新安装 token 是带 `ghs_` 前缀、包含两个点号的 JWT，约 520 字符；到期、组织批准和仓库权限仍由远端实际请求确认。本工具不解析或代发安装 token，也不自动续期；管理员可轮换已获权的细粒度 PAT 或安装 token，过期即停止新获取。格式依据见 [GitHub 官方变更说明](https://github.blog/changelog/2026-05-15-github-app-installation-tokens-per-request-override-header)。

私有读取在固定仓库 API 路径核 `private: true`、未归档、规范名称与实际 ID，再按原 Tag 解引用、Release/资产 ID、长度、SHA-256 和包内来源逐项核验。Bearer 只出现在该仓库首次 `https://api.github.com/repos/<owner>/<repo>/…` 请求。元数据跳转拒绝；资产跳转仍限定原 GitHub HTTPS 主机，所有后续跳转请求均不带 Authorization，即便跳回 API 同源也不重发凭据。异常不输出响应体、签名下载地址或秘密。

`verifyGitHubCoreRelease` 只读当前远端权限与完整 pin，供缓存命中、候选及部署边界复用；验证成功不形成可长期复用的授权。宿主仍须在操作前后及原提交事务内核当前身份和来源配置修订。凭据轮换、停用、仓库移出范围或远端撤权后，缓存和原候选不能代替本次获取资格；已安装运行权、原收据、数据和租户/成员授权由各自原入口保持。此合同本身不提供通用部署执行器。

### 开发者发行材料与许可边界

每个标准 Core 包沿原 `pack`/`check` 入口交付：清单中的作者、许可、唯一 Core ID、版本、稳定来源与完整提交，明确的底座/合同/Node/能力兼容范围，完整入口及 OpenAPI、指南与公开 README、LICENSE、原 SQL 迁移和逐文件摘要。发行说明写清维护者、前置、升级步骤、数据变化与恢复限制；按本仓库[发行规则](../../AGENTS.md#release-workflow)保留 MIT 与第三方许可，不包含根私有 docs、凭据、依赖目录或维护者环境。已有迁移、Tag、资产不能回写，修复使用新版本。

公开社区发现始终标记 `unreviewed`；摘要、固定来源和私有访问成功分别证明内容一致或本次可读取，不能自动变为可信作者或代码审查结论。可信来源需维护者另有明确审核依据。软件许可、部署安装权、租户 Core 使用权、成员分配与模型消费账分别核定：购买、私有 token、下载缓存或包已安装均不授予其他权限。商业 Core 可沿原许可声明和部署/租户/成员权限接点集成已批准政策；本期不实现计价、试用、期限、离线宽限、收费、市场或分账，缺商业授权依据不能补为允许。

[官方 Rental Core](https://github.com/JinPen-G/Zelo-rental-core)可从 `JinPen-G/Zelo-rental-core` 或 `JinPen-G/nativark-rental-core` 读取。读取器核定两个地址在 GitHub 上均为同一未归档公开仓库（ID `1470386426`），才会用改名前的 `https://github.com/JinPen-G/nativark-rental-core` 作为固定发行来源；`v0.1.15` 也保留该来源。两个地址生成同一 pin，包内身份和历史安装锁按原值核对。仅认可该官方更名；其他仓库的重定向不会取得另一来源的发行身份。已有来源不同的安装仍遵守 `source_conflict`。

准备成功后，按[独立 Rental 宿主说明](https://github.com/JinPen-G/Zelo-rental-core/blob/main/workspace/apps/rental-api/README.md)构建、准备数据并启动，再授权租户及成员。候选目录不代表业务已安装可用。

## 发现公开 Core 仓库

```sh
node packages/core-contracts/dist/github-release.js discover [关键词] [页码]
```

命令只搜索公开、未归档且带 `zelo-core` Topic的仓库。关键词用于名称/简介，不接受其他GitHub查询表达式；每页20条、最多读取GitHub搜索允许的1000个结果。返回来源、许可信息、更新时间、查询时间、下一页和不完整结果标记；描述仅作为普通文本显示，不能渲染成HTML。候选的`review=unreviewed`与`package=unchecked`不能替代平台确认和包检查。

宿主从同一 `@rental-os/core-contracts/github` 出口创建一个 `createGitHubCoreDiscovery()` 实例并复用它，再调用 `discover({ text, page }, refresh)`。实例缓存最近50页，每页5分钟；并发相同查询共用一次读取，`refresh=true`跳过缓存。缓存只含公开元数据，进程退出可以丢弃，命令每次运行不会保存磁盘缓存。

只需发现查询与结果时，使用正式子出口 `@rental-os/core-contracts/github-discovery`，其 JavaScript 和类型声明随同一包构建。后台客户端通过 `import type` 复用这些类型，实际查询由服务端的发现入口处理。[发现合同与实现](src/github-discovery.ts)

返回状态为`fresh`、`cached`或`unavailable`。远端不可达/限流/格式错误时，`unavailable.error`保留原因；有原缓存时附带`stale`及其原始查询时间，没有缓存时不伪造空结果。`discover`命令始终将这个结构写stdout，unavailable退出1，成功退出0；用法错误写stderr并退出1。实际已安装Core继续由宿主独立维护，发现失败不触碰它们。

候选仓库通过下面的固定根清单/索引读取核定Core元数据，再由固定Release入口准备包。SaaS 管理员通过[公共包管理页](../platform-admin/src/features/core-packages/README.md)和[服务端接点](../platform-core-host/README.md#core-包管理接入)查看来源、许可、底座/Core 版本及固定候选，确认后准备待部署材料；构建、迁移、注册、租户授权和成员分配仍是各自明确步骤。检索规则依据[GitHub仓库搜索](https://docs.github.com/en/rest/search/search#search-repositories)。

## 从仓库确认 Core 清单

选择候选仓库后，运行下面命令读取固定提交里的清单。只有需要查看发行状态时附 `--releases`，可减少发现请求。

```sh
node packages/core-contracts/dist/github-release.js repository owner/repo
node packages/core-contracts/dist/github-release.js repository owner/repo --releases
```

单Core仓库在根目录公开 `core.manifest.json`。同仓多个Core的根目录使用 `core.index.json`，内容如下，`manifest`使用本仓相对文件路径，每个Core标识与其清单一致。

```json
{
  "indexVersion": 1,
  "cores": [
    { "id": "example-tickets", "manifest": "cores/tickets/core.manifest.json" },
    { "id": "workflow", "manifest": "cores/workflow/core.manifest.json" }
  ]
}
```

清单中的来源提交是实际Core发行源码，仓库索引本身可以在后续提交维护。读取器先固定默认分支当时的提交，再用该commit读取全部索引/清单，核Contents文件路径、Base64长度和Git Blob摘要。根索引schema和Core清单沿唯一合同解析，重复标识/路径及越界拒绝，每个仓库最多20个Core。[仓库读取](src/github-repository.ts)

结果中的Core状态为 `metadata_only`、`release_available`、`source_only`、`invalid` 或 `unavailable`。仓库整体可为完整identified、部分partial、无清单或不合法。Release元数据使用单Core `v版本` 或多Core `Core ID/v版本` Tag核对，状态仍保留 `review=unreviewed`、`package=unchecked`，下载安装和包检查按前述固定Release入口执行。某个清单读取失败保留其他Core已取得的结果，限流输出原retryAfter秒数，已装配Core继续自己的运行链。

程序调用使用 `@rental-os/core-contracts/github-repository` 的 `inspectGitHubCoreRepository`。读取器只解析公开资料，源码与发行目录的真实安装/运行验证沿PCH宿主交付。

## 源码路线与验证

[公共出口](src/index.ts) → [清单](src/manifest.ts) / [版本](src/version.ts) / [组合预检](src/compatibility.ts) / [对象引用](src/reference.ts) / [OpenAPI贡献](src/openapi.ts) / [授权与生命周期](src/lifecycle.ts) / [服务端注册](src/server.ts) / [页面声明](src/admin.ts) / [升级预检](src/update.ts) / [指南生成](src/guide.ts)。[包检查命令](src/check.ts) → [目录/文件检查](src/package.ts) → 同一清单与 OpenAPI schema；[升级命令](src/plan-update.ts) → 升级输入schema与纯预检；[指南命令](src/generate-guide.ts)读取固定Git提交的本公开手册。[打包](src/pack.ts)/[安装准备命令](src/prepare-install.ts)及[GitHub命令](src/github-release.ts) → [Topic发现](src/github-discovery.ts)/[固定Release获取](src/github.ts) → [文件准备](src/install.ts) → [归档](src/archive.ts)。发现与发行共用[只读传输](src/github-http.ts)，仅走Node出口；这些入口不加载Core业务代码。

零 Core 底座源码包提供本包的 `build`、`lint`、`check` 和 `capabilities` 命令。准备同一锁文件的开发依赖后，使用以下入口进行类型、能力来源及标准包检查。

```sh
npm run lint -w @rental-os/core-contracts
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/capabilities.js --repo . --query CorePage --json
node packages/core-contracts/dist/check.js <已解包Core目录> --host <同版宿主版本JSON> --json
```

需要运行原合同用例时，从固定完整源码取得[原合同测试](https://github.com/JinPen-G/Zelo/blob/2e6e1714eae13e556a75b63d71070a147e8b1932/packages/core-contracts/test/core-contracts.test.cjs)，使用该版本的本包源码、根 `tsconfig.base.json`、锁文件及开发依赖，并在该源码检出根运行 `npm test -w @rental-os/core-contracts`。原入口先类型检查和编译，再运行空/单/双 Core、独立版本、越界/链接路径、迁移摘要、缺文件及 CLI 用例，退出清理本树 `output/.tmp/core-contracts`。类型、静态包检查、离线合同、租户、数据库与浏览器分别验收。

公开使用说明以本手册及各源码模块README为入口。维护者的内部需求、任务、记录与接续在本地单独维护，标准包和指南生成均不依赖它们。

跨 Core 显式关系从 `/collaboration` 登记版本化对象、字段投影及步骤，HTTP 从 `/collaboration/http` 消费；运行与恢复沿原 events/automation，见[协作模块](../platform-server/src/modules/collaboration/README.md)。声明不会授予双方业务权限，行业参加者留各自独立 Core。

Agent 任务导航从 `/ai` 复用 `CoreAiTaskWorkspaceReferenceSchema` 与 `CoreAiTaskWorkspaceReference`（[唯一 schema](src/ai.ts)）。宿主按原任务权限返回准确会话、admission 和不可变模板定位；该引用没有正文、任意路径或执行票据。当前模板不匹配、会话已删或原任务没有会话时，前端只能定位已登记且获权的原任务页，不据此新建轮次。原 Runtime 的兼容出口只再导出同一合同。

通用业务字段从 `/business-components` 消费同源校验。`validateBusinessValues` 的 `current` 选项仅供服务端传入同一事务中当前可读的对象事实，用于 `when` 条件；本次输入仍逐字段检查写权，只有获写权的输入覆盖条件依据。校验不修改输入、不把只读事实返回为写入值，新建没有既有对象事实，命令可保留 `partial` 语义。正式动作、导入及批量均经[构件服务](../platform-server/src/modules/business-components/README.md)复核，不能把浏览器草稿当作当前授权事实。
