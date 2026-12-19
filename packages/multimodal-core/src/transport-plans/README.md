# 运输计划、货物位置与分段委托

整票交付按[共同计划](../../admin/transport-plans/project.tsx)的项目账逐货物行呈现。首接不含跨合同转入，隔离、预留是已有位置的限制；运单到达不等于交付，已处置的退损不算全量交付。项目与货物账读权或版本不一致时先重读，合同范围只看本方可见位置。

[全程分批方案](../../admin/transport-plans/project-distribution.tsx)按首版原合同、段和货物行比对满载优先与均衡分批。可手填单批上限，或从本企业同节点版本、同方式、同时窗的已排趟次取一项同单位确认量减已占用量。单一资源余量不代表整趟可用量，不折算箱与标箱，不推断足够的车次。实际配载重新核对资源、时窗和资格。

[分配规则](project-allocation.ts)逐合同核原段数量，保留相邻段的前序分配，混装时只分离所选货物行。首发量只算一次。合同页助手引用只带本企业合同的展示摘要；确定性方案不表示模型已执行，明确保存才进入原手工或 T11 草稿流程。

[共同计划编辑](../../admin/transport-plans/project-editor.tsx)可对首版未执行的单货物流向按批数、单批上限或指定数列分批，或合并同一合同、同段、同货物行和单位的批次。拆分按相邻来源的原次序分配，合并时按来源批次汇合；不改变相邻运输段的合同和货量。件、箱、车保持整数。操作仅写入未保存的草稿表单，手工和运输助手使用同一份计划输入，签约、各方确认、占用与实装仍是独立动作。

[项目调度](../../admin/transport-plans/project.tsx)按本企业合同、计划版本及流向核对运单和趟次。每次只查选定合同的一页，未匹配本版的原单回合同核对。计划量、单张实配、实际发运到达和最终签收分别读取，跨段不累计为交付。按批次制单进入原执行任务复核，预选本批货物行，不代填实际装运量或提交。

项目结单只按需读取当前企业有权查看的销售合同，每页至多三份原报告。履约、单证、财务结清和票据分列。多直接合同不展示相邻企业账款，不相互抵扣。未读到报告或只看到部分合同时不推算整票已结。

本模块承担MM06。入口为[service.ts](service.ts)，[plans.ts](plans.ts)管理计划版本及单证草稿，[cargo.ts](cargo.ts)管理合同余量、真实首接、同节点拆合、出库预留和隔离，[commissions.ts](commissions.ts)管理自营与双边外委。[postgres.ts](postgres.ts)参加原SQL事务，业务修订保存到当前索引和不可变历史，原收据仍只写`multimodal_operations`。[HTTP定义](http.ts)和[后台工作台](../../admin/transport-plans/index.tsx)是直接消费者。

## 业务边界

- 运输主合同直接消费MM05原订单、接受报价、当前客户与真实签署／收款门槛。企业不是租户；独立服务不生成运输计划。修改客户地点或交货承诺须先完成原合同变更，不能用计划编辑覆盖。
- 计划有连续版本、稳定段和有向批次流。每个下游批次保存来自前序批次的逐货物行数量，前序转出与下游转入分别守恒。100吨公铁公可表达5个20吨首发批次、1个100吨铁路批次、40／30／30吨末端批次，仍是一个100吨合同、三个段；计划本身不创建9张运单。不同货物行和单位不直接相加，路径不能成环，时间与节点版本须衔接。
- 保存草稿不占资源或实物。确认计划要求原合同生效、当前节点及经营资格，并参加原业务事件。替换已有计划须MM07真实执行观察；已执行段、已发委托、预留和其来源批次不可覆盖。缺观察不假定未执行。
- 首接用真实计量凭证保存不可变移动，受合同尚未首接余量限制；旧合同从[原订单有效义务](../orders/contract-obligations.ts)核调整后的限量，不拿未覆盖的原签约量继续超接。重量单位须匹配原净重，毛皮净重独立于合同申报和计费快照。同一计量来源／凭证／货物行不能重复首接。同节点拆合保留逐来源数量，不改变累计首接。
- 货物位置互斥：节点、运单保管、交付、退回、损失。当前已实现首接与节点拆合写入；MM07/08/09的装载、发运、到达、双边交接、逆向及确认损失仍须由后续真实参与者接入，不能由通用移动HTTP伪造。节点可用量等于实存减有效预留减冻结；冻结前须显式解除重叠计划预留，已转运单部分必须经原运单处置。
- 账投影分别显示有效合同义务、首接、未接、在库、保管、净交付、退回及损失。未调整的合同100吨只实收50吨时仍有50吨未接；原签约100吨、实收40吨且正式减至50吨后只剩10吨未接。原位置和移动不因合同减量改变。`quantitySettled`只表示数量位置是否已处置，不能充当整单履约、异常或财务完成。
- 自营段不建立对自己的采购应付。外委引用MM02原合作方和真实企业关联，采购价格沿MM16 `calculateIn`。发出后由受托企业独立接受／拒绝／建议变更。平台内不允许整单方代接受；未入驻方必须登记真实外部签署人与时间，保持`not_connected`，不伪造平台双签。取消已接受委托先核原运单执行／预留，再取得相应双方确认。
- 受托列表与详情只投影本份双边服务、数量、约定价格、时限和责任，不暴露客户报价、其他段利润或采购规则内部配置；取消后保留合法历史读权，不继续授予新执行权。MM07仍需在每次执行时重新核原委托状态。
- 联运单证只形成草稿，关联已确认计划和实际首接证据。尚未收货时实收列表为空，不能用合同总量冒充已收；正式签发和原始承运单证关联留后续履约接续。

<a id="accepted-commission-waybill-entry"></a>

## 已接受委托进入普通运输

[委托详情](../../admin/transport-plans/detail.tsx)在正向委托已接受且当前企业是实际执行方时提供“准备本段运单”，沿已登记的运单编辑页及原任务读取办理。自营与未入驻外委沿原负责企业，平台内外委只向原受托企业开放；采购方不能借此代受托方组织运单。缺读取或管理权限、原结果待核和对象加载失败时不能办理，保存仍由原运单服务重核当前委托与企业。逆向入口保留原独立执行依据。

[本委托已建立运单](../../admin/transport-plans/commission-waybills.tsx)只向当前实际执行企业的获权成员读取：受托方走原受托详情，自营或已核验外部承运由原执行企业读取。沿原 `transport-execution` 按委托号、订单号和分页读取当前运单，显示原状态，点入原运单详情接续装载、发运和到达。读取失败或权限失效不显示空结果；无已建立运单不表示货物未实收，接受也不表示已装载。

[本委托接收记录](../../admin/transport-plans/commission-receiving.tsx)沿 `handovers` 的 `receiverCommissionId` 读取本企业获权的原双边交接、节点交接和接收存储，三类分别分页。列表显示原状态和已有实收时间，待确认或无记录不表示已实收。点入原交接或存储详情后，再沿该详情现有的实收办理和“从原实收准备下段运单”入口办理；委托详情不替双方签认。

已接受的受托委托可按原订单进入[签收与异常工作台](../../admin/exceptions/index.tsx)的受托范围；使用当前受托企业号，由原服务核本企业的原运单及可见记录。尚无本方运单时，原工作台不开放记录。该导航不授整单合同、财务或签收确认权。读取中、重读失败、存在未保存输入或原结果待核时，签收与异常及原正向、逆向运单准备入口均不可跳转。

[原运单详情](../../admin/waybills/detail.tsx)已有“原分段委托”入口，沿原 `commissionId` 定位：本企业为原整单企业时进入委托详情，其余按当前企业进入受托详情，由原详情重核受托关系。该导航要求 `plans:read`，不以订单号或计划号代替委托号；直接合同没有委托入口。

当前企业读取的已接受受托委托，还可按原约定费用行进入[本企业应收核准](../../admin/settlements/procurement-receivables.tsx)。详情仅将原受托投影交给 `procurementReceivableActions`，要求当前 `settlements:read` 且对象加载及原操作正常；逐行金额、接受状态与供应商归属由该公开接点核验。后续核准与准备费用沿原财务页面和服务，不在运输页重算或生成费用。

必要原方法内存冒烟通过同合同100吨外委主链：原计划确认、首接、委托保存/签发、受托企业接受后，用该企业实际车辆和驾驶员完成运单分配、装载、发运、到达；货主本人确认后净交付100、在库/保管/预留为0，原趟次结束并释放资源。只提出交付时净交付仍为0。当前来源是固定049859d加原采购条款候选；仓储、原合同/资源/资格/计量及采购价格规则为明确内存夹具，执行原Core服务、安全与数量规则，没有代替真实SQL、HTTP/Guard、浏览器或全方式/项目验收。详情与原编辑入口加11份平台声明共2640源码完整0诊断、noEmit；该核对没有新增测试脚本或产物。节点双边交接和下段场站继续沿原独立入口，不将本次直达签收证据计为中转已验。

<a id="commission-procurement-terms"></a>

## 采购委托的原主体与逐行期限

外委的`settlementTerms`逐项保存`{ lineId, dueAt, evidence }`，与原`pricingLines.lineId`一一对应，不能遗漏、重复或另加费用行。普通委托编辑页按费用填写到期时间和依据；保存、签发与接受复核相同条款，原受托详情展示双方共享的期限和依据。到期日不取客户销售合同或当前时间。字段可选仅为旧历史兼容；旧已发委托缺项仍待核，新保存或接受缺项拒绝，自营没有采购应付。

`procurementParties`由服务从真实企业和本企业合作承运商目录生成，客户端不能传入。`buyer`保存`kind=enterprise / enterpriseId / revision / legalName / registrationCode`；`supplier`保存`kind=carrier / entityKind / enterpriseId / directoryPartyId / revision / enterpriseRevision / legalName / registrationCode`。供应商`revision`是原目录修订，`enterpriseRevision`是关联入驻企业修订，未入驻时企业定位/修订为null。签发及首次接受时原双方身份或修订变化拒绝继续，须重新准备原委托版本；不拿对客报价卖方或当前企业资料补旧已发委托。

条款和主体随原`SaveCommission → IssueCommission → RespondCommission`版本及唯一收据冻结。平台内由原受托企业获权人员接受，未入驻方沿原外部签署人、时间和凭证代录接受。拒绝、后继变更、取消及原号恢复继续原动作；读取历史不重新获取当前主体覆盖旧快照。受托投影继续隐藏采购计价规则，同时保留双方约定价格、条款和主体。没有新增操作账、HTTP或数据库迁移；财务原来源须沿已接受准确版本及原接受/外部凭据消费本条款，自营和缺项历史不能据此造应付。

必要内存核对已通过原保存、签发、受托接受、外部签署凭据接受、同号观察与重放；缺期限和采购方修订变化拒绝，接受收据失败会回滚委托/消息/审计，供应商投影保留原条款及双方快照而不暴露计价配置，旧缺项可读，自营无采购计算。计费使用真实`calculateBillingLine`及明确历史采购规则样本，未代替真实计费发布、财务记账或业务库验收。固定最小候选3业务/后台入口加11份原平台声明共2643源码完整0诊断、noEmit；两页原组件检查无诊断。真实SQL、HTTP/Guard、浏览器及财务双方账簿接入仍未验；没有新增落盘测试、产物或服务。

## 中心接线

`MultimodalTransportPlansService(execution, dependencies, clock?)`沿`PlansExecution.run`：请求是`Omit<ExecutionRequest,'permission'> & {permission: PlanPermission}`，工作回调接`PlansStore`和`PlansAccess`。前者扩展当前原`OrdersStore`并增加`transportPlans`，后者扩展`OrdersAccess`并增加`planPermissions`。原Guard、ALS、tenant/workspace/location/dataScope/audience和提交前复权仍由中心供给，不另建Runtime。

权限为`plans:read`、`plans:manage`、`plans:confirm`、`commissions:respond`。政府监管仅以当前完整范围读取；写动作还须真实企业成员及经营／调度／运营岗位。`PostgresTransportPlansRepository(tx,tenantId,writable,{enterprise,audit})`必须接同一原事务，保留租户写锁并按稳定ID锁货物位置；原业务CAS与唯一计划、后继委托、首接来源约束同时生效。

原`operations`查询须在企业Receipt解析前按`plans_result`分派，调用`decodePlansReceipt`和`PlansReceiptSchema`，再用当前真实principal/store/access调用`service.assertReceipt`。受托应答收据的`enterpriseId`是本次受托企业，原业务记录仍属于整单企业；只按真实共享委托关系复权。原审计调用`plansAuditProjection`。跨模块操作号冲突返回`operation_conflict`，不会把其他模块收据当未找到。

事件`occurredAt`严格取本次收据第一对象已存且同修订的`updatedAt`。仓储`version(kind,id,revision)`按精确修订读取原不可变历史，包含当时的受托企业关联；中心重建原事件时不使用当前版本。MM20接线的`requesterUserId`为null，不伪造客户。

[http.ts](http.ts)导出`MULTIMODAL_PLANS_HTTP`和`createTransportPlansHttpHandlers`。`plansOpenApiSchema`显式展开包含原计费待核null的委托、记录联合和分页；其他schema交公共转换器。后台导出`transportPlansPages()`，共用CorePage/CoreList/useCoreForm、RecordDetailLayout/RecordFacts、公共确认、错误、加载、未保存保护和原操作恢复。

`dependencies.billing`直接用原计费服务的`calculateIn`；`dependencies.payments`与MM05相同，在当前原事务观察合同原净收款，无数据保持待核。`dependencies.events.appendIn(context,event)`须接MM20原事务事件参加者；事件包含整单企业`enterpriseId`、本次办理企业`actorEnterpriseId`、可空受托企业、订单、操作号、plan/commission对象版本、真实依据及时间。类型为`plan_confirmed`、`commission_issued`、`commission_responded`、`commission_cancel_requested`，缺失拒绝并回滚原业务动作。事件持久不冒充外部送达。

`dependencies.executionFacts.planIn(context,plan)`须返回同租户／订单／计划的`known`或`not_connected`及实际已执行段ID；`commissionIn(context,commission)`须返回真实执行与预留事实。它们只参加原事务，不开启第二次执行。MM07未接入前，新增首版计划与首次委托可准备，但替换计划／取消已接受委托不能被恒假或恒真适配放行。

逆向委托申请取消和对方确认取消均在[原服务](commissions.ts)取得与受托接收、场站预留、装载相同的项目锁，再调用[运单及保管观察](../waybills/commission-custody-facts.ts)。观察绑定本份委托的原接受修订、操作号、同次接回及确认计划；实际实收、保管和未释放承诺须先沿各原动作处置。原号恢复继续只读既成收据及准确历史，不重新取得锁或执行解除。

[正式011](../../migrations/001-postgres-baseline.sql)是原计划、货物、委托的索引／版本表及`plans_result`来源，中心已登记，未执行。项目后继使用[正式027](../../migrations/001-postgres-baseline.sql)，已登记未执行；模块旧schema不作为正式运行来源，不复制或覆盖历史迁移。

## 验证与后续

模块验证沿现有TypeScript源noEmit、原OpenAPI转换和`postgresStructureFromMigrations`，不新增测试脚本、依赖或框架。离线合同、类型和结构检查不代替真实SQL并发、事务回滚、宿主接线、当前撤权、事件收件和浏览器验收。

### 原实际接回的逆向计划

[reverse-plans.ts](reverse-plans.ts)经`service.reversePlans`提供`prepare/save/confirm/observe`。来源是MM09原客户已接受、已真实接回的处置，按[原来源生产者](../exceptions/reverse-plan-sources.ts)重核客户决定、接回唯一收据、原交付收据和逐位置历史。路径、承运企业、费用承担和最终接收人只取双方确认的原安排；不借用正向报价或修改正向合同端点。原实际接回仍由本合同责任企业负责；项目后继段可经真实采购接受和双边实收由受托企业执行。

`reverse_plan`使用同一计划索引、不可变版本及`PlansReceipt`，确认事件为`reverse_plan_confirmed`。正向`plan_version`及订单/项目当前键保持原义，逆向版本、当前草稿和确认计划按实际接回处置分别唯一。新增[reverse-schema.sql](../../migrations/001-postgres-baseline.sql)仅是前进草稿，依赖原合同/项目计划和MM09异常表，正式编号、迁移及中心核收归PM；没有执行SQL，也没有第二操作账。旧计划查询不读取这些新列，逆向查询和保存必须在新结构就绪后开放。

`PlansDependencies.reverseTransport`由中心供给`sourceIn/availabilityIn`及内部`assertExecutionSourceIn`。原来源读取保持本人或责任企业权限；内部assert只在同事务重核已授权执行的准确来源，不返回客户材料或授予异常整单读取权。`createReverseTransportPlanSource`要求中心将同一principal、store和access转换为Exceptions视图，三个原Native对象不得替换。原MM09当前读取权、原项目/合同权和原计划权限都须成立；缺来源保持拒绝。可用量沿原合同或唯一项目位置账读取，准备/保存不预留或移动量，确认先锁原位置再复核当前合同/项目修订及可用量。不带原双方确认变更的后继仍须真实`executionFacts.reversePlanIn`，已有执行、预留或结果待核时不能覆盖。

四个[受控HTTP入口](http.ts)是原接回来源准备、逆向草稿保存、确认及完整原命令观察。观察使用`purpose: original_receipt`、`plans:read`和`write:false`，核原指纹、办理人、准确历史及当前来源读取权；缺结果保持`unavailable`，同号不同命令拒绝。已撤销新增确认权时，仍可在当前原读取权下查既成结果，不据超时或当前可用量变化换号重做。

[普通后台](../../admin/transport-plans/reverse.tsx)从企业合同运输及原实际接回处置进入，提供列表、来源/可用量核对、草稿编辑、人工确认及同号恢复。复用公共表单、详情、确认和未保存保护；回车不提交，未知结果锁完整原命令。项目合同也可从本合同进入，不能借逆向组织另建合同库存。

逆向计划切片的服务、原来源、后台和客户异常入口定向noEmit为2420源文件、全图0诊断、0产物。原服务内存冒烟核两种货物账的实际接回来源、草稿保存/确认不改量、正向当前计划保留、完整命令恢复、撤权拒绝与确认收据失败整体回滚。合同、历史交付、当前成员/资格/节点和Native仓储为明确夹具；没有真实SQL、HTTP/Guard、页面或全Core验收。中心仍须接原Native来源桥接、迁移、逆向确认事件及其准确历史/当前收件权威；计划确认不代表已发运或退回完成。

[reverse-plan-basis.ts](reverse-plan-basis.ts)统一核原逆向确认版本、唯一收据指纹及接回来源摘要，只供同事务内部参加者读取事实；调用域仍须核当前权限和真实任务关系。[执行范围](reverse-execution-scope.ts)核原责任企业或准确已接受采购委托、当前实际执行企业及原接回来源；受托引用必须绑定原委托版本、接受修订和唯一接受操作。旧单合同沿[原逆向保管快照](contract-reverse-custody.ts)在同一位置账保存实际企业、来源批次、接收flow和本份委托；缺旧字段仅归原合同企业，不能按接受委托推定实收。

旧合同逆向位置、预留、移动与隔离保留原合同企业索引，另存真实保管／执行归属，不改合同主体或首接量。原双签后继与装载均核目标位置创建历史，普通拆合、预留和交接不能抹掉已形成的逆向保管来源。原JSON增加字段后，旧严格读取器不兼容，须由中心核数据版本、资产和[逆向交接结构](../../migrations/001-postgres-baseline.sql)后再开放；没有执行SQL。旧合同双段跨企原服务内存冒烟已核实装发到、双边实收、最终货主收回及原号恢复；真实SQL、HTTP及页面尚未验。

[reverse-execution.ts](reverse-execution.ts)与[reverse-cargo.ts](reverse-cargo.ts)沿同次接回的原合同或项目数量账执行。原实装后继必须有准确运单历史及load收据；原双签后继必须有交接历史、confirm/reverse收据及独立逆向引用。项目位置来源携receiverFlowId与receivingCommissionId传递，防止同节点其他下段或同一受托方的另一份委托误领，不把更正过的移动继续当实收。缺handovers仓储拒绝后继来源证明，准确多来源合并仍未实现。

[确认计划页面](../../admin/transport-plans/reverse.tsx)按真实下段flow提供[中转接收](../handovers/README.md#同次接回的逆向中转)入口；原运单、场站实卸/装、双签及[最终退回](../exceptions/reverse-return.ts)分别使用原服务和收据。单段及双段内存正向证据见[异常模块](../exceptions/README.md#当前验证与后续)。逆向改版接续、跨企业最终退回、完整客户运输进度及真实迁移/HTTP/宿主仍待完成。

### 逆向后继确认与保管接续

[后继合同](reverse-continuation-contracts.ts)只引用原MM09双方确认的变更、准确父计划及同次实际接回；新路径、节点起运位置、原在途去向和最终接收人由该方案确定。[reverse-plans.ts](reverse-plans.ts)的保存与确认重新读取`planChangeIn`及`assertContinuationIn`，缺参加者、未释放承诺或尚未落实的异企保管接续均拒绝确认。方案确认、计划确认、实际交接和最终退回分别保留原结果，不能靠新计划扩大首接量或改变原签收。

[父链核验](reverse-plan-basis.ts)逐代核原确认和同次归档收据。历史计划不能新增预留；只有每代后继都明确保留的准确原已装运单可继续发运，随后仍沿原运单实到和双边交接转保管。新根批次只领用双方批准的准确位置，累计领用受逐位置批准量约束；在途量不能先作为节点库存领用。[reverse-cargo.ts](reverse-cargo.ts)沿父链核装载、交接和实物退回原收据，退回量须有原末段运单、货主实际收回及`confirm_reverse_return`收据。

当前逆向计划键即时唯一，确认后继在同一Native先归档父行再保存新confirmed行；收据仍先引用新计划，收据或事件失败整体回滚。已完成的原号恢复只读原历史，不按后来领用重核当时可用量或重新发运。跨版本中转新根的原场站任务、带旧接受委托的异企保管、多来源合并及多合同完整正向链仍须接齐，不能以本片放宽这些门槛。

本片最终定向检查覆盖1377份源码及26份本片内存声明，均0诊断、0落盘。原服务内存链核100吨同次接回，40吨由原货主真实收回，撤掉原5吨未执行预留后双方确认60吨后继；保留的原30吨运单继续发到，双边交接后两批各30吨沿原方法装发到并由货主收回，最终首接100、退回100、在库和运单保管均0。仓储、Native、成员、规则/资源及装卸完成材料是明确夹具；实际SQL方法加载被离线守卫拒绝，未验SQL、HTTP/Guard、浏览器、场站或整Core原验收。

原[MM09合同减量参加者](../exceptions/change-contract-execution.ts)消费双方已确认来源；本模块的货物余额、货物行和新计划范围沿同一有效义务读取，旧计划、已发委托及已发生批次保留，后继仍须原执行观察。一次定向原`PlansCargo.receive`内存冒烟核100吨原签约、40吨实收减至有效50吨后，11吨补接被拒且无写入，10吨补接成功，余额为实收50/未接0。合同材料、确认计划、仓储和事务均为明确夹具，没有验证真实SQL、原计价/费用或HTTP。项目整份未开始合同解除只释放原服务范围的重订份额；项目部分减量仍缺跨合同规则，不能单独改变项目首接量。

[MM09原委托取消参加者](../exceptions/change-commission-execution.ts)在外层同一Native调用本模块原`PlansCommissions.cancel`，保留`plans:confirm`、执行/预留观察、原事件和唯一计划收据。父方案保存逐份原结果；已接受外委只进入`cancel_pending`，仍由原受托方决定。双方读取将原办理状态与当前准确历史分开，不用后来的`cancelled`重写旧待确认结果。内存冒烟已核未接受委托撤回、已接受外委待确认后原受托确认、父/子收据失败整体回滚及原号恢复；仓储、成员、合同/采购材料仍为明确夹具，外部释放、费用、HTTP和SQL未验。

[货物行编辑器](../../admin/transport-plans/shared.tsx)的合同选择沿`activeOrderAllocations`显示当前有效量，保持原货名/单位，并用原`CargoLine`核运输单位；合同原签约100吨正式减至50吨后选择器显示50吨，不继续拿需求总量提示新分配。显式项目货物来源仍由原共同计划提供，输入量、历史批次和价格不自动改写。[后继委托页](../../admin/transport-plans/commission-editor.tsx)重核母委托状态，`cancel_pending`仍不可准备后继，保存继续由原服务核当前确认计划、有效合同量、唯一后继和采购规则。取消/运输计划两个后台入口noEmit为2363源文件、0诊断、0产物。取消页只提供原导航，没有验证本片重订价格、外部预订或实页链。

下一接点是MM07四类运单及同事务货物装载／保管阶段转换，MM08的交接入库／交付和箱分配，MM09的更正、返程、损失及合同变更，再由MM17消费同一货物／容量来源。MM06本模块还需实际库存计量调整与逆向更正、正式迁移和中心接线；当前不得标为原MM06验收通过。
# 同事务货物执行

[execution.ts](execution.ts)导出`CargoExecutionTransactions`供原MM07／08事务调用：`reserveIn/releaseIn`维护预留，`loadIn/unloadIn`唯一转移／逆转节点与运单保管量，`phaseIn`只推进保管阶段。调用者须先核当前任务授权、原委托和资源，不能把参加者作为通用移动HTTP。`TransportPlansRepository.page`的可选第四参数`executionOnly`在原SQL计数前筛出当前企业实际执行的委托；默认仍保持原整单／受托分页。

## 项目共同计划及唯一货物

[project-service.ts](project-service.ts)通过原服务`transportPlans.projects`提供共同计划，仍由原`PlansExecution`、权限、租户写锁及提交前复权执行；未新建运行器或货物表。[project-contracts.ts](project-contracts.ts)采用独立闭合项目合同，旧合同级`TransportPlan/PlanRecord`不全局放宽。项目业务对象保存在原`multimodal_plan_records/versions`，新增`project_id`与原enterprise/order归属互斥，位置保存实际`custodianEnterpriseId/contractId`，预留保存executor/contract，移动保存实际actor/contract。各合同共用该项目数量集合。

`projects.plans.save/confirm`维护唯一草稿及确认计划。主承运或当前获授权且已确认接受的协调企业可以准备/编辑；[project-context.ts](project-context.ts)在同一事务核原货主授权、企业接受收据和准确项目历史，缺接受或已退出/撤权/过期不能新增协调。企业只能确认自己的真实合同；完整确认前再次观察所有已确认合同的生效/资质。项目原段、货物源头、末端交付、已接受时限和每一合同的份额都须一致，逐批次拆合分别守恒。后继计划必须有真实执行观察，保留已执行/预留的段、绑定及前序来源。项目协调视图没有合同价格；本方合同视图仅列自己的段、确认和保管量，政府监管只能读。

[project-preparation.ts](project-preparation.ts)按当前有效合同量准备首版或原confirmed计划后继。同段先延续未变合同的原批次/来源，再分配新合同，避免新合同抢占原承诺；来源不能延续时只形成待核建议，保存/确认仍由原执行、预留、委托和交接事实拒绝覆盖。整份未开始合同解除后的新成交只替换该段绑定，不重新首接原货物。普通项目页保留有效量零的历史合同，新增委托只选合同依据仍成立的当前confirmed计划。

原服务内存冒烟已走同一MULTI_DIRECT项目：首段100吨合同实收40吨，后段100吨未开始合同解除，原份额重询价、受理并经本人接受新报价，协调方保存后继且两家企业分别确认。原首段flow及40吨实收保持，原计划superseded，后继confirmed，余额仍实收40/未收60。报价消费原计算函数生成的明确快照夹具；真实计价发布、SQL、Guard/HTTP、签约和普通宿主未验，不能据此判整条运输线完成。

`projects.cargo.receive/reserve/release/ledgerIn`沿原数量算法和同事务存储。仅项目根flow的实际承接企业可以首接，同时受唯一项目未接量和本合同首段额度限制。中段没有新货源；须由真正双边交接改变保管关系。原净重、来源凭证、不可变批次和移动均保留。未交运单的预留可由本合同释放；已绑定运单或已装载必须回原运单办理。新项目合同在旧合同货物路径会拒绝，避免每个段各首接100吨，该拒绝是过渡围栏，不能代表项目执行闭环完成。

### 中心准确接点

- `PlansDependencies.projects.orders`注入原`orders.projects`，唯一使用`contractScopeIn(context,order)`核当前项目/份额/合同。`projects.events.appendIn`保存`project_plan_confirmed`，字段见[project-ports.ts](project-ports.ts)：真实tenant、project、办理enterprise、operation、record、occurredAt、evidence。时间取本次已存同revision的plan.updatedAt；没有虚构orderId或客户身份。后续事件读取`store.transportPlans.projects.version(kind,id,revision)`准确重建。
- `PostgresTransportPlansRepository`的原`original`参数新增可选`projectAudit(receipt)`，由原审计接`projectPlansAuditProjection`；缺审计拒绝提交。仓储自动提供`.projects`，不另开事务。
- 原操作结果仍只写`plans_result`。中心必须在旧`decodePlansReceipt`之前用`isProjectPlansReceipt/decodeProjectPlansReceipt`分派，并扩展根Lookup为`ProjectPlansReceiptSchema`；当前复权走`transportPlans.projects.assertReceipt(context,receipt)`。原企业收据仍非空；跨模块或旧计划共用一个operationId会返回operation_conflict，不插第二条。
- `projects.executionFacts.planIn(context,plan)`仅观察原执行事实，返回同tenant/project/plan的known或not_connected和实际已执行段；缺件不能替换计划。已有旧`dependencies.executionFacts`仍用于历史合同，不拿它的orderId冒充projectId。
- 将[project-http.ts](project-http.ts)的`MULTIMODAL_PROJECT_PLANS_HTTP`与`createProjectPlansHttpHandlers(transportPlans.projects)`合入原Guard/HTTP。当前十路由：企业项目目录、项目overview、完整plan、ledger、prepare、save、confirm、receive、reserve、release；原plans权限未扩大。全部schema可由原公共转换器转换。
- 后台`transportPlansPages()`已增加项目工作台及共同计划编辑路由；原订单工作台发现`projectScope`后进入项目。编辑器沿原CorePage/Form/未保存保护，提供真实合同绑定、批次/前序分合及同一原操作恢复；工作台逐合同确认、首接、预留/释放。宿主无需建立另一缓存或HTTP客户端。
- 企业运输页的[项目目录](../../admin/transport-plans/project-directory.tsx)消费`GET enterprises/:enterpriseId/transport-projects`；当前协调方无需销售合同即可进入原项目，受邀未接受企业只进入[原授权答复](../orders/README.md#协调授权的企业确认)。`OrdersRepository.projectPage(enterpriseId,query,at)`沿原项目/合同版本SQL先按已接受协调、协调邀请或本方真实合同关系过滤再计数分页；服务在同事务复核关系，输出仅项目号、模式、合同落实状态及本企业关系，不输出其他合同价格/客户资料。撤权到期不因缓存续权，详情继续独立复权；历史已取消合同仍可读取项目现状，不能据此新增执行。

### 铁路请车的原货物预留

[原铁路模块](../waybills/rail-requests/README.md)通过`bookingId`先预留真实到场货物，再调用[共用预留参加者](booking-reservations.ts)转配、恢复或释放原份额。旧合同、项目及逆向执行继续读各自唯一数量账，并保留原保管与执行范围；手工计划释放／冻结不得绕过已转交订舱的预留。未知和外部取消请求不释放，实际卸回也不改变原首接量。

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

原[父交接模块](../handovers/README.md)已存项目执行引用并沿原签名、场站容量、事件与handovers_result提交；该参加者不替代这些门槛。上段交接/存储仍保留来源orderId，实收位置切换真实下段contractId/custodianEnterpriseId；原仓储按project_id读取跨合同事实，后继结构已登记[正式029](../../migrations/001-postgres-baseline.sql)，未执行。待确认交接及未逆转的实际移交同时约束共同计划后继，避免改掉已承诺接收批次；原已提交直接合同交接可在逐版保留成立后确认，不因计划版本更替丢失原办理依据。

### 成团合同参加者

原合同门槛在[context.ts](context.ts)和[project-context.ts](project-context.ts)同Native消费`dependencies.trunkFormation.observeIn`，中心须供给原`orders.trunkFormation`。关联条件缺原确认或当前干线有效量不足时不允许新增合同履行；独立合同仍沿原签署与付款门槛。发运继续逐下游合同核已确认承接，成团记录不替代共同计划、真实订舱或暂存授权。当前原合同条件、失败处置及未验边界见[订单说明](../orders/README.md#关联干线成团条件)。

### 当前交付边界

项目结构已在MM05项目表之后登记正式027。原仓储get/version已按project_id分流，运行前必须按原迁移机制完成整组结构，不能仅更新代码运行旧表。该组未执行迁移、未连真实库、未开浏览器。已做内存源类型/声明/客户端bundle、原schema转换与结构解释。领域冒烟在同一原仓储参加者中走100吨、3合同、9张运单的预留、装载、未发卸回、发到、跨合同实收及40/30/30末段拆分，首接仍100吨，末端签收尚未执行、交付量0吨；短少冻结、更正、后继预留阻止逆向和误领批次均核过。另核两次计划后继保留旧委托及原合同版本。内存证据不证明原SQL并发、真实双边签约、普通HTTP接通或全Core验收。

尚缺客户选择无销售合同协调方的普通确认入口、分期定约/暂存确认、独立服务合同关联、项目检验/完整箱货，以及MM09跨合同部分改约、正式改线、逆向版本接续及费用/索赔后继。MM07/08/09散货消费代码与准确接点已留原模块说明，中心已接原项目参加者、收据分派、准确版本消息和十项HTTP；真实普通入口仍待核收；不能据参加者存在声明这些场景已验收。箱货只在获准的loading.ts窗口补项目散货校验，其余冻结内容保留；不能复制合同级库存或用协调授权代企业经营。


### 逆向批次的双边采购委托

[commissions.ts](commissions.ts)复用原保存、发出、受托应答及双方取消。`reverseExecution`绑定原实际接回、确认计划、批次和原确认操作；[reverse-commissions.ts](reverse-commissions.ts)在同一事务核准确历史与采购双方关系。受托方只取[原双边投影](projections.ts)，不取得责任企业成员权、客户销售价或完整逆向来源。客户原确认的责任企业保持原承运责任，本片委托不转移实际保管。

已发待接受、已接受、取消待确认委托与原自营预留／装载共同占本批次承诺量。原责任企业停用、来源变化、资格或真实采购价缺失均拒绝新增承诺；有未解除委托时阻断逆向计划后继确认。正向委托与逆向委托分开核量，原[运单任务分页](postgres.ts)在SQL计数前限定正向执行，普通双边委托列表仍可读逆向记录。

受托接受保存原操作号及准确修订，后续读取沿原历史与唯一收据核对；拒绝、取消及之后的状态不覆盖原接受结果。委托保存不移动货物、不生成应付。未知结果沿[子域只读观察](../exceptions/execution-http.ts)核完整原命令，不换号重发。普通[委托编辑页](../../admin/transport-plans/commission-editor.tsx)从[逆向计划详情](../../admin/transport-plans/reverse.tsx)选择原批次，复用采购规则和原双边应答页；[保存恢复](../../admin/transport-plans/commission-operation.ts)保留同会话原命令。

源码验证基于原MM09基础候选加本片最小增量：TypeScript5.9.3、5入口／11份原后台声明、2485源码、完整0诊断、noEmit。原服务内存冒烟走实际计划保存确认、6吨采购草稿／发出／受托接受、拒绝、双方取消、历史只读恢复；10吨原批次扣6吨委托后仅可自营预留4吨。原收据或事件失败时委托、接受引用、历史、事件与收据整体回滚。递增时钟核应答时间与版本时间一致；撤权拒绝恢复。仓储／外层事务、原合同及接回来源为明确内存夹具；采购快照经原`calculateBillingLine`算出100.00／9.00／109.00，不表示实际报价发布、真实SQL／HTTP／页面或资金通过。

项目逆向受托执行沿原接受收据及实际保管办理。仅接受委托不能领用责任企业货物；原上段到达、实际卸货和双方确认后，项目位置才写入真实接收企业与本份委托。下段预留、装载及历史来源核全部原运单、交接和收据；整flow与单份委托分别限量，委托承诺及其下预留只占一次容量。普通受托详情进入本份逆向运单及接收准备，原交出方仍独立办理交接。

本片原服务内存冒烟已核10吨批次中6吨采购、原双边实收、受托预留与装载、同号恢复、撤权和错误接受引用拒绝；交接收据或事件失败整体回滚，另一份委托不能借用本份实收。外层事务、仓储、原历史与资格、接回来源assert及场站作业前置是明确夹具，未代替真实SQL、HTTP/Guard、页面或全资源发运验收。中心须接真实来源assert、原MM09子域读口与源资产，并在原041之后核收[逆向委托运单结构草稿](../../migrations/001-postgres-baseline.sql)。首段由接回地点直接交外部受托方及逆向版本接续继续待完成。

### 旧合同逆向保管

[原保管快照](contract-reverse-custody.ts)在同一合同数量账内区分合同主体、实际保管和本份接受委托；缺旧字段只归原合同企业。[逆向后继](reverse-cargo.ts)核目标创建历史、原运单和双签收据，[普通数量入口](cargo.ts)拒绝抹掉已经形成的逆向来源。接受采购不产生实收，预留与实际装载仍沿原参加者。

原服务内存冒烟已核5吨两段返程：原企业上段发到、受托企业实卸和双签、下段领用及实装发到、货主最终收回；净交付15吨、退回5吨，未增加首接。交接和最终收据失败整体回滚，原号恢复与当前成员撤权通过。原合同／已发布采购价资、原仓储／Native及资源安全事实为明确夹具，价格由原计费函数核100／9／109，不是实际SQL、HTTP或宿主验收。新JSON字段的读取围栏、[042后继草稿](../../migrations/001-postgres-baseline.sql)及资产由中心核收，未执行迁移；首段从接回地点直接交外部受托方、后继版本与多来源物理合并仍待完成。

### 已确认逆向变更的普通后继办理

[reverse-change-contracts.ts](reverse-change-contracts.ts)提供`ReversePlanSuccessorPreparation`，`reversePlans.prepareChange`在一次原只读事务中消费MM09的真实`planChangeIn`，重核当前企业、合同、接回和原变更引用；准备不预留货物或生成收据，缺真实参加者继续拒绝。普通GET `enterprises/:enterpriseId/reverse-transport-plan-change-sources/:id`、薄Nest与资产沿[异常子域](../exceptions/module.ts)静态贡献，根不新增平铺办理实现。

[普通后继页](../../admin/transport-plans/reverse-change.tsx)从本方已确认变更详情进入，展示完整新路径、准确节点起运分配、原在途去向、最终接收人及未释放承诺；只保存带同一`changeRequestId`和准确父计划的原草稿，后续确认回原计划详情。编辑带continuation的草稿也回此入口。完整原命令包含接回、变更和对象定位，unknown只走原observe，不换号或重新派发。占用处置后原来源变化仍须重新核定双方方案。

本片17入口沿正式后台Bundler／路径映射核2621份源码，全图0诊断、0落盘；新表单Ant Design lint无问题，新增响应通过原Core OpenAPI转换，原运行时数量门槛保持。原服务只读准备冒烟核当前成员撤权、客户入口、错变更和缺来源拒绝，原货物、计划及收据逐字不变。该读取的已确认MM09来源是显式快照夹具；真实来源生产者的正向／回滚／恢复证据沿前片，未验实际HTTP、Guard、页面、SQL或完整运输验收。完整提案编辑见下节；异企保管及中转任务接续仍待完成。

### 完整逆向提案与原计划分工

原已确认逆向计划详情可进入[完整提案编辑](../../admin/transport-plans/reverse-proposal.tsx)，本人企业草稿从原变更详情继续编辑。页面先读取[原实物准备](../exceptions/reverse-plan-preparation.ts)，再用[共用运输段／拆合字段](../../admin/transport-plans/structure-fields.tsx)填写未来路径；节点分配引用准确原位置，原在途沿原运单保留至实际交接。保存仅形成原MM09草稿，双方确认后再由[普通后继办理](../../admin/transport-plans/reverse-change.tsx)保存新计划，未释放占用及异企保管不因提案获确认而消失。

本片来源、完整展示、权限、事务与原号恢复的验证及真实环境边界见[签收异常模块](../exceptions/README.md#完整逆向后继提案)。既有逆向确认27件和普通后继12件是本入口的准确前置；后继异企保管、场站任务及整Core原验收仍须继续。

### 后继委托承接本企业原保管货物

[原保管承接](reverse-commission-custody.ts)在新后继计划的根批次上绑定原位置修订、实际保管企业、原接受委托、双方方案和本方保管答复。同一原保管企业可完整承接该根批次；改由其他入驻企业运输时，另存下述待交接范围。新委托仍须保存、发出和由供应商明确接受运输价格与责任。原委托、原费用、实物位置与原实收引用保留，接受新运输不表示再次收货或原责任已经解除。

[原执行范围](reverse-execution-scope.ts)核原历史与唯一收据后，[货物参加者](reverse-cargo.ts)才允许本份新委托选择准确旧位置。预留不改旧保管引用，实际装载将本次货量移入新运单并关联新委托；部分领用后的执行仍核原承接历史，逐次可用量及计划总量由原数量账控制。普通[双边委托详情](../../admin/transport-plans/detail.tsx)展示[原保管承接范围](../../admin/transport-plans/reverse-commission-custody.tsx)，未知结果沿原操作只读观察。保管答复历史在后继计划确认后仍可按原决定和收据读取。

原服务内存冒烟已走双方方案、本方保管接受、后继计划保存确认、新委托保存发出及接受，并经真实趟次新建／安排、运单保存／分派、场站作业、装载与离库继续执行。合同级场景已完成实际发到、货主确认最终退还与趟次释放；项目场景经原成交份额、合同范围、接回历史及唯一收据核验后装载40吨，首接仍100吨、节点30吨、运单保管70吨。消息或收据失败整体回滚，原号恢复不重复预留或移动。

项目场景的旧计划已装30吨由后继逐代明确保留，沿原趟次真实发到、普通接收／交出准备、原场站新建启用、预留、实卸和不同经办人双签进入新计划后段。交接后首接仍100吨、节点60吨、运单保管40吨，未结清整单；交接收据失败回滚，原号恢复不重复实收。

以上运行调用真实业务方法和当前守卫，外层Native／仓储、初始成交／接回／双签历史、资源安全／资格及采购价资是明确内存样本；没有实际SQL、HTTP/Guard、页面、OTP或整Core验收。首段从接回地点直接交外部受托方、多来源精确合并、原委托与费用收尾仍须沿原任务完成。

### 后继根批次委托其他企业与待交接

[原委托合同](reverse-commission-custody-contracts.ts)的可选 `reverseCustodyHandover` 只在同一原受托保管方的完整后继根批次改委托给另一入驻企业时产生，沿[原来源核对](reverse-commission-custody.ts)保存已确认方案、原保管答复、逐位置修订及量、原委托接受和新接收企业。旧同方承接仍用 `reverseCustodyContinuation`；混合保管批次仍须拆清，不能从同一节点推定共同所有权。

保存、发出和接受沿原[双边委托服务](commissions.ts)、采购规则、当前资格／成员、原承诺容量与唯一收据；发出和接受重核当前实际保管量，历史读取核原确认及接受依据。新企业接受运输后只取得自己的运输承诺，待交接字段不进入同方保管领用映射；原企业的40吨位置、旧委托和费用均保留，未经实际双方交接，新企业可领位置为空，拒绝与原号恢复也不改变货量。普通[委托双方详情](../../admin/transport-plans/reverse-commission-custody.tsx)展示准确待交范围；受托投影继续剔除原采购计算与配置。

本片在固定源码候选上进行完整noEmit，2个源码／后台入口及11份原平台声明共2621份源码，0诊断、0落盘。原服务内存冒烟分别走合同账与项目账的双方方案、保管答复、后继确认及新委托保存／发出／接受；消息或收据失败整体回滚，缺原保管或接受收据、当前成员撤权均拒绝，同号读回不重发。两账首接仍100吨、节点70吨、运单保管30吨；新承运方接受后领用仍被拒，未完成整单。原Native／仓储、初始成交／实际接回／旧双签历史、资格和价资是明确样本，采购单行金额由原计费函数计算；没有真实SQL、HTTP/Guard、实页、OTP或整Core验收。

本片没有新增路由、权限、表、结果列、消息类型或独立操作账，公开出口及OpenAPI沿原委托合同派生；中心须核新JSON字段的读写版本兼容。后继实际跨企交接、原场站出入库与原位置分配追溯仍需接通；接受本委托不能替代这些未完门槛。

<a id="confirmed-plan-continuation"></a>

## 确认计划进入首接与委托

[已确认计划详情](../../admin/transport-plans/detail.tsx)沿当前plans:manage提供原合同的首接/货物办理与分段委托准备。目标页重新选择并核对当前已确认计划及货物，不从导航填造实收或委托，也不改变已经冻结的版本。原结果待核、保存回执尚未重读或表单有未保存内容时沿原保护处理；项目合同的共同计划仍走原独立项目入口。

<a id="project-original-receipt-choices"></a>

## 项目首接的原始批次选择

[项目概览](project-service.ts)按原获权合同绑定投影每个可见flow的originLines，仅含源头货物行ID和单位；非源头为空，不公开上游批次内容、其他合同或新增数量。[项目工作台](../../admin/transport-plans/project.tsx)据此只列本方合同真正承接的首接段及货物，预留选择同样限本合同绑定运输段。更换合同或运输段清除旧选择，缺历史投影时不给首接选项。实际首接、计量、累计量和付款/合同条件继续由原ProjectPlansCargo.receive核验；中段沿双边交接，不重复建立首接库存。

<a id="project-node-batches"></a>

## 项目节点批次拆合

[项目批次整理](project-batches.ts)沿原项目锁、位置修订和项目收据，将同合同、同保管企业、同货物行／单位、同节点版本及同来源／指定后继的可用量拆成多个实物批次或合成一批。各新批次逐来源保存原批次与数量，原位置仅扣本次领用；累计首接、计划流、合同责任、原预留及冻结均不因此改变。不同来源流沿原运单逐项分配，逆向接回及其批次关系不从本入口重组。

[普通项目页](../../admin/transport-plans/project.tsx)复用原表单、原操作号与恢复机制，选择本企业合同和当前节点货物后填写来源量、去向及依据；原结果未知只读原号，不重发。[静态子域贡献](project-batches-module.ts)及[纯HTTP声明](project-batches-http.ts)供中心聚合；[纯服务工厂](project-batches-services.ts)在调用时取得原transportPlans.projects.cargo，不在根服务初始化前取值。收据仍沿原plans_result及审计，不新增结果列或迁移。

固定候选必要noEmit覆盖2652份源码、全图0诊断。原服务内存冒烟由真实项目首接100吨，拆40／60、合100，保留20吨预留与10吨冻结后仅拆可用70吨，再沿原项目执行参加者预留／装载50吨；首接保持100吨，节点50吨、运单保管50吨。原号重放零写入，收据失败整体回滚，当前撤权和非原后继来源拒绝。Native／仓储及已成交合同、共同计划、检验隔离为明确内存夹具；后继装载是原参加者核对，未保存整张运单/装载收据，不冒充端到端验收。实际SQL、HTTP／Guard、页面、中心资产及迁移未执行，整Core验收继续沿原任务。

## 原普通与项目计划的批准确认

[普通计划服务](plans.ts)与[项目计划服务](project-plans.ts)提供`prepareConfirmation/prepareConfirmationIn`和`observeConfirmation/observeConfirmationIn`。准备沿原确认的准确草稿、当前合同生效、公共节点、资格、前版与执行保留校验，只读不确认或归档。普通计划保留本企业原合同范围；项目预览按原协调／承接关系投影，只有本企业原合同可以进入本次确认，完整计划不向承接方开放。

[运输T26参加者](../ai/transport/plan-confirmation.ts)通过受限原服务调用原confirm，C05批准消费与计划版本、前版归档、消息／审计和原收据同Native。共同计划未齐确认时仍为draft，全部所需合同确认及生效条件成立后才为confirmed；协调角色不能代其他企业确认。原号观察核当次准确历史和本方确认，后续他方完成不改写原收据，也不再确认。项目操作指纹仅从原表达式提取为共用函数，原值及存储不变。

真实Task／发布／批准来源和资产由PM接入；缺当前读取权、成员或项目关系仍拒绝。真实SQL、HTTP／Guard、页面与完整Task宿主仍待正式组合验收，不能把源码或内存行为当作MM06／MM22全量完成。

本组三个业务入口的完整noEmit为2011源码、0诊断，五份声明仅在内存生成。原Core/C05必要冒烟通过普通计划、SINGLE_LEAD和MULTI_DIRECT：本方确认不代他方，多直接合同先draft、齐确认后confirmed，只最终确认产生事件，原部分确认收据保持历史draft；收据／批准证明失败整体回滚，当前权限／成员／Task门槛和原号恢复零写入均核定。运行加载842份真实源码，历史合同、目录、资源及串行Native／Task批准为明确内存夹具，真实SQL、HTTP／Guard、页面和完整Runner仍未验。旧夹具只修正现行DTO投影、段字段及原项目需求来源，未放宽产品schema或业务门槛。

## 原委托的批准签发

[原委托服务](commissions.ts)提供`prepareIssue/prepareIssueIn`，沿当前采购委托权、本企业草稿修订、合同生效、计划与批次容量、采购双方法人、逐行结算期限、已存计费和当前资格核定来源。准备复用原签发校验但不取得业务写锁，不发出委托、占量或保存结果；普通签发原有锁与门槛保持。

[运输T27参加者](../ai/transport/commission-issuance.ts)绑定原Task、C05持久批准、委托修订及来源摘要，在同一原Native内重核并调用原issue一次。外委结果仍为pending，受托方必须另行接受；自营结果沿原内部安排为accepted，不产生采购费用。委托版本、事件／审计、原收据与批准消费共同提交或回滚。原observe继续按当次指纹及历史读取，unknown只核原号。

必要noEmit覆盖2012份源码，全图0诊断。原服务／C05内存冒烟通过普通合同、SINGLE_LEAD、MULTI_DIRECT外委和普通自营签发；收据或批准证明失败整体回滚，当前采购写权、成员、Task和草稿变化拒绝，同号恢复零写入。已加载842份实际源码；双方身份与采购快照、Native／Task和原批准均为明确内存夹具，真实SQL、HTTP／Guard、页面、完整Runner及逆向签发组合未验。中心仍须接真实来源、当前发布和原确认执行器，不能据本片判MM06／MM07／MM22全量完成。

## 跨企业逆向保管接续

[原委托](reverse-commission-custody.ts)在新承运企业接受时保留原保管企业、后继计划、逐位置分配和原接受收据。旧方继续保管，平台双方实际确认交接后，新方才取得本批次的新位置。[后继预留](reverse-execution.ts)把新位置回溯到原批准分配，共用原额度。

[后继计划准备](../exceptions/reverse-plan-preparation.ts)识别已双签交出的原委托，保留履约历史及本批实物记录。未解除的原占用仍进入解除清单，当前保管方仍须对新方案明确答复。场站来源、装车作业和实际装载沿[原双签与场站办理](../handovers/README.md#原场站的逐代逆向保管接续)接续。
