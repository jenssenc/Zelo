# 客服答复草稿

本模块保存原客服工单的未发送答复，供普通后台与 T22 `support_reply` 分支共用。草稿保存、修订不会调用 `actSupport`、追加正式答复、改变工单状态、登记电话回访或投递消息。关闭 AI 后，普通编辑及确认路径仍可办理。正式发送始终引用原客服答复和唯一原操作。

## 入口与消费关系

- [contracts.ts](contracts.ts) 定义草稿、修订、固定发送引用及 `communications.kind=support_reply_draft` 收据；[rules.ts](rules.ts) 核原对象、摘要和发送引用一致性。正文、依据、可见范围、附件沿 [SupportAction](../contracts.ts)；支持 2000 字，不接受替换动作、自由接收人或 URL。
- [service.ts](service.ts) 提供 `saveDraft`、`detail`、`page`、`contextForCase`、`originalReceipt`，复用 [原服务 assertSupport](../service.ts)。`caseRevision` 固定原工单版本；修订要求原草稿版本与更正依据；每次保存核原文件 ACL。新草稿、修订及历史收据均重新核当前工单，客户端或本人提交者身份不授予客服内部草稿权限。
- [ports.ts](ports.ts) 定义原事务的 `SupportReplyDraftStore` / `SupportReplyDraftExecution` / `SupportReplyDraftOperations`；[mysql.ts](mysql.ts) 的 `MysqlSupportReplyDraftRepository` 仅使用注入的 Native，保存当前草稿与不可变版本。发送结果只保存原操作号、答复条目及版本引用。
- T22只允许消费本服务的 `saveDraft`，工具合同、发布及原 Task 装配仍由 MM21/MM23 拥有；普通包不反向依赖活动中的 AI 工具实现。
- [http.ts](http.ts) 给出 `SUPPORT_REPLY_DRAFT_HTTP` 及 `createSupportReplyDraftHttpHandlers`；[后台贡献](../../../admin/communications/drafts/index.tsx) 导出 `supportReplyDraftPages()` 和可放入原工单详情的 `supportReplyDraftAction(caseId)`。[pages.tsx](../../../admin/communications/drafts/pages.tsx) 与 [shared.tsx](../../../admin/communications/drafts/shared.tsx) 复用公共 Shell/Router、CoreList/CorePage、表单、确认、错误及原操作 Hook。服务端导出集中于 [index.ts](index.ts)。

原工单范围、角色和当前成员关系是权限来源。监管只读沿原授权，不能因全量读取取得企业答复权。内部意见不会出现在客户读取接口；对客答复的原消息受众由原客服事件链决定。工单转交后，旧责任范围不能凭草稿引用续读，新责任企业也不会自动取得前企业的内部草稿。列表先核授权再统计分页。

## 中心装配接点

[中心服务](../../service.ts)、[仓储](../../support-draft-storage.ts)、[发送参加者](../../support-reply.ts)与[显式HTTP](../../support-http.ts)按以下边界装配：

1. 原 `createMysqlMultimodalExecution` 的同一个 Native 上创建 `MysqlSupportReplyDraftRepository(native, tenantId, writable, originalOperations)`，挂载 `store.supportReplyDrafts`。`originalOperations.operation/saveReceipt` 必须查写唯一 `multimodal_operations.communications_result` 及原审计；不是另开事务的服务方法。`decodeSupportReplyDraftReceipt` 和 `supportReplyDraftAuditProjection` 已提供。结构由[正式023迁移](../../../migrations/023-support-reply-drafts.sql)登记，未执行；外键类型和排序沿原客服表，公共工单结果使用原communications_result分支。
2. 把 `SupportReplyDraftReceipt` 并入中心原结果、统一 `/operations/:operationId` 解码及受控响应合同。原收据读分支调用 `receiptIn(context, stored)`，复核当前原工单后返回对应历史草稿版本；不能返回后来修订版本替代原结果。普通编辑 Hook 的 unknown 只读这一入口，暂未取得结果时保留原号。
3. 实例化 `MultimodalSupportReplyDraftService(execution, originalCommunicationService, sender?)`。`sender` 缺失时 `sendDraft` 拒绝，页面显示 `not_connected`；这不妨碍保存和修订。`context` 参数同时包含原 `communications` 和草稿仓储，不能分别开启两个执行器。
4. 原 HTTP/Guard/ALS 注册 [固定路由](http.ts)，按现有 `support:read` / `support:manage` 权限、operator audience 办理。草稿列表在原工单下；原后台总装加入 `supportReplyDraftPages()`，原工单详情加入 `supportReplyDraftAction(id)`。新建页无需人工抄工单或企业 ID。实际编辑固定打开时版本，后台刷新不替换脏输入；版本冲突后明确核对当前资料，再保留输入形成修订。
5. 将 `createFinanceSupportReplyDrafts(service)` 注入原 T22 内容草稿端口。工具注册仍由原 AI 模块拥有；原 `manualPage=portal` 对 support 分支的结果导航需指向 `support-reply-draft-detail`，记录 ID 为返回的 `recordId`。此处未改公共工具注册。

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

本切片没有新增测试脚本、临时环境或依赖，没有启动服务、浏览器、真实 DB/HTTP、迁移、模型或外部渠道。中心源码已接入普通前后台、同事务发送及原操作恢复；真实数据库回滚、并发提交、站内投递、页面交互及完整 AI 工具调用仍未验收，类型检查不代替这些证据。完整 AI 总装另需原 AI 检查入口：当前检出运行现有 rental-ai 模式因缺少 `packages/ai-native-data/src/data.ts` 无法完成。
