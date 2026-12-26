# 客户财务贡献

[账单反馈和申请开票](amount-fields.tsx)按当前账单行或已选费用逐项录入。只在原企业、客户和费用顺序可核对时提交，单笔与合票沿用原价税输入格式。争议额度要求明确金额时，须填写该行三项金额。付款只在原方案提供确认依据时可确认，到账、核销和退款沿原款项回查。

[集中装配](contribution.ts)返回结算、权益和票据的原客户端路由，宿主加入既有 `ClientContribution.routes`。消费公共 `ClientAction`、操作存储、寿命与确认流程，不建立第二会话、HTTP客户端或页面外壳。

领域适配分别来自 `packages/multimodal-core/src/settlements/client.ts` 的 `createSettlementsClientPort(http)`、`src/benefits/client.ts` 的 `createBenefitsClientPort(http)`、`src/invoices/client.ts` 的 `createInvoicesClientPort(http, files)`。中心登记正式包窄出口后，通过同一已绑定公共请求端口实例化：

```ts
createMultimodalFinanceRoutes(
  { ...createSettlementsClientPort(http), ...createBenefitsClientPort(http) },
  createInvoicesClientPort(http, files),
);
```

原`createBenefitsClientPort`还提供`pointsLedger`、`suggestionRewards`及保留原领取／兑换材料的`benefitsWithLedger`。集中装配在这些读取器可用时登记[积分流水](points-ledger.ts)和[建议奖励](suggestion-rewards.ts)，仅在流水页同时登记时替换原权益页以加入入口；旧调用方继续使用原页。官网页面与原ClientAccessPort沿同一贡献获取load和空动作集合，不能把只读奖励页解释为发奖权。原客服可从已获权建议使用同一`client-benefits`出口的`suggestionRewardDestination`定位，不能从任意输入拼造奖励授权。

两条读取依赖原[本人权益子域](../../../../packages/multimodal-core/src/benefits/customer-reads/module.ts)的客户GET及同Native成员／建议业务复权，使用既有`benefits:self`准入和公共请求／ClientLifetime。根HTTP／Guard及正式包由中心固定，未接通时保留原拒绝；本贡献不建立第二身份、操作收据或积分余额。

企业、客户及业务引用只用于定位，原服务仍逐对象核权。费用入口参数为 `enterpriseId/customerId/businessKind/businessId`；账单及款项详情使用前两者加 `id`；权益使用前两者。订单详情提供已核范围的定位入口，不能让客户从URL自授权。账单保留原修订；转账从原账户列表选择；退款从原款项或原正向核销选择，提交只是退款草稿。开票从原当前费用额度选择，提交只进入审核。

付款集中在 `finance-payment-prepare` 和 `finance-payment-order`：前者从当前费用和已核账户准备本合同付款，参数为原业务定位加 `chargeId`、可选 `accountId`；后者用 `enterpriseId/customerId/id` 核对原总子单。确认带已查看的原修订和明细指纹，服务端逐合同重核成员/付款权及金额。显示“付款”“企业到账”“债务已登记清偿”三个事实，不把确认方案说成已付款。新client HTTP为 `customerPaymentOrder/prepareCustomerPaymentOrder/confirmCustomerPaymentOrder`，由中心登记同一客户准入及原收据路由；跨合同合并选择由原项目入口供给已获权合同，普通页面先支持逐企业办理。

当前宿主装配还须登记客户财务、权益、发票HTTP及独立的页面/动作/原收据准入，并接公共文件真实下载。`files.prepare` 不执行下载，执行不自动重试，原文件完成事实由服务端复核；原文件恢复未连接不能宣称实际下载链路完成。页面贡献不等于真实宿主、数据库或浏览器验收。

客户账单保留原异议说明；本方确认恢复须有当次客户成员确认事实。转账、退款草稿、账单确认／异议和付款方案／确认分别核对原收据的当次状态，不能用付款准备稿声称已确认。新转账和付款准备定位保存原业务kind/id，旧定位仍仅用于读取原操作，不会据此重发。历史收据同时复核当前对象与当次保存的业务／客户范围，后来的改绑不开放已撤权原业务；原版本及来源时间不变。

新账单保存各费用的原业务、名称、修订、来源时间及当时价税快照；提交和双方确认会核对这些来源，变化后须刷新草稿或关联替代账单。来源快照写入原账单JSON和原收据，无新表或迁移。前后台均读取保存时的费用依据，历史账单未保存的版本／时间保持null；当前收付余额另列，不覆盖当时归集金额。

## 原开票申请的退回、修订与撤回

首次申请页`finance-invoice-submit`支持填写所选原费用的本次未税额、税额与含税额，并列显示原价税余额、对账争议冻结含税额和本次新增蓝票含税上限。争议使上限低于原余额时，三项均须明确填写；其他情况各项留空沿所见原金额。缺争议来源时明确未核实，不提供新的申请依据；上限负值原样保留。与原修订页共用十进制输入规范，不在客户端计算税额、放大额度或改费用ID。当前成员、原业务、价税平衡和逐行争议仍由原`InvoiceCustomerService.submit`及其同Native参加者复核；该申请不是已开票。确认前只准备原命令，失应答继续按同一原操作号读取，不自动重发。中心已将`InvoiceQuotaReadSources.disputeExposureIn`绑定原逐行对账读取参加者，并作为原票据服务第五构造参数提供；读取源与写入changes门槛均已实际装配；运行环境及页面验收仍另行核定。

`finance-invoice-request`集中显示原申请依据、退回／办理说明和原行快照，并消费`createInvoicesClientPort`提供的`prepareRevision/prepareRequestSubmit/prepareWithdrawal/readRequestReceipt`。选择原费用行后仅修改实际输入的价税字段，留空沿所见原值；客户端不重算税额或额度。修订仍保存同一申请ID，成为草稿后再提交；原收据保留原版本和当次结果。

中心须并入[两个HTTP贡献](../../../../packages/multimodal-core/src/invoices/customer-maintenance-http.ts)：`reviseCustomerInvoiceRequest`调用`service.invoices.customer.reviseRequest(principal,enterpriseId,customerId,recordId,body)`，`decideCustomerInvoiceRequest`调用`customer.decideRequest`同签名。两者用原`invoices:self`、client受众和当前客户财务成员；后者只允许submit/withdraw，禁止把approve、外发或失败确认映射给客户。根HTTP、Nest、准入白名单与正式包由中心统一接线。

修订与撤回复用原`requests.saveIn/decideIn`、唯一invoice_result及同事务审计；无新表或迁移。已外发、unknown或已关联真实票据不能据此释放额度。历史收据回读同时核当前申请和当次保存的原业务范围，不能借后来修订的费用行绕开撤权。客户原收据的`chargeIds`来自当次申请行，用来核恢复目标；不从当前配置补历史金额。
