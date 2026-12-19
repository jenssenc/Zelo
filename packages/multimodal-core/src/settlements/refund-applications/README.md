# 退款申请与客服关闭来源

[入口](index.ts)导出原申请合同、服务、仓储、HTTP、客户消费者及关闭观察；[service.ts](service.ts)保存的是待审意图和原退款处理引用，资金占额／执行仍归原 [money](../money.ts)。申请和原退款分别取证，不把提交、handled或客户端失应答视为资金成功。

## 普通变更的已核准退款依据

[客户原款项](../customer.ts)沿 `SettlementSources.refundBases(store, access, enterpriseId, movementId, sourceId?)` 读取同一 Native 的已核准财务依据。[依据核验](change-basis.ts)要求原编号、原合同、原客户、已核实收款、原账户及原正向核销一致。未核销款项的核准须直接关联原款项合同；费用退款核准只用于它指明的一笔原核销。客户只能看到可选择的引用、时间和金额上限，核准依据原文留原财务入口。

[客户适配](../client.ts)从本笔款项选择依据，使用原退款草稿和原操作号。草稿和企业正式占额均重读原核准；具体金额还受原资金、预收用途、待核占额及已退款约束。原草稿及原收据可按原权限回读，草稿只保存意图。额度占用和成功反向核销仍走 [原款项服务](../money.ts)。合同最终余款继续使用[原余款参加者](../prepaid-balances/README.md)。

中心需接同一原存储的正式财务核准来源。每条记录必须锚定一项不可变的金额决定和该笔款项的核准范围，同一决定重读不得换编号重获额度。列表和按编号读取沿当前客户／企业业务权限，后者仍要返回同一决定；来源未齐返回 `undefined`。运输变更的 `contractExecution`、成团解除的 `refundObligation.amount=null`、银行余额及部分费用清单都不能供给这一记录。合同余款另需完整最终义务。来源缺失时普通客户入口显示待核，企业不得据此占额。现有 [HTTP](../customer-http.ts) 继续使用原款项与原退款草稿地址，新增依据选择为原款项响应的可选字段。

## 退回、撤回与原结果

退回申请保留原草稿和完整来源。企业可在同一退款实际办理后，将退回申请关联为handled；必须仍是该原退款、原申请意图，退款草稿不能标handled。原退款unknown、失败、取消和成功分别记录当次修订，不能覆盖申请原草稿或改写真实退款状态。

申请人只能撤回本人同受众的submitted/returned申请，且原退款仍须是draft。撤回不取消原退款草稿、不释放原占额；如需结束原退款意图，企业沿原财务草稿取消方法据实办理。已占用或unknown退款不能用申请撤回绕过原核实。

[客户消费者](client.ts)及[官网贡献](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/apps/multimodal-web/src/finance/refund-applications.ts)沿原ClientLifetime、HTTP和原号恢复：`finance-refund-applications`提交/列示，`finance-refund-application`读取单个申请并撤回本人申请。端口新增`loadApplication/prepareWithdrawal/readWithdrawalReceipt`；撤回仍使用原`withdrawCustomerRefundApplication`路由，没有新增资金接口。成功与恢复均核申请ID、原款项、企业、客户及原操作号；unknown只查询原号。申请handling展示的是当次关联快照，当前资金结果沿原款项入口读取。

申请投影保留原申请依据及退回／办理说明，前后台读取同一原记录。历史列表可在同一路由以`mode=submit`核对修订后的退款草稿；已有旧版申请不遮住新版本入口，同一原草稿版本仍只有一次申请，不能换操作号绕开。新申请不覆盖旧版待处理事项，也不把退回说明当已退款证据。

[后台原申请页](../../../admin/settlements/refund-applications.tsx)按当前会话查询范围、企业、路由对象和办理方式隔离列表输入、表单及原操作。读取结果须准确对应原企业和退款／申请ID；首次读取绑定原修订与草稿指纹，刷新或重试揭示来源变化时保留说明并停止新提交，不将新修订套入旧输入。来源读取失败时停止办理并隐藏已加载事实，unknown仍只核原操作，申请与资金结果分别显示。

## 当前业务范围与分页

营运准备、提交、查看、复核和原结果读取同时核当前退款及原申请草稿的全部业务。原款项未绑定合同还须同事务`readScope.allowUnboundMoney`明确允许；客户原入口继续逐业务核`customerBusiness`，并核核销和费用的租户、企业、原ID及正向核销关系。当前退款已变更不豁免旧草稿的读取权限，也不把旧金额换成当前金额。

营运列表从`SettlementSources.readScope`取得完整范围，经[列表谓词](list-scope.ts)在COUNT/LIMIT前同时过滤当前退款和旧草稿的原款项、全部核销费用。仓储`page`新增可选第四参数，HTTP查询和返回合同不变；打包需包含该文件。

客户权威接点目前只支持逐业务判断，因此在原事务内按50条遍历完整候选，完成当前／历史复权后才计算可见总数和分页窗口；不在原始单页内删行或把越权数量暴露给客户。该路径开销随候选数量增长，后续如提供完整客户业务范围，应保留相同语义并转为分页前SQL谓词；不能截断扫描仍返回“完整总数”。

必要检查为四个服务端根的原配置noEmit，以及stdin实际服务的纯内存冒烟：准备／提交／重放／退回、当前及历史撤权无写入、恢复权限后读原收据、跨50条候选的可见总数和窗口、核销租户隔离、当前与历史SQL谓词生成。未连接真实SQL、HTTP、模型、支付或页面，完整业务验收仍由中心集成核收。

## 同Native关闭观察

`RefundApplicationClosureReader(sources).observeIn({principal, store, access}, {enterpriseId, customerId, business})`只读原客服Native；`sources`取原`SettlementSources.business/customerBusiness`，仓储增加`closureCandidates`。企业／客户原关系、精确业务kind/id及当前客户权威在读取前后核实，撤权拒绝；不把客服身份转成财务身份。

返回`complete/refundPending/reasons/reasonsTruncated/sourceFingerprint/sourceUpdatedAt`，只给至多50条原因码与原对象ID/修订，不释放金额、账户或证据正文。原退款draft/reserved/unknown/failed，以及待审、退回和未关联完成的申请均阻断；handled仍回读原退款的真实终态。成功必须有原结果引用、依据、时间及确认人；取消必须有原依据。缺引用时`complete=false`且未发现已知阻断的`refundPending=null`，中心不能把null转false。历史申请来源保留，后改退款草稿不会让旧业务的未完意图消失。

中心把此窄口与原争议／款项完整性一起接入客服关闭；不从缺失申请推断款项已核明。此模块不启服务、不执行schema草稿，也不复制资金或唯一operations账。

## 原事务与子域安装

[子域声明](module.ts)静态贡献15个普通／客户端点、[薄控制器](nest.ts)、两页后台和完整包资产；根入口只聚合声明。[服务工厂](services.ts)消费中心原 `SettlementContextRunner`、原执行器及准确 `business/customerBusiness` 来源，不创建另一套财务权威。HTTP的路径与正文企业／客户必须相同，查询范围和历史复权仍在原服务中执行。后台从原企业详情进入申请队列，官网沿公开 `client-refund-applications` 端口消费同一申请及原号。

[operations.ts](operations.ts)在原Native中将唯一操作号、办理人、请求指纹及企业快照保存到原 `multimodal_operations`，申请结果单独进入 `multimodal_refund_application_receipts`；不写 `settlement_result` 或新增宽表结果列。原申请业务行、索引、独立收据与审计同事务，错误原样传回原执行边界。回读核操作、企业、申请、动作、修订、结构版本和来源时间；同号含其他领域结果拒绝。统一原号入口通过 `receiptIn` 加入同一事务，输出安全申请投影，仍核本人、当前申请及历史草稿。

正式结构只取[034迁移](../../../migrations/001-postgres-baseline.sql)，数据版本 `0.1.33`、可读范围 `[0.1.33,0.1.34)`；旧绑定不能放行新增表查询。原 `schema.sql` 仅保留申请业务表候选原文，不是运行入口。缺列表计数／分页不一致报错，不把来源缺失当空队列。客服关闭同时核原争议与 `RefundApplicationClosureReader`；其 `complete=false` 或 `refundPending=null` 保持关闭阻断。`handled`只关联原退款当次状态，到账、取消、失败及unknown继续由原资金域和原收据判定。
