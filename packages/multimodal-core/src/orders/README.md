# 询价、报价和合同

[企业询价详情](../../admin/orders/detail.tsx)沿底座业务页引用交给询价准备技能，仅限获权在岗经办人和已核范围的有效运输邀请。引用不包含询价原文、客户资料、地址或报价，不会自动受理、发价或调度。宿主未提供引用组件时沿原手工操作。

[企业询价列表](service.ts)按原需求号或份额号在服务端分页。[仓储](postgres.ts)批量读取本页邀请对应的份额、需求和项目，摘要仅显示分得的货物或服务及数量、当前服务范围和时段。撤回的邀请不附摘要，已关闭的份额不补当前时窗。操作前仍回原详情复核份额树、节点和权限。

[企业询价详情](service.ts)只从受邀企业的原份额读取货物。未成交的受理和报价入口不返回直联信息、门牌或服务附件。[项目范围](projects.ts)按原配置、合同范围版本和原节点版本给出服务起讫、时段与方式。单主承运显示全程，分段直签只显示本范围。整票要求仅供核对，不能代替本段报价或其他企业承诺。受理后按本企业及原份额定位原订单，进入详情仍复核当前读权。已关闭份额不按当前线路补历史范围。

报价选择收款账户走[原询价接口](http.ts)的 ordersQuoteCollectionChoices。业务岗须有原订单读权和办理权，服务按当前企业、已受理询价及可报价份额核对，只给本方已核验人民币账户标识、银行与尾号。保存时仍由[报价服务](quotes.ts)重新核定账户，不授予财务目录查询或管理权。

[平台分派](demands.ts)须有运营范围及询价分派权，选中的物流企业逐一核对。企业办理按[原服务](context.ts)核对在岗、操作权限和单据状态。平台与监管账号不能代企业受理、签约或审核报价。货主通过官网确认原报价。

[企业询价读取](service.ts)仅给货物份额、区域和节点等询价资料，隐藏详细地址、姓名、电话及独立服务的原材料引用。企业列表和详情中的预受理单、未成交报价均移除地址簿快照，报价同时隐藏客户档案中的联系字段。成交企业从获权合同读取履约资料。客户本人和内部计价仍沿原快照。

[客户适配](client.ts)的每次prepare只允许派发一次写请求；首次发出后，无论响应丢失或再次点击，execute保持原reference并只调用本人原号读取。结果未找到继续unknown，不能换号重发；页面寿命和当前本人身份仍在每次调用前后核对。

原成团失败解除在保存根收据后、同一Native提交前处理原已消费权益：仅`unstarted_no_custody`调用`benefits.returnForCancellation(store, access, enterpriseId, reservationId, operationId)`。原解除操作号作为取消来源，结果须回链同一租户、企业、订单和占用；参加者缺失、来源不符或返还失败均回滚原解除、重订份额、运输取消、索引及权益。普通同号恢复只读原结果，不再次返还。

[原工作流](context.ts)的提交前参加者只在新办理且根收据已保存后调用，便于[真实权益来源](../benefits/trunk-failure-source.ts)复核原取消；不新开事务或独立操作账。`OrdersDependencies.benefits`显式声明可选`returnForCancellation`，有实际消费记录时缺此方法即拒绝。已首接退回且仍有已消费权益的合同，当前取消来源未接，整笔解除保持拒绝；不能冒用完全未履行来源返还。实际退款仍是独立原路待核义务。

本消费必要验证使用原Orders、Waybills、Plans、BenefitsTransactions及原reservation/cancellation来源，在明确的已成交合同／券前态夹具上运行：真实计费100+9=109、10元券折后99；无实收解除同时返还该券，同源返还记录与根操作号一致，同号重放不再调用返还。券／返还写入失败时根收据、份额、原取消、索引和权益一起回滚；根收据失败先于权益调用，缺参加者拒绝。客户原号读取及已实收退回不误用来源已核。最新受影响3个服务／契约入口noEmit为1320源码、0诊断；仅内存与源码证据，真实SQL／HTTP／Guard、宿主、浏览器及退款未验。

## 原成团失败的条件解除

[trunk-failure-release.ts](trunk-failure-release.ts)沿原报价已经接受的成团失败条款办理，不伪造事后双方确认。`orders.trunkFailureRelease.release`在项目／份额锁及原订单事务内消费[真实运输参加者](../waybills/trunk-failure-release.ts)，保存原合同取消、唯一重订子份额和原路退款待核义务；签约量、已接受父份额、项目货源及其他独立合同保留。[原收据校验](trunk-failure-receipts.ts)核父子操作指纹、合同／项目／份额历史，原号回查不重新读取当前失败或重发动作。

当前仅支持期限内足量、同单位的明确订舱拒绝，以及已核无实收、无保管／交接承诺的整份合同。部分申请失败、其他有效干线合同、未决或无法归属的订舱、已接受外委、已装载／发运都不能据此解除。已实收但未发运仍需原卸回／退回责任链；本接点不冒充这一分支完成。准确原预留由原取消服务处理，原资金参加者未消费前，退款金额为`null`、状态为`pending_original_payment_reconciliation`，不表示已申请或成功。

[trunk-failure-http.ts](trunk-failure-http.ts)独立声明原失败选择、提交及只读原号恢复三入口；须经原Guard、同Native和当前本企业权限装配。运输参加者的scope转换必须保留同一个store／access／principal，不能授跨企业成员权。[普通合同详情](../../admin/orders/detail.tsx)沿原表单选择失败依据、确认提交并保留原号恢复；选择不预先承诺可以解除，提交仍重核原条件。旧拒绝缺少持久原操作定位时明确待核，不反推或补造历史。[客户投影](projections.ts)不输出内部运输子收据、采购引用或办理人。自动事件触发、财务待办消费及根HTTP／Guard装配仍需后续接通。

固定候选按已提交成团前置与原订舱合同来源组合，另纳入共同计划按当前有效量过滤和校验的直接依赖；完整定向 noEmit 为 TypeScript 5.9.3、6入口＋11声明、2430源码、0诊断、退出0。固定源码运行覆盖原解除与委托取消、同号重放／只读恢复、父子收据失败整体回滚及唯一重订份额复权；原项目未补替代合同仍阻断共同计划。此证据不覆盖SQL、HTTP、实际页面、自动触发或财务退款。

普通办理增量另核完整类型图2430源码、0诊断，并从真实原订舱拒绝走只读选择→解除→原号恢复。选择结果不含联系人、外部原件或其他企业价格；当前成员撤回拒绝，旧定位或原收据缺失不产生可选依据。这是原服务内存核对，未打开实际后台或接入真实HTTP。

必要源码内存核对覆盖真实申请／拒绝→原条件解除→唯一重订范围、原自营委托取消、父子收据及审计失败整体回滚、同号只读恢复、部分失败及其他未决订舱保护、当前权限撤回。原报价与委托前态采用合法快照夹具；没有连接真实SQL／HTTP／支付或打开页面，未把原运力／实物完整释放链作为已验结论。

本模块承担MM05的客户需求、份额分派、企业受理、报价版本、客户接受、合同签署及独立服务履行。入口为[service.ts](service.ts)，通过[ports.ts](ports.ts)参加原Core事务；[postgres.ts](postgres.ts)保存业务版本、关系及唯一原收据。[http.ts](http.ts)提供显式路由定义及处理器，[后台贡献](../../admin/orders/index.tsx)和[客户业务适配](client.ts)是直接消费者。中心注册、真实依赖和迁移执行仍由专项负责人维护，当前源码不代表集成验收通过。

## 合同复磅容差

[条款合同](measurement-tolerance-contracts.ts)把企业明确约定的货物行、原名称、货物净重口径、原发净重基数及最大绝对净重差千分比保留在原`ContractTerms.measurementTolerances`中，没有默认阈值。普通[报价表单](../../admin/orders/measurement-tolerances.tsx)从本询价货物选择并填写，随原报价审核与货主接受进入合同；后台与[客户适配](client.ts)显示同一快照。独立服务不填写货物容差，旧合同缺项继续待核。

[原约束与读取](measurement-tolerances.ts)在报价保存及原提交／审核／接受校验中核本份额、名称与行唯一性。`orderMeasurementTolerance(order,lineId)`仅供已通过原订单读权的参加者读取原接受报价；原号、双方及需求份额关系不符或条款缺失时返回unavailable，不取当前设置补历史，不按阈值直接认损或赔付。

原服务内存核对经过货主项目配置、获明确需求池分派权的原人员邀请、企业受理／报价保存、真实`Billing.calculateIn`、审核与货主接受；100吨报价按明确规则材料算出100.00／9.00／109.00，3‰约定固化到原合同。客户原记录适配只GET显示同一条款。报价收据或接受事件失败时，报价、订单、项目、份额、需求及事件整体回滚；原号重放、撤权、重复／错行条款拒绝已核。节点、原资格、税务与已发布计费版本、仓储及外层事务为明确内存材料夹具；不代表真实SQL、HTTP／Guard、实页、计费规则发布或外部税务核验通过。

本前置只固化原合同约定。原发与复磅的毛／皮／净重、司磅时间、实际磅单文件关系、对比及异常冻结仍由运输／交接后继消费；附件场景须沿原公共文件ACL与业务对象接入，不能解析说明文本或URL补文件关系。

## 已定义的边界

- 同租户运输需求由原客户身份拥有，询价对象单独关联企业，不把公共待受理需求伪造为某企业业务。报价明确企业、原客户档案及真实询价关联，不向竞争企业投影其他报价。
- `validateDemandSplit`按原货物／服务行和单位核数量守恒；所有子份额完整覆盖父份额，父份额随后须在原事务停止独立成交。`payloadForShare`只投影本份额，部分拆量时不复制整份货值或不明重量体积。
- `validateQuoteForReview`核签约主体、客户、收款账户、时限、明细和付款节点。运价直接消费MM16 `BillingCalculationSchema`；优惠直接消费MM19 `BenefitReservationSchema`，不自建第二计价、权益或账务算法。
- `assertQuoteAcceptable`只检查已批准、未失效的明确版本和当前未成交份额。持久成交必须在同一原事务锁需求／份额、核当前资格与客户关系、核优惠、生成或确认唯一订单、固化快照、保存唯一原收据；不能只对报价行加锁。
- `evaluateContractGates`独立表达客户接受、真实签署、合同生效付款条件、发运付款门槛。净收款只接受原财务同范围事实；缺观察保持待核，付款不会自动签署或发运。独立服务无运输主单／运单，服务回执含争议部分在核清前继续占用合同范围。
- `repeatDemandDraft`只复制货物／服务、地址及偏好到待完善草稿，重新生成行标识并清空时间，不复制订单、报价、优惠、运单、付款、保险或税票成功状态。

## 原模块接口

`MultimodalOrdersService(execution, dependencies, clock?)`的`OrdersExecution.run`请求为`Omit<ExecutionRequest,'permission'> & {permission: OrderPermission}`。回调接原`OrdersStore`（Enterprise/Billing/Benefits/Profile同事务仓储及`orders`、`transportResources`）和`OrdersAccess`（原范围及当前`orderPermissions`、原计费、权益和资料权限）。原宿主仍锁当前身份、授权及本Core租户，提交前复权；模块份额`FOR UPDATE`、CAS和`UNIQUE(tenant_id,accepted_share_id)`共同保证跨企业唯一成交。不能另建Runtime或绕过原围栏。

MM16计价直接调用其已实现的`calculateIn(store,access,enterpriseId,input)`，不调用会开启另一执行边界的`calculate`。报价接受读取已审核销售快照，不按当前价格重算，也不要求普通客户获得企业计价权限。各费用销售税务主体须与签约企业相同。

MM19使用`BenefitsTransactions.reserveForQuote/acceptForOrder/releaseForQuote`同事务参加者。[sources.ts](sources.ts)导出的`orderBenefitSources.quote/acceptance`供原权益服务装配，实际从同事务持久对象读取；接受事实须同时匹配原份额、明确报价、原受理订单及当前客户。先保存本次事务内接受事实，再核销原权益，任一步失败回滚。无券时不会伪造权益占用；有券必须原权益参加者及当前权限就绪。`customerUserId`只沿原需求提出方，不由企业另指定获奖人。

`ordersOpenApiSchema`显式映射QuoteSchema、OrderSchema、OrderPriceSnapshot及包含它们的OrderDocumentSchema、OrdersPage；仍复用原计费／权益映射。其他合同交公共转换器。计费待核行的严格null校验保持不变，不以普通对象或零金额替换。

`dependencies.events.appendIn(context,event)`须由MM20在本次事务持久记录真实业务事件、受众和收件去重。事件含原租户、可空企业、操作号、对象版本、原需求拥有者、类型、时间及依据。需求提交、询价分派、报价批准发布、接受报价、服务回执提交／确认都会调用；缺供给拒绝并回滚，不返回“已通知”。

`dependencies.payments.observeIn(context,order)`须由MM10提供`OriginalPaymentGateFacts`，包含本租户／企业／订单、CNY、known或unknown、净已核实收款或null及原证据。缺观察保持待核，不视为零或已支付。合同与发运门槛分开，独立服务不允许配置虚构的发运门槛。该观察仍须在正式发运事务重读，当前GET投影不授权发运。

`PostgresOrdersRepository(tx,tenantId,writable,{enterprise,audit})`只用同一SQL事务。`decodeOrdersReceipt`与`OrdersReceiptSchema`保持闭合；中央原operations读取须先按`orders_result`分派，再以本次真实principal、store、access调用`assertReceipt`，不能先用企业必填合同解析公共需求。`ordersAuditProjection`供原审计消费。其他模块占用同一操作号一律`operation_conflict`；公共需求收据不编造企业。

事件`occurredAt`来自本次收据第一对象已存且同修订的`updatedAt`，不单独取时钟。仓储`version(kind,id,revision)`只读原不可变历史，缺该版本返回undefined；中心从原收据重建事件时不能拿当前版本替代。

[正式010](../../migrations/001-postgres-baseline.sql)是原订单三表及收据结构来源，原迁移链已由中心登记，未执行。[正式026](../../migrations/001-postgres-baseline.sql)追加项目当前／不可变版本两表；中心已登记，未执行，不回写旧合同、不重做成交、不增加操作账。正式迁移不能读取模块草稿，已固定010也不被草稿覆盖。

后台`ordersPages()`提供企业入口、列表、详情办理、报价编辑和需求池分派，沿CorePage/CoreList/useCoreForm/RecordDetailLayout/RecordFacts及公共原操作恢复。`createOrdersClientPort({request})`消费宿主已绑定的公共HTTP与ClientLifetime，返回供[transportClientRoutes](../../../../apps/multimodal-web/src/transport/index.ts)使用的实际load/prepare/readReceipt。宿主需经正式包出口导出此接点并声明`@rental-os/platform-client-contracts`可选依赖，不能深导源码。该适配不创建HTTP实例、令牌或缓存；对客只读取CustomerQuote/CustomerOrder字段投影，未审核报价、内部审核说明和权益原券均不输出。原操作持久与unknown恢复仍由公共ClientOperations管理。

## 后续实施

客户适配的`readReceipt`只读`/my/transport/operations/:operationId`，由中心按client、orders:self及原本人收据复权；不会请求operator的全领域`/operations/:operationId`。

原订单权限、Guard/HTTP、收据、仓储、菜单及客户包出口已由中心装配；项目和地址消费者新增接点见下节，仍需真实组合验证。

[本人周期模板](recurring-client.ts)可从已保存的需求建立，维护周期、计划批数、参考窗口与每批数量，再启用、暂停或结束。批量生成逐批确认号码、数量和时间，[原模板事务](recurring.ts)只从当前模板采用货物／服务行、单位、地址和偏好；数量变更不沿用原申报价值或总售价。新批次是未提交草稿，已生成批次不跟随后续模板改动；已选企业仅作为本批原询价意向，由货主随后明确提交并复核授权与资格。本人批次通过原订单列表的 `recurringTemplateId` 读取，原唯一批次键和操作收据继续使用。

[周期表单](../../../../apps/multimodal-web/src/transport/recurring-field.tsx)接官网 `transport-recurring` 现有路由及模板的五个原动作。公共宿主须装上字段和动作准入；现有三条模板办理 HTTP 与本人订单流保持原路径。

[货主多行明细](client.ts)沿原草稿保存入口创建和修改一份需求。运输按各货物行分别保存单位、数量、可选重量、体积及货物价值；独立服务分别保存约定内容和完成条件。草稿编辑先重读当前本人修订，保留未删除行的原编号、新增行才分配编号；地址、时间、来源及服务文件继续沿原草稿。只有本人明确提交时才形成原需求份额，逐行沿用这次已保存的编号和计量。[官网字段](../../../../apps/multimodal-web/src/transport/demand-lines-field.tsx)使用外壳的原编辑保护；公共宿主须同时连上该字段和 `transport-demand-lines` 的办理准入。

[客户份额页](client.ts)读取本人需求及实际份额，按父子关系回显；只有当前可拆的原份额显示拆分动作。项目范围须核原项目和配置修订，单主承运范围只读查看。货主在[官网表单](../../../../apps/multimodal-web/src/transport/demand-share-field.tsx)选择原货物或服务行并分完每一行，精确余量只作核对。确认沿原 `split_share` 服务、项目及份额锁、原报价退役和同号收据，子份额仍需单独分派并报价。官网宿主须同时登记 `transport-demand-share` 准入和表单字段。

[从成交合同复制需求](demands.ts)沿原客户保存接口、`orders:self` 和唯一收据办理。服务端核本人、当前客户成员及所选合同修订，只复制该合同的货物或服务、地址文字和偏好，重新生成行编号并采用本次明确填写的时间；历史线路版本、节点授权、地址簿关联、服务文件及报价、付款等结果不会带入。新需求保留原需求 ID 和所选合同 ID／修订，之后编辑仍保留来源。保存只产生草稿，提交询价仍单独由本人确认。

[客户适配](client.ts)和[官网运输贡献](../../../../apps/multimodal-web/src/transport/index.ts)提供合同详情入口、运输／服务时间表单及原号找回新草稿。官网公共准入须将 `transport-repeat-order` 绑定 `orders.repeatOrder` 和两个已登记的保存动作；仍由现有会话及本单 GET 复权。无新增服务端路由或迁移，普通 `SaveDemand` 和 Agent 原输入不变。

需求拆分、撤回、未成交项目重配及同范围接受报价，均在原事务通过[quote-retirement.ts](quote-retirement.ts)使竞争报价失效并调用原权益`releaseForQuote`。已成交合同不被该级联撤销。旧合同未履行数量调整沿下节的原MM09确认来源实施；项目数量、地址和时间变更、实际取消成本及差额确认仍须各自原规则集成，当前不提供通用改状态或无依据退款。MM06～09项目执行、MM17方案及政策、MM22工具仍按原任务推进。

验证入口为本树原TypeScript源合同noEmit、全部导出schema及HTTP的原OpenAPI转换、正式postgresStructureFromMigrations与所引外键类型核对。已有包prelint/prebuild会构建其他包，不能当作默认离线入口。未运行数据库迁移、真实HTTP或浏览器；类型／结构解释通过不代替并发持久化、撤权、通知及整Core业务验收。

## 已确认的未履行数量调整

[contract-adjustments.ts](contract-adjustments.ts)通过`service.contractAdjustments.applyIn`参加调用者原事务。数量只能由`OrdersDependencies.contractChanges.readIn`从原MM09已确认申请和准确历史读取；客户端不提供签署快照或生效量。当前`orders:manage`、真实企业成员岗位、原项目/份额锁序与订单CAS仍须通过。多直接合同项目按双方确认减少未接量；余量继续由原合同履行。

[contract-adjustment-contracts.ts](contract-adjustment-contracts.ts)的调整追加在原订单当前/历史JSON中，保留原`allocations`、成交份额、报价、签约主体、签署和账票。逐行只能减少未履行义务，不能低于原实收或增加未经核定的量，件/箱/车保留整数。同申请不能重复实施；结果的订单修订、调整ID、申请修订和方案摘要回链父动作同一原收据，不新增订单操作账。

[contract-obligations.ts](contract-obligations.ts)提供纯数量`effectiveOrderAllocations/activeOrderAllocations`，按所读订单版本重建有效义务并核主体、调整顺序及唯一来源。普通两端、MM06数量/计划边界、MM09履约和MM17候选读取同一结果；零义务行保留在余额投影，运输候选只取非零行。该文件不引入服务端执行器，合同减量也不改变原货物位置或实际交付。

中心使用[原MM09来源工厂](../exceptions/change-contract-execution.ts)的`createTransportContractChangesSource(() => exceptions.changes)`，延迟取已装配原服务以保持构造顺序；订单与异常必须共用原store/access，不能另开事务或造确认来源。工厂的`assertReleaseIn`从原解除收据、订单调整、申请和项目/份额不可变历史核对重订来源；缺该参加者时不能形成或消费重订份额。[原委托取消参加者](../exceptions/change-commission-execution.ts)另调用原计划动作并回链准确结果；双方确认来源沿真实历史兼容本方案已实施的减量/取消，其他来源变化仍拒绝。外部占用释放、实际逆向及费用/退款/红冲继续分别办理，数量调整不表示整单取消或结清。

[project-contract-release.ts](project-contract-release.ts)保留已成交父份额、签约量、报价和主体。每次实施只把当次实际减少的逐行差额开放为同项目、同服务范围的重订子份额；原合同剩余义务与历次释放合计等于原成交量。原项目货量及已实收量不变。子份额沿原分派、受理、报价和本人接受链重新成交，精确回链本次合同实施历史。后继共同计划保留原合同的有效余量和不变批次，加入新成交范围；仅全部义务归零时排除旧合同。单主承运不因部分减量生成第二份主合同，成团条款仍走原专用入口。

固定组合的原服务验证走货主申请、企业受理并提出方案、货主确认、原实施、原报价接受以及共同计划确认。原100吨合同留下60吨，只有40吨成为新的重订份额；旧100吨计划不能再办理，后继计划按60／40确认，项目货物余额和位置不变。原收据失败时合同、申请、项目、份额与事件一并回滚；同原号只读既有结果。该事例在同一企业的两份合同上验证，未覆盖其他企业分别确认或前段已实收后的组合。

已在项目起点实收的首段合同仍可只减未接量。逐笔核验原首接收据、计量、批次及当前和历史位置；实收仍由原合同企业原地保管，重订合同不能领用该货。已有装运、外部资源、未决占用或上下段交接时，先按各自原动作处置。

原服务验证：签约100吨、已在起点实收40吨，减量后原合同保留60吨（40吨已实收、20吨未接），重订份额40吨。无原首接收据拒绝实施；重订合同不能领原位置，原合同可按新计划继续预留。

本企业公路首段已装未发时，沿原运单办理真实卸回及取消，取消已无任务的原趟次并释放占用；共享趟次有其他合同任务时保留其资源。减量时核原装卸收据、原位货量和运力结果。已解除的装卸历史不再锁旧计划，发到事实、未决占用及缺收据的记录仍阻止覆盖。外部订舱、在箱、直接过驳和实际交接走各自原处置。

既有非项目合同调整的七入口noEmit为0诊断；来源补核后受影响订单/异常两入口1191源文件、0诊断、0产物。原服务内存冒烟核100吨签约、40吨实收后减至50吨，保留原报价/货物并生成一条调整；原号恢复、撤权和收据失败整体回滚已核。另实际调用原MM06首接，40+11吨拒绝且无写入，40+10吨成功后有效50/实收50/未接0。仓储、合同材料及事务均为明确夹具，不证明真实SQL、HTTP、签署或宿主通过；客户/后台运行时依赖扫描未引入Node，尚未完成本片实际browser bundle和实页验收。

## 关联干线成团条件

[trunk-formation-contracts.ts](trunk-formation-contracts.ts)把关联干线范围、成团截止和失败处置约定保存在原报价条款中，随原客户接受进入合同。[trunk-formation.ts](trunk-formation.ts)只允许同一多直接合同项目的道路短驳／独立场站范围关联铁路、水运或航空范围；保存、提交、审核和成交都重核原项目及截止。独立合同不增加这项门槛。

`orders.trunkFormation.choices/preview/confirm`分别读取本询价的干线候选、核对本合同当前覆盖量、在截止前保存原成团确认。确认沿原项目锁、订单CAS、`orders_result`和审计；观察重核原命令指纹、准确订单／项目版本、当时干线合同和当前有效合同量。缺收据、缺量或关联干线失效时不放行；截止本身不代表解除或退款。已取消合同仍可读原历史。

原[HTTP声明](http.ts)新增本企业询价的`trunk-formation-choices`、订单的`trunk-formation-preview`与`trunk-formation`三项入口。[原报价编辑](../../admin/orders/editor.tsx)可选择明确范围和截止，[原合同详情](../../admin/orders/detail.tsx)只在可确认时提供原动作；结果未知沿原操作号只读核对。[客户详情](client.ts)展示已接受条件。中心须将这些声明注册到原HTTP／Guard，并向MM06、MM07同Native注入真实`orders.trunkFormation`参加者；缺装配保持待成团。

成团只确认原干线合同范围，不代表外部配车、订舱、节点接收或发运完成。干线流标／拒绝／订舱失败的原事实关联、未发运合同自动无责解除、原预留释放及原路退款待办尚待接续，未伪造双方变更确认或退款成功。提前进站的货主、首段和暂存场站共同授权也尚未实现，当前保持阻断。原服务内存冒烟已核足量成团、原号重放／读取、成员撤权、截止／缺干线、原收据／审计失败整体回滚；合同和Native仓储为明确快照夹具，真实SQL、HTTP／Guard、浏览器和宿主未验。

## 协调授权的企业确认

[project-coordination.ts](project-coordination.ts)通过原 `orders.projects.coordination` 提供受邀范围读取、企业接受／拒绝／退出及本人原号查询。货主在 `configure/authorizeCoordinator` 保存准确授权操作号和项目修订；企业答复以原项目 CAS、订单收据和审计参加同一事务。退出或货主撤权停止新增协调，重新授权须重新答复；既有合同、计划、实物和账票不因此改写。

[project-coordination-receipts.ts](project-coordination-receipts.ts)核原货主授权、企业答复收据及准确不可变项目版本；[project-coordination-rules.ts](project-coordination-rules.ts)判断接受关系和有效期。旧授权缺接受依据时保留历史读取，不补造企业接受。企业答复使用原 `orders_result`，不新增结果列或操作账，原成员、岗位、租户、数据范围和当前读取权限仍由原服务校验。

原 [HTTP 声明](http.ts)增加 `enterprises/:enterpriseId/transport-projects/:projectId/coordination` 下的读取、`respond` 和 `operations/:operationId` 三入口；原订单 HTTP 聚合和 schema 导出消费相同定义。受邀企业可从[项目目录](../../admin/transport-plans/project-directory.tsx)进入[人工答复页](../../admin/transport-plans/project-coordination.tsx)，未接受只能看邀请范围。页面使用原持久操作恢复，保存完整原命令，结果未知时只按原号读取，不换号重发。客户项目页显示待接受、已拒绝、已退出和过期状态。

本片原服务内存冒烟已核接受、拒绝、退出、货主撤权、重新授权、同号恢复和收据／审计失败整体回滚；成员、Native 与仓储为明确夹具。真实 SQL、HTTP／Guard、浏览器和宿主验收仍待完成。无销售合同协调方的客户选择、推荐协调方随报价／接单确认、未完事项移交和关键衔接无人接手时的发运门槛仍按原需求继续，不由本片答复记录冒充完成。

## 双模式项目与中心新增接点

[projects.ts](projects.ts)公开`service.projects.configure/lookup/routes/prepare/authorizeCoordinator`；同事务`contractScopeIn(context, order)`读取真实项目、当前份额树及不可变合同范围，调用者先按原订单入口复权。`TransportProject`没有销售企业字段；协调方仅有`plan_and_progress`，不授签约或财务权限。`ContractProjectSnapshot`保存模式、项目配置版本、服务范围/段、期间、交接边界、货物份额及已包含服务。SINGLE_LEAD全程只成交一个主合同，MULTI_DIRECT各独立段分别成交，同段同份额互斥；跨段100吨不会变成300吨首接。[project-rules.ts](project-rules.ts)同时核每个服务的根份额、拆分谱系及数量守恒，接单不能借一个孤立scope引用绕过原来源。

首次接受锁原项目后锁原份额；客户确认模式后才可首次成交，模式在第一份合同成立时锁定。未成交重配撤销旧竞争报价并释放原权益。没有`projectScope`的历史已成交运输合同由`legacyProject`只读映射SINGLE_LEAD，不写库或重成交；旧操作回放继续使用原收据。项目`state`当前只投影合同成立阶段，不能用`contracted`声称全程履约完成。

本人项目读口按[原项目和份额树](projects.ts)补读已解除合同的重订结果。两类解除分别核原收据和当时版本；原合同及后继成交继续核同一项目、准确服务范围、成交报价和当前客户成员。重订份额若又拆分，按当前子份额分别显示待成交、已形成后继合同或已撤回；再次解除另保留自身的历史。缺原依据时只提示待核，原项目仍可读。[客户项目页](project-client.ts)沿已注册的订单与报价入口查看详情，读口不办理新成交、不改变项目货量，也不判断签约、付款或发运条件。

中心已合入`MULTIMODAL_ORDERS_HTTP`新增五路由及对应`OrdersHttpHandlers`：`customerProject/customerProjectRoutes/customerProjectPrepare/customerProjectConfigure/customerProjectCoordinator`。原`OrdersReceiptSchema.projects?`只增加准确项目版本引用；客户模式动作仍以来源share为第一对象，沿唯一`orders_result`和原public CHECK，不把项目当假企业。`PostgresOrdersRepository`已委托[project-postgres.ts](project-postgres.ts)，构造签名不变；项目结构必须随该组代码进入正式链后才能运行。

普通客户[project-client.ts](project-client.ts)通过真实公共参考线路准备节点/段，逐段确认时间、模式、合同与协调授权。[官网运输贡献](../../../../apps/multimodal-web/src/transport/index.ts)已声明四个项目route，宿主`access.ts`已登记四个读取权威及动作：`transport-project`→`project`、`transport-project-routes`→`projectRoutes`、`transport-project-confirm`→`projectConfirm`（`configure-single-lead/configure-multi-direct`）、`transport-project-coordinator`→`projectCoordinator`（`authorize-project-coordinator/revoke-project-coordinator`）；原`readReceipt`共用。真实宿主与客户身份仍待实际环境核收。

[client.ts](client.ts)的协调授权／撤销收据以原命令的项目ID定位，避免从重订子份额进入时将已成功的原操作误判为unknown。新项目定位与旧根份额定位直接核同一原收据；旧子份额定位仅GET本人原项目关系，保留原reference和操作号，不重发。原action或项目关系不符拒绝，缺结果保持unknown，当前Core权限撤回仍由原服务拒绝。该修复的完整定向noEmit为1218源码、0诊断、0产物；原Orders服务与实际客户适配的内存正向及原号恢复已核。62份浏览器运行时源码没有Node导入，Native、仓储及HTTP映射为明确内存夹具，不代表实际HTTP、browser bundle或实页验收。

本切片尚未覆盖分流路径配置、项目独立服务合同关联、分期定约及暂存确认、项目部分减量/主体/时限变更和项目全阶段完成投影。缺前置时原动作拒绝，不将拒绝路径记为完整验收。MM07/08已沿[MM06项目入口](../transport-plans/README.md#项目共同计划及唯一货物)消费两类执行依据和唯一货物链；签收、异常及后继变更独立集成，不作为本切片的隐含依赖。

## 原地址引用与完整快照

[addresses.ts](addresses.ts)在需求保存/提交原callback内调用`dependencies.addresses.defaultAddressReferenceIn/addressSnapshotIn`，中心已注入现有`customerProfile`实例；使用同一store/access/principal，不嵌套事务。`SaveDemand.addressSelections`仅接受明确manual、default/book或reference；`DemandDraftInput`允许待服务端补齐地址，持久`DemandPayload`仍要求完整字段。输入没有snapshot写口。

草稿保持原引用；编辑保存及提交均重核准确版本/用途/当前授权，删除、改版、撤权不得静默改用新默认。明确手填才解除原绑定；重复来源在新草稿保存时重核。已提交需求复制完整`AddressSnapshot`到报价及合同，保留owner、原引用、采纳时间、全字段和备注；正式合同不追随当前地址簿。`DemandAddress`移到[address-contracts.ts](address-contracts.ts)并从原contracts重导出，原语义不变；地址模块已由PM改从该基础文件引用，避免运行时循环。

[address-client.ts](address-client.ts)复用原公共HTTP、ClientLifetime和已登记`/my/profile/`地址读取，提供地址簿→分页脱敏候选→完整当前预览→保存的普通入口；导航仅携带原引用，不缓存完整地址。货主本人及获权成交企业可读原地址快照，候选企业的未成交报价和受理单不提供该快照。新增宿主准入：`transport-address-books`→`addressBooks`、`transport-address-choices`→`addressChoices`、`transport-demand-addresses`→`demandAddresses`（动作`save-demand-addresses`）。新建草稿仍走原本人需求准入，不能把带id请求开放到新建草稿页。

[address-openapi.ts](address-openapi.ts)显式消费MM12具名refine映射，`ordersOpenApiSchema`覆盖包含快照的订单输出；运行时完整校验不变。公共客户`ClientActionField`尚无动态字段/初值，`ClientShell`的失败保留与未保存保护仍是原已登记底座缺口；本Core不造第二表单或会话层。

<a id="contract-transport-continuation"></a>

## 合同进入运输办理

[原合同详情](../../admin/orders/detail.tsx)在已成交运输合同和当前权限下进入运输计划/货物或签收异常。项目合同直接进入原共同计划，其余沿原合同运输工作台；导航只定位已读取的合同/项目，不判定付款、签署或干线成团已满足。计划确认、真实首接、委托与后续执行仍各沿原服务核验，独立服务合同继续使用原服务回执。

### 报价价格类型与原费用

在[企业报价编辑](../../admin/orders/editor.tsx)逐行选择固定包干、首接净重按实计量或参考估价。未选定的行可保留在草稿；提交审核及批准前须补齐，沿用同一保存接口的普通及 Agent 草稿无需猜定价格。条款随原报价版本及成交快照保存，当前货主可查看本人版本的类型、计量／定价约定和期限。估价保留未核项及正式报价责任方，待企业另发正式版本后才能接受。旧记录保留原内容。

编辑、送审或退回后继报价不停止已发送版本。审核发送新版时才在同一原份额事务停用旧版并释放其原占用。原券仍按既有规则在送审时单独占用，仍被旧版占用的券不能重复占用。若客户先接受正式旧版，相关待审修订和竞争报价在原成交事务失效；同份额未发布报价仅由内部权益参加者释放，不通过客户详情公开。历史已发送报价沿原条款复核，不为旧版补造逐行价格类型。

货主报价详情对照同一次询价、同一签约企业及合同客户的上一已发版本，跳过未发的草稿和退回版本。对照使用已保存的价税、方案、到达时限、效期、付款节点和费用行，原页可返回上一正式版本；未另发请求或重算价格。列表及已成交合同不额外读取报价历史。

## 货主运输进度

[普通运输进度](customer-transport/service.ts)沿原本人合同读取，每张运单保留该票实际使用的计划段和装发到时间。可选 AI 宿主通过 `@rental-os/multimodal-core/agent-transport-progress` 取得 [T05 本人合同执行器](customer-transport/agent.ts)，使用原 Runner、当前 client Task、原输入记录和同一事务内的 `customerTransportIn`。原发布门禁、行数限制和成果用途须由选装宿主提供。本入口不公开 GPS、ETA 或签收结论，原订单详情保留普通办理入口。

原查询可明确附`expectedProjectRevision`请求本人项目的唯一物理余额。`CustomerOrderTransportService`的可选第四参加者沿原`transportPlans.projects.cargo.ledgerIn`在同一Native读取，仍先核本人合同、当前客户关系和订单/项目修订；返回`projectCargo`仅含项目号、修订与原逐行余额，不返回企业保管明细或采购资料。默认请求不读该账，历史无项目或来源未装配时拒绝，配置量与实收/交付量分开。T04本人项目说明可在原Task明确装配后消费同一来源，不能将分段合同数量重复相加。

[T05 计划准备](customer-transport/agent-plan.ts)读取已发布的 `multimodal.shipper` 场景与本人原请求。原 Runner 保存计划时一并登记输入；已存计划的回读不会补写步骤输入。[可选 Runner 装配](customer-transport/agent-runner.ts)复用底座原步骤、资源计量和成果存储。宿主负责场景发布、原请求及任务创建、当前会话和成果用途门禁。T05 本人查运不调用模型网关。

同一可选入口可显式装配 `project: { readIn, assertReleaseIn }` 接原 T04 本人项目说明，复用[运输工具的原项目来源](../ai/transport/customer-project.ts)。执行器默认仍只有 T05；T04 的原份额／项目修订、当前本人合同、已发布版本、唯一计划步骤及 Run 租约分别重核。`readIn` 必须取同一 Native 内的原 Core 服务，按 Task 限制分页并逐合同复权，成果仍经原字段／用途门禁。项目配置量不表示实收或交付，不合计跨币种合同金额，不读取企业采购账。

原请求准备按准确工具输入生成摘要；读取发布时可传该输入的原工具描述，缺省仍核 T05。T04 的计划与原输入在同一事务保存，既有计划回读不补写第二份输入。发布撤回后仅获权的原登记可按 `read_step_terminal` 核对；本入口不新建 Task 存储或模型执行器，真实官网场景与宿主接线仍待核收。

[财务原费用](../settlements/order-charge-pricing.ts)据已生效的同一成交修订及明确的逐行期限办理。按实重量必须能与原合同的重量单位、预估申报量、首接及生效减量交叉核对，已确认费用与旧收据保留原证据。
## 本企业原受理与客户成交凭据

[acceptance.ts](acceptance.ts)只读本合同的企业 `receive_inquiry` 与货主 `accept_quote` 原收据，核准确动作、企业、历史修订、正式报价及当前合同关系。两笔事实成立才显示已进入原流程；未成交保留待客户接受，取消保留取消，缺来源／收据／历史明确待核。当前成员和读取权限前后复核，不新增第二次接单状态，不判断签署、付款或运输就绪。

[纯HTTP声明与handler](acceptance-http.ts)提供本企业合同的 GET 原凭据；[薄工厂](acceptance-services.ts)延迟读取原 `orders.acceptance`，[静态子域贡献](acceptance-module.ts)和[Nest适配](acceptance-nest.ts)沿原 Guard/ALS 挂载并禁止缓存。[原合同详情](../../admin/orders/detail.tsx)复用[只读组件](../../admin/orders/acceptance.tsx)，缓存绑定宿主、企业、合同与修订，办理未知、忙碌或脏表单时不显示旧成功。根注册与资产由负责人接入。

原仓储 `receiptForRecord`按租户、企业、原动作与准确对象修订定位，`LIMIT 2`发现重复即冲突，继续统一操作号元数据与原收据解码；不择新、不写操作账。必要源码检查3213份全图0诊断，原需求→项目→询价受理→报价审核→客户接受及GET零业务写入通过；原权限／成员撤回、缺失历史与收据、读取期间修订变化按原门槛拒绝或待核。计价、主体和仓储为明确历史快照夹具，使用真实 `calculateBillingLine`；真实SQL／HTTP／Guard、浏览器及完整Task/Runner未验。
## 原报价审核结果与T31

[quotes.ts](quotes.ts)的 `observeReview/observeReviewIn`只读取本办理人、企业、原审核命令及准确历史报价收据；缺结果保持unknown，当前读取权不恢复审核写权。[context.ts](context.ts)让原办理与读取共用原 `ordersOperationFingerprint`，保留原JSON字段顺序与SHA-256依据。该接点由[运输T31批准参加者](../ai/transport/quote-issuance.ts)同Native消费，不新增HTTP、操作账或业务状态。


货主项目查运继续使用同一 T05 工具和六条原任务接口。`customer_project_tracking` 输入固定原项目修订与五合同页界，执行消费[普通项目运踪](customer-transport/project-progress.ts)的本人范围、逐合同进度及近期事件。原成果以[闭合投影](customer-transport/agent-artifact.ts)绑定该次输入；回读重新核当前本人项目、每份合同及原事件承载区间，不拿后续项目或合同修订冒充执行时依据。任一已包含合同或原事件关系失权即拒绝本次旧成果，未确认结果只观察原号。旧合同 T05 输入及无判别字段的准备收据保持兼容。

## 官网服务目录询价

官网服务详情将当前内容版本与实际提供企业带入原需求草稿。`SaveDemand` 接收 `serviceContent` 引用和 `targetEnterpriseId`，原发布服务在同一事务读取获准服务目录，保存原目录标题、版本、需求类型及企业。需求当前记录与不可变版本共同保留这项选择，历史需求沿原可选字段读取。

草稿保存与正式提交锁定原目录发布指针、分类和提供企业，随后复核当前可见版本、服务类型与企业状态。客户从原需求明确提交，原提交方法建立唯一首份额与所选企业的询价。原操作重放及历史回执按原需求恢复，报价、客户接受和履约各自继续原流程。

官网地址选择往返保留有限目录引用，原保存结果和本人需求读取恢复所选企业。来源内容发生改版、撤回或提供企业失效时，由当前目录与原需求反馈具体状态。源码入口位于 [client.ts](client.ts)、[demands.ts](demands.ts) 和 [根服务装配](../service.ts)。

## 原本人需求提交的批准与恢复

[demands.ts](demands.ts)的`prepareSubmission/prepareSubmissionIn`与原提交共用本人需求、准确修订、原地址、公开线路和目标询价企业校验；准备不生成份额、询价、消息或收据。普通`submit`继续原`submit_demand`动作和指纹，生成一个原首份额及可选的单企业询价，不表示客户已接受报价或已创建运输合同。后续项目配置从该原已提交份额进入，不由工具建立第二套项目或货物账。

[运输T25参加者](../ai/transport/demand-submission.ts)通过受限原服务加入已持有的同Native上下文，只允许本次唯一提交。原需求、份额、询价、消息／审计／收据和C05批准消费一起成立；真实草稿、地址或询价来源变化须重新预览。`observeSubmission/observeSubmissionIn`按当前本人读取权、原命令、历史需求／首份额／询价关系恢复，缺结果unknown，不重建份额或换号发送。真实Task、发布与批准来源由中心供给。

当前原Core只支持client/user本人需求提交；企业代录原权限及方法仍未接，不能将operator转成客户或代他人提出。真实SQL、HTTP／Guard、页面与完整Task宿主仍需正式组合验收。

本组两个业务入口完整noEmit为2008源码、0诊断，三份声明仅在内存生成。原100吨本人需求的未指定／指定企业路径分别生成1份首份额和0／1项询价；准备和原号观察／恢复零业务写入，不创建合同或改变实际货物／运单／运力。指定企业路径的收据／批准证明失败整体回滚，企业修订变化须重新预览；当前本人读取权、Task撤回及其他主体办理均按原门槛拒绝。运行加载840份真实源码，仓储、Task与批准为明确内存夹具；真实SQL、HTTP／Guard、页面、完整Task发布和企业代录仍未验／未接。没有新增落盘测试脚本、临时目录或编译物。

### 本人项目说明任务

货主项目页在已确认的项目来源上提供概况、原货物余额、各合同金额与计划四个查询入口。原同 Native 的 [项目来源](customer-transport/project-explain-source.ts)复用普通项目与订单读取，不进入第二次事务；逐合同保持本人成员权和客户字段投影。货物只读一次项目原账，配置量不冒充实收，不跨合同累加；金额来自原已接受报价，不合计跨币种。

[T04 客户成果](customer-transport/project-explain-contracts.ts)按原请求类型、章节、分页及执行时修订闭合。选装宿主明确装配并发布 T04 才能创建任务；原 Task／Run／Step、计量和加密成果沿同一条任务链。历史回读按当前项目、原合同及运单关系复权，后续修订本身不重做原查询；失权即拒绝。官网将章节与页码分开保留原号，丢回复只核原记录，收到原终态后才可明确另查一次。

原地址服务直接接点另已核实并修复当前`capturedAt`采集时钟导致的错误冲突：原`addressSnapshotIn`在等待两秒后只更新采集时间，修复后原C05提交100吨需求成功，原已存快照保留；地址版本变化及当前地址读取权撤回仍拒绝，恢复零业务写入。执行只排除当前重新取得地址快照的采集时钟，不忽略原需求中的完整快照、地址内容／修订／归属或真实读取权。只复验这一实际接点，原提交与回滚证据复用；最终2008源码和三份内存声明均0诊断，真实SQL、HTTP／Guard及页面仍未验。

## T32客户接受原正式报价

[quotes.ts](quotes.ts)提供`prepareAcceptance/prepareAcceptanceIn`与`observeAcceptance/observeAcceptanceIn`。准备复用原接受校验：当前本人、客户成员办理岗位、明确报价／份额版本、效期、唯一发布与未成交、客户／签约方／账户和项目范围；项目沿原scopeIn核树与快照，不取写锁、不成交或消费优惠。返回原[客户报价投影](projections.ts)，内部价格规则及完整优惠占用只进入来源摘要。普通accept仍取原项目／份额锁，成交、优惠、其他报价退役与项目模式锁沿原业务同事务办理。

[运输T32参加者](../ai/transport/quote-acceptance.ts)绑定client／原本人、Task／proposal／action／operationId与持久来源，在同一登记Native重核后调用quotes.accept一次。原报价、受理订单、份额、需求、项目、事件／审计／收据与C05消费共同提交或回滚；结果customer_confirmed保留原签署／付款及运输条件。每笔只接受本合同，不代其他企业或另一服务范围确认。原号观察核原指纹、准确历史与成交关联，后续另一合同完成仍读回当次收据；缺结果unknown，不换号或补认缺失批准。

必要完整noEmit为2014源码、0诊断，三份声明只在内存生成。原需求／模式配置、询价分派／受理、报价保存送审发布及C05接受通过SINGLE_LEAD、MULTI_DIRECT和独立装卸服务；两企业两段分别接受，第一笔后另一报价仍approved、订单received，第二笔另行批准后两合同成交，项目货物保持100吨。事件／收据／批准证明失败整体回滚，当前权限／成员／Task／修订拒绝，viewer与Task撤回后的合法原读取零写入；需客户签署的合同仍pending_signature。运行842份实际源码。

签约企业、客户／账户、服务价税及资格、Native／Task和原批准为明确内存夹具；只补齐旧夹具的完整法人／客户、明确固定包干及逐行到期、独立服务规则和资格，未放宽产品校验。含实际优惠占用的接受正向、真实SQL、HTTP／Guard、页面／H5与完整Runner发布尚未验；原acceptForOrder消费代码和真实参加者依赖保留，不能以本组替代MM05／MM22及整Core门槛。中心须装配真实来源、当前发布及原TaskRegisteredExecutor，本片不改PM的projects.ts／service.ts接点，不新增HTTP、业务账或迁移。
