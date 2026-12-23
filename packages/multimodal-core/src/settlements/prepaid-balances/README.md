# 原预收余款退还与双签结转

客户查询和办理在同次事务中核对本人、原客户档案与成员版本。企业读取资金用途按实际收款的应收往来关系核对，理赔追偿和赔付由[原结单](../closeout.ts)核对原债务，不作为客户预收。义务来源未确认完整时，两端均不把暂存金额展示为已确认最终费用。

本模块沿已确认最终义务和原资金账，准备本合同余款退款草稿，或由客户与销售财务分别确认后结转为同销售企业、同客户的可用预收，再核销后续订单。它不新增银行收款、平台钱包、收费义务或支付结果。普通前后台、客户身份和失应答恢复使用同一组原服务。

唯一业务工厂是 [createPrepaidBalanceService](index.ts)。入口依次是 [service.ts](service.ts) 的原事务参加者、[assessment.ts](assessment.ts) 的完整原来源、[funds.ts](funds.ts) 的用途余额与 [refund.ts](refund.ts) 的原退款草稿；[postgres.ts](postgres.ts) 保存当前记录与不可变历史，[operations.ts](operations.ts) 保存原操作号和独立领域收据。直接消费者为 [HTTP绑定](http.ts)、[后台页面](../../../admin/settlements/prepaid-balances.tsx)、[客户适配](client.ts)及 [官网页贡献](../../../../../apps/multimodal-web/src/finance/prepaid-balances.ts)。

## 原金额、双签和历史

已核原收款12,000、最终费用11,952时，本模块同时支持未核销余48，以及原收款已全核销、费用追加调减48产生超付的账形态。金额复用原 [chargeAmounts／netAllocated／allocationRemaining／movementBalance](../ledger.ts) 和 [paymentFunding](../payment-orders/funding.ts)，不以浏览器浮点重算。

[FinalPrepaidBasis](contracts.ts) 必须来自真实完整最终义务，覆盖原计量、全部收费义务、变更及迟来费用，并准确给出本方客户、业务、费用／原预付款集合、最终金额、版本和确认时间。缺失或不完整时可处置额为null，不能从空账行、银行余额、履约完成或卖方状态推出完整。当前对账／争议、付款债务占用、原退款和申请按完整分页读取；待审、退回、草稿、在途及未处理失败仍会阻断相关处置。原退款来源ID须由权威生产者锚定不可变最终义务版本；缺该ID可准备结转，但不能准备退余款。

方案依次为proposed、ready、carried，或执行前cancelled。准备不改变金额，双方确认只各自追加本方同方案签名。确认及执行前重核原来源指纹和可用资金；来源变化不能沿旧确认执行，须撤回后重新准备。客户不能填写销售财务确认，也没有执行结转或后续核销入口。原方案、首次操作、创建依据、签名和历史不覆盖。

结转执行只追加必要的原核销冲销及用途记录；原银行收款仍12,000。后续订单核销只消费同销售企业、同客户的原已确认费用，并受原待付交易占额约束。用途余额等于结转额减当前净用途核销、再减实际用途退款；成功退款不会同时恢复可用预收。例如结转48、后续核销20、该用途实际退5时，可用预收28、净用途核销15、实际用途退款5。

退余款沿 [原money.saveRefundIn](../money.ts) 保存原退款草稿，执行占额、unknown核对和成功的一次反向流水仍走原退款链。退款成功后原来源总额上界保持可证明的历史总额，供原used逻辑防重复使用。本模块不因草稿已保存而显示已退还，也不把本笔余款处置当作全部合同义务、红冲或争议已结清。

正式占额时，[原退款来源](refund.ts)同时给出该款项的可用未核销余额和逐条超付核销上限。普通草稿的更改不能以相同总额改退已经结清的核销行。同一费用由多笔收款核销时，先从整项超付额扣除各原款项的在途退款；实际退款随原反向流水扣一次。已有同来源在途或成功退款只计入总额上界，不能再当作本次可退明细。

原退款正式占额读取 `refundSourceIn` 时，重新核该来源下原款项的草稿、在途及成功退款仍使用原收款账户，并核当前账户的银行、户名、账号与原款项快照一致。通用退款草稿改换账户或目录同ID改换账号都不能沿旧余款依据批准；已确认失败或已取消的历史尝试不占额，原准备收据仍按历史返回。此核对只证明本方账户未换，原 `MoneyMovement`／`Refund` 尚无付款方原账号、原支付交易及实际退还收款账号的结构化映射，不能据此宣称外部执行已证实原路退还；该权威须由原银行／已配置支付来源供给，不能拿自由文本依据代替。

## 同 Native 和原操作

[PrepaidOptions](ports.ts) 由中心供给原execution、settlement runner、money、nativeIn、repositoriesIn、finalBasisIn、assertWriteIn和assertConsumerIn。repositoriesIn必须返回同一Native、tenant、原store对象、本模块仓储及原退款申请仓储的closureCandidates／get窄口。根Prisma、新事务、复制store或把只读事务升级为资金写入均不允许。assertWriteIn须持有原执行器核准的准确操作和原写锁。

公开同事务写入参加者为prepareIn、confirmIn、cancelIn、carryIn、useIn和refundDraftIn。每次只复用同一原操作号；同号不同动作／正文冲突。用途收据沿原multimodal_operations唯一索引，同Native追加到独立multimodal_prepaid_receipts并审计；原退款草稿继续原settlement_result收据。原收据回读先核当前办理人、audience、本方关系及历史／当前关联，不重新执行结转或重算历史余额。失应答、离页或过期不释放资金、不换号重做。

## 必须一起接通的原金额消费者

本模块的[中心参加者](services.ts)将下表读口交原金额、订单与结单消费者，共用同一服务及Native。assertConsumerIn核准确原业务、原款项和当前主体权威，订单／结单读取者不取得财务operator身份，也不向普通请求开放该能力。真实最终义务仍须由宿主提供，读取接线不能代替生产结转放行。

| 参加者 | 原消费者及必要行为 |
| --- | --- |
| fundingIn(context, movementId, excludingRefundId?) | 原money普通核销、退款及受益分配同时消费purposeHeldAmount、availableUnallocatedAmount和availableForRefund，防止侵占可用预收。核原在途退款结果时仅排除该原退款自身占额 |
| paymentPurposeIn(context, movementId, business) | 原订单支付观察扣除已结转用途；后续订单只取明确用途核销。后续用途退款不能再次减少原合同实收，不造额外银行到账 |
| closeoutMovementIn(context, movementId, business) | 原结单保留bankAvailableAmount展示，使用undisposedAmount核本合同未处置余款；仅包装financialSourceComplete不足以解除原银行余款门槛 |
| refundSourceIn(context, movementId, sourceId) | 与原SettlementSources.refund组合，给出该不可变最终结算来源的退款总额上界，仍由原money检查used及资金占额 |

原[money](../money.ts)、[付款分配](../payment-orders/allocations.ts)、[订单实收观察](../payments.ts)和[结单](../closeout.ts)通过唯一`SettlementSources.prepaid`消费这些参加者，基础`paymentFunding`保持独立，避免回调递归。原金额展示与银行账不改；在途退款仅排除自身，已存受益计划不重复扣占额。缺真实最终义务、原渠道／本方预收映射或当前获权来源时，仍不补造完整性或宣称整个财务链已完成。

[后续订单核销表单](../../../admin/settlements/prepaid-balances.tsx)从原企业、同客户的已确认应收中选择。明确采用后带入费用及其原合同；不能采用原结转合同或没有待收余额的费用。本次金额仍由财务核对后填写，保存沿原服务复核预收余额、同主体关系和其他付款占用，不建立银行流水。

## HTTP、后台和客户入口

[PREPAID_BALANCE_HTTP与bindPrepaidHttpHandlers](http.ts) 共20项。绑定器逐条复核路径主体和闭合body；operator读取为settlements:read，准备／确认／撤回／退款草稿为settlements:prepare，结转执行／后续核销为settlements:allocate。客户仅settlements:self，本方成员写入继续核管理员／财务角色与原customerBusiness；不授企业经营权。

下表S表示enterprises/:enterpriseId/settlements/prepaid-balances，C表示enterprises/:enterpriseId/customers/:customerId/finance/prepaid-balances。列表必须带准确客户与原business范围；服务完成候选读取及逐关联当前复权后计数、排序和分页，不把原始单页删行后的数量当总数。

| 路由键 | 方法及路径 |
| --- | --- |
| prepaidSurplus | GET S/surplus |
| prepaidCarryovers | GET S |
| prepaidCarryoverOperation | GET S/operations/:operationId，原收据 |
| prepaidCarryover | GET S/records/:recordId |
| prepaidCarryoverHistory | GET S/records/:recordId/history |
| preparePrepaidCarryover | POST S |
| confirmPrepaidCarryover | POST S/:recordId/confirm |
| cancelPrepaidCarryover | POST S/:recordId/cancel |
| carryPrepaidBalance | POST S/:recordId/carry |
| usePrepaidBalance | POST S/:recordId/use |
| preparePrepaidRefund | POST S/refund-drafts，原SettlementReceipt |
| customerPrepaidSurplus | GET C/surplus |
| customerPrepaidCarryovers | GET C |
| customerPrepaidCarryoverOperation | GET C/operations/:operationId，原收据 |
| customerPrepaidCarryover | GET C/records/:recordId |
| customerPrepaidCarryoverHistory | GET C/records/:recordId/history |
| prepareCustomerPrepaidCarryover | POST C |
| confirmCustomerPrepaidCarryover | POST C/:recordId/confirm |
| cancelCustomerPrepaidCarryover | POST C/:recordId/cancel |
| prepareCustomerPrepaidRefund | POST C/refund-drafts，原CustomerSettlementReceipt |

[prepaidBalancePages](../../../admin/settlements/prepaid-balances.tsx) 提供原余款表单、原合同完整分页方案列表和结转记录／历史三页；prepaidSurplusAction与prepaidCarryoverListAction供原款项／合同页接入。后台复用CorePage、CoreList、useCoreForm及原操作寿命；身份／企业／记录切换隔离表单，刷新只提示原版本或余额变化，保留旧输入并停止旧依据保存。[prepaid-operation.ts](../../../admin/settlements/prepaid-operation.ts) 只存最小原恢复定位，重载能解析该定位；原结转收据核企业、客户、合同、款项和动作，原退款收据核企业与款项，逐业务权威仍由原服务复核。

[createPrepaidBalancesClientPort](client.ts) 返回读取／准备／原收据适配及登记路由键；[prepaidBalancesClientRoutes](../../../../../apps/multimodal-web/src/finance/prepaid-balances.ts)贡献只读余款／方案列表／详情和四个显式办理页。准备退款、准备方案、本方确认、撤回均沿prepareFinance／readFinance／ClientLifetime与原公共确认组件；无执行结转或后续核销客户动作。页面只接收客户投影，不含内部FinalPrepaidBasis、原财务人员或完整银行核实原文。refundReady只表达原退还依据是否已具备，不替代写入授权。

客户用途收据从C/operations读取；原退款草稿从原customers/:customerId/finance/operations回读。后者不含合同字段时，再读当前受权的原款项核合同目标，不向历史收据补当前金额。所有恢复保留原operationKey，不重复POST。前端只导入contracts／customer-contracts／client，不导入导出Node服务的本目录index。

保存余款退款草稿后，原余款页及退还页仍可打开，并从本人合同财务读取同一原款项的已有草稿。客户沿[原退款申请](../refund-applications/client.ts)继续提交或回看，无须重建草稿或填写内部编号。已有草稿阻止再准备时，退还页仅提供读取和继续办理入口。

公开子路径`client-prepaid-balances`、[20项HTTP和薄控制器](module.ts)、[三页后台聚合](../../../admin/subdomains.ts)、七项客户路由及原UUID路径允许表已静态登记，原款项／费用导航进入准确企业、客户与合同。真实宿主加载、数据准入和业务验证仍须满足原门槛。新的金融执行不自行添加到Agent工具目录；原51工具及批准／Core边界继续由原接点决定。

## 持久化、验证与未验边界

[schema.sql](../../../migrations/001-postgres-baseline.sql)的三表结构已登记为未执行的[036迁移](../../../migrations/001-postgres-baseline.sql)：multimodal_prepaid_carryovers／events／receipts分别13／7／10列，共5项RESTRICT外键。方案CAS和不可变事件成对保存，收据复用原operations唯一号，不扩其result宽列或加全局CHECK。当前数据版本0.1.35，可读`[0.1.35,0.1.36)`；001～035原文不改，登记和包检查不运行迁移。

宿主[PrepaidFinalBasisHost](services.ts)只接收原计量、全部义务、变更及迟来费用的准确确认版本。两个现有宿主尚未供给这一完整来源，默认返回缺失，余款金额保持null；银行账、当前费用集合或结单状态不能作为替代。缺原最终退款sourceId仍不能准备退余款，来源及资金变化须重新核定双签方案。

金额规则及原服务参加者此前已用两组真实服务＋内存Native冒烟核过两种12,000→11,952账形态、双签执行、后续核销20／退5后的28可用与15净用途核销、原银行不变／原合同实收、原号回读、源变化／撤权／不完整范围；另调用原SettlementMoneyService核退款草稿48、reserved→unknown→succeeded、一次反向流水、历史draft收据与原来源总额上界。本轮沿用这些金额实现，没有为冻结重跑旧绿色检查；均不是SQL／HTTP验收。

本轮stdin调用实际客户工厂、官网贡献和后台恢复合同，验证准备未派发、失应答后只读同号不重复POST、方案保存／本方确认／撤回不执行资金、原退款收据缺合同字段的当前款项核对、错目标／当前寿命拒绝、完整分页及不完整来源金额null，退出0。实际Postgres仓储／独立操作参加者的参数冒烟核当前／历史写入、CAS失败不追加历史、原索引＋独立收据＋审计、错误／其他领域收据、只读及根client拒绝，退出0；原postgresStructureFromMigrations识别上述三表，没有执行SQL。

本轮后台两根原配置只读noEmit为0诊断；客户两根及最终服务端两根本组无本地诊断，但完整活动依赖图各有9项公共附件接口诊断：attachments application／ledger／ports及根service的FileContentReadResult。两次整体检查均退出1，不能称整Core类型绿色，不改公共活动文件追赶中心。检查保留原配置，不跑npm生命周期、不生成产物。三份前端源的Impeccable detector输出`[]`、退出0；四个浏览器入口遍历22份本包直接运行时源码，无Node／Prisma／Nest或Core服务根入口，外部包仍沿正式出口；本说明本地链接、19文件行尾及diff检查通过。实页和完整浏览器包验证未做。

真实最终义务生产者、原金额消费者、SQL事务／并发、普通及客户HTTP、对象存储、页面、原支付／退款渠道、完整Core及MM-10验收仍未完成。本候选只交可复用的原账参加者、持久动作及普通前后台贡献，不能以缺省关闭或来源不完整时的拒绝代替原验收。未安装依赖、创建测试脚本、临时文件、数据库或后台服务；共享索引及提交推送由PM处理。
