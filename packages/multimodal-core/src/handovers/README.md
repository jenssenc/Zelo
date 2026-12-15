# 交接与场站作业

本模块维护双边交接、货物检验、企业场站能力、存储预留及场站作业。货物实存、预留、冻结和移动始终写原计划数量账；经营档案引用公共节点的准确版本，不把公共节点归给企业。[箱货与轨迹](containers/README.md)已有原持久服务及普通入口，正式联运单证、项目箱货与真实验收仍待完成，不能据此判定 MM08 完成。

## 入口与事务

- [服务](service.ts)导出 `MultimodalHandoversService`，由中心提供 [HandoversExecution](ports.ts) 和同一个原 SQL 事务。`HandoversStore` 扩展原 `WaybillsStore`，只增加 `handovers` 仓储；当前授权投影增加 `handoverPermissions`。
- [交接流程](handover.ts)只接受已到达保管量。提交冻结，接收方确认后才转节点；短少留原保管量并冻结，破损实收进入节点隔离。平台双签要求不同实际办理人，未入驻方确认、拒收和反向更正均保留真实外部签署依据。更正可以请求、撤回、拒绝或双边确认；已有下游领用不能反改实收。
- [数量参加者](ledger.ts)只写原 `transportPlans` 仓储。`cargoBalances` 支持节点及运单保管上的冻结；出库预留和可分配量仍只来自节点。
- [检验](quality.ts)使用 MM18 原标准、适用货类/方式及真实采样时间。复检沿同一隔离来源，只有原权限下的通过结果可以释放；返工不会自动解除隔离，未接机械设备保持逻辑隔离。
- [场站存储](stations.ts)独立维护吨、立方米、箱位的预留。接收确认检查实际卸货量和实测容量，存储与原交接同时提交。未办理预留到期不视为已取消；已实收占用不因计划离库时间到达而自动释放。当前整份存储承诺在该批及其拆合后货物离站后释放，部分离站不自动缩减已承诺仓位。
- [场站作业](station-tasks.ts)维护卸货、分拣、打包、装车、返工及其人员、设备、时间、优先级和前序关系。小时处理能力与存储容量分别检查。接单/开始/暂停/恢复/进度/完成/取消均保留原记录；超时实绩保留超时标记，不改写成按时完成。当前开始和恢复仍须取得覆盖时段的有效排程。人员、培训、设备和资格均消费原目录/MM18，核查版本保存于作业原版本。

## 中心接点

1. [仓储](mysql.ts)的 `MysqlHandoversRepository(tx, tenantId, writable, original)` 使用原事务与租户写锁。`original.enterprise` 读取原企业；`original.audit` 接宿主原审计。对象按修订写不可变历史；`version(kind,id,revision)` 不回退当前版本。
2. [016正式迁移](../../migrations/016-handovers.sql)已纳入原链，依赖原订单/计划/运单表；模块导入不执行迁移，原加载器不得加载本目录草稿。唯一原 `multimodal_operations` 仅追加 `handover_result`。`enterprise_id/result` 对本模块仍必填；仅场站配置的业务 `orderId` 为 null，不改变原企业收据合同。其他领域占用同一操作号返回 `operation_conflict`。
3. 中心原收据查询在企业合同解析前识别 `handover_result`，使用 `decodeHandoversReceipt` 和 `service.assertReceipt(context,receipt)` 当前复权。确认/反向更正返回交接及存储两个准确记录引用；不得假定一次操作只有一个对象。`handoversAuditProjection` 提供原审计摘要。
4. [交接HTTP](http.ts)与[场站HTTP](station-http.ts)分别导出 `MULTIMODAL_HANDOVERS_HTTP/createHandoversHttpHandlers`、`MULTIMODAL_STATIONS_HTTP/createStationsHttpHandlers`。原28项加项目接收选择共29项显式路由定义，均为 operator 企业业务动作。列表/get 共用 `handovers` 按 kind 查询；没有另建 Runtime、权限体系或 HTTP 客户端。
5. `events.appendIn(context,event)` 须在同一事务参加 MM20。事件时间取本次已存准确版本的 `updatedAt`，原事件对象为 `event.record`；中心以 `operationId/type/kind/id/revision` 定位和复权。`assertReadIn(context,record,enterpriseId)` 是当前关系读取权威。缺事件参加者的正式业务动作不提交。
6. [原装载前置](departure.ts)由 `service.assertLoadIn(context: HandoversContext, waybill: Waybill, occurredAt: string): Promise<void>` 提供。MM07 `WaybillsDependencies.handovers.assertLoadIn(context: WaybillsContext, waybill: Waybill, occurredAt: string): Promise<void>` 已在全部运单 `lifecycle.load` 的原数量移动前调用；中心须供同事务扩展后的原 store/access。该参加者检查接收关系、未完工序及该运单真实装车实绩，不另开事务；缺参加者拒绝本次装载。原首接且无 MM08 实收关系的货物仍由既有 MM06/MM07 管理，不能以空成功适配器替代本模块查询。
7. [OpenAPI映射](openapi.ts)导出 `handoversOpenApiSchema`。公共转换器不支持 `ZodNull`，本模块只显式映射 `StationSchema.orderId`、对象联合及分页；运行时保留严格 null 校验，中心先用该映射，再用公共转换器。其余合同沿原 schema。

## 仍需完成的边界

### 项目直接合同与真实委托

原`Handover`、`StationStay`与`StationTask`追加可选`projectTransfer`，存完整source/receiver执行引用与双方真实企业。旧SINGLE_LEAD合同的原委托路径保留；项目对象不得省略依据落入旧合同账。`SaveHandover`和`SaveStationStay`增加receiverExecution，来源执行引用及企业由服务器从真实运单和项目参加者取得，不能由页面冒充。

中心已向`HandoversDependencies`注入`waybills: waybills.workflow`及`projects: transportPlans.projects`，仍供原store/access和事件参加者。[ledger.ts](ledger.ts)将项目提交/确认/释放/逆向交回原`projects.handovers`；上段仍是原orderId，实收位置实际归下段合同与保管企业，不把中段实收计作最终签收。双方当前成员/权限、不同实际办理人、外部签署、原卸货实绩及存储容量继续由父服务核验。装车任务引用接收合同的原运单，`assertLoadIn`核项目原交接、存储和作业，不能因原单合同账为空跳过。

接收方普通选择由`GET enterprises/:enterpriseId/project-receiving-options/:id`提供，id是projectId，query为orderId/planId/flowId、可选commissionId及分页。`handoversProjectReceiving`只沿本方真实接收依据返回对应上段运单/企业、节点、货物与可交出保管量，没有其他合同价格或客户联系人。返回的receiverExecution直接供原存储/交接DTO；父模块现29路由。[原存储编辑页](../../admin/handovers/editor.tsx)已用[项目选择器](../../admin/handovers/project-receiving.tsx)消费该入口；当前支持本方直接合同，项目委托选择仍待补齐。

交出准备由中心[原查询服务](../project-handover-sources.ts)提供，仅列本企业已到达运单的真实接收预留和原保管位置；当前项目关系逐次重核，不开放接收方完整场站档案。[共享合同](../project-handover-contracts.ts)供原HTTP和后台消费，浏览器不导入事务服务。原交接表单选择准确预留与位置版本，提交仍由原服务核数量、责任和容量。

[正式029](../../migrations/029-project-handovers.sql)只向原交接索引追加project_id/receiver_order_id及同租户FK，不建新交接或操作账；已在原016与项目结构后登记，未执行。`projectRecords(projectId,kind)`仅为同事务的handover/stay/task事实读取，原分页仍先核当前企业关系。历史版本不拿当前执行引用替换。

唯一开放的箱货改动是[containers/loading.ts](containers/loading.ts)。由于冻结的ContainersWorkflow以空依赖创建其原HandoversWorkflow，中心在构造原服务后已显式注入`containers.workflow.authority.dependencies.waybills = waybills.workflow`、`containers.workflow.authority.dependencies.projects = transportPlans.projects`；这是原权威参加者注入，不新增运行器。该路径核准确项目预留，只有原箱号/箱型为空且项目所有合同没有packed绑定的散货可以通过。有在箱货物或箱计量保持明确未接，不改其他箱货冻结文件。

本组离线验证走原父服务44次办理，保存32份原收据和23个事件；100吨、3合同、9运单仍只首接100吨，交接结束尚未签收所以交付为0。缺卸货实绩的确认回滚且不保存收据；缺装车实绩、项目其他合同有packed绑定、误领其他后继flow及下游已预留的反向更正均拒绝。MM09签收、异常和后继变更独立集成，不是本切片运行依赖。这些验证使用内存仓储和明确夹具，不证明真实SQL事务、双边签署、普通HTTP/页面或全Core验收。项目货物检验/返工及完整箱货仍待继续，不以本次散货链代替这些需求。

[箱货合同](container-contracts.ts)与[区间规则](container-rules.ts)沿[箱货子模块](containers/README.md)连接唯一箱身份、箱使用授权、真实装拆与封志、原仓储及客户轨迹投影；不能接受客户传入的时间范围作为读取授权。项目在箱货物及TEU实收仍须后继接点，不能把本组散货支持或手填箱号当作已验证箱位。场站初始收货位置、拆合后的作业重新定位、独立站点服务委托、排程改派、超时续排及正式联运单证仍需补齐；不能把已有的下一运输段受托关系扩成任意站点经营授权。父模块普通后台已接项目直接合同选择与交出预留准备，项目委托接收选择和实际宿主办理仍待核收。

中心已装配原父模块仓储、权限、收据、消息、29项模块HTTP及交出准备入口，箱货原18路由、参加者与普通入口见其模块说明；项目新增依赖沿同一原事务参加。尚未取得数据库迁移或真实宿主验证证据。源码类型、声明生成、结构解析与内存数量核对仅证明对应静态和领域行为；真实事务、撤权、接口与实页验收仍须沿原环境和验收门槛完成。
