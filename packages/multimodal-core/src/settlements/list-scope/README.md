# 财务列表的原范围

本组最小写入范围为本目录的`contracts.ts/service.ts/postgres.ts/README.md`，原`settlements/ports.ts/postgres.ts`和`charges.ts/money.ts/statements.ts/closeout.ts/reconciliation.ts`的列表包装。仅改列表授权和查询过滤，不修改原正式SQL、资金／票据规则或公共权限。已冻结详情修复保持其业务校验，相关文件的新列表窄改需与本组一起固定。

[SettlementReadScope](contracts.ts)只能由中心在同Native当前角色和原业务权威内供给，不接HTTP或模型参数。完整范围包含原tenant、enterprise、user、audience、organizationId、dataScope和sourceVersion；`enterprise`只用于已核完整企业读权且当前dataScope=all；其他情况列准确`business(kind/id)`集合。未绑定业务款项通过`allowUnboundMoney`单独授予，不由企业成员、客户关系或空集合推断。缺来源必须拒绝，不能以空范围冒充已核0条。

原六类服务的`page/refundPage/costs`在原runner.read内调用[readSettlementScopeIn](service.ts)，再把同一完整范围交原仓储。费用、款项、退款、账单、自营成本和对账建议共用[分页前谓词](postgres.ts)：范围条件放在原`visible`查询中，行和总数同时消费它，超页仍返回原范围总数。退款检查原申请选择的正向核销，包含草稿和unknown，不能只查成功后的冲回行；账单检查全部当前费用及保存的历史业务快照；成本与对账建议检查全部原关联。不会仅因一行可见就返回整单，也不会改写历史金额。

中心必要接点是原[SettlementSources](../ports.ts)新增的`readScope(store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<SettlementReadScope | undefined>`。[中心生产者](../../finance-read-scope.ts)使用传入同Native、原principal与当前角色／原对象完整权威生产；不能只枚举本页或截断订单集合后写`complete:true`，不能用`dataScope=all`代替实际完整企业授权。返回的`sourceVersion`应对应该次权威及集合版本。生产者逐页枚举原合同，逐项调用原订单权威或独立运营对象检查，核总数稳定、无重复及无缺页后返回准确business集合；不返回推定的enterprise全量。`sourceVersion`绑定当前身份／范围、企业和原合同修订及核权结果。未绑定款项单独复用原`SettlementContextRunner`的当前财务读取授权；票据权限和合同集合不授予此权。缺生产者时营运列表明确拒绝。workspace/location仍由原Execution与唯一原对象权威处理，不在此重建权限。

原HTTP与页面无需新路由。[中心清单](../../manifest.ts)已登记本目录三个TS文件，[财务来源](../../finance-sources.ts)将同一生产者供结算与票据使用；真实SQL／宿主集成仍须核收。仓储第三个`scope`参数只允许已核同事务来源；现有独立运营投影`reporting/operations/finance.ts`已先核`platform-operations:read + operationsRead + dataScope=all`，保留其原完整企业查询签名，不改冻结运营文件或向普通财务推导全局权限。没有新增结构或迁移。

必要验证：9个原服务／仓储根noEmit，0诊断；stdin短冒烟实际经过六类原列表包装和原PostgreSQL查询生成，确认范围在COUNT/LIMIT前、缺来源及错误身份拒绝、退款选中引用和账单历史谓词保留。未连接数据库、服务、浏览器或渠道，未声称SQL执行或原宿主验收通过；没有新增测试脚本或临时产物。
