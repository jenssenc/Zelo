# MM21 共用只读工具

本目录贡献 T01、T02、T24、T48，均为 R0。入口是 [index.ts](./index.ts) 的 `createCommonToolContribution`：返回稳定 code/version、闭合输入输出 schema、受众、来源、限额、原结果恢复方式及调用函数，供中心正式发布器接原 Task/Run/Step 使用。本目录不注册工具、创建任务/批准/权限申请或新操作账，也没有业务写方法。整体 MM21/Core 验收仍在中心。

## 调用与存储边界

[contribution.ts](./contribution.ts) → [service.ts](./service.ts) → 四项领域消费者 → 原服务/知识源。`CommonToolAuthority.withCall` 必须由原当前任务、工具发布/版本、资源、会话/委托权威建立；输入不含用户、租户、角色、Native、任意 URL/SQL/动作。每次调用在读取前、返回前和外发后复权，校验 tenant、audience、user、原 Native 不变。Core 当前只接受租户范围的 operator/client 本人上下文，不把 workspace、地点限制、SaaS 身份或旧 customer actor 提升成市级业务权。

[core-sources.ts](./core-sources.ts) 的 `withCommonCoreSourcesIn` 是原事务的只读参加者：

1. 中心在原 `createPostgresMultimodalExecution`/Task 原 Native 围栏内传入原 `store`、`native`、`principal`、已发布 `maxMemberRows`，以及原 Core `authorizeIn` 参加者。用 [postgres.ts](../../src/postgres.ts) 已有 `withMultimodalNative` 核定仓储归属；本目录不开 `$transaction`。
2. `sources(execution)` 用给定的只读 execution 构造原 `MultimodalService`，保留中心真实依赖，再经 `commonCoreSources(service, exceptions?)` 提取有限读取方法。不能传入另开根连接的普通服务单例；普通服务适配函数本身不是同 Native 证明。
3. 原服务仍逐次申请原 permission、purpose 并核当前对象/成员。参加者拒绝 write、新业务、目标授权和换主体请求，结束后不能再使用。原主体/Core/租户锁须由外层持有，不能只创建仓储便宣称已取得锁。
4. T48 的原成员读取经 [bounded-members.ts](./bounded-members.ts) 对同一 `multimodal_enterprise_members` / `multimodal_customer_members` 加 `LIMIT maxMemberRows + 1`。原 MM02 可见性/岗位检查继续执行，索引与原 schema 一致。超限整体拒绝，不截断后判断最后一名管理员；复杂大组织回原人工页，受限单目标+管理员计数入口可后续由中心供给。其他原领域仓储不替换。

`CommonToolCall.release` 是原 Gateway 外发门禁，必须核字段/知识 ACL；本模块已作最小字段投影，门禁只能放行同一事实或拒绝，不能把金额、版本、操作号或成功状态改写为模型文字。`maxSourceRows` 为 1～50、单次候选最多20，`timeoutMs` 由原任务计量/取消承担；`maxResultBytes` 为 2 KiB～256 KiB。超大原收据不截断或补值，返回 unavailable 并保留原操作号。

## 四项消费者

| 工具 | 原生产者和消费者 | 当前行为与人工入口 |
| --- | --- | --- |
| T01 `multimodal.knowledge.search` | [knowledge.ts](./knowledge.ts) 消费 `@rental-os/ai-native-server/knowledge-persistence` 的 `composeKnowledgeServices`、原 repository/authorization/search/content；合同来自 platform-contracts 根出口，执行上下文来自 `/ai-gateway` | 按原分类及获权对象引用，由 `CommonKnowledgeSources.selectIn` 选择最多50个当前文档版本。原 C06 检索再次核 search/read_body/snippet/resolve_source ACL。返回原来源、chunk、版本、ACL修订、生效/失效时间和 untrusted_data 片段；当前分类绑定再次变化则不外发。没有知识源为 not_connected；没有获权来源为 unavailable；只有正式源完成检索才可能 no_results。知识页面未登记时明确 `knowledge_entry_not_bound`。 |
| T02 `multimodal.party.resolve` | [parties.ts](./parties.ts) 调 [MultimodalService.page/get](../../src/service.ts) 与 [MultimodalDirectoryService.page/get](../../src/directory.ts) | 只读当前企业关系、客户或承运商。单页/明确ID，信用代码精确过滤；名称命中必须明确选择，绝不自动合并。仅投影 ID、名称、法律标识、类别、状态、修订和时间，不输出联系人、电话、地址、账户或证据。信用代码过滤后的总数未知保留 null。原 `enterprises/customers/carriers` 页面沿 [后台登记](../../admin/directory.tsx)。client 缺正式关系投影时 not_connected，不借地址簿或 operator 目录权。 |
| T24 `multimodal.operation.receipt` | [receipts.ts](./receipts.ts) 调原 `MultimodalService.receipt`、`customerOrderReceipt`，以及账务/票据/权益、本人资料、MM20客户消息、portal 的原结果入口；异常域有正式 `readReceipt` 可注入 | operator 默认 `domain=core` 逐领域当前复权；client 必须选本人领域及必要企业/客户定位，不能调全域后台入口。原结果 schema 直接复用，不重算、不补零、不重新执行。recorded 仍是原业务状态，不是外部送达/支付成功。缺失、不可见或未接始终不能证明未执行。`original_task_entry` 是让中心回到该原 Task 已登记普通办理页的标记，不是虚构新路由；具体页面仍须原客户端/后台准入。 |
| T48 `multimodal.permission.change.prepare` | [permissions.ts](./permissions.ts) 将原 MM02 `members/customerMembers` 与 `CommonIdentityPermissionSources.readIn` 的受限公共身份读取相交 | 仅准备企业成员或客户组织成员角色/启停及显式 Core 权限差异。核目标 audience、租户、用户和关系版本；不接受通配符或 Agent 定义作为系统角色。结果 `persisted=false/executable=false`，保留原系统角色引用、理由、范围和未核任务影响。`reviewOwners` 只表示原业务管理员候选，不是公共权限批准人；权限责任人和最终授予/撤销在原权限页核定。普通入口为 `members/customer-members`，公共身份页仅从已获权来源返回固定 `/tenant/accounts` 或 `/tenant/roles`。 |

权限差异仅覆盖 [contracts.ts](./contracts.ts) 的明确 Core 权限集合，不是通用系统角色编辑器。公共身份源须用原权限匹配规则判断被询项（包含已有角色继承），不能用简单字符串包含替代有效权限；移除一项的材料不宣称其他角色来源已同时撤销。

## 待中心接入的准确窄口

- **原 Task 接线**：[ports.ts](./ports.ts) 的 `CommonToolAuthority.withCall` / `CommonToolCall.revalidate/release`。公共当前权威在 [public-tenant-task-authority.ts](../../../ai-native-server/src/public-tenant-task-authority.ts)，本目录不复制其原 Task、Runner、计量、发布器或委托。中心负责包出口/根注册/宿主；当前仅有本目录源码出口。
- **T01 当前公共持久知识范围不匹配**：正式 [knowledge-persistence.ts](../../../ai-native-server/src/knowledge-persistence.ts) 有可消费的 C06 API，但其 [PrismaKnowledgeSelectionAdapter](../../../ai-native-server/src/runtime/knowledge/prisma-knowledge-selection.adapter.ts) 与 [PrismaKnowledgeReadAdapter](../../../ai-native-server/src/runtime/knowledge/prisma-knowledge-read.adapter.ts) 实际只接受 workspace。多式联运 [platform-host.ts](../../src/platform-host.ts) 与当前工具是 tenant 范围，不能为检索伪造 workspace 上下文。另未发现 MM04 分类/内容发布版本→C06 文档版本的正式映射生产者。最小需要：公共负责人明确受权的同 Native 知识范围/存储接点，并由 MM04 提供 `selectIn(call, {categoryId,references,...})` 的当前分类绑定、投影及文档/version/ACL修订；`ports` 必须是真实原源。未接前保持 not_connected/unavailable，不拿 portal 正文或空候选冒充索引知识。公众资料可作为已登录用户获权知识范围；匿名公共 Task 入口不在本组实现。
- **T02 client 主体候选**：原 MM02 后台目录当前只给 operator。MM12组织地址簿、MM20客户可用组织分别有特定用途权，不能当通用客户/承运商名录。最小需要 `clientParties.resolveIn`：同 Native、当前 client 本人与 MM02客户成员关系核权，限定请求 kind/enterprise，最多 limit 行及可信 total/hasMore，只返回 `PartyCandidate` 字段。没有该源不把 operator 当客户。
- **T48 公共目标权限检查**：原 [PlatformPrincipalAuthority](../../../platform-server/src/modules/platform/platform-principal.authority.ts) 与 [PlatformIdentityRepository](../../../platform-server/src/modules/platform/platform-identity.repository.ts) 是现有身份来源；公开 `/identity` 的 `findUserById(..., transaction)` 是仓储读取，不是目标资料授权。原 [PlatformManagementService.listUsers](../../../platform-server/src/modules/platform/platform-management.service.ts) 是公共账号管理入口，不能在工具里全租户列举后过滤。最小需要 `readIn(call,input)`：原公共身份/权限查看权、当前目标/业务范围交集和同 Native，输出 `PermissionIdentitySnapshot`，只投影被询权限及已有系统角色引用；无接点为 not_connected。原任务影响列表通过 `taskImpactsIn` 取得有限当前 Task/委托引用与来源版本，缺失明确 not_connected，不返回假空列表。
- **T24 新域/善后**：当前原总收据服务坚持原 actor，未增加“任意监管读权可读他人操作”的规则。正式善后入口若需放开，须由原领域服务交当前复权消费者。异常域源可注入原 `MultimodalExceptionsService.readReceipt`；未注入只返回 unavailable。今后新增领域先加入正式原收据 schema/服务，再扩此有限输入；不能通配查询原操作表。中心可用 `original_task_entry + 原操作号` 回到原登记业务页，不接受模型URL。

## 文件与验证边界

本组13文件：本说明、[contracts.ts](./contracts.ts)、[ports.ts](./ports.ts)、[core-sources.ts](./core-sources.ts)、[bounded-members.ts](./bounded-members.ts)、[knowledge.ts](./knowledge.ts)、[parties.ts](./parties.ts)、[receipts.ts](./receipts.ts)、[permissions.ts](./permissions.ts)、[navigation.ts](./navigation.ts)、[service.ts](./service.ts)、[contribution.ts](./contribution.ts)、[index.ts](./index.ts)。没有 SQL 草案/迁移、后台或共享配置改动。

2026-12-05 必要验证：沿原 [check-selected-prisma-types.cjs](../../../../scripts/check-selected-prisma-types.cjs) 内存入口，仅以 `ai/common/index.ts` 为根；原公开 AI data contribution 合成 schema，无落盘声明，TypeScript 5.9.3 / Prisma 5.22.0，roots=1、sources=953、diagnostics=0、diskOutputs=0。所选公开 AI schema SHA-256 `c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。

短内存冒烟消费原 `MultimodalService` 与原 C06检索算法，核同名候选不自动选、联系人不外发、原操作号/快照保留、缺结果不可重做、缺源未接、当前撤权拒绝、权限准备不写及知识原版本/失效时间；原 Core 调用4次、知识检索1次、写入0、外部调用0。另核同 Native成员读取 SQL上限、超限拒绝、参加者结束不可复用和write请求拒绝。测试源为明确内存桩，只证明消费者与原算法行为，不证明真实 tenant 知识存储、身份授权、SQL执行、实际发布/Task/Gateway/UI或业务验收通过。

首次含临时目录创建/清理的冒烟命令被自动审批拦截，未执行；随后改用既有离线 preload 的全内存命令，无新增脚本、临时文件或进程残留。未启服务、读 .env、安装依赖、访问业务 HTTP/真实 DB/模型、执行迁移或改共享 client/dist；未暂存、提交、推送。整组可供中心核接，上述公共缺口及整体目标仍未完成。
