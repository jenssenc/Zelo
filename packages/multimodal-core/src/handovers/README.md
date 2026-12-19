# 交接与场站作业

本模块维护双边交接、货物检验、企业场站能力、存储预留及场站作业。货物实存、预留、冻结和移动始终写原计划数量账；经营档案引用公共节点的准确版本，不把公共节点归给企业。[箱货与轨迹](containers/README.md)已有原持久服务及普通入口，正式联运单证、项目箱货与真实验收仍待完成，不能据此判定 MM08 完成。

<a id="ordinary-transfer-continuation"></a>

## 普通中转办理接续

[原交接详情](../../admin/handovers/detail.tsx)在接收方确认或本方存储实收后，按该对象的原接收委托进入本方委托详情；平台内受托方走原受托投影。委托详情再按当前接受状态和实际执行企业准备运单。原装车任务完成后可进入它关联的本次运单，沿原装载、发运动作办理；作业完成不代替货物装载。导航使用已登记目的地和当前读取权，不以地址或按钮授予业务权限；逆向仍沿独立准确执行引用。

同合同100吨外委中转的原服务内存冒烟已通过：受托首段装发到→接收企业建立并预留场站存储→交出方提交→原卸货任务接受/开始/完成→接收方独立确认→原下段运单分配与场站装车完成→装载离库和释放存储→末段发到及货主签收→两趟结束。累计首接与净交付各100吨，节点/保管/预留/冻结为0，场站存储与运力全部释放；中间交接不增加首接或最终交付。人员、设备、节点及驾驶工时均调用原安全规则；连续休息采用原已核首尾相接事实。仓储、合同/资源/培训/计量与采购规则为明确内存夹具；真实SQL、HTTP/Guard、浏览器、项目和其他运输方式尚未验。原详情入口加11份平台声明共2662源码完整0诊断、noEmit，无新增落盘测试或运行环境。

## 整箱暂存与下段装载

在实际卸箱并需要场站暂存时，交出方可从原到达运单选择「整箱未拆封，场站暂存」，填写现场箱号、封志和外观；[服务](whole-box-transfer.ts)按原装箱谱系取得每箱全部到达保管位置和清单量。接收企业的另一实际办理人必须独立核对，封志不符或存在未覆盖的在箱货物时不推进保管。未填箱号的在箱货物也不能走普通散货交接。

原卸货作业达成后，仍由原[交接和数量事务](handover.ts)将完整清单量从上段保管转到站内，不增加首接，不拆箱或重建在箱关系。箱内未逐件核验单独记录，不填写货物行实测。外观受损或待核须明确选择对应差异，原账按该箱货物隔离。[场站实收](stations.ts)逐箱使用原登记TEU；另设吨位或体积的场站核实际整箱总重或体积，缺实测不按零。下段沿原接收委托、箱货和实际装车办理，实际离库后才可释放原站位。

入口复用[普通交接编辑](../../admin/handovers/editor.tsx)和[原详情双签](../../admin/handovers/detail.tsx)，无新路由或表。同一物理箱分属多张运单时，先由接收方在同一场站按照原到达趟次及箱档案逐票准备预留，使用同一货位、窗口和整箱容量。各票分别按原来源提交交出并冻结，接收页面按本企业原待收交接读取全部在箱票；该次办理人不能是任一票的原交出人。

[共同实收](handover.ts)在原事务内核全部出入双方、当前交出版本、件箱与封志及每票卸货实绩，再分别记录原计划账的保管转移。整箱TEU、含箱总重和体积只登记一次；全部实际离库前，[场站容量](station-rules.ts)保留共同储位占用。任一票有外观差异时各票实收都保留待核隔离。同一原动作出具一份共同收据，逐票保留原交接、存储版本、原承运依据和独立消息对象，恢复继续逐票检查当前读取关系。

原项目、逆向箱货以及在多个趟次分散的未拆原箱不能用此办理。不暂存的普通合同整箱走[直接换装](#不入库的普通合同整箱直转)；已实收整箱更正仍须沿原实物和保管链确认，不能虚构场站入库或普通散货移动。

## 入口与事务

- [服务](service.ts)导出 `MultimodalHandoversService`，由中心提供 [HandoversExecution](ports.ts) 和同一个原 SQL 事务。`HandoversStore` 扩展原 `WaybillsStore`，只增加 `handovers` 仓储；当前授权投影增加 `handoverPermissions`。
- [交接流程](handover.ts)只接受已到达保管量。提交冻结，接收方确认后才转节点；短少留原保管量并冻结，破损实收进入节点隔离。平台双签要求不同实际办理人，未入驻方确认、拒收和反向更正均保留真实外部签署依据。更正可以请求、撤回、拒绝或双边确认；已有下游领用不能反改实收。
- [数量参加者](ledger.ts)只写原 `transportPlans` 仓储。`cargoBalances` 支持节点及运单保管上的冻结；出库预留和可分配量仍只来自节点。
- [原交接双磅](weighing/README.md)在原交出／接收中保存原件、司磅时间与合同容差，比较结果不直接认损或改数量。文件场景和根真实参加者未接时保持不可用，原号恢复不再次核磅或移动货物。
- [检验](quality.ts)使用 MM18 原标准、适用货类/方式及真实采样时间。复检沿同一隔离来源，只有原权限下的通过结果可以释放；返工不会自动解除隔离，未接机械设备保持逻辑隔离。
- [项目检验](project-quality/README.md)沿原 Quality 和项目唯一货物账处理本合同、本企业实际保管位置；原交接隔离、入站运单历史及当前成员分别核对，普通来源查询不开放其他企业货量或合同价格。
- [场站存储](stations.ts)独立维护吨、立方米、箱位的预留。接收确认检查实际卸货量和实测容量，存储与原交接同时提交。未办理预留到期不视为已取消；已实收占用不因计划离库时间到达而自动释放。当前整份存储承诺在该批及其拆合后货物离站后释放，部分离站不自动缩减已承诺仓位。
- [场站作业](station-tasks.ts)维护卸货、分拣、打包、装车、返工及其人员、设备、时间、优先级和前序关系。小时处理能力与存储容量分别检查。接单/开始/暂停/恢复/进度/完成/取消均保留原记录；超时实绩保留超时标记，不改写成按时完成。当前开始和恢复仍须取得覆盖时段的有效排程。人员、培训、设备和资格均消费原目录/MM18，核查版本保存于作业原版本。

## 中心接点

1. [仓储](postgres.ts)的 `PostgresHandoversRepository(tx, tenantId, writable, original)` 使用原事务与租户写锁。`original.enterprise` 读取原企业；`original.audit` 接宿主原审计。对象按修订写不可变历史；`version(kind,id,revision)` 不回退当前版本。
2. [016正式迁移](../../migrations/001-postgres-baseline.sql)已纳入原链，依赖原订单/计划/运单表；模块导入不执行迁移，原加载器不得加载本目录草稿。唯一原 `multimodal_operations` 仅追加 `handover_result`。`enterprise_id/result` 对本模块仍必填；仅场站配置的业务 `orderId` 为 null，不改变原企业收据合同。其他领域占用同一操作号返回 `operation_conflict`。
3. 中心原收据查询在企业合同解析前识别 `handover_result`，使用 `decodeHandoversReceipt` 和 `service.assertReceipt(context,receipt)` 当前复权。确认/反向更正返回交接及存储两个准确记录引用；不得假定一次操作只有一个对象。`handoversAuditProjection` 提供原审计摘要。
4. [交接HTTP](http.ts)与[场站HTTP](station-http.ts)分别导出 `MULTIMODAL_HANDOVERS_HTTP/createHandoversHttpHandlers`、`MULTIMODAL_STATIONS_HTTP/createStationsHttpHandlers`。当前16项交接定义与15项场站定义共31项，均为 operator 企业业务；其中两个逆向准备读口须由中心核收注册。列表/get 共用 `handovers` 按 kind 查询，`stayId`沿原索引定位同存储作业，不新增表或扩大读取权。
5. `events.appendIn(context,event)` 须在同一事务参加 MM20。事件时间取本次已存准确版本的 `updatedAt`，原事件对象为 `event.record`；中心以 `operationId/type/kind/id/revision` 定位和复权。`assertReadIn(context,record,enterpriseId)` 是当前关系读取权威。缺事件参加者的正式业务动作不提交。
6. [原装载前置](departure.ts)由 `service.assertLoadIn(context: HandoversContext, waybill: Waybill, occurredAt: string): Promise<void>` 提供。MM07 `WaybillsDependencies.handovers.assertLoadIn(context: WaybillsContext, waybill: Waybill, occurredAt: string): Promise<void>` 已在全部运单 `lifecycle.load` 的原数量移动前调用；中心须供同事务扩展后的原 store/access。该参加者检查接收关系、未完工序及该运单真实装车实绩，不另开事务；缺参加者拒绝本次装载。原首接且无 MM08 实收关系的货物仍由既有 MM06/MM07 管理，不能以空成功适配器替代本模块查询。
7. [OpenAPI映射](openapi.ts)导出 `handoversOpenApiSchema`。公共转换器不支持 `ZodNull`，本模块只显式映射 `StationSchema.orderId`、对象联合及分页；运行时保留严格 null 校验，中心先用该映射，再用公共转换器。其余合同沿原 schema。

## 仍需完成的边界

### 同次接回的逆向中转

[execution-contracts.ts](execution-contracts.ts)区分正向项目与原逆向执行引用；`Handover/StationStay/StationTask.reverseTransfer`保存同次接回、同合同及同确认计划的准确上下段。`SaveHandover/SaveStationStay.receiverExecution`可接原逆向引用，两种引用互斥。项目下段可用准确已接受逆向委托承接，引用绑定原接受版本与操作号；双方分别按真实当前成员及交出/接收关系办理，不能借正向委托承接逆向运输。旧合同沿[独立逆向保管快照](../transport-plans/contract-reverse-custody.ts)保留真实接收企业与本份委托，缺字段不能按接受推定实收；合同企业索引不随保管方转移。

旧合同逆向交接的projectId／receiverOrderId项目索引保持NULL，完整同合同接收依据仍在原不可变JSON中；项目分支继续保存原项目与接收合同。新JSON字段及[逆向交接约束](../../migrations/001-postgres-baseline.sql)须由中心核版本与资产后开放，旧合同双段跨企实卸／双签、受托领用与装车及原号恢复已核原服务内存冒烟；原SQL、HTTP及普通页面仍待核收。

[reverse-ledger.ts](reverse-ledger.ts)由原交接数量参加者调用，使用原`transportPlans.reverseExecution`的位置锁、CAS、冻结、移动和守恒。提交只冻结，原实际卸货完成及不同办理人双签后才实收入库；下段领用必须匹配原receiverFlow、真实保管企业与receivingCommissionId；同一受托方的其他委托也不能借用。原flow与本份委托分别核接收累计量，实际装载仍核已完成原load作业。更正沿原双签历史、唯一收据和准确移动，有下游预留、领用或其他隔离时拒绝，不改写既成货物来源。

`GET enterprises/:enterpriseId/reverse-receiving-options/:id`以确认逆向planId、下段flowId、可选receiverCommissionId和waybillId返回最小原上段来源及实到位置；`GET enterprises/:enterpriseId/reverse-station-task-preparation/:id`以原stayId、unload/load及可选outboundWaybillId返回真实卸货范围或该下段运单原预留量。[普通接收与草稿页](../../admin/exceptions/reverse-receiving.tsx)和[作业准备页](../../admin/exceptions/reverse-station-task.tsx)从[原逆向计划](../../admin/transport-plans/reverse.tsx)进入，保存后仍到原详情独立预留、提交、双签、排程和实际作业。页面采用版本须明确核对；unknown保留原号和最小来源定位，不缓存现场材料，不自动重办。[原交出表单](../../admin/handovers/editor.tsx)通过[原选择器](../../admin/handovers/project-sending.ts)消费`GET enterprises/:enterpriseId/reverse-handover-preparation/:id`，仅给当前交出企业返回本运单准确接收预留及可交位置；接收方不能代交出。

中心须向`HandoversDependencies.reverseTransport`注入同一原计划服务，并供完整同事务handovers仓储；逆向后继位置的来源证明读取原运单及交接不可变历史和唯一收据，缺参加者或历史保持拒绝。上述三个逆向读口经原MM09子域贡献静态挂载，普通贡献和原装载参加者由PM核中心接线；验证与未验边界见[异常模块](../exceptions/README.md#当前验证与后续)，不以页面或参加者存在判MM08完成。

### 项目直接合同与真实委托

原`Handover`、`StationStay`与`StationTask`追加可选`projectTransfer`，存完整source/receiver执行引用与双方真实企业。旧SINGLE_LEAD合同的原委托路径保留；项目对象不得省略依据落入旧合同账。`SaveHandover`和`SaveStationStay`增加receiverExecution，来源执行引用及企业由服务器从真实运单和项目参加者取得，不能由页面冒充。

中心已向`HandoversDependencies`注入`waybills: waybills.workflow`及`projects: transportPlans.projects`，仍供原store/access和事件参加者。[ledger.ts](ledger.ts)将项目提交/确认/释放/逆向交回原`projects.handovers`；上段仍是原orderId，实收位置实际归下段合同与保管企业，不把中段实收计作最终签收。双方当前成员/权限、不同实际办理人、外部签署、原卸货实绩及存储容量继续由父服务核验。装车任务引用接收合同的原运单，`assertLoadIn`核项目原交接、存储和作业，不能因原单合同账为空跳过。

接收方普通选择由`GET enterprises/:enterpriseId/project-receiving-options/:id`提供，id是projectId，query为orderId/planId/flowId、可选commissionId及分页。`handoversProjectReceiving`只沿本方真实接收依据返回对应上段运单/企业、节点、货物与可交出保管量，没有其他合同价格或客户联系人。返回的receiverExecution直接供原存储/交接DTO。[原存储编辑页](../../admin/handovers/editor.tsx)已用[项目选择器](../../admin/handovers/project-receiving.tsx)消费本方直接合同和真实委托来源，实际宿主办理仍须核收。

交出准备由中心[原查询服务](../project-handover-sources.ts)提供，仅列本企业已到达运单的真实接收预留和原保管位置；当前项目关系逐次重核，不开放接收方完整场站档案。[共享合同](../project-handover-contracts.ts)供原HTTP和后台消费，浏览器不导入事务服务。原交接表单选择准确预留与位置版本，提交仍由原服务核数量、责任和容量。

项目实收后的装车作业沿[原存储装车位置](./station-tasks.ts)读取仍在同一节点的拆合后位置，要求每个位置的全部来源都属于本次实收。作业保存、排程和完成仍核同一下段运单和实际领用预留，存储释放沿原货物移动核对实物离站。普通作业选择由原查询消费同一位置规则。

[直接过驳服务](./direct-transfer.ts)按实际到达的上段运单、接收企业的下段草稿和趟次，核同节点版本、共同计划来源、原保管可用量及承载能力。只读准备不占量。交出方保存原交接草稿、提交并冻结；接收企业的另一办理人逐行确认后，在同一原事务将上段保管直接移到下段已装载运单，核实际计量和容量实占，不创建节点实存、存储预留、入库或仓储费用。多个来源合到一张下段运单时，各自保留原交接与双方依据。

同一上段运单可分批交给多张下段运单。首批确认会推进上段登记修订，其余已提交交出继续绑定自己的原到达版本；[context.ts](./context.ts)核原历史与当前运单的到达事实、货物、合同及执行关系相同，只有登记修订和更新时间可变化。当前保管、冻结、累计份额和双方权限仍由原事务重核；不会升级原交出引用或借此接受运输依据变更。

实装只保存一份原 `load_waybill` 收据，各交接通过 `directResult` 关联准确下段运单版本和原操作号；同号回读核原交接、运单及趟次历史，消息、容量、位置、交接及原收据任一失败整笔回滚。未确认的交出仍可撤回或拒绝并释放冻结。项目散货直接实装只接完整相符量，破损／短少须先沿原交接与隔离处置；铁路大宗仍沿原请车预留。已实装过驳不按不存在的场站实收更正或普通卸回。

[纯HTTP声明](./direct-transfer-http-contracts.ts)、[薄handlers](./direct-transfer-http.ts)、[Nest与资产贡献](./direct-transfer-module.ts)提供原上段选择、下段待收、只读预览、交出草稿和实装五口。[纯服务工厂](./direct-transfer-services.ts)复用已建立的交接实例，根装配不加载 Nest。中心注入 `HandoversDependencies.directLoad = waybills.lifecycle`，在原子域目录挂载贡献并登记[前进迁移提案](../../migrations/001-postgres-baseline.sql)；新增索引列与仓储必须同组接入，提案不由本模块执行。普通后台从[运单详情](../../admin/waybills/detail.tsx)进入[过驳办理](../../admin/handovers/direct-transfer.tsx)，已实装结果回到原趟次继续发运、到达和签收。

### 不入库的普通合同整箱直转

[整箱直转来源](direct-box-transfer.ts)沿同一普通合同的原计划前序、上下段运单和各自接受委托。交出方按原箱号、箱型、封志、外观及原在箱量提交，接收方独立核验所有原交出及当前实际整箱计量。原箱及全部清单量在一次 [装载事务](../waybills/lifecycle.ts)中从已到达上段直接进入下段已装载保管，不写场站预留、节点入库、重复首接、拆箱或换封。原下段资源按每箱实际承载、原 TEU、含箱总重和所需整箱外部体积占用；箱内未开箱不填写逐行实测。

原普通界面和原五条路由保持；交出选择、待收与实装增加整箱分支，原项目散货只读预览保留原语义。中心需登记[整箱约束前进源](../../migrations/002-postgres-business.sql)后才可使用真实仓储：仅允许普通合同整箱直转保留空项目索引，原下段准确版本外键和其他分支不变。项目与逆向原箱货、同箱分票分别装往多张下段运单、有保留直转后的真实隔离处置仍须各自的原权威；发生封志或外观异议不得用可发运装载代替实际异常处理。

[正式029](../../migrations/001-postgres-baseline.sql)只向原交接索引追加project_id/receiver_order_id及同租户FK，不建新交接或操作账；已在原016与项目结构后登记，未执行。`projectRecords(projectId,kind)`仅为同事务的handover/stay/task事实读取，原分页仍先核当前企业关系。历史版本不拿当前执行引用替换。

唯一开放的箱货改动是[containers/loading.ts](containers/loading.ts)。由于冻结的ContainersWorkflow以空依赖创建其原HandoversWorkflow，中心在构造原服务后已显式注入`containers.workflow.authority.dependencies.waybills = waybills.workflow`、`containers.workflow.authority.dependencies.projects = transportPlans.projects`；这是原权威参加者注入，不新增运行器。该路径核准确项目预留，只有原箱号/箱型为空且项目所有合同没有packed绑定的散货可以通过。有在箱货物或箱计量保持明确未接，不改其他箱货冻结文件。

本组离线验证走原父服务44次办理，保存32份原收据和23个事件；100吨、3合同、9运单仍只首接100吨，交接结束尚未签收所以交付为0。缺卸货实绩的确认回滚且不保存收据；缺装车实绩、项目其他合同有packed绑定、误领其他后继flow及下游已预留的反向更正均拒绝。MM09签收、异常和后继变更独立集成，不是本切片运行依赖。这些验证使用内存仓储和明确夹具，不证明真实SQL事务、双边签署、普通HTTP/页面或全Core验收。项目货物检验/返工及完整箱货仍待继续，不以本次散货链代替这些需求。

[箱货合同](container-contracts.ts)与[区间规则](container-rules.ts)沿[箱货子模块](containers/README.md)连接唯一箱身份、箱使用授权、真实装拆与封志、原仓储及客户轨迹投影；不能接受客户传入的时间范围作为读取授权。项目在箱货物及TEU实收仍须后继接点，不能把本组散货支持或手填箱号当作已验证箱位。场站初始收货位置、拆合后的作业重新定位、独立站点服务委托、排程改派、超时续排及正式联运单证仍需补齐；不能把已有的下一运输段受托关系扩成任意站点经营授权。父模块普通后台已接项目合同/委托选择与交出预留准备，实际宿主办理仍待核收。

中心已装配原父模块仓储、权限、收据、消息及项目交出准备入口，箱货原18路由、参加者与普通入口见其模块说明；逆向增量须另核同事务依赖和路由注册。尚未取得数据库迁移或真实宿主验证证据。源码类型、声明生成、结构解析与内存数量核对仅证明对应静态和领域行为；真实事务、撤权、接口与实页验收仍须沿原环境和验收门槛完成。

### 旧合同逆向的实际接收

[逆向双签](reverse-ledger.ts)使用[独立保管快照](../transport-plans/contract-reverse-custody.ts)保留真实接收企业、本份接受委托及上下段分配；[原仓储](postgres.ts)在旧合同逆向分支保持两个项目索引为NULL，完整接收引用留原不可变JSON，项目分支保留原索引。提交只冻结，实卸完成和不同办理人确认后才入库；下段装载继续消费原完成作业，不能以接受委托或到达替代实收。

旧合同两段跨企原服务内存冒烟已核双边实卸／接收、独立保管、下段领用和装车、原号恢复；收据失败整体回滚，下游领用后拒绝减上游实收。原仓储、Native、资格及设备培训事实是明确夹具，未验真实SQL、HTTP或普通页面。新JSON字段、[042后继草稿](../../migrations/001-postgres-baseline.sql)及资产仍需中心核收；该结果不代替原MM08验收。

### 原保管存储的后继装车接续

[场站接续匹配](reverse-station-continuation.ts)只消费原运输参加者已经核明的保管承接快照：同一实际保管企业、原实收位置、准确原接受委托和新后继根批次。原存储及其接收引用保留，不能把新委托当作再次实收；未绑定本份存储的运单不进入[普通逆向作业页](../../admin/exceptions/reverse-station-task.tsx)的选择。选择后只显示本运单已经预留的原位置量。

[场站作业](station-tasks.ts)保存、排程和开始仍核原场站、人员、培训、设备检查及容量；作业完成只记实际处理量，不改货物账。[装载参加者](departure.ts)要求本运单在该份原存储上已经完成对应装车任务，不能拿另一次交接或其他运单实绩代替。旧计划接收引用与新运输引用分别保留，未增加HTTP、权限或独立收据。

原反例已复现：新承接委托接受后，旧准备列表排除其运单，原任务保存拒绝。修复后原服务内存冒烟通过准备、保存、排程、作业人接单、开始和完成；设备/节点标准与检查由原安全规则计算，收据或事件失败整体回滚，同号恢复无写入，当前成员撤权拒绝，未完成作业不放行装载。首接100吨、节点70吨、运单保管30吨、预留40吨，完成作业不移动数量。原存储、双签、已分派运单及安全资料为明确历史快照夹具；真实SQL、HTTP/Guard、页面和完整运单资源装载/发到仍未验。


### 接回节点向首段受托方交出

[普通服务](pickup.ts)的首段入口处理原实际接回地点、尚未进入运输段的货物，绑定当前确认逆向计划和首段入驻企业已接受委托。它沿原交接仓储增加 `pickup_handover` 对象，不虚造到达运单或场站存储。[来源与累计量](pickup-context.ts)核原接回、准确计划／接受修订及操作号，逐行累计本批已交与待交；已有本方领用也占原批次量。

草稿不移动数量，提交冻结原待交量；接收企业另一实际办理人按实测逐项确认后，才转为本份委托保管。拒收／撤回释放本次待交冻结，不取消委托。短少仍留交出方原位置并冻结，破损实收在接收方隔离；费用、责任和最终退还分别办理。[数量参加者](pickup-ledger.ts)使用原合同／项目唯一数量账、位置锁与CAS；[历史核对](pickup-history.ts)将后继领用绑定原交出和实收的准确版本、两个实际办理人及两份唯一收据。结果未知沿原操作号读取，不重复转移。

[普通编辑页](../../admin/handovers/pickup-editor.tsx)从已获权首段委托准备，可在原交接列表、详情办理提交／实收／拒收／撤回及原号恢复；不向普通客户提供经营动作。首段节点交接没有场站卸货／存储实绩，后续真实运单分派、装载与发运仍核原资源、安全、数量、接受依据及时限。后继节点跨企业保管与有据更正见下节；项目箱货、手机OTP及完整场站后继仍沿对应未完入口，不能据本片判整条逆向完成。

中心核收须依序接以下原接点，缺项时不能开放本片：

- [纯服务工厂](pickup-services.ts)延迟读取原 `handovers`；[静态子域贡献](pickup-module.ts)提供[六条纯HTTP声明](pickup-http.ts)、[薄Nest控制器](pickup-nest.ts)及新资产。根只聚合子域；原交接page/get与原号恢复仍消费更新后的严格合同。
- 正式前进迁移保留旧分支，在原 `multimodal_handover_presence` 增加 `kind='pickup_handover'` 且 `receiver_enterprise_id IS NOT NULL`、`waybill_id/position_id/stay_id/station_id IS NULL` 的独立分支；原 `multimodal_handover_project_scope` 的非空项目类型集合增加 `pickup_handover`。项目分支保留真实 `project_id` 和同合同 `receiver_order_id`；旧合同两列仍为NULL。未新增数量表或操作结果列，未改旧迁移，未执行SQL。
- 消息根以 `pickup_handover` 识别真实对象及交出／接收企业；登记 `pickup_handover_submitted/confirmed/rejected/withdrawn` 四种事件，并分别对应原 `submit/confirm/reject/withdraw_pickup_handover` 收据。沿原 `handover-communications` 的准确版本、受众和当前关系复权，不能把节点交接当成普通到达运单。事件参加者失败必须使原业务整体回滚。
- 项目实际装载需先保留[项目散货原委托](containers/loading.ts)窄修；`handovers` 同事务注入原 `plans.projects`，`waybills` 保留真实Handovers及ContainerLoading参加者。

必要核对：4个源码／后台入口加平台原11份声明，完整2665源码、0诊断、noEmit；6条HTTP声明在禁止Node内置模块的源码加载中通过，全部请求／响应OpenAPI及原对象联合、分页投影通过。原服务内存冒烟覆盖合同和项目两账：草稿不移动，交出20吨／实收18吨／差异冻结2吨，拒收和撤回、事件／收据失败整体回滚、同号恢复、当前成员撤权、自录自确认拒绝及缺原提交收据拒绝；随后真实首段趟次、运单保存／分派、ContainerLoading和装载接续通过。末态首接仍100吨、节点52吨、运单保管48吨、冻结2吨，未整单结清。初始成交、接回及旧运输、资格／安全／资源为明确历史样本，Native与仓储为内存；没有真实SQL、HTTP／Guard、浏览器、OTP、消息投递及整Core验收证据。

### 接回节点交接的有据更正

[更正服务](pickup-corrections.ts)沿同一节点交接记录保存申请及答复。原交出企业申请，接收企业另一实际办理人确认或拒绝；交出方可撤回申请。申请、拒绝与撤回不改实收、差异冻结或原双签字段。历史未含更正字段的节点交接仍可读取。费用、损失责任与实际退货不因本次更正自动结束。

确认更正锁定原来源及接收位置，核原提交、实收、申请收据和准确历史版本。接收量仍在本节点且没有下游预留、实际移动或其他隔离时，才把原实收逐行反向转回原交出位置，并释放本次交接差异冻结；原实收移动与收据保留，反向移动明确引用原移动。有后继领用或来源缺失则拒绝，不直接修改上游实收。原号恢复重新核当前成员与关系，只读原结果；更正后的再次交出仍消费当前版本与原接受委托累计量。

[普通详情](../../admin/handovers/detail.tsx)经原动作、确认与恢复机制办理申请、拒绝、撤回及确认，展示原双签和更正依据。[纯HTTP](pickup-http.ts)在原六路由后增加四条更正路由，[服务工厂](pickup-services.ts)、[薄控制器](pickup-nest.ts)及[子域资产](pickup-module.ts)同步。根消息仍须识别 `pickup_handover_correction_requested/rejected/withdrawn` 和 `pickup_handover_reversed`，分别绑定 `request/reject/withdraw_pickup_handover_reversal` 与 `reverse_pickup_handover` 的准确原收据；不得把更正申请当成实物转回。未新增结果列或数量表，正式节点对象前进迁移仍是本片前置。

必要核对：完整2666源码0诊断；10条纯HTTP路由及OpenAPI通过。合同与项目两账的原服务内存核对通过申请／拒绝／撤回不移动、异人确认、成员撤权、下游原预留拒绝、原申请及确认收据缺失拒绝、消息／收据失败整体回滚和同号恢复；原实收18吨及差异2吨更正后，首段节点可交量恢复30吨，项目首接仍100吨，另30吨仍在原运单保管，整单未结清。成交、原接回、旧运输及资格为明确历史样本，仓储和Native为内存。SQL映射执行、真实数据库事务、HTTP／Guard、普通页面、消息投递、OTP与整Core仍未验，不以本片通过提升原任务门槛。


### 后继根批次的实际跨企业节点交接

[原来源核对](pickup-context.ts)从新承运企业明确接受的[待交接范围](../transport-plans/reverse-commission-custody-contracts.ts)逐位置回读原实际保管委托。原合同企业不能代保管企业交出；保存、提交由原保管企业办理，接收仍须另一实际办理人确认。节点位置、原保管答复、双方后继方案、原接受历史及唯一收据均沿原关系核验，不能只凭新委托状态取得货物。

[原数量参加者](pickup-ledger.ts)只把实际接收量转入新企业的原合同／项目位置账，短少留原企业冻结；原位置、旧接受委托与费用依据保留。[货物谱系](../transport-plans/reverse-cargo.ts)由已核双签逐行建立新实收位置到原后继根位置的对应，[后继预留](../transport-plans/reverse-execution.ts)合并这些新旧位置累计使用原批准额度。相同节点或新位置号均不能新开一份量。更正继续由原交出方申请、接收方异人确认，原实收有下游预留／移动时拒绝直改，核清后仍逐行恢复原企业的原位置和接受关系。

原保管企业从[受托详情](../../admin/transport-plans/detail.tsx)进入[后继选择页](../../admin/handovers/pickup-successors.tsx)，只取得本方相关且已接受的后继待交范围，不投影其他企业采购价资。选定后沿原节点编辑、提交、确认及原号恢复；新增只读选择GET由[纯HTTP](pickup-http.ts)、[延迟服务](pickup-services.ts)、[薄Nest](pickup-nest.ts)和[子域资产](pickup-module.ts)静态贡献。没有新增业务操作或结果账、权限及数量表，中心按原子域聚合，保留原对象前进迁移与真实消息参加者。

必要核对：最终4个源码／后台入口及11份原平台声明共2667份源码，完整0诊断、noEmit；11条路由的请求／响应OpenAPI与选择handler通过。合同与项目两账的原服务内存链均核交出20吨、实收18吨、短少2吨留原方冻结，新实收可沿原批准位置预留10吨；有下游预留时更正拒绝，解除原预留后双方更正恢复原40吨保管。异人、当前撤权、缺原收据拒绝，消息／收据失败整体回滚，同号恢复零重写。只读选择还核未接受不显示、他企不可读和价资剔除。首接仍100吨、节点70吨、原运单30吨，未整单结清。

上述原服务、原规则和金额计算真实运行，Native／仓储、初始成交／接回／旧双签、资格和价资为明确内存样本。原存储及作业记录未被新交接静默释放；本片不证明新企业的场站装卸、存储容量承接或完整新运单装发到，后继仍须接真实参加者。真实SQL／并发、HTTP／Guard、页面、OTP、消息投递与整Core验收未验，不据本片提升任务百分比。

### 节点交出准备的批准余量

[准备投影与提交门槛](pickup-context.ts)共用原逐位置、批次和接受委托累计事实。准备页的可交量取物理未预留／未冻结量与各项批准余量的较小值；草稿不占量，待交按原交出量，确认及更正申请中按实际接收量，已拒收、撤回和完成更正不占该份额度。冻结量与待交承诺各自限制，不在物理量上再扣同一份待交。多位置共用同一批额度时，保存与提交仍重新合并全部行核验。

必要核对：固定候选2667份源码完整0诊断、noEmit；原合同与项目服务内存链均核原位置40吨、本批批准25吨，准备显示25吨，提交10吨后15吨，实收8吨／短少2吨后17吨，再交5吨后12吨，拒收回17吨，双方更正后回25吨且原位置恢复40吨。超量保存拒绝、准备只读、收据失败整体回滚和同号零重写通过。复用原Native／仓储内存样本，未执行SQL、HTTP／Guard、普通页面及整Core验收。

### 后继双签新位置的场站装载依据

[原装载参加者](departure.ts)通过[已核双签谱系](../transport-plans/reverse-cargo.ts)将后继新位置映回原批准根位置，再查真实上游交接及存储。不能因位置号改变把中转货物当作原接回首段，跳过原场站实绩；保管转移也不能把原企业的存储／作业直接改为新承运方所有。缺新承运方真实场站接续时保持不可装载，原已收保管和预留不回写。

必要核对：2667份源码完整0诊断、noEmit。原合同与项目服务内存链均先完成20吨双签、10吨原额度预留；同份已分派运单样本在旧装载参加者上缺场站仍被放行，新参加者沿原位置读回后拒绝，前后均零写入。双签与预留调用原服务，分派运单是明确历史样本，本片没有执行新企业的实际装载、发运、到达或真实SQL／HTTP／页面。后续须补新企业场站接续及实际作业，不能以拒绝反例算运输完成。

### 原场站为双签后继运单实际装车

[原场站位置接续](reverse-station-continuation.ts)只把本存储已实收位置、后继双方方案、新企业接受委托和已核节点双签串在一起。存储仍由原场站企业经营，原场站人员沿[现有作业服务](station-tasks.ts)完成新承运运单的实际装车；货物保管归属与场站经营职责分别核定。新承运企业不能读取／办理原场站任务，原场站只能取得本次关系下的运单最小定位和真实预留量，不能借入口读取他企价格。

[普通逆向装车准备](../../admin/exceptions/reverse-station-task.tsx)仍沿原存储详情进入，人员、设备、培训、公共节点、工序能力和当前成员继续逐次核权。[装载参加者](departure.ts)只消费本运单、当前双签来源与原场站已完成实绩；实际量和原操作收据仍由原服务保存。不新增表、业务操作号、路由或权限，根装配复用已有的handovers.reverseStationTaskPreparation、tasks和assertDepartureIn接点。场站存储直到真实离库核清才可沿原释放动作办理，接受运输、双签或装车作业完成均不静默释放容量。

必要核对：5个业务／后台入口及11份平台声明共2673份源码完整0诊断；合同与项目原服务内存链均完成异企20吨双签、10吨原预留、原场站获权选择、保存／排程／接单／开始／完成10吨作业，缺实绩时拒绝，完成后原装载参加者放行。原资格、培训、设备检查与公共节点安全规则真实运行，完整来源和版本由明确历史样本供给。收据失败整体回滚、同号零重写通过，原40吨存储不自动释放、整单首接100／节点70／原运单30保持。此处完成的是实际作业到原装载前置，未把已分派运单样本算正式建立／分派通过；实际装发到、签收、SQL／HTTP／Guard／页面与整Core原验收继续下一入口。

<a id="project-node-pickup"></a>

## 项目节点交给受托承运方

从本企业已接受的项目外委进入原节点交出页，选择共同计划批次和本合同实际保管位置。沿 [原节点交接服务](pickup.ts) 分派到 [正向办理](project-pickup.ts)，[范围核对](project-pickup-context.ts) 重读准确委托、项目合同、节点及批次流，[数量参加者](project-pickup-ledger.ts) 仍写项目原位置、冻结和不可变移动。保存不移动货物；交出方提交冻结，受托企业另一实际办理人逐行实收后才取得可装载量。短少留原方隔离，破损实收由新保管方隔离。

确认后可沿原委托建立运单；装载须继续满足原计划、资源、安全和实际货物门槛，不能由另一份委托领用指定实收量。原接回交接及其更正保持逆向范围；本片没有新增正向节点更正、整箱、H5或文件凭证能力。复用原pickup_handover持久化、双签动作、消息和原号恢复，不新增表或操作账。

本片固定源码的必要内存主链已走通：项目首接100吨→原采购委托保存/签发/不同企业接受→原节点草稿/提交/异人实收→受托运单分配/装载/发运/到达→货主本人签收→趟次结束。原收据失败整体回滚、同号重放只读、当前交接撤权拒绝已核；最终首接/交付各100吨，节点/在途保管/预留/冻结为0。节点待交及实收也进入原委托取消观察，未建运单不能据此认作未执行。

仓储、同事务回滚、已成交项目/共同计划、企业目录/采购价资和资源检查事实为明确内存夹具；服务、权限/数量/安全规则和收据方法使用固定源码。必要定向类型与纯HTTP/OpenAPI通过，不代表真实SQL、HTTP/Guard/ALS、浏览器、H5、文件及整Core验收。项目节点正向更正和整箱仍待后续授权窗口。


### 按原接收委托查看交接

原 `GET enterprises/:enterpriseId/handovers` 的 `receiverCommissionId` 可选筛选适用于 `pickup_handover`、`handover`、`stay`。服务先核当前企业是该原已接受委托的实际执行方，并固定其合同范围；仓储按原不可变JSON中的接收委托引用和实际接收企业筛选，再从同一结果集计算总数和分页。节点双签区分正向项目与逆向接受引用，普通交接及存储使用原 `receiverCommissionId`，不把相同订单下其他委托混入总数。每行继续走原读取权威，返回前再核当前企业成员读权；未提供筛选时保持原列表语义。

列表显示原提交、实收、拒绝及更正状态，空结果仅表示未查到本份委托的获权记录。接收详情与实收后的下段运单准备仍走[原交接页面](../../admin/handovers/detail.tsx)和原服务，查询不移动货物，不把委托接受当实收。本字段复用原HTTP/Nest和OpenAPI合同，不增加迁移或新的数量账。

## 待核检验字段的材料接续

[材料准备合同](material-preparation-contracts.ts)与quality.materialPreparationIn复用当前检验草稿、实际保管位置、方式、货类、采样时间和原标准。quality.saveMaterial仍使用原save_quality与同一收据，仅填写observations并保存[材料定位](../resource-safety/material-contracts.ts)；货物数量、采样人／时间、前次检验和原隔离关系保持，evaluation／holdId／recordedAt不由材料提取生成。

普通保存DTO不接受材料证明，人工改稿不沿用旧提取标记；历史原版本仍可恢复。正式检验、隔离及释放继续使用原record与权限，不因字段置信高自动办理。

[原Task材料参加者](../ai/transport/inspection-drafts.ts)的货物分支已沿真实计划确认／首接和原质检保存、收据方法核正向、原号恢复及失败回滚；Task／模型／文件及Native仓储为明确内存夹具。获权材料绑定、原Gateway完成结果、Task登记与成果门禁仍须原宿主提供，当前未注册T14；真实SQL、HTTP、页面及完整材料提取仍待验。

## 检验材料文件的业务归属

quality.materialDocumentBasisIn通过[原文件定位合同](../resource-safety/material-document-contracts.ts)核实际录入企业与原检验。新增文件只在原未确认草稿及当前保管／标准准备依据成立时办理；读取继续逐原办理企业／合同企业调用assertReadIn，草稿不向其他企业开放。

[同Native文件业务参加者](../ai/transport/inspection-document-authority.ts)只返回原对象版本及业务定位，数量、检验、隔离与收据均不变。真实文件用途、ACL、上传／完成／持有和下载仍由原附件服务决定，模型外发与完成计量另由原Gateway／Task核验；本片不注册T14或替代原件读取。


## 原场站的逐代逆向保管接续

[逆向货物账](../transport-plans/reverse-cargo.ts)从同节点双签的原提交、异人实收、逐位置分配和收据核验历代保管来源。[场站装车准备](reverse-station-continuation.ts)和[运单装载门槛](departure.ts)据此共同定位最初的实收入库位置。原场站人员为获权的后继运单完成装车作业，新承运方沿已双签实收的位置预留，并使用该运单的实际装车量完成装载。

[后继交出页](../../admin/handovers/pickup-successors.tsx)消费本企业原保管委托下的获权后继范围，沿既有节点交接保存、提交与实收。原服务离线验证覆盖两次换承运方、原场站装车实绩、30 吨运单装载、失败回滚及同号恢复。真实数据库、认证 HTTP 和管理页面待联合验收。
