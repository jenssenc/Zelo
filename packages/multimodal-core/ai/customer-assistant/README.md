# 货主助手原任务消费者

本目录实现 MM25 的本人 Task、原业务复核卡、原需求草稿修订、逐项 C05 决定及原结果恢复消费者。依据现行需求 15.6～15.8、任务 8.4～8.5；没有创建 Agent 定义、模板、工具注册、聊天 Shell、Runtime、任务/批准/业务操作表。普通领域服务仍决定权限、数量、金额及状态。本组尚未完成聊天入口和端到端 MM25 验收。

## 入口与直接消费者

| 入口 | 原生产者、存储与消费者 |
| --- | --- |
| [service.ts](service.ts) `createCustomerAssistantService` | 每个原 Guard/ALS 请求注入同一次 `createPublicClientTaskAuthority.bind`、Core 原 client 身份、原 Task/Observation/Approval 实例；`close` 由 [http.ts](http.ts) 在 finally 调用 |
| [tasks.ts](tasks.ts) `createCustomerTaskConsumer` | 原 `createPublicAiTaskPersistence` / `createPublicTaskObservation` / 宿主已有 Runner；读原 Task/Run/Step/Artifact，不保存第二份任务。`CustomerTaskBindings` 核当前场景、原输入与逐对象来源；缺失拒绝 |
| [business.ts](business.ts) `createCustomerBusinessSources` | 读取 MM05 `orders.get(...,"customer")`、MM09 客户签收/异常、MM08 `containers.track`、MM10 `settlements.customer`、MM11 `invoices.customer`、原退款申请及 MM20 `customer.supportDetail`。编辑用原 `orders.demands.save` 和唯一 `multimodal_operations` |
| [proposals.ts](proposals.ts) `createCustomerProposalConsumer` | 按原 Task owner 谓词读 `aiProposal` / `aiProposalVersion` / `aiApproval`；当前场景与原来源复权后调用正式 `createPublicAiApprovalPersistence.decide`。不执行领域动作、不把批准作为业务收据 |
| [finance.ts](finance.ts) | 直接消费已有 MM23 `createFinanceSupervisionContribution` 中 T15/T17/T18/T19，保留原 `withCall`、计量和结果门禁。T37/T38 解析原 `OriginalInvoiceSubmission` / `OriginalRefundSubmission`，重读原 prepare/observe；执行仍由原 MM23 参加者和 Runner 完成 |
| [client.ts](client.ts) `createCustomerAssistantClient(http,sceneCode)` | 注入已有 `OrdersClientRequest`，贡献六个 `multimodal.customer-assistant-*` 普通页面：任务列表、任务、原字段、逐项确认、原批准/业务结果、成果。公共 `ClientOperations` 在派发前保存安全原定位，失应答只查原号 |
| [官网贡献](../../../../apps/multimodal-web/src/assistant/index.ts) `createCustomerAssistantConsumer(routes,session)` | 仅组装 `ClientContribution` / `ClientAccessPort`，复用现有 `CustomerWebsite`、会话、公共加载/错误/确认和操作缓存。中心把 routes 合并进同一个 multimodal contribution，不能注册第二份同 Core contribution |

全部新文件：`contracts.ts`、`ports.ts`、`authority.ts`、`business.ts`、`tasks.ts`、`proposals.ts`、`finance.ts`、`service.ts`、`http.ts`、`client-codecs.ts`、`client.ts`、`index.ts`、本 `README.md`；官网 `assistant/index.ts`、`assistant/README.md`。未修改原冻结组和根装配。

## 已实现的约束

- 身份为 `client + user/userId + tenant`，与 `CorePrincipal.subjectId/tenantId` 前后核对；对象每次由原领域服务重新授权。企业/客户 ID 只是定位，不替代当前 MM02 客户成员及岗位。没有 operator/旧 Rental customer 身份兼容放行。
- `source` 只接受闭合的需求、报价、合同、轨迹、签收、异常/变更、本人账务/付款单、开票/退款申请和本人客服定位。报价保留原卖方、份额、行数量、原价税/优惠/应付、条款/效期/承诺；没有自行求和、换算、补零或将价格试算当正式报价。付款仅读原单，导航到原付款页面，没有资金执行器。
- 复核卡给人工核对实际字段；模型不直接取得这些联系人/地址字段。模型成果必须经 `CustomerResultRelease.release` 及每来源当前复权，业务成功条目还要由 `observeBusiness` 读取该原 Step 登记的 T24 原操作。未成功、计量未完或 unknown Artifact 不释放正文。
- `editDemand` 按所见 `id/revision/sourceHash` 在原草稿基础合并明确字段，保留其他货物行、数量、null、时间、地址和附加服务。不能换需求类型、伪造新行或删除未指定行；地址更换须原 `addressSelections`，原服务在保存/提交事务重核快照。重放同号从原历史版本重建原命令并核原 fingerprint，不能把同号不同输入算成功。新增/删行等完整表单修改仍沿原领域入口，未另造草稿库。
- 只批准 T25/T29/T32/T36/T37/T38/T51 对应的固定客户动作。每个 Proposal `single_action`，每合同独立展示/决定；`decisions` 至多20项逐项观察，某项不可用不抹去其他原结果，也不汇总为“全程已成立”。版本/摘要、过期、当前来源变化要求重新核对；实际执行在原参加者中再次复权和核批准。
- `decisionReceipt` 不调用 prepare/decide/Runner，原批准未观察到保持 unknown。批准已观察到也分别显示原业务操作的 recorded/unknown 与真实状态；开票/退款申请不能展示为已经开票/退款。
- `start` 只能消费 MM21 原持久输入及 `CustomerOriginalStart.enter` 的原首次派发围栏；已存在/unknown 只读原 creationKey，创建成功后至多尝试一次原 Runner。无此围栏返回 `not_connected`；不能用“未查到Task”判断可以重做。没有定时轮询、模型重试或新的请求账。
- 无模型运行仍可读获权原业务/收据并走原普通办理。匿名历史接续、个人/组织主体选择必须由原登录及当前成员来源提供，不能自动把匿名文本绑定成本人业务。

## 中心需要接的准确接口

1. **正式包出口与请求绑定**：本目录在现有 `src` rootDir 之外。中心决定 AI 服务端出口指向 [index.ts](index.ts)，浏览器单独出口指向 [client.ts](client.ts)，不要把服务端 barrel 打进浏览器。`createCustomerAssistantRequests` 给出14项固定 `POST my/assistant/<action>`、client受众和读写属性；中心接原 HTTP/DTO/OpenAPI/Guard、原业务权限、请求时限和 `Cache-Control: no-store`。它不是已挂载路由。官网 [client-business.ts](../../../../apps/multimodal-web/src/client-business.ts)、[access.ts](../../../../apps/multimodal-web/src/access.ts) 及 [customer-center.ts](../../src/customer-center.ts) 的路径白名单也由中心接。
2. **当前本人 Task**：正式 [public-tenant-task-authority.ts](../../../ai-native-server/src/public-tenant-task-authority.ts) 已有 `createPublicClientTaskAuthority`。必须提供当前 `clientPermissions`、主体锁、Task action/source、发布/权益和数据可用观察；同 Native 原 Task/Step/Approval/Gateway 继续共用。不能给恒真回调。公共 [工作中心 HTTP](../../../ai-native-server/src/public-ai-work-center.ts) 的 `withPublicAiWorkCenterHttpAccess` 明确 operator-only，不能直接对 client 复用它的管理诊断路由。
3. **原输入/首启/成果**：[ports.ts](ports.ts) `CustomerTaskBindings.authorizeScene/sources/authorizeInput`，`CustomerOriginalStart.enter/prepareOriginal/runner`，`CustomerResultRelease.release/observeBusiness`。全部接 MM21 原持久输入、动作发布及原任务/成果权威；没有新定义或默认 sceneCode。请求仅携原 locator，不传 scope/actor/权限/Run租约/模型或工具参数。首启 fence 应在已有原请求/节点先落派发状态；后续恢复沿原 Runner，不反向调用本模块 start 重派。
4. **T37/T38**：[finance.ts](finance.ts) 已实际解析 MM23 原快照且调用原 prepare/observe；只需 `CustomerOriginalSnapshots.read(context,taskId,ref)` 取原 Step/Proposal 已保存的不可变材料并复权，注入已装配的 `invoiceSubmissions` 和 `refunds`。原批准决定权威仍须同 Native 核来源及发布。`createCustomerFinanceToolConsumer` 返回原 T15/17/18/19 的窄调用，不负责注册工具。
5. **T25/T29/T32/T36/T51**：核查本树 `packages/multimodal-core/ai/`，除既有 MM23、冻结 MM24 和本组外，尚无 MM22 工具参加者可导入。领域生产者已有 [orders/demands.ts](../../src/orders/demands.ts) `submit`、[orders/quotes.ts](../../src/orders/quotes.ts) `accept`、[exceptions/deliveries.ts](../../src/exceptions/deliveries.ts) `confirm`、[exceptions/changes.ts](../../src/exceptions/changes.ts) `submit`、[exceptions/incidents.ts](../../src/exceptions/incidents.ts) 原报告。中心/原运输作者按其原批准同事务参加者提供 `CustomerActionReviewSource`：固定 kind/code/version；`review` 解原 input/preview 快照并核 hash/对象/版本，返回原 operationId 和已填卡；`observe` 仅读该原操作及当前来源。此处不定义它们新的材料格式、执行器或提案源表，不从 HTTP 正文直调普通提交服务冒充批准执行。已有领域卡及人工入口可以独立接入，五项 AI 执行仍未接。
6. **公共客户聊天与预填编辑**：[platform-client-contracts](../../../platform-client-contracts/src/contracts.ts) 的 `ClientActionField` 只有 name/label/kind/required/maxLength，没有预填/结构化卡槽；[Shell.tsx](../../../platform-client-web/src/Shell.tsx) `ActionForm` 在派发前 reset，失败无法保留输入。最小公共接点应消费同一 `ClientAction.prepare/readReceipt` 和 `ClientOperationStore`，接原受控字段初值/编辑值、dirty/取消保护和失败保留；成功确认或显式放弃后才清空。本组 `prepareDemandEdit(card,{patch,evidence,addressSelections},scope,life)` 已返回原 prepared 数据、保留 input、原定位和 execute，**暂未挂成会清空的空白表单**。尚缺公开的 client chat/Task Input read/answer/原回合持久化消费者；[task-input-context.ports.ts](../../../ai-native-server/src/runtime/task-input/task-input-context.ports.ts) 只是 Runner 服务端读已登记答案，不能拿来伪造聊天提交。`rental-legacy-ai-admin/workbench` 和 Rental 的 `ClientTaskWorkbench.tsx` 均不是通用 client 出口。
7. **普通路由命名冲突**：原 [ClientRuntime](../../../platform-client-contracts/src/runtime.ts) 强制路由以 `${coreId}.` 开头；现有官网 transport/finance/message 路由和 [application.tsx](../../../../apps/multimodal-web/src/application.tsx) 仍使用无 `multimodal.` 前缀。直接将旧组装交 Runtime 会拒绝。本组自身六路由已经使用正式前缀，普通业务 destination 仍准确引用原路由名，不凭空重命名他人入口。中心在统一官网接线时需一起正规化登记/导航/操作引用，或提供原路由映射；未修前不能宣称跨页主线已可用。

## 单Agent与多Agent边界

公共 client 单 Task 权威、原 C05 决定及客户端操作消费者具备正式来源，本组已经消费；原 MM21 发布/首启/Runner/工具/成果与 HTTP/官网总装尚待中心连接。完整聊天澄清、原 Task Input 编辑后续跑、匿名接续、逐合同统一选择面板及人工客服带原材料接续仍未验，不把普通任务页面当成完整聊天。

client 多Agent没有接根子委托、计划/子任务、合并预算与成果发布。本组明确返回 `clientMultiAgent: not_connected`。现有 [core-contracts/collaboration](../../../core-contracts/src/collaboration.ts) 与 [platform-server collaboration](../../../platform-server/src/modules/collaboration/README.md) 是跨 Core 业务映射/automation，不是客户多Agent权威；不拿它们或 operator 工作台替代本需求。支付、签署、文件上传/下载均沿原能力；未接状态保留。

## 必要检查与未验边界

开发起点现场 HEAD `ef3866103ac402d112a30711ce7bdd53ba950c16`；工作期间曾回读共享 HEAD/远端 `19f84277d7f3d3114e22db5af5b5cfc5963353ba`，收口时本地共享 HEAD 已由中心推进为 `3fe09a5edf311f0ee8ea9c7cc2af7f83ce9cce1c`。这些只说明读取现场，不是本组提交；本组仍为未提交独占差异，由中心统一提交。未暂存、提交、推送或操作他人的暂存区。

- 使用已有 `scripts/check-selected-prisma-types.cjs`，在内存 `selectedSchema = publicSchema` 后调用正式 `public-data.ts` 的贡献组合，保留原发行材料校验和 compilerHost 禁止落盘。依赖只读 `D:/工作文件/Zelo/node_modules`，TypeScript 5.9.3 / Prisma 5.22.0，公共组合 schema SHA-256 `c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。
- 服务端用原 `packages/multimodal-core/tsconfig.json` 检查本组 index：1个根入口、1464个源码、0诊断、0磁盘输出；浏览器用原 `apps/multimodal-web/tsconfig.json` 检查 client 与官网贡献：2个根入口、517个源码、0诊断、0磁盘输出。最初将三入口一起套浏览器配置时出现 Nest decorator 配置诊断，随后按真实所属配置分开检查，没有放宽类型或断言。
- 短 Node 内存冒烟加载实际源码及原 `createPublicAiApprovalPersistence` / `createAiTaskTransactionBoundary` / `createClientRuntime` / `createClientOperations`：字段修订保留未改行/数量/null，过期摘要拒绝，Runner失应答累计只1次创建/1次运行尝试，撤权拒绝，原C05只1次批准写入，客户端失应答只1次派发后回读同号，逐项观察返回各原Proposal结果且未再写批准。明示内存存储/权威替身，只证明消费者与原合同路径，不证明真实数据库授权。已捕获并修复本组路由前缀和恢复定位超长问题。
- 未做真实 DB/事务并发/模型/Runner运行/HTTP/浏览器/包构建/完整多合同聊天/client多Agent/支付/签署/文件验收；静态和内存成功不等于 MM25、MM22/23 或整 Core 验收。
- 未新增测试脚本、schema、迁移、服务进程或临时产物，未触碰共享 client/dist。仅进程内加载，没有磁盘输出；负责人既有 `output/.tmp/mm01-host-integration` 未操作。
