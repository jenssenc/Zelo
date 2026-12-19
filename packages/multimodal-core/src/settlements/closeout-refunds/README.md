# 结单原退款与申请读取

唯一工厂为 [createCloseoutRefundParticipant](service.ts)，[合同](ports.ts)只加入原财务 Native，不开执行器、不写业务表、资金或原操作。中心以原 `financeContext` 提供 `principalIn`，以原 `multimodalNative` 提供 `nativeIn`，`repositoriesIn` 返回同一 Native、store、tenant、原退款申请仓储及 [PostgresCloseoutRefundCandidates](postgres.ts)。后者只查询既有款项、费用核销、退款和退款申请表，无新迁移。

`wrapCloseoutSource(original)`组合到原 `SettlementSources.closeout`，不得绕开完整采购／履约义务生产者。它保留原完整性、履约、单证和票据状态，只追加退款阻断与来源版本；没有记录时保持原版本，不能据空账把不完整来源改为完整。`readIn(context,business)`供相同财务事务读取，不借客服权限；当前原财务岗位、政府监管或独立运营读权仍由原 runner 决定，并在结束时重核全部原业务关联。

候选包含客户退款、供应商付款退回及原理赔款项，按原业务绑定或原费用核销定位；申请旧草稿的款项引用仍在范围内，后改草稿不能抹除旧意图。每行沿原仓储、schema、[原收据读权](../receipt-authority/index.ts)和[原资金守恒](../ledger.ts)核定，不交换历史买卖方、不将申请视为退款。待审、退回、未处理原意图、草稿和在途阻断；已撤回申请仍由原草稿是否取消／真实资金是否处理决定。成功须原结果、时间、办理人及一次且完整的反向流水；原报告与历史收据不重算。

失败仅证明该次结果失败，不能证明原退款义务消失。`SettlementRefundFact`只给已确认退款上界，原申请`handled`只关联当时退款状态；不能靠另一成功号、零余额或金额上界推定解决。可选 `failedRefundIn` 消费[原退款后继服务](../refund-followups/README.md)的同 Native `resolutionIn`，只有已核准关联且原成功结果、完整反向流水齐备才解除对应失败阻断，并把关系指纹并入当前结单来源。缺该参加者或尚未实际履行时仍待处理；本片不提供放弃原退款意图的权威，也不把未处理申请或完整财务来源改成已齐。

中心尚须注册同 Native 读取组合；完整来源、真实 SQL／锁／隔离、HTTP、页面和正式财务结清链路另行核收。申请原办理继续使用[原退款申请模块](../refund-applications/README.md)，本目录不修改其冻结源码或客服关闭读取器。

必要验证使用实际原结单服务、runner和本参加者的内存仓储，复现原结单漏掉退回申请，验证追加读取后的阻断／财务重开、真实成功退款与申请处理后结清、历史报告不变、旧草稿被改后仍保留原意图、当前撤权及不同Native拒绝。定向源码类型检查无诊断、无落盘；SQL只核查询构造及计数异常，不代表执行过真实数据库。
