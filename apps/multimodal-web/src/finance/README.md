# 客户财务贡献

[集中装配](contribution.ts)返回结算、权益和票据的原客户端路由，宿主加入既有 `ClientContribution.routes`。消费公共 `ClientAction`、操作存储、寿命与确认流程，不建立第二会话、HTTP客户端或页面外壳。

领域适配分别来自 `packages/multimodal-core/src/settlements/client.ts` 的 `createSettlementsClientPort(http)`、`src/benefits/client.ts` 的 `createBenefitsClientPort(http)`、`src/invoices/client.ts` 的 `createInvoicesClientPort(http, files)`。中心登记正式包窄出口后，通过同一已绑定公共请求端口实例化：

```ts
createMultimodalFinanceRoutes(
  { ...createSettlementsClientPort(http), ...createBenefitsClientPort(http) },
  createInvoicesClientPort(http, files),
);
```

企业、客户及业务引用只用于定位，原服务仍逐对象核权。费用入口参数为 `enterpriseId/customerId/businessKind/businessId`；账单及款项详情使用前两者加 `id`；权益使用前两者。订单详情提供已核范围的定位入口，不能让客户从URL自授权。账单保留原修订；转账从原账户列表选择；退款从原款项或原正向核销选择，提交只是退款草稿。开票从原当前费用额度选择，提交只进入审核。

付款集中在 `finance-payment-prepare` 和 `finance-payment-order`：前者从当前费用和已核账户准备本合同付款，参数为原业务定位加 `chargeId`、可选 `accountId`；后者用 `enterpriseId/customerId/id` 核对原总子单。确认带已查看的原修订和明细指纹，服务端逐合同重核成员/付款权及金额。显示“付款”“企业到账”“债务已登记清偿”三个事实，不把确认方案说成已付款。新client HTTP为 `customerPaymentOrder/prepareCustomerPaymentOrder/confirmCustomerPaymentOrder`，由中心登记同一客户准入及原收据路由；跨合同合并选择由原项目入口供给已获权合同，普通页面先支持逐企业办理。

当前宿主装配还须登记客户财务、权益、发票HTTP及独立的页面/动作/原收据准入，并接公共文件真实下载。`files.prepare` 不执行下载，执行不自动重试，原文件完成事实由服务端复核；原文件恢复未连接不能宣称实际下载链路完成。页面贡献不等于真实宿主、数据库或浏览器验收。
