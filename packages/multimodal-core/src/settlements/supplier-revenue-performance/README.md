# 供应商本方受托服务收入

[唯一工厂](service.ts) `createSupplierRevenuePerformanceSource` 为本企业已确认的委托应收提供只读履约来源，交原[收入服务](../charges.ts)确认。它复用[原应收核准](../procurement-receivables/README.md)、原接受委托及真实受托运单；不用买方内部计价，不运行供应商价格公式，不新建收入账、HTTP、权限或迁移。

## 原主体和实际服务

先按保存的 `counterpartyId/direction/business/source` 复权，再消费同Native `ProcurementAcceptanceReader` 和原 `ProcurementReceivableService.feeIn`。原接受版本、双方历史法人、唯一交易、约定价税和本企业收费／收入科目／税务快照必须与原费用一致。核准的外部金额保留 `verified_external`，`billing` 仍为未运行本方计价的快照，不改成虚假ready试算。

原计划服务分别核当前及精确接受修订的 `supplier` 读权。原[任务投影](../../waybills/service.ts)供给本方受托段及原接受货物范围。[完成量参加者](completion.ts)只累计该委托原运单在服务段末端的真实签收或交接，不以到达、趟次结束、退回、认损或空记录判断完成。

每个节点回原货物移动、不可变版本、确认修订及 `confirm_delivery`／`verify_delivery_proxy`／`confirm_handover` 收据核对。历史更正被拒后使用原确认修订，不借新更正修订冒作已确认。按原单位核全部委托量，重复或超量拒绝；未全部末端实收返回 `not_complete`，可确认净额未知保持null。

确认净额上限来自本企业原费用及调整，当前可新增金额扣原收入和冲减，不按量比例再分摊约定金额。原收入依据引用 `commission` 的原ID、版本和接受修订，`commission_handover` 明确是受托段实际交接，不能冒作项目最终交付或销售方整合同已完成。

## 唯一装配和普通入口

[端口](ports.ts)所需原依赖为：

```ts
const supplierPerformance = createSupplierRevenuePerformanceSource({
  runner: settlementRunner,
  contextIn: financeContext,
  plans: () => originalServices.transportPlans,
  waybills: () => originalServices.waybills,
  handovers: () => originalServices.handovers,
  exceptions: () => originalServices.exceptions,
  acceptedIn: procurementAcceptanceIn,
  feeIn: procurementReceivable.feeIn.bind(procurementReceivable)
});
```

将 `supplierPerformance` 交给原[收入来源工厂](../revenue-performance/services.ts)的同名可选依赖。原 `SettlementRevenuePerformanceService.getIn` 按真实已读 `charge.source.kind=commission` 调用本参加者，不能先调用买方整合同读权。其 `performance` 继续同Native交原收入确认，本供应商来源可以独立安装，不依赖阶段核准新表。若已安装阶段核准外层，其 `basePerformance` 仍引用这同一实例，不能回调自身。

原[收入选择组件](../../../admin/settlements/revenue-performance.tsx)通过既有GET展示本方完成节点和可新增净额，选入仍只填写原 `performanceId`。供应商本方部分阶段尚无核准时，不从无来源页面给出可办理动作；完整费用来源和已有阶段核准各自保留。根构造、同事务原来源和原HTTP登记由PM接，领域[出口](index.ts)和资产列在原[收入子域](../revenue-performance/module.ts)，未新增第二GET或菜单。

## 已验与边界

原收入来源实例及收入方法的必要stdin内存消费冒烟已核：运单到达而无原交接不供收入，原末端实收100吨及移动／确认收据齐备后提供本企业净额，确认1,000元后可新增9,619.47元；依据留存精确接受修订3及原交接操作。接受和费用存储使用正式合同的内存对象，任务投影实际调用原方法，读权替身核同Native、同主体及supplier一侧；没有以恒真完成适配器提供履约。加载188份源码，无真实连接或落盘。

首次夹具直接把ready计算行改标unavailable而保留计算专属字段，被严格合同拒绝；随后按原核准费用的准确字段构造通过，未放宽业务schema。对应两服务入口完整1,486份源码零诊断、零落盘。此前阶段核准图曾有公共报价仓储的Prisma `sql` 导出诊断；当前原源码已改为正式 `sqltag as sql`，本次对应图通过，不覆盖原失败证据或宣称全Core通过。

与阶段核准及原收入来源合核的最终服务图四入口／1,496份源码、后台三入口及11份原声明共14入口／2,737份源码均零诊断、零落盘。两个直接界面消费者检测无项；模块链接、空白和冲突标记检查通过。供应商普通收入核心与无阶段选项时的界面隐藏分开固定，后者仅依赖阶段核准页面，不作为供应商核心安装的前置。

真实根的接受／应收生产者配对、SQL／锁、HTTP／Guard、页面、渠道和完整Core验收未核。原完整来源不以部分节点供整行金额；本方部分阶段由下节原金额核准办理。非运输作业、逆向运输和委托已改变后的新核准仍须相应来源；现有映射引用已有费用后不能覆盖，变更仍须原财务调整／准确版本来源。全部财务义务、预收映射和受托客服关闭完整性仍不由本来源推定，本片不标正式财务结清。

## 同一本企业阶段核准

工厂返回同一实例的可调用参加者，以及 `stageNodesIn(context, charge)`。完整读取仍要求全部受托量末端实收，阶段读取只返回该原接受版本已实际提供的正向节点及凭据，不给任何阶段金额或齐备标志。两个读口复用同一套本企业／原接受／核准费用／当前受托读权，不能借买方整合同或最后签收补造较早阶段。

已安装[原阶段净额核准](../revenue-stage-approvals/README.md)时，中心增加 `supplierStageNodesIn: supplierPerformance.stageNodesIn`。原财务服务对供应商费用使用这些实际节点，仍由当前本企业财务填写并保存不可变核准净额；本方收入按该节点核准上限及全部费用净额共同约束，原金额、主体、操作号、收据和收入账保持。完整供应商来源依然可独立安装，阶段接点仅在阶段核准子域已安装时消费。

必要原方法内存冒烟已核100吨委托只实收40吨时完整来源不供收入，本方核准3,000元后原收入确认1,000元、余2,000元，超阶段累计金额拒绝，同号原核准收据不变。加载191份源码、无连接或落盘；原接受及费用以内存存储对象供给，未冒作真实根生产者配对。对应两服务入口完整1,493份源码零诊断。该后继不新增表、HTTP或页面；原真实SQL、HTTP／Guard、根接线及页面仍未验。
