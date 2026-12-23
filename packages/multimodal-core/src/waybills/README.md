# 运输执行接点

运单详情可带 `summary=arrival`，运单列表沿 `summary=dispatch`。两者用[同一到达依据](context.ts)读取 `arrivalRoute`：按本运单执行版、流向与接续边区分中转、全程终点、逆向和待核。直签第一份合同的终点不等于整票交付地。摘要不写回原单，旧请求不要求新字段。原交付动作仍从实际合同及保管量复核，不接受页面传入的办理方向作为凭据。

调度台查 `transport-execution` 时可为 `kind=waybill` 指定 `summary=dispatch`。同一次逐单读取核权后，`dispatch` 按运单 ID、修订和段 ID 对应原段标题、合同模式与能核实的执行方快照。委托看原委托中关联的执行企业，自营看原成交卖方。不展开报价、跨企业趟次或其他货物；不指定时仍返回原分页。旧记录缺少依据时只显示原编号，不用收发地址推断中转区间。

原[运输执行详情](../../admin/waybills/detail.tsx)沿本次配载收据准备实测装载，核原趟次、节点和铁路批复关系；装载后可回原趟次或铁路货票，发运后按原收据准备到达。趟次待装载运单使用服务端分页，分页结果不表示整趟完成。办理表单绑定开始时的原版本，刷新后版本变化须重新核对；[铁路实装核对](../../admin/waybills/railway-request-forms.tsx)换单时清除旧货票及更正依据，实际命令仍由服务端检查原版本、权限与业务状态。

项目散货的[直接过驳](../handovers/direct-transfer.ts)由交接域核双方原签署，[lifecycle.ts](lifecycle.ts)在同一原事务核下段有效合同／委托、逐行计量、趟次与容量，直接保存已装载运单和唯一原装载收据；没有虚构节点位置或货物领用预留。`directLoad` 保留原操作、交接准确版本及本次安排的趟次版本，原号恢复逐项核历史。其后的发运、到达、签收及趟次结束仍沿原方法。原场站卸回和实收更正不适用于没有入库事实的过驳，铁路大宗和整箱沿原专属依据办理。

[订舱客户适配](client-bookings.ts)的每次prepare只派发一次申请／决定／取消请求；后续execute沿原reference只读booking-operations结果。失应答保持unknown，不能再次POST或换申请号；本人权限与页面寿命继续沿原客户边界。

## 关联短驳的原条件解除参加者

[trunk-failure-release.ts](trunk-failure-release.ts)提供`createTrunkFailureReleaseParticipant(getWaybills,getPlans,scope)`，交原`orders.dependencies.trunkFailures`同Native消费。[bookings.ts](bookings.ts)的`failureForConditionIn`只向有本合同当前权限的企业返回关联失败最小投影；不开放干线联系人、外部原件或报价。原申请须覆盖该干线整份同单位货量，不累加重试、不换算箱／TEU；仍有其他干线合同、未决订舱或无法归属的同区间申请时拒绝解除。原拒绝／外部结果与关联合同请求沿相同项目锁串行核对。

当前支持无实物责任的完整未开始合同；原运单／趟次／自营或未接受委托的取消保留各自原操作与收据，并绑定父事务。共享趟次有其他有效运单则保持，未决外部订舱不当作释放。已实收／装载、未释放货物预留、上下段交接承诺或已接受外委须先沿实际责任办理；缺来源不能放空成功。原订单负责唯一重订份额和退款待核义务，真实退款、事件自动派发与根HTTP／Guard装配另接。本参加者未进行真实SQL、HTTP、浏览器或完整配载释放验收。

原明确拒绝在同一Booking历史版本保存可选`failureOperation`定位，仍只生成原运单收据；客户Booking投影移除此内部字段。`failureChoicesForConditionIn`只读本合同已接受条件下的最小原失败列表，沿当前订单／运输权限复核，不包含干线联系人或外部原件。旧历史缺原号、原结果未找到或范围不符时不造可选结果；选择不释放预留，原提交事务仍核全部未决承诺。普通入口见[原合同办理](../../admin/orders/detail.tsx)。

[index.ts](index.ts)提供模块合同、服务、仓储、HTTP定义、审计投影和原计划／安全的事实参加者。入口为[service.ts](service.ts)，业务分别沿[lifecycle.ts](lifecycle.ts)、[trips.ts](trips.ts)、[resources.ts](resources.ts)与[documents.ts](documents.ts)办理；[postgres.ts](postgres.ts)使用原租户事务保存当前索引和不可变版本，所有动作仍写唯一`multimodal_operations`。

## 中心装配

关联成团条件由原[订单参加者](../orders/README.md#关联干线成团条件)提供：向`dependencies.trunkFormation`注入真实`orders.trunkFormation`，在[context.ts](context.ts)的装载／发运门槛同Native观察。缺参加者、缺原确认或当前有效干线量不足保持阻断；配载、节点接收和原安全检查仍分别执行。条件解除另沿上方原参加者办理，不能从成团截止或原款项未知推成解除或退款成功。

- `MultimodalWaybillsService(execution, dependencies, clock?)`使用[ports.ts](ports.ts)的`WaybillsExecution`：request是`Omit<ExecutionRequest, "permission"> & {permission: WaybillPermission}`；work使用`PlansStore & {waybills: WaybillsRepository; resourceSafety: ResourceSafetyRepository}`和`PlansAccess & {waybillPermissions: readonly WaybillPermission[]}`。原Auth、Guard、ALS、tenant／workspace／location／dataScope／audience及唯一租户写锁不变。
- `PostgresWaybillsRepository(tx, tenantId, writable, {enterprise, audit})`参加原事务；`enterprise`读取当前实际企业，`audit`消费`waybillAuditProjection`。`WAYBILL_PERMISSIONS`为`waybills:read/manage/execute/self`；`self`只用于client本人预订。政府全局监管仅可读，企业写入仍核当前成员和岗位。
- [http.ts](http.ts)导出`MULTIMODAL_WAYBILLS_HTTP`及`createWaybillsHttpHandlers(service)`，所有入口为operator企业业务。`waybillsPages()`在[后台贡献](../../admin/waybills/index.tsx)提供模块入口、企业工作台、详情和共用编辑页，由原admin/index注册。页面不创建HTTP、QueryClient、令牌、宿主或私有主题。
- [调度权限](context.ts)要求运输写入同时满足本企业有效在岗、具体操作权限及业务状态。运营查阅逐企业核对授权集合，监管保留原读权。平台及监管身份不能代企业调度。资源占用可沿原引用回查趟次、运单或班期申请，各详情独立核权。返回链接保留业务类别，查询条件只保留在当前会话。
- 原operations读取应在企业旧收据解析前按`waybill_result`分派，调用`decodeWaybillReceipt(tenantId, operationId, row)`及`service.assertReceipt(context, receipt)`复权。`WaybillReceiptLookup`是本模块闭合合同；其他模块占用同一operationId返回`operation_conflict`。不开放此企业收据给普通客户。
- 原MM20参加者实现`dependencies.events.appendIn(context, WaybillsEvent)`，支持`waybill_assigned/loaded/departed/arrived/cancelled`及record.kind=`waybill`。事件时间取已保存同revision对象的`updatedAt`，恢复读取`repository.version(kind,id,revision)`。整趟发到的一份收据可包含趟次及多个运单，须按事件record在原收据records中匹配，不假定事件必为第一对象。保留whole-order的enterpriseId与实际actor/operatorEnterpriseId，不能推造requesterUserId或另一套消息账。
- `createWaybillExecutionFacts(context => 已装配的原store或undefined)`直接实现MM06的`executionFacts.planIn/commissionIn`；缺仓储返回`not_connected`。`createWaybillSafetyImpacts(store)`提供MM18的`transportImpacts`，除安全权限外还核当前`waybills:read`和企业范围；实体资源查询读取真实容量与趟次。节点作业影响仍须MM08来源，当前保持`not_connected`。
- 逆向委托的[保管观察](commission-custody-facts.ts)同时读取本份原接受依据、双边交接、场站留位、项目位置、隔离和出库预留。尚无本方运单不表示尚未实收；待确认交接和未释放留位仍有承诺，实收或更正待确认仍有执行。已反向更正必须有同次反向移动、准确历史及唯一交接收据，并且没有剩余保管／占用。缺原`handovers.records/version/operation`保持`not_connected`，不按到期或撤回自动释放。

[012-waybills.sql](../../migrations/001-postgres-baseline.sql)是原001～011之后的正式迁移来源，已接原迁移链，尚未执行。模块草稿不作为运行依据。迁移只为原操作账增加结果列，并增加运输对象／不可变版本两表；资源锁定复用`multimodal_transport_records`。原单身份按运输方式、类型、签发方、单号去重，内部趟次／运单号在实际承运企业内唯一。

## 班期预订接点

[booking-http.ts](booking-http.ts)提供`MULTIMODAL_BOOKINGS_HTTP`与`createBookingsHttpHandlers(service)`，与运单21个定义合为32个入口。企业仍沿`transport-execution`查询kind=`booking`，在模块同一详情页提出份额、登记外部原申请及取消；客户走专用`my/transport/bookings`和`my/transport/booking-operations/:operationId`，不得改读operator的全域operations。`WaybillReceipt`增加必填可空的`requesterUserId`：独立预订动作存真实原申请人，其他运单动作存null。客户返回闭合`CustomerBookingReceipt`，不包含容量对象或其他客户结果。

服务暴露`service.bookings.assertReadIn(context: WaybillsContext, value: Booking): Promise<void>`供MM20在原事务复权：client须有`waybills:self`且本人，operator沿原`waybills:read`、企业成员／范围；`service.bookings.assertReceipt(context, receipt)`核原客户与申请关系。独立预订收据只有一项booking；分派、取消运单或真实卸回可在一份运输收据中同时包含waybill、capacity与booking，不把整份收据开放给客户。

原消息参加者通过`dependencies.bookingEvents.appendIn(context, event: BookingEvent)`接`booking_requested/offered/responded/external_recorded/cancel_requested/cancelled/rejected/allocated/restored`。事件使用准确booking版本的`updatedAt`；重建沿原`waybill_result.records`匹配kind、id、revision、state，并用`repository.version("booking", id, revision)`读取事件时的真实`requesterUserId`和`enterpriseId`。转配及卸回的收据第一对象可能是waybill、`requesterUserId`为null，不能因此丢失或伪造预订事件申请人。当前复权重新读取当前booking再调用上述权威。缺消息参加者会拒绝本次写入。

[client-bookings.ts](client-bookings.ts)导出`createBookingsClientPort(http: OrdersClientRequest)`，HTTP由原宿主注入，正式`client-bookings`包出口已由中心注册。客户页面贡献是[bookingClientRoutes](../../../../apps/multimodal-web/src/transport/bookings.ts)，已由中心与原`transportClientRoutes`一起装配。公开班期选择入口（MM04）跳已登记的`transport-booking-request`并带`{id, version}`；该页面通过`GET my/transport/booking-schedules/:id?version=...`读取最小已发布资料，服务器再次核可见、企业状态和截单时间。当前没有伪造公开班期列表或匿名申请通道。

申请10个标准箱位、企业只可供6个时保留原申请10，保存待客户确认的6和余量缺口4；客户接受只确认该提议版本，不重复扣容量。已确认预订转运单时在原容量记录上挂tripId／waybillId，要求同客户、同企业、同班准确版本与完整已确认数量；实际未发卸回或取消运单恢复为原预订reserved，外部份额仍须按原申请取消。外部unknown、计划到期、取消请求都不能释放或换原申请号重订。

### 订舱的原干线合同来源

[booking-contract-source.ts](booking-contract-source.ts)沿现有`dependencies.projects.workflow.dependencies().orders.contractScopeIn`读取真实项目合同。本人班期预览可选择同企业、同区间、同方式及约定时段内的已接受`MULTI_DIRECT`干线合同；只投影本人范围，不带其他合同价格。原预览GET增加可选`orderId/orderRevision/offset`，原申请POST增加可选`contract`，路由及权限不变。服务器重新核选定版本，在项目锁内保存`contractSource`及原申请号；合同、项目、配置、服务范围、报价版本和有效货物量保留在原Booking JSON历史，无新表或索引迁移。申请量只与同单位合同量比较，不把箱只数换算成TEU。

普通客户从原班期申请页选择合同，原企业详情展示货主选定范围。提议和接受复核当前合同、区间及货物义务；取消或核对已发生的外部事实使用原历史，不因合同后来变化而阻止收尾。转配原运单时核同一合同、项目及货物；无绑定的历史独立预订不被猜成项目合同来源。当前授权、配载、安全及真实交接仍由各原服务决定。

`service.bookings.failureIn(context, {operationId, bookingId, bookingRevision})`供同Native受权参加者只读核拒绝：先核本人或当前企业读取权，再核原客户申请、唯一`waybill_result`指纹、准确前后历史及本Booking容量已释放。只输出`carrier_rejected`或`external_rejected`的原合同来源；缺原操作结果返回null，冲突拒绝。未知、超时、主动取消、未关联的独立申请均不能作为成团失败。该观察本身不取消合同、不释放其他合同预留、不写退款结果；部分订舱失败也不证明整条干线已无法落实，后继条件处置仍须核关联范围、截止、其他承诺和未发运事实。

2026-12-07原服务内存冒烟覆盖本人合同选择、申请／提议／接受、企业及外部拒绝、同号重放、未知保留占用、当前撤权和消息／收据／审计失败整体回滚。普通客户源代码适配调用同一原服务，验证提交已落账但响应丢失后只GET原号恢复；转配只验证合同来源门槛，未跑完整配载。夹具复用已接受合同／项目快照和内存仓储，不代表真实报价审批、外部订舱、SQL、HTTP Guard、浏览器打包或实页通过。关联合同自动解除／短驳预留释放和原路预付款退款待办仍待原业务参加者接续。

本片在`b67daee102012f4cb4137ae7fafefcd11ebcaf01`加原24文件成团候选的固定源码上，三个直接入口及11份环境声明完整noEmit：TypeScript 5.9.3、2403源文件、0诊断。共享工作稿当次图有4项中心`postgres.ts/service.ts`结算装配诊断，不能将固定候选结果称为整个工作树通过；本片不修改中心或财务WIP。

## 本人物流材料与整趟提交

[event-drafts/index.ts](event-drafts/index.ts)提供本人待核材料服务、闭合合同、仓储和9个HTTP定义；[子域贡献](event-drafts/module.ts)静态登记原服务、薄Nest控制器及资产。保存和撤回均不推进运输；材料固定原趟次、全部有效运单及实际货量，逐对象核当前承运权，并保留原合同、项目、计划和委托修订。[完整性规则](event-drafts/rules.ts)核原来源摘要、连续修订和草稿／撤回／提交关联，编辑只限本人同一运单、趟次和事件类型。未来发生时间及偏离原节点的材料被拒绝。

[event-drafts/submission.ts](event-drafts/submission.ts)的preview要求整趟来源与保存版本一致，全部运单满足发运或到达前置。submit绑定当前原事务调用`WaybillTrips.depart/arrive`，复用其资格、安全、资源、箱货、数量、消息和唯一运单收据，再在同事务保存草稿提交关联；没有另一操作账。observe只核原命令、原运单收据、草稿提交关联及准确历史发生证据，缺结果返回unknown，不能据此另号重发。

[普通后台](../../admin/waybills/event-drafts.tsx)由`waybillsPages()`贡献列表、创建、编辑和详情四页，复用公共表单、确认动作和未保存保护；选择器只选本企业实际承运、已有原趟次且未取消／删除的运单，服务端继续重新核权。保存时整趟来源与提交时核定范围分别展示；正式提交只从人工确认动作进入，回车不绕过确认。unknown保留原操作号、版本、预览摘要和确认依据，由[原操作恢复](../../admin/waybills/event-operations.ts)以original_receipt只读本人草稿收据或POST observe，不自动重办。

中心须在原store登记`transportEventDrafts`仓储，调用`createTransportEventDraftServices({execution,waybills})`并沿子域聚合9条HTTP／Nest；原操作号类型明确增加`transport_event_draft`后才启用本模块，缺登记保持拒绝。材料独立收据使用`multimodal_transport_event_draft_receipts`，与原统一索引、不可变材料版本及审计同Native；正式发到仍使用原WaybillReceipt。[结构草稿](../../migrations/001-postgres-baseline.sql)为两张材料表及一张独立收据表，依赖原039，不向旧operations增加结果列，正式编号／迁移归中心。本模块没有执行SQL。T50原C05批准来源与Runner见[运输Agent说明](../../ai/transport/README.md#t49待核物流材料与t50批准提交)。

2026-12-07服务及Agent声明图1791源码、普通页面图2499源码完整noEmit通过。原服务内存冒烟经过2张运单／6吨：材料保存不改变装载，整趟发到保留6吨且到达仍为待交接；原号只读、来源修订及撤权拒绝，消息／运单收据／材料提交关联失败时整体回滚。原材料SQL仓储方法另核独立收据、统一键冲突、作者范围、不可变历史及审计失败回滚。合同、实装历史、当前权限、资源和检验为明确夹具，未连接真实SQL、HTTP／Guard、浏览器或Task/C05，不代表工具与整Core原验收通过。

## 铁路大宗请车

[铁路模块说明](rail-requests/README.md)说明原订舱五阶段、分批配车、实装货票、原号恢复与准确未验边界。普通请车由原已获权铁路任务进入；班列与大宗业务明确区分。未知和取消请求保留原占用，实际撤配／卸回只恢复本批，明确失败后再释放原申请；不自动解除合同或写退款成功。

## 当前业务边界

一张内部运单绑定一个原合同、计划段、批次流及真实执行依据。历史无项目合同仍须已接受原委托；项目合同使用直接合同或原采购委托，`projectExecution`保存project/order/planVersion/flow和basis。直接合同的commissionId/commissionVersion必须同时为null且由真实卖方执行；协调授权不能代承运。外部承运仍使用原目录和真实授权凭证，平台内B不复制A的客户主订单。本合同卖方可读自己已安排的运单，但不能取得共享趟次其他客户资料；原单关联按本运单裁剪allocations。

资源归本企业真实可支配范围，已发布版本、原来源确认、当前资格、MM18安全、物理冲突和各维容量一起重核。车辆／挂车／司机／船／车皮按趟次占一次；航空配额及班期按货物分配占量。同一趟拼载不重复占实体，已装载／在途占用不因计划结束时间自动释放。

公路趟次在装货窗口内预留或配载时，从当前时刻复核资源安全。司机按原装货起点核对班前连续休息，至计划释放为止整段计入驾驶与工作上限。装载、发车复核同一班次，缺少历史实绩、工时超限或新增停用限制时均须先处理。

货物分派调用MM06的`CargoExecutionTransactions.reserveIn`，装载调用`loadIn`把节点量一次转为运单保管并消费原预留；发运／到达只改变保管阶段，不再次扣量。未发卸回用`unloadIn`引用并逆转唯一原装载记录。所有数量、占用、运单、事件和收据参加同一原事务。空趟也保留实际发到的来源、原凭证、发生时间与登记时间。

项目分支调用原`transportPlans.projects.execution`的同名参加者，旧合同继续上述CargoExecutionTransactions。起点选择核真实合同、保管企业、sourceFlowId/receivingFlowId及节点版本；卸回、取消、发到和趟次结束都读同一项目账，不能以旧合同账为空推定已无货物。`WaybillsWorkflow.basis(context,waybill,stage)`提供同事务准确依据；stage=`read`不取写锁，执行阶段仍核原项目锁、合同/委托及当前门槛。

### 普通运单选择原装箱

[运单编辑页](../../admin/waybills/editor.tsx)可按本合同查询[原装箱记录](../../admin/waybills/packed-box-source.ts)。同时具备运单和交接读取权的办理人在原货物行选择仍未拆箱的关联；同一行可选多只同箱型原箱，箱型取自原装箱，不另填猜测值。沿原箱货分页读取合同范围，已有草稿仍按原箱引用回显。项目、逆向及大宗请车未开放此选择。

保存继续使用原 `SaveWaybill` 和原操作收据，仅记录草稿关联。真实可领用位置、同箱其他货物、实装和发运仍沿原货物账、箱货参加者及运力门槛核对。TEU 箱位共用与已确认订舱的原号转配、恢复尚待接通。

### 项目装配与普通入口

- 中心将`WaybillsDependencies.projects`注入原`transportPlans.projects`，保留原payments/events/handovers/containers。没有参加者不允许项目运单写入。
- [http.ts](http.ts)增加`waybillsDirectTask`：`GET enterprises/:enterpriseId/transport-contract-tasks/:id`，id为本企业合同，query为planId/segmentId。返回闭合`DirectContractTaskSchema`及每个可选flow的准确projectExecution；原已接受委托任务也返回自己的项目执行引用。本模块现21个运单/趟次定义，连同11个预订定义共32个。
- [编辑页](../../admin/waybills/editor.tsx)同时消费两种任务；项目工作台按本方合同真实flow→segment进入`waybills-project-edit`，已有草稿继续原编辑页。详情只有真实委托才显示委托导航，直接合同不伪造委托号。
- [openapi.ts](openapi.ts)导出`waybillsOpenApiSchema`，中心转换本模块schema时须先调用该映射。它明确描述直接合同的null委托字段，并展开原对象联合；运行时仍严格校验，没有ZodAny或删校验。
- [facts.ts](facts.ts)新增`createProjectWaybillExecutionFacts(resolve)`供`PlansDependencies.projects.executionFacts`，从原项目运单观察已执行段；原commissionIn也读取对应项目预留，未接仓储保持not_connected。
- `workflow.readBasisIn(context, waybill): Promise<WaybillExecutionScope>`供已复权的同事务业务读取。它沿`transportPlans.projects.execution.readIn`核准确依据，不新开事务或伪造operator；企业经营继续用`basis`及原权限。该只读参加者随本切片固定，MM09签收与异常作为后继独立消费者，不是本模块运行依赖；中段合同终点不代表项目终点。
- [正式028](../../migrations/001-postgres-baseline.sql)已在原012、MM05项目及MM06共同计划结构之后登记。只追加原运单project_id/execution_basis及同租户FK，旧委托分支仍必填commission_id；直接合同分支须有project_id且operator=enterprise。新仓储已消费这些列，不可仅更新代码运行旧表。未执行迁移，不修改001～025。

项目MM07及父MM08的中心原事务依赖、HTTP及后继迁移已登记装配。必要源检查通过模块noEmit、内存声明及本组OpenAPI/DDL解释；100吨/3合同/9运单离线链已核唯一首接、跨合同双签实收、短少更正和下段原装载前置。运单资源/真实库/Guard/页面尚未完成实际环境验收，不将内存仓储证据标作MM07通过。

外部承运原单只能据实登记，航空分单逐行累计不得超过原主单分配。内部运单编号不表示外部签发；所有第三方状态仍为`not_connected`。

### 原同批逆向执行

[service.ts](service.ts)的`reverseTask`只读取原已确认逆向计划及同次实际接回来源；任务货物按闭合运输合同显式投影；受托任务仅含本份已接受委托的货物行和数量，不把同flow其他货物、订单重量、货值或其他材料混入严格任务schema。`directTask`使用同样的最小字段规则。运单`reverseExecution`与正向项目引用互斥，保留原接回、来源摘要、确认收据和准确flow；受托运单额外绑定原commission版本和接受操作，不能借正向任务领用。逆向数量按原确认flow及本份委托核验，合同解除不抹掉已接回货物的履约责任；不创建新合同或首接量。

[原逆向数量参加者](../transport-plans/reverse-execution.ts)供预留、实装、未发卸回、整趟发到和原号恢复使用。[原交接装载前置](../handovers/departure.ts)复核同批实际入库与完成的load作业；最终到达后由[原退回服务](../exceptions/reverse-return.ts)据真实接收签署登记returned，到达本身不完成退回。[后台](../../admin/waybills/editor.tsx)从确认逆向计划准备原运单，中转入口见[交接模块](../handovers/README.md#同次接回的逆向中转)。

中心须给`WaybillsDependencies.reverseTransport`注入原计划服务，并将真实`createContainerLoadingParticipant(containers, handovers.workflow)`接入原装载/发运检查，使用调用者同一store/access。[reverse-execution-schema.sql](../../migrations/001-postgres-baseline.sql)描述原逆向依据，[reverse-commission-schema.sql](../../migrations/001-postgres-baseline.sql)在原041之后追加项目受托运单约束，正式定序由PM处理，没有执行SQL。旧合同沿[原逆向保管快照](../transport-plans/contract-reverse-custody.ts)核真正双签后的本方位置与接受引用，缺字段仍仅归原合同企业；[逆向交接结构](../../migrations/001-postgres-baseline.sql)及JSON读取版本尚待中心核收。受托执行还须接原来源assert及真实双边保管，缺依赖或在箱来源保持拒绝。旧合同双段跨企原服务内存冒烟已核原发到、双边实收、最终货主收回、收据失败回滚与同号恢复，真实SQL及宿主仍未验；单段/双段原服务的内存证据和未验边界见[异常模块](../exceptions/README.md#当前验证与后续)，不代替SQL、Guard或页面验收。

## 未完成项与验证入口

本框架尚未通过MM07或整Core验收。班期预订申请、企业改量提议、客户接受、外部原确认及原结果查询已提供模块实现，正式出口、客户贡献和菜单已由中心装配，真实持久链及页面仍待实际环境核收；部分执行后的改派与取消、客户运输投影仍需继续实施。旧合同正向实箱的TEU配载见下节；项目及逆向箱货、完整整箱交接和其他未接维度仍须原事实参加者，不以数量或状态替代。到达后的实际交接、差异／隔离和运单结束由MM08／09接续，不能把到达当签收。迟到事件和超出原占用时间的更正尚需原异常流程。

必要源检查为本模块服务与后台noEmit、导出合同和HTTP的原`coreOpenApiSchema`转换、正式`postgresStructureFromMigrations`解析及外键结构核对。公开合同没有新增ZodEffects；语义在原服务保存时核验。包prelint/prebuild会构建其他包，不能当作只读入口。源检查不代表真实数据库并发、原迁移、HTTP／Guard或页面验收；这些环境操作由专项负责人负责。

### 原实箱的TEU配载

[原箱核对](box-capacity-source.ts)从当前运单的真实预留、装箱行及其位置谱系定位实体箱，使用原确认箱型的TEU。箱型、配载节点、同箱其他运单与原承载资源都须相符。多车皮须逐箱指定实际承载资源；单一承载资源可沿原趟次确定。运营后台从[原配载页](../../admin/waybills/detail.tsx)读取本运单的最少箱号、箱型和TEU，按箱自动计算该维度。吨、方、件数及原安全门槛继续独立核对。

[共享箱位](box-capacity.ts)在原容量记录中保存本趟实体箱、承载资源与关联的原运单。相同资源或班期只记一次该箱TEU；撤配／实际卸回只退出本票，其他票仍占用。原确认订舱使用原容量行及原号转配；撤配其所属运单时，有足够独立余量才可同时保留其他票的实体箱位和恢复原客户承诺。两个独立确认订舱若要求用同一物理箱，不自动合并承诺；须先核原订舱关系。公开容量读取不返回内部共享成员，客户不因此获得同箱其他订单资料。

新字段随原运单和容量版本、同一租户写锁及原收据保存，不新增表、操作账或HTTP路径。中心登记两个新增源码资产并核打包和JSON消费者；实际数据库、认证HTTP和登录实页仍待联验。当前不借旧合同箱货账办理项目或逆向箱货，也不把箱位预留视作装载或签收。

原成团失败解除的`createTrunkFailureReleaseParticipant`增加可选第四参数，由[原异常退还参加者](../exceptions/origin-return-release.ts)在同一Native核原首接散货已全部由货主实际收回。缺参加者仍拒绝有实收历史的解除。放行receive→return或经[原装卸核验](unloaded-cargo.ts)确认load／unload逐次闭合后的return；无保管／发运／交接及未释放货物占用才可继续。核原装载及卸回唯一收据、指纹、前后运单版本与同批反向移动，不靠清空状态或发生记录判断已卸回。卸回已解除当前tripId时，从原装载历史定位空趟并调用原取消方法释放资源，共享趟次有其他合同任务则保留；原运输取消、唯一收据与退款待核义务继续沿原方法。`assertPhysicalIn`供原解除恢复／重订复核历史，不重复退货，也不因后续其他合同用箱改变原结果。实际根装配、异常持久化及SQL仍须按原集成边界核收。

### 旧合同受托逆向的原保管

[原执行参加者](../transport-plans/reverse-execution.ts)复用原运单、资源和数量事务；[保管观察](commission-custody-facts.ts)也读取旧合同的位置、隔离与预留，不能因未开本方运单推定没有实收。原企业／合同索引保留，实际保管和本份接受引用见[原快照](../transport-plans/contract-reverse-custody.ts)。

旧合同5吨双段跨企原服务内存冒烟已核接收后领用、实装发到及货主最终收回，原收据失败回滚和同号读取通过。节点、已发布采购快照、资源／司机工时、仓储及外层Native为明确夹具；原资源安全和作业门槛实际执行，缺前置继续拒绝。新JSON读取版本及[逆向交接约束](../../migrations/001-postgres-baseline.sql)仍由中心核收，未验真实SQL、HTTP、页面或迁移；不将本切片标作MM07完整验收。

### 预订转配与恢复事件的顺序

[resources.ts](resources.ts)只保存转配／恢复的容量与原Booking版本，并返回该次结果；[lifecycle.ts](lifecycle.ts)保存准确Waybill新版本后才调用`bookingEventsIn`，随后提交原收据。分派、真实卸回和未执行撤配各只为本次返回的Booking产生一次事件，普通预订也沿相同顺序；没有Booking结果时不补造消息。原完整分配、版本、来源与Native核验保持，任何消息或收据失败仍与货物、资源、运单和预订一起回滚。

必要原方法内存核对已覆盖两张60/40吨运单：转配、撤配和真实卸回均在准确运单版本存在后产生一次对应Booking事件，同号重读无新增写入或事件；事件／收据失败整体回滚，另一40吨运单保持planned，首接与原订舱预留仍100吨。两入口定向noEmit为1361份源码、0诊断、0落盘。仓储、Native、合同、资格及资源是原明确夹具；回调核完整版本／分配顺序，实际Root Codec、SQL、HTTP与宿主未运行。

### 到达运单接续交接与交付

[原运单详情](../../admin/waybills/detail.tsx)在实际到达后提供原交接准备和本批交付核对，并可返回同合同的签收与异常记录。交接沿已登记的 `handovers-prepare` 重读本企业原运单；交付沿[原异常办理页](../../admin/exceptions/create.tsx)与现有 `transport-delivery-options`，锁定进入时的运单，仅使用当前获权最终运输段的实际可交付位置和版本。地址只定位对象，数量仍由人员据实填写并交原 `OfferDelivery`；到达、提出交付和实际签收分别保留原门槛。逆向最终退回继续使用原入口。

本片仅补普通导航和准备表单，3个后台入口加11份平台声明共2669份源码完整0诊断、noEmit；新增页在[异常页面贡献](../../admin/exceptions/index.tsx)登记，复用原根聚合，无新服务端路由或业务写入。原读取失败或该运单无可交付量保持不可提交。未运行真实HTTP／Guard或浏览器，不把此导航片计为全链实际装发到或签收验收；既有业务服务证据沿原固定阶段复用。

<a id="trip-waybills-continuation"></a>

## 趟次与逐单办理

[原运输详情](../../admin/waybills/detail.tsx)按本企业原趟次分页读取已关联运单，沿现有transport-execution查询和tripId过滤逐单进入装载、交接或签收。列表核当前租户、实际执行企业和准确趟次，复用CoreList与原导航；页面加载失败、待核原操作或有未保存输入时不能离开办理。分页记录不代表整趟货物已结清，结束趟次仍由原服务核全部运单及真实保管量。

[签收详情](../../admin/exceptions/detail.tsx)可回到其原交付运单，实际执行方再沿该运单进入趟次结束办理；整单读取方不因此取得受托方的趟次权限。没有新增运输状态、数量变化或服务端路由。

### 从原实收衔接下段运单

[交接详情](../../admin/handovers/detail.tsx)可从本企业已确认的正向节点交接、项目中转实收或原已入库存储进入[原运单表单](../../admin/waybills/editor.tsx)。[来源读取](../../admin/waybills/receiving-source.ts)重读同租户、接收企业、原交接及准确接收执行；直接合同只使用本方原计划版本和批次，受托任务只读本份原委托，不借用主办企业项目权限。保存前再次核原来源与执行版本，变化保留输入并拒绝本次保存；数量及权限不由导航参数决定。草稿只预选原批次，承运数量明确填写，原配载、场站装车实绩、数量预留、资格与实际装载门槛继续由原服务裁定。

旧单合同的已确认双边交接或已实收存储，可从同一入口读取本企业的原接收委托。接收位置和货物批次没有登记唯一的下段计划批次，因此原委托的批次由办理人选择，即使只有一个选项也不预选。选定后只列该批次的原货物行，数量留空；主动换批次会清空货物输入。保存前重读原实收、当前委托版本并复核当前会话及读写权限；原记录、节点或执行依据变化时保留输入，须重新核对。草稿不预留货物，也不证明本次实收量可供所选批次装载。

[原运单详情](../../admin/waybills/detail.tsx)通过[委托定位](../../admin/waybills/commission-origin.ts)重读本企业原执行任务，区分自营／受托及准确原委托；改选合同或未完成读取时不沿旧定位跳转。[交接与签收结果](../../admin/waybills/handover-results.tsx)按本张运单分页读取原交接、存储和签收，进入已登记详情继续原办理；企业签收查询只允许kind=delivery配原waybillId，客户仍保持原合同查询。待签收、纸签待核与实收结果分别显示，不按合同拉全后在页面猜本批结果。
## T35原运单派单批准与同号读取

[原派单参加者](../ai/transport/waybill-assignment.ts)复用 `lifecycle.inspectDirectLoadTargetIn`与 `cargoOptions`核原草稿、趟次、合同/委托/项目范围、逐行位置、容量和安全，不预留或移动货物。铁路大宗沿已核原预订的货物预留读取，不能将其从普通可用量扣除后误判无货。批准执行仍调用原 `lifecycle.assign`；货物/容量预留、运单、订舱转配、事件/审计/收据和C05消费同Native。

[lifecycle.ts](lifecycle.ts)的 `observeAssignment/observeAssignmentIn`按当前本企业办理人、原命令指纹和准确历史运单/容量/预订读取；缺结果保持unknown，当前读取权不恢复派单写权。[context.ts](context.ts)共用原 `waybillOperationFingerprint`，原JSON字段顺序及SHA-256依据保持。恢复不换号或重复预留。

本冻结组保留原 `ai/transport`路径，负责人核收时映射正式 `src/ai/transport`及 `@rental-os/multimodal-core/ai-transport`出口；后续新片使用正式路径。必要源码2032份全图0诊断，三份声明仅内存生成。原计划/自营委托/首接/趟次/运单与C05批准派单、失败整体回滚、同号恢复通过；新批准链已沿装载→发运→到达→货主授权/签收→趟次结束跑通，原实收/交付各100吨、保管/预留/冻结零、容量释放。原身份、仓储、司机记录及物理/价格历史为明确夹具；真实SQL/HTTP/Guard/页面/完整Task Runner和铁路实际办理未验。

## T28原运单新建批准与原号读取

[lifecycle.ts](lifecycle.ts)的`prepareCreation/prepareCreationIn`复用原SaveWaybill的合同／已接受委托、项目执行引用、段节点、计量和批次承运量校验。准备不生成运单ID，不占货物或资源，也不写收据；项目沿原inspectIn读取相同执行门槛，实际保存仍使用原项目锁。新工具仅准新建正向运单，旧草稿编辑及逆向保存保持各自原入口。

[原T28参加者](../ai/transport/waybill-creation.ts)以真实合同或委托作为提案目标，绑定原输入、来源摘要和C05持久批准，在原登记Native内重核并调用lifecycle.save一次。结果为原draft、revision1，后续安排／装载／发运仍须原动作。运单与原收据／审计和批准消费同事务；observeCreation按原命令指纹、唯一收据和准确历史内容恢复，新生成运单ID不替换原意图。当前写权或Task撤回不恢复执行，当前合法原读权仍可观察。

必要完整noEmit为2013源码、0诊断，四份公开声明仅在内存生成。普通自营／外委、SINGLE_LEAD直接合同、MULTI_DIRECT直接合同／外委的原Core/C05创建、等待时钟、两类整体回滚和原号恢复通过；编辑、当前权限／成员／Task和原来源变化拒绝。原批准创建另沿首接、资源安排、装发到、客户授权／实收及趟次结束完成100吨，实收／交付各100吨、节点／保管／预留／冻结零、quantitySettled=true，容量释放；已有100吨分派后的超量新建被拒。运行842份实际源码。

Native／Task批准、原成交／项目历史、采购双方、物理／安全记录为明确内存夹具；只修夹具缺失项目装配／历史、过去预留时段、司机已发生休息及原Native引用，未放宽产品规则。真实SQL、HTTP／Guard、页面／H5、完整Runner发布，以及逆向／铁路专属创建组合未验。中心沿原confirmations接真实批准来源和当前Task执行器，本片不新增HTTP、权限、表、迁移或业务操作账。
