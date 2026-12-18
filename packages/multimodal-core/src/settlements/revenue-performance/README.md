# 原履约收入依据

[普通读取服务](service.ts)为原已确认销售费用提供履约节点、当次累计净额上限和当前可新增确认净额。[原运输参加者](original.ts)复用同一 Native 的订单、签收、交接、货物移动及原确认收据；独立服务仍复用已有[客户验收来源](../service-performance.ts)。本模块不确认收入、到账或税票，不增加财务账。

## 原业务范围

运输入口读取原合同及其成交费用行，核准确客户、原报价不可变修订和当前费用的项目快照。原履约数量来自 `exceptions.fulfillmentIn`，有效义务来自 `effectiveOrderAllocations`。当前运输路径要求本费用对应范围全部实际交付或跨合同实收；同合同其他费用货物尚待运，不把已完成的本费用判为未提供服务。原未结异常、签收、变更、退运和理赔仍阻断，退回、认损或数量已处置不能替代已提供服务。非运输收费项须自己的作业、用箱或其他服务依据。

单一主承运的最终签收关联原 `Delivery`；多家直接签约的本合同交接关联原 `Handover.projectTransfer`，实收结束本方服务，不把它加为项目最终交付。节点必须关联同一原货物移动、原确认修订及 `confirm_delivery`／`verify_delivery_proxy`／`confirm_handover` 的不可变操作收据。选择本费用货物范围内的最后实际节点，其他费用的较晚签收不替换本费用履约时间。历史更正被拒或撤回后仍使用原确认修订，不用当前更正修订冒作首次确认。读取原操作只在当前合同已授权的 Native 内进行，不借原签收人身份调用执行器，也不向财务接口释放其他办理人的完整收据。

独立服务选择原费用范围最后的客户验收节点，仍由原参加者核完整回执和累计验收范围。较早未完成节点不借后来验收给出全行收入。未齐范围返回明确 `not_complete`，缺独立来源返回 `unavailable`；当前可新增金额未知保持 `null`。

原费用净额和调整决定累计上限，原收入及冲减决定当前可新增金额；不按运输数量比例重新分摊价格。销售原依据引用 `quote`，受托原依据合同保留 `commission` 的准确版本和接受修订形状，供应商不得复制采购方内部报价。当前工厂尚只生产原销售合同来源；供应商本方收入仍需实际受托履约范围及自身费用映射的生产者，合同引用形状不代表该来源已经接通。

## 原收入记录

原[确认及冲减](../charges.ts)继续使用 `RecognizeRevenue`／`ReverseRevenue`、`settlements:revenue`、当前企业财务岗位、原操作号和事务。新来源提供 `basis` 时，确认保存原 `RevenueRecognition.performanceBasis`：费用修订、实际合同引用、履约原对象及确认修订、当次净额上限和来源指纹。运输另保留原确认操作号；独立服务没有该定位时保持缺项。

冲减复制原收入已有依据，[原收据解码](../receipts.ts)核费用、节点、日期及上限的内部一致性。历史没有此字段不补当前对象，原收据重放不重新读取或计算履约。字段进入原收入 JSON，无新表、宽表结果列、CHECK 或迁移。

## 普通入口和中心装配

[后台选择组件](../../../admin/settlements/revenue-performance.tsx)嵌入原[收入确认表单](../../../admin/settlements/form.tsx)。先从本企业已确认销售费用选择原对象，再读取实际完成节点及当前可新增净额；明确选入只填写原 `performanceId` 并标记未保存，本次金额、日期及说明由财务核实。刷新、占位、失败或暂停时不释放缓存选项；原提交和原号恢复继续沿既有表单。

唯一[工厂](services.ts)接以下原依赖：

```ts
{
  settlementRunner,
  contextIn: financeContext,
  orders: () => originalServices.orders,
  exceptions: () => originalServices.exceptions,
  handovers: () => originalServices.handovers
}
```

构造不读取业务，延迟取得已构造实例。`contextIn` 须保留传入的 `store/access/access.principal`；订单、签收和交接读权沿原服务核验，财务岗位不推定全企业或供应商范围。

中心登记 [revenuePerformanceModule](module.ts)，聚合[静态 GET](http.ts)和[薄控制器](nest.ts)，供给同一 `settlementRevenuePerformance` 实例。读取路径为 `enterprises/:enterpriseId/settlements/charges/:chargeId/revenue-performance`，沿 `settlements:read` 和 operator。[根服务](../../service.ts)先用[原阶段净额核准](../revenue-stage-approvals/README.md)读取所选节点；没核准的节点交给本实例核完整费用履约。两个来源复用原 Native，不再次进入 execution。原收入 POST、权限、审计和操作表不新增。

## 已验与未验

原收入服务、runner、履约数量方法和本参加者的 stdin 内存冒烟已核未完成运输不供值、最终签收与跨合同实收、原货物移动及确认收据、一次原执行器、累计净额超限、冲减保留依据和历史原收据不变。实际加载161份源码，无真实连接、无落盘；数量完整性由原履约方法计算，未用恒真完成适配器。跨合同例核本方交接完成、原确认修订3及其后被拒更正修订4。

对应前后台完整源码图14入口／2,729份源码零诊断；实际公开合同引用改为报价／委托后，服务端两入口／1,479份源码及声明诊断零项，后台原收入表单及11份原声明共12入口／2,720份源码零诊断，均零落盘。首次检查有4项收据局部变量可能缺失诊断，改为直接读取已收窄字段后通过；一次检查命令字符串未闭合，修正入口后再核，业务门槛未放宽。原 OpenAPI 转换核严格读取合同和两种合同引用通过，界面检测无项。

本工厂只供完整的原销售费用履约。供应商本方的履约须另接真实受托范围、原接受版本和本企业收费科目来源。实际 SQL、HTTP／Guard 和页面验收仍需在正式宿主核对。

按费用范围确认收入的后继已核：同一原合同的本费用100吨全部交付，另一货物仅交付10吨、仍有90吨待运，原 `fulfillmentIn` 保持合同未完成，本费用可进入原收入确认。另一货物的较晚真实签收不替换本费用节点及时间；原收入方法保存所选依据。必要 stdin 冒烟实际加载161份源码、无连接或落盘；对应一个服务入口完整1,479份源码零诊断。首次夹具把内部actor／fingerprint交给严格公开收据合同而失败，改为原公开投影后通过，未放宽合同。此后继不核本费用自身未齐的阶段金额，也不代表合同已正式结清。

供应商原委托应收可注入[本方受托收入来源](../supplier-revenue-performance/README.md)的 `supplierPerformance`。普通GET按已读真实费用的commission来源参加同Native，引用原接受版本、本企业核准价税及受托段末端实收，不先取得买方整合同读权。未注入时明确unavailable，不回退为销售方来源；供应商本方部分阶段和完整财务义务仍未覆盖。
