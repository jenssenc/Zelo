# 工单 Core 的可选 AI / MCP 接入

本目录提供两个 **MCP 只读适配**（当前可见工单、本人原收据），以及供原计量Runner登记的 **开始处理工单** 批准执行参加者。它们调用普通Core的同一`TicketsService`，复用[HTTP / Zod合同](../../src/http.ts)，不重写工单权限、状态转换或存储。普通Core无需导入本目录，也不需要模型或MCP。[普通业务与安装](../../README.md)

内置任务使用显式`@rental-os/example-tickets-core/ai`请求端口、独立编译/标准包命令和[可选HTTP宿主](../../../../apps/example-tickets-api/README.md#可选工单ai宿主)。内置AI与MCP分别接入、分别验收；参加者编译通过不代表所选部署的数据库、OAuth或完整业务闭环已可用。

## 来源与使用条件

原读取示例固定于 `c9d6505201fd09786563262e04932673ea94156c`；原宿主基础为Zelo `a18d1d763dbe8e98d85e862a83d58ee2ad7cf150`。该基础的npm包版本是`example-tickets-core` 0.1.6、`mcp-server` 0.1.1、`core-contracts` **0.1.0**、`ai-native-server` 0.2.1。此前0.2.0加入同事务参加者；当前工单候选 **0.3.0** 增加分类字段与开发/任务观察入口，完整基线是已合`df0308ae33d8a66cc09b688a9fcb5f3c54301a02`。Core接入协议`CORE_CONTRACT_VERSION`为 **0.1.1**，与npm包版本分别核对，不能将协议号写进依赖映射。源码候选不等于已发布或已安装。

Task/Run提交复用固定补片`831dbee0f699b68119fa11a53c34d7b1ff5769cd`的正式`@rental-os/ai-native-server/task-transitions`出口，Core事实类型消费其后继`1d6785212c032d2891f495c107978c1b0b9284df`。合并依赖为安装PR #11、Core模板PR #13、公共Task合同PR #16，再到本适配PR #15；不能用较早0.2.1源码的同名包替代这些固定出口。

tenant MCP参加者在固定补片`a3b6bc597d8962293460105520d2a7c6169329e2`的0.1.2基础上消费本次同源`mcp-server` **0.1.3**候选，平台发行兼容`>=0.1.0 <0.4.0`，公共数据前置为`>=0.1.9 <0.1.11`。历史0.1.1/0.1.2仍按原元数据读取，公共数据上界保持`<0.1.10`，不能把数据版本误写为平台发行0.3。原schema、五份SQL、数据版本0.1.0与来源核验保持，当前候选未发布。

[MySQL数值视图](tickets-mcp-sql.mts)只将已知MCP表的原始uint32列从Prisma `bigint`无损转换为正式合同要求的JSON整数，随后仍由原读取器核修订、flag及累计限额。它转发同一个Native、SQL与事务参数，不开启连接池、不改原SQL或凭据账；未知表/字段不转换，越界拒绝。

在所选固定源码与已准备的公共AI SDK/专属Client下，先编译普通Core，再运行`npm run build:ai -w @rental-os/example-tickets-core`。普通`build`和`pack:core`不加载AI；选装使用`npm run pack:core:ai -w @rental-os/example-tickets-core -- <仓库HTTPS地址> <本次固定提交> <底座来源JSON> <新包.tgz>`。它增加`entries.ai`及本次实际编译的`dist-ai`文件，不改变工单SQL、数据版本或原角色。两种包通过完整清单及sha256区分，必须选择匹配的部署锁；选装入口的存在不等于数据已部署、权益已开通或工具已发布。

```ts
import { createTicketsAiRequests } from "@rental-os/example-tickets-core/ai";

// dependencies来自所选宿主的同一Client、原Auth/principal、SecretBox、订阅和工单事务参加者。
const requests = createTicketsAiRequests(dependencies);
// request由原Guard/ALS提供，signal绑定本次请求；输入中没有身份、权限、租约或工具代码。
const result = await requests.consume("result", request, { taskId }, signal);
```

工单场景在同一原 Native 中以窄查询读取真实 tenant scope 和所属 Task，只投影场景、原输入引用与生命周期字段。MySQL 原始 UINT32 修订无损还原为 ORM 相同的有界整数，枚举沿原 `@map` 映射；不接受溢出或字符串修订。原公共 `actionOn` 的前后权限检查继续执行，原正文仍由正文保护仓储读取；缺 scope、错误归属、归档或失效 Task 明确拒绝。根读取保留原 ORM 路径，已进入 Native 的异常不回退，也不保存跨事务授权结果。

[tickets-reads.mts](tickets-reads.mts) 是 ESM 消费者，仅使用包的正式出口。宿主将该源码纳入自己的受控构建，并提供同版依赖及真实权威。禁止深层导入其他包的 `src`、从模型生成的路径调用 API，或用另一个工作树的活动构建产物运行。

## 两个读取工具

| MCP 名称 | 唯一输入 | 原调用与范围 |
| --- | --- | --- |
| `example_tickets_get` | `{ ticketId }` | `TicketsService.get`；当前 operator、租户、Core 授权、成员分配和 read 权限，普通成员仅能读本人创建或获分派工单 |
| `example_tickets_receipt` | `{ operationId }` | `TicketsService.receipt`；本人原操作、当前对象可见性与独立原收据准入，保留 `recorded / unavailable` |

输入 schema 取原 `TICKETS_HTTP`，不接收 tenant、subject、audience、角色或自报权限。适配在每次原授权回调中读取当前主体，不比较或直接转换 OAuth issuer subject 与内部 user ID。结果仍按原完整 Zod 合同校验，再核对象 / 原键及租户一致性。原详情的 `description` 可以有 4,000 字符，内部校验保留完整内容；外发还必须通过独立字段许可和 MCP 的 2,000 字符限制，不能截断后伪称完整原结果。

`receipt` 返回的工单是原操作时快照，不能当作当前状态。`unavailable` 不表示未执行、未消耗或可重试。超时、取消和断线后保留原 `operationId`，仅按原收据核对，不换键、不重发。本示例没有任何写方法或重试逻辑。

## 显式装配到外部 MCP

工厂没有默认权威；缺少 service、当前主体、发布、授权、持久计量、字段放行或闭合外发 schema 时返回 `unavailable` 和静态缺件码。它要求原 `withInvocation` 与 `withCall` 同时存在，保留整次调用和一次额度消费的原生命周期。`configured` 只说明接线形状齐全，不能在产品目录显示为“业务可用”。

以下函数在宿主的受控装配模块中使用。参数必须来自该宿主当前的原 Auth / Guard / ALS、正式 OAuth / Core 准入和持久计量实现，代码不提供恒真授权或内存生产账。

```ts
import { createProtectedMcpEndpoint } from "@rental-os/mcp-server";
import type { ProtectedMcpConfig, ResourceTokenVerifier } from "@rental-os/mcp-server";
import { createTicketsMcpReadTools, type TicketsMcpReadDependencies } from "./tickets-reads.mjs";

export function composeTicketsReads(
  endpoint: Omit<ProtectedMcpConfig, "readTools">,
  verifier: ResourceTokenVerifier,
  dependencies: TicketsMcpReadDependencies,
) {
  const integration = createTicketsMcpReadTools(dependencies);
  if (integration.status === "unavailable") return integration;
  return {
    status: "configured" as const,
    endpoint: createProtectedMcpEndpoint({ ...endpoint, readTools: integration.readTools }, verifier),
  };
}
```

这里不启监听、不创建 OAuth grant、不填写平台模型配置。服务选装、TLS / 路由、原 verifier 与 `protocolTraffic`、数据准入和退出时 `endpoint.close()` 仍由 [正式 MCP 宿主](../../../mcp-server/README.md)负责。不要把 `tools[].read()` 直接暴露为 HTTP 或模型回调；必须经过上述正式端点的完整受控路径。

| 注入项 | 必须来自何处、每次核什么 |
| --- | --- |
| `service` | 原 [工单平台装配](../../src/platform-host.ts)的服务，保留 [MySQL 执行](../../src/mysql.ts)的当前授权、对象范围与提交前复核 |
| `currentPrincipal` | 当前 `authority.withRead` 回调内的可信请求上下文；身份变更或回调结束后不能复用。不能从工具参数、缓存或固定管理员对象构造 |
| `providers.publication` | 当前已审查的精确工具、版本、client / grant / scopes、tenant / audience、权益 / 政策及字段许可；目录和调用均重新核定 |
| `providers.authority` | 原 Controller 等价 Auth / Guard / ALS，核当前角色、对象范围及 Core 准入；映射已验证资源主体，消费后复核。不得跨原授权事务建立会争抢同一身份锁的嵌套事务 |
| `providers.accounting` | 原持久目标、调用和适用额度；`withInvocation` 包裹整次工作，`withCall` 在原授权回调中消费一次。缺目标或原账拒绝，不因换 token / 进程或超时重置 |
| `providers.release` | 当前已审查目的地 / 字段许可；返回完整、独立的外发投影，不能原样返回原服务对象或因 schema 通过而省略许可 |
| `outputSchemas.get / receipt` | 与相同已审查投影一致的闭合 JSON Schema，根 `type: object`、`additionalProperties: false`。按实际获准字段提供，不默认公开姓名、tenantId、说明或其他私人字段 |
| `providers.usage`（如使用） | 原完成观察，不能自行伪造使用时间或把服务器完成当作客户端已收到 |

原 [read-tools](../../../mcp-server/src/read-tools.ts)负责当前发布 → 原授权 → 持久计量 → Core 读取 → 字段放行 → 当前复核与输出校验。撤权 / 停用不能被 `configured` 或旧目录缓存绕过；普通读取停止后，原收据仅在原独立善后权限仍成立时可读，不能恢复普通访问。

外发 schema 与 `release` 要同时保留原键、`recorded / unavailable` 和原快照含义。原 transport 限制每字段 2,000 字符、数组 50 条及完整响应 64 KiB；超限整项不可用，不拆成未获授权的追加读取。

本适配使用 `/original-read-tool` 的普通 JSON 快照及同版 schema 编译器。原完整工单继续用正式 Zod response 校验：Core 的 OpenAPI 3.0 转换器包含 `nullable` 和布尔 exclusive 边界，不能直接冒充 JSON Schema。已有 JSON Schema 原合同的 Core 可复用该出口的 `createClosedOriginalRead`。

## 三条路线分别接入

| 路线 | 身份、资源与模型账 |
| --- | --- |
| 普通 Core | 原 operator / tenant / 成员 / 对象范围与 Core 准入；不安装此适配、不启 AI 也可完成业务 |
| 外部 MCP 纯读取、客户端自付模型 | 当前 OAuth 资源身份映射回原业务主体，仍核业务权限、政策、发布、字段和适用工具限额。纯读取不要求平台模型或平台模型预算；客户端模型自付，不把本地 Key 交给平台 |
| 内置 AI 或实际委托服务端模型 | 原服务端任务身份、当前 tenant / audience / 角色 / 对象来源，固定场景与工具版本、权益 / 政策、累计 Task 资源。模型调用另走唯一 Gateway 和平台财务单账；不能调用供应商 SDK 或借客户端 Key 绕过 |

内置AI不复用OAuth token充当服务端任务身份；MCP成功不代表内置AI通过。模型已配置、包已安装、工具已登记分别只是前置，均不代表业务可用。

## 原批准与开始处理工单

[tickets-start.mts](tickets-start.mts)只登记`example-tickets.ticket.start`版本`1`。`prepareTicketsStart`从原服务读取事实；`TicketsStartBindingSchema`绑定持久输入记录ID、修订和摘要，`createTicketsStartProposal`用同一份原输入形成明确的输入/预览/对象版本。准备不自动批准，不派发动作。

`prepareTicketsStart`调用普通服务的`prepareStart`，与`start`共用当前权限、受派者、状态及版本校验，只读事实，不占用操作键。以下参加者提供该场景的持久接点，仍须由显式宿主组合后使用：

原事务内复权使用普通服务的`readStartBasis`，一次受权观察同时检查当前start及独立read权限、对象范围和精确原操作键；read权必须由原宿主明确投影，缺失即拒绝。尚未提交时核原事实；已提交时仅同键同参的原收据可解释状态前进。它不写业务或占用操作键，事务结束前仍沿原参加者复权，不缓存权限或数据就绪结果。

`prepareStart`、`readStartBasis`及可用性查询的前置锁显式选择只读仓储，按原锁序取得已存在的租户锁行，不执行创建/更新锁行的no-op SQL；只读仓储同时拒绝业务、收据及审计写入。实际`start`仍在原事务执行写锁、批准消费、业务和收据提交。

工单宿主在同一 Native 中复用平台原主体锁租约，避免每个场景复权再次锁定相同角色/权限行；每次获取与原交付复验仍调用原 `revalidate()`，重新读取会话、账号和权限。只保存锁句柄，不保存授权结论；更换事务、目标成员或签名主体不能借用旧句柄，事务失效后原读取继续失败。Core 准入、绑定、订阅、发布和事实检查仍逐次执行。

tenant MCP 从原人工同意记录恢复同一签名会话时，保持公共 Guard 的 `operator` / `staffApi:false` 分面，再通过原主体锁核当前账号和权限。浏览器审核与原 grant 回调因此可以参加同一 Native；不会把缺省字段或另一会话当作原身份，也不携带缓存权限或虚构 workspace。

| 参加者 | 权威与原结果 |
| --- | --- |
| [tickets-authority.mts](tickets-authority.mts) | 从正式tenant任务身份读取原scope；当前`ai.native.use`权益、精确发布及原输入摘要绑定同一工单事实。原输入使用普通operationId作为requestKey，同键异参拒绝，不覆盖旧输入；历史回读不恢复新工作权。 |
| [tickets-publication.mts](tickets-publication.mts) | 沿正式租户配置事务显式发布唯一工具与累计资源限额；不创建默认额度/权益。政策修订CAS与原操作日志收据同事务，提交失应答保留原operationId。 |
| [tickets-approval.mts](tickets-approval.mts) | 从已登记Step和持久原输入形成提案，调用原C05创建及人类决定仓储；页面只提交提案引用和已查看摘要，批准正文从原表重读。批准与工单执行是不同动作。 |
| [tickets-plan.mts](tickets-plan.mts) | 原计划只含一个已发布工具，输入正文、Step指纹与普通操作键同源；在原计划保存事务中登记ActionInput，原输入、发布或权限变化均拒绝。 |
| [tickets-runner.mts](tickets-runner.mts) | 原Task/Run提交、准备计量、Step登记及C05待批完成后释放租约；明确批准后由正式`continuePending`接续同一Run。资源根观察在一个正式授权Native内逐次核身份/政策，已有Native直接参加，进入和退出完整复核数据；不缓存跨事务观察。中途不明只观察原任务，不新建任务或重放工具。 |
| [tickets-results.mts](tickets-results.mts) | 同一Task、原artifact、C05消费与精确工单收据一起核对；业务已提交与任务计量是否完整分别显示，不用工单收据补造丢失的计量事实。 |
| [tickets-evidence.mts](tickets-evidence.mts) | 只读原计划/ActionInput、原计量artifact及三种业务资源、C05和精确业务收据；成功产生`core:example-tickets:ticket`及原修订快照。缺消费或完整计量不得声明提交，unknown只保留原证据。 |
| [tickets-application.mts](tickets-application.mts) | 当前签名请求组合正式正文保护、tenant身份、工单Step证据与上述参加者，结束时关闭绑定。 |
| [tickets-http.mts](tickets-http.mts) | 同源闭合输入/输出、OpenAPI和精确Core路由；HTTP只传原引用、操作键与业务输入，不接受身份、租约或批准证明。 |

`createTicketsStartSource`从原受保护数据库view读取Task、Step、原输入、提案版本和批准；当前主体、场景、发布/权益/政策来自已绑定的`createPublicTenantTaskAuthority`。宿主须在该权威的`assertTaskAction/assertReference`中接入上述场景参加者，数据库使用正式`createAiBodyStorageDatabase`保护view，发布使用固定管理权限的`createTenantConfigurationTransactions`。不能从HTTP body传执行上下文、租约或批准证明，也不能用固定管理员/恒真回调补缺件。

`createTicketsStartExecutor`返回原`TaskRegisteredExecutor`，供`createPublicAiTaskMeasuredRunnerPorts`显式登记。原Runner继续拥有阶段标记、Task累计额度、租约与unknown。它在同一strict Task Native事务中先取得工单当前授权和写锁，再核原事实、C05 `prepare`、普通`TicketsService.start`、精确`receiptFor`证据及C05 `commit`；业务行、原收据、平台审计和批准消费一起提交，任一失败回滚。不把此executor直接挂成HTTP、MCP reader或未经计量的模型回调。

原工单/版本或原输入、目标、提案、工具版本变化时拒绝；同键已有其他动作也拒绝。已提交的原批准只能回读同一操作收据；结果不明保持`retryable:false`和原operationId，原Runner通过原结果读口核对，不重新执行。服务端模型不是该业务执行器的职责，需要模型时另接唯一Gateway与财务账，不直连供应商。

## 工具接入调试

启用原工单 AI 宿主后，详情页的“工具接入调试”显示当前宿主、租户、成员、Core 和工具版本。校验、事实、准备、批准、执行与原结果各自操作，不在展开或切换页面时自动运行模型或业务动作。

| 层 | 真实接点与副作用 |
| --- | --- |
| 纯校验 | `@rental-os/example-tickets-core/ai-http` 的 `validateTicketsAiInput` 使用普通工单同一 `ChangeTicketStateSchema`，不联网、不保存正文。错误定位模块/字段/公开 schema；复制只包含脱敏诊断。 |
| 当前事实 | `POST /api/cores/example-tickets/ai/read-facts` 使用同一 command schema；原会话、Core、start/read 权限及对象范围在同一只读事务核定。返回当前事实与观察时间，不登记输入、Task 或批准、不占用操作键。 |
| 准备 | 原 `prepare-input` 保存重新受权的原事实；`create-task` 和 `prepare-approval` 沿原 Task、计量与 C05。之前调试读到的事实不能从客户端充当准备证据。 |
| 批准 | 原 `decide` 只记录人类对精确提案的决定，不执行工单。 |
| 执行 | 原 `execute` 使用已批准的版本、原 Runner、同事务业务参加者和累计资源，条件变化仍拒绝。 |
| 原结果 | 原 `result`、`original-input`、`original-task`、`approval` 只核对原引用。缺回执、超时或 unknown 不证明未提交，不换键重做。 |

定位接入错误时，在输入中把 `expectedRevision` 改成字符串后点击“仅校验输入”，页面会指出 `src/contracts.ts` 的字段类型错误；原请求未派发。还原当前工单输入再读事实，然后沿原独立按钮完成准备→批准→执行→原收据。校验 HTTP 输入失败也返回同源 `validation` 投影，输入值不进入任意日志。普通 Core 无需启用该调试入口，内置示例不调用付费模型。

## 任务观察与工具变更

`task-list`按当前本人、固定工单scene和原创建时间过滤，事件读取沿原 `read_events` 政策及游标。`task-attention` 的集合读取复用原 Task 的编号／登记场景名称、准确场景、状态和创建时间筛选及游标；按精确 Task 编号定位原事项时不附加集合筛选。每次列表/事件权限读取同时核原Core、对象可见性和末次身份；没有历史事件政策不补授。待确认提案按原 Task／Step 和提案版本，复用 `decide` 批准前的原事实读取，核当前工单操作权、对象及修订、权益和工具发布。工单已处理、原依据失效或部署已确认暂停时撤下待办；读取暂时失败时标明覆盖不全。原提案及决定继续以 `assertOriginalTaskRead` 核当前读权、对象范围及原绑定，允许 `accepting`／`stopped`，`unknown` 拒绝。待办读取不记录决定或执行工单。

后台[观察页](../../../../apps/example-tickets-admin/src/tickets-ai-observation.tsx)独立展示原事实版本、批准对象、事件和原资源。异常已离开待办时，旧定位仍可经原 `result` 重读同一 Task／Run／Step；只展示经复核的当前步骤状态与同一原业务收据。进入原工单后返回时复核同一操作及收据修订。旧定位不能自动打开另一事项，也不会重发操作。复制摘要前重读原结果，不复制事实正文或完整事件载荷。

精确事项和收据分别提示原任务失权、该份原材料失权、修订变化和暂时无法核对。材料读取被拒时撤下该材料；仍可选择查看同一原任务记录，由目的页独立核当前 Task 读权。重新核对仍使用原定位。

列表逐条核对原工单的当前可见范围。已确认单条工单不可见时，仅从列表排除相应 Task；成员、Core 或存储无法核对时报告读取错误。如果不可见的 Task 正是续页锚点，返回 `AI_REVISION_CONFLICT`，后台从第一页重新核对。我的任务和待处理使用同一 `sceneCode` 筛选；筛选不属于这个来源时，先确认该来源的当前读权，再返回无匹配，不读取其他场景的 Task。待办和成果复核中发生变化时，仅保留前后版本一致且仍获权的原事项，提示覆盖不全并撤下失效游标。原详情、原收据及执行仍走各自权限。

`task-delivery-preview` 与旧 `task-deliveries` 沿同一原交付读口，另返回该次核实的 Task／Run／Step、原操作及原收据版本。预览请求显式带 `includeCommitTime: true` 时，返回原开始处理操作收据中冻结的工单更新时间。它来自与该次工单变更同事务写入的原快照，与当前工单更新时间、Task 完成时间及本次核对时间分别表达。原请求形态保持；旧宿主明确拒绝可选字段时，后台继续读取原预览。浏览器点击与原观察页分别使用原 `result` 重新核对。打开获权工单后，GUI 返回继续定位同一收据；当前工单修订不替换原收据修订。未核实或没有确切定位的结果可进入原任务记录。

每次最多定位六个原 Task，首批没有读取失败且交付未满三项时才核对下一批。候选及续页依据仍沿同一原 Task 和工单权限复核；预览最多返回三项及其准确收据定位。未展示的候选只用于提示预览范围有限。

`task-labels` 按最多 20 个准确的本人 Task、修订和场景版本读取名称。主题取自冻结的原工单事实；返回前重核原任务、当前工单可见权和保存期限，未读到名称时仍可沿独立元数据读口查看原任务。该视图不返回工单正文、审批数据或执行权限。

`approval`、`original-input` 和 `original-task` 分别查原提案与决定、原输入、原创建回执。三者走原工单的独立历史准入及当前对象范围，可在暂停新业务时查看已获权记录；部署状态无法确认时不可读。原输入没有可读记录时，也先核当前工单读取入口。新建、准备批准、提交决定及执行沿原准入，读取原记录不会执行其动作。

作者可以在自己的开发进程中比较实际工具定义，不执行任何工具：

```js
const { reviewAiToolDevelopmentChange } = require('@rental-os/core-contracts/development-ai');
const { TICKETS_START_DEVELOPMENT: original } = require('@rental-os/example-tickets-core/ai-http');
// 示例候选改变副作用声明；同码同版本明确冲突，不能发布替换旧绑定。
console.log(reviewAiToolDevelopmentChange(original, { ...original, effect: 'read' }));
```

实际比较须传入原工具输入/输出Zod schema、精确权限、effect、code和version。函数逐项展示变化；相同code/version发生合同变化返回 `version_conflict`。新版本只表示待核，不保证兼容、发布或批准；历史Task必须保留原绑定读取，找不到旧实现时明确拒绝，不用新版本执行旧unknown。输入/输出、权限/副作用与原累计账分别核对。`TICKETS_START_DEVELOPMENT`共用实际开始动作的输入和成功输出，后者同时用于原执行器返回与收据读取。

## 完整宿主的接点

选装入口为 `@rental-os/example-tickets-core/ai`；普通包不会加载它。`createTicketsAiHttpContribution()` 和 `createTicketsAiOpenApi()`必须与同一标准AI包及原Guard组合。`TicketsAiHttpModule`提供 `POST /api/cores/example-tickets/ai/<action>`，动作集合由 `TICKETS_AI_HTTP`声明；URL使用小写单连字符（如`prepare-input`、`create-task`、`prepare-approval`、`original-task`），程序动作名仍为`prepareInput`等。未知动作拒绝。发布另核当前`system:params:manage`，新工作核`example-tickets:ticket:start`，批准和执行各自重新核原依据；原结果读口不恢复新工作权。

OpenAPI从同一输入/输出schema投影，联合状态和仅null分支使用OpenAPI 3.0的显式表示。此投影的ESM入口通过`createRequire`消费与普通Core相同的Zod实例，避免Zod双入口导致类型判断不一致。原事实的tenant、对象ID和修订相等约束登记在`x-field-equalities`；它是文档说明，运行时仍由原`superRefine`及服务权威执行，不以文档约束替代校验。

请求顺序是`prepareInput`保存受权事实 → `createTask`创建原任务 → `prepareApproval`计量准备并释放租约 → `approval`展示原提案 → `decide`记录人类决定 → `execute`明确执行 → `result`读取原收据。写请求失败、断线或超时后只用`originalInput`、`originalTask`、`approval`、`result`核对原引用，不换操作键或自动重发。`observeInterrupted`仅接原Runner的恢复观察，不能证明未消耗或重新派发工具。发布也有独立的`publicationOperation`原结果读口。

`execute`在领取新Run前复用上述真实状态参加者读取同一Task的原累计账。已确认剩余额度不足以保留完整工具区间时，返回`unavailable/manual_handoff`，不领取租约、预占更小区间或改写原Task/Run/Step及资源账；这不是任务失败或未曾提交的证明。已有unknown仍按原结果核对。可用状态不授予执行权，正常请求继续由原Runner逐次复权、计量、批准消费和执行，原5秒事务、15秒区间与计时起点保持。

准备链结果不明时，服务端`TicketsAi`日志只记录固定阶段、有限错误码及该阶段/原准备区间的耗时，便于定位原租约、计量、计划或批准参加者；不记录输入、身份、SQL、堆栈或凭据。阶段诊断不证明回滚，HTTP仍返回原`AI_RESULT_UNKNOWN`，只能按原引用核对。根动作观察也进入一次原 Native 复权事务，身份与政策的每次复核共用该事务的结构观察；不跨事务缓存权限，不扩大原15秒准备额度。

显式启用阶段诊断时，执行另区分原计量捕获、业务参加者和中断后的原收据读取，只报告返回/失败、耗时、原信号是否中断及有限错误码。捕获未完成时工具排除区间可能为零，后续`remaining`超额不能独自解释更早的失败；须连同原标记、业务原收据和资源账核对。观察不重试、不改变原等待期限或计时，也不输出异常正文。

显式宿主见[可选AI装配](../../../../apps/example-tickets-api/src/ai-main.mts)及[运行说明](../../../../apps/example-tickets-api/README.md#可选工单ai宿主)。它与普通HTTP共用原Auth、Guard、数据库和生命周期；公共AI数据包须由同一部署锁固定，并在原事务中核迁移及物理状态。包构建/HTTP合同和宿主接线不等于真库、浏览器或完整A04通过。

普通 HTTP 已提供 `GET /api/cores/example-tickets/tickets/:ticketId/ai-status`，单源schema和OpenAPI沿[工单HTTP](../../src/http.ts)。`createTicketsAiStatus({ service, builtin?, mcp? })` 接受宿主的真实只读状态参加者，并复用普通工单详情权限与返回前版本检查；`TicketsHttpModule.registerFactory` 的 `aiStatus` 注入该服务，缺省两条路线均明确 `unconfigured/host_not_selected`。这个默认值只说明尚未装配，不能作为完整AI验收。

状态为闭合的 `unconfigured / denied / unpublished / available / pending_approval / reconciliation_required / unavailable`，原因由所属权威归类，异常不返回数据库/凭据细节。原任务状态必须显式提供同一 `taskId`；不根据最近记录或页面缓存猜测。`executionGranted:false` 始终成立，执行时仍走完整原授权。当前内置示例为无模型业务任务，MCP为客户端模型自付的纯读取；两者不检查平台模型连接或云模型财务预算，原Task/工具适用限额仍须核验。将来选择服务端模型路线须另接唯一Gateway和原财务账，不能借用这两条状态。

[工单后台宿主](../../../../apps/example-tickets-admin/src/tickets-ai.tsx)已选用状态区，复用公共查询/按钮/语言与会话隔离，刷新期间或失败时收起旧状态。已选内置AI宿主时，[原任务区域](../../../../apps/example-tickets-admin/src/tickets-ai-task.tsx)沿`@rental-os/example-tickets-core/ai-http`提供各次显式动作；进入详情不创建、批准或执行任务。原引用按租户/用户/工单保留，刷新只回读，未知请求禁止换键重做。真实内置与MCP运行仍分别验收。

下表列出本目录装配消费的正式出口。移植到其他Core时，宿主须固定自己的场景、输入 / 对象来源与版本，再接该Core的原方法；不能复用工单身份或事实作为授权。

| 阶段 | 正式接点与工单落点 |
| --- | --- |
| 受权事实、任务与工具 | `@rental-os/ai-native-server/public-tenant-task-authority`、`/task-persistence`、`/task-steps`、`/task-measured-effects`；`TaskRegisteredExecutor.resolve(toolCode, toolVersion)` 只解析已发布工具，执行时调用当前受权 `TicketsService`，原输入从保存的 `inputRef` 取得，不从模型补造 |
| 准备及必要批准 | `/approval-persistence` 的 `createPublicAiApprovalPersistence` 与 `/runtime/public-approval-persistence` 的 `ProposalCatalogue`、`AiApprovalAuthority`；批准绑定原输入 / 指纹、目标、提案修订、工单 expectedRevision、来源事实和工具版本。相关依据变化沿原规则拒绝或重新确认 |
| 正式动作 | 原 `create / assign / start / close` 决定业务事实；更新沿原 `expectedRevision`，幂等沿原 `operationId`。`attachEffect(...).prepare(native, binding)` 与 `.commit(native, binding, resultRef)` 必须加入同一原业务事务；不能先扣批准再另开工单事务，也不能在 MCP 只读注册中执行动作 |
| 原结果与 unknown | 原 `TicketsService.receipt(principal, operationId)` 与 `/task-persistence`、`/runtime/original-result-reads`、`/runtime/original-task-recovery-read`；保持原 actionId、操作键和结果引用，缺原证据不补成功、不重新派发 |
| 任务资源与模型 | `/task-resource-ledger`、`/task-runner-resources`、`/task-measured-effects` 保持累计资源；需要服务端模型时接 `/public-tenant-gateway` 和 `/runtime/budget/public-budget-ledger`，恢复不重置账 |

Task/Run聚合提交已使用上述固定正式出口，工单发布、原输入、计划、批准、执行、Step事实、结果与HTTP参加者已提供。可选宿主数据准入已经接到原观察器，页面动作沿同源合同接线；MCP的tenant身份、发布、持久计量和字段权威由下节参加者提供，两条路线的实际运行仍须分别验收。工单成功用自身已提交对象及精确原收据证明`committed`，不能伪装成订单/报告事实或`effect:none`；公共仓储继续拥有状态机、CAS、事件与复权。[原批准消费](../../../ai-native-server/src/runtime/approval-consumption-persistence.repository.ts) · [工单事务](../../src/mysql.ts)

MCP的`/service`、`/persistent-oauth-authorization`、`/persistent-oauth-tokens`和`/prisma-oauth-store`提供不限定workspace的通用端口。历史名`createRentalMcpService`不代表必须使用Rental范围；`OriginalOAuthPrincipalBinding`的workspace约束属于现有Rental身份适配器。工单tenant参加者沿这些通用端口接入原平台Auth，不捏造空间ID。

## tenant MCP 参加者

`npm run build:mcp -w @rental-os/example-tickets-core`单独编译`/mcp`出口。普通构建、AI入口与普通标准包不加载它。[tenant参加者](tickets-mcp-tenant.mts)提供显式发布、持久人工同意/grant与原授权撤回；[读取宿主参加者](tickets-mcp-read-host.mts)提供两个工具的同事务业务权限、固定字段投影、原持久计量和原账回读。[显式MCP宿主](../../../../apps/example-tickets-api/src/mcp-main.mts)复用原协议、唯一数据库与生命周期，[人工授权页](../../../../apps/example-tickets-admin/src/tickets-mcp.tsx)复用公共后台身份与请求围栏。安装和启动沿[公开步骤](../../../../apps/example-tickets-api/README.md#启动与人工授权)，实际可用性仍取当前原权威。

- 浏览器控制面须先经原Guard建ALS，再由`withBrowser`重核签名会话。OAuth身份取该已核会话的持久定位，随后同Native锁定并复核原账号、租户、角色与Core准入；没有客户端自报tenant或workspace。
- `prepareConsent`核原客户端注册、PKCE和精确回调，保存请求及已阅摘要。`decide`只消费同一持久待决记录，批准与grant及审计一起提交。发布政策使用当前`system:params:manage`、精确client修订、scopes、有效期和显式discovery限额，无默认允许值。
- `preview`与`authorizeRead`由已登录的人类明确选择原工单或原操作，复核事实及已阅摘要后登记读取目标/输入绑定；工具调用只定位既有绑定。tenant/user唯一目标不随token、grant或进程重建，原20次/300000ms/2并发账沿正式`createPrismaMcpReadAccounting`执行。更换grant或目标依据必须拒绝；当前未提供新目标接续，不能删除旧记录重置额度。
- 协议发现使用原`consumeRateLimitBucket`和`platform_api_rate_buckets`，计数键固定tenant/user/协议操作，超额也在同Native提交原计数后拒绝，不占用业务读取账。调用中的原计量事务另用连接，宿主数据库池至少保留两条连接；不能让外层身份锁和内层原目标账争用单连接。
- 工单外发仅`id/subject/state/revision`；原收据仅原operationId及对象`id/state/revision`，保持`historicalSnapshot:true`。不外发tenant/user、说明或受派者。
- `original(grantId)`只给当前原Auth确认的本人回读原目标、预算和调用状态。撤回授权或原签名到期后，新合法登录仍可查看本人的原账；这不恢复工具权限。`reserved/unknown`保留占用、原callId与`retryable:false`，不因TTL或缺行退款/重发，也不把`returned`当作客户端收到或业务提交证明。

[选装SQL](../../migrations/002-tenant-mcp.sql)只定义工单自有的政策、同意、grant、目标及绑定五表；不修改原MCP五份SQL，不包含账号/业务Seed或token明文。五表只引用自身。当前0.3.0候选追加分类迁移003，MCP数据版`0.2.1`使用001→002→003，普通工单及内置AI数据版`0.2.0`使用001→003；此前0.1.0/0.1.1发行和两份SQL不改写。`pack:core:mcp`声明`entries.ai=dist-mcp/index-mcp.mjs`与MCP 0.1.3能力前置，复用`check`、`prepare-install`及标准归档。运行物理观察同时核原工单三表、分类列与选装五表，缺任一仍不可用。完整安装材料见[宿主准备说明](../../../../apps/example-tickets-api/README.md#工单mcp安装材料)。

同源`/mcp-http`出口只含浏览器DTO/路由/OpenAPI，不加载Node或MCP运行时。人工页面展示实际外发投影，明确同意/字段绑定/返回客户端分别执行；code和token不进入页面文本或存储。写请求关闭认证重发，原标记按会话与同意记录隔离；原结果不明时保留引用。一个写操作及其原结果回读结束前，其余写按钮同步禁用，避免下一动作被本地防重拦截而没有发送。SaaS注册、租户发布、个人同意、读取绑定四者分别核权，无默认许可。

类型、标准包、选装SQL摘要/结构解析及原生ESM加载分别核对；数据库、OAuth往返与Chrome使用下节的正式运行入口取得证据。目录未发布的内置AI权益明确显示拒绝；原目录查询失败仍保持不可用，不用这一区分兜底其他异常。MCP限额耗尽、未发布和发布到期保留所属原因，其余缺失权威保持不可用。

内置AI每次权益检查直接采用原订阅锁方法在本次同Native、取得全部原锁后按场景当前时钟读取的完整快照，避免丢弃后立即再读同一组事实。它不缓存授权，也不减少任何前后复权次数；到期、排期生效、撤权和查询失败仍沿原权威拒绝。准备、交接、批准、执行与结算继续使用原5秒仓储事务、15秒区间和累计资源账，不能通过重复准备、调额或更换时钟恢复unknown。

同一次Task场景检查中，刚核定的scope与受保护原输入直接传给私有业务依据检查，不在没有回调或写入的两行之间重复解码读取。下一次action仍从头读取。MySQL工单仓储在原授权及工单锁内用一条只读语句观察当前对象与精确原操作，服务层继续核主体、操作指纹、对象可见性及当前版本；旧仓储未提供组合读口时沿原receipt→find。该组合不占操作键、不授予权限，前后复权与原收据写入保持。

## 必要验证与边界

复用[生成Core与可选AI/MCP原CI](../../../../.github/workflows/zelo-core-starter-ci.yml)取得固定源码的独占MySQL/Chrome证据。工单AI步骤沿标准运行包、真实授权/发布、批准不执行、原Runner执行及收据、依据变化/撤权/累计限额拒绝、失应答回读和页面刷新验证；tenant MCP步骤分别核人工同意、字段审核和绑定、PKCE/OAuth、持久读取/原账、Core停用重开、原20次额度及grant撤回。公共AI零Core工作台另核原会话和Agent/Admin切换。每项以对应固定提交的实际步骤结果为准，不用整体中的单项成功替代其余链路。

准备原锁对应的受管依赖后，可复用仓库内存类型入口；`--deps` 可指向明确的只读第三方依赖目录。源码和公共包出口始终取本工作树，不生成 Client / dist，也不连接数据库：

```sh
node scripts/check-selected-prisma-types.cjs --mode platform --config packages/mcp-server/tsconfig.json packages/example-tickets-core/examples/ai-integration/tickets-reads.mts
```

离线执行按 [原守卫](../../../../tests/fixtures/ai-native/prisma-offline-preload.cjs)设置 `DATABASE_URL=mysql://offline:offline@127.0.0.1:1/rental_os_offline`，audit / TEMP / TMP / 缓存只写本树单一任务目录，结束后清理。这里的类型命令不代替正式包构建。原 [MCP 验证入口](../../../mcp-server/README.md#验证入口与证据范围)可核原注册及协议行为，不为本示例新增测试工程。

上述CI不配置或调用真实模型，MCP纯读也不配置平台AI权益。模型或供应商、运行镜像、外网TLS及实际部署仍需各自获准环境的验证；类型检查、进程内替身冒烟和源码说明不能代替这些证据。失败时保留原引用和原账，只核对同键结果，不重放unknown。
