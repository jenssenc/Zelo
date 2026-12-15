# 运输执行接点

[index.ts](index.ts)提供模块合同、服务、仓储、HTTP定义、审计投影和原计划／安全的事实参加者。入口为[service.ts](service.ts)，业务分别沿[lifecycle.ts](lifecycle.ts)、[trips.ts](trips.ts)、[resources.ts](resources.ts)与[documents.ts](documents.ts)办理；[mysql.ts](mysql.ts)使用原租户事务保存当前索引和不可变版本，所有动作仍写唯一`multimodal_operations`。

## 中心装配

- `MultimodalWaybillsService(execution, dependencies, clock?)`使用[ports.ts](ports.ts)的`WaybillsExecution`：request是`Omit<ExecutionRequest, "permission"> & {permission: WaybillPermission}`；work使用`PlansStore & {waybills: WaybillsRepository; resourceSafety: ResourceSafetyRepository}`和`PlansAccess & {waybillPermissions: readonly WaybillPermission[]}`。原Auth、Guard、ALS、tenant／workspace／location／dataScope／audience及唯一租户写锁不变。
- `MysqlWaybillsRepository(tx, tenantId, writable, {enterprise, audit})`参加原事务；`enterprise`读取当前实际企业，`audit`消费`waybillAuditProjection`。`WAYBILL_PERMISSIONS`为`waybills:read/manage/execute/self`；`self`只用于client本人预订。政府全局监管仅可读，企业写入仍核当前成员和岗位。
- [http.ts](http.ts)导出`MULTIMODAL_WAYBILLS_HTTP`及`createWaybillsHttpHandlers(service)`，所有入口为operator企业业务。`waybillsPages()`在[后台贡献](../../admin/waybills/index.tsx)提供模块入口、企业工作台、详情和共用编辑页，由原admin/index注册。页面不创建HTTP、QueryClient、令牌、宿主或私有主题。
- 原operations读取应在企业旧收据解析前按`waybill_result`分派，调用`decodeWaybillReceipt(tenantId, operationId, row)`及`service.assertReceipt(context, receipt)`复权。`WaybillReceiptLookup`是本模块闭合合同；其他模块占用同一operationId返回`operation_conflict`。不开放此企业收据给普通客户。
- 原MM20参加者实现`dependencies.events.appendIn(context, WaybillsEvent)`，支持`waybill_assigned/loaded/departed/arrived/cancelled`及record.kind=`waybill`。事件时间取已保存同revision对象的`updatedAt`，恢复读取`repository.version(kind,id,revision)`。整趟发到的一份收据可包含趟次及多个运单，须按事件record在原收据records中匹配，不假定事件必为第一对象。保留whole-order的enterpriseId与实际actor/operatorEnterpriseId，不能推造requesterUserId或另一套消息账。
- `createWaybillExecutionFacts(context => 已装配的原store或undefined)`直接实现MM06的`executionFacts.planIn/commissionIn`；缺仓储返回`not_connected`。`createWaybillSafetyImpacts(store)`提供MM18的`transportImpacts`，除安全权限外还核当前`waybills:read`和企业范围；实体资源查询读取真实容量与趟次。节点作业影响仍须MM08来源，当前保持`not_connected`。

[012-waybills.sql](../../migrations/012-waybills.sql)是原001～011之后的正式迁移来源，已接原迁移链，尚未执行。模块草稿不作为运行依据。迁移只为原操作账增加结果列，并增加运输对象／不可变版本两表；资源锁定复用`multimodal_transport_records`。原单身份按运输方式、类型、签发方、单号去重，内部趟次／运单号在实际承运企业内唯一。

## 班期预订接点

[booking-http.ts](booking-http.ts)提供`MULTIMODAL_BOOKINGS_HTTP`与`createBookingsHttpHandlers(service)`，与运单21个定义合为32个入口。企业仍沿`transport-execution`查询kind=`booking`，在模块同一详情页提出份额、登记外部原申请及取消；客户走专用`my/transport/bookings`和`my/transport/booking-operations/:operationId`，不得改读operator的全域operations。`WaybillReceipt`增加必填可空的`requesterUserId`：独立预订动作存真实原申请人，其他运单动作存null。客户返回闭合`CustomerBookingReceipt`，不包含容量对象或其他客户结果。

服务暴露`service.bookings.assertReadIn(context: WaybillsContext, value: Booking): Promise<void>`供MM20在原事务复权：client须有`waybills:self`且本人，operator沿原`waybills:read`、企业成员／范围；`service.bookings.assertReceipt(context, receipt)`核原客户与申请关系。独立预订收据只有一项booking；分派、取消运单或真实卸回可在一份运输收据中同时包含waybill、capacity与booking，不把整份收据开放给客户。

原消息参加者通过`dependencies.bookingEvents.appendIn(context, event: BookingEvent)`接`booking_requested/offered/responded/external_recorded/cancel_requested/cancelled/rejected/allocated/restored`。事件使用准确booking版本的`updatedAt`；重建沿原`waybill_result.records`匹配kind、id、revision、state，并用`repository.version("booking", id, revision)`读取事件时的真实`requesterUserId`和`enterpriseId`。转配及卸回的收据第一对象可能是waybill、`requesterUserId`为null，不能因此丢失或伪造预订事件申请人。当前复权重新读取当前booking再调用上述权威。缺消息参加者会拒绝本次写入。

[client-bookings.ts](client-bookings.ts)导出`createBookingsClientPort(http: OrdersClientRequest)`，HTTP由原宿主注入，正式`client-bookings`包出口已由中心注册。客户页面贡献是[bookingClientRoutes](../../../../apps/multimodal-web/src/transport/bookings.ts)，已由中心与原`transportClientRoutes`一起装配。公开班期选择入口（MM04）跳已登记的`transport-booking-request`并带`{id, version}`；该页面通过`GET my/transport/booking-schedules/:id?version=...`读取最小已发布资料，服务器再次核可见、企业状态和截单时间。当前没有伪造公开班期列表或匿名申请通道。

申请10个标准箱位、企业只可供6个时保留原申请10，保存待客户确认的6和余量缺口4；客户接受只确认该提议版本，不重复扣容量。已确认预订转运单时在原容量记录上挂tripId／waybillId，要求同客户、同企业、同班准确版本与完整已确认数量；实际未发卸回或取消运单恢复为原预订reserved，外部份额仍须按原申请取消。外部unknown、计划到期、取消请求都不能释放或换原申请号重订。

## 当前业务边界

一张内部运单绑定一个原合同、计划段、批次流及真实执行依据。历史无项目合同仍须已接受原委托；项目合同使用直接合同或原采购委托，`projectExecution`保存project/order/planVersion/flow和basis。直接合同的commissionId/commissionVersion必须同时为null且由真实卖方执行；协调授权不能代承运。外部承运仍使用原目录和真实授权凭证，平台内B不复制A的客户主订单。本合同卖方可读自己已安排的运单，但不能取得共享趟次其他客户资料；原单关联按本运单裁剪allocations。

资源归本企业真实可支配范围，已发布版本、原来源确认、当前资格、MM18安全、物理冲突和各维容量一起重核。车辆／挂车／司机／船／车皮按趟次占一次；航空配额及班期按货物分配占量。同一趟拼载不重复占实体，已装载／在途占用不因计划结束时间自动释放。

货物分派调用MM06的`CargoExecutionTransactions.reserveIn`，装载调用`loadIn`把节点量一次转为运单保管并消费原预留；发运／到达只改变保管阶段，不再次扣量。未发卸回用`unloadIn`引用并逆转唯一原装载记录。所有数量、占用、运单、事件和收据参加同一原事务。空趟也保留实际发到的来源、原凭证、发生时间与登记时间。

项目分支调用原`transportPlans.projects.execution`的同名参加者，旧合同继续上述CargoExecutionTransactions。起点选择核真实合同、保管企业、sourceFlowId/receivingFlowId及节点版本；卸回、取消、发到和趟次结束都读同一项目账，不能以旧合同账为空推定已无货物。`WaybillsWorkflow.basis(context,waybill,stage)`提供同事务准确依据；stage=`read`不取写锁，执行阶段仍核原项目锁、合同/委托及当前门槛。

### 项目装配与普通入口

- 中心将`WaybillsDependencies.projects`注入原`transportPlans.projects`，保留原payments/events/handovers/containers。没有参加者不允许项目运单写入。
- [http.ts](http.ts)增加`waybillsDirectTask`：`GET enterprises/:enterpriseId/transport-contract-tasks/:id`，id为本企业合同，query为planId/segmentId。返回闭合`DirectContractTaskSchema`及每个可选flow的准确projectExecution；原已接受委托任务也返回自己的项目执行引用。本模块现21个运单/趟次定义，连同11个预订定义共32个。
- [编辑页](../../admin/waybills/editor.tsx)同时消费两种任务；项目工作台按本方合同真实flow→segment进入`waybills-project-edit`，已有草稿继续原编辑页。详情只有真实委托才显示委托导航，直接合同不伪造委托号。
- [openapi.ts](openapi.ts)导出`waybillsOpenApiSchema`，中心转换本模块schema时须先调用该映射。它明确描述直接合同的null委托字段，并展开原对象联合；运行时仍严格校验，没有ZodAny或删校验。
- [facts.ts](facts.ts)新增`createProjectWaybillExecutionFacts(resolve)`供`PlansDependencies.projects.executionFacts`，从原项目运单观察已执行段；原commissionIn也读取对应项目预留，未接仓储保持not_connected。
- `workflow.readBasisIn(context, waybill): Promise<WaybillExecutionScope>`供已复权的同事务业务读取。它沿`transportPlans.projects.execution.readIn`核准确依据，不新开事务或伪造operator；企业经营继续用`basis`及原权限。该只读参加者随本切片固定，MM09签收与异常作为后继独立消费者，不是本模块运行依赖；中段合同终点不代表项目终点。
- [正式028](../../migrations/028-project-waybills.sql)已在原012、MM05项目及MM06共同计划结构之后登记。只追加原运单project_id/execution_basis及同租户FK，旧委托分支仍必填commission_id；直接合同分支须有project_id且operator=enterprise。新仓储已消费这些列，不可仅更新代码运行旧表。未执行迁移，不修改001～025。

项目MM07及父MM08的中心原事务依赖、HTTP及后继迁移已登记装配。必要源检查通过模块noEmit、内存声明及本组OpenAPI/DDL解释；100吨/3合同/9运单离线链已核唯一首接、跨合同双签实收、短少更正和下段原装载前置。运单资源/真实库/Guard/页面尚未完成实际环境验收，不将内存仓储证据标作MM07通过。

外部承运原单只能据实登记，航空分单逐行累计不得超过原主单分配。内部运单编号不表示外部签发；所有第三方状态仍为`not_connected`。

## 未完成项与验证入口

本框架尚未通过MM07或整Core验收。班期预订申请、企业改量提议、客户接受、外部原确认及原结果查询已提供模块实现，正式出口、客户贡献和菜单已由中心装配，真实持久链及页面仍待实际环境核收；部分执行后的改派与取消、客户运输投影仍需继续实施。箱型TEU及车皮维度分配、真实箱货装拆由MM08参加者供给；当前缺件明确拒绝，不填成功。到达后的实际交接、差异／隔离和运单结束由MM08／09接续，不能把到达当签收。迟到事件和超出原占用时间的更正尚需原异常流程。

必要源检查为本模块服务与后台noEmit、导出合同和HTTP的原`coreOpenApiSchema`转换、正式`mysqlStructureFromMigrations`解析及外键结构核对。公开合同没有新增ZodEffects；语义在原服务保存时核验。包prelint/prebuild会构建其他包，不能当作只读入口。源检查不代表真实数据库并发、原迁移、HTTP／Guard或页面验收；这些环境操作由专项负责人负责。
