# 财务原收据的当前业务权威

本片仅维护[原上下文](../context.ts)、[复权参加者](index.ts)与本说明。原收据纯合同、解码与金额校验、客户投影、付款观察和已冻结导入组保持原字节。

原收据持有历史事实，不持有永久读取权。本参加者在原`SettlementContextRunner.assertReceipt`已经核当前企业／财务／政府／独立运营权限后，沿同Native的`SettlementSources.business`和原账务对象逐项核原业务、企业、方向及交易对方；只读来源，不调用execution、不确认或重算账务。缺原来源或引用越界拒绝，不把缺权当空记录。

费用沿当次`business/counterpartyId/direction`核权；收入和核销回到原费用；退款回到原款项及核销行；账单同时核其原费用引用和已保存的历史行业务；对账准备稿核款项、候选费用及可选账单；自营成本核全部分摊业务。未关联业务的预收预付仍沿当前本企业财务权读取，不虚构合同。缺历史行快照时，只用原费用引用定位当前权威，不补造历史金额、时间或版本。

本方付款子单按其原销售合同复权；独立运营和政府读总单逐原企业／合同核当前范围，运营仍须原`platform-operations:read/operationsRead/all`。普通跨卖方总单保留原`paymentOrders.authorizeOrder`全单付款人权威，不能用本企业成员关系推定其他卖方读取权。受益计划与回退按原收款、应付费用、付款及退款关联核对。结单继续原上下文的业务、费用和公共文件ACL核对，没有另造角色或文件权限。

中心原`settlements.assertReceipt(store, access, receipt)`签名不变，根`/operations`及各原写动作的同号重放都会进入本校验；无需新HTTP、SQL或权限，仅须将`receipt-authority/index.ts`加入原源码包清单。`SettlementSources.business`必须同Native回读当前原对象，并返回准确`tenantId/enterpriseId/business/counterpartyId/direction`，不能凭历史收据或客户端企业字段返回恒真。中心当前只提供订单／服务应收的生产者，采购应付等原权威仍须补齐，缺失时不得放行。

必要noEmit及stdin短冒烟通过：实际原费用／核销／账单收据在来源撤权或引用丢失时拒绝；原金额、修订和快照保持不变，费用来源变更不触发历史重算。没有新测试脚本、数据库／宿主操作或临时文件。普通列表／详情的后继接点见[列表范围](../list-scope/README.md)和[详情读取](../read-authority/README.md)；真实Auth/Native/数据库组合和全Core验收未完成。
