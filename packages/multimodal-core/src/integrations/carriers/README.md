# 承运商双向业务接口

本目录交付 MM14 的连接管理、持久交换引用和同源业务调用框架。依据为当前 v0.2 需求第17节、任务第5.2/7.2节与第三方清单第8节。没有具体厂商适配、测试账号或网络联调证据；不会将未登记能力显示为已接通。业务继续沿各原领域人工入口办理。

## 源码入口与消费者

总入口为 [index.ts](index.ts)，普通后台贡献为 [carrierPages](../../../admin/integrations/carriers/index.tsx)。当前由 [carrier-management](../../carrier-management.ts)、[原执行器](../../postgres.ts)、[宿主权限](../../platform-host.ts) 和 [HTTP装配](../../nest.ts) 接入管理保存、目录、映射及原号恢复；同一事务保存唯一操作账和公共审计。服务凭据HTTP、厂商出站和原领域命令尚未挂载，启用保持 not_connected，不能把管理草稿当成业务已接通。

实际企业成员、公共服务身份、原合同/项目读取、原结果和在途来源已由 [carrier-sources](../carrier-sources/README.md) 提供首组参加者，连同两项普通对象选择目录交中心装配。`createCarrierSources` 返回 `sources/operations`，保存时新增可选 `assertDraftIn` 核已填写引用；`assertCarrierOutcomeFields` 同时核历史和当前连接字段。该来源不启用新命令或厂商网络能力，详细签名、未接边界及必要验证以该模块说明为准。下文旧固定签名是上一组冻结证据，不作为修改后字节签名。

| 文件 | 职责与直接消费者 |
| --- | --- |
| [contracts.ts](contracts.ts) | 连接、逐动作字段主办、范围、映射、命令/查询/原结果/入出站投影；服务、HTTP、后台同源消费 |
| [ports.ts](ports.ts) | 原 Native 执行上下文、领域动作、当前身份/企业/原待办参加者及仓储 |
| [rules.ts](rules.ts) | 连接定义、唯一字段责任、原摘要与版本校验；不计算金额或货量 |
| [service.ts](service.ts) | 普通管理保存/启停/人工主办切换、映射/退役、就绪和原结果；经原执行器 |
| [authority.ts](authority.ts) | 原领域页面投影及服务共用主办限制；只收窄既有授权，不授业务权 |
| [domain.ts](domain.ts) | 原领域双交易模式范围与当前连接范围交集、服务结果字段释放；命令/查询/原结果同源使用 |
| [exchange.ts](exchange.ts) | 服务身份命令/查询/原收据；复权、去重、冲突/乱序/防循环、同事务原业务调用 |
| [postgres.ts](postgres.ts) | 版本仓储、收发引用、唯一 operations 的 carrier_result 投影及审计参加者 |
| [http.ts](http.ts) | 11 个 operator 路由定义及明确处理器，供中心 Guard/ALS/OpenAPI 注册 |
| [participants.ts](participants.ts) | 原 service-identities 3 项静态操作、事件发件/保留参加者与服务 HTTP schema |
| [events.ts](events.ts) | 原 automation 事件 append 同事务记录目标/字段/因果链及原作业引用 |
| [outbound.ts](outbound.ts) | 静态厂商端口、规范化事件/结果、原 CoreAutomationActionParticipant；无内置厂商、worker、重试器 |
| [032正式迁移](../../../migrations/001-postgres-baseline.sql) | 6 张版本/交换表和原 operations 扩列；由正式链登记，未执行 |

## 连接治理与恢复规则

- 企业是租户内业务主体。管理须原 operator、当前企业成员和 dataScope；政府仅可按原监督范围读。服务调用始终持原 `ServiceIdentityLease`，负责人只是委托关系，不转换为人工登录身份。
- 草稿允许静态目标/服务身份尚未配置，但启用须所选每项能力、原身份、企业授权与目标核验全部真实就绪。方向只决定通信；领域动作/字段责任单独登记。高权限业务仍由原审批和领域服务裁定。
- 连接修订追加不可变版本。停用及草稿修改保持最后生效的 `governingRevision`；不能通过停用连接解除承运商主办字段限制。启用前拒绝重叠范围的矛盾主办。跨客户/项目维度无法证明互斥时保守拒绝。
- 曾启用连接的目标、身份、范围、映射或主办修订，须完整原在途/unknown 清单、准确水位与双方责任。`adoptManual` 在停用状态采用明确的平台主办草稿，经同样水位和原领域管理权核验；不依赖故障厂商在线，不重新发送原操作。
- 映射只按外部原号与准确本地标识绑定，不能按名称合并。身份不可改写；退役保留历史。新建业务由原领域 `createdObjectIn` 返回确认对象才能绑定；待审批/unknown 创建未落实时，同外部对象另换操作号会进入待核。
- 同连接原 operation/request/event 键一致且摘要一致读取原结果；复读不重新执行新动作状态校验。同键不同内容沿原 MM20 幂等冲突待办返回显式 conflict，不覆盖原收据。映射/字段主办冲突、循环与序号断档沿原差异待办；缺参加者拒绝而非假通知。
- 命令解析原领域 schema。查询逐返回对象复权、逐字段筛选，并提供原固定截止、范围摘要、总数与游标。金额/数量字符串、单位、历史撤回标记由原领域输出 schema 决定，不能用交换层数值计算替代。
- 原领域 `scopeIn` 从原对象回读本企业、客户、项目、合同、交易模式和服务范围；交换层同时收窄至历史连接与当前连接范围。`MULTI_DIRECT` 合同须携原项目及服务范围，旧单只有原领域证明后才可按 `SINGLE_LEAD` 历史合同读取。命令的静态 `responsibility` 逐创建/审批/确认/纠正核对协同分工；有物流写权不等于有客户接受、金融或身份审批权。
- 技术收到、业务待审批/受理/完成/拒绝/unknown 分开。原查询不会创建第二运单、费用或分配。普通后台读取服务身份的结果也须当前原领域读权，不能借服务身份写权。
- 业务accepted须有原对象及受理时间，completed还须有原记录与完成时间，不能由空业务ACK构造。服务结果字段必须在原能力、连接和当前服务租约范围内；原结果按持久收件与唯一操作逐项比对，恢复时只传原命令头及空payload，不重放旧业务请求。
- 发件保存原事件、准确连接/目标版本、允许字段、来源链和原 execution/job/actionKey；不保存第二套发送尝试或状态。发回来源或重复因果链被抑制。事件原始载荷必须在原 ACL 下回读并按保存字段投影。
- `createCarrierAutomationParticipant` 的 Context 是原 `AutomationTransaction`，符合原引擎在同 Native 复权/核派发围栏的实际调用。只有原业务事件事务提交后，原作业才调用静态适配；ACK/accepted 不等于 success，unknown 只走原目标原号 `readOriginal`。本模块不根据超时返回可重试、不创建新号。
- 出站命令和事件都核来源链：末项须为本平台、系统不得重复、不得回送链中的目标来源。原服务身份及事件参加者也核 `joinIn` 返回的Native和tenant确为传入原值，错误接成第二事务时拒绝。

## 中心装配与后继接点

1. 原 [createPostgresMultimodalExecution](../../postgres.ts) 回调需传出同一 Native、原仓储及当前授权，满足 `CarrierExecution.run`。给原仓储增加 `carriers: PostgresCarrierRepository`；所有写调用仍锁原 Core 租户、同事务审计/提交前复权。不能另起 `$transaction` 或新运行器。
2. 仓储使用 `new PostgresCarrierRepository(native, tenantId, writable, original)`。`original.enterprise/audit/assertDomainReceipt` 接原事实与审计：service 审计保留 serviceId/credentialId，userId 不冒充 owner。`joinOriginal=true` 只 UPDATE 原领域同一 operations 行，保持原领域 fingerprint/result/actor；原领域必须以真实 serviceId 保存原收据。本模块不能让现有仅接受 operator 的原服务直接接受伪造主体。
3. 中心原 `GET /operations/:operationId` 已联合 `CarrierReceipt`/`decodeCarrierReceipt` 并调用 `assertReceiptIn` 做当前管理读权核验。管理原收据仅本人；业务原结果通过 `exchangeOriginal` 及 `readBusinessResultIn` 做领域投影。不可另建恢复账。审计内容只沿原审计端口，不写私有消息表。
4. 已注册 [11项管理定义](http.ts)、[2项目录定义](../carrier-sources/http.ts)、3 项 `CARRIER_PERMISSIONS`、原 OpenAPI 与 [5个后台页面](../../../admin/integrations/carriers/README.md)；源码和后台资产随标准包声明。原服务主体调用仍须下述独立正式接点。
5. `CarrierSources` 必接当前账号/企业关系、原服务身份授权/复权、回调策略/时间窗/限流。静态目录 `catalogIn` 只返回本企业可用引用；`assertConnectionIn` 核目标/凭据/版本及正式权益。没有来源时可以管理草稿，不能启用。`switchingIn` 必须回读全部原作业及原领域未决，超过当前100项投影时 `complete=false`，不能把截断列表标完整。
6. MM02～12 原领域逐项登记 `CarrierDomainOperation`（原输入 schema、`scopeIn`、当前范围/对象/字段/批准核验、原服务调用、原结果、原收据存在断言；命令另需静态 `responsibility`，查询另需原输出 schema/结果复权）。缺这些参加者时目录与启用检查均标未接。创建结果用 `createdObjectIn` 确认绑定。原页面/Agent/人工服务在原权限通过后调用 `carrierFieldAuthorityIn`/`assertCarrierDomainWriteIn`，传原对象读取出的客户/项目/合同关系与静态动作责任；前端规则不能替代服务端限制。
7. 将 `createCarrierServiceParticipants({service, joinIn})` 的 authority/operations 合并到原 [service-identities](../../../../platform-server/src/modules/service-identities/README.md) 注册。`joinIn` 只加入已打开 Native、核原租户锁和当前上下文，可重入；不能开根事务。服务路由固定为 `/api/integrations/services/multimodal/{carrier.command|carrier.query|carrier.original}/v1`，schema 见 `MULTIMODAL_CARRIERS_SERVICE_HTTP`。
8. 将 `createCarrierEventParticipants` 接原 [automation](../../../../platform-server/src/modules/automation/README.md) outbound/retention。`authorizeIn` 核当前企业、订阅、来源链及字段；`enqueueIn` 只能写原 AutomationExecution/AsyncJob 并返回准确引用。未接则 held，不能假称已发。已有 held 引用不自动重放，须中心结合原事件与无派发证据登记原恢复动作。
9. `createCarrierAutomationParticipant` 由中心静态注册原 actionId/version、授权和厂商适配。厂商命令能力须声明原输入schema和 `responsibility`，逐连接主办与实际动作责任核对。`loadIn` 从原作业/事件回读固定消息、连接版本、actionKey、审批及来源 ACL；prepare/execute 核当前新写权，原结果核当前读权。`applyResultIn` 同 Native 调原领域据证登记，不复制业务状态机。出站 query 端口仅保留静态适配位置，当前没有厂商实现或对外启用。
10. MM20 接 `discrepancyIn/conflictIn`，同 Native 保存责任企业原待办；冲突按连接/原键/冲突摘要去重。身份撤权本身先由原身份与授权链阻止调用，撤权后的待办必须由原身份/事件拥有者登记，不能为了创建待办绕过已撤身份。

本次最小新增合同集中在 [ports.ts](ports.ts) 与 [contracts.ts](contracts.ts)：`scopeIn(context, input, purpose): Promise<CarrierDomainScope>`、命令 `responsibility: { kind, side }`、`CarrierServiceContext.currentConnection`；出站命令静态能力同样提供责任。`scopeIn` 返回 `tenantId/enterpriseId/customerId/projectId/contractId/serviceScopeId/transactionMode/source:{type,id,revision}`。它是原领域权威参加者，不是HTTP字段。`original_receipt`传原持久命令头（包含operationId）且payload=null；通过原操作读取当前可见范围，不重新执行或要求新业务状态。

实际生产者来源是[订单及合同快照](../../orders/contracts.ts)、[项目/服务范围和模式](../../orders/project-contracts.ts)及各领域原仓储/原结果；[当前项目合同关系核验](../../orders/projects.ts)仍归原领域。当前订单、运单等公开办理上下文仍以原 `CorePrincipal`/access承接，中心须抽出同Native、保留真实service主体及原收据的参加者；不能把ownerUserId填成operator、直接调用外层run，或复制成交/运输/财务算法。项目协调方仅可消费原协调授权允许的计划和进度，项目包含某合同不证明连接企业拥有该合同经营、金融或客户确认权，仍由 `assertCurrentIn` 核验。以上是未接领域的准确接点，不宣称已有全部能力。

## 验证与未验边界

验证入口为原 `scripts/check-selected-prisma-types.cjs`，只读复用主仓 node_modules，以 platform 模式和本树 tsconfig 在内存核源码；不生成 shared client/dist。服务端入口是本目录 index.ts，后台入口是 admin/integrations/carriers/index.tsx 加公共 vite-env/assets 声明。最终结果留本对话；此说明不把静态检查视为业务验收。

2026-12-05 此次必要检查：服务端 roots=1/sources=951/diagnostics=0，后台 roots=3/sources=1477/diagnostics=0，均diskOutputs=0；先前原orders的两条诊断在当前现场已不再出现，本组未改该源。短stdin冒烟通过双交易模式、同号原结果恢复、跨企业及当前范围收窄拒绝、动作责任冲突待核、字段越权拒绝、同Native校验、完成依据校验、技术ACK保留unknown/原号读完成及出站防回送。领域/身份/作业端口仅使用内存隔离数据，证明本交换参加者行为，不证明真实领域或厂商已接通。

此次修改本目录 [contracts.ts](contracts.ts)、[ports.ts](ports.ts)、[authority.ts](authority.ts)、[exchange.ts](exchange.ts)、[service.ts](service.ts)、[participants.ts](participants.ts)、[outbound.ts](outbound.ts)、[index.ts](index.ts)及本README，新增 [domain.ts](domain.ts)；未改后台、仓储、SQL草稿或中心文件。本src与后台现共22文件，排除两份README后的20个实现/SQL文件集合SHA-256为 `3d17d51ca3b3079a08604ffc23e43846b50df7889160f724150dc73fde4408cb`，本次开工前19文件签名为 `17d3ea0a15b50d95452d7ad3ceb8df165eb3271ab8279e42c710b37ccbd213c6`。算法按仓库相对路径字典序拼接 `path + NUL + sha256(bytes) + LF` 再取SHA-256，不以活动HEAD替代固定来源。未暂存、提交、推送本组；未产生临时文件或后台进程。

本阶段未启动环境、浏览器或 worker，未访问真实 HTTP/DB/模型/支付，未执行 SQL，未新增测试脚本。当前管理 Native/权限/收据联合已接；各原领域服务身份参加者、MM20差异待办、原作业队列及厂商适配仍需接入；独立包构建、真实保存/重启、原收据恢复、主题与窄屏实页、并发/撤权/厂商联调均未验。连接详情明确只展示前100项映射和最近50项收发引用；完整历史同步仍由原领域查询参加者提供。
