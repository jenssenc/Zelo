# 后台三类 Agent 业务消费者

承运商、政府监管、平台运营分别进入当前本人原 Task。依据现行需求第15节、任务8.4～8.5和51项工具目录。本组提供准备、创建、读取、显式续办、失应答核对、原成果、逐项C05预览/人工决定及业务/待办导航消费者；普通业务入口复用 CoreRouter，任务展示复用现有 `AiTaskWorkbench`。没有聊天 Shell、Runtime、任务/批准/操作账、调度器或 SQL。

## 入口、生产者与消费者

| 本组入口 | 实际流向 |
| --- | --- |
| [index.ts](index.ts)、[service.ts](service.ts) `createMultimodalOperatorAssistant` | 每个原 Guard/ALS 请求内绑定 [public-tenant-task-authority](../../../ai-native-server/src/public-tenant-task-authority.ts) 的 `createPublicTenantTaskAuthority`；只接受相同 CorePrincipal 的真实 operator/user/tenant |
| [contracts.ts](contracts.ts)、[authority.ts](authority.ts)、[scopes.ts](scopes.ts) `createOperatorBusinessScopes` | 原 [MultimodalExecution](../../src/service.ts) → 原企业页/成员仓储、`assertEnterpriseReadIn`、独立监管/运营读权。当前权限在请求前后复核；选择字段不授身份 |
| [contribution.ts](contribution.ts) `createOperatorToolContributions` | 实际读取既有 [catalog](../catalog/README.md)、[common](../common/README.md)、[transport](../transport/README.md)、[finance-supervision](../finance-supervision/README.md) 贡献；按负责人唯一工具白名单筛选，保留原 `authority.withCall` 和 C05 executor，不自行注册或 invoke R2 |
| [preparation.ts](preparation.ts)、[tasks.ts](tasks.ts)、[ports.ts](ports.ts) | 原不可变输入 → 原 `createPublicAiTaskPersistence.create/readCreation` → 原 `createPublicTaskObservation.list/snapshot/events` → 原 `AiTaskRunner.run/continuePending/continueConfirmation`。输入/首创/续办围栏须由中心接原持久生产者 |
| [work.ts](work.ts)、[navigation.ts](navigation.ts) | 原 Task/Step 动作、原 `aiProposal/aiProposalVersion`、MM24 原事项待办 → 当前来源复权 → 原工具人工入口/已登记 C05 页。原提案用公共 root Proposal 类型和 `createAiProposalBinding` 核摘要，无批准决定或领域执行 |
| [proposal-contracts.ts](proposal-contracts.ts)、[proposals.ts](proposals.ts) `createOperatorProposalConsumer` | 逐Task/actor/audience读取原C05版本及批准；展示固定业务材料，实际调用原 `createPublicAiApprovalPersistence.decide`。unknown只读同一Proposal/版本/actor原行，批准与业务结果分开 |
| [proposal-sources.ts](proposal-sources.ts) `createOperatorProposalSources` | 直接消费已有MM22/MM23的原材料schema、Proposal构造器及prepare/observe；覆盖T29/T30/T37/T38/T39/T40/T43。回读当前原预览，逐字段外发门禁，不持有execute能力 |
| [requests.ts](requests.ts)、[wire.ts](wire.ts)、[http.ts](http.ts) `createOperatorAssistantRequests` | 有界输入和输出 → 原请求绑定 → service。浏览器只导入 contracts/requests/wire，不把服务器 Runner 引入 UI；所有路由 operator、POST、no-store |
| [后台贡献](../../admin/assistant/index.tsx) `operatorAssistantPages`、[page.tsx](../../admin/assistant/page.tsx) | 公共 CorePage/Form/useCoreForm/确认/错误/未保存保护/会话/HTTP/QueryClient，任务展示从正式 `@rental-os/rental-legacy-ai-admin/workbench` 导入。要求中心传真实 `taskPermissions`，没有默认放行 |
| [api.ts](../../admin/assistant/api.ts)、[original.ts](../../admin/assistant/original.ts)、[projection.ts](../../admin/assistant/projection.ts)、[result.tsx](../../admin/assistant/result.tsx) | 原 HTTP 关闭写入认证重发；浏览器只保存原准备号或 Task/续办定位，失应答只查同号。原成果按 Task resultId 读取并展示来源版本、缺项及 T24 收据 |
| [proposals.tsx](../../admin/assistant/proposals.tsx) | 复用正式公开 `ProposalPreview` 和公共 `ConfirmAction`；三类原批准深链接、明确逐项决定、原批准/业务结果分别显示。历史版本不必仍在最新待办页，不能自动替换为新版本批准 |

本组共25文件：本目录17个源码及本说明，`admin/assistant` 七个源码。既有冻结目录、中心注册、包/清单/HTTP/Nest/宿主/正式迁移未改。

本次接线核对时任务分支 HEAD 与实际远端同为 `7feb1bb359201fe4640a53518d84e7b55bd67fa6`；本组为其上的未暂存新增文件，该 SHA 不包含本组。24个源码（不含本说明）的组合 SHA-256 为 `6aaf9c54ff05be156df716a2347f4331d2a60cfddcf7593521292f0ec719a6c6`：按仓库相对路径排序，每行使用 `path + NUL + 文件SHA-256`，以 LF 连接再计算 SHA-256。该摘要固定源码字节，不替代集成验收。

## 三类范围与原任务行为

- [承运商助手](../../admin/assistant/page.tsx)从[当前登录任职](../../admin/enterprise-workspace.tsx)进入。单一企业直接展示，兼任可切换，岗位或修订变化须重新进入。只将当前企业带入准备，任务详情仍校验原企业。平台兼任者另查本人有效任职，不能凭监管或运营范围代企业办理。停用企业可读原责任，能否开始新业务仍由原领域决定。
- 政府入口要求独立 `supervisionRead + globalRead + dataScope=all + reporting:read`；后台页同时要求既有 `supervision:read`。运营入口独立消费原 `assertOperationsEnterprises`。兼任角色通过不同页面显式选择，监管与运营互不 fallback，也不能将后台 operator 当 client。
- `projectOperatorBusinessAccess` 供中心构造本次原 `withCall` 的同 Native 服务时缩窄旗标。它不是独立授权器：中心仍须把选定企业/当前岗位、对象、字段用途、Task 原输入、工具发布和原意图全部绑定进原参加者；不得把宽范围的普通服务直接放入另一角色的工具调用。
- 准备保存原目标、统计期间、运输方式/地区、业务企业、项目及原来源修订。`preparedInputHash` 和 `preparedGoalFields` 确定性生成摘要与展示字段；已保存字段刷新后从服务端复权恢复，编辑为新准备时保留原来源。浏览器不缓存正文或授权。
- 创建仅提交原 Task/首个 Run metadata。只有原输入的持久首创围栏返回 `first_create` 才调用一次原 create；`not_observed` 本身不许可重发。围栏后的异常或页面刷新只读相同 preparationKey/creationKey/inputRef。创建和开始办理是两个明确动作。
- 续办只接受原 Task revision 和 continuationRef；原参加者核 Task/Run/Step、当前已保存计划、发布、资源和 C05 后返回原 CAS/租约命令。这里只调用原 Runner 三个正式方法，不调用 recover 把 unknown 重派。续办失应答只读原续办收据，不能由 Task 最终状态推断该次命令已执行。
- Task 完成不等于业务完成。成果必须是原 Step resultId、成功且计量完整、正文仍可读，再经原 `createCatalogArtifactConsumer` 核完整派生来源、当前知识/业务 ACL、保留策略和 T24 原业务收据。读取前后核原 contentHash；模型文字不形成业务成功事实。
- 人工业务入口沿原运输/财务/common 导航；已保存参数由原工具负责解析，禁止模型 href。每次 `entry` 重新核原 Task、Proposal 摘要、事项对象/当前收件人和登记页。AI 停用或工具未发布时保留普通业务入口；原 Task 和收据读取须有独立读权，不能由当前新建业务开关替代。
- C05仅消费 `single_action` 原提案，按原业务Proposal构造器核定工具/对象/版本/快照，当前prepare与原持久材料必须同字节，再展示全部受控字段。人工决定同时绑定提案摘要与实际预览摘要；原C05按同一主体锁/事务/CAS写唯一批准行。批准确认不调用领域execute，T37/T38仍只是申请提交，不执行开票/退款。快照/字段来源撤权时拒绝，正文和收据不因曾展示而继续开放。前台每次当前上下文复权都会重新读取Task、批准及成果，旧缓存不代替当前来源观察。

## 中心装配合同与当前缺口

1. **请求与 Task 原权威**：用 [public-tenant-task-authority](../../../ai-native-server/src/public-tenant-task-authority.ts) 在原请求内 bind，向 `OperatorSession` 提供真实 `authority/principal/tasks/observation`，finally 调原 close。`tasks` 来自 [task-persistence](../../../ai-native-server/src/task-persistence.ts)，`observation` 来自 [task-observation](../../../ai-native-server/src/task-observation.ts)。原 action/source、发布权限、主体锁、原 transaction boundary 必须保留。配置管理权限不能冒充业务 Task 权限。
2. **原输入生产者**：`OperatorInputs.save/read/forTask/authorizeSources/enterCreate` 尚需中心接入。最小合同是当前人及 preparationKey 唯一保存的原输入、固定 creationKey/inputRef/revision/hash、有效期、原 Task 关联和持久首次创建标记。同键异内容拒绝，空 sources 只代表人工澄清目标。字段中的 enterpriseIds/projectId 也是待核引用，必须与 sources 一起按本次角色当前对象/字段/知识/文件 ACL 核定，不能据企业列表自授权。原 Task metadata 不保存目标正文。
   公共 [work-center/scene.ts](../../../ai-native-server/src/work-center/scene.ts)、[task-authority.ts](../../../ai-native-server/src/work-center/task-authority.ts) 已使用 `aiTaskOriginalRequest` 原存储，但固定为 `public-text-verification-1` 管理诊断；[public-ai-work-center.ts](../../../ai-native-server/src/public-ai-work-center.ts) 的 HTTP 也只接该场景。未发现能直接保存本 Core 业务目标/字段的公开输入适配，不能把该诊断入口作为通用准备成功。中心须在原输入体系给上述窄口，不新增 Task/操作账。本组无持久输入时明确拒绝创建。
3. **单 Task 计划与一次续办**：使用冻结 [createOperatorCatalogParticipants](../catalog/authority.ts) 包装原 creation、creationReceipt、`TaskRunPlanAuthority`，分别交原 Task persistence 与 [task-runner-resources](../../../ai-native-server/src/task-runner-resources.ts)。`OperatorContinuation.read/admit/observe` 要接相同已保存计划、原步骤原意图和一次派发/CAS；`admit` 的 confirmation 必须是原 C05 决定及原 checkpoint/lease，pending 必须有原未发送证据。最小缺口为普通业务 Task 的当前显式续办票据、持久一次准入及可归因该票据的原结果读口；现有诊断场景的 start/reconcile 不可直接套用。缺口不改变已有 Task/Run/Step 存储或 Runner。
4. **发布、原工具与同 Native**：`OperatorPublication.read` 从中心实际场景/负责人/模板/工具发布、权益及资源权威读取精确版本。目录存在或有 wrapper 不等于已发布。R2 按 MM22/MM23 原 catalogue 的 executor 状态判断依赖，缺 executor 不暴露可执行确认；common 的可选知识/身份源也须由原 authority 检查真实装配。单任务允许只作澄清，但工具仍分别显示未发布/未接/拒绝。原 `authority.withCall` 必须按当前角色构造同 Native 原服务、核字段外发和意图，数量金额只由原服务决定；R3资金/权限没有执行入口。
5. **C05、MM24 待办与原成果**：`OperatorIntegration.approvals` 接同请求的原 `db/persistence/catalogue/sources`，persistence必须来自正式 [approval-persistence](../../../ai-native-server/src/approval-persistence.ts)，保留原决定权威、任务主体锁和当前来源检查，不以本组前置预览代替Native内的原授权。`createOperatorProposalSources` 接原快照 `read/release` 与已装配的通知、异常、监管、运营事项、发票/退款申请参加者，仅取其prepare/observe。原快照读口必须核同Task/actor/选定企业或监管/运营范围、原引用修订及当前字段用途；本组用原Proposal构造器反校验完整动作，不接受浏览器提交正文或命令。尚无原预览参加者的其他R2工具保持不可决定，不用通用摘要或空卡批准。
   `createOperatorWorkEntries` 需要原 `ProposalCatalogue` 和 `OperatorOriginalWorkSources.actions/approval/todos/authorizeEntry`。actions 必须来自原 Step 已保存参数和结果；todos 接冻结 [event-consumers](../event-consumers/README.md) 的原事项/收据，不能新发通知或创建任务。approval可返回本组 `operatorProposalWorkEntry({selection:scope.selection,taskId,proposalId,proposalRevision})`，指向本组真实C05页；跳转仍核当前对象/页面权限及原收件人，不拼旧 Rental 或管理诊断 URL。原成果需中心提供冻结 [ArtifactReleaseSources](../catalog/ports.ts)，其 receipt 直接接 T24 逐领域复权。
6. **多 Agent**：已读取 catalog 全部4模板，本组只暴露承运商/监管/运营3模板的单负责人变体；货主模板继续归原 client 消费者。多专业变体仍列出最多3个专业，准备阶段明确 `not_connected`，不会偷偷投成单任务。当前 [ai-native-server/package.json](../../../ai-native-server/package.json) 与 [platform-server/ai-runtime](../../../platform-server/src/ai-runtime/index.ts) 没有已公开的定义/模板发布、普通 operator 当前持久委托、根子 Task/资源/成果执行参加者。已有 [platform-admin/collaboration](../../../platform-admin/src/features/collaboration/index.ts) 是[跨 Core 业务事件映射](../../../platform-server/src/modules/collaboration/README.md)的 UI，并非多 Agent 内核。接通所需为底座固定正式合同及其当前委托/有限单层 DAG/根子累计资源/原结果消费者；client 多 Agent 是另一套未接边界。
7. **根装配**：中心从本组入口接17个动作：`enterprises/context/prepare/preparation/create/creation/list/snapshot/events/continue/continuationReceipt/result/entry/proposals/proposal/decideProposal/decisionReceipt`，相对路径为 `/assistant/operator/<action>`。将错误按 denied/invalid/changed/unpublished/not_connected 映射到原安全 HTTP 响应，不把错误或查不到结果转成可重试证明。后台合入10个登记页：`assistant-carrier`、`assistant-carrier-enterprise`、三类 `assistant-<role>-task`、三类 `assistant-<role>-proposal`、`assistant-regulator`、`assistant-operator`；传原 Task 权限，沿现有 CoreRouter/Shell。`ai/` 不在原 src rootDir 内，正式包出口、AI构建、HTTP/Nest/权限清单及宿主由中心处理，不能深层导入别树 dist。

## 必要验证与核收边界

2026-12-05在上述固定 HEAD 复核原公开出口与直接消费者：本组以外尚无 `createMultimodalOperatorAssistant`、`operatorAssistantPages`、`OperatorInputs`、`OperatorContinuation` 或 `createOperatorProposalSources` 的实际装配。公共 `work-center/scene.ts` 与 `work-center/task-authority.ts` 仍限定 `public-text-verification-1`；原 Task persistence 只有 metadata 创建和原结果读口，不能替代业务原输入。运输贡献仍明确T29/T51以外的R2同事务参加者未齐，其中T51仅供真实client，不能接入本组三类operator。未用已有定义或诊断路由代替这些缺口。

阻断本阶段真实任务链的最小中心动作是：将本组 `OperatorInputs` 接到原不可变业务输入及持久首次创建标记；将 `OperatorContinuation` 接到原已保存计划、当前批准和可归因的持久派发收据；再提供实际场景/工具发布及同Native当前权威，并合入原HTTP/Router/包/宿主。C05原快照、成果和事项来源按上节第5项接入。多Agent所缺正式定义/计划/委托出口单列；本组可独立的单负责人、原批准、原结果、撤权拒绝与普通导航消费者已交付。上述生产者及中心装配均在本组授权写区外，连续核对仍缺失；恢复本阶段需中心提供这些原接点，不能靠新增本地Runtime或任务账绕过。

2026-12-05，使用原 [check-selected-prisma-types.cjs](../../../../scripts/check-selected-prisma-types.cjs) 的内存入口，只读主仓 node_modules。公共 AI schema 从 [public-data.ts](../../../ai-native-data/src/public-data.ts) 正式贡献组合，保留材料校验；TypeScript 5.9.3 / Prisma 5.22.0，schema SHA-256 `c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。

- 服务端按原 Core tsconfig，根入口 `ai/operator/index.ts`：1个根入口、1611个源码、0诊断、0磁盘输出。
- 后台按原 admin tsconfig，加原平台 Vite 声明入口：2个根入口、1611个源码、0诊断、0磁盘输出。复用原服务器装饰器配置的内存选项，没有修改 tsconfig、shared/client 或 dist。
- 短 Node 内存冒烟加载本组真实源码、原 `MultimodalService` 和公共 schema；验证三类独立读权、本人企业选择器过滤、准备字段/摘要、原首创围栏、创建与 Runner 失应答只查同号、撤权拒绝、多 Agent 在保存前拒绝。准备写入、Task create 尝试、Runner 尝试各1次；重复观察不增加调用。持久/Runner 端口使用有界内存替身，这不是数据库、实际 Runner 或模型成功证据。
- C05短冒烟实际加载原 `createPublicAiApprovalPersistence/createAiTaskTransactionBoundary/createFinanceNotificationParticipant`，由本组原快照/Proposal预览直至原decide。批准已写但应答丢失后读回同一行，批准写入、原事务及围栏各1次；重复确认/读取未再写，领域execute为0次，原业务状态仍unknown，撤权拒绝。数据库与当前权威使用有界内存替身，不证明真实授权/事务并发。该冒烟发现并修复了严格Task查询混入Proposal字段；内存转译沿原服务器装饰器配置，未修改公共检查脚本或放宽schema。

本组已形成可供中心接线核收的源码阶段；上述公共/中心依赖连续三个目标回合仍在，真实任务全链目标未完成，当前目标状态为 blocked，等待中心提供上述原接点后恢复。接线核对未改24个源码，未重复运行已通过的类型或内存冒烟。未启动服务、浏览器、真实HTTP/DB/模型/支付，未执行迁移、完整包构建、CI或端到端验收。未新增测试脚本/框架、环境或落盘临时产物，未stage/commit/push。静态及内存成功不代表 MM21/MM24、多 Agent 或整 Core 验收。
