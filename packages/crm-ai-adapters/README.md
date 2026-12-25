# CRM AI 参加者

本包是同宿主公共 AI 与 CRM 的选装连接。[显式 AI 宿主](../../apps/crm-api/src/crm-collaboration-ai.ts)提供当前成员、权限、数据和密钥服务。[续租任务](src/renewal-history.ts)沿原 Task、Run 和 Step 推进，模型调用经公共 Gateway，客户待办由 CRM 原服务写入。

入口 [renewal-task](src/renewal-task.ts) → 公共 [批准消费](../ai-native-server/src/approval-persistence.ts) → CRM [同事务参加者](../crm-core/src/renewal-task.ts) → 原 [待办服务](../crm-core/src/customer-task-service.ts) 与 [PostgreSQL 仓储](../crm-core/src/customer-task-postgres.ts)。公开出口为 `@rental-os/crm-ai-adapters`，读取 CRM 合同走其正式 `/contracts`、参加者走 `/collaboration`。

`prepareCrmRenewalAiAction` 从服务端冻结的获权输入生成动作及原提案引用。负责人 Task 内固定一个 `crm-renewal-followup` 动作槽位；业务操作键取原协作、租户、成员及客户，不随计划修订、Run 或持有者变化。提案输入和预览指向同一摘要，批准页面必须从原冻结输入显示客户、标题、截止时间、本人处理和依据，不能只显示摘要要求盲批。输入持久化、当前来源与页面装配仍由宿主负责。

`createCrmRenewalAiParticipant` 必须注入同数据库的原 CRM principals/access/audit、严格 Task 事务边界、原批准配置和当前 Task/完整来源核验。`executeOn` 仅加入外层已持有的 Native，先核 scope/根/计划与原消费，再沿原 CRM 当前本人客户、创建/处理权限及审计提交。原批准准备、CRM 待办/版本/操作收据与批准 COMMITTED 同事务。调用者须让错误退出原事务，不能吞异常后提交。原 Native 和计量超时沿宿主各自边界，不因本包延长。

`recoverOn` 只核原 actor 当前读权、原批准消费和匹配输入的 CRM 收据。外层和嵌套观察采用原 `task_control`，宿主必须核具体原结果读取资格；首次业务执行再进入原 `task` 执行检查，不能以读权写入。关闭新业务、取消或计划已更新不自动抹去历史结果；缺消费、不同指纹、RESERVED/unknown 均阻断重复创建。`unavailable` 不证明未提交，不能换键重发。已存在结果走只读收据，不再调用 create 或 prepare。请求或 Native 绑定对象不能持久化给 worker。

[交办](src/renewal-assignment.ts)保存成员确认的组织模型与预算上限。[成果读取](src/renewal-inputs.ts)在原事务内核对各岗位的输入、成功步骤、原 Gateway 调用和产物，返回实际模型、配置版本和计费来源。预算用量单独核对原账。旧交办缺失的模型选择保留为空。

政策知识目录逐页核对当前经营空间的发布状态和读取权。跨文档用上一页的文档游标，文档内续读同时带回原片段引用并重核版本和 ACL。目录只返回标题和位置。交办确认、原依据、方案和批准材料从本次获权快照读取所选摘录，核对失败后需重新选取或复核来源。

[岗位计划](src/renewal-goal.ts)随首次派发保存到原 Run。发布时核对原交办、角色版本、映射检查点和累计资源。本人可在原任务读取计划和核验交付条件。方案要核实网关产物与全部原来源，跟进待办要核实同一审批消费和 CRM 原收据。人工接管创建的待办走原人工收据。历史任务沿用登记时的读取权限。

分工进度沿原派发定位本人获权的任务、运行和最近步骤。任务资源按原交办的上限，逐任务比对额度行和消耗明细，再汇总步骤、任务调用、执行毫秒和输出字节。未知预占继续扣减剩余额度。模型预算单独读原 Gateway 账。本人停止或人工接管完成时同步停止已登记的专业任务，在途结果保留待核状态。

[跟进草稿](src/renewal-drafts.ts)只在原任务等待本人补充时保存。本人可以先保存标题，补齐截止时间后提审。每次保存沿原 Run 追加加密版本，核对当前版与上一版。未收到应答时按本人原成果重读。提审核对最新版、字段和来源，审批与执行各自单独办理。历史上未保存过草稿的任务兼容原提审入口。

[暂停与恢复](src/renewal-progress.ts)沿用原委托、剩余额度、审批版本和待办操作键。换会话先续签，暂停或接管后仍须显式恢复。批准后中断时，只有原待办步骤未启动、已释放执行权、原账核清才可恢复到等待执行。已提交或结果未知时核对原收据。

[持续委托](src/renewal-mandates.ts)由成员单独创建。[巡检](src/renewal-watch.ts)按宿主开关参加启动和关闭，按北京时间的日程或原结算事件触发，每轮消耗一次只读核对额度。后续分析及创建待办须由成员交办，创建前还须取得原批准。见[组合宿主的启用条件](../../apps/crm-api/README.md)。

`createCrmRenewalSources` 使用[原映射读口](../crm-core/src/renewal-reads.ts)和公共知识同Native读口合成服务器来源快照。客户/映射订单与选定知识均在同一原短事务读取，输出保留各原版本、字段/片段、完整摘要及覆盖状态；当前最多10条显式订单、6份知识片段，整体64KiB，超限拒绝。空知识选择只表示`no_selection`；不会推断无相关知识。`revalidateOn`重读完整快照，不能仅重算调用方摘要。它还不是成果库；持久输入/依赖、模型交接、批准与成果门禁的实际快照定位必须由宿主接入。
