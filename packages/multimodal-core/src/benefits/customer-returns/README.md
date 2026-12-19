# 客户原优惠与取消返还

[子域入口](module.ts)导出唯一工厂 `createCustomerBenefitReturnServices({ execution, sources })`，沿原 `BenefitsExecution` 与同Native的 `sources.reservation` 构造 `customerBenefitReturns`。[服务](service.ts)的 `page(principal, scope, query)` 和 `pageIn(principal, store, access, scope, query)`只读原占用及已保存返还，复用[原业务复权](../read-authority.ts)，不创建取消事实、权益、退款或其他账本。

客户、企业及原报价／合同均须当前获权；返回前复读同一原历史和业务权威并重核客户成员，来源变化拒绝本页，空页也复权。[历史核对](integrity.ts)只核原行、逐券引用和已保存金额守恒，不重新执行现行折扣或尾分规则。分页顺序和总数来自同一完整获权历史；服务端先复核整份原历史再截页。原仓储目前全量读取单份占用的返还，本模块不把截断记录当完整总数，也不新增SQL。

公开结果仅包含原优惠汇总、原取消行含税额、当次撤销优惠、退费基数及按原规则恢复整券的历史结果。名称只取保存的原计费／券规则快照，缺名称保持空。发行预算、内部办理人、完整报价快照、原证据文字和其他成员券ID不投影。退费基数不是资金到账或当前可原路退款额；当次已恢复的券当前可能到期、使用或撤回，由原本人券列表判断。

[HTTP](http.ts)贡献一条 `GET enterprises/:enterpriseId/customers/:customerId/benefits/reservations/:reservationId/returns`，既有 `benefits:self`、client、business、非新增业务。[Nest](nest.ts)只复用原宿主主体和no-store。没有新权限、写方法、迁移或独立操作号。

[客户适配](client.ts)沿原请求端口和 `ClientLifetime`，严格核返回企业、客户、原占用、分页参数和总数。`customerBenefitReturnDestination`只构造导航，调用者必须来自已经获权且带准确 `enterpriseId/customerId/reservationId` 的原合同／权益结果；URL本身不授读取权。官网使用[原页面贡献](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/apps/multimodal-web/src/finance/benefit-returns.ts)，不创建另一套UI或请求通道。

根层在原子域登记唯一服务、客户 GET、控制器和包资产；`sources.reservation` 与原权益服务共用同一订单来源。正式 `client-benefit-returns` 出口、客户端 GET 允许表和官网页面／准入均使用 `createCustomerBenefitReturnClientPort(http).benefitReturns`。原取消动作必须先持久保存真实 `BenefitReturn`；无记录只显示未查到记录，不能由合同已取消推定优惠、退款已经完成。合同导航只消费已获权投影中的原占用 ID，不公开完整权益快照。

必要检查已覆盖原订单读取、原取消返还与本服务到客户适配：100元原含税、撤销30元优惠、70元退费基数沿已保存结果展示；当前撤权、来源变化及损坏历史拒绝，原历史不因当前到期改变，读取不产生新写入。三个源码入口连同原声明共14根、1280源码的原配置类型检查为0诊断、0落盘；客户运行依赖的13份本地源码未引入Node／Prisma，静态界面检查无发现。逐文件固定摘要、中心依赖及必要证据留原开发记录。

尚未验证真实SQL／HTTP／页面、原完整取消执行链和渠道退款，不能据此提高MM19或整Core验收状态。一般部分减量仍需原逐计费行取消含税额，已实收退回也不能借完全未履行来源补造返还事实。
