# 客服答复草稿

本模块保存原客服工单的未发送答复，供普通后台与 T22 `support_reply` 分支共用。草稿保存、修订不会调用 `actSupport`、追加正式答复、改变工单状态、登记电话回访或投递消息。关闭 AI 后，普通编辑及确认路径仍可办理。正式发送始终引用原客服答复和唯一原操作。

## 入口与消费关系

- [contracts.ts](contracts.ts) 定义草稿、修订、固定发送引用及 `communications.kind=support_reply_draft` 收据；[rules.ts](rules.ts) 核原对象、摘要和发送引用一致性。正文、依据、可见范围、附件沿 [SupportAction](../contracts.ts)；支持 2000 字，不接受替换动作、自由接收人或 URL。
- [service.ts](service.ts) 提供 `saveDraft`、`detail`、`page`、`contextForCase`、`originalReceipt`，复用 [原服务 assertSupport](../service.ts)。`caseRevision` 固定原工单版本；修订要求原草稿版本与更正依据；每次保存核原文件 ACL。新草稿、修订及历史收据均重新核当前工单，客户端或本人提交者身份不授予客服内部草稿权限。
- [ports.ts](ports.ts) 定义原事务的 `SupportReplyDraftStore` / `SupportReplyDraftExecution` / `SupportReplyDraftOperations`；[postgres.ts](postgres.ts) 的 `PostgresSupportReplyDraftRepository` 仅使用注入的 Native，保存当前草稿与不可变版本。发送结果只保存原操作号、答复条目及版本引用。
- [consumers.ts](consumers.ts) 的 `createFinanceSupportReplyDrafts` 为 T22 提供仅含原 `saveDraft` 的窄口。返回前按原 `SupportReplyDraftReceipt` 严格解析，核本次 operationId、原主体未变化、tenant／enterprise、工单 ID／修订、save 动作、新草稿修订及原内容摘要；只有原未发送 `support_reply_draft` 收据才能转成既有 `FinanceDraftReference`。工具合同、发布及原 Task 装配仍由 MM21/MM23 拥有，普通包不反向依赖活动中的 AI 工具实现。
- [http.ts](http.ts) 给出 `SUPPORT_REPLY_DRAFT_HTTP` 及 `createSupportReplyDraftHttpHandlers`；增量控制器及模块声明见下文。[后台贡献](../../../admin/communications/drafts/index.tsx) 导出 `supportReplyDraftPages()` 和可放入原工单详情的 `supportReplyDraftAction(caseId)`。[pages.tsx](../../../admin/communications/drafts/pages.tsx) 与 [shared.tsx](../../../admin/communications/drafts/shared.tsx) 复用公共 Shell/Router、CoreList/CorePage、表单、确认、错误及原操作 Hook。原领域服务端导出集中于 [index.ts](index.ts)。

原工单范围、角色和当前成员关系是权限来源。监管只读沿原授权，不能因全量读取取得企业答复权。内部意见不会出现在客户读取接口；对客答复的原消息受众由原客服事件链决定。工单转交后，旧责任范围不能凭草稿引用续读，新责任企业也不会自动取得前企业的内部草稿。列表先核授权再统计分页。

## 薄子域贡献

[module-http.ts](module-http.ts)导出 `MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP` 和 `createSupportReplyDraftModuleHttpHandlers`，只复用原五项描述与绑定器。请求／响应schema、参数解析及数字分页转换保持原实现，显式 `audience: "operator"`，保留原 `targetAudience`、`support:read/manage` 和 `purpose: "business"`。

| 子域键／根旧路由键 | 原描述／处理器键 | 方法与路径 |
| --- | --- | --- |
| `supportReplyDraftContext` | `context` | `GET support/:caseId/reply-draft-context` |
| `supportReplyDraftPage` | `page` | `GET support/:caseId/reply-drafts` |
| `supportReplyDraftDetail` | `detail` | `GET support-reply-drafts/:recordId` |
| `saveSupportReplyDraft` | `save` | `POST support-reply-drafts` |
| `sendSupportReplyDraft` | `send` | `POST support-reply-drafts/send` |

[nest.ts](nest.ts)的 `SupportReplyDraftController` 使用原 `cores/multimodal` 前缀、[HTTP接点](../../subdomains/http-runtime.ts)的两个原注入token及 `invokeMultimodalHttp`，只调用根现有 `supportReplyDrafts` 实例。所有入口 `no-store`，两个POST明确200；发送继续走原客服同事务，保存不冒充发送。

[module.ts](module.ts)导出 `supportReplyDraftModule`，ID为 `communications-support-reply-drafts`，`SupportReplyDraftModuleContext`直接取 `Pick<MultimodalService, "supportReplyDrafts">`。`createServices`只返回已创建的根引用，不再次构造服务、sender或事务；不能加入早期财务服务工厂在根实例创建前执行。权限增量／providers／service HTTP为空，OpenAPI交原转换器；后台只声明既有 `admin/communications/drafts/index.tsx`，assets为本README及三个模块的源码／JS／声明，共10项。

根已静态登记[纯HTTP聚合](../../subdomains/http.ts)和[子域模块](../../subdomains/registry.ts)，从[根support-http](../../support-http.ts)聚合排除表中五个准确旧键，并排除[旧Nest](../../nest.ts)的同名方法，避免相同路径重复注册。根已有14个客户消息／客服别名继续原归属，本片没有新增客户或Agent工具入口。原领域index、HTTP、合同、服务、仓储及正式收据不改；同包静态入口从本module直接消费。源码登记不代表真实HTTP或同事务发送验收完成。

## 中心装配接点

[中心服务](../../service.ts)、[仓储](../../support-draft-storage.ts)、[发送参加者](../../support-reply.ts)与[显式HTTP](../../support-http.ts)按以下边界装配：

1. 原 `createPostgresMultimodalExecution` 的同一个 Native 上创建 `PostgresSupportReplyDraftRepository(native, tenantId, writable, originalOperations)`，挂载 `store.supportReplyDrafts`。存量 `originalOperations.operation/saveReceipt` 查写唯一 `multimodal_operations.communications_result` 及原审计；不是另开事务的服务方法。`decodeSupportReplyDraftReceipt` 和 `supportReplyDraftAuditProjection` 已提供。结构由[正式023迁移](../../../migrations/001-postgres-baseline.sql)登记；[schema.sql](../../../migrations/001-postgres-baseline.sql)只用于核对这两张已有表，不是新增迁移或执行入口。
2. 把 `SupportReplyDraftReceipt` 并入中心原结果、统一 `/operations/:operationId` 解码及受控响应合同。原收据读分支调用 `receiptIn(context, stored)`，复核当前原工单后返回对应历史草稿版本；不能返回后来修订版本替代原结果。普通编辑 Hook 的 unknown 只读这一入口，暂未取得结果时保留原号。
3. 实例化 `MultimodalSupportReplyDraftService(execution, originalCommunicationService, sender?)`。`sender` 缺失时 `sendDraft` 拒绝，页面显示 `not_connected`；这不妨碍保存和修订。`context` 参数同时包含原 `communications` 和草稿仓储，不能分别开启两个执行器。
4. 原 HTTP/Guard/ALS 注册 [固定路由](http.ts)，按现有 `support:read` / `support:manage` 权限、operator audience 办理。草稿列表在原工单下；原后台总装加入 `supportReplyDraftPages()`，原工单详情加入 `supportReplyDraftAction(id)`。新建页无需人工抄工单或企业 ID。实际编辑固定打开时版本，后台刷新不替换脏输入；版本冲突后明确核对当前资料，再保留输入形成修订。
5. 将 `createFinanceSupportReplyDrafts(service)` 注入原 T22 内容草稿端口，仅提供原 `saveDraft`；本分支 expectedRevision 固定为 0，回执须为 save／draft／revision=1，修订或正式发送回执拒绝。contentHash 只用原 `supportReplyContentHash` 对本次正文、依据、可见范围及空附件作比对，不替换原收据摘要。sourceVersion 必须满足原收据的64位小写十六进制约束；输入只有工单 ID／修订，完整来源快照及存储 actorId 仍由原 `saveDraft`／`receiptIn` 核验，适配器不合成来源摘要或补造操作者。回执异常不证明未写入，继续保留原 operationId，从原收据入口核对，不换号重做。工具注册仍由原 AI 模块拥有；原 `manualPage=portal` 对 support 分支的结果导航需指向 `support-reply-draft-detail`，记录 ID 为返回的 `recordId`。此处未改公共工具注册。

两表的 `id/case_id/enterprise_id` 均沿原客服 `VARCHAR(36)` 与 `utf8mb4_bin`；当前主键 `(tenant_id,id)`，不可变版本主键 `(tenant_id,id,revision)`。`support_reply_draft_case` 索引保留工单／更新时间，当前草稿引用[008原工单](../../../migrations/001-postgres-baseline.sql)，历史引用同一草稿，删除／更新均为原 `RESTRICT`。版本表的工单、企业、状态列与 [postgres.ts](postgres.ts) 的索引／正文核对相同；原版本没有 `updated_at`，不补造历史时间。当前没有结构增量；033+新增领域收据使用独立表，不能复制023历史全局CHECK或在操作宽表追加结果列。离线比对只调用[原结构解析器](../../../../platform-core-host/src/postgres-structure.ts)，不执行SQL。

## 正式发送的同事务边界

`SupportReplyDraftSender.send(principal, input)` 是中心原客服执行器的窄口。它必须在原一次事务内完成以下顺序，而不是先调用会另开事务的 `actSupport`，再单独修改草稿：

1. 沿原 Guard/授权、tenant 锁和唯一原操作幂等入口。发送指纹绑定当前 principal、draftId、expectedRevision、sourceVersion、contentHash、operationId；已记录时复核当前对象后返回原 support/reply 收据，不重新执行准备或发送。操作号冲突拒绝；unknown 仍读原操作。
2. `prepareReplyIn(context, input)` 返回仅对同一 context 有效的 `PreparedSupportReply`。它重验当前责任范围、工单/草稿版本、正文摘要、共享/内部范围及文件权限，生成固定 `caseId` 和原 `SupportAction` 的 `reply` 命令。传入 HTTP 的内容不能替换命令。
3. 在该 context 内执行 [原 actSupport 的 reply 主体](../service.ts)，保留原角色/版本/关闭状态检查、`saveSupport`、共享答复的 `supportEvent` 及原收据。内部意见继续不产生对客消息。原动作主体 `actSupportIn` 由直接办理和草稿发送共同消费，没有复制客服状态机。
4. 原 support/reply 收据已写入唯一 `multimodal_operations` 后，调用 `recordSentIn(context, prepared, originalReceipt)`。它读取同事务原收据及正式答复，核对原操作、作者、caseId、版本和正文/依据/附件/可见范围后，用 CAS 把草稿标记为 sent，并记录原引用；返回的仍是同一原 support/reply 收据，不生成第二个操作结果。
5. 原执行器继续 `flushCommunications()`、授权 revalidate 与 commit；任一步失败全部回滚。站内事件投递由原客服链承担，不以草稿 sent 字段声称短信、邮件、App 推送或电话成功。

## 验证与未验边界

必要类型入口为现有 `scripts/check-selected-prisma-types.cjs`，只读复用主仓依赖，内存生成声明、禁止落盘：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/admin/tsconfig.json packages/platform-admin/src/vite-env.d.ts packages/platform-admin/src/assets.d.ts packages/multimodal-core/src/communications/support-drafts/index.ts packages/multimodal-core/admin/communications/drafts/index.tsx
```

2026-12-05 此入口退出码 0：TypeScript 5.9.3、Prisma 5.22.0，4 个根入口、1622 个源码、0 diagnostics、0 diskOutputs；原 platform schema SHA-256 为 `c61401d40b46307ea4ddd096df001abdc95c8d9f35565a23e9586db9cdcbd719`。

新增三个薄模块按[两子域的服务端类型入口](../delivery/README.md#必要验证)检查，原index尚未导出这些模块，不能以旧index检查代替。2026-12-07两域合并6根/1131源码，0 diagnostics、0 diskOutputs；一次stdin薄装配核九路的同源schema、原token、同一服务引用、no-store及POST200。客服context/page/detail/save经真实领域服务进入明确拒绝的离线execution，均沿原映射403；page保留原字符串分页转换。sendDraft直接消费原sender，缺接点时409，client发送仍403；没有为冒烟创建发送后备或执行领域回调，不代表同事务发送、真实HTTP或持久收据已验。

T22 消费者的类型核对须显式指定 [consumers.ts](consumers.ts)，原 index 未导出该入口，不能以旧 index 检查代替。2026-12-07 复用上述检查器及本包 tsconfig，仅在 stdin／内存供给[正式公共 AI 数据出口](../../../../ai-native-data/src/public-data.ts)的 `PUBLIC_AI_DATA_FILES → createPublicAiDataContribution → composePublicAiPrismaSchema`，1 入口／1134 源码／0 diagnostics／0 diskOutputs。一次最小 stdin 以仅含 `saveDraft` 的离线 fixture 核原主体与命令引用、六字段结果映射及代表性错范围／版本、修订或 sent 回执、内容摘要不符、来源摘要格式错误和办理中主体变化的拒绝；未调用真实持久服务。

本切片没有新增测试脚本、临时环境或依赖，没有启动服务、浏览器、真实 DB/HTTP、迁移、模型或外部渠道。中心源码已接入普通前后台、同事务发送及原操作恢复；真实数据库回滚、并发提交、站内投递、页面交互及完整 AI 工具调用仍未验收，类型检查不代替这些证据。原检查器的 rental-ai 分支仍引用不存在的 `packages/ai-native-data/src/data.ts`；消费者的公共 AI 内存组合核对通过不代表该旧分支或完整 AI 总装已修复。
