# 企业商户与底座支付参加者

[入口](index.ts)提供 MM14 单企业、单原子单的商户管理、原支付运输映射、已验结果持久化和原号恢复参加者。[后台贡献](../../../admin/integrations/payments/README.md)提供普通管理页。此模块不拥有债务、金额、待付占额、资金到账、退款、分配或财务操作账；这些仍由[原付款服务](../../settlements/payment-orders/service.ts)及[财务账](../../settlements/README.md)决定。

当前是可接线的源码切片，**没有接通生产支付**。中心已接原事务仓储、真实人工商户核验来源、四项权限、18个普通HTTP及后台贡献，正式迁移见 [031](../../../migrations/031-payment-merchant-management.sql)。原付款结果同事务入口、作业、回调和安全发送围栏仍待接。特别是当前公开底座没有安全发送配置版本围栏，新收款就绪必须返回 `not_connected`。普通人工账务路径仍沿原财务入口。

## 源码入口与消费者

| 文件 | 职责与直接消费者 |
| --- | --- |
| [contracts.ts](contracts.ts) | 严格输入/输出、四个权限及商户/证据/原号引用；HTTP与后台同源消费 |
| [ports.ts](ports.ts) | 同Native仓储、原权威及具名未接合同；中心装配消费 |
| [configuration.ts](configuration.ts) | 原配置公开版本、私有CAS核对；服务、付款来源、已验入站消费 |
| [service.ts](service.ts) | 企业草稿、核验启停、实际就绪、原号读取、查询任务申请和原收据 |
| [sources.ts](sources.ts) | 供给原 `PaymentOrderSources.integrationBinding/merchant/channel/result`；从原付款仓储定位原号 |
| [transport.ts](transport.ts) | 支付宝预创建/查单、微信Native创建/查单及两者回调映射；仅原作业/回调消费 |
| [observations.ts](observations.ts) | 已验入站去重、差异隔离、原付款结果及唯一operations保存复核 |
| [dispatch.ts](dispatch.ts) | 原start收据后同事务交接、原Automation创建/查询动作，unknown只查原号 |
| [callbacks.ts](callbacks.ts) | 公共限流、验签、跨候选唯一原号定位、commit后技术应答 |
| [participants.ts](participants.ts) | 原配置停用/身份变更的业务依赖参加者，不替换其他Core参加者 |
| [mysql.ts](mysql.ts) | 原Native中的商户归属/版本、入站证据、唯一operations管理投影 |
| [http.ts](http.ts) | 八条operator路由和两个独立公开回调的固定定义 |
| [rules.ts](rules.ts) | 原号、绑定身份、摘要与错误边界 |
| [正式迁移031](../../../migrations/031-payment-merchant-management.sql) | 六表及唯一operations两类结果，完整保留原主体/版本/FK和收据互斥约束 |

## 中心构造与同事务接法

1. `new MysqlPaymentIntegrationRepository(native, tenantId, writable, { enterprise, audit })`。`enterprise/audit` 使用原企业仓储及平台审计，同一个Native；写入时商户绑定行锁、唯一商户归属行和版本一起提交。`PaymentIntegrationContext.store` 同时传原 `find/members/directory/settlements/receipt` 与新增 `paymentIntegrations`，不新开数据库事务。
2. `new PaymentConfigurations(tenantIntegrationService, { transaction(native) })`。`transaction`只映射原底座 `TenantIntegrationTransaction`。公开配置版本取原 `updatedAt.toISOString()`；完整私有CAS只在内存中交原 `assertEnabledInTransaction`，不写Core JSON或日志。
3. `new MultimodalPaymentIntegrationService(execution, configurations, sources, clock?, dispatchFence?)`。`execution.run(request, work)` 必须沿 `createMysqlMultimodalExecution` 的原 Guard/ALS、tenant/workspace/location/dataScope/audience和Native。不能以派发任务拥有者替代当前财务身份。政府只读，不允许经营写入。
4. `createPaymentOrderIntegrationSources(service, { contextIn(store, access) })`返回四个实际来源，与[中心既有来源](../../finance-payment-sources.ts)组合；保留原合同、付款人确认、订单授权、分配及回退来源。`contextIn`从同一execution闭包取Native，不cast客户端对象、不在来源内运行HTTP。
5. `createPaymentIntegrationHttpHandlers(service)` 与 `MULTIMODAL_PAYMENT_INTEGRATIONS_HTTP`交原HTTP/Nest/OpenAPI注册。`PAYMENT_INTEGRATION_PERMISSIONS`还须进入原权限合同和清单；本目录不自授权限。原 `/operations/:operationId` 解码增加 `decodePaymentIntegrationReceipt`，复权后调用 `service.original`，公开形状为 `PaymentIntegrationReceiptLookup`。

管理字段只保存配置引用、应用/商户ID、已核账户引用和核验快照。原完整账号只在财务服务取得原 `PaymentMerchant` 时使用；后台目录仅返回尾号，没有密钥表单。商户归属按 `(tenant, provider, merchantId)` 唯一核定，停用不解除归属。登记后的企业、账号、商户、应用和配置身份不可覆盖，变更另建绑定，原号仍指历史版本。

`sources.verifiedMerchantIn(context, binding)`须返回当前真实签约核验事实 `VerifiedMerchantIdentity`：包含企业法律名称/信用代码、自有账户完整身份及版本、实际商户/应用、配置ID/版本、核验原引用/版本/人/时间和签约单次上限。服务将其逐项与原企业及已核CNY账户比较。**原配置存在、账号名称相似、草稿中的依据字符串都不能代替该事实。** 当前底座租户配置没有企业法律主体/银行商户签约模型，此来源是中心必须接入的准确业务依赖，不能填恒真adapter。

历史支付另接 `sources.originalMerchantIdentityIn(context, binding, original)`：直接使用[商户核验](../merchant-verification/payments.ts)的 `createOriginalMerchantIdentityReader({ contextIn })`，`contextIn`须使用支付调用的同一Native与tenant。此来源逐持久原单、原子单、原派发操作、原绑定版本和不可覆盖核验证据回读，核当前法律主体及原账户身份。原账号已核后停用、修订号增加或核验资格换版，不阻断已派发原支付观察；仍不允许改号、换法律主体或换商户。该接点可缺省以便分阶段装配，但观察时明确拒绝，绝不回退到 `verifiedMerchantIn`。新增收款继续只用当前资格。

`sources.assertCallbackRouteIn(context, binding, settings)`须核配置 `notifyUrl`确为本Core已注册固定回调；不能把Rental回调或用户任意地址视为已接通。`dispatchReadinessIn`须确认同版本作业动作、提交接点及回调实际登记；即使返回ready，缺少传给服务的 `dispatchFence`，渠道也不就绪。单次上限由商户核验权威提供，再受原公共Number精度边界约束，不从客户端金额猜测。

## 原付款、作业和结果

付款来源只允许一个原子单，原金额/币种/商户/账户/确认版本都来自原财务账。渠道ID为 `multimodal-payment:<binding UUID>`，商户来源版本为 `binding:<binding UUID>:<revision>`；这两个来源由本模块生成和核对。商户订单号严格保持原item UUID去连字符。

`enqueuePaymentStartIn(context, order, { enqueueIn })`须在原 `paymentOrders.decide(start)`保存新订单**及原start收据之后、同一事务commit之前**调用。函数实际回读原订单和唯一operations，逐字摘要一致才交原作业；`enqueueIn`幂等保存原automation/AsyncJob并返回 `{ executionId, jobId, actionKey }`，不启动执行。当前财务 `decide`尚未公开这个收据后接点，需中心补窄入口；本模块没有另起runner或直接插公共作业表。

`createPaymentAutomationParticipant({ mode, authority, sources, configurations, integration, fence?, transport? })`返回正式 `CoreAutomationActionParticipant`，动作分别为 `payment.atomic.create@1`、`payment.atomic.query@1`。输入是完整 `PaymentDispatchReference`，从原作业保存引用与当前财务原单逐项核对，不接收新金额/收款人/URL。`authority.withCurrentAuthority/loadIn`用原作业/当前企业/对象/原批准权威；传入的付款人确认引用必须与原单一致。创建返回收银台受理后，`recordAcceptanceIn`只将已验二维码引用交原作业/收据保存，业务仍为processing、Automation结果为unknown，不能报成付款完成。二维码只接受固定支付宝HTTPS域或微信支付协议，不直接导航任意URL；客户付款卡的ACL及呈现由中心原客户入口接入。

`readOriginalResult`及query动作只调用原配置、原商户、原号查询。网络失败、配置换版、材料不完整、没有发生时间或外部交易号、金额/币种/商户冲突都保留unknown或待核证据；不换号、不换渠道、不自动重新创建，不凭TTL、关闭页面或404释放原占额。Stripe公开产品不支持本Core的CNY，保持未接。退款能力本切片未实现，`supportsRefund=false`；合单、分配和回退同样不宣称支持，继续原人工财务路径。

## 当前安全发送公共缺口

正式出口为 `@rental-os/platform-server/integration-payment`、`/tenant-integration`、`/integration-store`。公共运输负责原HTTP、出站HTTPS/DNS、签名、微信响应验签、解密和原配置/SecretBox；本模块只映射本Core的原子单报文。支付宝响应使用公共 `fetchJson`的原文校验回调与 `verifyRsa`核原响应对象字节；没有另建签名器、网络客户端或SDK。

原 `TenantIntegrationService.assertEnabledInTransaction`只提供原事务配置CAS锁。公开的 `runtimeConfig`还可能进行DNS校验，因此不作为财务事务中的本地只读来源使用。现有公开能力**没有保证实际发送期间配置不能失效的派发围栏**，也没有公开的历史配置安全恢复选择器。

`PaymentSafeDispatchFence.executeOnce(native, reference, send)`是精确的待接公共窄口，`contract='payment-configuration-dispatch-fence-v1'`。底座实现须使配置保存/停用、原Core绑定停用、原作业派发和当前授权共用有效围栏；首次派发事实必须在实际外发前可靠持久化，超时/进程中断后只能原号核查，不能回滚一个事务就重新发送。`send`使用的原配置须仍匹配绑定的完整私有CAS并在实际HTTP期间受围栏保护。仅发送前比较版本不满足合同。本目录故意不提供不安全默认实现。

配置依赖用 `paymentConfigurationDependencies({ contextIn, sources })`组合进原 `TenantIntegrationBusinessParticipant`，同时保留其他Core及file参加者和原结算币种来源。`usageIn`必须完整涵盖原订单/退款等未决和原作业queued/processing/unknown，未知列表不能当无依赖；身份变更保护全部历史原商户支付。配置的其他非身份字段轮换仍需要上述公共围栏，不能用依赖检查冒充已解决发送竞态。

## 已验入站与原结果

`createPaymentCallbackReceiver({ integration, limiter, authority, transport? })`消费原 `runtimeConfigsForCallback`及 `PaymentWebhookRateLimiter`。host须在固定路由保留有界rawBody、传可信客户端IP，候选tenant只能取原配置。先核真实签名，再调用 `authority.locate`读取已验配置中的原号；多个候选匹配则拒绝。`findPaymentOriginalForProviderIn(context, configurationId, merchantOrderNo)`已提供原财务索引定位实现，可供该来源复用；没有跨租户名称搜索。

`authority.recordCommitted`沿原Core事务调用 `recordPaymentObservationIn(context, proof, configurations, sources, expected?, clock?)`，**等commit成功后**才返回渠道技术ACK。proof是原运输产生的进程内不可伪造对象，不能由HTTP DTO或模型构造。记录时通过 `originalMerchantIdentityIn`核历史身份，并逐项核原子单商户/账户快照、绑定核验摘要和原配置CAS；不要求当前账号仍为verified或修订号等于历史。原查询/回调入口的当前观察授权、验签、原号和金额校验仍保留。入站唯一键来自tenant、原配置、eventId；同事件不同证据拒绝覆盖。金额等差异只保存隔离证据，不能放大为已付或银行到账。

`sources.applyObservationIn(context, original, evidence)`是原付款服务需提供的**同Native结果入口**。它须用 `evidence.id`作为稳定原操作号，只消费已持久 `PaymentOrderSources.result`，保留原 `observe`的去重、终态冲突、占额及修订规则。不能调用现有 `observe(principal,...)`另开事务，也不能伪造finance operator。此模块回读原财务观察、子单和唯一operations核验真实落库，不接受空成功。原服务目前只有外层 `observe`，需要中心将其已有算法抽为内部参加者；本目录没有复制算法或修改已固定financial源码。

`sources.auditEvidenceIn`同Native写原平台审计，保存安全摘要，不记原回调全文/凭据/完整账户。`sources.originalForOperatorIn(context,itemId,enterpriseId)`由路由的已复权企业限定原子单，并通过原订单服务再次核当前业务对象；不得按itemId跨企业搜索。该来源必须在当前财务/监管范围核原项目/客户/企业对象，不能仅凭item UUID返回；`sources.enqueueRecoveryIn`只能交原号query动作。管理动作使用原 `multimodal_operations.payment_integration_result`，付款结果仍用原 `settlement_result`，没有第二操作账。

## 验证与交付边界

本切片起始核对分支 `codex/multimodal-core`，当时本地/实际远端均为 `4c8bde40c7716a47eb9e20bbb0e9bd3081fccbc5`；该SHA仅为来源现场，不是reset目标。源码与schema草稿20文件、两份README，共22文件，均位于本src目录和对应admin目录；未改财务、根接线、正式迁移、其他活动组或已冻结成果。

20个实现/SQL文件的当前集合签名为 `8ec15cec9e403f11647f0c2144a8de2cc78d4e62ab559a0d74e0205337e5f413`；历史身份接线前为 `aba1a9677ed17c668804b60b2aa0bc5a584aa29e64db57a1975ca626979ad051`。算法：按仓库相对路径字典序排列，拼接每项 `path + NUL + sha256(bytes) + LF` 后取SHA-256；排除本说明及后台README以免自引用。此次仅修改 [ports.ts](ports.ts)、[observations.ts](observations.ts)和本README，商户核验及其余支付文件保持固定。共享分支HEAD由中心继续推进，本组以该文件集合签名定位，不能拿活动HEAD代替本组来源。

必要检查沿 `scripts/check-selected-prisma-types.cjs`：只读主仓依赖，Prisma5.22.0/TypeScript5.9.3在内存核声明，不读env、不写client/dist。

```text
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/integrations/payments/index.ts
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/admin/tsconfig.json packages/multimodal-core/admin/integrations/payments/index.tsx packages/platform-admin/src/vite-env.d.ts packages/platform-admin/src/assets.d.ts
```

2026-12-05检查：服务端1入口/896源码、后台3入口/1467源码均0诊断、0落盘。短stdin冒烟7项通过：真实内存RSA签名回调、篡改拒绝、伪造proof拒绝、原财务归一化、金额冲突保留unknown、缺围栏拒绝创建、缺原start收据拒绝入队。只使用内存测试密钥/数据，未调用网络；没有新增测试脚本、临时目录或后台进程。

同日历史身份窄片复验：支付服务端1入口/918源码、0诊断/0落盘。7项短stdin冒烟通过：真实内存RSA签名回调沿原读取器接收已停用且修订增加的账号历史、缺历史接点拒绝、未持久原单拒绝、改号拒绝、金额冲突隔离、商户冲突隔离、伪造proof拒绝。新资格来源设置为抛错且未被调用；金额匹配的证据仍在未接原财务写入时返回business=unresolved，没有把技术记录当付款完成。没有新增测试脚本或临时产物。

尚未验证真实HTTP/签约商户、真实创建/查单/关闭/退款、支付回调网关、数据库迁移/并发/重启恢复、作业提交故障窗口、客户二维码交互和后台实页。上述公共缺口和中心接线完成前，不据类型/冒烟声称MM14支付验收通过。财务022原账和人工路径保留；SQL只是待中心编号草稿，未执行。没有暂存、提交、推送本组。

## 中心管理接线

[原支付管理装配](../../payment-management.ts)将两类管理服务参加同一Core execution，并把当前商户、渠道、绑定和原结果来源交原财务。主宿主只传已有公共 TenantIntegrationService 和同Native配置映射，不创建第二实例。新增支付仍缺公共发送围栏、原作业和入站结果提交；普通草稿、列表、详情、历史与原号恢复可以使用真实仓储。统一operations和模块原号入口都复核当前读权与原历史版本，政府/独立运营角色即使兼企业成员也不能代写。未装配置依赖观察时明确拒绝核定无在途。未执行031或真实渠道，不宣称已具备付款成功链路。
