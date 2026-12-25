# MM20 运营治理事项接入

本目录承接 T43 的原运营草稿，参加原 Core Native 事务。入口为 [index.ts](index.ts)；不持有数据库、另一套执行器或工单写算法。正式范围沿需求 v0.2 的独立运营权限、数据治理和客服责任转交；不执行财务或权限变更。

## 调用与权威

- [createGovernanceIntake](index.ts) 接收原 `OperationsCaseExecution`，返回 `{ sources, service }`。普通后台和 Agent 共用原 [OperationsCaseService](../../reporting/operations-cases/service.ts) 的 `save/prepare/submit/observe`；`observe` 只读原操作，不能换号重做。
- [createGovernanceIntakeSources](participant.ts) 精确满足原 [OperationsCaseSources](../../reporting/operations-cases/ports.ts)：`authority/page/responsibilityCandidates/responsibilityIn/submitIn/assertCaseIn`。接手候选逐个通过原客服账号权威核验，列表只供当前企业获权分派人选择；保存、预览及正式提交仍再次核对。`submitIn(context, command, draft)` 不再次进入 execution。
- [authority.ts](authority.ts) 每次核独立 `operationsRead + platform-operations:read + dataScope=all`，按原 `OperationsSources` 回读登记企业、数据集和对象；岗位消费原 `communication.sources.assignee`，并回读 MM02 当前企业及成员。岗位存在不等于材料可分享。
- [ports.ts](ports.ts) 的 `GovernanceIntakeAuthorities.responsibilityIn` 必须提供原责任来源、版本、内容摘要、现任及拟接收责任；`materialIn` 必须逐项提供原版本快照、内容摘要和完整共享受众的当前释放许可。二者不是客户端参数，必须由原权威在相同 Native 内读取。缺原权威拒绝，不填恒真。
- [contracts.ts](contracts.ts) 将释放受众绑定为原提交人、现任责任企业/人员、待接手企业/人员及 `support_shared`。该语义包含原 MM20 对这些企业获权客服的共享可见范围，不能仅检查目标用户名就返回许可。原内部意见不在此自动变为共享材料；没有附件输入，不将文本或 URL 当附件。

正式提交校验持久草稿字节、原命令哈希/修订、责任版本、期限和每项当前来源快照，随后仅调用 `producer.createAssignedSupportIn(context, { command, draft, authority, fingerprint })`。返回后回读唯一 operations 和原工单版本；缺实际保存、换号、换用户、换指纹或提前移交责任都拒绝，异常须让原事务整体回滚。

## 中心生产者与消费者

1. **唯一生产者**：中心 [communications/service.ts](../service.ts) 实现 [GovernanceSupportProducer](ports.ts) 的 `createAssignedSupportIn`。同一个 context/store/Native，使用 `command.operationId` 和 `governanceSubmissionFingerprint(context, command)`，保存原工单/版本、原草稿来源引用及材料释放依据、必要原条目、原事件、原审计及唯一 communications 收据。禁止内部再调公开 `createSupport/actSupport` 或生成第二 operationId。本目录不写这些对象。
2. **责任语义**：原版本 `enterpriseId/assignedUserId/dueAt` 来自 `authority.responsibility.current`；`pendingAssignment` 来自 `target`，`requestedBy` 为原当前操作者。未确认前不替换原责任；接手/拒绝沿中心原动作。初次分派的原收据 action 约定 `create_assign`，kind `support`、actorAudience `operator`、targets 空，enterpriseId 等于当前原责任企业（可以 null）。中心若确定其他动作名须同步本窄合同，不能伪造普通 create 回执。
3. **原事件/读权**：中心 [platform.ts](../platform.ts) 的 `readSupportSource` 须登记 `create_assign` 对应的原事件及一致证据；原工单读取/通知/共享材料下载需复核相同材料释放依据。现有 `CommunicationSource` 只收 order/service，不能把治理来源塞入这两个类型。材料可引用本次已冻结原草稿，不能省略原 category、requirement、evidence、sources、sourceSnapshots 及释放版本；本目录不另存第二份业务账。
4. **待接手结果**：[operations-cases/service.ts](../../reporting/operations-cases/service.ts) 与[仓储校验](../../reporting/operations-cases/postgres.ts) 分别核原现任责任、拟接收目标及原创建版本；[结果合同](../../reporting/operations-cases/contracts.ts) 的 `currentResponsibility` 与 `pendingAssignment` 独立投影。原收据的企业可以为空，不以草稿拟接收企业替换平台当前责任。
5. **实际原权威接线**：将当前 MM02/运营登记、原责任依据和逐材料释放读取接入 `GovernanceIntakeAuthorities`，原 assignee 沿已有 Auth/Guard/ALS 读取。此目录没有可自行推定这些事实的数据表。相同 Native 通过原执行器的 store 闭包提供，不从请求体制造 native 或 operator。执行器仍负责最终复权、CAS、事件 handoff 和 commit。

[中心服务](../../service.ts) 已装配上述生产者与参加者。[来源权威](../../governance-sources.ts) 在当前原事务中核 MM02 岗位和每份材料的原领域读权；新事项由有独立运营与公共客服分派权限的本人承担平台受理责任，目标企业确认后才移交。工单只保存[原草稿及释放版本引用](../governance-contracts.ts)，当前原业务变化不覆盖历史材料；每次详情、原收据、通知与再次转派均核当前材料读权。

[正式025迁移](../../../migrations/001-postgres-baseline.sql) 只增加治理草稿表；正式事项仍用原客服表、唯一操作账、审计与消息链。[后台入口](../../../admin/reporting/operations-cases.tsx) 通过[显式HTTP表](../../operations-http.ts)调用同一服务。T43正式工具发布、真实身份/数据库/消息投递及实页仍需各自核收，源码接线与内存冒烟不代替这些验收。

## 企业办理与运营复核

[后台工单查询](../../../admin/communications/support.tsx)可按标题、工单号、治理草稿号、原业务编号、来源类型、本人责任与期限定位。治理类别取自已复权的冻结材料。[查询服务](../service.ts)先核原工单及各份材料的当前权限，再按问题类型计数和分页。当前响应期限与待接手期限分别查询。[办理经过](../../../admin/communications/governance-progress.tsx)按事件实际发生时间倒序展开，显示原修订、登记时间和当次依据。复核关闭时间取自原关闭条目。

[草稿与转交](../../../admin/reporting/operations-assignees.tsx)在搜索和翻页时独立核对已选人员。原作者仍有受理权和原材料读权时，可以替换已离岗的拟接手人。提交后由[原工单](../../../admin/communications/support.tsx)核对当前责任、接手与拒接、企业答复和办理期限。

企业责任人提交结果后，运营经[治理复核入口](../http.ts)按工单修订和[当前原业务投影](../../governance-sources.ts)核对原值、状态及版本。数据质量事项的来源均未更新时须退回补正。复核人按实际更正内容和证据判断是否解决。退补与重新开启沿原工单的重新开启动作，保留各轮记录、复核依据及所核来源版本。结果未知时按原操作号查询收据。

## 关联报告与重算通知

[原工单的关联报告](../../../admin/communications/governance-reports.tsx)按材料企业查询。[关联规则](reports.ts)只匹配快照中同企业、同类型、同编号的合同、运单、费用和票据引用，以及明确的客户筛选条件。客户筛选只表示查询范围。报告还须经过[报表服务](../../reporting/service.ts)逐项核对全部引用的读取权，再计算可见总数和分页。

运营复核关闭后可通知当前责任人核对关联报告。提交时重新核对原业务、关闭依据、报告修订、接手关系和双方报表读权。每次关闭对同一份报告只登记一次通知，沿[原工单](../service.ts)与[站内收件](../platform.ts)同事务提交。责任人停订或失去收件资格时回滚本次通知，仍可查回原关闭记录。共享历史保存关联摘要，企业另按原报表权限生成新版，历史报告保留原截止与快照。

## 必要验证与固定范围

2026-12-05：原 `scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/tsconfig.json packages/multimodal-core/src/communications/governance-intake/index.ts` 通过：1 根入口、465 源文件、0 诊断、0 磁盘输出。短 stdin 冒烟 7 项通过：合法权威、缺独立读权拒绝、错释放受众拒绝、来源变更拒绝、失效岗位拒绝、缺生产者拒绝、返回收据但未保存拒绝。fixture 仅说明参加者分支，不证明原权威/中心生产者已接通。

中心集成的必要检查使用原检查器和索引候选：307源码入口/614份内存声明及JS、1056标准包文件、422显式路由、25迁移/96表纯结构检查均通过；后台及官网4入口1829源文件零诊断。短stdin直接调用原 `MultimodalService`：保存/预览/待接手/确认接手、唯一原号恢复、handoff失败回滚、旧材料保留、当前撤权及独立运营范围均通过。未新增测试脚本、临时文件或服务；未执行SQL、真实HTTP、支付或浏览器验收。
