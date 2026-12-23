# 采购成本期间归属

从[原应付费用详情](../../../admin/settlements/detail.tsx)进入[成本期间核准](../../../admin/settlements/cost-periods.tsx)。财务核对原含税费用、不可变调整以及覆盖这些调整的原抵扣收据，逐笔填入实际会计期间、成本和可抵扣税额。调减保留负数。任一原来源的归属成本加抵扣须等于原含税额，抵扣不能超过本来源税额，全部归属额还须与当前原账及原核准抵扣守恒。可将同一来源明确拆入多个期间。各期间同一业务时区且窗口不重叠。

[核准服务](service.ts)沿原企业财务权限、原费用关系及同一 Native 写锁办理。[原抵扣依据](../charge-history.ts)复用当次费用修订及原确认收据验证。更正须明确引用当前前版并完整保存新的归属。旧版本及原号收据继续可读。原费用发生、银行收付、票据与税额确认各由原服务决定。

[报表读取参加者](reporting.ts)在原报表 Native 按 cutoff 选最新有效核准，再复核当前费用、调整、抵扣金额及报表读权。完整落入查询窗口的归属行进入报表，已归属费用不再按原发生日计入。查询只覆盖核准窗口的一部分，或来源金额已有变化时，对应成本待核。缺核准沿原同期间计算及跨期缺项路径。保存的报表按原快照回读。

## 原宿主装配

- 在原财务执行器下接唯一 [createCostPeriodServices](services.ts) 实例，传原 `execution`、`runner`、`nativeIn(context)` 和 `repositoriesIn(context, native)`。后者返回同一 store、tenant、Native 及 [createCostPeriodRepository](operations.ts) 的 records / operations，沿原宿主写权限和同事务审计。
- [业务前进迁移](../../../migrations/002-postgres-business.sql)增加归属版本和独立原收据两表，引用原费用及统一操作号索引。中心登记新 `cost_period_approval` 存储类型，根原号查询 LEFT JOIN 独立收据并复用 `decodeIndependentCostPeriodReceipt`，公开结果走同 Native `costPeriods.receiptIn`。旧原号及迁移保持原样。
- [子域贡献](module.ts)登记三条原财务路由及后台 `costPeriodPages`。GET 读依据，POST 以 `settlements:cost` 保存核准，按原操作号 GET 走 `settlements:read`。所有路由为 operator。
- 将 `createCostPeriodReportingSource({ nativeIn, referenceIn })` 挂到原 `ReportingSources.costPeriods`。`nativeIn` 取原报表事务，`referenceIn` 复用真实当前费用下钻授权。报表本期、同比及企业期间确认使用同一读取器。

跨期归属与期间补充资料各有原用途。同一笔费用经本入口计入业务账后，企业期间补充资料依原排重规则处理。
