# AI Native 服务端

本包承接原 AI Native 的请求工厂、Runtime、任务仓储、唯一 Gateway、模型财务账、知识与正文保留实现，以及 Rental 的业务失败出箱参加者。原入口再导出同一实现；拆分不更换状态机、工具、批准、金额规则或未知结果语义。导入和构造不会启动 Worker、清理任务、模型请求或数据库连接。

通用任务 Runner 已由[公共服务出口](../platform-server/src/ai-runtime/README.md)持有。本包的原 Runner 路径转接同一类和端口；其他 Core 可从公共出口供给自己的受控业务与存储参加者，无需加载 Rental 场景。完整请求工厂、所选数据、Gateway与业务适配继续按下面的实际宿主范围装配。

明确保存报价的 Task 完成已通过[公共原输入交付接点](../ai-native-server/README.md#原输入交付的-core-接入)办理；[Rental适配](src/runtime/scenes/saved-quote-completion.ts)只提供原报价权限、输入和回答谱系及旧事件兼容读取。事务边界和 Task 错误类从公共正式出口再导出，保证参加者及 `instanceof` 的同一身份；Task／Run CAS、原计量和新完成见证不复制到业务包。原读口不回填旧事件或重发报价，真实数据库验收仍按宿主办理。

排序请求摘要从 `@rental-os/platform-contracts/request-fingerprint` 使用，原 Rental 幂等出口再导出同一函数。[公共实现](../platform-contracts/src/request-fingerprint.ts)保留已保存摘要的排序与 JSON 语义。摘要用于内容绑定；当前权限、业务执行和原操作收据仍由各自真实参加者核对。

## 原业务会话的标准能力绑定

[能力绑定参加者](src/runtime/core-conversation-bindings.ts)复用原 `AiConversation`、轮次和原请求，不另建会话存储或执行账。所选宿主将同一个参加者放在 `transactions.coreConversationBindings`，供[会话仓储](src/runtime/conversation.repository.ts)、[原请求组合](src/runtime/scenes/original-scenes.composition.ts)及[任务事务](src/runtime/task-center-transactions.ts)消费。创建请求只选择准确的 Core／模板版本；原创建事务核当前员工分配、模板与实际场景后，在新会话头保存版本和绑定，再写原操作收据。持久化只允许没有轮次及创建收据的新头，不回填或改绑旧会话。

`createAiCoreConversationBindings(authority, policies)` 必须同时提供实际的范围、原请求与逐工具政策消费者。所选宿主在准确的正文数据库实例上一次绑定该参加者；原会话、TaskCenter 及其请求工厂从同一实例取回，不能各建一份或以缺省 adapter 代替。此映射只固定组合身份，不缓存成员、当前配置或授权。

新轮次、原请求元数据消费、Task 创建以及 Task／Step／Gateway 的新工作事务重核同一原会话绑定和当前企业配置。无参加者时，在原事务直接读取会话元数据，已绑定的原请求明确拒绝继续；旧生成 Client 漏掉绑定字段也不能按旧协议降级。真正没有绑定列的历史数据仍按原来源与权限处理。停止／拒绝、历史和 unknown 核对仍沿原控制、读权和原键，不因停用模板重新受理或删除收据。归档或删除会话本身不取消原 Task。

原 `list` 读口接受可选 `capabilityPreset`，按原不可变绑定的 Core／模板／版本过滤后再取稳定游标页，包括游标锚点。已绑定的列表摘要与详情返回安全 `capabilityBinding` 和原 `capabilityVersion`；历史无绑定记录不补造这些字段。投影先核原租户、operator 主体、会话拥有者和原读权，不要求用当前模板授权来替代历史读权。[会话仓储](src/runtime/conversation.repository.ts)与[响应校验](src/runtime/conversation-contract.ts)保持同一严格合同；读取不创建轮次、运行或新模型调用。

逐工具约束通过同一参加者的 `readOriginalToolIn` 读取原输入→轮次→会话及当前模板，核准确工具代码、版本和绑定。[步骤启动](src/runtime/task-step-transition.repository.ts)在原 CAS 前提供真实 Step；[效果执行](src/runtime/runner/task-measured-effects.ts)在调用及 count-token 准备前使用原 Run 的短事务检查。原 [Provider 派发检查](src/runtime/task-provider-dispatch.ts)在 Vault 等待之后复核同一 Invocation 的 Step，不能换工具版本或改用其他对话避开企业限制。

[工具政策适配](src/runtime/core-conversation-tool-policy.ts)只读原计划与累计资源账。资源键采用原 `aiTaskRunnerLimitsSchema` 的 `maxSteps/maxCalls/maxConcurrent/maxTotalMs/maxStepMs/maxOutputBytes`；累计账的对应单位沿原 `PersistedPlanResourcePolicySource`，`maxTotalMs` 对应活动毫秒。企业收紧后，超出当前限制的原计划或 Task 账上限阻止新工作，不改原计划、已用／预占、原键或收据。未知资源键拒绝，查不到账不解释为零消耗，后续初始化／预占仍由原仓储裁定。企业追加审批时只有原三个确认流程可消费：订单、通知设置、会员档案的受控提交；读／模型工具尚无原批准消费者时保持不可用，不用系统提示词或模拟批准补齐。

实际 [Rental 范围与模型消费者](src/runtime/rental-core-conversation-policies.ts)核原 operator 身份、准确 WORKSPACE scope、原请求内容／修订／期限及 Step→Task→Run→原输入关系。原订单范围使用现有 `lockOrder/findOrder` 的当前可见性；模型输入采用原 `parseTaskModelInput` 与摘要校验，并复用原 Gateway 当前 profile 检查，再按模板允许的模式与角色取交集。此处不创造 ALS、委托、模型路由或预算，不读取凭据或调用 Provider。

[标准模板生产者](src/runtime/rental-standard-conversations.ts)从同一原 Runtime 发布配置生成准确工具 schema、场景与模型政策。订单读取使用原订单事实合同，目录使用原投影 schema；可用量和开业读取共用原服务返回的有界投影校验。模型输入仍由原解析器核定，结果采用原 Gateway 校验。政策 ID 包含完整定义摘要，避免同名政策变化后旧模板摘要仍然有效。可信宿主源码只选择已有模板、模型模式／角色和明确的原资源上限，不接受调用方替换可执行 schema 或填入新工具。

租赁方案模板同时声明原`rental.quote.preview`报价、`rental.quote.receipt`、`rental.order.commit`及`rental.order.receipt`。报价／结果读取是原服务器端口，不能作为任意模型工具派发或伪造Step；建单继续使用原确认执行器、准确Step、Proposal批准和消费事务。模板保留原参数／Core依据与人工审批检查点、原幂等及恢复能力。选择该模板还须显式启用同次发布的`quoteOrderExecution`，其原Runner上限不得超过所选模板上限；共用原配置解析，不因模型启用自动打开建单。模板内容变化会改变摘要，旧配置和旧会话不因此扩大权限，管理员须按实际模板明确核对，历史原记录不回填。

原三个模型工厂与生产者共用 [发布配置校验](src/runtime/scene-model-configuration.ts)；显式标准宿主将同一不可变发布快照交给原 DI 配置工厂。没有选择标准能力的宿主保留原配置读取及缺省关闭行为。没有启用原会话／对应模型配置、配置无效或资源上限缺失时，显式标准选择拒绝；这不初始化场景／任务政策、企业分配、profile、价格或预算。

启用须配对[公共 AI 数据候选](../ai-native-data/README.md)及实际生成 Client 的 `capabilityVersion`／`coreAiBinding` 字段，核原迁移账和物理结构。当前 [新装宿主](../../apps/rental-api/src/ai-app.module.ts)支持源码显式传入 `standardConversations` 并绑定同一企业配置权威；默认启动叶不传此选择。参加者只消费当前原 Rental operator 场景，其他 Core、额外审批及后台 Worker 主体仍须各自实际消费者，不能伪造人类 ALS。原支付／事实适配器共用 `@rental-os/rental-core/server-fact-context`，服务身份不能进入人类业务入口。

## 人工模型选择与原受理

原会话的 `models` 只读入口由[会话请求工厂](src/runtime/conversation.application.ts)和[同源合同](../shared/src/ai-conversation-draft.ts)共同登记。先核原场景政策、当前权益、拥有者与准确模板，再在同一原身份事务中读取[模型目录](src/runtime/conversation-model-catalogue.ts)。目录复用原配置、Router和[原能力收据](src/configuration/text-capability-evidence.reader.ts)；`verifyIn`只将原核验加入调用方的Native，不开嵌套事务、解密凭据或探测Provider。配置就绪和已核能力不是预算预占或执行许可。

标准模板可在可信宿主配置中指定 `modelChoice: 'organization_only'`。该约束随原模型政策摘要进入模板，省略时保留原配置身份。受限目录只检查原路由选中的模型，首选项不可用时不借其他候选显示就绪。受理时复查原目录，执行步骤继续核实当前模型政策、身份和原请求。

组织模式只投影组织策略，平台模型与供应商保持私有；BYOK只列当前配置允许、原协议可消费且能力证据有效的模型。原Router的默认赢家也必须就绪，不能因为后来有可用profile而伪称默认策略可执行。目录与新轮次受理共用当前模板、企业配置、空间、模式及政策摘要；原选择失效返回拒绝，不静默换模型。

新标准轮次将 `modelSelection` 保存在原请求JSON中，业务工具仍只消费原`input`。历史没有选择的请求保持原载荷和摘要，既有请求不回填；原请求重发／修订必须保留原选择，不能通过省略字段改为自动路由。[Task Gateway](src/runtime/task-model-gateway.composition.ts)从原`scene-request`创建键和完整原请求读取选择，原输入缺失或损坏不回退默认。补充信息和模型控制的同Task后继共用该来源，不能通过HTTP或宿主Gateway选项替换原选择。实际调用配置及费用来源继续由原Step／Invocation和财务账保存；聊天中的后续选择不改写这些原记录。

受理前若选择失效，在原`AiConversationOperation`中以`reject_model`保存该原admission键、输入摘要和预期修订，不创建轮次、Task或模型调用。`admission-reject:`是该记录的服务端保留键前缀，用户生命周期写入不得占用；原操作只读格式保持。拒绝与原关联共用会话头锁，原关联会再次检查该关闭记录，不能有另一份同键请求穿过拒绝。`admission`只读入口返回原拒绝结果；客户端仅在核对准确键／摘要／修订后关闭本次受理日志。写入或交付应答未知时仍按原键核对，查不到轮次、TTL或普通异常不证明拒绝或可换键重发。

该能力仍要求同版标准宿主、实际公共AI数据／Client、原模型发布、企业分配、场景和预算政策。其他Core与公共诊断工作中心须提供其自己的当前政策消费者，不能借此加载Rental身份或假定模型可用。

## 持久任务的纯文本流式执行

[原模型输入生产者](src/runtime/model-input/task-model-gateway-input.source.ts)按服务端选择的场景和当前获权工作空间执行。开业诊断的普通纯文本输入优先核流式：先按原策略选定可用模型，再核同一配置、同一选择的 `text`／`streaming` 证据；如果同一模型没有可用流式能力，首次保存前保留原 `invoke`。输入一经保存，`mode` 参与原摘要；同一登记键的重读、复权、计数与派发使用该模式，已保存输入不会因配置变动或中断切换模式、模型或调用键。图片、音频、工具、结构化输出和携带隔离展示依据的内容沿各自原路径。

[调用登记](src/runtime/budget/prisma-gateway-invocation-bindings.ts)和[冻结输入计数读口](src/runtime/input-counting/input-counting-frozen.reader.ts)把模式绑定到原 Task／Run／Step／Invocation；流式派发继续经过唯一 Gateway、现有计量与原终态核验。

开业诊断的普通文本会从同一次真实流提供[临时预览](src/runtime/model-input/task-model-live-text.ts)。浏览器可在原 `task-result` 读取中显式请求 `includeLiveText: true`；[读口](src/runtime/conversation-task-result.reader.ts)核对当前受理、所属人、原 Task／Run／Step 和租约，只在没有正式结果时返回暂定文本。预览仅保留在执行进程内，不同进程可能读不到；终态仍从原结果读取。停止接收、文本暂不可用和调用失去应答均不能证明任务取消或业务已完成。

## 会话草稿的原文件回执

[会话接口](src/runtime/conversation.application.ts)的 `file-begin`、`file-read`、`file-complete` 复用[公共文件上传](../platform-server/src/modules/files/README.md)。[草稿权威](src/runtime/conversation.repository.ts)核当前获权员工、工作空间、已绑定能力、空闲会话及其修订。文件和原回执持久绑定该会话的准确受理键。同一个会话修订最多四个待上传或已完成附件，换受理键不会增加额度。

[文件适配](src/runtime/conversation-draft-files.ts)只为原有效暂存对象返回上传地址。创建失应答按原上传键读取；完成失应答按原会话读取，只有原冻结中或已完成才接受恢复请求。完成引用核对原文件、上传会话和真实冻结摘要，并明确 `material: not_read`。普通文件入口不能操作私有草稿文件。宿主须有标准会话与实际文件配置并显式启用 `draftFiles`。

`file-read` 可在会话修订推进、被占用、归档或 Core 已确认停新时按原上传键或上传会话查询。读取同时核原会话修订、受理键及当前本人、空间和 Core 权限。未过期但当前不能续传时，回执为 `upload_unavailable`，保留原定位并省略上传地址。只有仍空闲的准确原草稿且 Core 接收新工作时，原上传流程才可续签地址。`file-history` 在已确认停新时也可读取原受理中的附件资料。

在原对话的[草稿附件](../rental-core/admin/assistant/ai-operator/ConversationDraftAttachments.tsx)中选择「核对原上传」可直接查询原修订的回执。新上传在浏览器保留所选字节的 SHA-256，完成和恢复时交给原文件服务核对。回执摘要不一致时保留原定位，停止交付下载链接。

标准会话宿主只有在发布配置的 `conversations.draftFiles` 明确为 `true` 时才装配原租户文件集成和原操作日志。Rental 单 Core 和组合后台从[实际 API 的原会话能力读取](../../apps/rental-api/src/ai-assistant-host.ts)发现这些文件入口。读取核当前企业成员、经营空间和 Core 状态。上传与下载仍需原组织配置和当前资源权限；下载审计成功后才可交付链接。带附件的模型发送另需原场景材料读取与目的地授权。

Rental 营运工作空间的[原步骤开始](src/runtime/task-step-transition.repository.ts)、[原工具调用开始](src/runtime/runner/task-run-evidence.repository.ts)、[模型预算派发](src/runtime/budget/prisma-budget-ledger.repository.ts)与[明确接管操作](src/runtime/task-center-control-fence.ts)共用原 Task 事务锁。[审批建单](src/runtime/prisma-approval-consumption.repository.ts)、[通知设置](src/runtime/approval-execution/prisma-approved-settings.participant.ts)和[普通会员姓名修改](src/runtime/approval-execution/prisma-approved-profile.participant.ts)在各自的原业务事务中检查同一围栏，再写入业务对象及收据。已暂停、已接管或已取消的 Task 不派发这些新动作；原有收据与已在途结果仍沿原权限、原操作键查询和结清。浏览器接管命令仍需其余宿主接点和真实并发核验后开放。

接管、暂停、取消和续跑由服务端重新观察同一 Task 的原步骤、执行阶段、资源账和批准消费，按原控制操作号先查已有收据。待审批的准备阶段已有原确认收据时，不计为已发业务操作；未核清的操作会阻止续跑。兼容请求可携带原列表字段，但列表不参与授权或结清。目录仅向当前有控制权的成员投影这些定位，终了前还核控制权限；旧回执仍按原编号读取。

报价建单停在原确认步骤时，[续跑复核](src/runtime/task-approval-admission.application.ts)在同一 Task 控制事务核原选单、冻结请求、Proposal 和当前报价。报价过期、已被使用或摘要变化时，保留暂停或接管状态，并按原控制操作号保存拒绝回执。无法核清材料或当前权限时也保持暂停。复核只决定能否解除围栏；批准、建单及业务收据仍由原流程处理。

[审批建单结果和原任务历史](src/runtime/approval-execution/approved-order-original-receipt.ts)在当前订单读取权限下核对 Rental Core 的原建单回执。只接受冻结的批准请求、原操作键和同事务审批消费记录证明的订单；企业委托仍通过原商户委托读取。读取失败或证据不一致时保留待核对，不换键、不重发建单；撤权时拒绝读取。缺少 Core 原回执读取端口的宿主不能执行新的审批建单。

正式[会话受理](src/runtime/conversation.repository.ts)的 `request.attachments` 使用原文件回执引用，要求同一受理键、会话修订和模型选择。它与原请求、会话占位同事务保存，随原请求摘要核对；普通场景创建、改签和公开读取维持原合同。[内部材料读取](src/runtime/conversation-attachment-text.ts)按原请求、受理及当前权限复验已冻结对象，读取 S3 兼容存储中合计不超过 32 KiB 的 UTF-8 纯文本或 Markdown，返回未经信任的数据，不开放新下载路由。

[附件下载](src/runtime/conversation-draft-files.ts)的 `file-download` 接受当前草稿修订中的完成回执，或原会话和受理中仍保留的准确文件引用。所有路径重查当前登录人、工作空间、原文件与冻结摘要；通过原文件下载审计后，再核文件和所选存储配置。结果是最长 60 秒的 HTTPS GET 地址，不能跨轮次复用或作长期缓存。原任务超过启动期限并不等于资料已清除；只有原输入仍保留、会话未删除且读权仍有效时，才可从原受理重新签发。链接签发后可使用至自身过期，领取后的下载地址不进任务或模型输入。

重新打开旧任务时，`file-history` 按原会话、受理键和原输入定位核对同一份[原资料凭据](src/runtime/conversation.repository.ts)，只返回文件名、类型、大小和准确下载引用。资料被清除、权限失效或凭据不一致时返回不可用。这个读取不连接存储，不提供可下载地址，也不表示模型已使用文件；下载仍由 `file-download` 再核权并审计。两个接口只在配对启用 `draftFiles` 的会话宿主提供能力。

附件提交仍要求所选场景装配实际材料消费者和独立的模型外发授权。当前标准宿主未装配该消费者；带附件的发送在受理前不可用，Task 创建与模型网关也拒绝处理带附件的原请求。普通对话及原回执查询继续使用现有入口。

[附件文本材料](src/runtime/conversation-attachment-material.ts)与[原场景准备](src/runtime/scenes/original-scene-model.composition.ts)提供可选的开业诊断文本接点：只消费原会话完成回执绑定的 UTF-8 文本／Markdown，总原文件字节不超过32 KiB；原字节摘要、解码后的文本摘要及同一原输入一起冻结。重复准备与人工接续保留已有材料，缺原快照时拒绝重新下载替代。外发授权必须由受信宿主独立提供，核准确模型配置、当前目的地和组织政策；选择模型或读文件本身不能授予外发。

材料发布、提供方输入计数和正式派发共用[原输入来源检查](src/runtime/model-input/task-model-gateway-input.source.ts)，前后核当前原输入、会话／能力绑定、完成回执和冻结摘要。已保存成果通过[原结果读取器](src/runtime/scenes/original-scene-result.service.ts)另核当前文件读取权，允许原请求自然过期后的合法读取，来源撤销／删除／清除仍拒绝；历史读取不续期、不授执行权、不传输文件正文。该可选消费接点尚未装入标准宿主，不能据此声明附件已被模型使用。

## 人工报价修订与原记录

原TaskCenter的`plans`操作通过[计划读取适配](src/runtime/task-center-plan.reader.ts)复用公共TaskPlanObservationReader，要求同一所选数据库、当前原Task权限和原输入证明。原人类目标只从准确quote_goal请求投影，正文清理后不从模型或模板回填；保存计划不读取今天的模型或计划政策。Controller、Guard、OpenAPI与宿主审计声明共用封闭合同，仅接收taskId；该入口不领取租约、不准备输入、不调用模型或批准业务。新旧宿主未配对时明确不可用，原元数据／结果读口保持独立。

[标准会话的目标与版本图](src/runtime/core-conversation-goal-plan.ts)由原计划输入权威在同一所选数据库和 Task 事务中产生，存入原 Run 的计划 JSON。根 Task 的目标绑定只指向准确原输入；目标正文、金额或模型答案不会复制成新的计划事实。冻结范围、资源来源、能力／工具版本、Core 检查点和强制审批与原计划逐项核同，新 Run 不取得新的累计额度。既有未扩展计划不回填，已有计划不改写。

当前生产者仅支持原成功父 Run 的人工补充、模型修订及业务阶段继续。保留节点须关联准确原 Step 和完整结果 Artifact，核原 actionId、输入指纹、内容摘要及计量；只有 resultRef 或成功状态不足以通过。已完成／unknown 节点的结构冻结由公共合同校验，失败或未知父运行不能通过本入口重派。任意局部重规划及整目标人工接管尚不由此生产者提供；完成条件由下述原证据读口核验，图和模板声明不代表已批准或已交付。

在[原对话计划](src/runtime/core-conversation-goal-plan.ts)发布新的只读分析轮次时，人工补充和模型修订会按当前 Core 能力清单、历次已核实成果和首轮资源账复核新计划。已有报价和建单步骤沿原业务检查点办理。已保存计划按原版读取。

报价原输入可明确选择 `saved_quote`（保存报价）或 `approved_order`（经审批建单），选择与原请求摘要一同冻结，修订不能省略或扩大已有选择。前者声明原报价保存条件，后者另外声明原审批建单条件；缺少选择的历史请求继续原业务流程，目标条件保持待澄清，不从模型文字推断。计划观察保留根 Run 的 `goalSpec`，未发布后继运行计划时仍可展示原目标与交付条件，不把当前 Run 的空计划解释为目标丢失。

TaskCenter的`verification`通过[交付条件读者](src/runtime/task-center-goal-verification.reader.ts)核保存计划已声明的条件，复用原Task结果仓储、当前来源复验模型读口及独立Core收据读口。它从准确原图选该能力的最新有效节点，不接受客户端的计划、条件、来源或证据。原结果的Step／Run／摘要与登记投影相符，并由原场景重新核事实、输入／调用及源ACL后，才记录“分析成果可读取”；原建单条件仅凭准确原Core收据核实，不能由Step成功或模型文字替代。

该读者现为[公共目标核验](../ai-native-server/README.md#目标结果核验的-core-接入)的 Rental 来源装配。登记历史 `0.2.2` 与标准 `0.2.3` 能力版本的分析、报价和订单证据及准确工具版本；后续 Core 版本须明确兼容登记。计划／步骤索引、Artifact 读取、单条件合同与交付前复读由公共层提供；报价和订单事实及 ACL 仍由本 Core 原读口负责。建单回执未读到时，可能或已记录有提交效果的终态仍待核对；已结束且原步骤无记录效果时，该条件可显示未达成，回执缺失不授权重试。交付前某个来源失败只撤下该条件，权限拒绝、身份范围变化或 Task／计划变化撤回整份观察。原 Controller、Guard、查询／响应和5秒读取窗口不变，未接入的 Core 不借 Rental 读取器获得权限。

已核实结果返回前再次核原来源和整份计划／Task水位，身份或依据变化拒绝交付混合观察。原输入清理在订单、开业和报价三场景均表示内容已清理，不从图回填；部分来源故障保留其他独立条件，但不得声称全部满足。[报价证据读者](src/runtime/task-center-quote-verification.reader.ts)按原请求或最新原回答定位 Core 报价操作；证据类型为 `original_input_core_receipt`，不伪造报价 Step。已过期的不可变报价仅证明曾保存，不恢复报价有效期或建单权。当前支持原分析成果、明确的报价保存及原审批建单条件；其他 Core／外部终态缺原参加者时不可核实。Controller、封闭 schema、OpenAPI、原 Guard 和所选宿主审计配对，沿原5秒读取边界，不扩大超时、领取租约、调用模型、批准、重试或更改 Task。实际数据库、耗时及业务链仍须所选宿主验收。

[报价修订组合](src/runtime/scenes/quote-reissue.composition.ts)继续使用原人工资格、候选核对、请求、报价、选单和审批流程。新请求继承旧请求保存的准确模型选择；模型、模板或企业限制不再允许时拒绝新工作，不换默认模型。旧请求过期不被续期，新请求取得自己的有效期和原记录，旧任务、旧提案及批准保持原位。

标准请求在原保存事务中复用[会话仓储](src/runtime/conversation.repository.ts)的创建和轮次关联算法，保存独立会话、不可变模板绑定、轮次及原修订标记。提交后才沿原入口创建Task和准备其策略；报价、选单、新提案与批准仍分别办理。已经提交的请求只能核对原标记和关联，不补建缺失绑定；旧标记按原格式读取。没有标准祖先的历史请求不被改绑成新模板。

[原请求仓储](src/runtime/task-request/prisma-original-request.repository.ts)在关联回调后重核当前原请求绑定；只写审计标记不能替代模型及模板检查。恢复读取核对原创建操作、轮次、请求摘要和模型选择，不创建任务、不重发报价，也不要求今天的模型可调用。新任务的准备状态还检查当前模板是否允许准确的`rental.order.commit`工具；读取／分析模板不会仅因任务策略存在就被标为可启动建单。此判断不代替实际Step、原批准、资源限制和Core执行围栏。

原报价确认及补充条件后的报价确认共用`prepareQuotePersistence`和`assertQuotePersistenceIn`。准备阶段核当前原请求／模板，Core落库前在自己的原事务复核同一绑定、报价工具、原参数／依据和期限；追加Proposal审批却缺实际报价审批消费者时保持不可用，参数确认不能冒充Proposal批准。补充条件的原Task／Run／回答谱系在最终事务锁定并重核，后来的问题、计划、运行或取消使旧材料失效。该受控路径不在最终参加者前隐式初始化经营配置，Core仍独占金额与库存计算、报价原键和提交。

对于明确 `saved_quote` 的原回答后继，[报价完成参加者](src/runtime/scenes/saved-quote-completion.ts)只允许尚未准备、领取租约或开始工作的后继 Run。它在 Core 新报价的同一事务内关闭该 Run 和 Task，并通过原 CAS／事件保存准确输入、回答和报价见证；任一步失败一并回滚。原 Task 事务参加者在 Core 父锁之前进入，原正文 codec 对同一 native 返回同一视图，避免在 Workspace 锁之后升级 Tenant 锁；最后再次复验当前授权。累计资源与原计量必须可核，不生成模型调用、合成 Step、订单、批准或财务结清。

只保存报价的原请求拒绝新选单及建单。明确交付条件却缺原参数问题消费者时保持不可用，不能把模型结束当业务交付。普通直接报价仍只保存报价，不隐式关闭模型 Task。确认响应及独立历史收据读口分别返回完成已观察或未核实；查到报价但没有准确完成事件时不补写事件、不重报、不猜任务完成。失应答沿同一原操作读取恢复。

原[建单提案准备](src/runtime/approval-execution/approved-order-preparation.service.ts)按准确Step加入现有任务围栏；[批准消费参加者](src/runtime/prisma-approval-consumption.repository.ts)在Core原事务检查同一数据实例的会话绑定、准确工具和资源限制，再沿原批准消费与Core提交。独立原收据读取不进入这类新工作检查。原[确认执行器](src/runtime/approval-execution/approved-order-waiting.executor.ts)共用其已有输入结构和输出材料校验；成功材料只有原业务结果定位，仍须原订单结果读取证明，等待、拒绝、取消和unknown不会变成已建单。

## 本人任务历史与原收据

[会员姓名原收据](src/runtime/task-center-profile.reader.ts)从当前获权的原任务、首次运行和变更步骤定位业务操作，前后复核原变更、审批消费和业务回执。确认提交、结果未知和未观察到回执分别呈现。原决定只能证明审批状态。浏览器收到收据定位和版本，无姓名或原请求键，跳转会员详情前再核对任务修订。

显式启用普通姓名办理后，[任务事务](src/runtime/scenes/profile-task-transactions.ts)在原请求中核对当前人员、会员变更和任务归属。会员写入保留原变更修订检查和同事务审批消费。未知结果只能按原操作查询。

已装配的普通会员姓名场景通过[原会员对象权和创建回执](src/runtime/scenes/profile-original-read.authority.ts)读取本人任务列表、定位、快照和事件。场景与版本来自宿主，仍核当前工作空间、任务主属和原业务对象。短期执行策略到期不影响仍获权的历史，也不会因此续期。其他场景继续走其原读策略；列表只发布经复核的行和可读锚点。

[原审批决定](src/runtime/task-center-profile.reader.ts)重新核对同一 Task、初始 Run、步骤及原提案版本。按任务发现或读取精确历史收据时沿原 Guard 和所属对象读者，不进入新工作事务；按原操作键核对失应答仍走其独立路径。审批记录不证明姓名已更新。列出[订单或设置的原收据定位](src/runtime/task-center-business.reader.ts)时，在同一读取时限内再次核单份收据的业务权限：单份撤权移除该定位，暂不可用标明覆盖不全，Task 归属或修订变化拒绝整组读取。

## 公共事务出口

以下出口供宿主注入自己的当前主体、数据与业务参加者。其运行时依赖闭包只使用公共模块，原业务仓储继续拥有事务、锁、CAS、幂等及收据。

| 正式出口 | 使用方式与责任 |
| --- | --- |
| [request-binding](src/request-binding.ts) | `captureAiRequestBinding` 捕获原 ALS 身份对象及内容摘要，等待后以 `assertCurrent` 核对，退出时 `close`。它只绑定已经形成的请求身份，调用方仍须完成认证和当前权限检查。 |
| [task-transactions](src/task-transactions.ts) | `createAiTaskTransactionBoundary<Tx>()` 默认要求真实参加者。每个宿主创建一个实例，由请求参加者与所有相关仓储共用；`begin` 在首个 Task 锁前核原来源，嵌套调用沿同一事务执行 `verifyReference`，返回前执行 `revalidate`。嵌套等待完成时仍检查原持有租约，已退出的事务不能继续调用写回调。 |
| [platform-transactions](src/platform-transactions.ts) | `beginPlatformAiManagementTransaction` 绑定原 SaaS/operator 身份与宿主参加者。`createPlatformAiManagementTransactions` 复用原 `PlatformPrincipalAuthority.lock`，接收服务器登记的 `requiredPermission` 和同事务 `assertDataAvailable`，在最终数据等待后复核身份和期限。仓储必须在提交前调用返回租约的 `revalidate`，并在 `finally` 调用 `close`。 |

通用执行和模型运输继续从 [platform-server/ai-runtime](../platform-server/src/ai-runtime/index.ts)及 [platform-server/ai-gateway](../platform-server/src/ai-gateway/index.ts)取得原 Runner、Gateway 和错误类。宿主提供唯一财务账、Task 累计资源及真实业务执行端口，公共事务出口不会派发模型或自行建立事务。

[gateway-admission](src/gateway-admission.ts) 将公共租户调用接到[原准入和领取仓储](src/runtime/invocation-admission-persistence.repository.ts)。以当次公共租户 `identities` 及同一个严格 Task 边界组合，创建和领取必须在原事务中验证当前主体及已登记 Invocation。超时或失应答不允许再领取。原令牌的终态记录不要求新执行权。Rental 沿[原兼容入口](src/runtime/invocation-admission.repository.ts)保留工作空间及平台归属。

[公共租户 Gateway](src/public-tenant-gateway.ts) 将已发布文本步骤接到原 C03、路由、容量、准入和财务账。宿主用同一严格 Task 边界、请求权威及当前预算动作策略组装，把 `invocations`、`tools`、`dispatchEvidence` 交给原 Runner 测量。`model-configuration` 提供原配置和加密连接的执行读取。平台计费依赖同一原 Invocation 的有效费率与输入上限，BYOK 只记录原调用和实际用量。`recovery` 按原调用或预留定位，不重发；原未发和原用量各有独立证据与权限。HTTP、场景发布、能力证明生产和价格上限发布由正式宿主接入。

[公共协议注册](src/model-adapters.ts) 与 Rental 共用 [Chat Completions](src/runtime/chat-completions.protocol.ts)、[Responses／Messages](src/runtime/native-messages.protocol.ts) 和[受控 HTTPS](src/runtime/model-egress.transport.ts)。供应商端点和凭据来自原 Vault，协议编码、流解析、取消、错误、原用量及输入摘要保持在适配层。Rental 的[订单解释工具合同](src/runtime/rental-model-protocol-policy.ts)作为服务器贡献接入同一协议，保留原工具名、版本、参数规则及 Native 结果绑定。

现有 Rental 仓储沿 [Task 兼容入口](src/runtime/task-transaction-authority.ts)共享同一个公共边界实例。[部署准入适配器](src/runtime/rental-adapters/task-deployment-admission.ts)保留原 Rental 停新/控制读取，[平台管理适配器](src/runtime/rental-adapters/platform-management-transaction.ts)保留所选 Rental 宿主的原主体与 Tenant 父锁。只有这些显式适配器识别旧宿主兼容选择；所选请求失活后继续拒绝。

## 公共 Task 持久层

从 [task-persistence](src/task-persistence.ts) 调用 `createPublicAiTaskPersistence`，提供同一个实际 Client、当前动作权威、原输入核定和独立创建收据权威。`transactions` 与 Gateway 预算及所选任务参加者共用一个 `createAiTaskTransactionBoundary()`，不传旧宿主选装参数。新建任务和首次领取 Run 沿调用者当次权威进入同一事务，原来源在该事务中复核。旧 Rental 构造器继续使用原宿主事务边界与已保存身份，不更换 creationKey、fencingToken 或原结果指纹。

创建只保存 Task 和首个 Run。恢复读取和原租约控制按各自的当前动作权威执行；读取结果按原 Task、Run、Step、action 与摘要核定，未知不会交付正文。返回的结果只供已授权宿主进行后续来源和字段投影，不是可直接公开的 HTTP 响应。任务执行仍由原 Runner、累计资源、已发布工具及唯一 Gateway 装配。

[公共租户请求权威](src/public-tenant-task-authority.ts)从原 Guard 已核对的请求及签名会话建立租户身份，供 `task-persistence` 消费。同一 Client 的当前 Task owner、原动作政策、当前角色和期限必须同时通过。新建和领取 Run 使用原主体锁中的 Native 读取，提交前核原会话、数据、策略和注册来源。宿主明确给出入口权限、场景／对象的 `assertTaskAction` 与同事务 `assertReference`，并在请求结束关闭绑定。没有已发布场景或原政策时保持不可用；公共租户的空地点投影不能授予 Core 业务权限。

从 [task-resource-ledger](src/task-resource-ledger.ts) 调用 `createPublicAiTaskResourceLedger`，为同一 Task 使用原步骤数、调用数、活动耗时及输出字节账。宿主提供原计划上限、独立的原计划核账读取、当前请求或 Worker 的 Scope、原计量证据和同一严格事务边界。Scope 在写入时使用传入的原事务。`write` 核新执行资格，`settle` 与 `settle_released_run` 核原占用和当前控制权限。结清须核原 charge、证据及 Run fence。缺证据继续保留原占用，恢复不增加额度。此工厂供 Runner 持久参加者消费，模型金额仍由原 Gateway 预算账处理。

[task-runner-resources](src/task-runner-resources.ts) 把原计划、准备窗口、运行计时、原证据和资源账组合成原 Runner 的 `plan` 与 `resources`。公共租户可用当次 `public-tenant-task-authority.bind()` 的 `resourceScopes`。宿主用同一严格事务边界绑定当次 authority，`claimRecoveryRun` 和 `releaseRun` 也须传入该 authority。计划和准备核验收到事务参数时在该事务读取；`bindEffectEvidence` 用同一个计时观察器构造原证据读取器。恢复只在 `recovery_time` 核到当前原租约和恢复策略后记本次观察耗时，结清原步骤用原证据。步骤转换、实际工具执行和 Gateway 由宿主的已注册参加者提供。

[task-steps](src/task-steps.ts) 复用原 Step 登记、转换、CAS、事件及原动作 ID。宿主提供已发布工具和版本的闭集、当前登记／重开权威、原转换证据与独立 `read_step_terminal` 权威。写入和原证据校验沿同一严格事务，提交后用当前读取权决定是否交付，丢应答或撤权不重做原动作。`createPublicAiTaskRunnerStepPorts` 将原回执接到 Runner 的 lease 和 step revisions；人类确认的具体参加者及实际模型／业务动作由原宿主组合。

[task-measured-effects](src/task-measured-effects.ts) 把原持久化效果、计量和累计资源接到同一 Runner。执行前保存原开始标记，以原单调时钟和实际正文 UTF-8 字节计量；工具等待不占用数据库事务。恢复只读原 Artifact 和计量，缺计量仍待核对。模型步骤须提供原调用准备和同一 Gateway 账本的 `readDispatch`，按已保存的原身份、调用、预占及派发事实结清。宿主提供当前登记和调用权，行业批准与原业务交易仍在原业务参加者内。

## 公共模型配置

宿主从 [model-configuration](src/model-configuration.ts) 创建租户或平台的持久配置工厂，提供自己的当前动作授权、SecretBox、同一所选 Prisma Client 和显式事务参加者。租户配置上下文允许只有 tenantId、actorId；invoke 仍要求业务 workspace 及其授权。调用 `registerScope` 建立原 canonical TENANT 或 PLATFORM 元数据后，再使用返回的 `configuration` 读取、保存及核对原 operationKey。元数据注册和配置保存分别拥有原事务，元数据存在不表示模型可调用。

[tenant-configuration-transactions](src/tenant-configuration-transactions.ts) 的 `createTenantConfigurationTransactions` 通过原 PlatformPrincipalAuthority 锁定租户、账号、角色和会话。requiredPermission 来自宿主登记，assertDataAvailable 在同一事务核所选 AI 数据，最后一次数据等待后再次复核会话和权限。此公共参加者接受无业务 workspace 的租户请求，Core 范围由该 Core 的参加者处理。

[租户仓储](src/configuration/tenant-model-profile.repository.ts)和[平台仓储](src/configuration/platform-model-connection.ts)沿原加密、Profile CAS 和操作收据保存，提交前重核租约并在 finally 关闭。提交应答不明保留 unknown，按原键读取；公共工厂缺参加者时不可用。原 [Rental 租户构造器](src/runtime/tenant-model-profile.repository.ts)及[平台构造器](src/runtime/platform-model-connection.ts)只连接原宿主参加者，所有保存共用上述仓储实现。

[execution-context-validation](src/execution-context-validation.ts) 使用原公共上下文 schema，保留 strict 校验且不修改输入。配置、用量和模型目录合同分别由 [platform-contracts/ai-usage](../platform-contracts/src/ai-usage.ts)及[ai-provider-discovery](../platform-contracts/src/ai-provider-discovery.ts)提供，shared 旧出口再导出同一对象。

### 选装 SaaS 模型设置

[公共设置模块](src/public-platform-model-settings.ts)从 `@rental-os/rental-legacy-ai-server/public-platform-model-settings` 提供原目录、配置读取、原键收据、保存和能力证据五条路由。它使用同一 `PlatformServerModule` 的签名 Auth、原 Guard、SecretBox 和数据库对象。保存沿原会话/租户/角色锁，在 Profile、凭据库和原键收据的同一事务里复核相同 Scope、当前权限和所选数据。Scope 注册也使用原事务租约；签名会话的根读取在事务前及提交后进行。能力只读观察复用原探测收据和财务事实的核验；既有证明缺失、配置失效或伪造记录不会成为可用能力。

宿主选用此模块时，将 `withPublicPlatformModelSettingsHttpAccess(existingCoreHttp)` 作为原 `PlatformServerModule.register` 的 `coreHttpProvider` 结果，并用 `createPlatformModelSettingsOpenApi(document)` 合入同版文档。`PublicPlatformModelSettingsModule.register({ imports, inject, useFactory })` 的 `imports` 复用同一个已登记平台模块，`useFactory` 给出原数据库及 `assertDataAvailable`。可从[公共数据装配](../ai-native-data/src/public-data-admission.ts)沿选定归档、原锁和物理/原迁移观察构造该函数，接同一原 Client 或当前事务。首次安装作业显式选用公共 AI schema，并沿受权角色维护入口登记 `PLATFORM_AI_MODEL_SETTINGS_PERMISSIONS`；选择模型设置本身不会授予角色。

[原平台后台](../ai-native-admin/README.md#组合原平台模型配置)沿 `platformAiPage` 接现有页面和会话，默认公共启动由宿主维护者按所选数据与许可装配。旧全量构建继续沿原 Rental-AI 组合。

[公共平台财务模块](src/public-platform-finance.ts)使用同一个 Auth、Guard、Client 与数据准入，提供平台预算读取、保存和原操作收据，原费率审阅和原收据，以及额度队列、人工审批和原决定收据。[公共安装说明](README.public.md)列出 API、Guard 和同源 OpenAPI 的装配入口。预算政策、费率记录和额度采用原表；提交未知按各自原键读取，Gateway 预占、Task 累计和租户空间分配仍由各自原消费者控制。

### 选装公共租户 AI 设置

从 [`public-tenant-model-settings`](src/public-tenant-model-settings.ts) 取得 `PublicTenantModelSettingsModule`、`withPublicTenantModelSettingsHttpAccess` 和 `createPublicTenantModelSettingsOpenApi`。原六个设置动作继续复用同一个 Controller、注入令牌和请求合同。公共租户身份使用已有 `system:params:manage`，由签名会话确定租户和操作者，使用 `TENANT` Scope，无经营空间依赖。保存须携带原 `operationKey`；配置、默认 Profile、密文及收据在原 CAS 事务中提交。写入时以同一事务中的主体租约和数据观察复核权威，响应交付前再核当前会话。

组装时传入同一个公共服务模块与数据库模块，工厂返回 `{ db, assertDataAvailable }`。已有 SaaS 模型／财务 OpenAPI 时，在其后合入租户文档。供应商目录和协议识别复用原受控模型出网与响应限制，只返回候选元数据。设置不启用任务、验证模型能力、授予额度或消费业务 Core。旧 Rental 设置仍核原经营空间，历史操作按创建时的主体与空间读取。实际宿主和后台须显式选择这些接点。

### 公共发行构建

[公共包清单](package.public.json)发布已拆公共出口，[公共 TypeScript 工程](tsconfig.public.json)编译实际 JS 和声明。按[公共安装说明](README.public.md)先核宿主专属 Client，再由[公共装包入口](public-package.cjs)从同次输出收集所有出口及所需依赖文件。旧混合包继续使用原 `package.json`、构建和历史数据锁。

从固定源码独立构建公共服务时，先调用 `projectPublicAiServerSources(sources, ts)`。它按原公开出口及[选装入口清单](public-source-entries.json)选择 TypeScript 的传递依赖，并返回该次构建专用的 `package.json` 和 `tsconfig.public.json`。宿主用该配置和同一 115 模型 Client 编译，再把同一份投影与编译输出交给 `assemblePublicAiPackage`。原清单与原构建继续提供已有出口；附加入口只随实际编译了它们的产物交付。

附加出口提供[原提案、批准和消费](src/approval-persistence.ts)、[知识存储](src/knowledge-persistence.ts)、[平台正文保留](src/platform-retention.ts)和[Task 事件观察](src/task-observation.ts)，以及给 Core 宿主使用的[窄事务及结果参加者](src/runtime/public-rental-adapter-ports.ts)。宿主注册原对象 ACL、批准依据、文件来源和同事务业务效果后，才能开放相应入口。Rental 工具枚举及效果确认继续由 Rental 注册，公共投影不携带 Rental 或旧 Shared。旧导入与历史收据沿原兼容包装器。

当前同仓 [AI 宿主](../../apps/rental-api/src/ai-app.module.ts)显式选择 AI 数据贡献，由[同实例装配](../../apps/rental-api/src/ai-composition.ts)提供原 Auth、Guard、Core、数据库和文件权限。只有该宿主[实际登记并审核的处理器](../../apps/rental-api/src/ai-http-policy.ts)才发布为可调用能力；工厂、类型或合同存在不等于该宿主已开放全部 AI 路由。

[批准订单授权桥](src/runtime/approval-execution/approved-order-route.authority.ts) 在进入隔离 Guard 前捕获原请求权威；完整 Guard 和身份一致性通过后，准备、读取与执行回调恢复同一原 ALS store。原 Task/批准/Core 事务和幂等仍由真实参加者裁定，失应答保持 unknown，不按新键重发。

Task 准入与人工批准/重新准备复用[同一服务政策读取](src/runtime/task-service-admission.ts)。现代 BYOK 的平台金额为零或未配置时，仍核服务开关、场景政策、凭据配置和计划期限；平台付费与旧政策继续按原金额及层级门槛核定。人工批准在其原事务中读取这些政策，并将配置和计划修订绑定到确认依据，独立人工权限、提交前复核和批准消费由原服务执行。

Core 停用后的已有回答及模型结果核对，由宿主 [只读处理器闭集](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-http-policy.ts) 明确开放。原读取器仍执行当前主体、Task/Run 来源、原键和对象权限检查；缺结果保持未知。读取不创建任务、不领取新调用、不恢复模型执行，也不恢复已撤销的成员权限。

TaskCenter的`workspace`读口由[原任务定位读取器](src/runtime/task-center-workspace.reader.ts)验证Task、原请求轮次、本人会话和不可变Core模板，仅返回同源导航合同。Guard／同源OpenAPI／宿主只读清单须一起登记；缺真实会话参加者时明确不可用，不能以URL补造授权。任务列表的状态集合、搜索、时间及最近定位保持原owner和逐任务政策，全部筛选参与游标摘要。

[原模型调用读取器](src/runtime/model-input/task-model-observation.reader.ts)仅在原结果及来源已经获权后读取原artifact→Step→冻结输入→Invocation。它投影原配置修订及安全模型信息，不读当前profile、凭据或新价格，也不推断已结清。Invocation的intentHash与Step输入指纹职责不同，不能互相替代。旧宿主缺可选参加者时保留原结果读取；缺记录不表示无消耗，损坏关联拒绝投影，费用仍由原账读取。

调用投影仅在 `result`／`task-result` 查询明确携带 `includeModel: true` 时读取并返回。旧查询不新增model字段，避免破坏旧关闭schema的读取器。查询选项从[同源会话合同](src/runtime/conversation-contract.ts)沿[原结果选择器](src/runtime/conversation-task-result.reader.ts)传到TaskCenter；原admission读口仍只接受三字段引用，没有模型选择、任务重发或新计量。

原报价进入选单建单流程后，[模型祖先读取器](src/runtime/conversation-quote-result.reader.ts)按准确 Task／Run、已登记订单步骤、选单、已消费回答／问题及原报价收据定位保留的模型答案。该定位也适用于业务步骤结束后；不要求审批仍有效，不续报价或请求期限，不把当前业务状态当成模型结果。原模型结果及对象权限继续由 TaskCenter 读取器核验，建单成功由[独立业务收据读取器](src/runtime/task-center-business.reader.ts)证明；批准、当前执行权和资金／履约状态不能由这条历史链推断。

## 入口与调用方

| 入口 | 职责与边界 |
| --- | --- |
| [runtime/ai-native-application.providers](src/runtime/ai-native-application.providers.ts) | 原请求与服务工厂的装配入口。公共包、Rental 以及宿主提供原实例；配置、当前权限及真实依赖决定每项能力是否可用。 |
| [runtime/rental-adapters](src/runtime/rental-adapters/prisma.service.ts) | 旧类令牌与窄类型接点。适配器不构造第二个数据库、Auth、Core 或业务状态。 |
| [runtime/task-transaction-authority](src/runtime/task-transaction-authority.ts) | 所选宿主的任务新写在原事务内核 Tenant / Core / 原来源；嵌套调用必须沿同一事务和任务。旧已派发结果继续按原 lease、dispatch token、收据和 CAS 收口。 |
| [runtime/task-start-admission.composition](src/runtime/task-start-admission.composition.ts)、[原场景事务](src/runtime/scenes/original-scene-transactions.ts) | 报价澄清、开业诊断和订单解释沿原请求工厂启动；保留 Guard 形成的身份，在原 Scope/Task/Plan 写入前进入同一 Auth/Core/业务来源参加者。 |
| [runtime/task-input/prisma-task-input.repository](src/runtime/task-input/prisma-task-input.repository.ts) | 保存原回答与收据。单模型续答同事务登记无租约的后继 Run，显式续程执行前复验当前权威并领取租约。嵌套原收据观察使用只读 RR 快照；写入与取消见证仍由原 Serializable 事务及 CAS 裁定。 |
| [runtime/client-scene.composition](src/runtime/client-scene.composition.ts)、[客户资料与任务事务](src/runtime/scenes/client-selected-transactions.ts) | 所选客户入口保留原 ClientAuth 对象与请求 ALS；同一事务先核会话/Tenant/Core，再核本人订单、目标/报价参数、发布资料与 Task。报价准备和确认尝试各绑定原材料及政策，提交前复核原 Core 规范化结果。参加者仅支持明确登记的场景，不创建营运权限或第二个任务。 |
| [原场景策略](src/runtime/scenes/request-bound-scenes.application.ts)、[计划策略仓储](src/runtime/runner/prisma-task-plan-policy.repository.ts) | 配置策略在原 Auth/Tenant/Core 与业务来源核验后提交 CAS/审计；读取只观察原策略，不占用任务或派发模型。 |
| [runtime/task-provider-dispatch](src/runtime/task-provider-dispatch.ts) | 在 Vault 等待之后、唯一模型运输之前复核当前任务权威；短事务结束后才执行原外部调用。 |
| [runtime/privacy/prisma-ai-body-storage](src/runtime/privacy/prisma-ai-body-storage.ts) | AI 专属正文视图保留原事务和原密文规则；只按真实所选 Client 的模型关系编解码，不能借默认 Client 的其他 schema。 |
| [runtime/contracts/http-openapi](src/runtime/contracts/http-openapi.ts) | 原 AI 操作及其 schema 的单源合同。独立宿主只发布实际挂载范围，并保留未完善的原合同缺口。 |
| [business-events/prisma-business-failure-outbox](src/business-events/prisma-business-failure-outbox.ts) | `PrismaBusinessFailureOutbox` 参加原检查、退款、通知事实事务。真实失败才写出箱，存储失败继续使业务事务失败；沿用原去重与历史事件失效规则。 |
| [business-events/return-exception-source](src/business-events/return-exception-source.ts) | `returnExceptionSource` 核对原检查版本、唯一异常 ID、原审核状态和来源指纹。缺历史依据不补造失败事件。 |
| [privacy/notification-draft-reader](src/privacy/notification-draft-reader.ts) | 校验原草稿、不可变元数据和 `AiDataErasure` 收据。`createNotificationDraftBodyRetentionReader` 仅使用 `aiDataErasure.findUnique`，不写入正文或删除账。 |
| [privacy/retention-policy](src/privacy/retention-policy.ts) | 原 `AI_RETENTION_POLICY` 与 `retentionDeadline`。策略版本、期限和未决效果约束保持原值。 |
| [task-errors](src/task-errors.ts) | `AiTaskRepositoryError` 的唯一类身份，供旧仓储与独立读取器共同抛出和识别。 |
| [knowledge-fingerprint](src/knowledge-fingerprint.ts) | 原 `fingerprint`：对 `JSON.stringify` 的结果取 SHA-256，保留属性顺序。它与正式 `requestFingerprint` 的排序语义不同。 |

完整 Rental 宿主把同一个 `PrismaBusinessFailureOutbox` 实例交给事实仓储，事务参加者直接使用收到的 transaction。检查、退款和通知链需要真实 AI 表及该实例；不能用空函数、内存替身或缺省成功填补。原 `fulfillment` / `opening` 扩展仍由 `BusinessFailureResourcePorts` 提供真实业务观察和存储能力，提取并不替宿主补齐这些端口。

人工回答保存与执行续程分开处理。Core 撤权后可按原收据权限核对已保存回答，恢复当前授权后才可显式续程；重复续程不追加模型调用。每次派发复用唯一 Gateway 预占和结算，任务累计用量不重置。只读观察不取得对原提交事务的隐式共享锁，也不授权写入或重发。[原事务用例](test/original-scene-transactions.test.cjs) · [原执行与续程用例](test/original-scene-execution.test.cjs)

客户的原任务模型启动、恢复、输入读取/保存、同 Task 续程与输入收据，复用 [客户请求应用](src/runtime/scenes/client-request.application.ts)、[标准客户场景](src/runtime/scenes/standard-client-entry.application.ts)和[原执行组合](src/runtime/scenes/client-task-execution.composition.ts)。事务参加者保留原 ClientAuth/请求身份、本人对象、当前发布与政策；Vault 读取后仍复验当前权限，失效时不发送模型请求。续程沿原任务与累计资源、同一 Gateway 预占/结算；unknown 只按原调用/holder/收据核对。宿主仅挂载明确选定方法，这些工厂方法不自动发布全部旧客户报价或 booking 操作。[客户同事务用例](test/client-selected-transactions.test.cjs)

客户明确选择目标候选后，经[原报价准备](src/runtime/scenes/client-quote-preparation.composition.ts)保存参数，再独立确认同一材料哈希。[原报价适配](src/runtime/client-quote-original.composition.ts)在每次 Guard 复验后回到所选宿主的原请求身份，使用原 ClientApi/Core 报价与原操作收据。确认尝试只有首次保存成功且收到回执后才允许派发一次；丢失应答或重复确认沿原引用核对。参数准备、报价保存与 Booking/订单提交分别办理，停新后的精确读取不授予新的准备或确认。

客户 Booking 使用[原草稿仓储](src/runtime/scenes/prisma-client-booking.repository.ts)保存创建、明确选择、转接及提交状态。同一原 Serializable 事务在 Draft 或材料写入前核 ClientAuth/Tenant/Core，在写入后复核原材料、政策、发布及期限。页面受理和提交尝试通过[限定事务参加者](src/runtime/scenes/client-selected-transactions.ts)保存，外部材料写入仅接受当前 Draft 所属事务。原 Guard 复验后恢复同一请求身份调用 ClientApi/Core；只有首次尝试提交得到回执才派发订单，重复或失回复只核原收据，submitted 仅表示页面请求已受理。原订单事务在首个 Tenant 锁前取得同一客户会话租约，再核独立政策、渠道发布和原 Draft/受理/attempt；订单、报价消费与幂等收据写入后再次复核材料及期限，失败整笔回滚。原收据使用独立读取政策，过期和停新后的读取保留本人及渠道隔离。

[Booking 跨渠道转接](src/runtime/scenes/client-booking-transfer-host.ts)由原签发/消费仓储保存短期引用，目标端重新通过 ClientAuth 后只绑定同一客户、空间和原 Draft。双方政策按固定渠道顺序锁定，ClientAuth/Tenant/Core 先于 Draft 锁，原材料正文保留源渠道绑定。目标端消费后沿原受理、唯一 attempt 和 Core 幂等键提交，较短的转接期限在订单事务末次等待后仍须有效；历史签发/消费收据不延长期限或重新派发。

员工图片/语音识别从[原请求工厂](src/runtime/inspection-assist/inspection-assist.composition.ts)进入[标准识别组合](src/runtime/inspection-assist/inspection-standard.application.ts)。所选宿主保留最初 Guard 形成的请求身份，资源授权仍复核当前员工、空间、地点、订单及检查阶段；旧宿主继续使用自己的隔离身份作用域。冻结输入、Task 创建、显式执行、原结果引用及[调用账务](src/runtime/staff-inspection-accounting.composition.ts)各有独立入口，执行复用原 Gateway 单账和累计资源。结果保存只追加待核候选，人工采用/更正和原 Core 履约提交分别办理。独立宿主从[精确处理器清单](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-http-policy.ts)发布上述操作，员工端通过[原运输工厂](../rental-core/clients/staff/inspection-transport.ts)读取和确认。

租户预算经[原管理应用](src/runtime/budget/budget-management.application.ts)和[租户 Controller 包装](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-budget-http.ts)进入同一设置服务。所选宿主保留最初 Guard 的请求身份，配置 Scope、政策 CAS/收据及平台费率采用的原事务先核 Auth/Tenant/Core，写入后复验当前权威；丢失提交应答只核对原操作。BYOK 保留调用与 Token 单位约束，租户自定费率入口继续拒绝。平台管理方法沿独立平台授权宿主办理。

[价格历史工厂](src/runtime/budget/gateway-pricing-request.composition.ts)只按当前管理权限读取原价格、采用和输入上限依据，输入上限另核同一调用主体、空间和内容摘要。宿主以精确处理器闭集保留停新/Core停用后的原收据读取，撤权或身份变化仍拒绝。设置和历史接口均复用原 shared/DTO/OpenAPI；它们的挂载不启用模型执行，也不替代租户 AI 服务设置中的平台额度申请与空间分配。

租户能力检测由[原请求工厂](src/runtime/text-capability-probe-request.factory.ts)承接准备、原请求发布、Task、策略、执行、历史及账务十九个操作。[能力事务参加者](src/runtime/text-capability-probe-transactions.ts)从原请求绑定同一 Task/Run/Step，在原写事务中先锁当前 Auth/Tenant/Core，再核部署准入、空间、原输入及任务，提交前复验权限和期限。显式启动复用原 Gateway 和财务单账，原调用观察与供应商验证证据分别保存；模拟结果保留未验证状态。

`readCapabilityReceipt` 可能保存能力证据，按写入处理。手动释放和核账仅消费原调用的未派发或用量事实，并在原账务事务中复核当前主体及任务关联；已派发调用的自动计量与结算继续由原善后路径负责。完整的停用配置保留原八项读取，原收据不授权新发布或派发。启动与恢复从原请求的服务器响应观察断连，正常 body 完成不会触发取消，返回结果仍交宿主处理。

[平台能力检测](src/runtime/platform-capability-probe/platform-capability-probe-request.factory.ts)保留所选宿主最初 Guard 的 SaaS 身份，区分查看与管理权限。[平台探测事务参加者](src/runtime/platform-capability-probe/platform-probe-transactions.ts)将原 input/Task/Run/Step/调用键绑定到原事务，并在提交前复验。唯一 Gateway 财务账与 Task 累计资源保持原职责；失应答只沿原键核对。平台探测仅在首个 Run 且整 Task 无补充输入时读取空输入历史，供应商派发还要求 PLATFORM/OPERATOR/SAAS_ADMIN 和 ai.capability.text 的原关联；不完整租户上下文拒绝进入平台分支。

[工作空间隐私入口](src/runtime/privacy/retention.controller.ts)及[平台保留 HTTP](src/runtime/platform-retention-http.ts)沿用原清理、收据及收据列表合同，宿主提供当前 Guard 请求范围。[公共平台保留](src/platform-retention.ts)的 `observe` 只读；`maintain` 的清理和正文保护在同一 Native 先锁当前主体及所选数据，再锁 Scope／内容，提交前复核。存在未决财务或业务效果时仍保留正文。清理失应答后读原删除收据，正文保护失应答后可重看同一游标，已保护正文保持原密文。正文保护、恢复清单签发及重放仍由宿主显式调用。

经营政策由[原请求工厂](src/runtime/automation/human-automation-policy-request.composition.ts)进入[政策管理服务](src/runtime/automation/human-automation-policy-management.service.ts)。所选宿主保留最初 Guard 的请求身份，内部配置权限核验先由原 Guard 填充自己的验证作用域，再核当前主体与范围。确认授权和政策写入共用原事务，复用 Auth/Tenant/Core 参加者、政策 CAS 和原操作键，提交前复核当前权限及所有嵌套准备的期限。

发现、预览与原收据读取不签发执行权。显式准备和提交记录政策边界，重复或丢失提交应答沿原键核对；原影子/人工确认约束、过期政策停用及旧宿主兼容路径继续由原管理服务裁定。直接消费者是[经营政策客户端](../rental-core/admin/task-center/api/aiAutomationPolicies.ts)，宿主从[实际处理器](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-http-policy.ts)发布十个操作及三项停用后原读取。

经营待办的[原请求工厂](src/runtime/automation/human-automation-request.composition.ts)分别接收营运和员工二十个操作。所选宿主保留最初 Guard 的同一身份对象，内部业务 Guard 复验后经原受控桥返回该请求，供 Core 核定原资源。[候选服务](src/runtime/business-events/business-failure-candidate.service.ts)、[持久批次](src/runtime/business-events/pending-candidate-batch.repository.ts)和[Task 创建](src/runtime/automation/automation-failure-task.service.ts)继续使用原 Outbox、输入和 Task 仓储。

[经营事务参加者](src/runtime/automation/human-automation-transactions.ts)分别加入各个原事务，在候选、输入或 Task 锁前核当前 Auth/Tenant/Core、部署准入和原订单。创建 Task 复用原创建仓储的事务，保留 `creation_unknown` 与原 Task/Run。人工授权和[反馈/关闭](src/runtime/automation/human-automation-review.service.ts)沿原 CAS 和操作收据提交，最后一次授权等待后同步核期限与原政策发布指纹，撤权或发布变化使当前事务回滚。

直接消费者为[经营待办客户端](../rental-core/admin/task-center/api/aiAutomationReviews.ts)的十六个方法，写入应答不明沿原操作读取。每端停新/Core停用后的读取闭集是 `readPendingBatch/readCreation/readQueue/read/forEvent/operation/readGrant`，`readCandidate` 因可能更新过期标记归写入。解释由[独立解释应用](src/runtime/automation/automation-explanation.application.ts)承接原 Task 的读取、准备和明确启动，其当前事务依赖由同一 provider 注入。离线验证沿[原事务入口](test/original-scene-transactions.test.cjs)及原前端工厂，SQL运输与回滚替身的范围独立于真实 PostgreSQL 17 和宿主验收。

当前租户页面的额度申请、空间分配及调用记录经[租户额度 Controller](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-credit-http.ts)进入[原额度服务](src/runtime/budget/ai-credit.service.ts)。所选宿主绑定最初 Guard 的同一 ALS 身份，申请与分配在原事务中复用[Auth/Tenant/Core 参加者](src/runtime/tenant-model-config-transactions.ts)，提交前复验权限，丢应答只核原操作收据。历史调用在有界快照中读取原 invocation、usage 和账务依据，BYOK 不生成金额，缺用量不补零，查询和游标继续核当前租户及空间范围。平台批准保留独立管理授权与原增额语义。

[平台模型设置](src/runtime/platform-model-settings.application.ts)保留所选宿主最初 Guard 的原请求身份，继续由原平台配置权威区分查看和管理权限。Scope 初始化及[加密配置保存](src/runtime/platform-model-connection.ts)的原事务通过[平台事务参加者](src/runtime/platform-management-transaction.ts)锁定当前 SaaS 主体、会话和所选数据依据，提交前再次复核。未选择独立宿主时沿原隔离请求作用域。目录和能力证据按有界查询读取，保存保留原 CAS、操作收据及未知结果语义；前端通过[同源客户端工厂](../ai-native-admin/src/platform-model-settings/platformAiSettings.ts)消费五个操作，写请求关闭认证刷新后的自动重发。

[平台预算设置](src/runtime/budget/platform-budget-settings.composition.ts)与[费率审阅](src/runtime/budget/platform-reviewed-gateway-price.service.ts)通过同一管理应用接入所选宿主，保留最初 Guard 的 SaaS 请求身份。政策 CAS 与原操作收据、不可变费率记录在各自原事务中取得平台事务参加者，写后复核当前权威。[平台预算 Controller](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-budget-http.ts)分别声明三读两写，原前端客户端使用相同公共合同。

[平台额度审批](src/runtime/budget/ai-credit.service.ts)复用同一额度服务和原账本，由[平台额度 Controller](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/ai-credit-http.ts)挂载申请列表、批准决定和原决定读取。目标租户来自持久申请，管理租户与目标租户按固定顺序锁定，再由原平台参加者锁定主体和会话。新增批准在同一事务复核目标状态、CAS、原操作键及金额上限，提交前再次核权；已提交的同键决定允许在目标冻结后按当前平台读写权限核对，金额只增加一次。

Rental 的通知缓存和草稿仓储通过 `@rental-os/rental-core/notification-draft` 消费以下组合：

```ts
const retention = {
  state: notificationDraftRetentionState,
  receiptId: notificationDraftRetentionReceiptId,
  createReader: createNotificationDraftBodyRetentionReader,
} satisfies RentalNotificationDraftRetention;
```

读取正常未删除草稿时允许返回 `null`；已删除草稿必须能核对真实删除收据。缺表、缺收据、跨空间、错误来源哈希、超前删除时间，以及已记录删除但恢复了旧密文的行都保持不可用。读取不会重放删除或修改恢复结果。

## 数据与兼容归属

宿主选择 [公共数据](../../apps/platform-api/prisma/schema.prisma)、[Rental 数据](../rental-core/prisma/schema.prisma)及 [AI Native 数据贡献](../ai-native-data/README.md)，使用其组合生成的唯一 Prisma Client。生成和数据准备属于宿主，版本、锁和物理观察仍按正式数据部署流程裁定；本包不执行迁移、不声明数据库已就绪。

首次源码构建先由[纯schema准备入口](../../scripts/prepare-selected-prisma-schema.cjs)选择 `--mode rental-ai --output <apps/rental-api下尚不存在的直接子目录绝对路径>`。宿主独立生成该248模型schema的 `generated/client` 后，再从仓库根设置绝对路径并构建；准备schema不依赖业务 `dist`，也不等于已生成Client。

```powershell
$env:RENTAL_PRISMA_CLIENT = (Resolve-Path 'apps/rental-api/generated/client/index.d.ts').Path
npm run build -w @rental-os/rental-legacy-ai-server
npm run lint -w @rental-os/rental-legacy-ai-server
```

build/lint 使用[显式所选Client编译器](../../scripts/build-selected-prisma.cjs)的 `--mode rental-ai`；同一绝对变量传递给 Rental 前置构建。CLI也可传 `--project tsconfig.json --client <index.d.ts>`，lint 增加 `--noEmit`。它读取既有真实声明及同目录schema，核原Task、请求和Invocation等模型，不生成默认Client、不读 `.env`、不加载Client运行值或连接数据库。缺生成物、默认模板和选择冲突均明确失败；包原rootDir及出口保持，输出声明仍由消费者同一所选Client解析 `@prisma/client`。

旧组合 `apps/api` 的241模型具有原AI模型，可在明确设置 `RENTAL_PRISMA_LEGACY=1` 并指定本仓库原默认生成声明时构建兼容包；另核其schema与原源码一致。独立宿主拒绝该兼容模式。[所选编译回归](../../tests/selected-prisma-build.test.cjs)仅在测试进程内生成官方声明验证161/247/241边界，不是生产生成入口，也不替代真实磁盘构建或部署验收。

独立镜像沿[Rental构建说明](../rental-core/README.md#使用与构建)的[宿主打包入口](../../scripts/package-rental-host.cjs)，显式选择 `--ai enabled` 并追加 `--ai-data-package <完整固定AI数据包绝对目录>`；同时提供原含AI的prepared目录、完整Rental包、公共41与所选248声明。打包消费已经构建的本包 `dist` 与宿主 `dist-ai/ai-main.js`，核完整AI数据包摘要及原58份迁移；缺包、错模式、缺实际运行出口或不同schema均拒绝。Linux镜像内按原锁生成两个专属Client，当前打包不安装、不执行Docker、不迁移，结果始终区分 `imageBuild=not-run` 与 `deployment=pending`。

Runtime 的兼容[出箱入口](src/runtime/business-events/prisma-business-failure-outbox.ts)、[归还异常入口](src/runtime/business-events/return-exception-source.ts)、[Task 仓储错误](src/runtime/ai-task.repository.ts)和[保留策略](src/runtime/privacy/retention-policy.ts)继续使用迁入后的同一对象，保留错误 `instanceof` 和出箱 Symbol 身份。

原 [通知正文维护者](src/runtime/privacy/retention-notification-draft.ts)继续拥有授权重查、scope 锁、未决效果核对、原密文校验、正文 CAS、快照清理和删除账写入。它复用本包的 reader、`metadataSchema`、`sameReceipt` 及原 ID / scope / hash 校验；这些纯函数不授予清理权限。维护服务、知识服务、任务执行器和模型财务账使用迁入的原实现，旧路径不保留第二份逻辑。

Prisma 的类型由宿主所选 schema 生成。SQL、Decimal、空值单例和错误类使用 [公共 Prisma 运行值](../platform-server/src/prisma-runtime.ts)；本包不要求生成 `node_modules/.prisma/client`，也不在运行时重定向 `require`。

原 [业务事件合同验证](../../tests/ai-native-events-contracts.test.cjs)仍经兼容入口消费唯一实现。[独立宿主权限回归](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/rental-api/test/ai-composition.test.cjs)检查真实 Auth、Guard、所选数据准入与知识文件 ACL。离线核验使用本仓库原守卫、当前所选 schema 的官方 DMMF / 类型及事务 fixture；真实数据库约束、迁移、外部投递和正式宿主运行分别验收。
