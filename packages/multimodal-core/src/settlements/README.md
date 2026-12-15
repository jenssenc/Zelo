# 实际结算接点

[入口](index.ts)导出合同、原收据投影、HTTP定义及[应用服务](service.ts)。[仓储](mysql.ts)使用传入的原 MySQL 事务；[正式迁移](../../migrations/013-settlements.sql)已纳入中心迁移链；这里只说明结构，导入模块不执行迁移。

宿主构造 `MultimodalSettlementService(execution, visibleEnterprise, sources, clock)`，在同一 `EnterpriseExecution` 回调供给 `SettlementStore.settlements`、当前 `SettlementAccess` 和原企业成员。写入共用 `multimodal_operations.settlement_result`、原企业快照、操作号冲突判定和同事务审计。不能为财务增加另一操作账或嵌套事务。

`charges`、`money`、`statements`、`closeout` 和 `customer` 分别办理费用与收入、真实收付核销退款、双方对账、结单版本及客户财务。业务依据只来自 [SettlementSources](ports.ts)：MM02主体账户、原订单／服务、履约、变更、直接成本和票据结单事实缺失时拒绝确认，不接受客户端补造金额依据。客户办理还须经过 `customerBusiness` 当前本人／获权企业客户范围。

历史结单、导出和原收据重放通过 `business` 重新核当前原业务范围，通过 `attachment(store, access, enterpriseId, attachmentId)` 返回的租户、企业、文件ID与名称复核附件。不得用保存时的附件快照绕过当前公共文件ACL；复权不重算或替换原报告金额。

## 原合同净收款

`service.payments.observeIn(context, order)` 不启新事务。`context` 为 `{ store: { settlements: SettlementRepository }, access: { tenantId: string } }`；`order` 为当前原订单服务已经复权取得的 `{ tenantId, enterpriseId, id, kind, currency, customerId }`。调用者在同一原订单事务传入真实仓储，订单参数不能来自未核权请求。

返回与订单 `OriginalPaymentGateFacts` 对应的 `{ tenantId, enterpriseId, orderId, currency, status, confirmedNetReceived, evidence }`。绑定合同的预收取原确认金额减实际成功退款；未绑定合同的款项只取本合同费用的净核销，不把同一笔预收与核销累计两次。缺记录、未确认款项或相关退款在途返回 `unknown/null`。已真实全退才可能是已知零额。此入口不确认到账、发运或合同生效，由调用方原规则处理门槛。

## 对账准备稿

`service.reconciliation.page/get/save(principal, enterpriseId, input)` 对应 [HTTP定义](http.ts) 的 `settlementReconciliationDrafts`、`settlementReconciliationDraft`、`saveSettlementReconciliationDraft`。`get` 的第三参数为原稿ID。

准备稿保留原款项、费用、可选账单、确定性候选金额和来源指纹，使用 `settlements:prepare`。保存不产生核销、退款或占用。读取返回来源是否变化；再次准备追加关联版本，核销只能人工转入原财务入口并重读余额。Agent T16调用同一服务，仅得到准备稿收据。

[后台贡献](../../admin/settlements/index.tsx)集中提供账务列表、详情、办理和结单页面；[客户合同](customer-contracts.ts)与[客户HTTP](customer-http.ts)不开放采购成本或营运权限。财务页面依赖中心将 `SettlementResultSchema` 加入原企业收据解析，再装配路由与权限；单独贡献页面不代表真实宿主已接通。

`createSettlementsClientPort(http)` 位于[客户适配](client.ts)，消费宿主原请求端口及 `ClientLifetime`。费用、原账户、对账、收款和退款草稿使用客户HTTP；核销行的 `availableRefundAmount` 由原账减去冲回和在途占用，前端不重算。安全操作定位只保留企业、客户、原业务引用；原收据带回 `business/movementId` 核对原目标。失应答、重复执行和未知结果只查询原操作，不换号重发。

客户投影的 `revision/sourceUpdatedAt` 只表示该原对象；费用和款项的 `balanceSource` 另标原调整、核销及退款构成的来源指纹与最后记录时间。原收据始终投影当次结果的版本和时间。历史账单行未保存费用修订、款项账户快照未保存来源时间时返回 `null`，不取当前配置或读取时间替代。客户导出的费用余额也标注独立来源，与原账单归集金额区分。

[退款关闭观察](refund-applications/closure.ts) 的 `RefundApplicationClosureReader(sources).observeIn({ principal, store, access }, { enterpriseId, customerId, business })` 供原客服事务调用。`sources` 消费本域原 `business/customerBusiness` 权威；`store` 是同一 Native 的 `RefundApplicationStore`，`access.communicationPermissions` 须含 `support:read`。每次前后核当前客户成员和精确 `business.kind/id`，仓储 `closureCandidates` 只从原款项／核销／费用与申请快照定位来源，不另开事务、不写资金。

返回 `complete/refundPending/reasons/reasonsTruncated/sourceFingerprint/sourceUpdatedAt`，原因上限50条，只含原因码及原对象ID/修订。草稿、待审、退回、批准未执行、unknown、失败待处理均保持阻断；申请标记 handled 也须读取原退款真正终态。缺来源时 `complete=false`，无已知阻断时 `refundPending=null`，调用方不能转成false。中心把它与原账务争议事实共同接入客服关闭门槛；本观察不授予完整账务读取、不释放退款占额。

T15 原账读取另消费 [独立运营投影](../reporting/operations/access.ts)：原宿主每次提供 `operationsRead + platform-operations:read + dataScope=all + operationsEnterpriseIds`。本域拒绝运营身份的经营草稿和写动作；跨企业付款总单及原收据逐子单核当前企业集合。普通财务与客户仍沿原成员／本人权威。HTTP Guard及原业务／文件来源须由中心保留同一独立读权，不能构造企业成员或 `supervisionRead`。

## 逐合同付款与受益分配

[付款服务](payment-orders/service.ts)和[受益服务](payment-orders/allocations.ts)分别由 `service.paymentOrders`、`service.paymentAllocations` 提供。[正式022迁移](../../migrations/022-payment-orders.sql)增加八张业务表，仍共用原 `settlement_result`，没有另一资金账或操作账。运行只消费清单登记的完整迁移链；`SettlementRepository.paymentOrders` 是必需仓储，[原仓储](mysql.ts)已在原事务构造它。原款项详情、核销和退款也读取这组共同占额，所以这组代码须与正式登记的新结构一起装配，不能只上线旧款项改动。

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
