# 本人建议的实发奖励

[入口](index.ts)导出[纯合同](contracts.ts)、[只读服务](service.ts)、[同Native来源](source.ts)及[HTTP贡献](http.ts)。奖励发放和撤回仍由原[权益服务](../service.ts)执行；本目录读取原reward、coupon和grant，没有新增表、权限、余额或操作账。

`CustomerSuggestionRewardService(execution, authority, clock).get(principal, scope)`使用原BenefitsExecution；`getIn(principal, store, access, scope)`供同Native客户工单参加。scope为原enterpriseId/customerId/suggestionId。原客户成员与本人建议在读取前后复权，不接受URL作为授权。工单已转派时仍沿原工单的当前访问权，奖励承担企业保持原发放记录，不跟随客服责任方改写。

`createCustomerSuggestionRewardAuthority(communication)`调用原[客服assertSupport](../../communications/service.ts)，核本人原工单、当前成员及原订单/服务关系；必须从同一个Native取得communications和communicationPermissions，不能另起supportDetail事务。缺装配抛出明确错误，原权威拒绝不降级为空奖励。

返回当前建议审核结论、原奖励修订和实际发生时间、原券/积分批次及其历史规则版本、当前状态、待追回额。没有奖励记录是已查该企业原记录为空，不等于所有企业未发奖；奖励存在而原资产缺失时complete=false、asset=null，不用零补金额，也不自动重新发放。到期尚未登记时只标记待登记，不补写到期流水。内部审核依据、预算和人员字段不投影。

中心接线：

- [本人权益子域](../customer-reads/module.ts)静态贡献原积分流水和建议奖励两条客户GET。[唯一工厂](../customer-reads/services.ts)`createBenefitCustomerReadServices({ execution, benefits, communications, clock })`须在原权益及客服实例就绪后调用一次；复用`benefits.customerLedger`，建议奖励沿同一原BenefitsExecution和`communications.assertSupport`。把返回的`customerBenefitPointsLedger`与`customerSuggestionRewards`保留在宿主原服务上，子域`createServices`只返回这两个原实例，不再次构造。缺原流水服务明确拒绝，不降级为空结果。
- [HTTP映射](../customer-reads/module-http.ts)保留原schema、`client`受众和`benefits:self`；只转换offset／limit数字。GET `enterprises/:enterpriseId/customers/:customerId/benefits/points-ledger`调用原`customerLedger.page`，GET `enterprises/:enterpriseId/customers/:customerId/benefits/suggestions/:suggestionId/rewards`调用原`get`，服务内另核当前客户成员及原`support:read`。[薄控制器](../customer-reads/nest.ts)沿原principal/service注入和错误映射，响应不缓存。根路由聚合、Guard／OpenAPI／资产及客户准入仍由中心静态登记；不同时保留另一份同路径控制器。
- [客户端适配](client.ts)`createSuggestionRewardsClientPort(http).suggestionRewards`沿原公共HTTP和ClientLifetime；[官网贡献](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/apps/multimodal-web/src/finance/suggestion-rewards.ts)`suggestionRewardClientRoutes(load)`登记`finance-suggestion-rewards`，无写动作。
- 原客户工单可用`suggestionRewardDestination(scope)`提供入口；如在工单详情直接嵌入，使用同Native`getIn`及`customerSuggestionRewardItems(view)`替换奖励未接通占位。只处理当前可读建议，不能将原客户接口转成运营全量奖励查询。客服范围、正式窄出口、路由准入和宿主由中心维护。

子域只登记读取贡献，沿原企业后台入口且没有新增菜单、表、收据或权益动作。积分流水依赖原`customerLedger`属性及[流水服务](../customer-ledger.ts)、[纯合同](../customer-ledger-contracts.ts)，不能只收薄模块而遗漏原服务直接依赖；现行权益规则、原账和历史金额保持原路径。

本目录提供可装配的真实原账消费者；HTTP、原工单和官网正式装配及真实SQL／HTTP／页面验收仍由中心固定候选验证。无真实渠道或模型执行证据，完整业务来源与整Core原验收仍待核，类型或内存冒烟不代表这些验收已通过。
