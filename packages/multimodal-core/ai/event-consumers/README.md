# 有限事件与原待办 / 分析消费者

本目录实现 MM24 首组跨角色交接：需求提交→受邀企业、报价发布→获权货主、监管说明要求→企业、治理分派→责任方。正式依据为现行需求第15节及任务8.4～8.5。这里只贡献原对象投影、Task 源参加者和原 Task/Runner 消费者；不注册中心工具，不复制 MM17 政策、调度器、Runtime、消息或操作账。导入 [index.ts](./index.ts) 不启动后台工作。

普通来源与唯一合同已归入 [Core普通待办模块](../../src/communications/work-items/README.md)并由其正式编译／资产和只读HTTP贡献装配；本目录原入口只转出同一实现，Task源与运行参加者继续在此。浏览器消费正式 `@rental-os/multimodal-core/event-work-items` 纯合同出口，不加载本目录Task或服务端入口。原字段、稳定意图、来源复权和未接状态保持；静态根装配不表示实际宿主或完整MM24已验收。

## 入口、存储和消费者

| 本组文件 | 责任与直接接点 |
| --- | --- |
| [contracts.ts](./contracts.ts) | 四类闭合场景、最小待办、稳定意图键、可回读的输入引用及受限成果；场景代码是待 MM21 发布的贡献，不表示已上线 |
| [ports.ts](./ports.ts) | 同 Native 映射、原身份、首次启动、唯一意图、既有 Runner 与成果释放的具名窄口 |
| [service.ts](./service.ts) | `MultimodalEventConsumerService.read/forMessage/readIn/resolveInputIn`；普通消息详情只交本人原收件 ID，监管页交原事项操作号；AI 关闭仍能读原待办 |
| [postgres.ts](./postgres.ts) | `createPostgresEventRecords` 只读原 `automation_events` 和本人 `multimodal_message_recipients`；没有写入、扫描全用户或新表 |
| [natives.ts](./natives.ts) | `createPostgresEventNatives` 从原 repository→Native 登记取准确 SQL／Automation 同一引用，异步前后核当前主体与范围 |
| [receipt-sources.ts](./receipt-sources.ts) | 四类原收据与统一操作号元数据核验；元数据不充当业务结果，缺原正文或混域直接拒绝 |
| [services.ts](./services.ts) | `createEventConsumerSources` 复用根原订单／客服／报表；`createPostgresEventConsumerServices` 组合原待办服务和同 Native 来源，无 Task／C06 前置 |
| [orders.ts](./orders.ts) | 需求、询价、已发布报价的当前复权和原收据投影 |
| [governance.ts](./governance.ts) | 原客服治理的待接手/已负责投影；不给内部意见、附件或他人会话 |
| [supervision.ts](./supervision.ts) | 原监管 case/event/收据与当前报告对象 ACL；目前无 MM20 事件时明确 `not_connected` |
| [task-sources.ts](./task-sources.ts) | `createEventTaskSources` 返回公共 `AiTaskCreationAuthority`、`AiTaskCreationReceiptAuthority` 和当前输入读取；创建使用原 Core 租户锁及同 Native |
| [tasks.ts](./tasks.ts) | `createEventAnalysisConsumer.start/observe/readResult` 消费原 Task 持久化及宿主已有 Runner；只读恢复不创建或重跑 |
| [index.ts](./index.ts) | 本组独立导出，中心按原包/宿主窗口装配 |

数据以原询价/报价、监管事项、客服工单为准，没有另一份“待办状态”。`pending/changed/resolved` 是读取时的投影；`waiting_assignment` 表示原提交收据没有企业询价引用，不能猜承运方。`not_applicable` 不表示业务成功。普通办理仍进入原订单、报价、监管和客服服务，不依赖 Agent 可用。

## 原生产者与当前受众

| 场景 | 原生产者、收据和验证 | 当前受众 / 最小结果 |
| --- | --- | --- |
| 需求→企业 | [demands.ts](../../src/orders/demands.ts) 的 `submit_demand/assign_inquiry`；[order-communications.ts](../../src/order-communications.ts) 的 `createOrderEventSource.confirm` 重建原事件并核精确版本 | 只取**本次原收据**内的 inquiry，不把后来新邀请拼到旧事件；沿原 `OrdersWorkflow.enterprise` 当前成员/岗位/企业状态；政府和独立运营读权不代企业处理 |
| 报价→货主 | 原 `review_quote` 成功收据及 `quote.ready`，必须存在原 `approved + releasedAt`；原事件摘要一致 | 仅真实 client，经原 `orders.assertReadIn(...,"customer")` 查当前客户关系；不输出采购价、条款正文、联系电话或其他客户 |
| 监管→企业 | [reporting/governance.ts](../../src/reporting/governance.ts) 的 `open/review`，统一索引核原身份／指纹／企业，原 `reporting_result` 和同 caseRevision 的 `requested/supplement_requested` 核正文 | 当前企业报告范围、`reporting:supervision-reply`、原业务引用 ACL；不把政府/运营当企业答复人；本文不复制说明正文或证据 |
| 治理→责任方 | [communications/service.ts](../../src/communications/service.ts) 的 `create_assign/assign/accept_assignment`，原工单版本、原收据和 `support.assigned/support.assignment.accepted` | 当前准确待接手或负责对象，经原 `assertAssignmentTargetIn/assertSupport` 及治理共享释放；待接手不等于已接手，转责后旧引用不授予权限 |

MM20 来源沿 [events.ts](../../src/communications/events.ts)、[platform.ts](../../src/communications/platform.ts) 的原登记和投递。这里只读取原投递引用，未收件返回 `not_received`，从不补发第二条消息。监管来源目前可以由原监管页/已知收据消费，但其生产者未追加原 MM20 公开事件，不能声称已主动通知。

`EventWorkItem` 仅含原对象/修订、原操作号、事件摘要、当前状态、有限场景/意图和本人投递引用。原输入 hash 不含可变当前状态或送达状态；后续办理不改变旧 Task 的输入证明。稳定键绑定 tenant、企业、场景、目标对象/修订和意图，不按接收人或重复事件换键。相同键而来源不一致会拒绝，不给另一个 Task。治理目标为平台责任方时 `eventOwner` 选择原运营负责人代码；企业责任方选择承运商负责人代码，代码本身不授权限。

## 统一索引与普通待办来源

四类来源从[统一操作索引](../../src/operation-index.ts)读原 tenant／operation／actor／request_sha256／enterprise_snapshot／storage_kind。它只定位收据；请求指纹与原事件 envelope 的指纹分别核对，不能混用。需求、报价、治理和监管仍消费原 legacy 业务收据，经原仓储解码并与索引核原办理人、请求指纹和真实企业；监管还核同一企业快照。缺索引、原表为空、错域或缺正文均拒绝本次读取，不能据此判断未执行、改号重办或把损坏来源投影为 `not_applicable`。039 的安装、历史键回填和根准入仍由宿主负责，本目录不写索引或迁移。

订单复用原 `createOrderEventSource.confirm`，从本次收据的精确版本核事件及办理人；需求只取该收据内的原询价，不拼后来的邀请。报价仍须原 `approved + releasedAt` 及当前本人／客户关系。治理重建原 `communicationEnvelope`，核工单精确版本与当前责任／待接手权威。监管沿原报表当前读权、原 case/event/receipt 和精确 `sourceVersion`，原期间引用也走[原共用下钻](../../src/reporting/references.ts)，不借普通 `reference()` 另开事务。

普通 `forMessage` 从本人原收件 ID 调用原 `assertMessage`；记录的投递还须从同一原仓储回读并与已确认事件核完整指纹。未收件保留 `not_received`，监管无原 MM20 事件保持 `not_connected`，不补发。释放待办前在同一 Native 重读有限投影，来源／当前版本／责任／收件改变即拒绝；每次仍核原权限，不缓存授权或另存待办状态。

## 中心装配顺序

1. 用 `createPostgresEventConsumerServices({ execution, core, clock? })` 传入原 `createPostgresMultimodalExecution` 和根已有 `MultimodalService`，一次组合本目录原待办服务、事件／收据来源及 `createPostgresEventNatives`。该工厂不创建根服务、仓储或事务，导入不调用业务。也可用 `createEventConsumerSources(core, natives)` 为原实例显式提供来源；报表引用沿根原 `authorizeReportIn` 和原共用下钻，普通与期间均核当前范围。普通 `forMessage` 使用本人原收件和 `assertMessage`；`readIn` 供同一原事务消费者，不能直接暴露给不受控请求。只需原普通业务和039准入，不以 Task／Runner／C06在线为普通待办前置。
2. MM21 从正式 `@rental-os/ai-native-server/public-tenant-task-authority` 绑定 operator/client 当前会话，提供 `EventTaskAuthority.withCurrent`。它须在整个回调前后核当前 Auth/Guard/ALS、Core 授予、场景发布、权益、预算/原范围。`create` 与 `read_original` 分开：AI 停用不等于恢复执行，也不自动删除当前仍有读权的原收据。这里强制同真实 user、tenant、audience，不从事件字段构造身份。
3. 将 `createEventTaskSources` 的两项源权威传给正式 `@rental-os/ai-native-server/task-persistence` 的 `createPublicAiTaskPersistence`，使用**同一**严格 Task transaction boundary 与原 action authority。`assertCreationOpen` 在原 `multimodal_tenant_locks` 下跨 owner 查原 `ai_tasks`，防止两个成员对同一意图各开一条任务；再调用 `assertAnalysisIn` 参加 MM17/MM21 原唯一意图分配，当前对象再次复核。`registerActions` 必须登记此原 Task 的有限只读分析步骤，不允许 R1/R2/R3 业务写入混入本事件分析路径。
4. `EventTaskFirstStart.enter` 由 MM21 原持久请求/动作节点或原自动化派发标记决定首次启动。必须先保存原派发状态，同 locator 后续包括中断和 unknown 均返回 `observe_only`。不存在 Task 行不是可重发证明；缺该端口直接 `not_connected`，不调用 create/Runner。成功创建仅代表 Task 元数据已保存。
5. 可选 `EventAnalysisRunner` 必须引用**宿主已有** `@rental-os/platform-server/ai-runtime` Runner，`prepareOriginal` 从原 Task/Run 的存储版本取得领取参数，并重核当前来源、原 MM17 意图所属人、场景/工具发布、有限 readonly 计划、资源和 Gateway。此处不 new Runner、不执行工具或 Provider、不轮询。已存在/unknown Task 只读；新建成功才至多尝试一次原 Runner。运行失应答保留同 Task/Run，恢复由原运行边界办理。
6. `EventResultRelease.release` 接 MM21 正式成果门禁，逐来源重核当前权利和外发投影。没有该门禁仅回成果元数据。未知/计量未完、非成功或源已变化不释放正文；读取前后再核原输入。只允许有限纯文本与准确原目标，不接模型 URL、导航或业务成功声明。原 AI 单任务成果可接；多 Agent 根/子委托及成果门禁仍须各自正式合同，不用单 Task 冒充多 Agent。

普通待办已由Core正式模块贡献根实例、三项只读HTTP、纯浏览器合同和固定资产；其真实安装与页面仍按原任务核验。本目录Task参加者仍在 `src` 编译目录之外，正式AI入口、宿主及完整发布继续由中心接入，不能把源码可导入当成已发行。客户端不传 tenant/actor、Task/Run 领取参数、首启标记或权限字段；只交闭合场景/输入引用和待查原 resultId。

## 具体未接点

| 真实来源 / 缺口 | 最小接法与影响 |
| --- | --- |
| [公共任务权威](../../../ai-native-server/src/public-tenant-task-authority.ts) 已有 `createPublicTenantTaskAuthority/createPublicClientTaskAuthority`，但 `.bind` 需要原 bearer/ALS/当前会话 | 现可接普通当前用户单 Task；该出口未提供本 Core 后台持久委托。不能缓存 token、把企业 ID 当用户、或将 client 改成 operator。后台分析未接时保留普通待办 |
| [原自动化权威](../../../platform-server/src/modules/automation/authority.ts) 已有 `withAutomationDelegate`，读取原规则固定 operator 及当前角色；[公共 Task 上下文](../../../platform-contracts/src/ai-context.ts) 对 automation 是独立契约 | 并非“底座没有委托”。缺的是该正式委托→本 Core 范围/原预算/Task 当前权威的受控桥接和本组只读意图登记；待中心/MM21 接入，不能用普通会话适配器伪装 worker |
| [公共 Task 仓储](../../../ai-native-server/src/runtime/task-creation-persistence.repository.ts) 的原唯一键按 scope/audience/owner 隔离；[AiTask schema](../../../ai-native-data/prisma-public/schema.prisma) 同样如此 | 本组已补原 Core 锁下跨 owner 排他。MM17/21 尚须实现 `assertAnalysisIn(native,item,identity)`，核原业务意图/TMS/自动化唯一责任，不默认允许或重写政策 |
| `createPublicAiTaskPersistence` 提供 create/readCreation，没有本 Core 首次调用的持久派发门禁；[work-center/application.ts](../../../ai-native-server/src/work-center/application.ts) 只承接其原诊断会话 | 中心/MM21 绑定原请求/动作节点提供 `EventTaskFirstStart.enter`，原入口未接时不创建/运行。不能借用管理诊断场景、写第二张请求/操作表，或因一次查询为空重启 |
| [监管生产者](../../src/reporting/governance.ts) 保存原 case/event/收据，尚无 MM20 事件 append/handoff | 中心与 MM13 给同 Native 原事件参加者及有限企业受众。现有 `supervision` 输入仍能验证原收据并形成普通待办，投递保持 `not_connected` |
| MM21 场景发布、有限计划、成果投影及原 UI 尚未装配 | 本组四个 scene v1 是静态建议贡献，没有宣称工具已发布/模型已跑/多 Agent 已接。缺结果门禁只回元数据；普通消息/监管/客服页面继续办理 |

## 固定来源和必要验证

本组开发核对工作树 HEAD `ef3866103ac402d112a30711ce7bdd53ba950c16`，本组为未提交独占差异，不把共享 HEAD 当作本组已提交证据。其他冻结目录未改；中心负责统一提交。

以下保留首组原稿的离线证据；统一索引、具名 Native／普通来源工厂及释放前复核的当前阶段字节和必要验证，留原多式联运 Core 开发记录。普通来源接通不表示根包／HTTP／宿主已经安装，也不恢复 Task 首启或运行未接件。

- 原 `check-selected-prisma-types.cjs --mode rental-ai` 不能用于此公开检出：其旧 `packages/ai-native-data/src/data.ts` 已不在本树，首次执行在读取该文件时退出，未生成声明。
- 使用同一检查器的内存入口，在 `selectedSchema = publicSchema` 后调用正式 `public-data.ts` 的 `createPublicAiDataContribution/composePublicAiPrismaSchema`，其登记材料原 hash 校验保留，再检查本组 [index.ts](./index.ts)。读取主仓 `node_modules`，TypeScript 5.9.3 / Prisma 5.22.0，原 compilerHost 禁止落盘。914 源文件、0 diagnostics、0 diskOutputs；组合 schema SHA-256 `c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。
- 短 Node 内存冒烟消费实际源码：原询价、治理待接手、监管要求投影；同键跨所属人冲突；撤权拒绝；Runner 失应答后 observe/再次 start 均不重启（1 次创建、1 次运行尝试）；创建本身失应答且暂未读到 Task 时，原首启参加者使再次 start 只读，累计仍只 1 次创建尝试。监管事项与其事件允许原生产者两次 stamp 的时间差，用 caseRevision/主体核原关联。使用明示内存事实与端口替身，外部调用 0，落盘 0。首次加载 barrel 时原检查器的小型 transpile loader 不支持 Nest decorator，随后只加载本组领域/Task 源文件完成冒烟；不将其算成宿主/Nest 运行验证。
- 未验：真实数据库同事务/并发、报价完整页面、公共 Task 存储与 Runner 实跑、持久首启/委托桥接、成果门禁、client 多 Agent、原监管通知、HTTP/包/宿主/真实界面。没有发短信、运行模型或模拟发送来证明送达；本结果不代表 MM24 或整 Core 验收。
- 未新增测试文件、脚本、schema、迁移、服务进程或临时产物；`output/.tmp/mm01-host-integration` 为中心既有目录，未操作。
