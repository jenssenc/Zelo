# 供应商原委托应收核准

本模块将本企业获权的原接受委托行映射到自己的收费项、收入科目和发布税务依据。原双方净额、税额及含税额不变；不复制采购方内部规则，不运行计价公式，不新建资金账。

入口为 [唯一工厂](services.ts) 和 [服务](service.ts)，普通后台见 [应收核准页面](../../../admin/settlements/procurement-receivables.tsx)，原财务费用继续由 [费用服务](../charges.ts) 准备和确认。客户、核销、账单及发票沿同一保存关系。

## 同事务来源与装配

[ProcurementAcceptanceReader](ports.ts) 接受原 `ProcurementReceivableContext` 和 `{ commissionId, lineId, acceptedRevision? }`。返回 [严格来源合同](contracts.ts)：

- 未传版本：当前可新增使用的有效已接受委托、唯一行、原接受版本、双方历史法人、原合同、原期限和原价税。
- 传版本：同一原委托的精确接受版本，当前受托关系和业务范围仍须有效。历史读取不重算原金额，不因配置退役改写原记录。
- 只能给供应商可共享的原约定条款；不能包含采购方 pricingLines、calculation、客户报价或内部科目。当前生产者由中心／运输域装配。
- `counterpartyId` 是供应商本企业已关联采购方的客户目录号。`buyer` 保留原采购方法人，`seller` 保留原供应商法人；不交换双方。当前目录须仍准确关联原企业，不能按输入ID授权。
- `tradeId` 使用原采购源同一算法：SHA-256(JSON.stringify(["multimodal-trade-v1", tenantId, source]))，沿原UUID片段格式，双方入账保留同一交易。

工厂 `createProcurementReceivableServices({ execution, settlementRunner, billing, procurementAcceptanceIn })` 公开：

- `procurementReceivable`：prepare、confirm、history、originalReceipt、receiptIn。
- `procurementReceivableFeeIn(store, access, enterpriseId, source)`：仅供原中心 fee 的供应商应收分支，同一 Native 返回真实 `SettlementFeeFact`。采购方应付继续原生产者。
- `receiptIn(principal, store, access, storedReceipt)`：核本 Native 独立原号、本人身份与不可变历史，根原号分派可直接调用，不再开启执行器。

原仓储扩展名为 `procurementReceivables`，实现见 [Postgres仓储](postgres.ts)。需要中心将 [独立收据](operations.ts) 的 `procurement_receivable` 登记到统一 operation-index，并将 `decodeIndependentProcurementReceivableReceipt` 接根 LEFT JOIN／原号分派。缺登记明确拒绝；不写 legacy 宽表。核准记录、索引、独立收据及审计全在原 Native 内，写围栏保留原财务确认权限。

[两表候选](../../../migrations/001-postgres-baseline.sql) 只保存映射版本及独立收据，原接受版本外键指 `multimodal_plan_versions`；正式迁移号、根仓储／服务、HTTP总登记、宿主与资产由中心统一装配。

## 配置、金额及原账

本企业 [billing.publishedSalesMappingIn](../../billing/service.ts) 只读发布配置，沿原 billing:read、当前企业成员和资格复核；要求本企业销售收费、收入科目及本方税务有效。缺配置须办理原收费／税务发布，不能默认零税或套采购方税率。

核准采用 `verified_external`，净税价仅来自原接受行。对标准／免税／特殊计税使用原 [价税核验](../../invoices/ledger.ts)，不改变约定金额。记录保留本企业发布快照、核准凭据、办理人、时间、原接受版本及不可变前版。

`billing.status = unavailable` 只表示没有运行该企业定价计算，金额保存在原 `amounts` 且权威明确为 `verified_external`。原费用服务已支持这个外部金额路径；不得把它改成虚假 ready 销售试算。费用科目来自本方快照，买方内部配置不会进入供应商账簿。

一旦已有原费用引用，不可重写该映射；按原费用调整。后继映射在尚无费用时追加版本。历史收据只读原保存金额，当前配置退役不重写或重新计算历史。

[开票依据](../../invoices/basis.ts) 对已确认、核准外部金额也读取原税务快照；单位和计量没有真实计算时继续待核，开票依据确认仍用原人工动作，不默认计量或自动开票。

## 普通办理

[HTTP合同](http.ts) / [Nest控制器](nest.ts) 提供四个入口：

| 方法 | 原路径后缀 | 权限 |
| --- | --- | --- |
| POST | settlements/commissions/:commissionId/receivables/:lineId/prepare | settlements:confirm |
| POST | settlements/commissions/:commissionId/receivables/:lineId | settlements:confirm |
| GET | settlements/commissions/:commissionId/receivables/:lineId | settlements:read |
| GET | settlements/procurement-receivables/operations/:operationId | settlements:read |

均位于 `enterprises/:enterpriseId/`。GET分页沿严格整数边界，正常数字字符串可用；空串、数组、布尔及无效值拒绝。

页面贡献为 `procurementReceivablePages()`；`procurementReceivableActions(enterpriseId, supplierCommission)` 只从已读、已接受且属于本供应商的共享委托生成逐行动作。真实受托详情挂动作由中心负责。页面依次选择本企业已发布配置、核对原价税、核准，再显式调用原费用 POST 准备，进入原费用详情确认。核准不是确认收款或开票。两个动作分别保留原号，unknown只读原收据；失去写权仍可按当前读权核原结果。

## 已验及边界

固定父 b55ec383a90929151070c686a34b6bd0a7e2ef16 加本片。使用现有类型检查器及正式源码依赖，未生成 client/dist。实际服务内存冒烟已完成：原约定含税218、本企业固定规则100时金额保持218；核准／历史／原号→原费用准备确认→银行凭证核实→收款核销→账单提交→原开票税务读取。同Native、缺配置和缺独立存储登记的必要检查已做；首次夹具遗漏原预收资金源被拒，接入实际预收读取服务后同链通过。

这些证据不表示真实委托生产者、SQL、HTTP、浏览器页面、渠道或整Core验收通过。最终固定摘要、源码检查终态及最小接点补丁见本专项原开发记录。
