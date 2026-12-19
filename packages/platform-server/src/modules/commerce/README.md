# SaaS 商业运营

本模块扩展原公共订阅、账号、邀请与支付运输。通用目录明确映射原 `STANDARD`，只对显式绑定目录版本的租户生效；已有 Rental `standard/pro`、标准年费及 PRO 正式销售门槛保持原规则。未识别目录或缺失依据不会回退到基础套餐放行。

## 当前源码入口

| 入口 | 负责的边界 |
| --- | --- |
| [公共合同](../../../../platform-contracts/src/commerce.ts) | 固定目录、预览、账单、付款、用量及原结果；金额是最小单位十进制字符串 |
| [纯政策](commerce-policy.ts) | USD 分、UTC 月度周年、一次 half-up 比例计算和明确的版本校验，不产生外部动作 |
| [目录服务](commerce-catalog.service.ts) | 经营者原身份下发布不可变版本；停用新办理不改历史合同 |
| [经营配置](commerce-config.service.ts) | 经营者专用 SMTP 和 Stripe 测试配置，凭据沿原 SecretBox 保存 |
| [开通服务](commerce-onboarding.service.ts) | 原请求及恢复凭证、真实邮件一次派发、验证与同事务租户/账号/试用建立 |
| [席位参加者](commerce-seats.ts) | 原 Tenant 锁内读取有效人类成员和邀请，直接创建/恢复/接受邀请共用 |
| [账单服务](commerce-billing.service.ts) | 固定预览、人工核款、原订阅应用及已到账待核处理 |
| [付款服务](commerce-payments.service.ts) | 付款/退款原键、派发标记、原查询、验签通知与终态核对 |
| [周期用量与服务占用](commerce-usage.ts) | 宿主静态来源与同一 Native 的额度检查、原事实去重和释放 |
| [经营事件](commerce-events.ts) | 原业务事实同Native交给现有automation账，期限扫描复用原scheduler |
| [原订阅](../subscription/subscription.service.ts) | 唯一期限、修订、排期和事件；商业付款确认通过原 Native 参加者落到这里 |

公共 API 已显式装配本服务组；可独立宿主沿下节装配。HTTP 及 OpenAPI 来自同一[路由合同](commerce-http-contract.ts)，[公共页面](../../../../platform-admin/src/features/commerce/index.ts)消费相同合同。类型和迁移通过不表示邮件、Stripe 或页面链已验证；经营事件通知还须由同根宿主装配正式事件参加者。

## 沙箱政策

`commerceSandboxPlans()` 仅返回待经营者明确发布的示例。导入代码不发布套餐、创建账号或启动试用。

经营者发布前按同一目录合同复核，并在浏览器按原经营身份保存完整非敏感候选。刷新不重发发布；`POST /platform/commerce-operator/plan-result` 只读取原编码/版本，不受列表分页或停止新办理影响，比较名称、价格与完整政策摘要。明确匹配才确认成功；同版本不同内容提示另选版本，`not_observed` 继续保留原候选，不证明未提交。跨标签的浏览器锁仅保护恢复记录，不能代替服务端不可变版本约束或当前经营权限；恢复记录不可用时暂停新发布。

- Starter：USD 10.00/月，3 个人类席位，服务身份配额 0。
- Team：USD 30.00/月，10 个人类席位，服务身份配额 2。
- 可选试用 14 天，UTC 月度周年、零自动宽限。1 月 31 日的锚点在短月夹到月末，下一长月恢复原日。
- 升级按原期间剩余毫秒计算正差额，以整数运算一次四舍五入到分；原付款及原订阅修订均成立后生效。取消/降级在期末生效；原付款 unknown 保留原套餐。
- 提前续期接原期末；开通及到期后续期的预览标出估算日期，原价与报价不改，实际期间按锁内付款确认或经营者明确处理的时点建立。为下期报价的款项在边界后才确认时，保留已到账待核，不补开过去的期间。账单详情同时读取原订阅事件中的已确认期间。
- 已确认下期显示原付款对应账单及原套餐版本。已付款下期不被新报价替换；可预览并明确登记在该期结束后取消，保留已付款的整个期间。取消不退款，原账不清楚时暂停调整。
- 退款 v1 只返款，不自动收回权益；权益变更走明确套餐调整，不能从回调猜测停用。
- 币种金额、用量、Core 软件许可、成员权限和 AI 预算分开。商业账单不是法定税务发票。

部署者须在经营配置中接入自己的 Stripe 测试账户及 Webhook 签名密钥。验收时显式发布独立的 USD 0.50 目录版本，完成付款和原路全额退款，并预先设置总付款限额。账户与回调接入步骤见下文，生产收费启用仍须另行取得经营政策与账号授权。

## 原结果与席位

开通请求使用稳定操作键和客户端随机 32 字节恢复凭证；数据库保存恢复/验证凭证摘要，并用原 SecretBox 加密尚待派发的验证凭证，以便明确继续尚未派发的原请求。完成后清除验证密文。验证邮件不携带密码，验证本身不登录或授予权限；完成向导须同时出示原恢复凭证和邮件验证凭证。账号、租户、原试用和首次租户管理角色在同一原事务建立；已完成申请只返回原登录指引，不再次建号或返回临时密码。SMTP 提交失应答保留 unknown，不因再次读取申请而重派邮件。

人类席位按原租户有效 `User` 去重，含租户管理员、排除 SaaS 经营者。客户身份不在该人类成员表中。待接受有效邀请预留一席，同邮箱已有原账号不重复预留。接受邀请转成同一实际占用；停用释放、恢复重核，超额保留历史成员和原结果。服务身份只使用显式来源的独立配额，不从角色名或账号字段推断。

数据在公共前进迁移中追加；旧订阅绑定字段为空，不能静默迁移。已绑定租户通过商业运营入口办理，旧年费写路径明确拒绝重复修改。历史SQL、价格政策、账单和付款原结果不覆盖。

## 同根显式装配

从 `@rental-os/platform-server` 使用原 `PlatformServerModule.register`，传入同一数据库及原身份依赖，并显式设置：

```ts
commerce: {
  allowSelfService: false,
  allowLocalHttp: false,
  events: false,
  serviceIdentityAuthorities: [serviceIdentityAuthority],
  usageAuthorities: [storageUsageAuthority]
}
```

不需要的来源不传。`membership.invitations` 已由公共模块静态登记，不重复添加。自助开通还要求经营者配置中 `selfService=true`；公共宿主另以 `PLATFORM_COMMERCE_SELF_SERVICE=true` 明确允许。SMTP 与 Stripe 测试配置均由经营者通过 `/api/platform/commerce-operator/config` 保存，凭据只进入原 SecretBox，返回只含脱敏状态。生产环境不接受本地 HTTP 回跳。

配置更新带 `expectedVersion`。省略 `smtp`/`stripeTest` 保留原配置，传新对象明确替换，传 `null` 明确停用；自助开通开启时必须仍有经营邮箱。旧不可变配置保留给原付款/退款查询，不能在回调或恢复时换另一套凭据。公开开通状态给出原密码策略的最小长度；设置密码时在与安全基线保存相同的 platform Tenant 父锁内、任何账号写入前重读原政策。锁外预检和密码散列不能代替锁内当前校验；政策变严时拒绝建号并保留原申请。已完成申请仍只恢复原结果，浏览器校验不替代服务端。

创建申请的编码/目录/入口拒绝只有在同一父锁内确认原键不存在、未尝试创建且该只读事务正常结束后，才返回 `commerce_onboarding_not_created` 及本次 `operationKey`。页面只据该明确响应释放仍匹配的本次待建引用，保留表单供纠错。已有原申请、普通4xx、单纯读取404、网络/5xx或提交未知均不具有此语义，必须保留原恢复凭证；不能用“重新申请”按钮推断未提交。

模块导出同一 `PLATFORM_COMMERCE` token。消费模块 `imports: [platform]` 后注入 `PlatformCommerceRuntime`，使用 `runtime.usage`；不能另建 Client、重新实例化占用服务或从请求登记来源。`@rental-os/platform-server/commerce` 提供这些窄类型与 token。

### 服务身份同事务参加者

宿主静态提供 `CommerceServiceIdentityAuthority { source, confirm(transaction, input) }`。`source` 为稳定受控命名空间；`input={tenantId, subjectId, active}` 中的 `subjectId` 是服务身份原稳定 ID。`confirm` 必须用传入的原 Native 读取身份原对象与当前操作依据，不能恒真、回根查询或使用客户端声明；停用/删除须验证原身份及本次明确动作。

创建、恢复或启用在原 Tenant 父锁内写入身份，再于同一事务提交前调用：

```ts
await runtime.usage.serviceIdentity(originalTransaction, {
  tenantId, source: "external-integrations", subjectId, active: true
});
```

停用用 `active:false` 释放。删除先在同一事务停用并释放，再删除来源对象；不要先删对象导致 `confirm` 缺少原依据。原事务顺序为 Tenant → 服务身份 → 占用；拒绝或异常须整体回滚原身份修改。重复同状态不更换 `acquiredAt`。占用行保留为原释放记录，不因删除主体清空历史，也不换来源或重用主体 ID 规避额度。

原商业套餐已绑定时，新增/恢复使用当前版本的独立 `serviceIdentities` 限额和原有效期限；超额保留既有占用，仅拒绝新增。降级直接显示真实超额，后续释放不要求有效付费期。旧未绑定租户返回 `managed:false` 并记录真实占用，它不代表已授商业配额或服务权限；旧宿主仍须由自身正式政策决定是否允许创建。套餐/配额变化不直接写占用行，原服务身份授权和凭据仍由来源负责。

### 版本化周期用量

`CommerceUsageAuthority` 固定 `meterCode/unit/kind`，提供同 Native 的 `confirm` 与完整 `observe`。缺来源或完整观察返回不可用，不能用没有计量行推导零。`record` 在原业务已写入但未提交时调用；超额一同回滚，出站动作只能在业务提交后按自己的可靠交接执行。`membership.invitations` 从真实邀请表按 `createdAt` 计已持久请求，撤销、过期、SMTP unknown 不减去已经发生的请求；这与即时人类席位预留是两个口径。

原周期锚点、首次记录套餐、每笔所用版本和当前限额版本分别保存。登记 `periodObservation: "raw_occurrences"` 的周期来源（如 `membership.invitations`）只观察发生在该 UTC 周期内的原始总量；商业账叠加记入该周期的原分录，读页和额度检查共用该结果。既有自带调整的来源继续返回完整用量；即时占用直接观察原系统的当前占用。

经营详情和套餐影响预览在同一事务内使用同一个观察时点核对期限、有效邀请和用量。创建账单仍以当前观察核对已冻结的报价，原写入端按现行规则重新核验期限与权限。

迟到/修正有稳定来源；修正须提供原来源、预期旧数量和原因，不能重复减记或回写已结周期。已结周期的迟到原事实及正修正记入当前周期；跨期负修正保留调整原账，不为当前周期增加可用额度。未提供完整来源的套餐用量在页面/API保持 `unavailable`，不视作无限可用。

## 原操作与恢复调用

所有路径基于宿主 `/api`，请求/响应以本次同源 OpenAPI 为准。租户读使用原 `rental-os:subscription:view`，管理使用 `rental-os:subscription:manage`；经营者使用 SaaS 原 `system:tenant:manage`。受限期限不取消原账查询；撤权和跨租户仍拒绝。

1. 经营者显式发布不可变套餐：`POST /platform/commerce-operator/plans`。既有 `planCode+version` 不能换价格或权益；停止新办理使用原版本的 `retire`。
2. 自助入口先 `POST /public/commerce/start`，保存原键及恢复凭证；邮件验证后 `finish` 使用同一原请求。中断用 `read` 查询；只有原 `queued` 才能明确 `dispatch-original`，`unknown` 不重发。
3. 租户 `POST /platform/commerce/preview`，明确确认后将原预览与稳定键传给 `/invoices`。重复/失应答使用 `/invoice-result`，不另建账单或重新计算旧价格。
4. 人工核款由经营者调用目标租户账单的 `/manual`，核币种、金额和唯一原外部凭据；Stripe 测试调用账单的 `/stripe`，页面跳转不确认付款。
5. 原付款 `prepared` 可由原发起人显式 `/dispatch` 或 `/cancel-prepared`；`dispatching/unknown` 仅 `/query` 官方原对象。经营者可在目标租户的 `/payment-result` 按原操作键核对人工付款结果。原渠道已到账而权限、期限或版本变化时为 `paid_pending_review`，经营者通过新预览 `/resolve` 或原账全退后关闭，原报价与付款不会被覆盖。
6. 退款从原付款发起独立稳定操作。人工退款显式核原凭据；Stripe 退款只查询原对象，unknown仍占退款额度。`refund-result` 保留同键恢复。退款政策 v1 不自动停用原订阅，订阅变更需另行明确处理。

Stripe webhook 使用原始报文字节验签，固定经营配置和原付款/退款对象；重复通知去重，乱序只触发原查询。首次恢复未知结果也须核对正式渠道查询返回的对象与验签事件一致。同一已绑定渠道对象的旧处理中观察晚到时保留已记录终态，冲突终态或对象不符仍要求原账核对。备份恢复须先停邮件/付款派发与 webhook，核恢复点之后的已知外部结果；旧 `dispatching/unknown` 不得重建操作，不能仅因库快照中缺行就断言未支付。

### 用 Stripe CLI 验收官方测试付款和全额退款

1. 在经营者的 Stripe 测试账户下运行 `stripe listen --print-secret`，取得本地监听器的签名密钥。在 Zelo 后台「经营配置」选择替换 Stripe TEST，填入同一测试账户的 API 密钥及该签名密钥。API 密钥支持 `sk_test_`、`rk_test_` 和 Stripe CLI 免注册沙箱的 `rkcs_test_`。将密钥留在受控终端和配置表单内。保存后，复制页面显示的回调地址。地址末段为这次保存生成的配置 ID，也可从 `GET /api/platform/commerce-operator/config` 读取 `id`。
2. 在能访问该宿主的终端，用同一 CLI 账户启动转发。把下例中的地址换成该配置对应的实际 API 地址，并核对监听器显示的签名密钥与已保存值一致。任何经营配置更新都会生成新 ID，办理新交易前须核对转发目标。已在途交易按原配置 ID 查账。

   ```sh
   stripe listen --events checkout.session.completed,checkout.session.expired,refund.created,refund.updated,refund.failed --forward-to "http://127.0.0.1:<端口>/api/public/commerce/stripe/<配置ID>"
   ```

3. 在独占验收环境显式发布独立目录版本，价格填 `{"currency":"USD","minorUnit":2,"amountMinor":"50"}`。由测试租户预览并创建应付 **USD 0.50** 的账单，核对原账金额后从账单发起一次 Stripe 测试付款，在 Checkout 使用官方测试卡。回到原账单核对付款状态 `succeeded` 和金额。若应答中断，用付款原键读 `/payment-result`，必要时调用该付款的 `/query`。本次验收总付款上限为 USD 1.00。[Stripe 官方测试卡](https://docs.stripe.com/testing#cards)
4. 经营者从这笔成功付款发起全额 USD 0.50 退款，保留独立退款操作键。按原键读目标租户的 `/refund-result`，必要时调用原退款的 `/query`。以原付款与退款均为 `succeeded`、原账单已退金额为 50 美分、原订阅权益符合该版本退款政策为核对结果。

## 经营事件与通知

独立宿主明确设置 `commerce.events:true`，在同一应用根把 `runtime.events.participants()` 交给 `createPlatformAutomation({ …, platform })`，随后只连接一次 `runtime.events.attach(automation.handoff)`。两侧使用原数据库、Auth、订阅与生命周期；未选事件时不要求automation，选装后缺handoff会明确拒绝，避免静默漏记。公共API根已使用这组装配，不创建第二事件或执行台账。

来源为 `commerce`，实现版本 `1.0.0`，事件版本均为 `1`：`commerce.onboarding.completed`、`commerce.invoice.created`、`commerce.payment.confirmed`、`commerce.refund.confirmed`、`commerce.subscription.changed`、`commerce.term.expiring`、`commerce.term.expired`。原操作ID决定稳定事件ID，字段仅有目录版本、原最小单位金额/币种和期间截止，缺失明确为null；没有邮箱、密码、付款凭据或供应商正文。原权限前后重读和同事务事实比对均成立才释放字段。

业务提交把事件和当时已发布规则引用一起登记；重复不补订阅。业务/交接失败整体回滚；业务已提交后的通知失败不改付款、退款或权益，不再次开通。通知由租户有原自动化管理及订阅读权的成员明确建立、预览和发布 `platform_event` 规则，发布者本人为委托人；默认不自动创建规则、启worker或借SaaS身份代租户。

到期提醒使用当前原分段截止前3天，到期事件使用原截止时点。原scheduler每轮观察有限候选，停机恢复只补7天窗口内的原事实，时间不改为“现在”；原事件去重。worker默认关闭，可在原自动化页显式推进本人租户一轮。当前权限、租户状态或字段变化时停止新通知，unknown只按原通知键核对。

独立宿主有Webhook/协作等下游时，须同时保留原 `outbound`、`eventRetention` 和需要的 `executionRetention` 参加者；停用派发不卸载引用保留检查。备份包含商业原账、automation/AsyncJob/通知/OperationLog及下游引用，一致恢复后先保持worker关闭并按原结果核对。

## 数据与候选兼容

历史公共数据 `0.1.12` 追加 `20261129020000_public_commerce`，不修改前16份 SQL；原订阅只增加可空目录绑定与期末取消标记。AI 数据 `0.2.10`、SDK `0.2.11`、MCP `0.1.5` 兼容本数据候选并拒绝 `0.1.13`；历史包的前置范围与原 SQL 保持。此处均为源码候选，不是已发布 Tag/Release。

升级先备份并按正式前进迁移部署；旧应用不可在未知新结构上直接回退。不删除新表或手改原迁移账模拟回退，恢复沿受控备份/版本核对入口。部署后按本环境逐项核对迁移、登录、经营页面、邮箱验证及支付回调，保存对应固定源码和原操作结果。

以下为 [06e14c8f 固定源码的历史验收](https://github.com/JinPen-G/Zelo/commit/06e14c8f14ff68fe486652f7a7a1ed91b268adb0)。原 MySQL 8.4 已归档；本段保留原测试环境和结果，不作为 PostgreSQL 17 验收。2026-12-02 从该固定源码制备的公开包已在独占 MySQL 8.4 环境完成官方 Stripe CLI 免注册测试沙箱验收。正式配置、API 与 Checkout 办理一笔 USD 0.50 付款和等额原路退款，两者原查询均为 `succeeded`，本地保持一笔付款、一笔退款及三份已处理的验签事件收据，原对象关联一致。账单显示已生效、已退 50 美分；退款前后的订阅、权益和修订完全一致，符合该版本只返款政策。自助开通与原申请恢复、STARTTLS 邮件、人工核款及退款、席位并发和排期页面已在该独占验收环境取得证据。新部署仍须核对自己的账户、回调和原账。
