# 企业商户人工核验

本模块承接需求 v0.2 第 7.5 节、任务第 7.3 节的真实企业商户准备，供 [payments](../payments/README.md) 使用。核验是本企业获权人员根据原证据作出的人工事实，不由绑定草稿、配置存在或文件上传自动产生。没有支付 SDK、资金账、审批 Runtime 或渠道连接。

## 导航与普通业务

入口 [index.ts](index.ts) → [MerchantVerificationService](service.ts) → [PostgresMerchantVerificationRepository](postgres.ts)、[原配置](configuration.ts)、[原文件 ACL](files.ts) → [支付消费者](payments.ts) 和 [普通后台](../../../admin/integrations/merchant-verification/README.md)。[HTTP 定义和处理器](http.ts) 交中心原 Guard/ALS 注册；[正式迁移031](../../../migrations/001-postgres-baseline.sql)已登记，尚未执行。

1. 本企业财务或管理员保存草稿，选择 MM02 已核、自有、CNY 且户名等于企业法律主体的账户，以及底座公开配置引用。草稿可以暂缺文件；不产生核验资格。
2. 人工预览回读当前企业、账号、配置版本和原证据。证据必须覆盖法律主体、商户签约、收款账户、签约收款上限。一个原文件可证明多个用途，但不能重复引用文件。金额沿原 BillingMoney/decimal，必须为正，不由 UI 重算。
3. 当前后台登录会话中的获权本企业财务/管理员，按材料摘要另行确认；服务重读全部材料并核原会话未变化。没有会话证据、政府代核、来源换版、缺文件 ACL 或配置身份不符均拒绝。原后台登录会话来自正式 `@rental-os/platform-server/request-identity`，不是请求体的 boolean。
4. 核验结论保存不可覆盖的原主体/账户身份摘要、账户核验版本、配置公开引用、文件冻结摘要/版本、核验人/时点/依据、限额和来源版本。接口/UI 不返回账号全号、密钥、配置 JSON 或私有对象地址。
5. 已核资料只能停用；停用保留原结论及核验版本，新增支付资格立即不成立。换版另建草稿，以 `supersedes` 引用已停用原版，不复活或覆盖旧资料。商户归属使用支付模块原 `multimodal_payment_merchant_owners`，不同企业不能并发认领同一商户；本模块未另建归属账。
6. 普通后台与恢复读取原唯一 operations。未知结果只能原号回读。历史接口读取原核验版本并按当前企业读权复权，不能从历史读取获得新增收款资格。

## 准确接线签名

| 接点 | 中心供给/消费者 |
| --- | --- |
| `MerchantVerificationExecution<Native>.run(request, work)` | 原 `createPostgresMultimodalExecution` 的同一 Native、tenant lock、Auth/Guard/ALS、最终 revalidate/commit；映射原 enterprise/directory，并注入 `merchantVerifications`。不另开财务执行器。 |
| `new PostgresMerchantVerificationRepository(tx, tenantId, writable, originalOperations)` | 同一事务仓储；只追加本模块版本及 CAS 当前指针。原操作号由 `MerchantVerificationOriginalOperations.operation/saveReceipt` 参加唯一 `multimodal_operations`。 |
| `decodeMerchantVerificationReceipt(tenantId, operationId, row)` | 中心给原账结果投影分配实际列/类型，保存完整 `StoredMerchantVerificationReceipt`，原 row 的 actor/fingerprint/enterprise/result 必须一致。结果 decoder 与 `merchantVerificationAuditProjection` 供唯一原号读口/原审计使用。 |
| `new MerchantVerificationConfigurations(integration, native => originalIntegrationTransaction)` | 消费公共 `/tenant-integration`、`/integration-store`。只允许公开 id/provider/updatedAt/appId/mchid 投影；核验用原 `assertEnabledInTransaction(...configRevision)`，不解密、不 DNS、不 live test。人工核验不代表渠道测试通过；新支付仍需原 live test/安全发送围栏。 |
| `createMerchantVerificationFileAuthority({ authorityKey, withContext })` | 固定原文件场景 `multimodal / merchant_verification / merchant_verification_evidence`，`businessId` 为企业 ID；`withContext` 从真实宿主会话和已有 Native 解析当前本企业权限。注册到原公共 FileStorageApplication，不能用请求 owner 制造身份。 |
| `createMerchantVerificationFiles({ transaction, authority, holdIn })` | 读取公共 FileAsset 的已完成真实文件，执行上述原 ACL 并用公共 `frozenFileContentHash` 核原冻结字节；拒绝 local_mock、非本企业、旧无冻结摘要文件。`holdIn` 必须由公共文件拥有者在相同 Native 持有原文件版本至提交，不能用重复比较或无操作函数冒充。缺这个接点就不构造 file source，预览/核验明确未接，草稿照常保存。 |
| `new MerchantVerificationService(execution, configurations, files?, clock?, downloads?)` | `downloads` 是原公共 `FileStorageApplication.downloadUrl` 窄方法；先核原资料包含此文件，再走原 ACL/审计/短时引用，最后复核原材料。仅返回已核 HTTPS 引用，不返回原 publicUrl/storageKey。 |
| `createVerifiedMerchantIdentitySource({ contextIn }).verifiedMerchantIn(paymentContext, binding)` | 精确满足冻结 payments 的 `PaymentIntegrationSources.verifiedMerchantIn`。`contextIn` 必须使用原支付同一 Native。返回 `VerifiedMerchantIdentity` 的全部原字段；账户全号仅从 MM02 原不可改号记录读取供内部服务，不持久复制或向页面投影。只有当前已核且企业 active、主体/账号/商户/配置逐项一致才返回；停用/换版/账号变化返回不可用。 |
| `createOriginalMerchantIdentityReader({ contextIn })(paymentContext, binding, original)` | 历史观察专用。核真实持久原单/子单/派发号/绑定版本与原核验引用，只返回该版本的历史身份；停用不抹掉原证据。不允许接到新支付资格入口。 |
| `MERCHANT_VERIFICATION_HTTP` / `createMerchantVerificationHttpHandlers(service)` | 10 个普通后台定义；使用已有 payment-integrations 的 read/manage/verify 权限，无新权限框架。中心统一路由/DTO/OpenAPI/manifest/包资产和正式迁移。 |

文件上传/续签/冻结继续由原 FileStorageApplication 办理，本模块导出固定场景权威，不创建另一上传器。现后台接受已归档原文件 ID 并提供受保护查看；本任务未注册宿主上传入口或实现上传选择组件，中心应将其连接现有文件入口。缺公共下载时页面明确未接，不展示任意替代地址。

## 必需的跨模块接点

支付观察现已消费 `originalMerchantIdentityIn(context,binding,original)`，与新增资格 `verifiedMerchantIn` 分开；中心 [payment-management](../../payment-management.ts)同Native装配两者。核验或账号停用不抹除原在途证据，也不能恢复新增支付资格。原配置验签与观察围栏仍由支付模块保留。

唯一操作结果投影/审计和根执行/路由已由中心连接；公共文件 `holdIn`、场景注册/受保护上传下载仍未装配。本模块未访问实际数据库或厂商确认这些接线。`holdIn` 缺失时保持未接，不把预检查当提交原子性。

## 验证和固定范围

文件 ID 窄修：`MerchantEvidenceReference.fileId` 按正式 `@rental-os/platform-contracts/files` 的 `FileAssetSummary.id` 接受非空不透明字符串；`downloadEvidence` 入参、HTTP `fileId` 及 `MerchantEvidenceDownload.fileAssetId` 复用该 schema。真实公共 ID `file_<32hex>` 不再误按 UUID 拒绝；企业、核验记录、账户和操作号的 UUID 规则不变，也没有旧新别名。冻结摘要、版本和原场景检查不变。后继附件参加者复用原 `files.ts`，其完整普通上传/原号恢复/下载接线单独核收；缺公共 active 版本原子 hold 仍不构造核验文件来源。

2026-12-05 此次仅 `contracts.ts/service.ts/http.ts` 三个实现文件随附件组换版，集合签名 `bd8c6e9d409e51d39c38870772861ed3a5db8d30cf6fb8fcae693b5d3e7bbbf8`；下文此前 16 文件签名保留为本次窄修前的历史证据。最终与附件入口一并检查：2 入口/902 源文件/0 诊断/0 磁盘输出，短 stdin 验证真实 file_* 在引用、HTTP 和下载响应三处通过，业务对象非 UUID 仍拒绝。其他商户实现和后台未修改；没有真实文件/业务环境验证。

2026-12-05：沿原 `scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform` 的内存入口检查，不读 env、不生成共享 client/dist。服务端以本目录 `index.ts` 为根：1 入口/893 源文件/0 诊断；后台以 `admin/integrations/merchant-verification/index.tsx`、platform-admin 的 `vite-env.d.ts` 和 `assets.d.ts` 为根：3 入口/1471 源文件/0 诊断。两者 0 磁盘输出。共享依赖曾出现 handovers 活动 WIP 错误，最终现行检查通过，未修改其他作者文件。

短 stdin 主线冒烟通过 10 项：草稿不产生资格、非登录会话拒绝、政府代核拒绝、真实服务预览、文件版本变化拒绝、人工确认、payments 身份投影、停用拒绝新增资格、原收据/历史保留、禁止覆盖已核资料。新增下载/历史读取的 4 项短 stdin 冒烟通过：公共下载引用回读、下载期间材料变化拒绝、停用后按原支付读历史账号身份、账号身份不符拒绝。使用独立内存端口，只证明本服务分支；未连接真实 ACL、DB、HTTP、支付或界面。未新建测试脚本。

本组固定范围：源码 `contracts.ts`、`ports.ts`、`rules.ts`、`configuration.ts`、`files.ts`、`identity.ts`、`service.ts`、`postgres.ts`、`payments.ts`、`http.ts`、`index.ts`、`schema.sql`、本 README；后台 `index.tsx`、`shared.tsx`、`editor.tsx`、`detail.tsx`、README，共 18 文件。既有 payments/carriers/portal/交接组未修改。未暂存、提交、推送、执行迁移或启环境；没有新增测试脚本、临时文件、生成目录或后台进程。

16 个实现/SQL 文件（排除两份 README）的固定集合签名为 `04544a13e7a84debb0f629b382b8205d09269cf1322a5103040d11b4bfc36512`：按仓库相对路径字典序拼接 `path + NUL + sha256(bytes) + LF` 后取 SHA-256。2026-12-05 收口所在共享分支 `codex/multimodal-core` 观察到 HEAD `9e69e62509cdd911d099790e7eda81875a784b62`，仅定位现场，不是本组提交或 reset 目标。冻结支付 20 实现文件回核仍为 `aba1a9677ed17c668804b60b2aa0bc5a584aa29e64db57a1975ca626979ad051`，本组未改其字节。两份 README 本地文件链接核对无缺失；无临时产物需要删除或集中待清理。

未验：真实文件证据、当前 ACL/撤权和文件锁持有、Native 并发、正式迁移/审计、公共配置实际围栏、原支付停用后的观察接线、后台实页及业务验收。本组可供中心接线，不以静态/fixture 检查宣称支付或人工核验已经上线验收。

中心原收据入口现调用 `assertReceiptIn(context,receipt)`，沿原执行器重核当前企业权限、原操作者和准确版本，不开嵌套事务。政府及独立运营经营写明确拒绝。原公共文件 active 版本持有仍缺，未构造 files source，预览/确认继续明确未接；草稿及既有历史可真实保存读取。
