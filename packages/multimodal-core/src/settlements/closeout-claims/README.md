# 结单原理赔义务

[唯一工厂](service.ts)提供`createCloseoutClaimParticipant`的`readIn`和`wrapCloseoutSource`；[端口](ports.ts)加入原结单Native，复用已登记的[理赔费用参加者](../claim-finance/index.ts)与MM09原`claims.feeBasisIn/assertReadIn`。不另建账、执行器、迁移或费用算法。

原MM09仓储按合同完整读取理赔并核当前/不可变版本，待核双方责任或金额的申请继续阻断；已确认赔付/追偿必须存在准确原费用且已确认，原费用必须进入本合同结单账项。没有费用时保留价税待核与待入账，不填零税或套运费税率。原收付、核销及双边对账是否结清仍由[结单原服务](../closeout.ts)判断，费用确认不代表已付赔款或已收追偿。

读取结束重核原理赔、费用状态、当前财务/业务权限及同一Native。包装仅加强原完整性、原因及来源版本；履约、单证和票据状态保持原来源，缺基础完整来源时不补造。空理赔不证明全部费用齐备，也不改变原来源版本；旧报告及原收据不重算。

中心用同一原`claimFinance`实例和异常服务，`joinIn`返回相同store/access/principal/Native，再组合原`SettlementSources.closeout`。完整采购/未出现的附加费或其他义务、真实SQL/HTTP/页面及最终财务结清仍须独立核收。
