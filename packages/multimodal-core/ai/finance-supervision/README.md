# 财务与监管业务工具

[index.ts](index.ts) 导出 MM-T15～23、T30、T37～43 共17项业务工具的合同、服务、草稿适配和原确认参加者。宿主按 MM21 当前工具发布、限额、字段投影和权限装配；本模块不注册 Runtime、模型调用、通用执行器或资金／税票执行工具。

## 原业务接点

[FinanceSupervisionTools](service.ts) 接 `FinanceSupervisionIntegration.authority.withCall`。原任务须提供与 Core 当前主体一致的用户、租户及受众，调用前后复权，结果经原字段投影释放。T15～21 调用原结算、票据、企业目录及报表服务；草稿成功不等于正式审核、额度占用、收入确认、核销或资金执行。

上下文沿公共 `AI_EXECUTION_CONTEXT_SCHEMAS` 校验，并遵守本 Core 正式 tenant 绑定：拒绝 workspace、staff、平台管理员和自动主体；营运任务的 selected 地点或 store 范围不得提升为全租户。client 使用公共账户的 own／空地点口径，业务可见性仍由当前客户成员及原对象复权。

[createFinanceSupervisionContribution](contribution.ts) 的 `tools` 仅含11项 R0/R1 合同及 `invoke`，`confirmations` 包含 T30、T37～40、T43 六项 R2 合同与原参加者。`confirmation` 保留原 T30 接点兼容，宿主不得同时重复登记。各 R2 resolver 只接受自身 code／版本和 `phase=confirmation`。T15 支持原收付款、退款和业务结单检查，返回 Core 数量、未齐成本、票据义务及来源摘要；T17 提供原票差异、历史录入更正及原观察记录。待核款项不向模型输出零到账，客户只消费原客户投影的修订和来源时间，缺事实仍为 null。

[navigation.ts](navigation.ts) 在原结果外发投影前附 `manualEntry`：后台消费公共 `CorePageLocation`，客户消费公共 `ClientDestination`。定位来自闭合工具输入和原收据，宿主须登记下述页面／route 并核准入。模型不能提供 URL、路径、组件或可执行动作，也不因查询得到链接而获得办理权。

T15账单摘要只给费用行与历史快照计数，不携带整组`chargeSnapshots`。`section=lines`按原`maxSourceRows`输出费用行及对应的当时快照，缺历史快照为null，不补查当前配置；总金额仍为原账单值。分页响应仍经当前任务复权和字段投影后返回。

该账单投影已完成原配置noEmit及原工具纯内存冒烟：200行摘要不带整组快照、发布限额为2时仅返回2行、缺历史快照为null、原总额不变、返回前撤权拒绝。没有调用模型或真实宿主，不能据此认定工具已正式发布。

[drafts.ts](drafts.ts) 提供两项实际适配：

- `createFinanceContentDraftPort(portal, supportReplies?)`：T22 新闻／公告文案引用获权原内容的精确版本。`mode=new` 从该版本创建新草稿，`mode=revise` 修订该版本；分类、受众、文件、来源许可和有效期均取原版本，仅改标题、摘要、正文和变更说明。调用原 `saveContentDraft`，随后回读原收据所指不可变版本。没有可用原内容依据时先在原内容页准备，不由模型补许可或客户名单。
- `createFinanceNotificationDraftPort(publishing)`：T23 使用原 `SaveNotificationDraft` 的业务来源、接收人、模板及修订合同；`source` 必填，不接受手写公告替换业务来源。原服务持久保存后，再读取经过当前来源、接收人和订阅复权的真实预览，返回正文、渠道状态、受众、有效期及原操作引用。外部渠道 `not_connected` 仍是草稿预览，不能称发送成功。

中心装配 `FinanceToolServices.notifications` 使用本目录工厂。现有 MM20 `createPublishingNotificationConsumers.saveDraft` 只支持企业首稿且返回简短引用，尚不消费本合同的公共范围、修订或完整预览；其 `readPreview/sendApproved/readOriginal` 仍用于 T30 原确认链，不在本目录覆盖。

T22 的 `support_reply` 消费 MM20 的 [createFinanceSupportReplyDrafts](../../src/communications/support-drafts/consumers.ts)，在原客服事务保存**未发送**答复及原收据。宿主把该生产者传入 `createFinanceContentDraftPort`；正式 `reply` 动作会提交答复，不能用于这个 R1 接点。生产者未装配时只拒绝答复草稿分支。

[proposal.ts](proposal.ts) 的 T30 直接消费 MM20 原 `SendNotification` / `NotificationPreview` 合同，包括公共通知的 `enterpriseId=null`；原持久预览摘要、已审核版本、有限接收人和可用渠道须一致。`notificationExecutor` 只接 MM20 的原逐项确认参加者，禁止注册 R3 财务动作。

[createFinanceNotificationParticipant](notifications.ts) 供该原确认参加者使用：`prepare` 读取真实已审核版本并给出原输入摘要；MM21 持久化材料后才能创建 C05 提案。`execute` 仅接原 `createMysqlPublishingApprovedCall` 及真实 `attachEffect`，调用 MM20 原投递；只有原接收行成立的 `in_app_recorded` 才返回 recorded。`observe` 只核原操作号、通知版本和投递收据，缺收据保持 unavailable，不尝试发送。通用 Runner 的租约、批准和任务资源仍由 MM21 原参加者维护。

## 申请、监管及运营

| 工具 | 原领域入口及效果 | 同事务接点 |
| --- | --- | --- |
| T37 | [InvoiceDraftSubmissionService](../../src/invoices/submissions.ts) 提交已有开票草稿到待审；只复验原费用／额度／依据，不批准、不占票额 | `prepareIn/submitIn/observeIn` 接原 InvoiceStore／Access；复用原 invoice request 及 `invoice.kind=request` 收据，无新增表 |
| T38 | [RefundApplicationService](../../src/settlements/refund-applications/service.ts) 保存待审核申请；原 Refund 仍是草稿，不占退款执行额。后续办理只关联原状态，unknown 保留 | 原 SettlementStore 增 `refundApplications`，[MysqlRefundApplicationRepository](../../src/settlements/refund-applications/mysql.ts) 复用中心 operations 分派；`settlement.kind=refund_application` |
| T39／40 | [SupervisionSubmissionService](../../src/reporting/supervision-submissions/service.ts) 调用原 ReportingSupervisionService 创建说明／登记复核，保存期限和精确回复版本 | 原 ReportingStore 增 `supervisionTerms`；同一事务保存原 case／event／receipt 与不可变期限，不建另一事项账 |
| T41 | [MultimodalOperationsReadService](../../src/reporting/operations/service.ts) 以闭合数据集、稳定分页和字段许可查询原业务 | 必须同时具有独立 `operationsRead`、`platform-operations:read` 和 `dataScope=all`；[财务生产者](../../src/reporting/operations/finance.ts) 读取七类原账票／付款记录 |
| T42／43 | [OperationsCaseService](../../src/reporting/operations-cases/service.ts) 保存未分派材料，确认后移交原 MM20 事项 | Store 增 `operationsCases`；草稿是 `reporting.kind=operations_case_draft`，提交仍使用原 `communications` 收据，不复制工单状态机 |

`operations:read` 始终只表示读取本人原操作收据；不能用它、`supervisionRead` 或普通客户权限进入运营查询。`OperationsSources.authority` 每次读取当前企业／数据集／字段授权；跨企业付款包含未获权卖方时拒绝整体释放。七类之外的数据由 `createOperationsSources(authority, other, reporting)` 中的所属原域生产者供给，缺生产者不能返回空成功。

T41 的闭合输入以 `kind=records/statistics` 区分当前原记录和期间统计，宿主须采用更新后的工具schema；原HTTP当前记录查询不增加kind。统计输入携带原 `ReportQuery`、`metric`、`section=sources/groups` 和分页，依赖 `OperationsAuthority.metrics` 及第三参数原报表服务。`FinanceToolServices.operations` 同时提供 `analyze/statistics`，指标和原分组均由MM13计算，工具只分页，不重算金额；原范围不完整时总值仍null。统一来源更新时间缺失保留null，不能把本次读取时间当作原更新时间。

`OperationsCaseSources.responsibilityIn` 核责任岗位与每项来源的交接用途；`submitIn(context, command, draft)` 必须在同一 Native 以 `command.operationId` 创建并分派原 MM20 事项，回传原 CommunicationReceipt；`assertCaseIn` 核当前事项可见范围。现有普通 `createSupport/actSupport` 不允许发起人给自己的工单分派，不能用假身份、两个事务或赋权绕过。未供给专用原参加者时允许保存材料，提交拒绝。`originalReceipt` 供中心读取草稿收据，同号其他类型为 operation_conflict。

T43 原提交使用 `create_assign`，返回 `currentResponsibility`（现任企业可null）和 `pendingAssignment`（已核拟接收企业/人员/期限），未确认接手前不能说目标已承责。`enterpriseId` 仍定位原草稿，`originalReceipt.enterpriseId` 定位原工单现任责任。根收据分派调用 `assertReceiptIn(context, storedReceipt)`，不嵌套 public originalReceipt；原请求号、命令/草稿版本和待接手目标必须完全一致。

T37／38 的预览只释放客户可读的价税、费用引用和申请信息，不能带出内部开票依据及采购字段；旧收据既复核当前对象，也复核保存的历史来源。T39／40 固定原对象或企业回复事件、文件 ACL 和纠正引用；政府可登记要求／复核，不能修改企业事实。

对应 [开票](invoice-submission.ts)、[退款](refund-submission.ts)、[监管](supervision-submission.ts)、[运营事项](operations-case-submission.ts) 各提供 `create…Proposal`、`create…ApprovedCall`、`create…Participant`。批准必须经公共持久化 `attachEffect`，原 Native 中 `prepare → Core.submitIn → commit`；恢复只查原操作和批准消费，不重做，也不更换操作号。

## 后台、客户与存储装配

宿主按各自 HTTP 常量装配 Guard／Controller／OpenAPI，不扫描服务方法。所有本组新增 HTTP schema 均为显式基础 Zod 合同；业务约束仍由服务校验。

| 贡献 | 对应入口 |
| --- | --- |
| `INVOICE_SUBMISSION_HTTP`（6项） | [合同](../../src/invoices/submission-http.ts)；客户 [createInvoiceDraftSubmissionClientPort](../../src/invoices/submission-client.ts) ＋ [invoiceDraftSubmissionClientRoutes](../../../../apps/multimodal-web/src/finance/invoice-submissions.ts)，route `finance-invoice-draft-submit` |
| `REFUND_APPLICATION_HTTP`（15项） | [合同](../../src/settlements/refund-applications/http.ts)；后台 [refundApplicationPages](../../admin/settlements/refund-applications.tsx)，客户 [createRefundApplicationsClientPort](../../src/settlements/refund-applications/client.ts) ＋ [refundApplicationsClientRoutes](../../../../apps/multimodal-web/src/finance/refund-applications.ts) |
| `SUPERVISION_SUBMISSION_HTTP`（3项） | [合同](../../src/reporting/supervision-submissions/http.ts) ＋ [supervisionSubmissionPages](../../admin/reporting/supervision-submissions.tsx) |
| `OPERATIONS_REPORTING_HTTP`（2项） | [合同](../../src/reporting/operations/http.ts) ＋ [reportingOperationsPages](../../admin/reporting/operations.tsx)，同一工作台切换原记录／期间指标 |
| `OPERATIONS_CASE_HTTP`（5项） | [合同](../../src/reporting/operations-cases/http.ts) ＋ [operationsCasePages](../../admin/reporting/operations-cases.tsx) |

后台沿公共 CorePage／CoreList／useCoreForm、确认、错误与未保存保护，以及原操作恢复 hook；客户沿原动作预览、确认和收据。页面贡献不会自行注册 root admin index 或官网路由。

新增结构仅为 [退款申请](../../src/settlements/refund-applications/schema.sql)、[监管期限](../../src/reporting/supervision-submissions/schema.sql)、[运营材料](../../src/reporting/operations-cases/schema.sql) 三份后继草稿，正式序号及运行登记由中心分配。原 operations 不增第二账、不覆盖既有 CHECK。中心在解释旧结果前分派新增 kind，复用各模块 audit projection 和当前复权方法；收到其他 kind 不能按不存在处理。各仓储的 tx、tenant、writable 必须来自同一 EnterpriseExecution。

## 四角色专业消费者

[createFinanceSpecialistConsumers](specialists.ts) 提供账务、分析、资料治理三专业 code／版本及四负责人对应的本线工具子集。货主只取得客户投影；企业可准备本企业申请／对账；政府和运营分别消费监管及独立运营查询，不能互换身份。资料治理的货主／政府本线工具集合为空，其政策知识和原结果工具由 MM21 合入原 T01／T24，不虚构本域生产者。

专业只交分析或明确的 R1 草稿，不暴露 R2 resolver。`FinanceSpecialistAssignments.withAssignment` 由 MM21 原 Task／协作提供，核当前模板、专业版本、工具、同主体／同 AiScope、有效单次委托及唯一草稿意图。专业调用前后和结果外发前复权，`release` 沿公共成果来源门禁保留完整受限来源。负责人节点消费原 C05 提交 T30／37～40／43；父子／重启复用原业务意图和操作号，不生成另一执行键。本工厂不代替公共10定义／4模板的正式注册。

## 验证与集成边界

合同和领域检查沿项目现有 TypeScript noEmit 入口，必要冒烟使用原领域服务与内存事务，不新增测试框架。宿主仍需把这些工厂接入每次当前权威调用，登记原工具目录、同事务限额／批准和恢复入口；源码通过不代表真实权限、数据库、投递、文件 ACL、模型或页面验收。

运营 T15／17 的原 SettlementContextRunner／InvoiceContextRunner 已消费独立运营读权、all范围和当前企业集合；原经营写／草稿仍拒绝，票据文件ACL保持。中心还须接原 Guard/Native权威与业务、文件来源，不能伪造企业成员或政府身份。T41 共用原报告算法；公共 Runner／工具发布、C05／专业分派、客户多Agent及实际消息交接均分别核收，不能据此声明 MM23 或四角色端到端验收完成。
