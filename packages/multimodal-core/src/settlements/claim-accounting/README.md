# 理赔科目与价税依据

[公开工厂](services.ts)组合原执行器、`SettlementContextRunner`、原 billing `calculateIn` 和同 Native 的已注册仓储，提供 `claimAccounting` 普通办理服务及 `claimAccountingIn`。后者直接传给 [理赔债务参加者](../claim-finance/index.ts) 的 `accountingIn`，费用继续写原费用、交易及资金账。

[服务](service.ts)负责准备、财务确认、不可变版本历史和原号读取；[合同](contracts.ts)供两端消费，[完整性校验](integrity.ts)核原索赔及自身发布快照。客户赔付为应付客户，供应商追偿为应收供应商，核定的含税总额必须等于 MM09 双方已确认金额。收费项必须是本企业已发布 `compensation` 类别，并与原责任主体匹配；普通运输规则不能替代赔付依据。

标准计税和已明确免税按原发布规则计算并核对显式价税。`external_only` 只接已发布固定赔付规则：财务提供净额、税额、含税额及明确原外部引用，服务核守恒、原确认总额、原计价额及计价口径。特殊计税不推定税率或免税。原金额、计税版本、原引用、财务确认人和时间一起追加保存；已有原费用引用时停止新增替代依据，后继更正沿原费用调整。读取历史只用记录自己的计费快照和精确索赔版本复权。

[PostgreSQL 仓储](postgres.ts)仅在原租户锁中追加两表候选并读取准确分页；[独立收据适配](operations.ts)使用原全域操作索引和本域收据，连同原审计同 Native 保存，不写旧 operations 宽表。解码重构当次来源及原请求指纹，并核前驱、原办理人与不可变正文。`receiptIn` 供根原号入口在已有事务内回读，无新执行器或事务。历史页允许当前获权财务读取；原操作收据只返原办理人。

[路由](http.ts)、[薄控制器](nest.ts)及[子域资产贡献](module.ts)提供四个静态入口：

| 方法 | 路径（相对 Core） | 原权限 |
| --- | --- | --- |
| POST | `enterprises/:enterpriseId/settlements/claims/:claimId/accounting/prepare` | `settlements:confirm` |
| POST | `enterprises/:enterpriseId/settlements/claims/:claimId/accounting` | `settlements:confirm` |
| GET | `enterprises/:enterpriseId/settlements/claims/:claimId/accounting` | `settlements:read` |
| GET | `enterprises/:enterpriseId/settlements/claim-accounting/operations/:operationId` | `settlements:read`、原号 purpose |

[后台页](../../../admin/settlements/claim-accounting.tsx)复用原 UI、请求、表单、未保存保护及原操作 hook。标准计税和已明确免税规则提供原数量、吨重、实际千克、体积、可信里程及仓储期间字段，按本笔已读赔付规则的单位选择；固定金额仍只填写对应依据。特殊计税仍只提供已发布固定赔付规则和核准外部价税。准备和确认沿同一完整 measurements，空计量为未知，实际零须明确填写；页面不按理赔总额反推数量、税率或运费规则。参数、当前查询状态、预检计量及原修订一致才可保存；更改来源或后台刷新发生冲突时保留输入。结果未知保留原号，仅调用本域 GET，不自动重发。

新准备和新确认结束时重取当前企业范围、财务确认岗位及新增业务状态；原号重放、历史和已有事务内收据读取仍只走当前读取权，不按新计量或价格重算旧结果。页面的新准备／确认还核原计费试算权限；读取撤销后隐藏原依据与缓存金额，输入和待核原号保留，合法回读不依赖确认或试算权。新准备失败清除旧准备，晚到结果须对应同一页面、权限及完整本次输入。

已取得原收据且刷新到相应历史版本后，可显式“准备后继依据”，保留输入并重新预检，再沿原服务追加下一不可变版本。此入口不发送确认、不生成新操作号；尚待核的原号不能转后继。已有费用引用时仍由原服务阻止新的替代依据，后续更正走原费用调整。

中心装配依赖：

- 原 Native 仓储注册 `PostgresClaimAccountingRepository` 为 `store.claimAccounting`，提供真实审计和写围栏；`services.ts` 不创建或替代原事务。
- 原 `operation-index` 注册唯一 `claim_accounting` storageKind；根 LEFT JOIN 复用 `ClaimAccountingReceiptRow`、`decodeIndependentClaimAccountingReceipt`，根复权调用 `receiptIn`。
- 将 `claimAccountingIn` 传给已固定的理赔工厂，再接 `claimFinance`、`claimBasis` 与原 fee 分派；按原原子流程处理循环构造，`claimBasis` 本身不读取 accountingIn。
- 登记子域、四项 HTTP、资产及 `claimAccountingPages`；从已获权原理赔详情用 `claimAccountingAction(enterpriseId, claimId)` 进入，不能从筛选文字拼授权。
- [schema.sql](../../../migrations/001-postgres-baseline.sql)只有两表候选，正式迁移及统一索引登记由 PM 处理；新表保存依据与收据，无新资金账。当前根枚举未注册时保存明确报缺装配，不能借旧域 storageKind 写入。

必要验证覆盖原 billing 与本服务的非零价税、两种债务、未知结果原号回读、当前撤权和规则停用后的历史；独立收据适配覆盖原索引、损坏正文、只读围栏及原事务回滚，注册新操作域的根增量仅作为内存候选。后台组件检查覆盖实际保存体、查询失败停办、输入保留及未知结果动作；公共 hooks 和布局是明确夹具。沿原源码类型入口和公共 AI 数据声明检查通过，没有生成共享产物。

真实 SQL、HTTP/Guard、页面、实际银行或税务渠道及整 Core 验收未执行；本模块不办理独立理赔税票或补造完整结单义务。
