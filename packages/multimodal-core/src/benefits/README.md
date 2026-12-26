# 企业权益与客户原流水

[建议奖励办理](../../admin/benefits/actions.tsx)先选奖励形式，再经[企业权益接口](http.ts)按工单号或客户编号查找本企业已采纳的建议。候选查询要求当前管理员或财务岗位同时拥有权益读取和发奖权限，按有效客户及成员、奖励形式和历史发行记录筛选后分页。财务只收到工单号、修订、提交时间和客户编号。已撤回的同类奖励保留在原记录中。

[发放服务](service.ts)在原事务核验[客服采纳事实](../business-sources.ts)、所选工单修订、获奖成员、规则和发行预算。旧请求可省略修订，仍须通过当前业务校验。原号重放先按指纹和当前读权取当时收据，撤回后的当前余额由本人流水和奖励详情提供。

[入口](index.ts)导出规则、计算、服务和HTTP贡献。[service.ts](service.ts)在原EnterpriseExecution内保存券、积分及建议奖励；[transactions.ts](transactions.ts)供原报价接受、占用释放及取消事务参加。[postgres.ts](postgres.ts)使用原权益表和唯一操作收据，不建立资金钱包。

[权益工作台与详情](../../admin/benefits/index.tsx)按当前会话范围和路由对象隔离办理弹窗、筛选及原操作状态；读取结果核对企业、规则或原分摊及返还归属。刷新、占位、暂停或失败时不展示旧资料作为当前结果，恢复后可沿原入口重读；原操作未知时仍保留原号核对。已打开的办理表单保留输入，提交继续由原服务核权及比较修订。

规则及成交权益取原不可变快照；报价与采购主体分别核实。券只抵发行企业允许的销售费用，积分不兑换现金，已消费奖励撤回保留待追回额。原报价取消、建议审核及线路权威由原责任模块提供；接口存在不代表这些来源或实际宿主已经接通。

新积分兑换把当次积分规则ID、版本和实扣积分随原券保存；原积分扣减流水、券及操作收据参加同一事务。客户原结果和前后台券列表显示这份快照，不以当前兑换规则重算。原券后续使用、到期或撤回不能修改扣分快照；旧券未保存时明确保留缺失，不反推或补写历史。响应丢失仍只沿原操作号查结果，缺少完整兑换依据不触发重新扣分或发券。

领取／兑换原操作重放先核当前客户成员及原收据范围，再返回当时的规则、券状态和扣分依据。客户暂停新增业务后，已有获权原结果仍可读取；新领取／兑换继续核当前客户、企业、规则和预算资格。当前成员撤销后原号也不可读。客户原收据投影按当次保存时间生成，后续到期不会改写旧领取结果；本人券列表按当前时间显示到期状态。

规则、券、积分余额及占用详情读取结束前再次核当前企业或客户读取权限，空结果也不绕过复权；本人原号读取在投影原结果后使用相同当前收据权威。这里不以当前可领取资格重算历史，不执行到期或发行，也不增加原事务。

原报价权益试算在返回前核所选券仍为同一原记录，再重取当前企业、原报价及客户关系。报价修订、状态或计费指纹变化，券来源变化、当前成员撤权，或取数期间已越过报价／券的有效截止时均拒绝本次结果；不二次计算金额，也不占用或核销券。选券读取同时核租户、企业、请求ID及原规则快照引用，此核验也供正式报价占用的原准备路径使用；规则后继不会改写已发行券的快照。

上述恢复路径已用原服务纯内存验证一次持久化、到期后同号重放及原号读取不变、新领取拒绝、撤权拒绝及恢复授权后回读；服务和收据入口完成原配置noEmit。未验证宿主准入、真实HTTP／SQL或页面，中心停用政策仍须保留专用原收据读取入口。

后台同号办理也先核原办理人、请求指纹及当前读取权，再返回原收据；岗位从财务改为业务后，仍获权的旧规则、券或奖励结果可恢复。只有新操作才核管理员／财务写入岗位，原HTTP的动作权限不放宽。必要内存冒烟已核原规则返回不变、新号拒绝、正文／办理人冲突及当前成员／读取权限撤销；没有新增写入或操作收据。

首次权益办理在保存原业务和收据后，沿同Native重取当前企业范围，复核原动作权限及企业写入岗位或本人客户关系；新增权益仍须企业和客户处于可办理状态。结束复权失败交原事务整体回滚，历史同号读取继续使用原读取权及当次快照。

本人积分余额与兑换先逐批核原租户、企业、客户、获奖人及规则快照，拒绝重复批次和不守恒的积分；兑换须完成整组核对后才登记到期或扣分。汇总继续使用原批次余量，待追回额不重复计入已消费积分，不用当前规则改写历史。

发行及本人领取／兑换选项使用同一办理时点选已到生效期的最新发布版本。提前发布明天生效的后继，不让今天有效的原版本消失；后继一旦生效，停用或到期均不自动恢复旧版本发行。规则编辑仍按全部历史的最新版本创建后继，跨版本数量与预算仍按原编码累计。[仓储接点](ports.ts)的`latestRule`以`releasedOnly=true`和第四参数`releasedAt`读取原发布／停用历史，[PostgreSQL参加者](postgres.ts)按原JSON日期完整选择，不新增迁移、HTTP或操作账。已发券、占用、成交及领取／兑换原收据继续使用当时的规则快照。

必要stdin已复现原无办理时点调用提前替代的问题，并通过实际服务与PostgreSQL读取参加者的内存冒烟：当日券领取／积分兑换、生效时点切换、旧操作不重复发券或扣分、后继停用／到期不恢复旧发行及成员撤权拒绝。SQL端口只在内存返回原规则行，没有执行数据库语句。服务、仓储和端口三根原配置noEmit本组无诊断；依赖图仍有上述9项公共附件／文件出口诊断，整体退出1，真实SQL／HTTP／页面与整Core验收未完成。

[权益编辑页](../../admin/benefits/editor.tsx)将表单输入与首次读取的原修订绑定，刷新发现新修订时保留输入并停止保存，提供原详情入口核对；不把新修订号套在旧输入上。读取结果须与当前企业、规则ID及券／积分类型一致。[计费编辑页](../../admin/billing/editor.tsx)与权益页均按当前权限缓存范围和路由对象隔离表单、原操作及基准修订，同页切换企业、记录或后继来源不会复用另一对象的输入。保存仍走原HTTP、服务端修订比较及原操作恢复。

两页的Impeccable detector为空，原配置noEmit在这两个入口无诊断；整体仍有9项公共附件／文件出口依赖诊断（`observeUpload`、`scanFiles`、`listFilePage`、`FileContentReadResult`及其派生类型），未通过整体编译。未运行真实页面、HTTP或SQL，未新增脚本或临时环境。

部分取消窄修只维护本说明、[transactions.ts](transactions.ts)及[return-allocation.ts](return-allocation.ts)。每行退费基数仍按原行累计取消比例计算，逐券撤销额复用原确定性分摊，只在该行各券尚未撤销的原分摊余额内追加；不再按券ID把整笔优先压到首张券，也不回写历史返还。已消费建议奖励的待追回额沿实际对应券减少。分次取消只追加原流水，累计价税优惠和可退基数守恒；部分使用或部分退款不恢复整券。

例如100元费用原券A/B分别抵10/20元，取消50元时撤销优惠5/10元，退费基数为35元；后续继续取消只分剩余原优惠。已有历史若已按旧次序撤销10/5元则原文保留，只从尚未撤销的份额继续。旧记录的逐券汇总与行分摊不平时拒绝，不重新推定历史。该修复不改变合同退款、税务快照或整券重新可用的原规则。

取消返还在入口、原号历史返回前及保存后，均沿同Native核原成交占用、当前订单读取权和企业／客户成员；保留原业务岗位与本人客户的办理路径。重取的券及已撤回建议奖励须与成交快照的租户、企业、客户、获券人、规则及原来源一致。结束复权失败由原确认动作回滚本次写入；历史回读只核当前读取范围，不再调用取消事实源或重算返还金额。

原接点仍为`transactions.returnForCancellation(store, access, enterpriseId, reservationId, sourceId)`，参加原订单确认取消/减量的写事务。返回原`BenefitReturn`；没有新增HTTP、权限、表或操作账。中心还须将[订单来源](../orders/sources.ts)补入已确认`BenefitCancellationFacts`，把[订单参加者合同](../orders/ports.ts)的benefits接点接到原确认动作，并把返还引用随该动作原收据保存；当前只有quote/acceptance来源及reserve/accept/release消费者，尚不能声称取消链已贯通。原金额必须是成交快照对应费用行的本次取消原含税额，不能把折后退款额再次当原取消额传入。

必要检查为本组服务/纯计算入口noEmit和stdin短冒烟，覆盖逐券比例、累计守恒、旧历史保留、异常历史拒绝，以及原`returnForCancellation`方法的券预算/建议奖励待追回额/原号重放/监管写拒绝。没有运行数据库或浏览器；中心须将新纯计算文件纳入原包清单后核完整订单取消入口。

## 本人积分流水

[CustomerBenefitsLedgerService](customer-ledger.ts)读取原积分流水和对应批次，已由原权益服务的`customerLedger`属性使用同一`BenefitsExecution`和时钟构造，不增加表、写入或权限。`page(principal, enterpriseId, customerId, query)`走原只读事务；`pageIn(principal, store, access, enterpriseId, customerId, query)`供同Native参加者调用。查询只接offset/limit，原仓储在分页前同时限定企业、客户及当前userId；读取前后均沿MM02当前客户成员复权，停用新增业务不抹除获权历史。

[纯投影合同](customer-ledger-contracts.ts)分别返回不可变发生额、当时本批次余量、原记录指纹/发生时间，以及当前批次修订、来源更新时间、可用/已消费/到期/撤回/待追回额。规则名称与版本读取原获奖批次快照，不读取当前配置。已到期但尚未登记到期流水的批次，可用积分为零并明确待登记；本入口不会为了展示补写到期流水。返回字段不含企业预算、内部依据、办理人或其他成员。

中心装配接点：

- 将[HTTP贡献](customer-ledger-http.ts)`MULTIMODAL_BENEFITS_LEDGER_CLIENT_HTTP`并入原client路由。`selfBenefitPointsLedger`调用`benefits.customerLedger.page`，沿原`benefits:self`、client受众及当前Native，不能映射为营运全量ledger方法。服务入口固定时须同时纳入`customer-ledger.ts`与`customer-ledger-contracts.ts`，不能只固定新增属性而遗漏直接依赖。
- [客户端适配](customer-ledger-client.ts)`createBenefitsLedgerClientPort(http)`消费原公共请求端口；`pointsLedger`为只读load。以`withLedgerEntry(existingBenefitsLoad)`给原“我的优惠与积分”加入入口，原领取/兑换actionBasis及动作保持原样。
- 将[官网页面贡献](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/apps/multimodal-web/src/finance/points-ledger.ts)`pointsLedgerClientRoutes(port.pointsLedger)`并入原ClientContribution。页面ID为`finance-points-ledger`，参数为当前获权`enterpriseId/customerId`及可选offset。正式包窄出口、client准入/缓存与宿主注册由中心维护。

原后台积分流水仍使用`benefitPointsLedger`及其企业权限，本人投影没有经营写动作，也不替代建议工单的当前读取权。真实数据库、HTTP和官网入口须随中心固定候选验证，模块类型或内存冒烟不代表整Core验收。

## 原订单授权与占用历史

[createBenefitOrderSources](order-sources.ts)把原报价、成交和占用读取接到`MultimodalOrdersService.assertReadIn`。它使用同Native的原仓储、`orderPermissions`及`access.principal`，逐一核当前订单权限、企业数据范围、成员关系；客户还须是原报价／订单本人且报价已正式发布。原报价事实映射及新成交条件继续复用[订单来源](../orders/sources.ts)，没有第二套报价或订单状态规则。

[占用详情](service.ts)经[read-authority.ts](read-authority.ts)复核占用、原快照、原报价、已成交订单和每笔返还的准确租户／企业／客户及对象关系。历史授权不要求订单仍可新增业务，不取当前计价结果，不把后续报价修订、订单取消或企业暂停写回原优惠和返还金额。原关联或当前读取授权不符则拒绝整份详情。

中心接线需在原`createMultimodalBenefitSources`保留线路与建议来源，将其中的旧`orderBenefitSources`替换为`createBenefitOrderSources(() => this.orders)`提供的`quote`、`acceptance`、`reservation`三接点。该工厂只在请求时取得已构造的订单服务，适应原先创建benefits、随后创建orders并注入权益参加者的顺序；不能另建订单执行器或以补造principal代替当前Native。新接点已经由[模块入口](index.ts)导出，中心仍须固定[ports.ts](ports.ts)、[order-sources.ts](order-sources.ts)、[read-authority.ts](read-authority.ts)、[service.ts](service.ts)、[index.ts](index.ts)及本说明这六文件，并将新增源码／声明纳入原包清单。没有新增HTTP、权限、表或收据类型。

必要stdin冒烟已通过真实订单授权与权益服务的预览→正式占用→客户接受→历史读取：原100元费用在订单取消、企业暂停、当前报价计算缺失及修订变化后仍按原快照返回；数据范围、订单权限、企业／客户成员撤销、未发布客户报价及原订单／返还归属异常均拒绝，未调用新计费或嵌套执行器。中心附件接线提交后回读原noEmit结果，依赖图仍有`attachments/application.ts`与`attachments/ports.ts`的`observeUpload`合同三项诊断；本组文件无诊断，但整体编译未通过。后台原收据恢复修改后的服务根检查结果相同。未运行真实SQL、HTTP或页面；中心三接点替换和上述取消来源／消费者仍待集成。

## 原干线失败解除的取消来源

[createTrunkFailureBenefitCancellationSource](trunk-failure-source.ts)提供`BenefitsSources.cancellation`的真实只读实现。`sourceId`必须是原`release_trunk_failure`操作号；沿[订单服务](../orders/service.ts)的`assertReceipt`核当前身份、准确订单历史、原项目／份额和运输取消子收据，再把完整未履行合同的原成交费用行含税额投影为取消基数。报价、订单与原权益仓储的快照须一致；不取当前报价或按货量重算金额。未确认的取消、部分减量及无准确来源的情况不能借这个全量来源返还。

中心将该工厂的延迟订单服务接到原权益构造参数的`cancellation`，保留已有`quote/acceptance/reservation`来源。原订单解除参加者须在同一写Native中保存解除对象和原收据后、事务提交前调用已有`transactions.returnForCancellation(store, access, enterpriseId, reservationId, operationId)`；返还原记录以该`sourceId`关联解除，不另造业务操作号或资金账。原订单的当前写权、审计和整笔回滚仍由原动作负责。缺已存根收据不会从`cancelled`状态推定成功；原消费接线、原动作结果中的返还入口和正式包资产仍由中心装配。

本来源只证明完整未履行解除的取消范围。既有返还服务继续决定整券能否恢复、到期和已撤回奖励的处理，并保存原价税优惠分摊与退款基数；退款基数不等于已付款或可原路退款金额。一般部分减量仍需原计费行的本次取消含税额，不能拿货物数量或折后退款额补造。此新增入口通过原源码图检查及真实订单收据／权益返还方法的内存验证，未运行HTTP、SQL、实际退款或页面。

## 到期批次与原收据

[到期办理](service.ts)按原报价占用整组释放，原收据记录本次实际变化的全部券和占用。收据最多容纳200张券；整组放不下时保持该占用及其券原状，留待后续批次，不先变更再省略结果。占用到期可将尚未到期的券恢复为可用，券自身到期才清除原预算占用；原规则、报价和金额快照不改写。同号恢复返回原批次收据，不继续处理后续批次；当前权益岗位撤销后仍拒绝。后台沿原办理表单提示整组处理与原号核对，没有新增任务、权限或操作账。

## 原表单的目录选择

[权益目录选择](../../admin/benefits/shared.tsx)按当前会话、企业和对象类型隔离检索与分页；结果逐行核对租户、企业、客户／收费项／服务线路／权益规则类型及原可选状态。刷新、占位、暂停、失败或目录失权时不提供旧选项，原表单关联值保留待核；只有当前查询成功后才可新增选择。切换范围会重置目录检索，普通查询刷新不清除表单输入。目录展示不授予发券、领奖或改规则的权限，保存仍由原服务逐对象核实。

## 发券的客户成员选择

[原发券表单](../../admin/benefits/actions.tsx)的指定成员沿原客户成员接口读取，逐行核对企业和客户；只有当前查询成功、非占位且未刷新时才可指定当前有效成员。刷新、暂停、失败或失权停止提供旧选项，已填成员保留待核；清空仍表示原客户共用券，不自动换客户或获券人。发券仍由原服务核当前成员、规则与发行预算，目录结果不替代保存授权。

## 已实施减量与按实优惠

[createContractReductionBenefitParticipant](contract-reduction.ts)提供 `cancellation` 及 `afterReceiptIn(context, receipt)`。中心在原异常 `apply_change_contract` 根收据保存后、同一写Native提交前调用后者，并将前者与原整单解除来源组合到既有 `BenefitsSources.cancellation`；该参加者没有新执行器、操作号、HTTP或账表。[合同快照读取](order-snapshot.ts)核原成交权益、双方已实施减量、连续订单版本及原含税计价差额；仅已约定首接净重的非零剩余费用可直接处理。包干保持总价时没有减价；包干须复核价、估价、整行取消的最低收费或减量后阶梯涨价仍需各自正式金额依据。

实际返还继续由 [BenefitsTransactions.returnForCancellation](transactions.ts)写原券预算与不可变 `BenefitReturn`。部分减量不恢复整券，退款仍独立核准；单有运输接受或数量差异不能作为退款批准。既有已实施但未记权益返还的旧操作不能因普通原号读取而补写，须由原领域另行核定办理路径。

[按实费用分摊](measured-allocation.ts)只读取原已消费快照和对应减量操作的已保存返还，逐行扣已移除优惠，复用原税务算法形成新费用金额。原报价优惠快照保持原样，费用通过 [MeasuredBenefitAllocation](measured-allocation-contracts.ts)另存返还ID、修订、摘要、剩余逐券抵扣及本笔折后金额。新费用不领券、不写返还；缺记录、来源不对应或金额不守恒时明确待核。已保存费用和原收据不按当前券有效期、规则或后续返还重算。
