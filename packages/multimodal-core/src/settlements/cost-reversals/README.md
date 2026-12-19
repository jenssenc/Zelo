# 原自营成本归零

[唯一工厂](services.ts)复用原`execution`、`settlementRunner`和`multimodalNative`，提供[普通读取／准备／归零](service.ts)。[三个HTTP](http.ts)、[薄控制器](nest.ts)、[子域](module.ts)及[后台](../../../admin/settlements/cost-reversals.tsx)沿原财务权限；归零是既有财务处置，不创建运输业务、退款或税票。

核准归零在原`multimodal_cost_allocations`追加0.00替代版本，原业务、计量比例、尾差归属、税务状态及旧版本保留；原`multimodal_cost_items`追加对应0.00行。没有新成本账、收据表或执行器，继续使用原legacy操作号索引、`SettlementReceipt`和审计。完整历史指纹、当前cost／confirm岗位、原业务及写入结束权限都要核验，失应答只查原号。

[纯零版判定](zero.ts)供原成本历史算法核内部完整性，[原历史与操作读取](history.ts)再核同Native原归零收据及指纹。它们不借保存时的actor代当前读者核权，不按当前费率／价格重算历史。归零只把原成本改为明确零额，原税票／退款义务继续独立处理。

[048前进迁移](../../../migrations/001-postgres-baseline.sql)将[原013](../../../migrations/001-postgres-baseline.sql)的正金额约束扩展为正金额或有前版引用的零额，旧迁移不改写。[ledger](../ledger.ts)、[核准费用源](../direct-cost-basis/service.ts)与[报告](../../reporting/finance.ts)共同读取受控归零及零份额；[约束差异](../../../migrations/001-postgres-baseline.sql)保留领域来源。服务在写前以原`activeDirectCosts`核完整拟议历史，缺支持时拒绝且不写入。

后台导出`costReversalPages`与`costReversalAction`。原成本列表只从已读真实行生成动作；路由ID仍须服务端重新核权。页面先读取原成本、准备完整历史指纹，再由财务填写依据并确认。撤销写权后保留当前读权的原办理人可继续GET原号；读取暂停、刷新、占位或未知结果不能重发。原号无记录保持待核，不生成新号重做。

原方法内存核验覆盖113→226→0→100→0、多次更正、旧收据、撤权及保存／审计失败回滚；前后台源码与声明检查通过。页面组件短渲染核写权撤销后的原号读取、过期查询锁定及范围拒绝，不能代替浏览器或真实数据库验收。

[根服务](../../service.ts)、[子域](../../subdomains/registry.ts)与[后台登记](../../../admin/subdomains.ts)使用同一工厂、三个HTTP及薄控制器；[原成本列表](../../../admin/settlements/index.tsx)提供已读成本的归零动作。执行经批准的048迁移并核实际环境后才能办理。真实SQL/CHECK、数据库锁／回滚、HTTP/Guard、页面、完整成本来源、结单／重开及整个Core验收仍未验；不会据本片将税票、退款或最终利润标为完成。
