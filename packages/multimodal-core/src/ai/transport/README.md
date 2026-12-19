# 运输Agent工具

本模块从 [index.ts](index.ts) 提供正式包出口，消费原运输Core，不创建Runtime、身份、价格/数量账、HTTP客户端或操作账。[contracts.ts](contracts.ts)保持原T编号/风险和闭合DTO；[service.ts](service.ts)调用原普通服务并返回来源修订、缺项和原收据引用，不能据模型文字声明成交、物流或签收。

## 正式接点

`createTransportContribution(integration)`默认返回12项R0/R1工具、13项R2确认定义及`catalogue()`。T06、T08和T49分别在明确装配后增加一项R0/R1，全部启用时为15项。定义存在不等于当前发布。MM21从原Task/Run提供[ports.ts](ports.ts)的`authority.withCall({tool,version,input,limits}, work)`，回调供原`CorePrincipal/AiExecutionContext/services/signal/revalidate/release`。须绑定同Native当前身份、发布/权益/资源及唯一意图，调用前后复权，最终字段/用途/文件ACL仍由原release核定。`maxSourceRows`为1～50，timeout沿原Task限制。

服务集合为原`orders/plans/waybills/containers/exceptions/safety/policies`，T08还明确消费原`billing/benefits`；不得用恒真或空成功补齐。R1传原operationId；不确定结果沿T24原收据读取，不换号自动重发。T10只建首稿/编辑已存草稿，原save的新版本会撤下旧正式报价并释放原券，因此该动作不作为R1。T11保存后仍是草稿，不预留。T45保存后仍须人工核定启用。

R2通过`confirmations[精确code]`传原`TaskRegisteredExecutor`，`resolve`只接受原code/version=1且`phase=confirmation`；贡献不提供R2普通invoke。中心仍需绑定真实原C05预览、持久批准、原业务同事务执行与收据恢复，不能把用户或模型自报approved当授权。启用/恢复政策不在工具清单，T47仅暂停。T28仅新建运单且expectedRevision=0，不能借原SaveWaybill编辑旧运单。T51保持货主/真实收货人原权威，承运商不能代签。

| 原工具 | 当前原服务 |
| --- | --- |
| T03/T04 | orders.page/get、plans.receivedCommission/projects.overview；明确装配后可读本人项目及逐合同客户金额/计划投影 |
| T05 | containers.track；明确装配后可调用customerTransport.read的本人合同进度，保留原来源，不补GPS/签收 |
| T07 | 原趟次读取waybills.tripCapacities及safety.readiness；明确装配后也可读取capacities.observe的资源时段观察，均不预留 |
| T08 | 明确装配后的原企业询价／报价读取、billing.calculate及benefits.preview；不保存报价或占券 |
| T09/T10/T11 | orders.demands.save/quotes.save、plans.plans.save/projects.plans.save |
| T12 | exceptions.changes.preview，纯读影响 |
| T13 | exceptions.incidentDrafts.save，保存原作者待核材料，不报告或冻结货物 |
| T44/T45/T46 | policies.preview/save/get，历史来源当前复权 |
| T25 | demands.prepareSubmission、原submit和observeSubmission；本人需求同Native批准消费，原Task装配仍待 |
| T26 | plans/projects.plans 的原准备、确认与观察；本企业范围同Native批准消费，原Task装配仍待 |
| T27 | commissions.prepareIssue/issue/observe；本企业原委托同Native批准消费，原Task装配仍待 |
| T28 | lifecycle.prepareCreation/save/observeCreation；原新建同Native批准消费，原Task装配仍待 |
| T29 | incidentDrafts.preview/submitIn/observeIn；已有同Native批准消费参加者，原Task装配仍待 |
| T36 | changes.prepareSubmission/submitIn/observeIn；本人客户或真实经营企业的原申请，同Native批准消费，原Task装配仍待 |
| T31 | 原待审报价及C05逐项批准，调用OrdersQuotes.review并沿原审核号读取；原Task装配仍待 |
| T35 | 原运单、趟次、货物和容量来源及C05批准，调用lifecycle.assign并沿原号读取；原Task装配仍待 |
| T32 | quotes.prepareAcceptance/accept/observeAcceptance；原本人逐合同同Native批准消费，原Task装配仍待 |
| T47 | policy.preparePause/stop/observePause；原减权暂停与同Native批准消费，在途保留，原Task装配仍待 |
| T34 | plans.receivedCommission、commissions.respond/observe；已有原采购条款与同Native批准消费参加者，原Task装配仍待 |
| T49 | eventDrafts.save，保存本人整趟待核材料，不登记发运或到达 |
| T50 | eventDrafts的preview/submit/observe与原WaybillTrips；已有同Native批准参加者，原Task装配仍待 |
| T51 | deliveries.previewConfirmation/confirmIn/observeConfirmationIn，已有原批准消费参加者，原Task装配仍待 |

[navigation.ts](navigation.ts)只输出已声明的具名普通后台/客户入口，不执行任意URL。[schema.ts](schema.ts)显式映射原转换器不支持的联合/null，其余继续消费原`coreOpenApiSchema`；未知语义校验报错，不换ZodAny或删除原校验。标准包从 `@rental-os/multimodal-core/ai-transport` 导出这些参加者；当前发布与宿主须按下述显式接点装配。

## 原有限政策暂停批准参加者

[policy-pause.ts](policy-pause.ts)提供createPolicyPauseParticipant(policyService, clock?)、createPolicyPauseProposal及createPolicyPauseApprovedCall。T47/version=1/R2只接原PolicyPauseInput，核本方已启用政策、修订及当前减权岗位，不启用、恢复或改范围。原preparePause只读，不领新意图或占额。

execute在同一登记Native消费C05并调用原stop(..., false)一次，原政策／审计／收据与批准同事务。返回PolicyPauseOutcome的receipt仍是原PolicyReceipt，impact是当前占额观察。批准绑定原政策版本／定义；等待期间新在途可进入执行后的清单，不能阻止停止或被清零。观察按原修订上界隔离后继占额，可读业务最多50项并标总数／truncated，不可读时pending=null；原未知结果继续占额。

observe只核原暂停指纹和前后政策／批准历史，仍须当前本方读权；暂停写权或Task撤回不授恢复／重发权。当前观察时点可能变化，不改写原暂停收据。中心须提供真实ApprovalEffectSource<PolicyPauseBinding>、原TaskRegisteredExecutor及当前发布／成果门禁后装入confirmations["multimodal.automation.pause"]，默认无R2普通invoke。

必要2015源码完整0诊断，四份声明仅内存；可读／缺源／受限在途、等待新增、两类整体回滚、当前撤权和原号恢复已核，846份运行源码。原政策／占额／授权和Native为明确快照夹具，真实SQL／HTTP／页面／完整Runner及自动主办执行未验。carrierPolicies正式独立收据仓储及根装配尚待，未冻结policy-postgres草稿不作为已交付持久化。

## 客户原报价接受批准参加者

[quote-acceptance.ts](quote-acceptance.ts)提供`createQuoteAcceptanceParticipant(orders, clock?)`、`createQuoteAcceptanceProposal`和`createQuoteAcceptanceApprovedCall`。T32/version=1/R2接原QuoteAcceptInput，仅选择原报价、报价／份额修订和办理号；prepare调用原quotes.prepareAcceptance，投影原客户已发布报价及最小来源引用。原客户本人及活跃成员办理权仍由Core核验，企业经营身份和其他客户不能进入。

execute绑定原client/user、租户、Task／proposal／action／operationId及持久来源，同Native先锁原项目／份额并重核，消费C05后调用原quotes.accept一次。优惠消费、项目模式锁及原成交／消息／审计／收据共同提交；结果仍须原签署／付款条件，不代表可以发运。多直接合同逐笔确认自己的原范围，不代另一企业接受。observe按原指纹与四类准确历史及项目引用读取，unknown只保留原号；商务办理岗位或Task撤回后，只有仍具原本人／活跃客户成员读权才可恢复，不补认缺失批准。

中心提供真实ApprovalEffectSource<QuoteAcceptanceBinding>，装入confirmations["multimodal.quote.accept"]并接原client TaskRegisteredExecutor、当前发布和成果用途门禁。缺省没有R2普通invoke。必要2014源码完整0诊断、三份内存声明；三种原成交路径及两企业／两段C05逐笔接受、三类回滚和零写入恢复均已核。运行842份真实源码，身份、原价税／资格、Native与Task批准为明确样本。含实际优惠占用的正向、真实SQL／HTTP／Guard／页面／H5及完整Runner未验，MM05／MM22全量继续沿原任务。

## 原运单新建批准参加者

[waybill-creation.ts](waybill-creation.ts)提供`createWaybillCreationParticipant(waybills, clock?)`、`createWaybillCreationProposal`及`createWaybillCreationApprovedCall`。T28/version=1/R2复用原WaybillCreateInput，expectedRevision固定0且不接受id或逆向字段；准备沿原合同、已接受委托／项目自营依据、批次量、段节点和逐行计量，返回获权最小来源引用与内部摘要，不向受托方开放完整合同报价或他企内容。

提案目标定位真实原委托或直接合同。execute在同一登记Native上重核当前operator／user、租户／数据范围、原Task／proposal／action／operationId与来源，消费C05后调用lifecycle.save一次。运单ID由原Core生成，结果仍为draft；数量／资源预留、装发到和签收保留各自原门槛。运单、原收据／审计和批准消费同事务。observe只读原意图和准确历史，unknown不换号或补认缺失批准；完成运输后仍返回当次创建收据。

中心提供真实ApprovalEffectSource<WaybillCreationBinding>，以原TaskRegisteredExecutor装入confirmations["multimodal.waybill.create"]并核当前发布／成果门禁，缺省没有R2普通invoke。完整noEmit为2013源码、0诊断，四份声明只在内存生成；五条普通／项目创建路径、权限／Task／修订、两类回滚及零写入恢复已验。原批准创建另完成100吨首接、装发到、客户实收与趟次结束，物理余额结清并释放运力，超量新建拒绝。842份运行源码，原合同、采购与安全事实／Native／Task为明确夹具；真实SQL、HTTP／Guard、页面／H5、完整Runner及逆向／铁路专属组合仍待。

## 原委托签发批准参加者

[commission-issuance.ts](commission-issuance.ts)提供`createCommissionIssuanceParticipant(plans, clock?)`、`createCommissionIssuanceProposal`及`createCommissionIssuanceApprovedCall`。T27/version=1/R2接原`CommissionIssueInput`；prepare复用原`commissions.prepareIssue`，绑定准确草稿、合同／计划版本、原采购双方和逐行期限，读取不签发或占用。多直接合同只沿本企业实际合同委托，不生成总包关系。

execute核当前operator／user、租户和数据范围、Task／proposal／action／operationId及持久来源，在原仓储Native内重核并消费C05，再调用原issue一次。外委仅pending，不能代受托方接受、订舱或付款；自营accepted仍是原内部安排，无采购应付。原委托、消息／审计、收据和批准消费同事务。observe按原指纹及历史读取；缺结果unknown，不换号或补认缺失的批准消费。当前写权或Task撤回拒绝执行，合法原读权仍可观察。

中心须提供真实`ApprovalEffectSource<CommissionIssuanceBinding>`，包装原`TaskRegisteredExecutor`并接入`confirmations["multimodal.commission.issue"]`后才可发布；缺省没有R2普通invoke。必要完整noEmit为2012源码、0诊断，普通／单主合同／多直接合同外委及普通自营原Core/C05正向、两类整体回滚和原号恢复已核；运行842份实际源码，采购双方／价税／期限和Native／Task批准为明确内存夹具。真实SQL、HTTP／Guard、页面、完整Runner与逆向委托组合仍未验，不能把本片等同完整运输工具交付。

## 原普通与项目计划确认参加者

[plan-confirmation.ts](plan-confirmation.ts)提供`createPlanConfirmationParticipant(plans, clock?)`及原提案／已批准调用构造。prepare接原`PlanConfirmInput`的legacy/project分支，调用原计划服务核准确草稿、合同生效、节点、资格、当前前版与执行保留。项目只确认本企业的`orderIds`；协调方可以读取完整计划，承接方预览只含本方绑定、批次、段和已存确认。完整内部来源用摘要绑定，不向承接方开放他企合同或价格。

原C05、计划新版本、前版归档、消息／审计和收据参加同一根仓储Native；受限原服务只加入本次上下文并调用原confirm一次。项目锁先于执行来源核对，原共同计划确认继续逐合同办理：未齐时结果仍是draft，全部真实确认及生效条件成立才为confirmed。准备不产生批准、版本或数量写入。

observe核原命令指纹、准确历史计划、当次本方确认及必要前版归档。后续他方完成不能把原draft收据改成confirmed；缺结果unknown，不换号重确认。当前写入权限或Task撤回后仍须原读取权才能恢复，当前企业成员／项目关系失效即拒绝。中心须供给真实持久来源、发布和C05 `ApprovalEffectSource<PlanConfirmationBinding>`，包装原`TaskRegisteredExecutor`并装入`confirmations["multimodal.plan.confirm"]`后才可发布；默认无R2普通invoke。

必要验证沿正式公共源码出口：三个业务入口完整noEmit为2011源码、0诊断，五份声明只在内存生成。原Core与C05在普通计划、SINGLE_LEAD和MULTI_DIRECT场景完成准备／确认／恢复；多直接合同先由本企业确认且保持draft，另一个企业只确认自身合同后才confirmed并产生一项事件，原部分收据仍读回draft。收据／批准证明失败整体回滚；当前本方范围、成员、读取权和Task门槛保持，恢复零业务写入。运行加载842份真实源码；原合同／目录／资源为明确快照夹具，Native与Task／批准为内存仓储，不代表真实SQL、HTTP／Guard、页面或完整Runner发布验收。未新增落盘测试脚本、临时目录或编译产物。

## 原本人需求提交批准参加者

[demand-submission.ts](demand-submission.ts)提供`createDemandSubmissionParticipant(orders, clock?)`及原提案／已批准调用构造。prepare接原`DemandSubmitInput`，由`orders.demands.prepareSubmission`核本人草稿、准确修订、尚无份额、原地址快照、公开服务线路及可选真实询价企业；来源为闭合`OriginalDemandSubmission`，准备不建立份额、询价或收据。T25/version=1提交后仍须原询价、项目模式配置、受理和报价接受，不表示成交或运输开始。

execute绑定原client/user、租户、Task／proposal／action／operationId和持久来源，在原根仓储Native内重核。受限原服务只加入本次上下文，原`demands.submit`最多派发一次；需求新版本、原首份额、可选询价、消息／审计／收据与C05批准消费同事务。observe按原命令核准确历史首份额及询价，unknown不换号提交；没有匹配批准消费的既有结果不补认。当前本人读取权、发布和Task由原参加者核，中心包装`TaskRegisteredExecutor`并装入`confirmations["multimodal.demand.submit"]`后才可发布。

原地址服务每次读取产生新的`capturedAt`。执行比较只排除当前重新取得地址快照的这一采集时钟，原需求已保存的完整地址快照、地址内容／版本／归属、公开线路和询价企业仍绑定原批准；当前地址读取权撤回或版本变化仍拒绝，不从手填字段推定地址簿关系。

此直接接点另用原`MultimodalCustomerProfileService.addressSnapshotIn`核实：同一原地址在等待两秒后只变化采集时间，旧比较实际拒绝；修复后原C05提交100吨需求成功，保留原已存快照并产生一份首份额。地址版本变化和当前地址读取权撤回仍拒绝，恢复不写业务。仅复验该实际接点，原未指定／指定企业主线及回滚证据复用；最终2008源码、三份内存声明均0诊断。地址仓储及Task仍为明确内存夹具，真实SQL、HTTP／Guard和页面未验。

本片沿原Core只开放本人客户需求提交。企业代录须先取得原业务域正式代录方法和权威，不能将operator转成client或据企业岗位代他人提交；该正式要求仍有缺口。后续两种项目模式继续消费原已提交份额，本工具不另造项目、价格或接单状态。

必要验证沿正式公共源码出口为2008源码、0诊断，三份声明只在内存生成。原本人100吨需求在未指定／指定企业路径均产生一份首份额、分别0／1项询价，准备及原号恢复零业务写入；指定企业路径的收据／批准证明失败整体回滚，真实企业修订变化拒绝，当前本人读取权与Task撤回各自拒绝。经营人员或另一客户不能代本需求提交。840份真实源码的运行使用明确内存仓储／Task／批准夹具及原离线守卫，不代表真实SQL、HTTP／Guard、页面或完整Task宿主；无新增落盘测试脚本、临时目录或编译产物。

## 原变更申请提交批准参加者

[change-submission.ts](change-submission.ts)提供`createChangeSubmissionParticipant(exceptions.changes, clock?)`、`createChangeSubmissionProposal`和`createChangeSubmissionApprovedCall`。prepare接原`ChangeSubmitInput`，由原服务核本人草稿、客户／经营企业申请权、合同／计划／货物／委托来源和已保存的影响依据；返回闭合`OriginalChangeSubmission`及fingerprint供原Task持久化。T36/version=1只提交该原变更或取消申请，不能代客户确认条款、实施合同、释放外部资源或办理退款。

原`ApprovalEffectSource<ChangeSubmissionBinding>`须由中心按真实Task、当前发布和持久来源供给；本模块不构造批准或恒真来源。提案绑定准确task/proposal/action/operationId、租户、受众及草稿版本。execute在原`withMultimodalNative`内重核当前身份和数据范围，比较完整原草稿及稳定影响；只排除当前影响的`evaluatedAt`观察时钟，原草稿中的时间、真实修订、数量和承诺仍参与核对。原C05消费、`changes.submitIn`、申请新版本、事件／审计／收据和批准commit同事务。

observe只按原命令读取已提交申请的准确历史收据；缺结果保持unknown，不换号重提。执行权限或Task撤回后，仍有当前原读取权才能观察；成员／本人合同读取权撤回即拒绝。没有匹配批准消费的既有提交结果不能自动补认。中心包装原`TaskRegisteredExecutor`并接入`confirmations["multimodal.change.request.submit"]`后才可发布，默认不提供R2普通invoke。

必要验证沿正式公共源码出口：两个业务入口的完整noEmit为2007源码、0诊断，三份声明仅内存生成。原客户与经营企业分别走save→prepare→原C05提交→同号观察／恢复，提交只生成原申请版本与一项消息，不改变合同、货物、计划、运单或运力。原收据和批准结果证明失败整体回滚；真实来源变化拒绝，等待时仅当前观察时间变化仍可提交；当前成员、本人读取权或Task撤回按各自边界拒绝。运行加载840份真实源码，使用明确内存仓储／Task／批准夹具和原离线守卫；真实SQL、HTTP／Guard、页面、完整Task／Runner发布和取消／退款实施未验。没有新增落盘测试脚本、编译物或后台服务。

## 原异常提交批准参加者

[incident-submission.ts](incident-submission.ts)导出`createIncidentSubmissionParticipant(exceptions.incidentDrafts, clock?)`的`prepare/execute/observe`。prepare接`PrepareIncidentSubmitInput`，从原服务读取准确草稿及当前来源，生成`OriginalIncidentSubmission`和fingerprint；不由模型填写previewHash。MM21把它保存为原输入/预览来源，再用`createIncidentSubmissionProposal`生成C05单动作提案，原工具为T29/version=1。

人工批准仍走原`createPublicAiApprovalPersistence`。`createIncidentSubmissionApprovedCall({persistence,held,source,proposal,original})`只能取得该原持久批准的attachEffect，校验原task/proposal/action/operationId。`source: ApprovalEffectSource<IncidentSubmissionBinding>`须由中心从原Task、已发布工具和持久来源复权，并在`assertCommitted`核准确原异常收据；本模块不提供恒真来源。

execute先核原身份、版本、来源及批准，再沿原`withMultimodalNative`取当前根仓储登记的Native；原C05 prepare、`incidentDrafts.submitIn`、原消息/审计/收据和批准commit同事务。当前数据范围变化拒绝提升；没有匹配批准消费的既有业务结果不能自动补认。恢复先核原批准结果引用及原业务收据，不再次建立异常；普通observe只读原收据。中心将该参加者包入现有`TaskRegisteredExecutor`后才加入`confirmations["multimodal.exception.submit"]`。

## 原本人签收批准参加者

[delivery-submission.ts](delivery-submission.ts)导出`createDeliverySubmissionParticipant(exceptions.deliveries, clock?)`、`createDeliverySubmissionProposal`和`createDeliverySubmissionApprovedCall`，形状沿T29。prepare接原`DeliveryReceiptInput`，读取原交付、真实收货授权、合同/末段计划/运单、逐行原位置/冻结修订及本次实测/签署输入；模型不能推断送达、计量、责任或补造签名。原服务先验完整数量和计量，批准时保存准确预览，执行前同事务重新比较。

T51只允许client/user原获权收货人，原客户成员与授权仍由业务服务核，企业手工登记外部原件不进入该工具。`source: ApprovalEffectSource<DeliverySubmissionBinding>`由中心供真实Task/输入来源复权及准确原签收收据证明。消费与`deliveries.confirmIn(context, null, id, command)`、原货物移动、差异异常及一条`delivery_confirmed`事件同Native提交；读取走`observeConfirmationIn`，不重新移动。当前普通入口及本参加者仅支持原本人客户，其他获授权收货人专用入口仍待，不冒称已接。

## 原受托接受批准参加者

[commission-acceptance.ts](commission-acceptance.ts)导出`createCommissionAcceptanceParticipant(plans)`、`createCommissionAcceptanceProposal`和`createCommissionAcceptanceApprovedCall`。T34/version=1/R2保持原编号，输入只接受原平台内`accept`及操作号/修订/说明，省略`signedBy/signedAt`外部代录字段；旧null输入不符合原Core DTO，不能据此代他企签署。

prepare读取当前受托企业的原pending委托，核准确版本、已发出状态、原采购双方及逐行到期条款。预览沿原`SupplierCommission`投影保留双边约定价格与责任，不读取客户销售报价，不重算金额、补造旧条款或移动货物。发出/接受的当前资质、真实双方、合同生效与段容量仍由原`PlansCommissions.respond`办理时复核。

人工批准沿原C05持久类。根提供真实`ApprovalEffectSource<CommissionAcceptanceBinding>`，按当前Task/Run/Step、发布及精确持久来源复权，`assertCommitted`核同一原委托收据；本模块不造恒真来源。execute通过原登记仓储的Native调用同一个原应答服务，C05 prepare、委托修订、消息/审计/业务收据和批准commit同事务。`executeIn`加入Runner已持有的Native，不再进入业务事务；内部只绑定本次原读取/应答方法，不形成另一运输执行器。

恢复继续同一原操作号。已提交批准须与原业务收据关联一致，未决批准或缺匹配消费不重新接受。普通observe沿原完整命令和准确历史，只读原结果；当前接受权限或Task撤回不能变成换号重发。已接受历史缺本片的准确原输入/条款，仍走原普通委托收据读口，不补造批准。本片是人工逐项接受，企业预授权自动路径仍须原政策参加者。

根负责人需将该参加者包入原`TaskRegisteredExecutor`的`phase=confirmation`，仅加入`confirmations["multimodal.commission.accept"]`，并提供持久原输入、当前身份/批准来源与成果字段/用途门禁。资产增加本helper；普通委托应答、表、权限及菜单保持原接点，没有新操作账、资金动作或迁移。

### T08企业原询价与报价纯预览

当前Task明确设置`quotePreview: "operator_original_sources"`并提供同一Native的原`orders/billing/benefits`后，T08/version=1/R0才进入贡献。[QuotePreviewInput](contracts.ts)保持原编号和两个闭合分支：询价传原ID／修订及原`CalculateBilling`销售条件；报价传原ID／修订和候选券ID。客户不能借该输入获得企业内部计价权，未装配时默认不注册。

[quote-preview.ts](quote-preview.ts)读取本企业原询价／份额或报价并复核修订。询价沿原`billing.calculate`试算，普通报价编辑的“核对原计价”也使用这一原入口；无已保存计价的报价草稿同样只读试算，草稿保持原样。已有报价计价则保留自己的原版本，候选优惠调用原`benefits.preview`并核准确报价、客户、选券与同一计费依据。未保存报价的候选优惠参加者尚未接通，返回缺项，折后金额保持未知。

金额和已知部分直接取原Core结果，费用行按Task限额分页，保留全额／总行数及更多标志。税务与费用依据只投影原版本，计量条件不充当实收证据；不释放完整券预算、内部配置证据或联系方式。读取结束再次核原对象，成果仍走当前Task复权和字段／用途门禁。普通导航指向已登记的本企业询价／报价详情，不新增页面、HTTP、操作账或金融执行器。

客户需求草稿的公开销售试价、未保存报价的原候选优惠参加者、真实Task／发布及宿主装配仍待完成；不使用企业身份或伪造报价ID补这些来源，不据本企业分支判T08全部交付。

### T06企业原合同线路观察

`RouteCompareInput`复用[原线路查询合同](../../optimization/route-contracts.ts)。中心仅在当前Task已装配同Native `services.routes.preview` 后设置`routeComparison: "operator_confirmed_contract"`；未设置时贡献仍为原12项R0/R1，不注册T06。设置后为13项R0/R1、13项R2定义，T06/version=1/R0保持原身份。缺服务时拒绝，不返回空成功；客户受众在读取前拒绝，不用企业采购条件填客户销售投影。

`compareRoutes`调用[MultimodalRouteSearchService](../../optimization/route-service.ts)原权限和合同范围，按原Task的maxSourceRows裁剪本页候选及逐段摘要，保留总数、分页、来源时点/摘要、未知成本和待核条件。调用前后及release后共三次复权，原发布/权益/用途门禁仍由authority和release负责。只返回具名`route-search-create`普通入口，不保存观察、不生成计划或资源占用。当前仅已确认合同内的企业查询，询价前范围和客户公开销售视图仍缺。

`TRANSPORT_TOOL_GAPS`保留T06询价前范围/客户销售投影、T08客户公开试价与未保存报价的候选优惠来源、T14获权附件提取、T33正式接单，以及T49/50的当前Task、持久化和宿主接点。T33不能映射询价受理，已完成本方受理的订单应读原结果。T03独立运营全局读权、T04完整下一步及账票结算解释、T05企业最新ETA及客户ETA/异常的完整来源和T09业务员代录仍须各原权威补齐；两种项目实物读取的真实Task装配仍待完成。

原订单当前状态为`received/customer_confirmed/cancelled`：`receive_inquiry`在报价前登记本企业受理，`accept_quote`登记客户成交。T33的既有流程结果可沿明确装配的T04读取原受理与成交凭据；当前R2发布和执行接点仍待接入，不新增客户成交后的第二次接单状态，不把T34供应商接受替代它。

### T04企业原项目实物说明

当前Task明确设置`projectCargo: "operator_original_ledger"`后，原企业项目输入可在`section: "cargo"`中附`physicalCargo`，选择余额、保管位置、预留或隔离，并绑定准确项目修订。默认不提供该字段，旧货物节继续显示合同分配，同时明确`contract_allocations_not_physical_ledger`，不把合同100吨当成已经首接或交付100吨。

[project-cargo.ts](project-cargo.ts)复用[原项目服务](../../transport-plans/project-service.ts)的`overview/ledger`，当前协调企业才取得项目共同余额；分段合同企业只读取本方保管、预留和隔离，不能借模型请求取得他企实物或完整余额。原数量、单位与守恒结果直接取Core，不在Agent重新求和。四节按Task限额分页，保留当前授权总行数；预留、隔离和物理保管分别显示，不推定已装载或货主已签收。

读取前后核原项目修订、合同/计划范围和当前Task权限，结果继续原字段/用途释放及具名项目导航。客户项目仍使用本人原投影，企业开关不扩大客户读权。没有新增HTTP、业务写入、货物账或R2接单动作；原服务与新增helper资产由PM按当前Task的同一Native装配，真实宿主与客户来源装配仍待完成。

### T04客户原项目与逐合同说明

原client Task设置`customerProjects: "customer_owned_project"`后，T04/version=1/R0才公布`kind: "customer_project"`、原`shareId`及项目修订。原[项目读取](../../orders/projects.ts)核本人份额和当前项目；未配置或历史单主承运仍回原合同说明，不能生成虚构项目。旧订单/企业项目输入及默认贡献保持原样。

[客户项目参加者](customer-project.ts)只读原配置数量、模式和协调企业原答复。金额与计划节按项目原合同引用分页，逐一调用原`orders.get(..., "customer")`并核同一客户/租户及项目关系；金额只取本合同原已接受报价，币种取同一原订单的`currency`，缺报价总额仍为null，不合计跨币种或复制企业采购价。当前正式订单合同的币种仍是原CNY约束。计划节还须提供T05相同的`services.customerTransport.read`，保存每合同当前计划版本及一票有界原运单观察，保留总数和更多运单标志；独立服务合同不冒充运输进度。配置量不表示物理货物台账，计划与运单摘要不推定全项目交付。

原[本人运输读口](../../orders/customer-transport/service.ts)可在查询中明确附`expectedProjectRevision`：仍先核本人合同、当前客户成员和订单修订，再通过可选第四参加者`projectCargo.ledgerIn`读取同一Native的唯一项目账。只返回原货主项目的逐行余额，不返回企业位置、经办人、采购价格或客户材料。默认查询不读取项目实物，未装配参加者、历史无项目合同或来源变化拒绝，不能填零。

当前Task已接这个真实来源后，可设置`customerProjectCargo: "customer_original_project"`，使T04本人项目的货物节读取原物理余额；未设置时保留配置数量。参加者只用一个已获权原运输合同作为本人项目入口，不将每个直接合同的100吨相加为200吨。原修订、Task复权、限额分页与成果门禁继续保留。根负责人需将原`transportPlans.projects.cargo`接到本人读口的第四参数，并沿原场景设置开关；路由仍是`my/transport/orders/:id/progress`，没有新的权限、账或迁移。

读取前后重核本人项目及修订，各合同继续当前Task复权，最终结果沿原`release`字段/用途门禁。普通入口复用已登记的`transport-project`及原份额定位，不新增HTTP、权限、操作账或客户模型调用。根Task与资产登记由原负责人装配，未提供真实计划来源时该节拒绝。

本人运输的[原执行器](../../orders/customer-transport/agent.ts)默认仍接T05；明确提供`project.readIn/authorizePublishedIn/assertReleaseIn`后才接纳T04。读取复用本模块原项目说明，输入、原Step、当前租约和发布在同一Task事务内重核，成果释放后再复权。T04缺省不开放，不能把T05运行证据算作T04通过。

[原计划准备器](../../orders/customer-transport/agent-plan.ts)按已保存输入选择原T04或T05，仅允许同一`multimodal.shipper`场景中准确发布的工具。T04登记`transport-t04`原输入及`multimodal-t04`计划依据，T05保留原定位、摘要和请求返回形状；保存计划失败时原输入同事务回滚，回读原计划不再次登记输入。当前发布撤回拒绝新办理，获权的原登记仍沿`read_step_terminal`核对。

[持久Runner](../../orders/customer-transport/agent-runner.ts)通过可选`project: { readIn, assertReleaseIn }`接这一个原只读步骤；发布核对由同一计划准备器提供。`readIn(tx, subject, input, maxSourceRows, control)`必须从当前Task的同一Native取得真实Core本人项目／逐合同服务并消费`control.revalidate`，不得另开普通HTTP或把subject字段当客户自授权。官网场景发布、原请求／Task创建、宿主服务和成果用途门禁仍由根负责人装配，真实宿主运行尚未验；项目物理台账及完整账票解释继续保留缺口。

### T05客户原合同进度

原client Task提供同一Core的`services.customerTransport.read`并设置`customerTracking: "customer_order_progress"`后，T05/version=1/R0才公布`kind: "customer_order"`输入，接受原`orderId`及[客户进度查询](../../orders/customer-transport/contracts.ts)的订单修订和分页。不提供该接点时保留原箱货输入；客户输入不能携带企业、整个项目、资源、任意期间或ETA定位，企业Task也不能使用本人分支。

调用[原客户进度服务](../../orders/customer-transport/service.ts)核本人订单、当前修订及每票历史运输依据，沿其销售合同范围过滤草稿、逆向和无分派取消单。返回本合同原计划、运单状态及实际装发到时间，运单页与计划段摘要均受Task的`maxSourceRows`限制，并保留总数与后页标志。工具再次核原订单/修订、分页数量及唯一运单，不从当前计划嫁接旧运单，不补位置、ETA、签收或全项目交付。

结果继续经原调用前后和`release`后的三次Task复权及字段/用途门禁；普通入口使用已登记的`transport-order`本人订单详情，其中已有普通运输进度组件。根Task/Runner和客户端发布由原负责人装配，未注入真实服务保持拒绝，不新增HTTP或另一客户读权。

### T05企业原ETA观察

当前同Native装配`services.etas.get`后可设置`etaTracking: "operator_saved_observation"`，沿原T05/version=1/R0追加可选eta观察定位及分页。未设置时工具贡献仍公布原闭合`BaseTransportTrackInput`，含eta请求在执行前拒绝；不增加新工具编号或发布。企业全合同查询才可附ETA，客户、局部运单/资源及期间筛选拒绝此扩展，避免用完整计划观察扩大局部轨迹范围。

读取先走原`containers.track`，再由`etas.get`复核当前企业、合同及历史来源权限。输出只保留计划/观察版本、实际/预计/待核、承诺/计划/预计到达、观察时点及有界批次摘要，明确`freshness: saved_observation_not_recomputed`；不把历史观察当实时ETA，不重新保存或占用。Task调用前后和release后仍复权。T06同时返回实际排序方式、权重与企业配置版本，沿原RouteSearch验证，不能用当前配置替换原输入。

### T07资源时段观察

原Task提供同Native `services.capacities.observe`后，可设置`capacityObservation: "operator_resource_window"`。T07/version=1/R0保留原趟次输入，并增加资源版本、方式、起止时段和单位的闭合查询。未设置时贡献只公布`TripCapacityCheckInput`，扩展请求在执行前拒绝；未接服务不返回空成功。企业与政府仍沿原operator业务读权，客户不能使用该入口。

结果消费[原容量观察服务](../../optimization/capacity-service.ts)，显示确认／占用／剩余／待核、安全限制、观察时点和来源摘要。限制说明按Task的`maxSourceRows`分页，保留总数和截断标志；原服务最多投影50项说明，超出部分回普通资源资料核对。具名入口指向同企业`capacity-observation-query`，原趟次请求继续指向原运单入口；不接受模型URL、不保存观察或预留资源。

### T49待核物流材料与T50批准提交

原Task装配`services.eventDrafts.save`并明确设置`eventDrafts: "operator_original_draft"`后才公布T49/version=1/R1。保存沿[原草稿服务](../../waybills/event-drafts/service.ts)核当前承运企业、作者及全部同趟运单，固定合同、项目、计划、委托修订和货物量；保存后仍为待核材料，不推进物流、货物或资源占用。成果只指向具名`transport-event-draft-detail`普通入口，原字段与用途门禁仍由Task的release承担。

[event-submission.ts](event-submission.ts)导出`createTransportEventSubmissionParticipant`的prepare/execute/observe，以及原提案和approved call工厂。prepare通过[TransportEventDraftSubmissions](../../waybills/event-drafts/submission.ts)读取本人草稿和整趟当前来源，计算预览摘要；中心持久保存准确来源后生成T50/version=1、single_action、stop_and_reconcile提案。人工批准沿原`createPublicAiApprovalPersistence.attachEffect`，原task/proposal/action/operationId必须一致，不能从请求自行声明批准。

execute从原`withMultimodalNative`取得当前仓储登记的Native，在同事务内重核本人、企业范围、草稿及整趟来源，消费原C05批准，调用原`WaybillTrips.depart/arrive`并保存草稿提交关联。原资源、安全、箱货、货物阶段、消息及唯一WaybillReceipt继续由原服务负责。中心提供真实`ApprovalEffectSource<TransportEventSubmissionBinding>`，其assertCommitted须核原运单收据及匹配的草稿关联；缺来源或执行器不开放R2。原号恢复同时核批准消费、草稿关联、全部运单和趟次的准确历史发生证据；unknown只保留原号观察。

原Runner须先在这一个Native上持有Task授权及Run租约，再将已授权的同一principal/store/access交给`participant.executeIn(context, call)`；该入口不新开业务事务或取得Task租约，原`execute(principal, call)`仍沿既有业务执行器。C05的`withHeldAiTaskTransaction`在prepare/commit前核已有持有关系，普通`createPostgresMultimodalExecution.run`另开的事务不会自动取得该关系。Runner沿原严格Task事务边界进入并保持租约；ApprovalEffectSource.resolve只重新核当前Context，业务结果证明由assertCommitted核原收据和材料关联。这个原Runner接点尚未完成真实宿主装配／实测，不改原Native登记或租约门槛。

当前新增工具尚未在MM21及普通宿主完成核收。T29/T50/T51已有本模块批准参加者，真实来源与Runner仍待中心；其他R2继续保留明确依赖。不以定义、类型检查或拒绝路径称工具通过。真实SQL、认证HTTP、页面和业务验收仍须由实际宿主核收。

### T04本企业原受理与成交凭据

当前原Task明确装配 `orderAcceptance: "operator_original_receipt"` 后，企业运输合同说明从原 `orders.acceptance.read`附两笔受理／成交办理号及准确历史修订。原Core先核本企业、当前成员和权限，再核唯一收据、正式报价及不可变历史；缺来源明确待核。默认不读，客户或独立服务不借该开关取得企业经营读权，结果仍经过原Task复权和成果释放。

原合同的 `receive_inquiry` 与 `accept_quote`是不同历史事实。该读取提供可信的既有流程结果，不创建客户成交后的第二次接单，也不把T34供应商接受替代T33；T33原R2/当前发布及执行接点仍须按正式依据单独接入。
## 原正式报价发出与派单批准

[报价发出参加者](quote-issuance.ts)从原待审报价、受理合同、需求、询价、份额、客户和收款主体读取准确来源，复用已计价行及项目范围。[派单参加者](waybill-assignment.ts)沿原草稿、趟次、合同或委托、逐行位置、容量及安全核定输入；普通货物读free_node，铁路大宗读同一原预订尚未分配的货物预留，避免把已有预留误判为无货。prepare只读，不发报价或占用货物。

两个参加者分别提供原提案、批准调用和prepare/execute/observe工厂。T31与T35保持version=1/R2，原C05持久批准绑定Task、proposal/action、operationId及来源摘要；同一已登记Core Native重核来源后，分别调用OrdersQuotes.review(approve)和lifecycle.assign。业务结果、事件、审计、原收据与批准消费共同提交或回滚。客户接受、装载、发运和签收保持各自原动作，不由批准结果推定完成。

原号观察核当前本企业办理人、原动作指纹及准确历史结果；缺结果保持unknown，不换号重做，不补认缺失的批准消费。当前写权或Task撤回拒绝新执行，合法本人读取权仍可核原结果。原字段顺序与指纹表达式不变。中心须提供真实ApprovalEffectSource、TaskRegisteredExecutor、当前发布及成果门禁后才登记confirmations，默认没有普通R2 invoke，也不授持续自动政策。

## 承运商原R0／R1持久Task参加者

[task-tools.ts](task-tools.ts)提供createOperatorTransportTaskExecutor及prepareOperatorTransportTaskInput。输入、原风险和显式开关复用[contribution.ts](contribution.ts)的transportReadToolDefinitions；R0为readonly，R1为idempotent，R2不从此入口注册或派发。规范化只供原Task计划保存输入与指纹，不授发布或业务权限。

执行逐项核原Task／Run／Step、owner、租约和fencingToken，读取同范围aiTaskActionInput中的规范化输入、有效期、注册依据与发布修订。宿主供给真实authorizePublishedIn，当前发布的能力只能是已装配上界的子集，客户输入不从operator入口开放；发布、身份与输入在调用前后及成果释放后复权。

宿主的withCoreCallIn须从同一个登记Native构建原CorePrincipal、业务AiExecutionContext、services及原revalidate/release；公共Task身份不携带运输地点授权，不能直接提升为业务全范围。执行器核仓储Native与Task事务相同，然后调用原贡献一次。原Core字段／用途／文件ACL release之后还须通过assertReleaseIn，任一门禁失败使同Native草稿、消息／审计及原收据整体回滚。读取与草稿仍由各原业务服务核企业及对象权限，不新增操作、数量或资金账。

根负责人须登记该资产并接真实承运商场景发布、持久输入／计划、Task计量Runner及三个同Native来源接点。当前公共createPublicAiTaskMeasuredRunnerPorts不接纳confirmation阶段，R2原批准参加者仍有公共Runner依赖，不能借此R0／R1入口绕过；缺已发布工具或业务参加者保持不可用。

必要验证：固定前置组合的三入口完整noEmit为2016源码、0诊断，三份公开声明仅在内存生成；原订单读取、原计划草稿和唯一原收据、三类事务回滚、发布撤回、释放时Task撤权、原fencingToken及异Native拒绝均已核。运行802份真实源码，身份、发布、Task存储／租约和业务仓储为明确内存夹具；类型标注后两文件的实际JavaScript与冒烟版本完全一致，复用同逻辑证据。真实SQL／HTTP／Auth／页面、完整Task计量Runner／输入计划／重启恢复及全部工具实际发布仍待根负责人装配，不将本片视为MM22整体完成。T09当前业务员代录仍未接，operator不能借本人需求输入执行。

## 承运商原请求、步骤输入与计划登记

[task-plan.ts](task-plan.ts)提供prepareOperatorTransportOriginalRequest、readOperatorTransportTaskPublication和createOperatorTransportTaskPreparation，仍使用原multimodal.carrier/version=1。规范化请求只含按顺序排列的原工具与闭合输入；R2和任意动作不进入此计划，T09业务员代录未接时拒绝。R1保留输入中的原operationId，重复操作号不能占两个步骤，不另建意图或重新生成办理号。

原Task的inputRef/revision/hash必须匹配同scope、owner、audience和场景的aiTaskOriginalRequest。原aiTaskPlanPolicy及逐工具真实发布／权益共同形成摘要和期限；readToolPublication须由宿主按当前身份、企业和对象提供，缺源不写计划，安装能力上界不能代替当前发布。工具能力合同从[task-tools.ts](task-tools.ts)复用；公共Task本身仍不带运输地点授权。

prepare只返回原Runner的准备函数，在其持有的计划事务中写aiTaskActionInput，并调用原plans.savePlan；逐步输入和计划同事务提交或回滚。registration/authorizePublishedIn逐项核原顺序、注册定位、工具／输入摘要、计划和当前发布，不能用另一个步骤的输入。resolveOriginal只读取已存原计划／输入并核不可变请求，不登记、不重新授权；政策撤回或原输入过期不等于未执行。实际业务、原成果门禁、Task计量／完整Runner以及场景创建仍须由宿主装配，当前本片不执行运输或连接外部服务。

仅payload与contentHash写入原请求；返回的actions工具定义供服务端准备使用，不序列化为请求或模型成果。必要验证：三入口完整noEmit为2026源码、0诊断，三份声明只在内存生成。通过原createPublicAiTaskRunnerResources的plans.savePlan完成两步输入／计划正向、原计划重读不重插、逐步授权、三类只读／撤权边界及失败整体回滚；859份真实运行源码。身份、发布、Prisma数据／租约为明确内存夹具，业务／模型effects调用为0。完整步骤登记、成果计量Runner、R1原收据／unknown证据、实际场景创建、真实SQL／HTTP／页面仍待后继，不将本片或默认只读步骤证据视为R1实际履约完成。

## 承运商原计量Runner与R1收据证据

[task-runner.ts](task-runner.ts)提供createOperatorTransportTaskRunner，组合原公开Task计划、步骤、计量、资源和结果流转，消费前述原请求／输入与Core调用参加者。R0用原读取证据；R1由[task-draft-evidence.ts](task-draft-evidence.ts)核原草稿收据与snapshot事实，开始记录POSSIBLE，完整原计量和草稿事实一致后记录committed。该事实表示草稿已存，不表示成交、派单、发运或签收。

readDraftObservationIn须在同一Native核当前Core权限、原命令及收据和不可变对象；事实按本Core资源种类、原对象修订与时间定位。不确定办理只能读原artifact／计量及原收据；无收据不产生not_dispatched，未派发状态须有原持久证据。recover只走原Runner的recovery分支，已存步骤和操作号保留，不重新prepare或调用保存；不完整artifact仍保持unknown及原占额，原业务已存与Task资源结清分别展示。R2与模型步骤不从这个工厂注册。

真实场景创建、逐工具发布／权益、原Core调用／成果门禁和草稿收据来源由宿主明确装配；缺源不可执行。正式包资产与宿主登记仍由根负责人负责。

必要验证：三入口完整noEmit为2029源码、0诊断，三份公开声明只在内存生成。原公开Runner／步骤／计量／累计资源仓储与原OrdersService读取、PlansVersions.save完成两步正向，Task与两步成功，R1原草稿事实为committed，资源结清；原合同和货物账未变。原存储COMMIT失应答后Core草稿已存、artifact未完整计量，同号recover保留unknown／POSSIBLE与原占额，不增加Core调用或写入。完整artifact接续另用明确历史Step／Task状态快照验证：artifact、计量与Core收据沿真实原方法产物，写权撤回仍仅核原结果、不重发。运行880份真实源码。身份／发布、Prisma内存数据和历史状态为明确夹具，未连接真实SQL／HTTP／模型；实际signed Auth／Core宿主、页面、完整所有工具发布、未派发失败证据与生产重启仍未验。

## 原草稿收据的同事务读取

[draft-receipts.ts](draft-receipts.ts)的createTransportDraftReceiptSource为前述Runner提供readDraftObservationIn，复用原报价、合同计划、项目计划、异常草稿及物流材料的权限、操作号与历史校验。原Task输入、保存命令指纹、准确历史修订和当前读取关系共同成立才返回draft_only及snapshot；历史时间取已存updatedAt，当前对象已进入后续状态也不能抹掉原草稿保存事实。原Step持久行只投影本读取合同所需字段，状态和关系字段不作为新授权。

withCoreReadIn由宿主在传入Native内取得真实Core主体、业务access和原服务，并在读取前后复权；本参加者核仓储登记的Native与Task事务完全相同。Task的地点列表不授运输数据范围，客户及监管身份不能取得本企业经营结果。本参加者只交最小收据定位与事实，不向模型释放原合同、报价或客户材料。原物流指纹沿[原材料服务](../../waybills/event-drafts/service.ts)提取的同一函数，保存字段、顺序和SHA规则保持。

无收据返回unavailable，原动作／输入冲突或历史不符拒绝；不会保存、换号或生成not_dispatched。政策草稿的正式独立仓储与收据域尚未接齐时同样不可用，不能借plan_eta或宽表草稿判成功。未派发失败证据、真实场景创建及发布、Core读取参加者和新文件的包资产登记仍须原负责人接入，R2不由此读取工厂注册。

必要验证：当前固定父与本四文件候选的三入口完整noEmit为2004源码、0诊断，三份公开声明仅在内存生成。真实原保存服务与公开Task／Step／Runner／计量／累计资源方法已核报价、合同计划、项目计划、异常草稿和物流材料：原保存及收据每笔2次业务写入，两步效果NONE／COMMITTED，步骤占额结清，原合同和货物账未变化。合同计划另核撤Task办理权后的原号读取、缺收据、指纹冲突与当前撤读权，观察不新增业务写入。运行881份真实源码；企业／客户、项目已成交依据、趟次、发布与Native仓储为明确内存快照夹具。真实SQL、认证HTTP／Guard、正式运营宿主／页面、全部工具发布、未派发失败证据及生产重启仍未验。

## T14原检验草稿的材料参加者

[inspection-drafts.ts](inspection-drafts.ts)提供prepareIn／executeIn／observeIn，[输入与原准备结果](inspection-contracts.ts)闭合现有资源检查及货物检验草稿的范围。调用者须已取得原R1 Task准入，并在同一Native提供当前Core主体／access及read、write分别复权；本参加者核原Task输入、当前范围、原模板与草稿摘要。公开prepare只给模板字段、材料定位及待核值，不返回完整业务记录。

原完成模型步骤及当前附件ACL／用途由InspectionExtractionSource.readPreparedIn／assertSourcesIn真实读取。输入只带原preparationId，不接受模型自报已批准；本参加者不派发Gateway，不把缺结果、取消或到期推定为可重跑。字段必须匹配原模板及单位，保留位置和置信，始终requiresHumanReview；值只填原observations，不替换数量、对象、采样人／时间或隔离。

执行沿原resource-safety.save或handovers.save_quality保存草稿、元信息及原收据；元信息不形成新文件账／操作账。observe只读取原输入、保存指纹及准确历史，未有原收据为unknown，不重填或换号；撤写权后仍按当前读权核原结果，不再消费模型／文件来源。

必要源码检查为四入口2035源码、0诊断；三份公开声明仅在内存生成。原检查与货物检验方法正向及原号恢复通过，货物场景沿原计划确认和实际首接100吨；收据失败、保存后来源复核失败均回滚完整Core状态，货物／合同及原隔离不变，数字字段不生成正式评价。身份、Task输入、Native仓储、已完成模型及文件结果为明确内存夹具；未执行真实Gateway／文件、SQL、HTTP或页面。T14仍保留在不可用目录，正式图像能力、附件绑定、原模型结果／计量、Task登记／成果门禁、普通原件及置信展示、完整模板／目标入口仍需原宿主接通，不能把本原业务参加者算完整T14或MM22交付。

## T14检验文件的原业务参加者

[inspection-document-authority.ts](inspection-document-authority.ts)提供authorizeIn，复用原资源检查及货物检验的文件业务依据。当前Core主体、数据范围、服务、仓储和Native必须一致；各分支只需要实际存在的原服务，缺服务明确state_conflict。新增文件须当前原草稿，登记后的读取仍沿原企业读权，不以模板当前失效取消原历史事实。

[业务定位](../../resource-safety/material-document-contracts.ts)由真实对象及录入企业产生，返回对象不是文件或外发授权，不能接受客户端回填作为准入。根附件宿主必须在每次原动作的同Native调用本参加者，再核公共文件ACL／用途及原版本。它不读文件、不派模型、不写草稿或收据；原检验材料场景、当前文件权威、图像模型完成结果／计量及Task生产者仍待真实装配。
