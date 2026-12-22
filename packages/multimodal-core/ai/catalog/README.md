# 多式联运 Agent 目录与确定性贡献

依据现行需求15.7～15.8、任务8.2／8.4～8.5。本目录交付4个负责人＋6个专业定义、4个受信业务模板、4个人工业务场景及复用MM24的4个原事件场景。只做目录、候选校验、原单Task参加者适配和成果投影；不实现工具、发布仓储、Runtime、调度、Gateway、批准或全局装配。不把本Core的候选类型称作底座已发布的多Agent协议。

## 文件、导出与直接消费者

| 入口 | 责任与消费者 |
| --- | --- |
| [index.ts](index.ts)、[contribution.ts](contribution.ts) `createMultimodalAgentCatalog` | 中心MM21读取版本化material/contentHash、10定义/4模板/8场景及51工具归属；schemas与确定性校验单独提供。读取不发布、不启动任务 |
| [contracts.ts](contracts.ts)、[definitions.ts](definitions.ts) | 闭合的原输入定位、当前主体范围、成果合同及每角色工具/字段/知识用途；真正字段由原领域和文件ACL决定 |
| [tools.ts](tools.ts) | T01／02／24／48归MM21；T03～14／25～29／31～36／44～47／49～51归MM22；其余归MM23。MM23风险/code/schema来源是原[contracts.ts](../finance-supervision/contracts.ts)，不复制其执行器。其余行标记participant_required |
| [templates.ts](templates.ts)、[scenes.ts](scenes.ts) | 静态模板版本、有限变体、必需/可选节点、依赖和完成条件；MM24场景直接消费原[EVENT_SCENES](../event-consumers/contracts.ts)，不另起通知或任务 |
| [validation.ts](validation.ts) `validateCatalogPlan`、`assertOriginalIntents`、`projectSingleTaskPlan` | 核同主体、模板白名单、单层DAG、根子额度和唯一执行方；最后一项只返回正式 `AiTaskRunnerPlan` 的单负责人投影，不执行 |
| [ports.ts](ports.ts)、[authority.ts](authority.ts) `createOperatorCatalogParticipants` | 包装宿主已有 `AiTaskCreationAuthority`、`AiTaskCreationReceiptAuthority`、`TaskRunPlanAuthority`，实际调用原参加者并前后复权；用于原公共Task/Run工厂，无恒真默认值 |
| [artifacts.ts](artifacts.ts) `createCatalogArtifactConsumer` | 按原Task/Artifact读保存计划、完整派生来源与T24收据；当前字段/用途/知识ACL、正文保留、计量及发布由原sources参加者复核 |
| [specialists.ts](specialists.ts) `createCatalogFinanceSpecialists` | 实际消费MM23 [createFinanceSpecialistConsumers](../finance-supervision/specialists.ts)，再收窄目录；仅暴露operator拥有者，要求原 `withAssignment`，列出尚缺的跨模块工具 |

本组仅以上12个源码文件与本README，共13文件；根包出口、清单、宿主与正式注册由中心接。`ai/`不在现有 `src` rootDir 内，中心须提供独立AI构建/正式出口；不能以深层导入另一工作树产物代替。

## 固定行为

- 四负责人code和六专业code逐字沿需求；版本为`1`。四模板为`multimodal.template.shipper/carrier/regulator/operator`，分别按货主发货、承运询价派单、监管问数、运营治理组织，保留政策/财务替换槽位。任何变体最多三个专业，同一Task不能有第二负责人或专业再派专业。
- `dependsOn`描述专业成果到汇总的有限依赖；负责人先澄清/规划、等待专业、再汇总/确认是明确阶段。它不是新的调度状态表。必需节点失败应停止相依动作；可选节点缺失必须在原成果missing中保留，不能据专业任务完成宣称合同/资金完成。
- 负责人只能使用当前角色上界，专业节点再取工具交集且只允许R0/R1。R2始终由负责人原批准节点执行。每项持久草稿也必须绑定原意图；任何节点、负责人、原自动化对同一意图只能有一个执行方。
- 原`intentKey/operationId/source修订/inputHash/executor`随计划修订完整保留；拒绝双节点、重复操作及同对象/输入换意图号。自动化占用这里只观察原政策定位，不派发；仅认可需求15.9的T26／28／31／33／34／35同源动作。T27新采购、客户接受、真实物流/签收、资金/权限均不因此进入无人白名单。
- 每个节点消费公共`AiTaskRunnerLimits`；根上限必须覆盖全部节点的steps/calls/active_ms/output_bytes，单步及并发仍受原合同约束。`gatewayBudgetRef/revision`保留原财务预算定位，金额不与calls/tokens相加；`inspectRun`必须读原资源/意图/政策，不创建账或占额。首次规划、专业分析和汇总均登记原`ai.model.text@draft-1`步骤；它是正式模型基础步骤，不是第52个业务工具。
- 成果保留原对象/修订、观察时间、字段、用途、缺项、输出版本和全部受限派生来源。只接受原Artifact，逐来源当前复权并核原收据；知识正文是`untrusted_data`，scope及C06文档引用使用公共合同。删去采购价来源后转发给货主、跨主体复用成果、旧来源撤权均拒绝。未知收据不表示失败/未执行或允许重试。
- 客户、企业、监管、运营分别有当前业务投影；企业ID/Agent code/模板不是授权。政府/运营按租户内独立全平台业务读权办理，不能取得企业经营权。跨角色交接沿MM24/原MM20事项事件，对方用自己会话；不继承父任务身份、批准、token或私有上下文。

## 真实公共出口与接线边界

本树开工HEAD及远端回读为`c7e0f5d8aa286f54725526008729985a16b3e08c`，只记录现场，不是reset目标。本树 [ai-native-server/package.json](../../../ai-native-server/package.json) 为0.2.1、[platform-server/package.json](../../../platform-server/package.json) 和[platform-contracts/package.json](../../../platform-contracts/package.json) 为0.1.0；同包名/版本不代替固定源码兼容核验。

1. **可用单Task合同**：[task-persistence.ts](../../../ai-native-server/src/task-persistence.ts)公开创建与原输入收据权威，[task-runner-resources.ts](../../../ai-native-server/src/task-runner-resources.ts)公开 `TaskRunPlanAuthority` 与原schema，[ai-runtime](../../../platform-server/src/ai-runtime/index.ts)公开原Runner类型。本组适配实际包装这些权威；传Native时沿同Native sources读取，不能另起根连接抢主体锁。中心注入原持久输入、已保存计划、发布/权益、当前MM02范围、原意图与预算观察，`creation`/`creationReceipt`交 `createPublicAiTaskPersistence`，`planAuthority`交原 `createPublicAiTaskRunnerResources`。不改变原回调的批准、锁、收据或资源提交方式。
2. **正式定义/模板与operator多Agent出口缺失**：核全树packages/apps、上述三个包exports及源码，没有可导入的AgentDefinition/协作模板注册、根子计划/持久队列、委托或根子资源参加者。本树 `/collaboration` 是[跨Core业务事件映射](../../../platform-server/src/modules/collaboration/README.md)，不能冒充多Agent内核。最小所需为底座已批准的固定定义/模板贡献合同、当前同tenant/AiScope/发起成员的单次委托与根子Task/Artifact关系、累计资源/Gateway参加者、原结果读口和UI消费者。待中心整合固定版本后适配本业务material；当前两类多Agent均明确`not_connected`。有限DAG通过校验也不生成执行计划；`projectSingleTaskPlan`对多节点直接拒绝。
3. **client多Agent另缺**：现有 [createPublicClientTaskAuthority](../../../ai-native-server/src/public-tenant-task-authority.ts)是真实client单Task权威，本组未否认该能力。但没有公开client协作当前委托、根子预算及成果/计划UI合同；本operator适配拒绝client，财务专业消费也过滤client。MM25 [customer-assistant](../customer-assistant/README.md)保持独立本人Task/批准消费者，不能据其已接单Task声称client多Agent接通。
4. **原工具与发布**：MM23 `createFinanceSpecialistConsumers`现有三专业是真实业务适配，仍要求原分派/计量/成果ACL。T03～14等MM22目录尚无 `ai/transport`原参加者可消费，故不造schema或工具执行函数。中心须把每项原版本、输入/结果闭合schema、当前成熟度、字段/知识/权益/发布与原Runner参加者精确绑定；不能将这里的目录上界直接发布为可执行。MM21四项工具与四角色发布仍由中心提供。
5. **普通与自动化**：本组没有页面或新Shell；沿原业务入口、MM25 Client贡献及后台公共任务UI。单次会话不能变长期无人授权，MM17自动化由其原政策作者与公共作业负责。本组不提供金融/权限R3执行器，不新增Proposal、操作账或SQL。

## 必要验证及未验项

使用既有 `scripts/check-selected-prisma-types.cjs` 的内存入口、只读主仓node_modules；公共AI schema沿正式 `public-data.ts`组合并保留材料校验，不写生成Client或dist。必要短Node内存冒烟加载本组及原公共schema，核10定义/4模板/8场景/51唯一工具与现行文档code一致、有限DAG、主体/预算拒绝、原号保留、派生来源保留、operator原创建/收据/计划参加者各实际调用一次、client不混用。内存权威替身不证明数据库真实授权或多Agent正向运行。

最终服务端原 `packages/multimodal-core/tsconfig.json` 检查：1个根入口、1425个源码、0诊断、0磁盘输出；TypeScript 5.9.3／Prisma 5.22.0，公共组合schema SHA-256为 `c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。短内存冒烟全部通过，原创建/收据/计划参加者各1次调用；原成果交付前后各核来源一次，撤权拒绝。首次冒烟中的共享对象fixture被整体改动，已改为仅替换被检查子节点后复验；未放宽断言或业务校验。13文件的本地链接、冲突标记及行尾检查无问题。

未运行服务、真实HTTP/DB/模型/迁移/浏览器或完整包构建；没有新增测试脚本、环境或临时文件。未stage/commit/push，既有冻结组和其他作者WIP保持只读。定义/模板可供集成不等于MM21、四类Agent或整Core验收。
