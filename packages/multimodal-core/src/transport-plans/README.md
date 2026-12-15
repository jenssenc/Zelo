# 运输计划、货物位置与分段委托

本模块承担MM06。入口为[service.ts](service.ts)，[plans.ts](plans.ts)管理计划版本及单证草稿，[cargo.ts](cargo.ts)管理合同余量、真实首接、同节点拆合、出库预留和隔离，[commissions.ts](commissions.ts)管理自营与双边外委。[mysql.ts](mysql.ts)参加原SQL事务，业务修订保存到当前索引和不可变历史，原收据仍只写`multimodal_operations`。[HTTP定义](http.ts)和[后台工作台](../../admin/transport-plans/index.tsx)是直接消费者。

## 业务边界

- 运输主合同直接消费MM05原订单、接受报价、当前客户与真实签署／收款门槛。企业不是租户；独立服务不生成运输计划。修改客户地点或交货承诺须先完成原合同变更，不能用计划编辑覆盖。
- 计划有连续版本、稳定段和有向批次流。每个下游批次保存来自前序批次的逐货物行数量，前序转出与下游转入分别守恒。100吨公铁公可表达5个20吨首发批次、1个100吨铁路批次、40／30／30吨末端批次，仍是一个100吨合同、三个段；计划本身不创建9张运单。不同货物行和单位不直接相加，路径不能成环，时间与节点版本须衔接。
- 保存草稿不占资源或实物。确认计划要求原合同生效、当前节点及经营资格，并参加原业务事件。替换已有计划须MM07真实执行观察；已执行段、已发委托、预留和其来源批次不可覆盖。缺观察不假定未执行。
- 首接用真实计量凭证保存不可变移动，受合同尚未首接余量限制；重量单位须匹配原净重，毛皮净重独立于合同申报和计费快照。同一计量来源／凭证／货物行不能重复首接。同节点拆合保留逐来源数量，不改变累计首接。
- 货物位置互斥：节点、运单保管、交付、退回、损失。当前已实现首接与节点拆合写入；MM07/08/09的装载、发运、到达、双边交接、逆向及确认损失仍须由后续真实参与者接入，不能由通用移动HTTP伪造。节点可用量等于实存减有效预留减冻结；冻结前须显式解除重叠计划预留，已转运单部分必须经原运单处置。
- 账投影分别显示合同、首接、未接、在库、保管、净交付、退回及损失。合同100吨只实收50吨时仍有50吨未接。`quantitySettled`只表示数量位置是否已处置，不能充当整单履约、异常或财务完成。
- 自营段不建立对自己的采购应付。外委引用MM02原合作方和真实企业关联，采购价格沿MM16 `calculateIn`。发出后由受托企业独立接受／拒绝／建议变更。平台内不允许整单方代接受；未入驻方必须登记真实外部签署人与时间，保持`not_connected`，不伪造平台双签。取消已接受委托先核原运单执行／预留，再取得相应双方确认。
- 受托列表与详情只投影本份双边服务、数量、约定价格、时限和责任，不暴露客户报价、其他段利润或采购规则内部配置；取消后保留合法历史读权，不继续授予新执行权。MM07仍需在每次执行时重新核原委托状态。
- 联运单证只形成草稿，关联已确认计划和实际首接证据。尚未收货时实收列表为空，不能用合同总量冒充已收；正式签发和原始承运单证关联留后续履约接续。

## 中心接线

`MultimodalTransportPlansService(execution, dependencies, clock?)`沿`PlansExecution.run`：请求是`Omit<ExecutionRequest,'permission'> & {permission: PlanPermission}`，工作回调接`PlansStore`和`PlansAccess`。前者扩展当前原`OrdersStore`并增加`transportPlans`，后者扩展`OrdersAccess`并增加`planPermissions`。原Guard、ALS、tenant/workspace/location/dataScope/audience和提交前复权仍由中心供给，不另建Runtime。

权限为`plans:read`、`plans:manage`、`plans:confirm`、`commissions:respond`。政府监管仅以当前完整范围读取；写动作还须真实企业成员及经营／调度／运营岗位。`MysqlTransportPlansRepository(tx,tenantId,writable,{enterprise,audit})`必须接同一原事务，保留租户写锁并按稳定ID锁货物位置；原业务CAS与唯一计划、后继委托、首接来源约束同时生效。

原`operations`查询须在企业Receipt解析前按`plans_result`分派，调用`decodePlansReceipt`和`PlansReceiptSchema`，再用当前真实principal/store/access调用`service.assertReceipt`。受托应答收据的`enterpriseId`是本次受托企业，原业务记录仍属于整单企业；只按真实共享委托关系复权。原审计调用`plansAuditProjection`。跨模块操作号冲突返回`operation_conflict`，不会把其他模块收据当未找到。

事件`occurredAt`严格取本次收据第一对象已存且同修订的`updatedAt`。仓储`version(kind,id,revision)`按精确修订读取原不可变历史，包含当时的受托企业关联；中心重建原事件时不使用当前版本。MM20接线的`requesterUserId`为null，不伪造客户。

[http.ts](http.ts)导出`MULTIMODAL_PLANS_HTTP`和`createTransportPlansHttpHandlers`。`plansOpenApiSchema`显式展开包含原计费待核null的委托、记录联合和分页；其他schema交公共转换器。后台导出`transportPlansPages()`，共用CorePage/CoreList/useCoreForm、RecordDetailLayout/RecordFacts、公共确认、错误、加载、未保存保护和原操作恢复。

`dependencies.billing`直接用原计费服务的`calculateIn`；`dependencies.payments`与MM05相同，在当前原事务观察合同原净收款，无数据保持待核。`dependencies.events.appendIn(context,event)`须接MM20原事务事件参加者；事件包含整单企业`enterpriseId`、本次办理企业`actorEnterpriseId`、可空受托企业、订单、操作号、plan/commission对象版本、真实依据及时间。类型为`plan_confirmed`、`commission_issued`、`commission_responded`、`commission_cancel_requested`，缺失拒绝并回滚原业务动作。事件持久不冒充外部送达。

`dependencies.executionFacts.planIn(context,plan)`须返回同租户／订单／计划的`known`或`not_connected`及实际已执行段ID；`commissionIn(context,commission)`须返回真实执行与预留事实。它们只参加原事务，不开启第二次执行。MM07未接入前，新增首版计划与首次委托可准备，但替换计划／取消已接受委托不能被恒假或恒真适配放行。

[正式011](../../migrations/011-transport-plans.sql)是原计划、货物、委托的索引／版本表及`plans_result`来源，中心已登记，未执行。项目后继使用[正式027](../../migrations/027-project-plans.sql)，已登记未执行；模块旧schema不作为正式运行来源，不复制或覆盖历史迁移。

## 验证与后续

模块验证沿现有TypeScript源noEmit、原OpenAPI转换和`mysqlStructureFromMigrations`，不新增测试脚本、依赖或框架。离线合同、类型和结构检查不代替真实SQL并发、事务回滚、宿主接线、当前撤权、事件收件和浏览器验收。

下一接点是MM07四类运单及同事务货物装载／保管阶段转换，MM08的交接入库／交付和箱分配，MM09的更正、返程、损失及合同变更，再由MM17消费同一货物／容量来源。MM06本模块还需实际库存计量调整与逆向更正、正式迁移和中心接线；当前不得标为原MM06验收通过。
# 同事务货物执行

[execution.ts](execution.ts)导出`CargoExecutionTransactions`供原MM07／08事务调用：`reserveIn/releaseIn`维护预留，`loadIn/unloadIn`唯一转移／逆转节点与运单保管量，`phaseIn`只推进保管阶段。调用者须先核当前任务授权、原委托和资源，不能把参加者作为通用移动HTTP。`TransportPlansRepository.page`的可选第四参数`executionOnly`在原SQL计数前筛出当前企业实际执行的委托；默认仍保持原整单／受托分页。

## 项目共同计划及唯一货物

[project-service.ts](project-service.ts)通过原服务`transportPlans.projects`提供共同计划，仍由原`PlansExecution`、权限、租户写锁及提交前复权执行；未新建运行器或货物表。[project-contracts.ts](project-contracts.ts)采用独立闭合项目合同，旧合同级`TransportPlan/PlanRecord`不全局放宽。项目业务对象保存在原`multimodal_plan_records/versions`，新增`project_id`与原enterprise/order归属互斥，位置保存实际`custodianEnterpriseId/contractId`，预留保存executor/contract，移动保存实际actor/contract。各合同共用该项目数量集合。

`projects.plans.save/confirm`维护唯一草稿及确认计划。主承运或当前获授权协调方可以准备/编辑，企业只能确认自己的真实合同；完整确认前再次观察所有已确认合同的生效/资质。项目原段、货物源头、末端交付、已接受时限和每一合同的份额都须一致，逐批次拆合分别守恒。后继计划必须有真实执行观察，保留已执行/预留的段、绑定及前序来源。项目协调视图没有合同价格；本方合同视图仅列自己的段、确认和保管量，政府监管只能读。

`projects.cargo.receive/reserve/release/ledgerIn`沿原数量算法和同事务存储。仅项目根flow的实际承接企业可以首接，同时受唯一项目未接量和本合同首段额度限制。中段没有新货源；须由真正双边交接改变保管关系。原净重、来源凭证、不可变批次和移动均保留。未交运单的预留可由本合同释放；已绑定运单或已装载必须回原运单办理。新项目合同在旧合同货物路径会拒绝，避免每个段各首接100吨，该拒绝是过渡围栏，不能代表项目执行闭环完成。

### 中心准确接点

- `PlansDependencies.projects.orders`注入原`orders.projects`，唯一使用`contractScopeIn(context,order)`核当前项目/份额/合同。`projects.events.appendIn`保存`project_plan_confirmed`，字段见[project-ports.ts](project-ports.ts)：真实tenant、project、办理enterprise、operation、record、occurredAt、evidence。时间取本次已存同revision的plan.updatedAt；没有虚构orderId或客户身份。后续事件读取`store.transportPlans.projects.version(kind,id,revision)`准确重建。
- `MysqlTransportPlansRepository`的原`original`参数新增可选`projectAudit(receipt)`，由原审计接`projectPlansAuditProjection`；缺审计拒绝提交。仓储自动提供`.projects`，不另开事务。
- 原操作结果仍只写`plans_result`。中心必须在旧`decodePlansReceipt`之前用`isProjectPlansReceipt/decodeProjectPlansReceipt`分派，并扩展根Lookup为`ProjectPlansReceiptSchema`；当前复权走`transportPlans.projects.assertReceipt(context,receipt)`。原企业收据仍非空；跨模块或旧计划共用一个operationId会返回operation_conflict，不插第二条。
- `projects.executionFacts.planIn(context,plan)`仅观察原执行事实，返回同tenant/project/plan的known或not_connected和实际已执行段；缺件不能替换计划。已有旧`dependencies.executionFacts`仍用于历史合同，不拿它的orderId冒充projectId。
- 将[project-http.ts](project-http.ts)的`MULTIMODAL_PROJECT_PLANS_HTTP`与`createProjectPlansHttpHandlers(transportPlans.projects)`合入原Guard/HTTP。当前十路由：企业项目目录、项目overview、完整plan、ledger、prepare、save、confirm、receive、reserve、release；原plans权限未扩大。全部schema可由原公共转换器转换。
- 后台`transportPlansPages()`已增加项目工作台及共同计划编辑路由；原订单工作台发现`projectScope`后进入项目。编辑器沿原CorePage/Form/未保存保护，提供真实合同绑定、批次/前序分合及同一原操作恢复；工作台逐合同确认、首接、预留/释放。宿主无需建立另一缓存或HTTP客户端。
- 企业运输页的[项目目录](../../admin/transport-plans/project-directory.tsx)消费`GET enterprises/:enterpriseId/transport-projects`，当前协调方无需销售合同即可进入原项目。`OrdersRepository.projectPage(enterpriseId,query,at)`沿原项目/合同版本SQL先过滤当前协调有效期或本方真实合同再计数分页；服务在同事务复核关系，输出仅项目号、模式、合同落实状态及本企业关系，不输出其他合同价格/客户资料。撤权到期不因缓存续权，详情继续独立复权；历史已取消合同仍可读取项目现状，不能据此新增执行。

### 直接合同及原采购委托执行

[commissions.ts](commissions.ts)仍是唯一采购委托入口。`PlansWorkflow.contract`只读取真实运输合同；原`order`继续拒绝项目合同进入旧合同货物账。项目委托通过[project-commission.ts](project-commission.ts)核共同计划、原合同段及份额，持久到原`multimodal_plan_records/versions`的commission行，仍使用原HTTP、事件、审计和plans收据。新委托的`projectScope`只保存项目/配置/范围版本，不泄露客户销售报价；旧委托缺该字段仍按历史合同办理。待接受、已接受及取消待确认的委托，与实际直接执行预留/装载合计占本合同本段额度。共同计划后继还保留这些已发委托的段、批次与合同绑定。

[project-continuation.ts](project-continuation.ts)按原版本表重读已发委托所引计划及合同。后继计划逐版保留承诺的段、批次、前序来源和合同/报价/服务范围版本；第二次及后续替换仍计入更早计划的已发待接受、已接受和取消待确认委托。原已发委托可在保留关系成立后继续接受及分派；历史计划不能新增委托或新的直接合同分派。`execution.scopeIn`同时返回原`plan`和当前`currentPlan`，发运衔接检查消费当前真实后继关系，已发生数量恢复仍核原历史。

后台项目工作台增加本方合同的委托列表，并复用原委托编辑/详情/应答页。多合同卖方只能选自身合同；协调方可读共同计划也不能代其他企业准备采购。受托方读取继续使用原最小双边价格投影，不获取项目其他合同。

`transportPlans.projects.execution`是[project-execution.ts](project-execution.ts)的同事务数量参加者。调用者须已通过原运单权限、当前成员岗位与数据范围、真实运单/资源/安全/交接/箱货门槛；参加者不创建事务、操作记录或通用货物移动HTTP。每次仍重读原项目锁、合同/委托、计划、准确批次与当前保管关系，监管写显式拒绝。

- `scopeIn(context, enterpriseId, reference, stage)`返回准确执行依据；`reference: ProjectExecutionReference`含projectId、orderId、planId、planVersion、flowId及`basis`。basis只能是`direct_contract`或原commission的id/version，不可用服务文章、协调企业或虚构委托替代。
- `readIn(context, enterpriseId, reference): Promise<ProjectExecutionScope>`为已完成原对象授权的业务参加者观察准确执行依据，不取写锁、不执行业务。客户签收使用原client身份调用，仍核相同tenant/user和真实项目合同；其他scope/reserve/load等经营参加者继续要求原operator身份。原运单`readBasisIn`复用该观察并核运单/计划/委托准确关系，不复制一套执行规则。
- `reserveIn(context, enterpriseId, reference, waybillId, allocations, evidence)`返回原项目预留；allocations沿现行位置id/expectedRevision/lineId/quantity。逐合同、段、批次、前序份额及真实委托同时限量。预留保存flowId/sourceFlowId/commissionId；位置sourceFlowId为空只表示项目最初实收，后继只能来自原批次流的真实移交。
- `releaseIn(context, enterpriseId, reference, waybillId, reservationIds, evidence)`只释放本运单全部未装载预留；已装载须走实际卸回。
- `loadIn(context, enterpriseId, reference, waybillId, resultRevision, reservationIds, operationId, occurredAt, evidence)`返回同一项目原保管位置。`phaseIn(context, enterpriseId, reference, waybillId, from, to)`顺序推进loaded→in_transit→arrived；发运前重核本合同付款及后继已确认承接，不把中段到达计为项目交付。
- `unloadIn(context, enterpriseId, reference, waybillId, resultRevision, operationId, occurredAt, evidence)`仅反向唯一未发装载，冻结/下游领用阻止卸回。恢复及实际到达核准确历史合同版本，不用当前版本补造原计划。数量仍由同一个`projectCargoBalances`校验。

原[运单模块](../waybills/README.md)已按两种真实执行依据消费scope、reserve/load/unload/release/phase；旧合同仍沿原CargoExecutionTransactions，项目不伪建旧库存。普通项目工作台按本方合同flow→segment进入直接合同运单准备页，项目委托继续原任务页。`scopeIn(...,"read")`提供operator不取写锁的准确关系读取，执行阶段继续核同一项目锁和当前资格。`readIn`及客户交付的可空actor已在本切片固定供后继消费，但本模块不导入或装配MM09；签收、异常和后继变更独立集成。客户签收movement.actorEnterpriseId为null，createdBy是原客户；原项目仓储只允许exception来源的deliver使用该null，其他经营移动仍须真实企业。根项目依赖、后继SQL和OpenAPI映射由中心同片装配。

### 项目跨合同交接数量参加者

[project-handover.ts](project-handover.ts)经`transportPlans.projects.handovers`提供同一原事务的`submitIn/releaseSubmittedIn/confirmIn/reverseIn`，只保存原项目位置、冻结及不可变移动。不存在第二个交接服务、操作账或移动HTTP。[project-handover-contracts.ts](project-handover-contracts.ts)的`ProjectTransferHandoverSchema`复用原`HandoverSchema`并要求完整`projectTransfer:{source,receiver,sourceEnterpriseId,receiverEnterpriseId}`；双方是准确`ProjectExecutionReference`和真实企业，不能用节点归属或协调方替代。

- `submitIn(context, handover): Promise<string[]>`接原draft，核已到达的原运单保管、计量、同项目上下段来源和接收方实际承接范围，返回待确认holdIds。待确认和已接收量合计不得超过该后继从本前序分得的货量；原委托有单独累计上限。
- `releaseSubmittedIn(context, handover, evidence): Promise<void>`只释放原submitted的完整待确认冻结；拒绝/撤回及当前权限由原MM08核定。
- `confirmIn(context, actorEnterpriseId, handover, acceptedLines, operationId, receivedAt, evidence)`返回`{movementId,destinationPositionIds,holdIds}`。原MM08先完成接收方或合法外部签署复权；actorEnterpriseId必须为本次真实办理企业，不把外部签署提交人伪装接收企业。实收位置保存真实接收合同/保管企业，保留sourceFlowId并记录receivingFlowId；后继只能领用真正移交给自己的批次。短少留在上段并冻结，破损实收在接收方冻结，不凭交接扩大项目首接或计作最终交付。
- `reverseIn(context, actorEnterpriseId, handover, operationId, evidence): Promise<string>`只处理原correction_requested和未逆转移动；下游领用/预留/其他冻结阻止直接改小。反向移动恢复原上段保管，释放本交接冻结，不删除历史事实。

原[父交接模块](../handovers/README.md)已存项目执行引用并沿原签名、场站容量、事件与handovers_result提交；该参加者不替代这些门槛。上段交接/存储仍保留来源orderId，实收位置切换真实下段contractId/custodianEnterpriseId；原仓储按project_id读取跨合同事实，后继结构已登记[正式029](../../migrations/029-project-handovers.sql)，未执行。待确认交接及未逆转的实际移交同时约束共同计划后继，避免改掉已承诺接收批次；原已提交直接合同交接可在逐版保留成立后确认，不因计划版本更替丢失原办理依据。

### 当前交付边界

项目结构已在MM05项目表之后登记正式027。原仓储get/version已按project_id分流，运行前必须按原迁移机制完成整组结构，不能仅更新代码运行旧表。该组未执行迁移、未连真实库、未开浏览器。已做内存源类型/声明/客户端bundle、原schema转换与结构解释。领域冒烟在同一原仓储参加者中走100吨、3合同、9张运单的预留、装载、未发卸回、发到、跨合同实收及40/30/30末段拆分，首接仍100吨，末端签收尚未执行、交付量0吨；短少冻结、更正、后继预留阻止逆向和误领批次均核过。另核两次计划后继保留旧委托及原合同版本。内存证据不证明原SQL并发、真实双边签约、普通HTTP接通或全Core验收。

尚缺客户选择无销售合同协调方的普通确认入口、分期定约/暂存确认、独立服务合同关联、项目检验/完整箱货，以及MM09正式改线、逆向计划、保险索赔等后继。MM07/08/09散货消费代码与准确接点已留原模块说明，中心已接原项目参加者、收据分派、准确版本消息和十项HTTP；真实普通入口仍待核收；不能据参加者存在声明这些场景已验收。箱货只在获准的loading.ts窗口补项目散货校验，其余冻结内容保留；不能复制合同级库存或用协调授权代企业经营。
