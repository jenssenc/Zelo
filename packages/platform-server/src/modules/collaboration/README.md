# 可选跨 Core 协作

此模块登记明确的对象关联，并投影同一个 `events/automation` 运行器的原步骤。零 Core 使用空目录；公共模块不加载 Rental、CRM，不根据姓名、电话或邮箱创建关联或业务主档。

正式合同位于 `@rental-os/core-contracts/collaboration`，HTTP 与 OpenAPI 位于同包 `/collaboration/http`；服务从 `@rental-os/platform-server/collaboration` 消费。后台以 `@rental-os/platform-admin/collaboration` 的 `CollaborationPage` 显式装配到 `createPlatformAdminApplication({ collaborationPage })`。所有 HTTP 操作沿原 operator 会话与 `system:integration:manage`，页面隐藏不替代服务端双边权限。

[对象参加者](objects.ts) → [版本化关系](mappings.ts) → [协作引用](runs.ts) → [受权观察与原恢复](runtime.ts) → [HTTP](http.ts)。宿主提供双方正式清单、事件、动作版本及 `CollaborationObjectParticipant.withObject`；回调在同一原事务核当前租户、成员、Core、对象、字段与容器范围，并在返回前复核。静态登记和映射历史都不是授权。

关系建立、修正和停用使用 `operationId + expectedRevision`。同键异内容拒绝；修正同时检查旧双方当前处置权和新双方处置权。映射版本不可变，已经采用的协作目标保持原版本。一个来源无有效关系或有多个有效关系时进入待人工，不能猜测客户；人工选定只允许尚未派发且当前唯一的关系。容器类型来自 Core 声明，不能把经营空间、门店或组织视为同一种范围。

交办前可在原工作来源选择一条记录，用 `POST /platform/collaboration/mappings/candidate` 核对双方当前获权资料。返回的 `unverified_candidate` 仅供人工审阅。确认时向原保存接口携带 `candidateId`、双方版本、依据和原操作号。服务在同一事务重核本人、双方关联权、原投影和来源尚无有效关联，只有通过后才从修订 0 建立正式关系。失应答沿原业务关联页核对。

保存成功仍返回原映射。若同租户锁内已确认本次原键无收据、尚未进入映射写入，且原事务以确定的对象/修订拒绝退出，原错误响应附 `CollaborationMappingRejectionSchema` 的 `not_submitted + operationId` 证明，允许用户修正后主动提交新操作。已有原键、写入/提交异常、网络/5xx或单纯查不到收据均不出此证明；原结果读口无记录仍为 `unknown`。证明只适用于该次保存响应，不是持久成功收据。

关联每页扫描至多10个候选；历史还需核当前关系及每版双端引用，每页至多5个候选。两者逐条核当前双边ACL，沿原10秒事务预算，不缓存授权或延长事务来容纳整表读取。`nextCursor/nextRevision` 定位原候选页，过滤后空页仍可能有后页。`conflict` 仅描述本页可见的有效关联，不能据其为false判定全来源唯一；执行仍由原全来源唯一关联检查裁定。

普通成员场景使用独立的 [CollaborationMemberReads](member-reads.ts)，由调用者传入原短事务、原主体权威和双方 **member** 对象参加者。`readTargetOn` 先核目标对象，再按完整目标引用反查显式有效关系；每条来源均从全部有效映射核唯一，再核双方对象及字段。最多读取10条关系，超出、有歧义或不可读时仅标 `mappingCoverage: partial`，不返回隐藏对象、数量或候选游标。`complete` 只表示此次有限的显式映射集，不表示该客户全量订单。当前查询沿旧表精确 JSON 定位，没有补造目标索引；真实数据查询耗时和锁竞争仍须在宿主核验。

返回来源含映射修订、Core对象版本、字段及服务器摘要。`revalidateOn` 在交接或交付前重核同一原主体、映射唯一性和全部字段摘要；摘要不授予读权。成员参加者仅接受业务读取，不能使用原自动化 `objects` 取得管理委托。此入口不注册HTTP、不建立事务/身份，也不能把请求主体权威交给后台worker。

四张表 `collaboration_mappings`、`collaboration_mapping_versions`、`collaboration_runs`、`collaboration_steps` 只持有关系、原操作和执行定位；步骤成功、attempt、租约、重试及 unknown 唯一读取 `AutomationExecution + AsyncJob`。各领域仍分别提交业务与原收据，不承诺跨 Core 原子事务。来源事件与规则、动作键、委托及每个提供的投影字段都核持久原账。后继事件必须具有原协作和因果引用，前步结果未确认时不得重复创建前步业务。

Core 参加者应在首步准备前，用当前来源读权将原事件/执行和既定关系定位提交到短事务，再在原准备/动作事务核当前双边权限。目标暂不可用时保留同一协作和操作键；定位事务不写领域业务或声明成功，实际动作失败仍按其原事务回滚。

对已派发的步骤只调用原 `reconcile`；未知、超时或取消不生成新键。未派发的步骤沿原 `resume` 及当前权限继续。Core 停用后的原结果通过参加者明确的 `original_receipt` 路径核读权，不能借观察用途创建新业务。删除前应将 `dependencies(transaction, tenantId, coreId)` 纳入原删除预检；存在历史关系或协作时保留结果读取器，不级联删除原事实。

[保留参加者](retention.ts)的 `createCollaborationRetention()` 返回 `execution` 与 `event`，分别观察当前租户的步骤执行引用、协作来源/步骤事件引用。宿主须将两者接入同一自动化实例的 `executionRetention: [retention.execution]` 和 `eventRetention: [retention.event]`；公共默认/所选宿主已按此装配。原清理器在同租户锁及删除前读取，保留事实或观察异常不能当作可删除。两个接点未全部装配前不能对该组合执行清理。CRM时间线继续读取原事件并复核源对象，不能清掉事件后凭历史快照放行。参加者不建立清理器、定时器或新结果账，不能因Core停用将引用判为过期。

公共数据 `0.1.13` 在商业基线 `0.1.12` 后登记第18前进迁移 `20261129030000_public_collaboration`；原17份SQL和原执行账保持。该迁移只增加四张关系/引用表及租户执行唯一索引。其固定发行组合为AI数据能力发行 `0.2.12` / SDK `0.2.13`、MCP `0.1.6`，该旧组合仍拒绝公共数据 `0.1.14`，不能改写旧材料来扩大范围。

当前源码组合另含公共数据 `0.1.14` 的第19外部接入迁移，协作第18原字节不变；选择AI/MCP时须使用同源AI数据能力发行 `0.2.14` / SDK `0.2.15`、MCP `0.1.7`，其前置上界为 `0.1.15`（不含）。AI自身数据版本仍为 `0.2.0`。实际版本与迁移摘要沿[公共数据计划](../../../../../apps/platform-api/src/platform-data.ts)、[AI数据前置](../../../../ai-native-data/src/public-data.ts)及[MCP发行映射](../../../../mcp-server/src/data-capability.ts)核对。普通双Core协作不要求AI/MCP；外部服务身份和Webhook的选装沿[正式外部接入说明](../integrations/README.md)，行业参加者及宿主保持在独立Core仓库。

恢复后先停 worker，确认所选 Core、原对象、映射、Automation/AsyncJob 与每步业务收据的一致性；备份回滚不证明外部步骤未发生。

真实业务装配由独立 Core 提供。类型检查或静态注册通过不等于真实双 Core 数据库、权限、页面与恢复验收；具体固定组合须同时列明公共底座及两个行业仓库完整 SHA。

普通成员场景使用独立的 [CollaborationMemberReads](member-reads.ts)，由调用者传入原短事务、原主体权威和双方 **member** 对象参加者。`readTargetOn` 先核目标对象，再按完整目标引用反查显式有效关系；每条来源均从全部有效映射核唯一，再核双方对象及字段。最多读取10条关系，超出、有歧义或不可读时仅标 `mappingCoverage: partial`，不返回隐藏对象、数量或候选游标。`complete` 只表示此次有限的显式映射集，不表示该客户全量订单。当前查询沿旧表精确 JSON 定位，没有补造目标索引；真实数据查询耗时和锁竞争仍须在宿主核验。

返回来源含映射修订、Core对象版本、字段及服务器摘要。`revalidateOn` 在交接或交付前重核同一原主体、映射唯一性和全部字段摘要；摘要不授予读权。成员参加者仅接受业务读取，不能使用原自动化 `objects` 取得管理委托。此入口不注册HTTP、不建立事务/身份，也不能把请求主体权威交给后台worker。
