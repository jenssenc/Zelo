# CRM AI 参加者

本包是同宿主公共 AI 与 CRM 的选装连接。普通 CRM Core 不依赖 AI。本包不认证成员、不启动 worker、不开事务、不调用模型，业务写入仅由原客户待办服务执行。

入口 [renewal-task](src/renewal-task.ts) → 公共 [批准消费](../ai-native-server/src/approval-persistence.ts) → CRM [同事务参加者](../crm-core/src/renewal-task.ts) → 原 [待办服务](../crm-core/src/customer-task-service.ts) 与 [PostgreSQL 仓储](../crm-core/src/customer-task-postgres.ts)。公开出口为 `@rental-os/crm-ai-adapters`，读取 CRM 合同走其正式 `/contracts`、参加者走 `/collaboration`。

`prepareCrmRenewalAiAction` 从服务端冻结的获权输入生成动作及原提案引用。负责人 Task 内固定一个 `crm-renewal-followup` 动作槽位；业务操作键取原协作、租户、成员及客户，不随计划修订、Run 或持有者变化。提案输入和预览指向同一摘要，批准页面必须从原冻结输入显示客户、标题、截止时间、本人处理和依据，不能只显示摘要要求盲批。输入持久化、当前来源与页面装配仍由宿主负责。

`createCrmRenewalAiParticipant` 必须注入同数据库的原 CRM principals/access/audit、严格 Task 事务边界、原批准配置和当前 Task/完整来源核验。`executeOn` 仅加入外层已持有的 Native，先核 scope/根/计划与原消费，再沿原 CRM 当前本人客户、创建/处理权限及审计提交。原批准准备、CRM 待办/版本/操作收据与批准 COMMITTED 同事务。调用者须让错误退出原事务，不能吞异常后提交。原 Native 和计量超时沿宿主各自边界，不因本包延长。

`recoverOn` 只核原 actor 当前读权、原批准消费和匹配输入的 CRM 收据。外层和嵌套观察采用原 `task_control`，宿主必须核具体原结果读取资格；首次业务执行再进入原 `task` 执行检查，不能以读权写入。关闭新业务、取消或计划已更新不自动抹去历史结果；缺消费、不同指纹、RESERVED/unknown 均阻断重复创建。`unavailable` 不证明未提交，不能换键重发。已存在结果走只读收据，不再调用 create 或 prepare。请求或 Native 绑定对象不能持久化给 worker。

宿主装配尚未启用。本片离线验证沿仓库 `scripts/check-rental-package-build.cjs` 与公共 AI 原装包函数在内存编译，以 `tests/fixtures/ai-native/prisma-offline-preload.cjs` 保护 stdin 原方法检查。合成事务运输不证明真实数据库原子性、并发、Auth、模型、HTTP 或批准页面通过；真实验收须固定同源宿主、原批准及数据库版本。无新增迁移，不修改历史 SQL。

`createCrmRenewalSources` 使用[原映射读口](../crm-core/src/renewal-reads.ts)和公共知识同Native读口合成服务器来源快照。客户/映射订单与选定知识均在同一原短事务读取，输出保留各原版本、字段/片段、完整摘要及覆盖状态；当前最多10条显式订单、6份知识片段，整体64KiB，超限拒绝。空知识选择只表示`no_selection`；不会推断无相关知识。`revalidateOn`重读完整快照，不能仅重算调用方摘要。它还不是成果库；持久输入/依赖、模型交接、批准与成果门禁的实际快照定位必须由宿主接入。
