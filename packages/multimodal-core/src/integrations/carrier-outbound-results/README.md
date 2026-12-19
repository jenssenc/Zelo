# 承运商原出站双方结果

本目录为原 [carriers/outbound.ts](../carriers/outbound.ts) 提供同事务结果生产者和成组装配入口，并为 [carrier-logistics](../carrier-logistics/README.md) 提供已持久双方结果。它不创建作业、尝试或网络发送器，也不决定运输、费用、支付或客服状态；实际外发仍由原 automation 和已核静态适配器在原权限边界执行。

## 原来源与入口

[createCarrierOutboundResults](service.ts) 返回原命令／事件准备、原结果生产、事件／命令读取和 automation 保留参加者。[createCarrierOutboundResultReader](reader.ts) 单独提供原请求及事件／命令结果读取，不要求业务执行器或注册生产参加者；完整生产者也复用同一读取实现。生产路径为原 automation prepare 固定请求 → 原派发标记 → 原动作和领域办理／收据 → [basis.ts](basis.ts) 的原作业与连接校验 → [postgres.ts](postgres.ts) 的不可变观察；读取路径为普通后台／服务身份先复核当前合同、委托与权限 → 原结果读取参加者 → 原请求／观察和原作业／收据。

[createCarrierOutboundAssembly](assembly.ts) 经本目录 [index.ts](index.ts) 公开，将上述生产者与原动作参加者一次组合为固定实例。输入仍来自真实宿主权威、同 Native 来源、原领域办理／收据和静态适配器，不因装配入口存在而生成业务来源。返回值及安装要求见下方[成组装配](#成组装配)。

只读工厂的 [OutboundResultReadOptions](ports.ts) 仅允许同 Native 仓储参加者，默认使用原 PostgreSQL 仓储的只读模式。它返回六项运输查询读取及内部 `commandRequestIn`／`eventRequestIn` 恢复来源，不包含 `recordPreparedIn`、`applyResultIn` 或外发入口。缺观察或原操作索引继续缺失／待核，不从作业状态生成结果；独立读取不意味着原准备、业务执行或结果生产已接通。

[createCarrierOutboundDomainReader](original-domain.ts) 补充 `domain.readOriginalIn` 的原命令结果来源。宿主以 `resolveIn` 提供同一 Native／原仓储／当前 operator 主体、真实合同或委托 anchor、原领域 family、动作与原请求 fingerprint；指纹须来自原领域的同主体、权限、目标和规范化输入，不能使用出站 requestDigest 或当前对象猜输入。本读取直接调用原 plans／project-plans／waybills／handovers／containers 的 operation、准确历史版本及唯一 operations 索引，逐对象沿原物流权威复核当前合同／受托段和连接的当前及历史 result 字段／历史起点。它只释放完整、不重复且最多100对象的原结果；缺源或超过门槛返回 undefined，其他合同对象拒绝，不按普通页面的获权过滤或明细分页裁剪收据。原命令目标须是收据内明确对象，或本次已核合同／委托的准确历史版本；合同级货物命令的 order 引用不要求复制订单到货物收据，也不能用第一条货物结果代替原目标。

该来源的 completed 仅确认本次原命令已提交，records 保留草稿、取消、拒绝等实际对象状态；不表示整个运输、采购、外部接受或支付完成。每次异步读取后检查固定调用／主体／Native及原请求依据，释放前再核当前成员、anchor、连接和原收据。它没有 applyResultIn 或业务执行／外发入口；真实 loadIn、原领域执行与作业围栏仍须宿主成组安装。Webhook 事件源的业务号及主体不天然等于本次出站号，本来源对 event 返回 undefined；事件源关联必须沿真实 event.receiptReference 另接，不能改号、改 actor 或重新办理源业务补成命令结果。创建类请求没有明确的原对象／修订时也保持未接，不猜结果数组的第一项。

[createCarrierOutboundEventOriginalReader](event-original.ts) 单独读取原事件 `receiptReference` 的完整业务来源，返回 `{ eventId, outboundOperationId, source }`；`source.receipt` 和 `source.outcome.originalOperationId` 保持原源操作号、办理人及企业，不能装成该次出站的业务收据。源信封由原领域事件参加者按原号重建确认，当前对象、成员及当前／历史连接范围在释放前复核。

命令和源事件的原版本读取均使用本次 `anchorIn` 已核定的同一 `facts` 及其 `facts.source`，保留原 Native 和仓储选择。尚无实际运单的铁路阶段由原父合同／计划／委托证明读取范围，缺事实、准确版本或完整原收据仍待核；当前 Booking 后继、源事件字段或出站执行人不能补授权。

- `applyResultIn` 接收原 `CarrierOutboundContext`、`AutomationActionInvocation`、规范化远端结果和 `{ purpose: execute | read_original_result }`。该 purpose 由原参加者在实际发送／查询原结果处固定传入，不由 HTTP 请求决定。
- [ports.ts](ports.ts) 的 `domain.applyResultIn` 必须调用当前 Native 中的原领域服务；`domain.readOriginalIn` 回读同号原领域结果与 `{ tenantId, enterpriseId, operationId, actorId, fingerprint }`。确定的本地状态必须有准确原 `multimodal_operations` 索引，当前对象、技术 ACK 或回调自行拼出的结果不能替代收据。没有原收据时只允许如实记录 unknown／unavailable。
- [contracts.ts](contracts.ts) 保存固定租户、企业、连接版本、静态目标、映射版本、操作号、执行／作业／actionKey、规则版本、真实办理人和消息摘要。命令保持原命令号；事件还必须绑定实际原 outbox，不给命令伪造 outbox。
- 每次观察核原 AsyncJob 已派发、当前尝试、有效领取与 fence，核原不可变规则、原事件和原领域来源收据。原领域回调后再次核同一围栏。结果存储不修改 AsyncJob 状态、attempt 或原 operations。
- 原业务终态只回读，不再次调用业务执行。相同观察不新增版本；同号不能替换目标、消息、作业或主体。已发生或未知外发不允许换尝试办理，仍需原号核对。不同终态或未知可以保留双方原观察，但不会由本模块判为业务成功；双方均声称同一终态却对象集合／原引用不一致时拒绝登记，交原作业保留未知并核原结果。
- `outboundResultIn` 从同一观察返回 remote／local 及原 attempt／fence，核实际原 outbox、原作业、尝试、固定规则／办理人／动作版本及领域收据。后续尝试或原引擎已核待重试不删除历史观察；当前派发缺失或不属于该观察时，运输消费者将综合技术／业务状态保持 unknown。事件和命令读取都核原作业结果引用；有发送前准备且当前已派发时还须匹配原准备摘要与批准。来源缺失返回 undefined，关联冲突报错，不把旧尝试或空集合填成成功。该方法是原已核权读取的内部参加者，不注册独立 HTTP 或扩大权限。
- `outboundResultForIn` 只在原作业尚无结果引用时，按已持久的 outbox／execution 唯一绑定找回同一操作号，再执行相同读取核对。它覆盖业务和观察已提交、作业引用尚未写回的窗口；不能覆盖已有不同原号或损坏引用，也不会把 unknown 作业改成成功。
- [requests.ts](requests.ts) 的 `recordPreparedIn` 只在原参加者已核静态能力、输入 schema 和原批准后登记准确命令或事件投影。事件还绑定已存在的原 outbox、事件及其业务收据；请求只保存实际获权字段。首次登记必须尚无派发和尝试；原 prepare 事务先提交，原引擎随后记派发并执行。派发后的再次 prepare／execute 只能校验已有同号请求，不能补造发送前依据。同号内容、类型、目标及批准不可替换；请求登记不创建业务收据或声称已发送。
- `commandRequestIn(context, executionId)` 与 `eventRequestIn(context, executionId)` 为原 `loadIn` 提供同执行号的固定消息、绑定与准备依据，校验实际原作业及已派发摘要。它们仅供原授权内使用；当前身份、范围、字段和批准仍由原 authority 逐次复核。完整消息仅在内部恢复来源中返回，普通后台和服务响应只投影获权状态与原号。
- `outboundRequestIn(context, outbox)` 为原事件历史查询读取发送前的固定操作号。即使厂商响应丢失、结果事务未提交或原作业尚无结果引用，仍能显示原号恢复入口；缺观察时技术与业务状态保持 unavailable，派发事实只沿原 AsyncJob 显示。原请求、原作业与已有观察的操作号不一致时拒绝替换。
- `commandResultsIn` 按原准备时间提供最多31日、1000条的有界来源；没有准备记录的旧结果沿第一份观察时间读取。`commandResultIn` 按原操作号返回真实请求及可空的双方观察，缺结果保持 unavailable，不能生成空成功。原作业后续尝试不删除历史观察，返回的 snapshot 保留准确 attempt／fence；运输消费者另核当前作业，将未对应当前派发的旧观察标为 unknown，仍只沿原号恢复。缺对象／期望修订或旧观察无此依据时，运输消费者保持不可用或窗口不完整，不从结果对象猜测原请求范围。
- [relations.ts](relations.ts) 的 `commandResultsForEventIn` 为差异关闭读取原交换事件及直接后继所关联的命令。关联沿已持久 automation 事件、指纹与原事件收据核实，不能使用命令文本或人工说明。按同一原截止最多1000条；不以入站接收时间截掉先发后收的原命令，原事件缺失保留不完整。

## 中心组合

1. 原 `CarrierOutboundAuthority` 继续负责 `withCurrentAuthority` 和 `loadIn` 的当前身份、连接、对象、字段、批准和静态目标权限。构造本生产者时传入固定 `actionId/version`、原 `joinIn` 及原领域 `domain`。不能把本生产者再次作为 `domain.applyResultIn`，也不能以恒真来源替代原业务。
2. 使用返回的 `composeAuthority(originalAuthority)` 一并安装 `recordPreparedIn` 和 `applyResultIn`，再传给原 `createCarrierAutomationParticipant`，避免只装结果写入而遗漏发送前原请求。首次准备沿原 prepare 事务保存命令或事件请求；同一原执行 Native 中完成业务与观察写入，任何异常必须由原执行边界整体回滚，不得捕获存储失败后仍提交原业务。
3. `joinIn(native, tenantId, write)` 返回原 Core 锁内的同一 Native、同租户仓储；原 prepare 权威须允许此原请求登记参加该事务。默认使用 `PostgresCarrierOutboundResultRepository`；测试或已有宿主注入 `repositoryIn` 时仍强制同 Native／租户。没有根事务、连接池或内存生产回退。
4. 把 `outboundResultIn`、`outboundResultForIn`、`outboundRequestIn`、`commandResultsIn`、`commandResultIn`、`commandResultsForEventIn` 传给原 `CarrierLogisticsOptions` 或 `CarrierManagementHost.logistics`。原持久来源已经安装而业务执行参加者尚未就绪时，可用 `createCarrierOutboundResultReader<Native>()` 提供这六项读取，不能为构造查询填占位执行器。原消费者继续核当前连接、真实合同／委托、成员／服务身份与租约；本存储不授予历史读权。`PersistedOutboundResult` 唯一合同在本目录，旧 `carrier-logistics/outbound-evidence.ts` 保留兼容导出。关闭来源必须同时核事件与命令，遗漏命令参加者时继续待核。
5. [schema.sql](../../../migrations/001-postgres-baseline.sql) 仅为正式迁移候选。中心负责迁移编号、登记、包清单、原宿主组合及实际执行授权。四张表分别保存原命令请求、原事件请求、固定结果关联和观察版本；准备及首次未知结果可能尚无本次出站的业务收据，因此不把 operationId 外键绑定成虚构的已完成业务，确定结果由写入和回读时的原索引检查保证。尚未安装的候选需整组采用，不执行历史请求回填。
6. 将 `eventRetention`、`executionRetention` 加入原 automation 的保留参加者。只要原命令／事件请求或结果仍引用该事件／执行就阻止原清理器删其依据；本模块不启动清理器，也不删除原请求／观察或另行决定保留期限。该接点覆盖尚无结果的原请求。

## 成组装配

`createCarrierOutboundAssembly(options)` 接收固定 `actionId/version`、真实 `CarrierOutboundAuthority`、同 Native 的 `joinIn`、原 `domain.applyResultIn/readOriginalIn`、已核静态 `adapters` 及可选同源 `repositoryIn`，通过原 `composeAuthority` 与 `createCarrierAutomationParticipant` 成组组合。缺必要来源或静态适配器拒绝，不内置占位权威。原 `withCurrentAuthority/loadIn` 继续逐次核身份、连接、对象、字段、批准及租约。

| 返回值 | 原宿主消费入口 |
| --- | --- |
| `action`、`authority` | 将同一 `action` 加入原 automation 静态动作集合，使用组合 authority 执行 prepare 原请求登记、execute 同 Native 原业务与观察、readOriginalResult 同号恢复。 |
| `recovery` | 将 `commandRequestIn/eventRequestIn` 接原 `loadIn` 的固定请求恢复来源，原当前权限仍须复核。 |
| `logistics` | 将六项 `outboundResultIn/outboundResultForIn/outboundRequestIn/commandResultsIn/commandResultIn/commandResultsForEventIn` 一并供原物流查询及差异关闭消费。 |
| `eventRetention/executionRetention` | 分别加入原事件／执行保留集合；保留既有参加者，不启动清理器。多动作共用原保留 ID 时，中心核真实同源后去重，不重复注册同 ID。 |
| `installationGaps(installed)` | 回读实际动作、物流、恢复及两类保留集合，按同一实例逐项列出缺口；同名另一实例不算本组已安装。 |

仅安装六项查询时，仍会列出动作、两项恢复及两项保留共五个缺口。`installationGaps` 返回空列表只证明这些引用齐全，不证明持久来源、当前权限、实际外发、业务终态或正式验收；不能仅将工厂返回值填进检查来宣称宿主已接通。根宿主与包资产须显式消费这一公开入口，不能以查询装配代替完整出站安装。

原权威已有 `recordPreparedIn` 时，组合在同一 Native 中先执行原准备参加者，再登记本目录固定请求；任一异常原样传回原事务，不捕获后提交。动作标识、回调引用、适配器声明及返回实例在构造时固定。不能把结果生产者再作为原领域或原权威；直接复用本工厂返回的写入函数会拒绝，包装函数及其他来源的真实性仍须宿主核定，不能用包装绕过原领域边界。

## 验证与剩余入口

既有内存类型检查入口为本目录 [index.ts](index.ts) 与 `carrier-logistics/index.ts`。必要 stdin 冒烟使用实际 PostgreSQL 仓储实现和内存 SQL 替身，经过原 automation 参加者，核 ACK 待核、同尝试迟来结果、终态重复去重、原业务索引缺失、换号／换尝试拒绝、持久消费者读取及原号缺写回恢复。没有新建测试脚本或运行器，未执行 SQL、启动 worker、访问厂商或创建临时环境。

成组入口的必要类型检查沿原工具及本 Core tsconfig；短 stdin 冒烟只核实际工厂组合、同一实例、已有准备回调保留、安装缺口、固定动作及缺来源拒绝。内存宿主替身只证明装配和异常传播，不证明真实领域执行、事务回滚或厂商结果；既有生产者行为证据按固定源码复用。

原准备及结果生产接入需要中心提供具体原领域的同 Native 办理和同号结果投影；独立读取只需正式持久来源，但也必须先由中心安装并核定正式迁移。未安装时不得供给默认 SQL 读取并把缺表异常当完整空窗口。本结果存储不生成运输状态。事件 outbox、原命令及无结果观察状态均已有运输范围的普通后台／服务身份消费者。首次准备仍须原 `CarrierOutboundAuthority.loadIn` 从原规则／业务生成并核准实际请求；后续可沿 `commandRequestIn`／`eventRequestIn` 读取固定原请求，不能借此省略当前权限。安装前既无原请求又无观察的历史出站仍缺准确原号或消息依据，不从 AsyncJob 数量、当前对象或人工说明回填；全量旧历史验收仍需其原来源。
