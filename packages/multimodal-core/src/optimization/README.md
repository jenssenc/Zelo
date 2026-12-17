# 运输优化与企业有限政策

MM17消费原合同、计划、货物、资源、安全及费用。建议保存、选择和实际执行分别记录；不复制数量账、运力账、Runtime或执行器。

## 子域装配

[module.ts](module.ts)贡献原九组48条HTTP、七项原优化权限、薄Nest控制器及源码／后台资产；[纯声明入口](http-contracts.ts)供浏览器和Guard聚合，[module-http.ts](module-http.ts)只组合各组既有handlers。参数、响应、业务权限、原操作收据和错误映射保持，查询不会因为装配而获得运输写权。

根先完成原orders、plans和waybills初始化，再从[services.ts](services.ts)调用`createOptimizationModuleServices`。同一个原执行器提供八类仓储、原运输store、预测截止版本仓储以及`optimizationPermissions/policyPermissions`；工厂不加载Nest／MySQL、不创建连接或事务。返回`optimization/carrierPolicies/routeSearches/routePlans/routePreferences/planEtas/capacityForecasts/capacityObservations`，预测来源复用原三个运输领域。费用、正式政策授权／唯一意图／原动作及采用事件仍由真实参加者提供，缺失保持原待核／拒绝规则，不用装配补造成功。

[后台单一入口](../../admin/optimization/module.tsx)的`optimizationModulePages()`组合原调度、政策与接管、预测、ETA、线路与配置、容量页面，保留原页面ID、权限和公共UI。根服务／HTTP／Nest／页面注册、结果分派、正式迁移和宿主由PM接入；七份SQL草稿只登记资产，尚未编号或执行。Task可将原`routeSearches/planEtas/capacityObservations/carrierPolicies`映射到已声明的`routes/etas/capacities/policies`端口，仍须原发布、当前Task权威及成果门禁。

铁路请车沿[原批复映射](forecast-railway.ts)核原申请、批复收据、准确请车版本及各批容量版本。完整批复按原班期计一次供给，当前占用按原批复操作号区分批次，不把同一请车的60吨与40吨判为同源重量冲突。请求量尚未全部批复、结果未知、取消待核或班期版本变化时，仍沿[原预订范围](forecast-bookings.ts)保留未完整来源，不把剩余量分派给某一班期。

[预测来源](forecast-sources.ts)继续在`unmappedCapacityReferences`保存未明确的准确预订修订，不挤占原十项节点范围引用；[原计算](forecast-rules.ts)把它们带入摘要和读权引用。原批复已经确认不表示运输完成：结案仍核原班期、趟次、请车和占用释放；同窗后补批复不在原观察的班期版本中时保持未结案。新映射没有修改实物、资金、配车或操作账，也不重写原申请与批复。

2026-12-09铁路映射必要核对：三源码入口1500源码全图0诊断。原服务内存场景经实收／拆合、创建请车、内部计划、登记原提报及两批真实`allocation`方法；首批60吨时供给未完整，补齐40吨后为一个班期事实、确认100／占用100／待确认0。旧版同请车冲突实测复现，缺原批复收据和当前成员撤权拒绝，读取没有写入。已批复但未执行的原结案仍为unresolved，原计划需求100，历史样本0并明确缺失，未补四期零值。早期签约合同、40吨实收、自营接受及仓储是明确历史／内存夹具；不是实际95306、SQL、HTTP、Guard或页面验收。

2026-12-09模块必要验证：准确固定父、原46件前置及模块母源／后继组合，公开模块与后台13入口、2781源码全图0诊断；服务端12入口1557源码全图0诊断，72份声明均在内存核通过，没有落盘编译物。纯入口48路由／134处schema沿正式Core转换通过、原声明对象及参数保持，未加载服务或仓储。原八服务工厂与普通容量handler核确认100／占用0／剩余100，当前权限撤回和客户误用拒绝；11项未映射预订保留原引用、未知供给及修订摘要，铁路方式和窗口边界已核。仓储、历史和权限来源是明确内存夹具；真实SQL、Root/Guard、Nest运行、页面和完整Task仍未验。根尚未登记本模块，原MM17门槛没有据此改写。

## 调度候选与真实采用

- [contracts.ts](contracts.ts)保存闭合请求、原来源修订、硬约束、候选、成本状态、选择和原采用结果；[observe.ts](observe.ts)只读原仓储，覆盖旧单和唯一项目货物链。
- [service.ts](service.ts)的`MultimodalOptimizationService(execution, dependencies, clock?)`提供`preview/save/page/get/select/discard/assignment/recordResult`，同事务入口为`prepareAssignmentIn(context, enterpriseId, runId)`、`assertReadIn(context, run)`和`assertReceipt(context, receipt)`。
- [ports.ts](ports.ts)要求`OptimizationStore = WaybillsStore & { optimization: OptimizationRepository }`、`OptimizationAccess = WaybillsAccess & { optimizationPermissions }`，`run`沿原`ExecutionRequest`扩展本模块权限；`dependencies.waybills`复用原服务`workflow/resources/assertReadIn`。可选`costs.readIn(context, waybill, trip)`必须返回当前准确成本、来源版本与依据；缺失明确`not_connected`。只有本方完整外部采购委托可直接提供原采购成本，受托企业收入不能冒作其成本。
- [mysql.ts](mysql.ts)的`MysqlOptimizationRepository(tx, tenantId, writable, { enterprise, audit })`保存方案和准确历史版本。唯一操作表追加`optimization_result`；中心按此列分派`decodeOptimizationReceipt`，再以`assertReceipt`当前复权，审计消费`optimizationAuditProjection`。跨模块原操作号冲突返回`operation_conflict`。
- [http.ts](http.ts)导出`MULTIMODAL_OPTIMIZATION_HTTP`与`createOptimizationHandlers(service)`的8条原受控路由；[后台入口](../../admin/optimization/index.tsx)的`optimizationPages()`提供4页。中心负责原权限联合、仓储/服务、收据、HTTP、菜单和包出口。

调度、线路观察与排序、计划关联、ETA和预测继续共用[全域操作号索引](../operation-index.ts)，沿既有结果表保存。政策及接管改用各自独立结果表，索引仅保存原操作身份和企业快照；历史legacy政策仍回读`optimization_result`并核原索引，缺原结果或跨域占号不会降为absent。新政策保存先核原写权、真实企业、实际业务结果和全域占号，再在同一Native登记`carrier_policy`或`carrier_policy_intervention`、独立收据及审计。唯一冲突不覆盖、不换号；没有新增业务操作账。中心尚须登记两种存储类型、独立结果表迁移和统一原收据分派。

2026-12-09必要核对：八仓储及11份平台声明入口使用正式源码出口映射，1532源码、全图0诊断、noEmit。原索引函数内存冒烟通过legacy保存与只读元数据、错办理人拒绝、旧索引缺收据拒绝、独立领域占号、唯一冲突不覆盖、无键仍absent及错企业写前拒绝。另逐文件核清保存顺序和窄差异，原业务保存、结果列及审计保持。该冒烟只执行原索引函数；Prisma仓储、实际SQL、HTTP／Guard和页面未验，未新增测试脚本、临时目录或服务，不能据此判MM17完成。

候选最多读取本企业200个待发趟次，超过时标明范围有限。资格、节点版本、时间窗、原货物可领用量、容量与安全不满足时保留拒绝原因；缺成本、特殊货物许可或准确装载尺寸时保持待核，不参与有效候选排名。保存、选择和准备派单均重新计算原事实摘要，任何来源变化拒绝沿旧方案继续。

选择没有运输副作用。[普通派单消费者](../../admin/optimization/assignment.tsx)使用原MM07 DTO、接口、操作恢复和当前权限，真实占货/占容量仍由原服务完成。`recordResult`读取原MM07派单收据及其准确运单、容量和货物预留历史，核本方案、租户、合同、计划、承运方及数量后才标为`adopted`。当前对象继续流转不会以当前版本替代采用时历史。暂停企业可撤回建议、关联已有事实，但不能准备或选择新派单；监管身份不可经营写。

## 有限政策与原动作参加者

[policy-contracts.ts](policy-contracts.ts)保存政策有限范围、有效期/时区、价税优惠原版本、责任岗位人员、Core/TMS主办、通知与接管条件、逐动作及业务累计额度、连续周期。`MultimodalCarrierPolicyService`的普通入口为`page/get/save/preview/simulate/submit/activate/stop/reconcile/acknowledge`；启用与恢复只由原有权人办理，不作为模型工具。

[policy-ports.ts](policy-ports.ts)的`PolicyStore = WaybillsStore & { carrierPolicies }`、`PolicyAccess = WaybillsAccess & { policyPermissions }`沿原执行器。权限为`optimization:policy-read/policy-manage/policy-approve/policy-pause`，仍核当前成员、岗位和dataScope；监管身份不能经营写。`reconcileIn`对终态只读，对未决结果更新必须另具当前管理写权。

中心需提供三个真实参加者：`sources.assertReadIn/observeIn`按原事件和准确对象修订读取；`authority.assertGrantIn/delegationIn/assertExecutorIn`核当前可授范围、正式企业委托和唯一执行方；`actions.core/tms.executeIn/readResultIn`调用原动作及回读。缺任一必要通路不能启用，不将TMS主办回退本地。精确签名以该文件为准。常规自动化使用`attemptIn(context, enterpriseId, locator, originalExecutionIdentity)`；成功仍只调用原`executeIn`，未知结果仍只由`reconcileIn(context, enterpriseId, intentKey)`核原结果。全部使用中心供给的同一原事务store/access，没有自动执行HTTP。`delegationIn`必须只读复验，不在预检领取意图或提交业务。

[policy-service.ts](policy-service.ts)在启用时重核原命中/拒绝样本、责任岗位和正式委托。政策变更另出未启用版本；同业务报价到接单的业务总量不重复扣，逐动作累计独立。pending/unknown跨周期继续占额，不能改旧周期清零；同意图/操作唯一，跨政策未决也阻止重复。原动作已记录只回读；unknown可按批准条件暂停新动作，查无行、超时不等于未执行。历史样本和占额明细逐原对象复权，失权返回明确`detailsAccess`且明细为null。

[policy-mysql.ts](policy-mysql.ts)的`MysqlCarrierPolicyRepository(tx, tenantId, writable, { enterprise, audit, auditUsage, auditIntervention })`保存政策、准确版本、模拟、累计占额及接管依据；政策和接管结果分别落`multimodal_carrier_policy_results`及`multimodal_carrier_policy_intervention_results`，全域索引只提供原身份定位。仓储读取按索引类型核对应的独立结果；历史legacy结果复用旧解码器和操作索引校验。中心当前[receipts.ts](receipts.ts)仍按旧`optimization_result`闭合联合分派，故新结果须接入根同Native仓储及统一原号读取后才能开放；每次恢复仍由各政策服务`assertReceipt`复权，接管收据使用`policyInterventionAuditProjection`。原政策收据的`policyId`保持必填，接管使用独立闭合`PolicyInterventionReceipt`，不让旧办理方吞空。

[policy-http.ts](policy-http.ts)导出`MULTIMODAL_CARRIER_POLICY_HTTP/createCarrierPolicyHandlers`的12条受控路由；[policy-intervention-http.ts](policy-intervention-http.ts)另导出`MULTIMODAL_POLICY_INTERVENTION_HTTP/createPolicyInterventionHandlers(policies.interventions)`的3条路由。[普通政策页面](../../admin/optimization/policies.tsx)由`carrierPolicyPages()`贡献7页，沿原公共UI/HTTP/缓存。中心负责权限、仓储/服务、收据、HTTP和菜单装配。

### 原结果核对与接管

`reconcile`、`acknowledge`均为`POST /enterprises/:enterpriseId/carrier-policies/:id/reconcile-usage|acknowledge-usage`，输入`PolicyUsageCommand`包含本次操作号、政策与原占额预期修订、原业务操作号和依据。接管只由原政策指定的当前有权人员确认，不能代替原动作结果；核对只调用原主办`readResultIn`，不会再执行报价或派单。当前管理写权、对象读取权、监管写禁令仍复核。政策暂停/撤销不释放unknown；取得可信原结果后更新占额并关闭接管责任。政策收据可带`usage`准确引用，仓储`usageVersion(id, revision)`与当前对象复权共同核历史收据，不拿后来的结果替换旧核对事实。

[policy-interventions.ts](policy-interventions.ts)及[同事务仓储](policy-intervention-mysql.ts)保存未提交动作的拒因、政策版本、原字段差异、指定责任和接管确认。`attemptIn`返回`{ status: "executed", usage }`或`{ status: "manual_required", intervention, receipt }`；后者已经写原拒绝收据，原动作未提交、未新增占额。中心MM24把它映射为原自动化失败/待人工的引用（例如`failed`、`code: policy_requires_manual`、原操作reference），不能标成业务成功或创建可重试的新动作。原执行状态继续由唯一Automation维护；本模块不新增worker、队列或执行状态账。

范围、额度、来源、安全和撤权有实际拒因时按原责任/升级规则分派；同最高优先级命中的政策共同留下依据，不任取执行方。冲突沿既有`scope_changed`接管/暂停配置；撤权始终暂停旧政策，其他拒因按已批准的`pauseOn`暂停。责任人失效保留当时事实且不允许失权人确认，须有权人另修责任配置。没有任何适用原政策时不伪造接管人。原来源/原意图与原操作分别唯一；已经转人工的同一意图不能换操作键再次自动执行。接管确认不修改旧成功事实，也不授予新业务权；后续仍走原正式业务及新的真实意图。

接管列表逐原对象复权后分页与计数；历史来源失权不泄露旧快照。当前来源未接时保持不可读，不将空列表冒充无事项。普通页只确认责任和打开已登记政策页，提供原拒因与字段差异；接管消息投递及唯一意图与人工业务的衔接仍由中心消费原收据、参加原MM20/MM24处理。

## 来源与待接边界

### 运力预测、处置与结案

[forecast-sources.ts](forecast-sources.ts)的`createCapacityForecastSources({ orders, plans, waybills })`复用原三个领域服务的当前权威；[forecast-source-mysql.ts](forecast-source-mysql.ts)的`MysqlForecastOriginalRepository(tx, tenantId)`在同一原SQL事务读取合同、普通/项目计划、委托和运单的截止版本。中心在原store增加`forecastOriginals`及`capacityForecasts: MysqlCapacityForecastRepository(tx, tenantId, writable, { enterprise, audit })`，服务用`MultimodalCapacityForecastService(execution, optimization, sources, clock?)`，不另开连接或复制业务账。

需求按本企业已确认段任务量统计：项目只取本合同绑定货流，自营扣已接受外委，受托只计本方已接受份额。历史按各周期结束时的原版本，企业登记前、扫描截断或计量缺失不能作为零。相同节点的不同版本按身份归组，原版本仍保留。已发运从截止运单读取，待执行单列；预测仍按全桶总任务与总供给比较。吨/千克仅准确换算，超过原精度保持未知，不猜箱数或体积。

供给取原已发布确认班期份额及已排公路趟次；班期关联趟次不再贡献第二份能力，挂车与牵引车不相加，共享同趟不重复计。当前草稿换方式不隐藏原发布班期；关联趟次仍用旧班期/时间时标待核。实体窗口重叠、安全缺项、同源计量冲突、原未知订舱或无法映射的占用不补零。四期80/100/120/100、已确认110、供给90得到基准100、预计110、缺口20，占用30另列、剩余60，待确认订舱另列而不再次扣缺口。

[forecast-service.ts](forecast-service.ts)提供观察、复验保存、逐对象复权分页、处置及解除。同窗口后续保存观察必须重新核来源摘要；原完整四期退化为缺样本不能解除。原操作号重读准确历史收据，不新建预测；结果与审计仍落唯一`optimization_result`。中心按`decodeOptimizationOperationReceipt`分派预测，并调用`forecasts.assertReceipt`及`forecastAuditProjection`。

过窗后走[forecast-outcome.ts](forecast-outcome.ts)的原履约核对：既有及同窗后补任务都须完成或取消，原趟次须完成/取消，班期须有原完成趟次或撤回/取消依据，原占用全部释放，未决订舱仍阻止结案。`previewClosure`只读，`close`在提交前重核摘要，保留原预警、履约依据和结案说明。时间流逝、资料消失或人工说明均不充当完成。历史预测来源不完整时仍不能用已知部分结案。

[forecast-http.ts](forecast-http.ts)贡献8条受控路由，普通[capacityForecastPages()](../../admin/optimization/forecasts.tsx)提供企业目录、列表、新观察、同窗后续观察和详情5页；详情包含处置、同窗解除和过窗结案。页面沿公共组件、表单和原操作恢复；只传查询范围/来源摘要，不传需求或能力总额。中心仍须接权限、store、服务、HTTP/OpenAPI、菜单和包出口，本目录未改中心入口。

[forecast-schema.sql](forecast-schema.sql)为2表未编号草稿，依赖本目录`schema.sql`的原操作列；SHA-256为`a6241df7cb2cd55ec4bc1ba6f05e810927f604f6a66fe8a565fe09052a0d0b07`，未执行。预测22文件集合按相对路径字典序依次哈希`路径+换行+文件字节`，SHA-256为`6eb3728bbb2f888ae93e0fa850002da398e4a9ddfce19bd6765126caaedbc96c`；集合为src/admin optimization下文件名以`forecast`开头的文件。

2026-12-06必要验证：现有后台tsconfig的本模块2入口加公共声明、内存noEmit为0诊断（2244源码）；8路由/23处schema通过原`coreOpenApiSchema`描述。短内存冒烟调用真实预测来源/服务、原Orders/Plans/Waybills授权服务：保存→原号重读→处置→来源变化拒绝→增补确认供给→新观察→解除，收据失败回滚、失权对象在分页计数前过滤、成员撤权拒读均通过。110吨发运40后待执行70；过窗与unknown订舱拒绝结案，真实任务完成/占用释放后结案与原号重读通过，共3份预测、6份原收据、21次执行回调。仓储、数据和事务回滚为内存fixture，不证明SQL/Guard/真实业务数据或实页验收；没有创建测试文件、临时目录或服务。

仍需中心装配、正式迁移和真实宿主核验。当前完整性仅指本Core登记的来源范围；已经开始的实体任务仍沿原安全服务，缺历史安全依据时保持待核，不倒推过去资格。以上证据不代表MM17或整Core已通过原验收。

[schema.sql](schema.sql)是未编号后继草稿，不参与正式迁移读取，未执行。当前SHA-256：`b56f38565a1cfca37b66553bf14bb0432a113898edbc54b7290b26cc28ab6a72`。两张业务表保存方案和版本，采用操作号按租户唯一关联原操作表，不建第二份操作收据。

[rules.ts](rules.ts)的`connectedEta`明确节点作业、缓冲、截单与下一可赶班期；`fourPeriodForecast`保留四个连续同长周期、缺样本和`max(已确认需求, 历史基线)`口径。整程ETA、路径组合、预测、原计划关联及企业排序配置已有本模块来源与普通入口；中心装配和真实核验仍待完成，不能据局部计算通过称MM17交付。

[policy-schema.sql](policy-schema.sql)是依赖前述草稿的7表政策后继，SHA-256为`f571283b29904b170ffc6db4802a0073fb5ce95548dc18183d3fae1ea52dd16c`。两份均未编号/执行，由PM按原链定序；政策额度和接管业务版本不是第二本操作收据账。

必要验证：原配置4根入口内存noEmit为0诊断；18路由/51处schema经原转换描述，检查时正式SQL链加两草稿为111表。短内存冒烟真实调用本服务及原MM07分配，经过调度保存/恢复/选择/准备/来源变化拒绝/撤回，以及政策保存→模拟→提交→人工启用→原MM07派单→暂停→原号回读。实际MM07分配仅1次，原预留100，12份原收据/22次执行回调；跨周期unknown占额、同源报价转接单不双计通过。建议未改数量/容量。授权和样本来源是内存fixture，不证明正式企业委托或自动化已接通。未连接数据库，不代表持久化、Guard、实际页面或整Core验收。

本次接管组必要检查：4根入口noEmit为0诊断，新接管合同/HTTP/服务/仓储/联合收据的5份内存声明为0诊断；23路由/65处schema经原OpenAPI描述，检查时原SQL链加本模块两草稿为119表，未执行SQL。定向服务冒烟保留100吨unknown，指定人接管、真实原结果核对、收据写失败整体回滚和历史修订恢复通过；3份接管事项覆盖金额范围不符、同优先级冲突、撤权，2份撤权政策被暂停。拒绝不新增占额，23次执行回调中原业务调用仍只有1次；已占额/已执行意图不能换键记录为新的未提交事项，源权撤销在分页总数前过滤。权威、主办结果与事务回滚是内存fixture，不能替代真实SQL/宿主验收。临时fixture最初共享批准对象导致冲突用例失败，隔离原fixture引用后通过，未放宽生产断言。

未完包括预测与计划采用的中心装配和真实核验、正式政策来源/企业委托/唯一意图/原动作装配，接管原消息与普通人工业务的中心衔接、真实宿主/页面及原验收。运输工具贡献见[ai/transport](../../ai/transport/README.md)。未新增测试脚本、服务或落盘临时产物，不以静态或内存执行替代原验收。

### 生效计划的整程ETA

[服务工厂](eta-services.ts)在根的 Orders、TransportPlans、Waybills 初始化后复用同一实例和执行器。[原授权参加者](authority.ts)检查当前主体、企业成员、岗位、运输权限和数据范围。ETA只需要原运输仓储及自己的观察仓储，不依赖其他优化功能的存储或执行能力。

[来源准备](eta-prepare.ts)只列已确认合同、已确认计划和准确节点版本的已发布线路段。[观察算法](eta-observe.ts)按原货物流逐批衔接：拆批分别计算，合批等待最晚前序；全批原运单数量与实际发到一致才算实际到达。未发段按真实或当前预计到达、作业时间、缓冲、截单及下一可赶班期推进。缺来源、部分分派、不可见上游和未确认运输条件保留待核，不补造位置或成功。

合同承诺、计划到达上限、最新预计和实际到达各自保留；保存不会修改已接受合同、分派、订舱或容量，不计为真实采用。[历史读取](eta-source.ts)核原不可变版本和当前权利；后续普通修订不单独使历史失效，当前成员或来源读取权撤销仍阻止返回。

[服务](eta-service.ts)的 prepare/preview 读取来源，save 在同一事务重新观察并校验来源摘要。[MySQL仓储](eta-mysql.ts)保存不可变观察，[独立收据](eta-operations.ts)以 plan_eta 登记全域唯一原号、真实企业快照、办理人及请求指纹，跟原审计共同提交。重放返回原结果，来源变化、占号或审计失败必须回滚；响应不明只核对原操作，不能自动换号重做。

[五条HTTP](eta-http.ts)与[薄控制器](eta-nest.ts)接原 Auth/Guard/ALS。保存未知结果通过原 operations 接口回读，同一个根服务再次核验当前合同和全部来源。[页面](../../admin/optimization/eta-pages.tsx)复用公共UI、会话、原合同选择器和操作恢复，按合同与计划隔离未决操作；班期、趟次和合同导航仅使用已登记页面。

结构由[正式057迁移](../../migrations/057-plan-eta.sql)提供，摘要在根清单登记；[schema说明](eta-schema.sql)保留同字节建表内容。数据版本0.1.56须经正式数据准入观察，源码登记不执行迁移。


### 原合同范围的替代线路组合

[route-service.ts](route-service.ts)的`MultimodalRouteSearchService(execution, optimization, { orders, waybills, costs? }, clock?)`提供preview/save/get/page及原收据复权。中心store增加`routeSearches: MysqlRouteSearchRepository(tx, tenantId, writable, { enterprise, audit })`；[route-http.ts](route-http.ts)贡献4路由，中心联合收据以`routeSearchId`分派`assertReceipt`和`routeSearchAuditProjection`。普通[routeSearchPages()](../../admin/optimization/route-pages.tsx)贡献企业、列表、新观察、历史详情4页；表单沿原合同目录，结果有路径对比、选中路径逐段依据、拒绝原因和原业务导航。未修改中心、冻结运输文件或财务域。

[route-sources.ts](route-sources.ts)只读本企业原合同、原发布线路/班期及已排趟次。项目按原`orders.projects.contractScopeIn`核合同服务边界，分段合同不能搜索整个项目并冒充全程承诺。货量取本合同`allocations`，重量体积按原量精确比例换算，不把全部需求量当成本合同量；不能准确表达的计量保持未知。企业服务销售规则不会冒充采购成本。

[route-observe.ts](route-observe.ts)按节点版本生成无环路径和时刻组合，逐段加入作业/缓冲再赶截单。最多12段（由请求明确），100候选、5000次展开、每段10个发运选择；任何来源/数量截断均返回limited，不自称全局最优。起讫版本不连通、重量体积超限、时间超合同或客户承诺、安全停用及有效占用超容量的分支排除并保留原因。未实配趟次的公路登记时长/下一班期、特殊货物缺依据、多车皮未分配、箱型未核均待核。

[route-leg.ts](route-leg.ts)调用原`waybills.resources.checkTripIn`、资格与`assessResourceSafetyIn`，按真实资源和班期维度核扣占用后的容量，不创建预留。`costs.readIn(context, order, legs)`须由原费用参加者返回完整本路径采购成本、版本及依据；未接保持not_connected，不能使用客户端金额。当前来源齐备且成本已知的候选才参加最早到达、最低已知成本、最少中转和权重排名。[route-ranking.ts](route-ranking.ts)以原金额精确比较；权重合计100，分数按同一合法集合中严格更优的数量计算（并列同分、越低越优），不重算费用。权重与选用的企业配置版本一起保存于观察，详见下节默认配置。

不可变保存会重新核来源和条件，保存/原号恢复不形成采用或实际调度。观察保留原销售报价计费额（单独标识）、客户承诺和原服务线路，未将销售价当采购价或已核合同实收。候选与原计划衔接见下节；已发运输、已接受委托及货物位置不能由本模块直接改写。

[route-schema.sql](route-schema.sql)为1表未编号草稿，SHA-256 `2073bbcd27c34e0f53043d28e41fe43942250dc5844d89027e2837a544648e47`，未执行。2026-12-06必要检查：4路由/11处schema经原OpenAPI转换，本模块2入口及公共声明映射当前正式文件源码出口后2303源文件0诊断。13个route前缀文件集合SHA-256 `f55370e6c998de9abc3f44e8a813bfdd76a55734ca700de9c2556595125d6ed3`，按src/admin optimization相对路径字典序哈希`路径+换行+文件字节`。

短内存冒烟经过真实RouteSearch、Optimization、Orders/Waybills及安全规则：直达/三段路径、时刻衔接、50吨限制排除100吨、未知成本不排名、最低成本/最少中转/权重排序、失权拒读通过；另以原车皮/班期/检查/资质fixture和费用参加者fixture形成eligible路径，10秒后保存/原号回读、收据失败回滚通过，150吨容量新增60吨占用后100吨候选被排除且旧摘要拒保存，失权分页总数为0。1份观察、1份原收据；成本参加者及仓储事务为内存fixture，未接真实费用源或SQL/HTTP/实页。首个保存fixture恰好跨过截单，按预期拒绝；延长fixture真实截单后核普通保存，没有放宽生产判断。未新增测试脚本、临时目录或后台服务。

### 候选到原计划及实际采用

[route-plan-service.ts](route-plan-service.ts)的`MultimodalRoutePlanService(execution, routeSearch, { plans, events? }, clock?)`提供prepare/link/list/get/adopt及assertReceipt。准备沿[route-plan-prepare.ts](route-plan-prepare.ts)重核原候选摘要、合法状态和未来时刻，再生成原`SaveTransportPlan`或`SaveProjectPlan`输入；没有第二个计划保存、确认或货物执行器。普通合同沿原合同份额生成逐段货流，共同计划保留原批次来源、合同绑定及未选择段。客户已定项目段、节点或方式改变时拒绝，须先完成原客户项目/合同变更；原计划服务仍核唯一后继、执行保留及逐企业确认，不以优化权限代替计划权限。

普通[route-plan.tsx](../../admin/optimization/route-plan.tsx)先调用原计划HTTP保存草稿，再关联本人原保存收据。两步各自使用原操作恢复；关联失败不删除原草稿、不自动换号重存。重新进入时按准确草稿内容和原plans收据找回同一保存结果，不能覆盖不同或已编辑草稿。只有实际完整确认且段、批次、绑定和合同版本均等于所选草稿，才可关联采用；项目单方确认仍是草稿，不计采用。相同运输安排不新计，同一原计划只能关联一个候选，重复原操作只读原收据。未实际派单或发运的计划采用不冒充运输完成。

中心接点：store增加`routePlans: MysqlRoutePlanRepository(tx, tenantId, writable, { enterprise, audit })`，沿[route-plan-mysql.ts](route-plan-mysql.ts)读取原plans_result、保存关联及不可变采用版本。原optimization_result联合已识别`routePlanId`；当前复权分派`routePlans.assertReceipt`，审计调用`routePlanAuditProjection`。`events.appendIn`必须接原MM20同事务事件，类型为`route_plan_adopted`、带准确企业、操作号和link，occurredAt取原计划confirmedAt；缺件或事件失败不提交采用。统计消费者仅数此真实采用，按tenant/planKind/planId去重，不数观察、草稿或关联请求。

[route-plan-http.ts](route-plan-http.ts)增加5条HTTP（prepare/link/list/get/adopt）。`routeSearchPages()`由4页扩为6页，原观察详情可选已核候选、查看关联，增加原计划准备和采用详情；确认仍导航原普通/项目工作台。本模块没有改中心注册。[route-plan-schema.sql](route-plan-schema.sql)是依赖线路观察的2表未编号草稿，唯一原计划索引阻止跨观察重复计数，未执行。

2026-12-06必要验证：优化源码/admin及运输工具入口内存noEmit为2383源文件0诊断，新增5路由/13处schema经原OpenAPI转换。普通合同内存冒烟实际调用原Plans.save/confirm：固定候选→原草稿→刷新恢复→关联→正式确认→唯一采用，共1关联、1采用事件、5原操作；关联收据失败与采用事件失败均回滚，同号回读、确认前拒绝和撤权通过。项目冒烟实际调用原Orders.projects.contractScopeIn及Projects.plans.save/confirm：100吨、两真实合同保留下段/绑定/前序来源，单方确认拒绝采用，双方完成后产生1次采用；协调权撤销后拒绝重新准备。仓储、费用、事件参加者和事务是内存fixture，未执行SQL、真实HTTP或浏览器。

剩余依赖：中心注册服务/权限/收据/原MM20事件与普通页面，正式迁移、真实费用源及统计消费；跨客户项目边界的改线仍须原变更流程。本模块没有取得冻结计划文件写权或运行环境许可，不声称MM17或整Core验收完成。没有新增测试脚本、临时目录或后台进程。

### 企业线路排序默认配置

[route-preference-service.ts](route-preference-service.ts)的`MultimodalRoutePreferenceService(execution, optimization, policies, clock?)`复用原`policies.authorizeIn`的政策管理权限、当前企业成员岗位与范围，保存明确排序、到达/成本/中转权重、最大段数及缓冲分钟。未配置明确返回not_configured；不预填企业权重，不赋予自动经营授权。权重排序须合计100，其他排序不携带权重。配置保存使用expectedRevision，原操作恢复和审计失败回滚保持原规则。

中心store增加`routePreferences: MysqlRoutePreferenceRepository(tx, tenantId, writable, { enterprise, audit })`；优化只读store可提供其get/version。查询可显式引用`preference:{id,revision}`，服务核当前版本和完整条件一致；配置变化后旧条件不能再观察、保存或准备计划。既有不可变观察继续读准确历史配置，不使用当前默认值替代。未引用配置的历史及本次自定义查询保持原合同。配置缺接件时带版本的请求拒绝。

[route-preference-http.ts](route-preference-http.ts)贡献2条HTTP。联合原optimization_result已识别routePreferenceId，中心分派`preferences.assertReceipt`与`routePreferenceAuditProjection`。[route-preferences.tsx](../../admin/optimization/route-preferences.tsx)提供普通配置页；`routeSearchPages()`现为7页，线路观察页显式选择企业已确认配置或本次设置，历史详情显示实际配置版本。[route-preference-schema.sql](route-preference-schema.sql)为当前索引和历史版本2表未编号草稿，未执行。

2026-12-06必要检查：本模块/后台/运输工具入口2391源文件0诊断；2路由/5处schema经原OpenAPI转换。短内存冒烟调用真实Preference、Policy授权和RouteSearch服务：未配置→政策权限确认→同号回读→带版本观察保存→配置更新，旧观察仍可读原版本、新保存拒绝旧配置；条件与配置不符、权重不合100、撤权均拒绝，收据失败保持原配置修订。2配置版本、1观察、3原操作；首次短命令因fixture重名及同步异常断言写法失败，修正内存fixture后通过，生产规则未放宽。仓储为内存fixture，SQL/真实HTTP/页面未验，没有创建测试脚本或临时环境。

### 资源时段容量与安全查询

[capacity-service.ts](capacity-service.ts)的`MultimodalCapacityObservationService(execution, optimization, clock?)`复用原优化／运单读取权、当前企业成员和原监管范围，按已发布资源或班期版本、方式、时间窗及单位返回确认容量、有效占用、账面剩余和安全限制。只读原`transportResources`、`resourceSafety`及`waybills.capacities`，不新增容量账、预留或观察表。占用沿MM07的`overlaps`：未释放的实际占用与原预订不会因时段过去自动消失；单位缺失、来源未确认、安全资料不全时保留`needs_review`及未知可用量。实体趟次占用单列，共载仍需查询原趟次，不能把剩余货载当作空闲实体。

[capacity-http.ts](capacity-http.ts)提供1条只读POST及同源schema；[capacityObservationPages()](../../admin/optimization/capacity.tsx)提供企业选择和资源时段查询2页，沿公共请求、表单及原资源／安全规则选择器。中心须装配服务、HTTP、页面和原权限；本模块不修改根索引、宿主或正式迁移。T07的可选消费方式见[运输工具说明](../../ai/transport/README.md#t07资源时段观察)。实际派单仍重核原合同、货物、全部容量维度和同事务当前安全条件，查询结果不形成承诺。

2026-12-06必要验证：优化源码／后台／运输工具入口2396源文件0诊断，1路由3处schema经原OpenAPI转换。短内存冒烟调用真实CapacityObservation、Optimization授权、Waybills成员／资质检查及安全规则：确认100、实际占用30、未释放预订20，剩余50；普通过期预留和已释放记录不重复扣量；缺确认量返回未知，未恢复安全停用仍阻断，撤销成员拒读。另核T07默认不开放扩展、明确装配后的只读结果／具名入口、Task撤权和客户拒绝。仓储、Task权威和成果释放为fixture，5次只读执行、1次成果释放、0业务写；未验真实Task、SQL、HTTP或浏览器。无新增测试脚本、临时文件或后台进程。

## T47原有限政策的批准暂停

[政策服务](policy-service.ts)提供preparePause／observePause及同事务入口，继续调用原stop(..., revoke=false)。准备核当前本方政策读取／暂停权和已启用版本，原定义、批准与额度范围保留；既有指纹表达式仅提取为policyOperationFingerprint，字段顺序和结果不变。暂停只减权，不恢复、不撤销已成交业务，不把pending／unknown当作未提交或释放额度。

[暂停观察合同](policy-contracts.ts)按原政策修订上界列未决占额，完整计数来自原仓储，每次观察记录时点及当前政策状态。业务读取权威缺失或撤回时pending为null，明确not_connected／restricted；可读时最多列50项并保留总数与truncated。原操作、金额、数量与责任仍留原占额，没有另建执行账。

[运输T47参加者](../ai/transport/policy-pause.ts)通过原C05、Task及同一登记Native重核政策后调用stop一次，原政策／审计／收据和批准消费共同提交。批准预览保留当时观察，执行及恢复返回当前观察；等待期间新增在途不是授予范围变化，仍允许停止同一原版本，新增占额继续待核。缺匹配批准消费的既有暂停号不得补认，unknown只读原号。

必要完整noEmit为2015源码、0诊断，四份声明只在内存生成。原Core/C05通过可读在途、缺源TMS主办、读取受限、等待新增pending、收据／批准证明回滚、当前权限／成员／Task／政策修订和零写入恢复；暂停后原候选为空，原业务和占額历史未变。运行846份真实源码。原启用／批准、占额、企业身份和Native／Task为明确内存快照，业务读取调用原orders.getIn的企业模式；没有伪造自动执行、重新授权或TMS结果。

当前policy-mysql.ts仍是未冻结的宽结果列草稿，不是本组固定前置；中心须提供符合现行独立收据规则的carrierPolicies同Native仓储、普通入口与真实原业务读取权威，再接Task／发布／资产。真实SQL、HTTP／Guard、页面、完整Runner及自动／TMS动作未验。本组保留PM的ETA、optimization/ports.ts／service.ts及所有其他WIP，不以此宣布MM17／MM22完成。
