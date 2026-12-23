# 实际结算接点

[当前合同报告](closeout.ts)把整笔收付与本合同的净核销分开。`movementUses` 仅在当前读取时投影，同合同正反流水交由原资金算法核算，其他合同的余额不算本合同余款；属其他合同时、结果待核时不编造可处置余额。该投影不写入历史版本。[报告详情](../../admin/settlements/detail.tsx)核对原费用或款项归属，按选定的历史快照与当前可读原账对比；未列字段不当作零。未入账的减量收费仅按关联货物和原计价性质进入准备，原价税、首接和凭据仍经[原收费服务](order-charge-pricing.ts)复核。

[财务结清核对](closeout.ts)按合同范围、销售、采购、附加费、成本、理赔、对账、收付、退款和票据列出原账待办。分工提示不计入业务指纹，实际的交易依据和原账版本仍参与判定。[合同收费行](../../admin/settlements/closeout-review.tsx)按原销售报价或采购委托定位，已入账回原费用，未入账由有权岗位[准备费用](../../admin/settlements/form.tsx)。来源固定，减量核价仍需财务按原约定办理。提交前重读本方同一报告及同一收费行；内容变化时回原报告，不从旧行另建费用。

运输合同约定减量重议包干总价时，[原费用核价](charge-quantity-changes.ts)只接受与该合同、成交收费行及已实施货物减量匹配的依据。双方重新议价、维持原价及无应收分别留存原确认；已入账差额走原反向调整。[结单复核](closeout-reduction-review.ts)核对本行最新适用的减量及财务确认，不按吨数比例推算金额。终止实退批次的交付义务不等于未首接减量。

项目页按需读取[本方项目结单汇总](closeout.ts)。沿[财务路由](http.ts)进入一次原事务，先按项目服务核定当前范围，再逐份核对本法人销售合同、当前业务账及实际保存过的报告版本。返回前再次读取授权与合同清单。分段直签的协调关系不提供其他企业的财务权限。项目汇总不发起结清命令，不合计各段货量，也不创建第二份结单历史。

当前结单视图的 `lineSummary` 从本业务已授权的原费用和票据明细按销售、采购、赔付、追偿分向归集。只统计已确认金额，待收付与超收付分别列示，不跨费用、合同或方向冲抵。草稿只计笔数，票据缺依据保留待核；已知超额须沿原费用处理红冲。该视图不修改历史报告，也不能证明未入账的义务齐备。

从[本方销售合同或独立服务](../../admin/settlements/detail.tsx)进入结单时，业务类型及编号随[原报告办理页](../../admin/settlements/form.tsx)传入。阶段报告保留当前事实；财务结清须提交刚核对的来源指纹，服务端按原交易与未结事项复核。当前报告中的 `financialReview` 区分尚未确认、已结清及需要重开，引用上次正式结清版本和具体费用、款项。后存的阶段报告不撤销原结清。历史导出仍只读保存快照。

共用款项先沿原核销行及双方确认的预收结转识别本合同用途。其他合同用款不计本合同未处置余额，理赔款按原赔付或追偿核定。财务、履约和单证票据分别判断，不能用已列费用余额为零推定费用义务全部齐备。

[本人账务](customer.ts)按服务企业、客户档案及当前成员关系逐笔读取。合并付款的各参与方分别核对，读到末尾时再检查任职版本。调岗、撤销再加入或关系不唯一时须重新读取，不沿用先前结果。

[销售合同收费核对](closeout-obligations.ts)从本合同成交报价、接受份额和项目范围核对原销售行。单主承运只取主合同，对外委托按本企业已接受的采购行计应付。分段直签只读取当前卖方、当前合同和对应份额，不合并相邻合同的相同货物或同名收费行。逆向委托按原接回计划核所属合同。采购收费回到[原委托计价](../finance-procurement-sources.ts)核实双方、交易、期限及价税，调账和付款不改原价。未取得采购权限时隐藏采购明细。未决委托、取消影响和无原行可核的费用保留待办。

装配时在同一财务事务成对接入 `createCloseoutContractFeesSource` 的 `wrapCloseoutSource` 和 `assertReadIn`，后者供 `closeoutContractFeesRead` 复核历史采购阅读权。收费行全部对应仅证明已知合同范围，不确认全部变更、迟来费用、预付款、票据与履约单证已处理。

撤回未成立的委托须核原签发和撤回前状态。已接受后取消则回读[首次接受](../finance-procurement-sources.ts)、[双方取消](additional-charge-bases/original.ts)及[执行与预留](../waybills/facts.ts)。取消待答复仍保留采购责任。双方确认取消后，原运费尚未成立、草稿已作废且无账务影响，或已按双方确认全额冲减时，收费行显示“委托已取消”。原稿未处理、受托方拒绝取消、已入账仍有差额不能据此免除债务。取消前实际已发生且另行核准的费用、退款、红冲各核各的原件。

普通[费用准备表单](../../admin/settlements/form.tsx)在“分段委托”来源下提供[采购委托费用选择](../../admin/settlements/commission-source.tsx)：沿本企业 `transport-plans` 原分页／详情，只选已接受外委的原采购计算行。供应商、版本和原净税价在选择时展示；选入只写原委托与行引用，生效、双方历史、实际到期条款和入账仍由原费用服务重核。缺 `plans:read` 时保留原编号办理路径，不借选择器授予采购或供应商读取权限。

原[业务权威端口](ports.ts)接受可选 `relation: { counterpartyId, direction }`，与[票据端口](../invoices/ports.ts)共用。原[收据与账单复权](receipt-authority/index.ts)、[款项保存](money.ts)、[银行导入](movement-import/service.ts)及[票据逐费用读取](../invoices/read-authority.ts)传入原对象保存的往来方和应收／应付；客户预收、退款关闭与分配原收款明确保留客户应收关系。未传关系的成本／整合同读取保持原销售语义。参数只定位候选，返回的租户、企业、合同、往来方与方向仍逐一核对；中心须在同 Native 由原订单／委托生产准确权威，不能按企业成员或供应商编号推定全量授权。

委托采购费用仍使用采购方本企业原 `purchase` 计算；供应商可读的[委托投影](../transport-plans/projections.ts)仅共享约定行名及净税价，不包含采购方内部科目／规则快照。供应商形成应收前须把原委托行关联到其本企业明确启用的[收费项／科目](../billing/contracts.ts)及核准价税依据；当前收费项配置可复用，但尚无“原委托行→供应商收费项／依据版本”的持久关联。缺该映射时保持待配置，不复制买方完整 `billing`、不拿当前目录改写历史法人、不另算委托价格；[费用准备](charges.ts)原快照归属及方向校验继续生效。

普通收付款凭证与账单可用[原费用主体选择](../../admin/settlements/charge-origin-picker.tsx)采用本企业已确认运输／服务费用的原合同、往来主体及方向。用户明确采用后只填原关联，凭证实际金额／付款收款人、银行核实和账单本次金额仍分别办理；已有账单行不由再次选择覆盖。理赔仍沿原赔付／追偿入口，未实收凭证不因采用费用变成到账。

普通[费用准备表单](../../admin/settlements/form.tsx)通过[原合同费用选择](../../admin/settlements/charge-source.tsx)读取本企业已成交运输／服务合同及已接受报价，选入原来源与费用行，展示原价税快照；提交仍由原费用服务重新核定真实来源、生效条件和到期日，不把报价显示当入账。核销、对账与[开票申请](../../admin/invoices/form.tsx)共用[已确认费用选择](../../admin/settlements/charge-select.tsx)，沿原分页／当前详情读取，账单按原方向与往来主体筛选。展示的未清额不替代款项资金上限或发票额度；申请不代表到账或已开票。没有目录读权的原办理入口仍保留编号输入，服务端权限不放宽；采购委托的独立到期条款与真实费用权威缺口仍按下文处理。

从已确认款项详情进入[原核销表单](../../admin/settlements/form.tsx)时，款项编号与该次已读来源绑定，费用继续按原往来方和应收／应付过滤；表内复用[当前资金上限](../../admin/settlements/movement-funding.tsx)，分列已结转预收、受益分配占用和当前未核销资金。办理人可刷新原款项及占额而保留输入；款项版本变化沿原冲突提示重新核对。金额仍手填，保存仅调用原核销服务，由同Native重新核当前可用资金及每笔费用，不在前端相减或自动占额。

[对账建议详情](../../admin/settlements/detail.tsx)可把仍有效的原建议带入同一核销表单。已核实款项、往来方、方向和来源指纹一致时，预填建议的正金额行，办理人核对并补本次依据后提交。提交前重读原建议，来源变化保留表单输入并提示回旧建议重新准备。实际核销仍由原服务核定当前款项与费用。

原对账建议的当前来源同时核原费用、款项、账单和预收用途；建议可分配额扣除已结转通用预收，来源指纹包含共同资金占额及用途版本。核销仍走原金额服务，准备稿不占额、不确认到账。

同一费用分到多张账单时，[原账单付款口径](statement-amounts.ts)同时约束对账建议和付款子单。本账单行扣除自己的净核销及待付占用；已明确归属另一有效账单的金额不重复扣本行，仍从全费用余额扣除。无原账单归属的流水与占额按可能已用于本行保守扣减，不补写旧流水、也不据此标记整张账单已付。新核销只从原确认付款子单或有效对账建议取得账单引用，替代账单承接原行的付款和反向流水；银行到账与账单确认继续分开。

[企业账单列表](../../admin/settlements/index.tsx)沿原 [GET](http.ts) 使用 `payment=current` 返回与账单编号一一对应的当前付款摘要，原账单正文保持不变。可组合签约时的往来方名称、登记日期、账单编号、收付方向、确认状态及付款状态。[原服务](statements.ts)先按当前完整业务范围筛选，再在同一事务逐批读取有效账单并按原核销口径计算付款状态，最后分页并返回完整总数。缺付款事实的有效账单显示待核，草稿和已替代版本保留原文，均不可报成未付。未筛付款状态时只读取当前页的付款摘要。不带新筛选的原 GET 仍返回旧账单列表。登记日期不表示合同账期，预收、待核银行凭证及未归属退款仍从原款项查看。

[到期收款](charge-due.ts)由原费用详情和[客户财务](customer.ts)在原事务内读取。只按已确认应收、可信到期时刻、原净核销、争议认可范围和本费用待付占用核定可催金额。待确认账单不推迟合同到期；实际结清即停止催付。原付款或合同预收结果待核、转账凭证待核或同合同已核实收款尚可核销时，先回原记录核对。合同预收不能按每笔费用重复扣除，已结转用途的资金不当成本合同可核余额。`SettlementChargeService.collectionIn` 供原通知参加者在当前读权内消费，只有 `due` 状态提供催付金额；收件人、去重、发送前重核和实际投递仍由原 MM20 负责。

对账建议同时消费[原逐行认可范围](statement-disputes/exposure.ts)。争议未办结时，只建议该费用及所选账单认可额扣除原净核销、待付／分配占额后的余额，不把争议额用于填满原收款。来源指纹包含原往返及认可结果，单独改变认可额也使旧建议需要重新准备；原建议与同号收据仍保留当时金额。缺逐行来源且原账单存在异议／替代时明确待核；正常无异议账单仍沿原资金和费用余额。

从建议办理核销时，[原核销入口](money.ts)在同一写事务复核[建议版本和逐行可核销额](reconciliation.ts)。可以选择少核几行或降低本次金额。超过任一行原建议或在提交前发生认可额、款项、用途、费用占额变化时，须重新准备。正向核销保留原建议引用，可从原款项回查。独立登记的实际银行款项继续沿原核实和核销路径。

对应固定服务图2入口、1,511份源码零诊断、零落盘；实际原服务内存联验复现12,000元账单、认可7,200元、净核销2,400元、待付占用1,200元时旧建议8,400元，修后建议3,600元。认可变为6,000元后旧建议指纹失效，重备2,400元再交原资金服务核销；认可余量耗尽后建议为零，银行原金额和历史收据不变。加载115份源码，没有真实SQL、HTTP／Guard、页面或银行验收。直接前置为同目录`statement-disputes/exposure.ts`的原`readStatementDisputeCoverageIn`增量；该既有来源本片未改字节，须随原认可部分付款组先安装或同片核收。

对账准备从[原收付款选择](../../admin/settlements/movement-select.tsx)或已读款项详情进入：先重读本企业原凭证，再按其往来方、收付方向与已绑定合同筛选原已确认费用。被拒凭证不可选；待核实和unknown凭证仅能保留核对候选，不代表到账或允许核销。保存原建议仍由[原服务](reconciliation.ts)核金额、占额和账单范围；换凭证不自动删除已选行，不把前端选择当授权。

退款核心缺陷窄修已固定：[money.ts](money.ts)的`recordRefundResult`中，成功、失败结果都须有不早于原款项及原正式占用的可信时间和原结果号；unknown继续保留占额。不改正式SQL、原收据纯合同和后台form的中心窗口。

本次支付观察窄修最小文件集为本说明、[payment-orders/service.ts](payment-orders/service.ts)和新增[payment-orders/observations.ts](payment-orders/observations.ts)。原普通财务观察与已验回调/原worker共用结果判定；后者只消费同Native已持久`PaymentEvidence`及原派发收据，不创建operator、当前成员或发送权限。其他已冻结财务字节不动。

已提交的双方账单从[原详情](../../admin/settlements/detail.tsx)进入[关联替代草稿](../../admin/settlements/statement-replacement.ts)，重新读取当前租户、本企业原账单并固定原方向、往来方和替代引用；只带原费用编号，逐行金额和新依据由本次明确填写，不复制旧签名。保存仍是新草稿，正式提交才由原账单服务同事务将旧单标记为已替代；旧单确认和历史记录保留，核销与付款不重复执行。

[入口](index.ts)导出合同、原收据投影、HTTP定义及[应用服务](service.ts)。[仓储](postgres.ts)使用传入的原 PostgreSQL 事务；[正式迁移](../../migrations/001-postgres-baseline.sql)已纳入中心迁移链；这里只说明结构，导入模块不执行迁移。

宿主构造 `MultimodalSettlementService(execution, visibleEnterprise, sources, clock)`，在同一 `EnterpriseExecution` 回调供给 `SettlementStore.settlements`、当前 `SettlementAccess` 和原企业成员。写入共用 `multimodal_operations.settlement_result`、原企业快照、操作号冲突判定和同事务审计。不能为财务增加另一操作账或嵌套事务。

`charges`、`money`、`statements`、`closeout` 和 `customer` 分别办理费用与收入、真实收付核销退款、双方对账、结单版本及客户财务。业务依据只来自 [SettlementSources](ports.ts)：MM02主体账户、原订单／服务、履约、变更、直接成本和票据结单事实缺失时拒绝确认，不接受客户端补造金额依据。客户办理还须经过 `customerBusiness` 当前本人／获权企业客户范围。

[原费用准备](charges.ts)的 `prepareIn` 供普通办理与[批量导入](charge-import/README.md)共用：新增草稿保存后及同来源复用返回前，逐原费用复核当前业务权，再核当前企业、财务岗位与 `settlements:prepare` 写权。撤权使原事务失败；原号读取仍先走不可变收据，不重取当前价格。此检查不确认费用、收入或收付款。

费用确认与草稿作废在原费用保存后复核当前业务权、企业及 `settlements:confirm` 财务岗位；失败时原交易映射、费用状态和原收据由同一事务回滚。确认仍先核原来源指纹，作废及原号回读不重取当前计价；已确认费用继续只走原调整动作，不能覆盖为草稿或作废。

从本企业已确认费用详情可按原合同条款或双方已确认的变更凭据追加差额。[原费用调整](charges.ts)核原费用修订、往来关系和差额价税，将核实依据与正向补收／补付或反向冲减一起记入原调整行。同一原费用与凭据行只能入账一次，原收据继续按原操作号读取。已确认收入及采购可抵扣税仍按原约束校验，调整后的费用供原账单、蓝红票和结单读取。请在凭据中列明已核实的原价税结果与支持资料。

原 HTTP 地址和 `settlements:confirm` 权限继续使用。[差额请求的 OpenAPI 投影](http.ts)由中心 `multimodalOpenApiSchema` 在默认转换前调用 `chargeAdjustmentOpenApiSchema`，输出两个闭合的 `oneOf` 分支。依据仍随原调整行保存在既有 JSON，迁移和新账表均无需增加。

对已经确认、且原包干条款明确要求减量后重议价格的运输应收，[费用调整表单](../../admin/settlements/form.tsx)可选入本费用关联的已生效减量，展示逐行原有效量、减量后数量和已实收量。[减量参加者](charge-quantity-changes.ts)从同一原事务核成交报价、费用行、不可变订单版本及原减量实施收据。财务在原差额入账填写双方确认的实际未税、税额、含税额和金额凭据；减量只证明原业务范围，同一费用和减量只关联入账一次。原收据保留准确引用，银行凭证、已有核销与票面不会被覆盖。条款保持总价或已经按实计量的费用继续沿各自原路径，不能按减量比例自动冲减。中心只需将 `settlements/charge-quantity-changes` 登记到原源码、编译与声明资产，无新路由或迁移。

同一收费行在减量前尚未确认时，[原费用准备和草稿刷新](../../admin/settlements/charge-source.tsx)采集双方确认的最终价税、确认人、时间及凭据。[原合同计价入口](order-charge-pricing.ts)复核最新相关减量的实施收据、原成交报价、计税快照和已适用优惠，保留原交易号、费用行和到期约定。新总价和证据随原费用草稿保存；确认时按保存的证明重读原来源，后续减量使旧证明不能确认。已确认费用不能被覆盖，仍走原差额调整；没有真实新总价时不按比例或旧报价入账。[开票资料](../invoices/basis.ts)按原价税口径消费新费用总额。

若双方凭原减量核准该笔尚未入账的固定包干收费未税、税额、含税额均为零，财务在[原费用确认页](../../admin/settlements/form.tsx)选择**核定无应收**，复核说明连同原双方价税凭据和原操作号保存在现有费用及收据中。该操作沿原未入账状态保存，不确认交易、不形成应收、核销、收入或开票额度。普通作废不等同核定；重开须登记更新的双方确认时间及新凭据，旧收据仍按原号读取。[结单收费核对](closeout-obligations.ts)只认仍对应本行最新原减量且能在原事务内回查原核定的记录；失效或缺证仍待核，原预收、账单和票据义务分别处理。已确认正额的费用仍用原冲减路径。本动作继续用原费用决定入口和权限，无新增数据表或迁移。

对**已入账**且原包干约定减量后重议的费用，若双方确认维持当前价税，从[原费用详情](../../admin/settlements/detail.tsx)登记本次双方凭据。服务复核最新未办减量、原实施收据和不可变订单，以及双方确认的未税、税额和含税总额与当前原账相等；不同则走原差额。原费用仅追加核价历史和同号收据，原金额、账单、收付及票据不改，也不产生零额调整。已纳入本次总价核定的减量不能再以原号冲减。[结单收费核对](closeout-obligations.ts)检查最新相关减量是否已由实际费用、原冲减或双方维持总价处理；后续减量没有凭据时回到待核，旧报告保留。这一检查不会代替完整财务来源、退款、预收处置或红字票据。本动作沿原费用决定入口，无新表或迁移。

中心需将 `SettlementSources.fee` 的可选第五参数 `revisedFixedTotal` 从 `src/service.ts` 原费用包装器透传到 `originalFee`，由 `src/finance-sources.ts` 原合同分支传给 `applyAcceptedOrderChargePricingIn`。报价、审批、收费准备及确认均沿原事务与接口；新价税写入现有费用和收据快照，无新迁移。

采购接线目前有两个明确前置。原[中心业务来源](../finance-sources.ts)的`business`仅返回合同客户与`receivable`，而[原业务复权](read-authority/index.ts)、[收据复权](receipt-authority/index.ts)、款项及票据都校验准确对方和方向；同一主合同可有多个供应商应付，只补`fee`生产者仍会被这些接点拒绝。中心须统一补足原委托／交易、对方与方向的当前权威，并同步逐对象及列表范围，不能把采购委托ID伪装成另一个运输合同，也不能扩大为全企业授权。

原[委托合同](../transport-plans/contracts.ts)已保留供应商、采购计费快照和接受凭据，但没有独立采购结算到期日；费用合同的`dueAt`必填。因此不能直接拿对客合同到期日或本次读取时间生成采购应付。采购结算期限及其历史依据须由原委托责任模块确认，再由中心同Native来源提供；正式金额、双方账簿及分配成功链尚不能以当前应收来源替代。

历史结单、导出和原收据重放通过 `business` 重新核当前原业务范围，通过 `attachment(store, access, enterpriseId, attachmentId)` 返回的租户、企业、文件ID与名称复核附件。不得用保存时的附件快照绕过当前公共文件ACL；复权不重算或替换原报告金额。

结单[原保存表单](../../admin/settlements/form.tsx)先读取本企业准确业务的当前报告，在[原事实复核区](../../admin/settlements/closeout-review.tsx)展示待处理事项与费用余额。首次已读依据绑定本次输入；刷新揭示变化后保留说明和附件，须明确采用已查看的当前依据。读取失败、占位、刷新或当前读权不足时停止新保存，原unknown仍只读同号收据。

[CreateCloseout](contracts.ts)的可选`sourceFingerprint`只约束新保存：原事务重新计算事实后逐字匹配，不一致返回修订冲突。未传字段的历史命令及指纹保持原样；同号重放先读原结果，不能按当前金额改写历史报告。当前报告和历史导出结束时复核企业可见性与财务读权，追加报告前后复核结清权限；事务中失去岗位时回滚本次追加。后台状态不替代服务端结清规则，真实SQL／HTTP／页面与完整来源仍须同版验收。

## 预收用途与原资金

[money.ts](money.ts)在原基础余额计算后，通过同Native的`SettlementSources.prepaid.funding`读取已执行结转用途。普通核销使用`availableUnallocatedAmount`，退款同时核这项未核销余额及`availableForRefund`；`purposeHeldAmount`与两项可用额须逐项加回原基础余额，来源缺失或不一致即拒绝新增办理。本企业客户收款必须取得该来源，供应商付款沿原付款账，不套客户预收用途。原银行余额、金额、正反核销及收据字段保持原含义，没有用预收余额替换银行余额。

[当前款项资金读取](movement-funding/README.md)复用上述原消费者，向原详情分别投影银行账余额、受益分配及预收用途后的当前资金上限；原银行账余额不再标成当前可申请退款。读取失败、待核或来源变化时不显示可用额，中心注册与真实运行边界见模块说明。

退款草稿、正式占额和原结果共用该核对，核原在途退款只排除本退款自身；其他退款、受益计划和已结转用途继续占额。成功退款仍追加一次原反向核销，unknown仍保留原号和占额。原操作重放先返回获权历史收据，不用当前用途余额重写旧结果。[基础资金函数](payment-orders/funding.ts)只读原分配与退款，没有反向调用预收，避免与[用途计算](prepaid-balances/funds.ts)递归。

## 结单原成本

[普通成本入账](closeout.ts)在原成本追加后重新核全部分摊业务、当前企业及 `settlements:cost` 财务写权；权限撤销或企业关闭使原事务失败，成本和原收据一并回滚。此复核只读取当前授权，不重算原核准金额、税务及尾差，也不在原号回读时重新取当前价格来源。

成本更正先沿原历史读取器核完整前版，再在追加后逐版复核原分摊业务；被新版本移出的合同也属于本次更正影响范围。前版缺失、原归零收据不完整或历史业务撤权均使办理失败，不能仅凭新分摊仍可读替代旧账。核权沿原保存金额与分摊，不按当前比例重算历史。

[成本列表](closeout.ts)仍在原仓储分页前使用完整业务范围；返回前逐笔复核成本的全部原分摊业务，再读取同一当前范围及财务岗位。范围或来源版本中途变化时拒绝这一页，空页也核范围与岗位；不以页内过滤改写原总数，不借已取得的分页结果延续失效权限。

[原结单](closeout.ts)通过[成本读取](closeout-costs.ts)消费[完整历史与归零收据](cost-reversals/history.ts)，逐版本核当前业务读权、原分摊及唯一后继；缺前版、缺归零原操作或范围变化时不能继续出具当前结单。当前本合同正金额份额仍按原税务状态显示暂估，已核归零及零份额保留历史税务原文，但不计入当前成本暂估提示。只核原分摊，不重新计价；报告指纹保留原当前成本构成，读取历史本身不重开报告，后续成本变化仍使原结清待处理。完整采购义务、未记账与迟来成本仍由原closeout来源给出，读取到空成本不能证明齐备。

## 结单附件

[CreateCloseout](contracts.ts)增加可选`attachments`，复用`CloseoutDetails.attachments`的原引用合同；未传字段的旧命令及原操作指纹保持不变。[原结单保存](closeout.ts)将人工引用与本次真实来源附件按原文件ID合并，同ID异名或合计超过200项拒绝。缺原明细时不能仅凭人工附件补造报告；人工附件不参与原事实指纹，不改变金额、财务状态或旧版本。

追加报告前调用现有`runner.assertCloseout(context, value, true)`，由原Native逐文件持有冻结版本；原收据和历史读取继续按当前业务及文件ACL复权，同号恢复不重读当前事实、不覆盖原报告。没有新增附件表、迁移、HTTP或中心接线。当前读取仍展示当前原事实；人工补充随其已保存报告版本和原收据保留。

[结单原表单](../../admin/settlements/form.tsx)与[嵌入字段](../../admin/settlements/attachments.tsx)使用`CloseoutAttachments`、`useOriginalAttachmentConnection`及准确`closeout_business/enterpriseId`，proof只转为原引用。附件dirty/busy合入父表单，选择前后核寿命；业务变化后旧选择不能直接保存。人工附件随原保存动作持久，不把上传完成当作财务结清。

必要stdin冒烟已调用真实`SettlementCloseoutService`和`SettlementContextRunner`，验证同事务逐文件持有后才追加、来源附件与人工附件合并、金额/状态/来源/旧版本不变、同号历史恢复、当前撤权拒绝、同号正文冲突、同ID异名及缺原明细拒绝。仅使用内存仓储，无实际HTTP/SQL/对象存储执行。[作者成果及中心验证边界](../invoices/README.md#原表单附件)与本节一并固定；中心已通过隔离其他WIP的前后端源码类型检查，实页和真实持久执行仍未验，不能据此提高整Core验收结论。

## 原合同净收款

`service.payments.observeIn(context, order)` 不启新事务。`context` 为 `{ store: { settlements: SettlementRepository }, access: { tenantId: string } }`；`order` 为当前原订单服务已经复权取得的 `{ tenantId, enterpriseId, id, kind, currency, customerId }`。调用者在同一原订单事务传入真实仓储，订单参数不能来自未核权请求。

返回与订单 `OriginalPaymentGateFacts` 对应的 `{ tenantId, enterpriseId, orderId, currency, status, confirmedNetReceived, evidence }`。绑定合同的预收取原确认金额减实际成功退款；未绑定合同的款项只取本合同费用的净核销，不把同一笔预收与核销累计两次。缺记录、未确认款项或相关退款在途返回 `unknown/null`。已真实全退才可能是已知零额。此入口不确认到账、发运或合同生效，由调用方原规则处理门槛。

[原费用确认表单](../../admin/settlements/form.tsx)和[费用详情](../../admin/settlements/detail.tsx)复用[原计费依据](../../admin/settlements/charge-basis.tsx)，直接展示该费用保存的往来关系、原价税、计费输入／期间、计量凭据、规则与税务发布版本及原计算步骤。确认／刷新／追加调整／抵扣办理仍调用原费用命令；表单不读取当前配置、不重新试算，不把报价输入标成已核现场实测。外部核准费用保留实际核准金额和本企业科目／税务映射，计算结果或计量缺失明确显示，不补零、默认税率或假sales计算。表单在原数据读取失败／刷新／占位或修订变化时不展示旧确认依据；原办理人与操作号及保存权限保持。

### 原合同按实计费参加者

`applyAcceptedOrderChargePricingIn(context, order, original)` 从[同一成交报价修订](order-charge-pricing.ts)读取原行的[合同价格性质](../billing/contract-line-pricing.ts)，返回原 `SettlementFeeFact` 并附 `contractPricing` 留存依据。`context` 使用原调用方的 `store/principal`，`original` 为其已核权原费用事实且不含推定到期日；本参加者不打开执行器或新事务。新费用的来源指纹与原账保存该依据，[普通费用准备与确认](charges.ts)仍核原企业、真实双方、价税及当前财务权限。原收据沿既有保存结果读取。

固定包干保留原价税；数量减少是否改总额沿原条款明确处理。按实入口目前支持运输合同的首接净重、吨计费和无原优惠分摊：逐行读取原合同或项目唯一货物仓储的首接记录，核原不可变版本及凭据，kg／tonne 精确换算；当前有效合同量须由原首接完整覆盖。申报100吨、首接99.6吨时，未接0.4吨仍待处理；在原双方减量已生效后按原120元含税单价计算11,952元。到站复磅、交接、损失或申报量不冒作首接量。已有已确认费用不再准备第二笔或覆盖旧金额，后续差额沿原调整入账。

[原报价行](../orders/contracts.ts)随成交保存 `contractPricing`，[正式原费用来源](../finance-sources.ts)在已核当前订单和双方后调用本参加者。历史缺项保留既有合同语义，新草稿或提交明确逐行定价条款。新正式报价须明确本行约定，参考估价不能发为无条件可接受的确定金额；本行期限直接来自该原条款，不能从多个付款节点擅选期限。采购委托不调用本入口，仍使用原采购来源和本企业映射。根资产和普通前后台入口沿原合同及原费用登记，未新增表或迁移。

已做原费用服务和 runner 的必要内存冒烟：参考估价和缺条款拒绝，固定12,000元保留，首接未齐拒绝，真实生效减量后99.6吨按原含税规则保存并确认11,952元，原计量与修订留存；原号回读不因随后首接来源缺失再计费。对应服务／后台及原声明的完整源码图14根2,689份、零诊断、零落盘，页面检测无项。第一次类型检查误用后端配置读取前端依赖，188项诊断保留为配置入口错误；随后沿原后台配置及声明核验通过。真实SQL、HTTP／Guard、页面、文件、优惠按实分摊及完整最终义务未验，不据此判MM10完成。

原有效账单详情提供[关联替代草稿](../../admin/settlements/statement-replacement.ts)入口，目标[表单](../../admin/settlements/form.tsx)重新读取原账单，固定原双方、方向及replacesId，只带费用关联；本次行金额和新依据明确填写，不复制旧金额或双方签名。保存仍为原SaveStatement/expectedRevision=0的新草稿，提交才沿原服务同事务替代原单，之后重新确认；原账、争议、收付及票据各自保留。原单版本变化保留本次输入并停止保存，不能换原单继续提交。

## 对账准备稿

`service.reconciliation.page/get/save(principal, enterpriseId, input)` 对应 [HTTP定义](http.ts) 的 `settlementReconciliationDrafts`、`settlementReconciliationDraft`、`saveSettlementReconciliationDraft`。`get` 的第三参数为原稿ID。

准备稿保留原款项、费用、可选账单、确定性候选金额和来源指纹，使用 `settlements:prepare`。保存不产生核销、退款或占用。读取返回来源是否变化；再次准备追加关联版本，核销只能人工转入原财务入口并重读余额。Agent T16调用同一服务，仅得到准备稿收据。

[后台贡献](../../admin/settlements/index.tsx)集中提供账务列表、详情、办理和结单页面；[客户合同](customer-contracts.ts)与[客户HTTP](customer-http.ts)不开放采购成本或营运权限。财务页面依赖中心将 `SettlementResultSchema` 加入原企业收据解析，再装配路由与权限；单独贡献页面不代表真实宿主已接通。

[原账详情](../../admin/settlements/detail.tsx)分别显示录入款项金额和已核实资金。pending／unknown 的确认金额、退款、净核销、可分配余额和可退额显示“尚待核实”，rejected 显示凭证未通过核实；confirmed 才显示原账金额，包括已知零额。对账准备稿的余额和候选核销额沿保存时的 `movementState` 展示，后来款项核实或来源变化不会把旧准备稿补成已确认资金。费用未清额和实际资金状态分别保留，前端不重算余额。

客户账单的历史费用名称、业务引用、修订和时间只取`chargeSnapshots`。旧账单缺该快照时四项保持null，原账单行金额仍返回；当前费用仅用于核当前客户业务权限及另列完整费用余额，不能补成账单历史。[客户服务](customer.ts)的详情、业务账务内嵌账单与JSON导出复用同一投影，[客户页面适配](client.ts)显示“费用名称未记录／原费用依据未记录”，缺原业务引用时不生成业务跳转。已有快照仍按原文展示，并同时复核当前费用及原快照业务。

该窄修固定范围为本说明、[customer.ts](customer.ts)、[customer-contracts.ts](customer-contracts.ts)、[client.ts](client.ts)。客户HTTP和OpenAPI继续消费同一`CustomerStatementSchema`，其中行`chargeName/business`现在允许null；中心须同批固定合同及消费者，不能只更新服务端。必要原服务＋客户端投影内存冒烟已核旧快照缺失、原文保留、当前／原业务与客户成员撤权；40元账单行与100元原费用完整余额在导出中保持各自含义。原配置三根noEmit本组无诊断，依赖图仍有中心附件`observeUpload`合同三项错误，未记整体编译通过；Impeccable detector无发现。未运行真实HTTP、SQL或页面，没有新增测试脚本或临时产物。

客户财务同号重放先核当前读取权限、原办理人和原请求指纹，再读取原结果；仅新动作要求客户财务岗位及企业可写状态。原服务内存反例已复现“GET原收据可读而POST同号重放因失去写岗位失败”，修复后两者返回一致：当前账单已是第8版替代状态，仍恢复当次第2版确认结果，不重办、不写第二收据。新操作、同号不同正文、业务撤权或成员失效仍拒绝。该检查不代替宿主对原收据恢复用途的准入核验。

[客户读取](customer.ts)在同一事务内记录本次已核准的企业、客户与原业务引用，返回前逐项重核当前业务及客户成员；空结果也复核原客户范围，付款总单涵盖每个原参与方。原收据和同号恢复同时核当前对象与当次结果的历史业务范围，结束复权不重算金额、不读取当前可退资格、不要求新办理岗位，也不覆盖当次版本。

`createSettlementsClientPort(http)` 位于[客户适配](client.ts)，消费宿主原请求端口及 `ClientLifetime`。费用、原账户、对账、收款和退款草稿使用客户HTTP；核销行的 `availableRefundAmount` 由原账减去冲回和在途占用，前端不重算。安全操作定位只保留企业、客户、原业务引用；原收据带回 `business/movementId` 核对原目标。失应答、重复执行和未知结果只查询原操作，不换号重发。

客户投影的 `revision/sourceUpdatedAt` 只表示该原对象；费用和款项的 `balanceSource` 另标原调整、核销及退款构成的来源指纹与最后记录时间。原收据始终投影当次结果的版本和时间。历史账单行未保存费用修订、款项账户快照未保存来源时间时返回 `null`，不取当前配置或读取时间替代。客户导出的费用余额也标注独立来源，与原账单归集金额区分。

[退款关闭观察](refund-applications/closure.ts) 的 `RefundApplicationClosureReader(sources).observeIn({ principal, store, access }, { enterpriseId, customerId, business })` 供原客服事务调用。`sources` 消费本域原 `business/customerBusiness` 权威；`store` 是同一 Native 的 `RefundApplicationStore`，`access.communicationPermissions` 须含 `support:read`。每次前后核当前客户成员和精确 `business.kind/id`，仓储 `closureCandidates` 只从原款项／核销／费用与申请快照定位来源，不另开事务、不写资金。

受托企业自己的关闭依据使用 [受托财务出口](delegated-closure/index.ts) 的 `createDelegatedSettlementClosureSource(options)`，直接作为 [承运客服参加者](../integrations/carrier-logistics/support-participants.ts) 的 `delegatedBusinessClosure`。原交换结果及工单办理仍由 [承运组合](../integrations/carrier-logistics/support-closure.ts) 核验。本参加者回读原工单、委托当前及历史版本、原销售合同、双方企业和目录关联，并前后调用准确委托的 `assertBasisIn`；客服身份保持原样，只返回 `complete/disputed/refundPending`。

[最小来源合同](delegated-closure/ports.ts)要求 `nativeIn(context)` 读取原执行器已登记的 Native，`repositoriesIn(context,native)` 返回相同 Native、租户和同一个 `store`，退款申请仓储也须在此 Native 构造。`assertBasisIn` 复用当前承运客服的准确原委托／计划权威。`financialScopeIn(context,basis,repositories)` 须从原采购义务提供受托企业、购买企业、本企业购买方客户目录号、准确合同／委托版本、全部本方费用ID及准确归属于该委托的未核销预收款项ID；`complete/sourceVersion`覆盖未记账义务、变更、历史及全部责任范围，不能由现存账行或企业成员关系推定。

读取逐项核本方费用与同一原双方交易、原账单、核销和款项／账户来源，再沿原退款申请 `closureCandidates` 完整分页；退款分配只关联已核费用，未分配部分只取原权威明确归属的款项。待审、退回、草稿、批准未执行、unknown和失败未处理保留阻断，handled仍核原资金终态；原申请快照不会因后来改草稿而消失。缺原交易、款项、申请或范围时 `complete=false`，空账行也不表示已无争议。没有重算金额、保存资金、释放占额或新增HTTP／SQL。

当前 [中心费用来源](../finance-sources.ts)仍只提供原销售合同的客户应收，尚无受托采购义务及本方完整映射生产者；`financialScopeIn`未接或只取得部分范围时，此出口保留不完整。中心须接此最小来源并固定 `delegated-closure/{index,ports,service,refunds}.ts`，不能把销售方无争议或空退款集合用于受托方关闭。

返回 `complete/refundPending/reasons/reasonsTruncated/sourceFingerprint/sourceUpdatedAt`，原因上限50条，只含原因码及原对象ID/修订。草稿、待审、退回、批准未执行、unknown、失败待处理均保持阻断；申请标记 handled 也须读取原退款真正终态。缺来源时 `complete=false`，无已知阻断时 `refundPending=null`，调用方不能转成false。中心把它与原账务争议事实共同接入客服关闭门槛；本观察不授予完整账务读取、不释放退款占额。

T15 原账读取另消费 [独立运营投影](../reporting/operations/access.ts)：原宿主每次提供 `operationsRead + platform-operations:read + dataScope=all + operationsEnterpriseIds`。本域拒绝运营身份的经营草稿和写动作；跨企业付款总单及原收据逐子单核当前企业集合。普通财务与客户仍沿原成员／本人权威。HTTP Guard及原业务／文件来源须由中心保留同一独立读权，不能构造企业成员或 `supervisionRead`。

## 逐合同付款与受益分配

分配和回退的业务复权、分页范围及权威来源接点见[付款模块说明](payment-orders/README.md)。

[付款服务](payment-orders/service.ts)和[受益服务](payment-orders/allocations.ts)分别由 `service.paymentOrders`、`service.paymentAllocations` 提供。[正式022迁移](../../migrations/001-postgres-baseline.sql)增加八张业务表，仍共用原 `settlement_result`，没有另一资金账或操作账。运行只消费清单登记的完整迁移链；`SettlementRepository.paymentOrders` 是必需仓储，[原仓储](postgres.ts)已在原事务构造它。原款项详情、核销和退款也读取这组共同占额，所以这组代码须与正式登记的新结构一起装配，不能只上线旧款项改动。

`SINGLE_LEAD` 子单仅清偿主承运销售债务，供应商走原应付与受益计划；`MULTI_DIRECT` 总单必须有同一真实项目和付款人，各子单冻结本企业商户、客户、合同、服务范围、费用/预收依据与金额。合计不改变销购主体，不生成平台运费收入。`SettlementFeeFact.project` 消费原 `Order.projectScope` 的 `FinancialProjectSnapshot` 窄投影；费用、客户及开票依据沿保存快照，旧记录缺失则为空。

准备不占待付额；确认须重核原合同、账户、债务指纹与付款人确认，随后与其他待付单共同占债务。`unknown` 不释放。`money.allocateIn` 扣除其他待付/分配占额，`money` 原退款与受益计划共用原收款余额；实际回退成功只恢复该资金可用额，客户退款仍走原退款。销售企业只能通过本方子单核真实到账并同事务核销本方债务，不能借总单读取其他卖方。客户全总单逐项重核当前客户财务成员及原业务；政府只有原读取能力。

| HTTP贡献ID | 原服务方法 |
| --- | --- |
| `settlementPaymentOrders` / `settlementPaymentOrder` | `paymentOrders.page/get` |
| `prepareSettlementPaymentOrder` / `confirmSettlementPaymentOrder` | `paymentOrders.prepare/confirm` |
| `decideSettlementPaymentOrder` / `observeSettlementPaymentOrder` | `paymentOrders.decide/observe` |
| `linkSettlementPaymentReceipt` | `paymentOrders.linkReceipt` |
| `settlementSellerPaymentItems` / `settlementSellerPaymentItem` | `paymentOrders.sellerPage/sellerItem` |
| `linkSettlementSellerPaymentReceipt` / `recordSettlementManualPaymentOutcome` | `paymentOrders.linkSellerReceipt/recordManualOutcome` |
| `settlementPaymentAllocations` / `settlementPaymentAllocation` | `paymentAllocations.page/get` |
| `prepareSettlementPaymentAllocation` / `decideSettlementPaymentAllocation` | `paymentAllocations.prepare/decide` |
| `prepareSettlementAllocationReversal` / `settlementAllocationReversal` / `decideSettlementAllocationReversal` | `paymentAllocations.prepareReversal/getReversal/decideReversal` |
| `customerPaymentOrder` / `prepareCustomerPaymentOrder` / `confirmCustomerPaymentOrder` | `customer.getPayment/preparePayment/confirmPayment` |

operator定义在 [PAYMENT_ORDER_HTTP](payment-orders/http.ts)，client定义在 [原客户HTTP](customer-http.ts)。方法参数沿原 `principal, enterpriseId, [customerId], [recordId], input`。`prepareIn(context,input)` / `confirmIn(context,id,input,customerConfirmation?)` 供原已核身份的客户事务使用，后者确认依据只能由服务端全项复权后构造，不能映射HTTP正文。客户原收据增加 `kind='payment_order'`；准备和确认均回读当次版本。`createSettlementsClientPort` 已包含付款消费者；后台集中在 [付款工作台](../../admin/settlements/payments.tsx)。

[中心付款来源](../finance-payment-sources.ts)与[原财务来源](../finance-sources.ts)同事务读取已接受合同、法律主体、当前本人关系和净收款。历史单主承运合同不补造项目；当前项目按原合同保存的范围投影，缺关联的报告不按一合同一项目计数。本人总单逐卖方重核原业务和客户成员；普通operator不因协调关系取得其他卖方总单权限。合同预收缺可靠净收款时当前可付额仍为null，已确认费用付款另按原债务和共同占额核算。18项营运动作、3项客户入口经原[HTTP消费者](../finance-http.ts)、Nest、Guard及官网固定允许表装配；未登记渠道保持未连接，普通人工方案沿原已核账户和付款人凭据办理。

## 底座支付参加边界

[业务绑定](payment-orders/integration.ts)按正式 `@rental-os/platform-server/integration-payment` 的 `ProviderPaymentResult` 和 `@rental-os/platform-contracts/tenant-integrations` 的产品/币种目录消费结果。CNY 不会借 Stripe 境外产品通过。当前公开运输提供签名、受控请求、查询与关闭；创建收款/退款的业务编排留在所属 Core，不能挪用 Rental 订单或退款账。底座配置CAS含私密字段，始终留在原集成参加者，Core只保存公开配置版本、原商户和不可变原号。

中心向 [PaymentOrderSources](payment-orders/ports.ts)供给：

- `contract`：原项目/合同、真实销购双方、服务范围、付款人授权和预收当前可付额；`merchant/channel`：已核企业商户、账户和真实产品能力，不能根据供应商名称推定合单。
- `integrationBinding(store, access, order, item, dispatchOperationId)`：原MM14事务核当前底座配置CAS和商户关系，返回 `PaymentIntegrationBinding`，不发网络。商户单号固定为原item UUID去连字符；外发后不能换配置、商户、金额或原号。当前配置恢复选择仍沿底座原规则。
- `result`：只读MM14已验签/查单验证且持久的结果；`normalizeIntegrationPaymentResult`严格核绑定、真实币种、精确分值和发生时间。公共运输目前金额为Number，超出能区分一分的数值范围拒绝；无记录、零占位、缺时间或金额冲突不能伪成功。
- `confirmation/authorizeOrder`：原付款人确认和跨企业全总单当前授权；客户直接确认由原客户事务完成。
- `allocationChannel/allocationResult/reversalResult`：原商户分配能力及确定结果，回退失败也要核原号才释放。渠道成功仍须匹配原真实供应商付款/退款。

`integration-payment` 当前没有多商户合单、受益分配/回退方法，这些是MM14需协调的具体公共缺口；普通人工及逐企业付款路径继续可办。客户已付12000、渠道分给供应商9000、银行只入3000的场景，仍缺原渠道清偿与净到账分别入账的生产者；不能拿3000银行款项核销12000，也不能虚构12000银行到账。原服务现只接受金额一致的真实款项绑定，该场景未完成验收。渠道发送、回调、原收据恢复、支付卡及最终宿主装配由中心完成；本模块没有外部资金或模型执行器。

## 已验支付观察的同事务接点

`paymentOrders.observeIn(context: SettlementContext, orderId: string, input: unknown)`是原人工观察参加者，返回`{kind: 'payment_order', value}`。它核原当前operator、财务成员及`settlements:read/money`，原`observe`继续以`runner.change`提交人工操作收据。直接调用者必须已经处于原写事务，并在该事务写原收据，不能把这个入口当公开的免权限HTTP。

`paymentOrders.observeVerifiedIn(context: VerifiedPaymentObservationContext, evidenceId: string)`是MM14已验回调或原查询worker的参加者，返回`{operationId, itemId, state}`。中心在`PaymentIntegrationSources.applyObservationIn(context, original, evidence)`中先核`multimodalNative(store) === context.native`及原写锁，再传同一完整仓储和`evidence.id`；无需构造`SettlementAccess`或调用`runner.change`。所需仓储是原`receipt/saveReceipt/settlements`和`paymentIntegrations.evidence`；当前MM14窄store类型没有`saveReceipt`，中心应从原绑定的`MultimodalRepository`供给，不伪造适配器。新[observations.ts](payment-orders/observations.ts)需随原包清单纳入，原HTTP和SQL结构无需新增。

入口回读已持久`PaymentEvidence`，核租户、原事件确定操作号、配置/商户绑定版本、原子单和时间；再回读原派发操作的付款快照，核原确认指纹、总子金额及不可变绑定。没有原派发收据时拒绝，不借当前配置恢复执行资格。该系统观察不借用企业当前财务权限：留责人取原派发收据的真实actor，与MM14原证据审计一致，只表明原授权来源，不生成该用户当前会话或新发起权；企业已停用或人员已撤权仍需处理已发出的原结果。

人工和可信观察共用`recordPaymentResultIn`，以原事件键去重；金额、商户、绑定、外部号或终态时间冲突记原差异并保留占额。成功/失败/关闭均须有不早于原派发且不晚于可信接收/当前时间的结果时间，不能仅凭失败字符串释放。`unknown`继续原号；已核成功不会被后到未知覆盖。可信入口以`PaymentEvidence.id`写唯一`multimodal_operations.settlement_result`和原企业快照，随原`saveReceipt`审计；已存在别种收据或不同证据即`operation_conflict`。同号重放核原观察和原收据，不覆盖当次历史快照。此处不产生银行到账、债务核销或受益分配。

必要验证仅本入口noEmit与stdin短冒烟：覆盖同一仓储的证据/观察/子单/原收据、幂等及冲突、失败时间/金额冲突保留占额、无派发拒绝和人工当前权限。尚未运行数据库、MM14宿主/回调/作业或浏览器，原Native原子性及中心后置核对仍须由中心集成验收。没有新增测试脚本、环境或临时文件。

## 理赔收付款与对账

[原财务表单](../../admin/settlements/form.tsx)的“原理赔赔付或追偿”沿[来源选择](../../admin/settlements/claim-movement.tsx)读取已确认的原理赔费用，由[纯投影](../../admin/settlements/claim-movement-source.ts)核租户、企业、费用、原合同、债务主体及方向。客户赔付选入原`payment/customer`，供应商追偿选入原`receipt/carrier`；保存体只增加原`MoneyMovementFields.claim`的ID／修订及已有合同、对方和方向，不带页面用途或费用检索字段。实际凭证金额、付款人、收款人及账户仍由财务按原银行事实填写，不以理赔金额自动填到账或可退额。

选入和显式切换用途沿公共表单`onValuesChange`标记未保存，切换只清原理赔／合同／对方／方向，保留已填凭证资料；已绑定理赔的原凭证继续显示原引用，不在页面改绑。读取刷新、占位、暂停、失败或失权时不提供旧来源选择；原表单／unknown／原号及离页保护保持。保存仍走原[money.saveIn](money.ts)和[理赔债务权威](claim-finance/authority.ts)，来源修订变化拒绝，成功保存仅为pending，银行核实与实际资金结果分别办理。

对账单提供客户／供应商两种显式目录选择，沿既有`PartyQuery.kind`和同范围分页，不按应收／应付排除真实理赔主体，也不把页面类型写入账单。原费用行、对方、方向和历史主体仍由[账单服务](statements.ts)复核。[目录控件](../../admin/settlements/shared.tsx)按当前会话、企业和类型隔离检索，核返回范围，刷新期间保留原关联值但不提供缓存选项。两份新增后台助手须随原表单纳入中心包资产；没有新增HTTP、权限、资金账或迁移，真实HTTP／页面／银行核实仍待固定宿主验收。


## 独立服务分次验收与收入依据

[createServiceDeliveryPerformanceSource](service-performance.ts)提供原`SettlementSources.performance`读取参加者。原费用的成交服务范围可以由多张客户已验收回执累计完成；10个单位分6／4验收时，第二张回执可给出该原费用的完整履约依据。读取一次完整原回执集合并核不可变版本、当前合同／客户／原计费行和逐对象读权；拒绝重复、跨主体、单位不符、超履行和无客户确认的记录。较早节点不借后来验收提前形成整行收入依据。

净额上限仍取原已确认费用及真实调整，由原`SettlementChargeService.recognize`核累计收入、原操作号并追加原收入流水；不按验收比例计算金额、不以收款或发票替代履约。未完整覆盖原费用范围时，本来源不提供部分收入净额；阶段净额及已有服务数量调整仍须原财务／合同来源核实，不推定固定价按数量同比减少。

中心构造参数为`{ contextIn: financeContext, orders: () => services().orders }`：contextIn须保留原store、access及access.principal，orders使用已构造的原订单服务。工厂只读，不另开execution或事务；原Native中存在orders／settlements仓储、订单读权和客户验收历史。将本工厂接入原服务费用的performance来源；运输或其他领域仍使用各自真实履约来源。没有新HTTP、权限、表或迁移，模块源码／声明资产和根装配由中心登记。

必要核对沿现有原源码类型入口及原服务的短stdin，实际SQL／HTTP／页面和完整收入确认链须随中心同版组合验收；读参加者存在不等于正式财务结清。

## 采购税额调整后的抵扣确认

[原费用调整](charges.ts)在已确认采购费用的税额发生增减时，将当前可抵扣税额及其依据回到待核。原费用、价税调整和收据仍同Native保存；旧可抵扣税额保留在原历史收据，不阻止已核定的费用税额冲减，也不自动变成新税额的抵扣依据。税额未变的调整保持原抵扣确认。

[原费用详情](../../admin/settlements/detail.tsx)继续显示税务待核及可抵扣税额确认入口，财务按调整后的真实税务依据重新办理。未确认时[财务报表](../reporting/finance.ts)只保留原含税成本暂估；新确认仍核当前业务税额上限，该笔成本按原含税额减已核可抵税额计算。完整成本范围与结单仍由原来源决定，已保存报告和原号重放不重算。


## 采购抵扣核准的原来票凭据

[原采购核准表单](../../admin/settlements/form.tsx)可[选入本费用的来票抵扣凭据](../../admin/settlements/deductible-evidence.tsx)。选择来自实际已匹配蓝票上的已核实抵扣事实。财务仍按真实税务依据填写核准金额和说明；未通过来票账簿登记的合法外部依据仍可使用原人工路径。披露范围沿原应付、票据和文件权限。

[同事务读取参加者](../invoices/cost-deduction.ts)同源复核原应付、原票、有效匹配和原抵扣记录。核准不超过原费用税额，选入凭据时还不能超过这些来票分到本费用的税额减已匹配红票；同一票不会重复增加上限。[原费用](charges.ts)继续保存人工核准，[原收据](receipt-contracts.ts)保留票据、匹配及抵扣记录的标识和当次上限，不复制票面或税务附件。[原费用历史](charge-history.ts)以原命令和收据核对期间成本资料，重放原记录不重算旧金额。

中心将 `createInvoiceCostDeductionSource(invoiceAuthority, ({ store, access }) => financeContext(store, access))` 挂入同一 `financeSources.settlements.deductibleInvoice`，并加入后台组件和服务源码资产；沿原抵扣接口和原收据 JSON，无新路由或数据库迁移。

## 结单原来源与当前待处理事项

[中心结单来源](../finance-closeout-sources.ts)先核原合同、不可变版本与当前对象读权，运输履约复用原 `exceptions.fulfillmentIn`，再在同一 Native 组合[退款意图](closeout-refunds/README.md)、[待入账成本](closeout-cost-bases/README.md)与逐行对账争议，票据仍由原 `invoiceCloseout` 参加者补充。当前原订单没有全部采购义务、合同变更和迟来费用的完整确认依据，因此阶段报告可读取、保存和导出，正式财务结清保持阻断。单证与全部票据义务未知时保留待核；独立服务不借单费用收入上限认定整服务完成。运输项目的跨合同承接量不冒充首接量，保管交出不冒充项目最终交付。

[原资金结单读取](payment-orders/closeout.ts)逐项回读成功分配的原银行付款与成功回退的原退款，核准确企业、对方、金额、结果引用、时间及核实依据。退款失败不自动解除原申请意图，已核准但未入账／未替代的成本继续待处理。读取不重算原账、不执行退款或成本分摊，不把空记录当作全部义务齐备。来源变化使当前报告重新待处理，历史保存版与原操作号保留。

[结单费用余额](closeout.ts)与[原费用详情](charges.ts)共同把原核销关联的退款传给同一金额函数，扣除 reserved／unknown 占额。已核销100元且在途退款30元时，当前费用核销可退余额为70元，原已收金额在成功退款前仍为100元；不是银行可退总额或退款审批。受占额影响的当前报告将该事实纳入指纹，旧保存版、导出和原号收据不重算；没有在途占额时保持既有报告指纹。

同一银行款核销多份合同时，[原结单](closeout.ts)仍展示整笔银行余额，按本合同核销、退款和有原归属的余款判断能否结清。未绑定合同的银行余款留在原往来项下。已绑定另一合同的款项须有[原双签结转及使用依据](prepaid-balances/service.ts)，不能凭一条不明跨合同核销放行。其他合同使用同一笔款项不改变本合同结清依据；本合同的退款占额和原预收预付仍逐项核对。

根服务使用同一个原财务 runner、成本依据服务及同 Native 仓储；没有新增 HTTP、权限、账本或迁移。数据库锁与回滚、真实 HTTP／页面以及完整义务来源仍需另行核收。

## 独立服务整合同履约

[createServiceContractFulfillmentSource](service-fulfillment.ts)读取本合同完整服务范围及全部客户回执，给出 `fulfillmentComplete/completedAt/sourceVersion/reasons`，供原结单来源的服务分支消费。所有原服务行均已由原客户验收且无待确认或争议回执，才表示整合同履约完成；分次验收可以累计，一笔费用已具备收入依据不能代表其他服务已完成。完成时间取最后一份有效客户验收时间，不取读取时间。

构造使用 `{ runner: settlementRunner, contextIn: financeContext, orders: () => services().orders }`。返回函数接原 `store/access/enterpriseId/business`，只读 `orders.get/version/deliveries`，复用原财务及订单读权，并核原成交报价、当前合同、完整回执集合和不可变版本。读取前后保持同一 store、access、principal；原宿主存在 `revalidate` 时一并复核，来源变化拒绝旧结果。没有新执行器、事务、资金动作或费用计算。

数量读取复用[原有效合同义务](../orders/contract-obligations.ts)。原[数量调整办理](../orders/contract-adjustments.ts)目前仅支持运输合同，服务变更／终止尚无相应原实施与验收处置来源时保留 `null`，不能借运输字段把服务义务降为零。完整原范围内尚未验收返回 `false`，缺原合同返回无来源；跨主体、重复、超量、历史缺失或当前撤权均拒绝。

中心将该结果并入[结单原来源](../finance-closeout-sources.ts)已有同Native服务分支和来源指纹，保留原 `financialSourceComplete/documentsComplete/invoicesComplete` 及退款、成本、争议和红冲检查。该参加者不授予正式财务结清，也不取消后续采购或开票义务。根装配及源码／声明资产由中心核收，真实 SQL、HTTP、页面和服务变更完整办理仍待验。

## 运输及独立服务收入节点

[原履约收入依据](revenue-performance/README.md)提供可装配的同Native来源及普通选择入口。运输按原签收或跨合同实收和对应货物移动／确认收据供给完成节点；独立服务复用原客户验收。累计上限取实际费用净额，当前可新增金额扣原收入及冲减，不按数量或当前价格重算。

[收入表单](../../admin/settlements/form.tsx)选入已核节点后仍由财务填写金额、日期及说明。新[收入及冲减](charges.ts)在原收入JSON留存已有 `performanceBasis`，原收据只读原依据；历史缺项不补。中心需登记唯一子域并将原 `SettlementSources.performance` 接其同事务方法。阶段净额及供应商本方履约来源、真实SQL／HTTP／页面和整Core验收仍未完成；本组不改变完整义务及正式结清状态。

[原阶段收入净额核准](revenue-stage-approvals/README.md)提供已提供阶段的财务凭据、不可变净额及普通办理入口，原收入服务消费该核准与真实节点。它复用同Native和原收入账，供应商本方履约、阶段核准更正及完整财务义务仍需相应原来源。根独立收据／索引、正式迁移和 `performance` 组合由中心接入，未装配或未验真实环境不记为普通运行完成。

[附加与迟来费用依据](additional-charge-bases/README.md)沿原接受合同／委托、实际起止与免计规则、相应确认及本企业价税映射，提供财务准备／确认和不可变历史。确认依据后从普通页面调用原费用准备，再进入原费用确认、收付核销、账单与票据；已核准未入账的来源追加结单待处理原因，已有原费用仍沿调整，不覆盖旧付票历史。唯一子域、独立收据、正式迁移及原 `fee/closeout` 参加者由中心装配，不能以本域空记录证明全部财务义务齐备。

## 原账单进入对账建议

[原账单选择](../../admin/settlements/statement-select.tsx)嵌入原对账准备表单。先读取原收付款，再按同一往来方、币种和方向分页读取账单；被替代账单不可选，分页总数仍保留服务端原值。引用账单后逐行选择其中费用，切换款项或账单不静默删除原输入，不属于新账单的候选须人工核对后移除。

[选费校验](../../admin/settlements/statement-selection.ts)仅约束本次来源。原账单归集额、双方确认与银行实收分别展示；缺当前原读取时不能准备。每份建议仍最多50个候选，不截断200行账单，不以账单确认代替到账。保存继续原 `SettlementReconciliationService.save`，核原合同／费用／账单、预收用途及共同占额；实际核销沿原建议到核销入口办理，不新增HTTP、账表或金额算法。

本入口必要自检已核：固定前置三组与本四文件后继合核14入口、2,730份源码零诊断，无落盘。原费用／收款／双方账单／建议／核销服务的内存联办核12,000元实收、11,952元账单，生成同额建议并经原方法核销，48元仍未核销；同号回读未新增分配。本次新来源选择实际消费原账单，跨往来方及不属于账单的费用拒绝，替代单过滤未伪造分页总数。两个界面检测无项，链接／空白／冲突标记检查通过。未连接真实SQL／HTTP／支付；数据库锁、Guard、普通页面和完整Core验收仍未核。

## 编制账单的原归集余额

[费用详情](charges.ts)在原读取中返回当前已确认含税额、有效账单已归集额及可新归集余额。其[归集计算](statement-amounts.ts)与[账单保存、提交和双方确认](statements.ts)共用；待确认、争议及已确认账单均占原归集额度，草稿及已替代账单不占额。更正费用后出现负余额原样显示，不借实际收款、退款或开票状态清零。

[原已确认费用选择](../../admin/settlements/charge-select.tsx)在编制账单时展示该余额，新建非替代账单可明确采用当前可归集金额并标记表单修改。编辑或替代原账单仍保留原行金额，页面不把未排除原单的余额直接填入。预览不占额，原保存和提交再次读取同Native原账并核总归集，旧账单及原收据不重算。未提供余额的旧响应明确提示，沿原人工金额和保存校验，不补零。

本片固定父加七件最小候选已核16入口、2,730源码零诊断；实际费用与账单原方法的内存联办核11,952元先归集5,000元、余6,952元，草稿不占额，待确认及异议单占额，调减48元后显示负48元，原单替代后归集11,904元且余额为零；原操作收据不变。首次冒烟误用了尚未纳入固定父的人工差额命令，改沿该父已存在的确认变更来源及原 `adjust` 后通过，未为此扩大候选。两个UI检测无项。未运行真实SQL／锁、HTTP／Guard、普通页面或支付税务渠道，不能据此认定整Core验收。

## 原费用进入收付和账单

[费用详情](../../admin/settlements/detail.tsx)为已读、已确认的普通费用提供“登记本费用收款／付款”和“编制本费用账单”。目的地仍是原财务表单，只携带原费用定位；[原主体选择](../../admin/settlements/charge-origin-picker.tsx)重新读取当前费用并核租户、企业、方向及真实销购关系，由办理人明确采用后才填入主体、合同或费用行。URL中的编号不能提供授权或金额，失败保留原读取错误。

收付金额、实际人、账户和银行凭据仍由财务填写，款项保存为待核实；账单行金额仍逐行确认。原核销、账单保存／提交和开票各走原动作，理赔仍沿独立赔付／追偿入口。本片不新增路由、HTTP、账表或资金事实。

固定父加四件最小候选的14入口／2,744份源码检查零诊断、零落盘，三个直接界面检测无项，链接与差异检查通过。原收付／账单方法未改，复用已验原主体选入及费用收付联办证据，没有重复运行旧业务冒烟。真实HTTP／Guard、普通页面及数据库事务仍未验。

## 原账进入结单报告

[费用和款项详情](../../admin/settlements/detail.tsx)从当前已读记录的原业务提供“查看本业务结单”；未关联业务的款项不推定合同。结单页接收业务定位后沿原GET重新读取，核对当前租户、企业及全部报告范围。修改查询业务后须重新读取，当前已读报告才能进入保存表单。

[原保存表单](../../admin/settlements/form.tsx)只承接业务定位，重新取得当前报告及来源指纹，仍由财务选择保存阶段报告或确认财务结清。导航不携带金额、齐备状态或批准，不改变原附件、未保存保护、原号恢复与服务端结清门槛；完整财务义务缺源仍阻断正式结清。本片不新增HTTP、路由或持久对象。

### 阶段报告与财务重开

[原结单服务](closeout.ts)按最后一次正式结清判断当前财务。账务依据未变时，保存阶段报告不撤销结清；发生变化后，保存阶段报告也不代替重新确认。原报告版本及收据原样保留，履约状态仍由原业务来源提供。新正式确认须提交已核对的当前来源指纹，阶段报告仍可在结清条件未齐时保存。

[结单页](../../admin/settlements/detail.tsx)显示服务端核定的结清待办以及关联收付款；带原费用或款项的待办从本企业详情办理。原账详情到结单、结单到保存使用[已登记的业务路径](../../admin/settlements/index.tsx)，按原业务重新读取和授权。[保存前核对](../../admin/settlements/closeout-review.tsx)区分普通报告更新与正式结清重开。当前报告导出附当前核对结果，历史导出仍读原保存版本。无新表或迁移。

### 已接受收费行的入账核对

[合同收费参加者](closeout-obligations.ts)在同一原事务读取最新订单及其不可变版本、客户已接受报价和本企业原采购委托。逐行按原来源查本方费用，区分未入账、草稿、确认、作废和原依据待核。仅参考估价不列应收；取消、变更未核或缺原历史时不从估价推定债务。已入账行保留原费用编号和修订，报告不重新计价，也不把入账当成已收付款。

中心构造 `createCloseoutContractFeesSource({ runner, contextIn: financeContext, nativeIn, readOrder: financeSources.readOrder, plans: () => this.transportPlans })`，用其 `wrapCloseoutSource` 包装原 `SettlementSources.closeout`，接在原业务、退款和成本来源之后；同实例 `assertReadIn` 接 `SettlementSources.closeoutContractFeesRead`。含采购收费行的历史报告、导出和原收据须复核原接受版本及当前委托读权，原金额和历史状态保持原样。后续票据参加者保留这份收费行事实。新增源码、编译及声明资产 `settlements/closeout-obligations`；原报告 JSON、详情和保存页直接消费，不加表或接口。这个检查只能保留或收紧原财务完整性结论；一次采购分页、独立服务分支或已入账行都不能证明所有采购、合同变更、迟来费用及预收预付齐备。

[结单收费核对](../../admin/settlements/closeout-review.tsx)可从尚未入账的一行，经[已登记的原收费行路径](../../admin/settlements/index.tsx)进入[原费用准备](../../admin/settlements/form.tsx)。页面重新读取同一结单及原报价或委托，锁定来源编号和收费行，提交前再核报告依据。已变化的结单回原报告复核；已存在的费用继续沿原编号办理。已核准附加费单列核准价税和实际入账状态，[原核准与历史读取](additional-charge-bases/README.md)由同一子域提供，不把它另计为已确认应收应付。

[原账办理入口](../../admin/settlements/form-definition.ts)使用已登记的路径定位费用、付款子单、对账单和收付款；需要同时核对两个原对象时，路径明确携带两个编号。参数只供原表单读取和选择，原服务仍核办理权限、主体、单据修订和金额。原通用财务及付款办理入口继续可用。

从原费用、采购账单登记收付，或从原费用编制账单时，[原主体核对](../../admin/settlements/charge-origin.ts)要求采用已读来源，保存前重新核对原修订。一个采购账单涉及同一供应商的多个合同时不任取合同，实际收付款的金额、账户、时间和凭证仍由财务按银行原件填写。编制账单须保留原费用，可以继续归集其他同主体费用。

固定父加三件最小候选已核13入口、2,772源码零诊断、零落盘；两个界面检测无项，92处说明链接和格式检查通过。原金额与结清服务未变，未重复运行旧业务冒烟；真实HTTP／Guard、普通页面及数据库事务仍未验。既有下载防重和其他活动稿未纳入本片，按最小补丁组合。


### 从原理赔费用登记实际收付

已确认的客户赔付应付或供应商追偿应收，可从[原费用详情](../../admin/settlements/detail.tsx)进入[原收付表单](../../admin/settlements/form.tsx)。路由只携带已读费用编号；[理赔来源选择](../../admin/settlements/claim-movement.tsx)重新读取该费用，经[原债务映射](../../admin/settlements/claim-movement-source.ts)核企业、合同、往来主体及理赔修订后，由财务明确选入。链接不能给付金额或证明实际付款，原编号不能自授权。

凭证金额、企业账户、实际付款人和收款人、发生时间及凭据仍按真实银行材料填写，保存只生成待核实凭证；后续银行核实及同一理赔费用核销继续由原`SettlementMoneyService`执行。此入口不把理赔混入运输账单、运费收入或税票，也不新增账表、HTTP、权限或实际资金动作。

本入口固定父加四件最小候选已核14入口／2,772源码零诊断，三个UI检测无项，原链接及差异保全通过。只变更从已读费用定位及重新读源的普通入口，复用原理赔映射和收付服务；没有重跑原资金业务冒烟。真实SQL、HTTP／Guard、页面及银行收付仍未验。

### 从原销售费用准备付款明细

本企业已确认的普通销售费用，可从[原费用详情](../../admin/settlements/detail.tsx)进入[付款准备表单](../../admin/settlements/payments.tsx)，或在原付款工作台逐项选择。[付款费用选择](../../admin/settlements/payment-charge.tsx)重新读取原费用并沿[原主体投影](../../admin/settlements/charge-origin.ts)核企业、客户、合同及方向；只有财务明确选入才填原引用，选入项不再手改主体。采购应付、理赔及供应商受托应收仍沿各自原收付凭证，不借本入口冒作销售合同。

收款账户从本销售企业已核实的 CNY 账户中选择，本次金额、付款人、期限及凭据由办理人核实填写。同企业、客户、合同及收款账户下的费用合成原同一子单的多条债务，合同预收独立成项。原 [PreparePaymentOrder](payment-orders/contracts.ts) 与[付款服务](payment-orders/service.ts)仍核合同、账户、真实债务、争议认可范围和待付共同占额；准备不确认付款、到账或核销。原合同预收和其他已获权明细保留原手工入口，缺原预付条款不能由空费用行补造。没有新权限、HTTP、账表或迁移；单商户或人工付款之外的渠道能力仍须真实来源，页面入口不表示多商户合单已就绪。

固定父与四件最小增量已核14入口／2,753份源码零诊断；原方法内存冒烟将500元和200元两笔费用合为同合同700元子单，实际 `prepareIn` 仅保存准备稿，未生成银行到账或核销。首次夹具误将附带债务的合同读取参数当作纯定位，改为逐项核原企业／客户／合同后通过；不是业务权限调整。UI检测无项，其他活动稿反向还原一致。中心只需在原清单加入新 `admin/settlements/payment-charge.tsx` 源码资产，页面沿已有登记；真实SQL／HTTP／Guard、页面、银行及渠道仍未验。

### 从本方付款子单关联真实到账

[原付款表单](../../admin/settlements/payments.tsx)的“关联本方真实到账”使用[原收款选择](../../admin/settlements/payment-receipt.tsx)。列表沿原服务按企业、客户、合同和收款方向分页，保留服务端总数；未核实、金额或账户不符的行显示但不可选。选择后再读取原凭证详情，核原子单、合同、客户、金额、账户和银行核实资料；明确选入才填写原凭证编号，不复制或创建收款。

保存仍走原 `linkSellerReceipt`，由[原付款服务](payment-orders/service.ts)在同 Native 中核子单修订、款项是否已被关联和原账户，并调用[原资金核销](money.ts)。已有核销、退款或其他占用不由前端余额推定可用，也不让页面“已选中”替代已成功关联。原渠道结果和银行到账分别核实；没有新HTTP、权限或账表。中心将新 `admin/settlements/payment-receipt.tsx` 加入原源码资产，原页面和原路由继续复用。

前置付款准备四件加本组三件最小后继，沿固定父核13入口／2,735源码零诊断，UI检测无项。实际选择投影、`linkSellerReceipt`、原 runner 和 `money.allocateIn` 内存联验：700元已核实收款关联后分500／200核销两笔原费用，未核销余额为零；金额不符拒绝。预收用途使用原 `prepaidFundsIn` 和空的样本仓储，未伪造生产齐备事实；仅验证本次原方法串接，没有真实SQL／HTTP、页面、银行或渠道验收。

### 从原采购账单登记付款并核销

待确认、有异议或已确认的采购账单，在[原账单详情](../../admin/settlements/detail.tsx)提供“登记本账单实际付款”。[账单付款来源](../../admin/settlements/statement-payment.tsx)重新读取原账单和全部关联费用，沿[原费用主体投影](../../admin/settlements/charge-origin.ts)核本企业、原供应商和实际采购方向；草稿、已替代账单、理赔或不同交易双方不能由此选入。账单编号只是定位，只有当前获权读取后明确采用才带入原主体，不复制账单金额或双方确认。

单合同账单带入准确原合同，多合同账单保留原同供应商跨合同付款路径，不任选一个合同。实际金额、企业账户、付款人与收款人、时间及凭证仍由财务按银行原材料填写，保存继续原[款项服务](money.ts)，仅登记待核实凭证。银行核实后从原款项办理核销；[原核销表单](../../admin/settlements/form.tsx)将已绑定合同传给[费用选择](../../admin/settlements/charge-select.tsx)，无合同的预付款仍可按同一往来主体跨合同核销。服务端原合同、资金占用和费用余额限制不变。

本片无新HTTP、权限、账表或迁移，中心只需将新 `admin/settlements/statement-payment.tsx` 加入原源码资产；原表单与详情沿已有登记。真实SQL／HTTP／Guard、页面及银行付款仍待原环境验收。

固定父加六件最小候选已核14入口／2,773源码零诊断。原方法内存联办验证采购账单带入主体、700元付款保存待核实、银行核实后500／200元分别核销两份合同，未核销余额为零；绑定单合同的款项不能核销另一合同。首次类型检查指出合同筛选只在原活动稿，已将费用选择和来源投影的两处最小前置一并固定，未夹带其他活动稿。三个界面检测无项，原方法及新增合同范围核对通过，未连接真实服务或生成落盘产物。

### 核销后的费用与款项追溯

[原财务详情](../../admin/settlements/detail.tsx)的费用页展示原接口返回的逐笔正向核销、退款反向和错配冲销，不另算净额。从这些原关联可进入原收付款详情，款项核销行也可返回原费用，继续原账单与票据办理。导航只从当前已读、同租户企业的原核销关系生成，目标详情仍由原服务读取；原账单行已有费用来源入口，保持复用。

本片只消费原 `ChargeDetailSchema.allocations` 和 `MovementDetailSchema.allocations`，不新增接口或持久化，不把核销行金额当成新的收付款，也不重算原历史。真实页面和HTTP仍待原环境验收。

固定父加两件最小候选已核12入口／2,749源码零诊断，界面检测无项；原链接和格式检查通过，反向移除本次增量精确保留其他活动稿。没有改动资金服务，未重复运行已通过的原金额冒烟；无临时文件或后台服务。

### 从销售账单逐行准备付款

[原账单详情](../../admin/settlements/detail.tsx)的“按本账单准备付款明细”进入已有[付款表单](../../admin/settlements/payments.tsx)。[账单选费](../../admin/settlements/payment-statement.tsx)重新读取本企业原销售账单和选中的已确认费用，核原客户、实际销购主体及合同，由办理人逐行选入；每项保留准确原账单编号，跨合同仍按原付款准备规则分子单。草稿、已替代账单及不属于账单的费用不能选入，受托费用仍走原收付凭证。

本次金额保持空白，收款账户和金额由财务核实填写。原付款服务继续核账单归集、逐行认可、原费用余额及待付占用，选入不把争议部分变为认可，也不生成支付或收款事实。没有新HTTP、权限或账表；中心加入新 `admin/settlements/payment-statement.tsx` 源码资产，按原销售费用付款准备四件作为直接前置。真实页面／HTTP／SQL与渠道仍未验。

### 从本方付款子单登记实际收款

[本方付款子单详情](../../admin/settlements/payments.tsx)可进入原收款凭证表单。[原子单来源](../../admin/settlements/payment-movement.tsx)重新读取同租户、企业的准确子单，核本方商户、客户、合同和未关联到账状态；财务明确采用后仅填写原客户、合同及原账户。金额、实际收付人、发生时间和凭据仍据银行原材料填写，原账户还须通过保存服务的当前核验。原子单已关联到账时沿既有凭证处理，不由本入口重复登记。

沿子单进入时须明确采用原来源，提交前回读子单当前状态、合同和账户身份。银行凭证金额仍按实填，付款子单到账关联另行办理。本入口只保存待核实凭证。

保存仍是原 `SaveMoneyMovement` 待核实凭证；财务核实银行结果后回原子单关联，由原付款服务核金额、账户及占用后完成核销。本入口不确认渠道结果，不新增收款算法、HTTP、权限或账表。中心仅新增 `admin/settlements/payment-movement.tsx` 源码资产，表单和导航复用原登记；真实 SQL、HTTP／Guard、页面和银行渠道仍待验。
固定父加四件最小候选已核14入口／2,761份源码零诊断。原来源投影和 `SettlementMoneyService.save/verify` 内存冒烟核700元子单据银行材料登记650元，保存待核实后另行核实银行结果，子单仍未关联且未核销；没有实际资金连接或落盘。UI检测无项，保留其余活动稿，正式运行验收仍沿原环境完成。

### 从原核销纠正错配并重新分配

[原款项详情](../../admin/settlements/detail.tsx)的正向核销行带入准确原款项与核销定位。[更正来源](../../admin/settlements/allocation-correction.tsx)重新读取原凭证，核租户、企业和原行，逐项展示原金额、已有反向流水及仍在途的退款占额；不另算可退额或将退款占额当作可冲销余额。

[原表单](../../admin/settlements/form.tsx)固定已读原核销编号，财务填写本次错配金额及依据。刷新发现来源变化时保留输入并回原款项核对；保存仍由[原资金服务](money.ts)核余额并追加一次反向记录。取得成功收据后可进入同一原款项重新核销，不自动选费或填金额。此过程不修改银行收付款，不执行退款，不新增HTTP、账表或权限；原手工入口保留。中心仅需登记新 `admin/settlements/allocation-correction.tsx` 源码资产。

固定父加四件最小候选已核14入口／2,775份源码零诊断。实际来源投影与原 `reverseAllocation/allocate` 内存冒烟核在途退款150元仍占原核销，超额冲销拒绝，300元错配冲销同号仅追加一次，再将300元核销到准确费用，银行事实保持。UI检测无项；真实SQL、HTTP／Guard、页面和银行渠道未验。

### 原运输结单数量、单证与票据明细

[结单明细参加者](closeout-details/README.md)沿原运输合同、履约、单证、异常与票据账形成阶段报告依据，供既有结单页面、保存及导出消费。项目跨合同交接不记作首接，未核异常金额与票据依据保留未知，申请占用不抵消真实待开票义务，负余额保留待红冲。它只补原始明细，不把完整采购、迟来费用或必需单证的缺源改成齐备；原财务结清和文件权限门槛继续生效。

[独立服务结单](closeout-details/service-contract.ts)沿原客户验收逐项列已接受数量、待验收数量及争议回执；原页面按合同类型展示，服务不填货物首接、退回或认损。服务变更／终止缺真实实施来源时保持待核，完整义务结论仍由原来源决定。

### 按实费用的原成交优惠

[原费用来源](order-charge-pricing.ts)在首接净重与有效合同量一致后，读取[已保存减量返还](../benefits/README.md#已实施减量与按实优惠)，保留原成交优惠快照，并在原合同计费依据附本笔剩余分摊。无减量时沿原行抵扣；有减量而未保存返还时停止准备，不能重复发券或把预估优惠全额留给剩余费用。[费用服务](charges.ts)复核折前差额、已移除与剩余优惠和价税守恒；[费用依据面板](../../admin/settlements/charge-basis.tsx)显示实际抵扣与原返还引用，[开票依据](../invoices/basis.ts)取本笔剩余优惠决定含税折后口径。已确认旧费用仍走原调整，不用新来源覆盖历史。

中心须把权益参加者接入原合同减量写事务及原取消来源，并登记四个新增权益源码资产；普通费用准备／确认、开票核准及已有页面沿原入口，不新增表或迁移。此接线未完成前只能办理无减量或已有准确返还事实的原费用，不能宣称全部减量链已经接通。

### 收入冲减的原账核对

[费用详情](../../admin/settlements/detail.tsx)仅从当前已读的确认应收费用进入原收入冲减；[原账核对组件](../../admin/settlements/revenue-reversal.tsx)重新读取该费用的原收入和已有反向记录，明确显示原确认净额、日期、履约节点及依据。[原表单](../../admin/settlements/form.tsx)固定已选原收入，保留人工填写的本次净额、日期和凭据；读取刷新或原账变化时停止提交并保留输入。保存仍调用[原费用服务](charges.ts)的 `reverseRevenue`，累计上限和原号由服务决定，不改变应收、到账或票据，不代办退款或红冲。

中心仅需登记新增后台源码资产 `admin/settlements/revenue-reversal.tsx`；原详情、表单、HTTP、权限及收入账表继续复用。固定候选的定向类型检查为13入口、2780源码、零诊断；实际原费用详情及收入冲减方法内存冒烟核对1000元原确认、200元已有冲减、本次300元追加后余500元，同号不重复追加。UI检测无项；真实SQL、HTTP／Guard、页面及财税渠道未验。

### 银行结果办理时核对原凭证

[原银行核实表单](../../admin/settlements/form.tsx)从原款项详情读取待核实或结果未知的凭证，[核实依据组件](../../admin/settlements/movement-verification.tsx)展示原金额、发生时间、实际付款人与收款人、原本企业账户快照、合同及凭据；理赔款另显示原理赔关联，上次未知结果的引用与说明原样保留。页面不把凭证金额显示成已核实到账，也不用当前账户配置覆盖原凭证。企业、款项或原账户关联不符时停止办理；刷新或原修订变化时保留输入并重新核对。

确认仍调用[原资金服务](money.ts)的 `verify`，由其核真实银行引用、账户身份和重复流水，在原事务、修订与操作号下保存核实结果。页面不生成收款、核销或退款；现有详情可继续原核销流程。中心仅需登记新增后台源码资产 `admin/settlements/movement-verification.tsx`，无需新增HTTP、权限、账表或迁移。真实SQL、HTTP／Guard、页面和银行渠道仍须原环境验收。

核对页显示原账户名称、开户银行及尾号。重复记录结果未知时，只有取得新的银行引用才替换当前引用，原历次核实记录仍可按原号核对。

### 提交及双方确认时核对原账单

[原对账办理表单](../../admin/settlements/form.tsx)在提交、登记双方确认和异议时，使用[原账单核对组件](../../admin/settlements/statement-review.tsx)显示已保存的销购双方、方向、账单金额、逐行归集、当时费用与合同快照、原替代关系及双方已有确认凭据。缺失的旧费用快照明确显示未留存，不以当前费用补写；页面不重新计税、汇总或推定付款完成。

原账单须与当前企业和定位一致，提交使用原草稿，确认和异议使用原待确认账单。读取刷新或修订变化时停止办理，保留输入并沿原记录重新核对。保存仍走[原账单服务](statements.ts)的 `submit/confirm/dispute`，双方凭据、费用版本、金额和真实确认时间由原服务复核；不会因展示确认信息自动代签。中心仅需登记新 `admin/settlements/statement-review.tsx` 源码资产，原HTTP、权限和账表保持；真实SQL、HTTP／Guard及页面仍待原环境验收。
## 原费用与结算期限

交易、价税和收费义务已有原依据时，缺确定期限的实际费用可保存 `dueAt: null`，前后台显示“到期日待核实”。原成交行及已核采购条款的明确日期原样保留。客户、财务与报表不从费用创建、账单确认或银行时间猜测到期日；期限待核也不将已确认费用从应收应付中移除。

从[已确认费用](../../admin/settlements/detail.tsx)进入“核实结算期限”。[原费用决定](charges.ts)接受已签原合同或双方确认的依据、原约定的触发条件、时区及明确到期时刻。已核期限只有凭新的双方确认才能追加更正。原费用、价税及修订不变；[期限版本](charge-due.ts)单独追加，同一操作号返回原核准收据。客户只看本方有效到期日，[财务报表](../reporting/finance.ts)按截止取当时已核版本。

[业务前进迁移](../../migrations/002-postgres-business.sql)先允许原费用日期为空，再新增期限版本表；不改旧迁移及原金额。中心在原 [finance-sources.ts](../finance-sources.ts) 旧成交分支中保留生效、报价、价格、计量及主体校验，只把“找不到唯一日期即拒绝”改为 `return { ...fact, dueAt: dates.length === 1 ? dates[0] : null };`。采购和理赔原条款仍按各自真实来源。现有费用决定路由和原操作索引复用；中心登记迁移与 `charge-due.ts` 源／运行／声明资产后再启用。未按合同核实的日期始终待核，不代算工作日或自动认定逾期。
