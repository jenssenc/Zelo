# 货主消息与客服贡献

本目录给 MM12/MM20 提供本人收件箱、业务事件订阅和咨询／投诉／建议入口。所有写入调用原 [MultimodalCommunicationService](../service.ts)；没有新消息、客服、订阅、操作表，也不创建执行器或外部发送器。本文是源码接点说明，不替代原需求、任务和验收。

## 入口与原存储

- [service.ts](service.ts) 的 `MultimodalCustomerCommunicationService(original, execution, sources)` 是客户门面。`original` 必须是同一个 Core 的 communications 实例，`execution` 必须是原 `createPostgresMultimodalExecution` 参加者。原服务已有 client `targetAudience`；门面另外拒绝非 client 和不一致的 tenant/user。
- 建议详情通过 `sources.suggestionRewardsIn(context, target)` 调用根已有的 [`customerSuggestionRewards.getIn`](../../benefits/customer-rewards/service.ts)。传入原 `context.store/access`，与当前建议核对和最后复权共用同一 Native。返回当前建议、原实发券与积分批次、原规则版本、到期及撤回状态；普通投诉不调用奖励读口。
- [http.ts](http.ts) 提供 `MULTIMODAL_CUSTOMER_COMMUNICATION_HTTP` 和 `createCustomerCommunicationHttpHandlers`，供原 Guard/Nest/OpenAPI 装配。`principal` 取原认证会话，不接受请求体传受众、用户或租户。
- `changeMessages` / `subscribe` / `createSupport` / `respond` 直接委托原服务；仍写 [postgres.ts](../postgres.ts) 的原个人收件状态、原订阅、原客服及共享事件，结果进入唯一 `multimodal_operations.communications_result`。本片不需要 SQL 或迁移。
- `receipt(principal, operationId, kind)` 只读原 communications 操作仓储，使用 `purpose: original_receipt`、`targetAudience: client` 和原 `assertReceipt`。不存在、其他领域或未得到确证的结果保持 unavailable，浏览器按 unknown 处理，不换号重做。

## 当前客户关系与对象来源

[sources.ts](sources.ts) 的 `createCustomerCommunicationSources(orders, organizationsIn?, statements?)` 消费原订单服务 `page/get(..., "customer")` 和原本人账务服务，只返回当前本人订单／服务／对账单的最小选择信息；原客服写入事务仍通过 [createOrderCommunicationSources](../../order-communications.ts) 及原账务参加者重新核原对象及客户关系。

`customerSupportOrganizationsIn(repository, context)` 消费同一事务 `store.customerProfile.customerBookCandidates(userId, "client", false)` 已有候选查询。它只读原 MM02 `multimodal_parties` / `multimodal_customer_members`，不读地址、不创建地址簿、不要求地址维护权限。门面随后从 `store.find`、`directory.party/customerMembers` 逐项复权，再筛选和分页；候选或企业ID本身不授权。

中心可在已有完整 repository 边界提供以下绑定（`MultimodalRepository` 是原中心已声明的真实接口）：

```ts
const sources = {
  ...createCustomerCommunicationSources(core.orders, context =>
    customerSupportOrganizationsIn((context.store as MultimodalRepository).customerProfile, context), core.settlements.customer),
  suggestionRewardsIn: (context: CommunicationContext, target: CustomerSuggestionRewardScope) =>
    core.customerSuggestionRewards.getIn(context.principal, context.store as MultimodalRepository,
      context.access as MultimodalAccess, target)
};
const customerCommunications = new MultimodalCustomerCommunicationService(core.communications, execution, sources);
```

上述绑定必须沿原 repository 的同一 Native 事务；不能为候选另接数据库。未提供对象选择源时，选择页明确 `not_connected`；平台使用问题仍能提交。订单查询的授权、筛选和总数继续归原 orders；本门面不把未经原服务复权的行当候选，也不把原服务失败变成空成功。

`rewardStatus` 表达本次奖励读取结果，`available` 必须附带 `suggestionRewards`，并与原工单的 id、本人、企业、客户、修订及审核时间一致。已核同一企业原账为空时仍为 `available`，页面明确没有该企业的实发记录；原资产缺失保留 `complete=false`。缺企业客户关系或原奖励读取被拒绝时为 `unavailable`，未绑定参加者时为 `not_connected`，非建议为 `not_applicable`。这些状态保留旧 `not_connected` 响应兼容，采纳状态与实发状态分别来自原工单与权益账。

工单创建只允许明确的平台、当前客户或原业务引用；不存在裸企业代办入口。原 `createSupport` 每次校验客户成员和业务对象，原 `actSupport(..., true)` 只接 `reply/close/reopen`、共享可见性与原版本。撤权后，详情、追加和原操作回读均继续经过原对象权威。

## 普通 Client 消费

[client.ts](client.ts) 的 `createCustomerCommunicationClientRoutes(http)` 返回公共 `ClientRoute[]`，供既有 CustomerWebsite 使用。页面和动作分布于 [client-inbox.ts](client-inbox.ts)、[client-support.ts](client-support.ts)；[client-common.ts](client-common.ts) 只适配公共操作合同，不保存第二份会话、业务缓存或表单正文。

[官网独立贡献](../../../../../apps/multimodal-web/src/messages/customer.ts) 导出 `createCustomerMessagesConsumer(routes, session)`，返回 `{ contribution, access }`。它接收正式 Client 路由，校验同一会话的 tenant/user/audience、session/authorization revision、workspace/location。没有深引源码或伪造未发布的包声明。

普通流程包括：

- 本人收件箱／未读／归档查询、分类及关键词筛选、详情；已读／未读／归档／恢复／个人清空由明确人工确认提交。通知撤回或到期不再展示有效正文。站内记录不标记短信、邮件或 App 已送达。
- 本人原站内业务事件订阅。尚未覆盖的业务主题遵循原默认接收规则；新闻分类和周期报告继续由 [publishing/client.ts](../publishing/client.ts) 维护。本片不再造一份 news 或 report 订阅。
- 咨询／投诉／建议选择平台、客户组织或原订单／服务，填写问题与可选联系方式；创建成功回原工单号。详情显示原描述、共享历史、真实处理结论、电话回访及建议采纳状态。
- 追加回复、确认处理结果后关闭、提出异议重开沿原工单号。严重投诉最新回访未接通时不提供关闭入口，原服务再次判定。无客户应答不自动确认；退款、开票、奖励不由这些动作执行。
- 准备时比对页面 `actionBasis` 和当前版本。原操作引用先交公共操作存储；一次派发后失应答只回读原号。原收据校验 tenant、client audience、operation、领域、动作和目标；不将未知写入显示为成功。

## 中心装配边界

1. 根 service/postgres 执行装配：实例化门面、装入原 orders 源与同事务组织候选。无需修改原通讯结果结构或新增业务账。
2. [http.ts](http.ts) 的 14 个显式 endpoint 纳入原 http/nest/OpenAPI；GET 详情与 POST 状态的路径由 HTTP method 区分，静态 `inbox/state` 须按原路由规范登记。权限全部沿已有 `messages:read/manage`、`support:read/create`，无新增管理权限。
3. 正式包出口 `@rental-os/multimodal-core/client-communications` → `dist/communications/customer/client`，typesVersions 和浏览器构建映射由中心一起登记。服务器出口从本目录 [index.ts](index.ts) 引入。中心统一登记包、typesVersions及浏览器构建映射。
4. [customer-center.ts](../../customer-center.ts) 的 `isMultimodalCustomerPath` 加入这些固定路径；[application.tsx](../../../../../apps/multimodal-web/src/application.tsx) 合并 contribution.routes，[access.ts](../../../../../apps/multimodal-web/src/access.ts) 委托 access。根 messages/index.ts 保持中心所有。原 `transport-order` 详情是消息业务链接的实际消费者。

## 未接与未验边界

- `attachmentsStatus` 来自原客服的附件权威。官网已消费原 `support_case` 场景：先生成工单，再上传并在追加说明时绑定原文件；共享历史只返回该工单获权文件。未注入附件参加者仍为 `not_connected`，真实文件存储／传输待联调。
- `CommunicationSource` 已保留 `statement` 分支。本人账单选择、提交、详情及关闭继续复用原账务读权；详情导航只携准确企业、客户和账单定位，不把同合同费用或退款推断为本次处理结果。逐行异议仍沿原账单办理。
- 当前客户详情有“已分配／待明确处理人／转交待接手”，不输出内部人员ID。待接手期间明确原受理方继续跟进；关闭动作采用原服务的当前结论、回访及关联账单/退款门槛。处理人对客姓名／渠道尚无正式投影；若需显示姓名，应由原客服人员来源提供窄投影。
- 建议奖励直接复用原 [`customerSuggestionRewardItems`](../../benefits/customer-rewards/client.ts)，展示奖励承担企业、原券／积分、历史规则、已使用与待追回结果，并保留已登记的奖励详情导航。缺同 Native 参加者保持 `not_connected`；缺原客户关系或当前奖励读取失败明确不可核，不能按采纳状态填实发或按缺失资产补零。根须注入同一现有实例，真实 SQL／HTTP／页面仍需核收。
- 现行公共 [Shell.tsx](../../../../platform-client-web/src/Shell.tsx) 仅在原动作的已记录收据确认后清空输入并折叠表单；准备失败、拒绝和失应答保留原输入及操作号。关闭、成功或页面／身份变化使旧字段回调失效。该公共实现由中心维护，本目录不另建表单或操作缓存。
- 未启动页面／服务，未调用真实 HTTP／DB／短信或其他外部业务，未执行迁移。类型检查和短内存冒烟只证明本片源码及所核原服务行为，不证明真实宿主接线、页面、数据库事务或 MM20／整 Core 验收。

## 定向验证入口

复用已有 `scripts/check-selected-prisma-types.cjs` 的内存源码检查：服务端选本目录 `index.ts` 与 `packages/multimodal-core/tsconfig.json`；浏览器选本目录 `client.ts`、官网贡献及原声明文件，使用 `apps/multimodal-web/tsconfig.json`。依赖目录只读指向已受管的 `node_modules`；不生成 shared client 或 dist。

原服务的必要内存冒烟覆盖：重复回复只存一次、内部答复不投影、撤销客户成员后详情及原收据拒绝、失应答仅一次 POST 后查原操作、清空后仍能恢复原状态操作、业务订阅沿原行保存。它不创建临时脚本或数据文件，不证明真实投递或数据库事务提交。
