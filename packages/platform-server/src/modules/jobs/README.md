# 公共异步作业台账

[自动化模块](../automation/README.md)对同一 AsyncJob 做持久领取和原结果恢复。通用创建、单条运行和完成拒绝 `automation.execute`、`comment.mention` 和 `business-components.mention-reference`。到期批次跳过这些领域任务，通用列表对它们仅保留运行元数据。输入和结果从所属受权详情读取。

`JobLedgerApplication` 与 `JobLedgerRepository` 提供原 AsyncJob 的列表、创建、读取、完成和手动运行编排。当前租户来自公共 ALS，数据由宿主的窄存储端口提供。业务结果、运行日志、批准及原结果恢复由宿主和业务 Core 的正式入口处理。[源码](job-ledger.ts)

## Core 接入

1. 从 `@rental-os/platform-contracts/jobs` 使用 `AsyncJobSummary` 和 `CreateAsyncJobRequest`，从 `@rental-os/platform-server/jobs` 使用台账应用、仓储和窄存储类型。
2. 宿主提供 `JobLedgerDataStore` 的 `asyncJob.findMany/create`，由 `JobLedgerRepository` 适配原表。读取与完成能力按需提供 `findFirst/update`。应用接入当前持久模式和适配日志回调，内存宿主传入原 `jobsByTenant` Map 与初始任务。
3. 在原权限入口和公共请求上下文中调用台账。需要手动运行时，在 `execution` 中供给同一 `JobLedgerExecutionStorage`、`buildRunResult` 和 `recordRunLog`，分别负责原任务读取/完成、已确认结果与运行日志。运行前核对执行存储的 `getJob/finishJob` 和两项回调是否齐全。缺少执行参加者、有效结果或对应存储能力时抛出 `ServiceUnavailableException`。业务 Core 提供任务类型、对象关联与有效执行者，执行和恢复按当前授权、原操作与收据办理。

公共应用缺省从空内存台账开始。原 API 由 `IntegrationsService` 提供业务种子、执行结果和运行日志，`IntegrationsRepository` 接入原 SQL 存储，`JobsController` 使用同一服务实例。内存执行共用原 Map 和行对象。[原服务](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/integrations/integrations.service.ts) · [原仓储](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/integrations/integrations.repository.ts) · [原 HTTP](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/jobs/jobs.controller.ts)

## HTTP 接入

原六项接口由 [JobsController](jobs.controller.ts) 提供。[JobsHttpModule](jobs-http.module.ts) 接收宿主的应用工厂，以 `JOBS_HTTP_APPLICATION` 注入同一 [JobHttpApplication](jobs-http.application.ts)。已有组合宿主沿 `IntegrationsService` 提供台账、执行与打印。独立宿主可直接提供 `JobLedgerApplication`，打印列表和创建在缺少对应参加者时返回 `ServiceUnavailableException`，任务执行沿台账的原参加者检查处理。

方法、路由、operationId 与权限沿 [HTTP 声明](jobs-http-policy.ts) 登记，字段说明沿 [OpenAPI](jobs-openapi.ts) 组合。原 Guard 对这六项操作使用 `system:integration:manage`。宿主将同一声明加入公共 Guard 和文档组合，继续复用当前租户 ALS。HTTP 将原请求对象传给应用，原应用负责字段与业务校验，`operator` 沿原标签保存，授权身份由服务端提供。

已有 Controller 与公共模块应由宿主选择一个登记入口。运行和打印调用直接沿原应用完成，日志失败继续传播，原已登记任务、结果和文件引用保持可核对。

## 字段与失败语义

- SQL 列表沿原租户条件、状态升序和创建时间降序，最多返回 80 条。nullable 字段、日期、JSON 和历史状态按原投影读取。
- 持久存储可提供 `listDueJobIds(tenantId, at)`。原 PostgreSQL 17 仓储先按租户、排队状态、到期时间及领域归属筛选，再按创建时间降序、同时间编号升序取最多 10 个编号。展示列表的 80 条上限只用于列表。旧宿主缺少该读取时继续从原列表选取候选。
- 内存任务沿原 UUID 短 ID、attempt 0 和 maxAttempts 3。SQL 短 ID 与原数据库默认字段分别保持各自规则。
- 创建先登记 `queued` 任务，再等待原适配日志。日志失败向调用方传播，已登记任务保留在原台账，后续核对沿原任务 ID 进行。
- 完成先按原租户与 ID 读取，再更新同一任务，SQL 尝试次数沿原原子增量。运行日志失败向调用方传播，已完成任务及结果保留在原台账。
- 批次从同一存储来源按 `queued` 与原时间条件选取最多 10 个不同的任务 ID。每项执行前用原读取结果复核状态和批次开始时的到期条件，跳过已经完成、改期到未来或转为领域管理的任务。单项失败立即传播。跨进程领取及未知结果的核对仍由原宿主按原操作和收据处理。
- 入队日志沿原 `mock-job-runner` 与 `externalCallSkipped` 字段表示模拟登记。正式业务执行和 Provider 结果由原执行者记录。

原 `runJob/runDueJobs` 与仓储 `getJob/finishJob` 委托同一公共实现。数据交换模板、文件结果和打印由原宿主供给。独立公共宿主持有 AsyncJob 模型与同字段迁移，Core 执行注册与恢复由宿主沿原权限、操作键和收据接入。[平台数据计划](../../../../../apps/platform-api/src/platform-data.ts)
