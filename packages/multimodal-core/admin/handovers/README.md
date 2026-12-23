# 交接与场站普通后台

[页面贡献](index.tsx)导出 `handoverPages(): CoreAdminContribution<ComponentType>["pages"]`，由中心 `admin/index.tsx` 注册页面、菜单顺序及标准包资产。本目录根文件消费已有交接与场站服务；不注册 HTTP、不改业务规则或事务、不创建后台外壳。`containers/` 是独立箱货页面贡献，不由本入口重复注册或维护。经营字段仅供原 operator 后台，不能将这些页面或响应接到客户官网。

## 页面与准确输入

交接详情按交出、接收与外部签认关系显示当前责任。企业任职和命令权限共同控制办理入口，原收据核对保留原权限。作业的前序选择限定在同一存储预留，换源清除依赖的前序和货物行。作业量按该任务单位汇总，异种货物交接只逐行核量，预留不计入实收。列表条件按会话、企业和页签恢复。

| 页面 ID | 路径 | 输入 |
| --- | --- | --- |
| `handovers` | `/handovers` | 无参数，读取当前受权企业目录 |
| `handovers-enterprise` | `/handovers/enterprises/:enterpriseId` | 当前办理企业 `enterpriseId` |
| `handovers-detail` | `/handovers/enterprises/:enterpriseId/:kind/:recordId` | 当前企业、五类原对象 `kind`、原对象 `recordId` |
| `handovers-edit` | `/handovers/enterprises/:enterpriseId/edit/:kind/:recordId` | 原草稿标识，或 `recordId="new"` 准备新草稿 |
| `handovers-prepare` | `/handovers/enterprises/:enterpriseId/prepare/:kind/:sourceId` | 沿下表原对象准备，来源必须重新读取 |
| `handovers-pickup-successors` | `/handovers/enterprises/:enterpriseId/pickup-successors/:sourceId` | 本方原保管委托，读取获权的后继交出范围 |
| `direct-transfer-source` | `/handovers/enterprises/:enterpriseId/direct-source/:recordId` | 原本企业已到达运单，读取受权下段草稿与可交量 |
| `direct-transfer-source-edit` | `/handovers/enterprises/:enterpriseId/direct-source/:recordId/:handoverId` | 原运单及尚未提交的过驳交出草稿 |
| `direct-transfer-load` | `/handovers/enterprises/:enterpriseId/direct-load/:recordId` | 本企业下段草稿，读取全部已提交过驳并确认实装 |

`kind` 只接受 `handover / quality / station / stay / task`。公共 `resolveCorePageLocation` 要求参数集合与登记路径完全一致，不接受额外 query 型参数。`handovers-prepare` 固定映射：`handover` 的 `sourceId` 是本企业已到达运单；`stay` 是本企业启用场站；`task` 是本企业已预留或已实收存储任务；`quality` 是本企业已记录、尚未通过且具原隔离的检验。`station` 没有来源准备入口。地址只定位原对象，不能携带授权、实际数量或货物当前版本；新复检回填同份原隔离数量，但不拿前次货物版本、标准或样本充当本次事实。

所有页面要求 `handovers:read`。保存／排程／实际作业使用 `handovers:manage`，接收与更正确认使用 `handovers:confirm`，检验使用 `handovers:inspect`。企业首页额外消费 `enterprise:read`；已知受权企业可直接进入列表。项目直接合同目录及本方货物账消费 `plans:read`，委托执行来源及出站运单消费 `waybills:read`；节点、检验标准和作业人仍沿原公共目录。前端仅按当前页面权限、原回显关系和实际用户提示可办理动作，当前成员岗位、监管只读、企业范围和每次业务资格仍由原服务重新核验；协调及原合同读取权不会转成交出或接收权。

## 入口、消费者与原存储

- [index.tsx](index.tsx)复用公共 `CorePage/CoreList`，从原企业目录进入五类当前对象；只传原列表支持的 `orderId / waybillId / stationId / state / offset / limit`，不自造搜索、排序或历史接口。
- [editor.tsx](editor.tsx)及[字段](fields.tsx)复用公共 Form、日期／版本／成员选择器与 `useCoreForm` 保存五类草稿。保存与提交、双签、检验登记、启用、预留、排程分开。原数量字符串和证据原样参与严格 schema；无数量、容量、差异或质量计算。
- [直接过驳](direct-transfer.tsx)由上段实际交出方保存并在原详情提交，下段接收企业的另一办理人核全部来源、实际计量、原趟次和资源容量，一次确认实装。各行双磅原件复用原附件组件；原结果未知锁定输入，只读原操作收据。成功后导航原趟次继续发运，已实装交接不再次准备下段运单或走场站入库。
- [双磅字段](weighing/fields.tsx)在已保存交接草稿登记原发，在接收详情选择复磅原件；[预览](weighing/preview.tsx)只读原服务，[结果](weighing/facts.tsx)显示原合同容差、净重差与途耗。附件dirty/busy合入父表单，办理中不移除货物行；新文件场景未接时明确不可用，不借用其他附件场景。
- [detail.tsx](detail.tsx)消费[动作](actions.tsx)及[原事实](facts.tsx)。交出提交／撤回、接收确认／拒绝、更正申请／撤回／对方确认／拒绝，按原服务状态分别办理；未入驻方真实签署仅在回显 `receiverPartyId` 非空时出现。平台双方仍按原实际提交人／申请人排除同人确认。
- 质检显示原样本、标准、结论、隔离引用和复检链。场站显示经营窗口、各存储维度及各工序小时能力；存储区分预留与实测占用。作业提供排程、指派人接单、开始、暂停、恢复、进度、完成、取消，展示实际时序和超时标记。进度提交本次增量，累计量只读原服务；此前实绩已全部记录时可提交空增量完成，由服务核定。
- [shared.tsx](shared.tsx)复用原 `useMultimodalOriginalOperation`、公共 HTTP／缓存／会话／请求寿命。一个收据按全部 `records` 展示，匹配当前 `kind/id`，不假定只有交接对象；确认及反向更正同时回显 `handover + stay`。unknown 保存原操作定位，只读 `/operations/:operationId`，不换号重做。核到收据后才解除未知，后续办理先读取当前版本。切企业／对象／会话／授权范围会隔离旧表单；后台版本变化不会自动把旧输入套到新版本。实际命令只经公共确认，表单回车不会绕过确认。
- [choices.tsx](choices.tsx)只查询当前企业原列表；失败或刷新时不启用旧选项。没有跨企业获取整单库存的替代请求。证据与照片引用作为普通文本呈现，不执行 HTML，不导航任意 URL。

生产者为 [交接合同](../../src/handovers/contracts.ts)、[场站合同](../../src/handovers/station-contracts.ts)、[14项交接HTTP](../../src/handovers/http.ts)及[15项场站HTTP](../../src/handovers/station-http.ts)，另消费中心已有[项目交出准备HTTP](../../src/project-handover-contracts.ts)。原28项普通路由保留，增加的两个读取是接收选择与交出准备；写命令不增加、不替换。消费者通过原 `useCoreRequest` 到中心 Guard／ALS，再到 [MultimodalHandoversService](../../src/handovers/service.ts)、[交接与检验](../../src/handovers/README.md)、[场站经营](../../src/handovers/stations.ts)、[实际作业](../../src/handovers/station-tasks.ts)及[同事务仓储](../../src/handovers/postgres.ts)。货物位置、冻结及移动仍归原计划账；所有写入与审计、MM20事件、唯一 `multimodal_operations` 同事务。本页面不启动任何独立账或运行器。

## 两种交易模式的项目交接

[接收选择器](project-receiving.tsx)共用 `SINGLE_LEAD / MULTI_DIRECT` 的真实项目和执行合同。直接合同从 `GET /enterprises/:enterpriseId/transport-projects?relation=contract` → `/:projectId/plans` 读取，只开放 `own=true` 的合同绑定和当前已确认计划；已有草稿沿原 `planId` 读取，不换成最新计划。受托企业从 `GET /enterprises/:enterpriseId/transport-tasks?side=supplier|owner` → `/:commissionId` 获取原执行任务及 `flows[].projectExecution`，无需借用主办企业的项目总览权。委托 ID、版本、合同、计划和货物流须与原任务一致。

[接收核对](project-selection.ts)导出 `readProjectReceiving(request, enterpriseId, reference, offset?, limit?, signal?)`、`receivingSelection(page, row, offset, limit?)` 和 `verifyProjectReceiving(request, enterpriseId, selection, node)`。选择输入是原 `waybillId`、完整 `receiverExecution` 以及当次读到的运单版本、交出执行、交出企业、节点版本和分页定位。保存前重读同一接收入口，版本或关系变化要求重新明确采用，原输入继续保留。原草稿锁定原运单和执行关系，仅可核对该关系的当前来源。直接合同不发送 `commissionId`，存储命令的 `receiverCommissionId=null`；真实委托携原 ID、版本。字段只定位原关系，服务端仍完整复权，不由页面取得授权。

[交出核对](project-sending.ts)消费 `GET /enterprises/:enterpriseId/project-handover-preparation/:waybillId`，选择原运单对应的已预留存储和可交位置。页面选择键保留运单版本、预留 ID/版本、接收企业及完整执行引用；保存前重读原页，发生版本变化或选项离开该页时要求重新选择。修改已有草稿只能选同一个原预留，不把当前预留版本自动灌入草稿。原运单和场站版本使用[公共表单字段](fields.tsx)明确采用；节点 ID/版本亦可见。服务端原 expectedRevision 校验保留，预读不冒充事务锁。

[场站作业来源](project-task.tsx)提供 `ProjectTaskCargoFields`、`ProjectOutboundChoice`，不新增业务命令：

- 卸货与站内工序共用 `GET /enterprises/:enterpriseId/station-task-positions/:stayId`，携原存储版本和工序。沿原交接成员与该存储接收关系复权，不要求受托企业取得项目总账读权。卸货仅返回该原运单已到达位置；站内工序仅返回本存储 `positionIds`、本接收合同、本企业保管及准确节点。授权筛选后分页并返回总数。
- 页面核同一存储版本、双方执行快照和节点，显示原 `quantity` 与单位；不以冻结后的可交量冒充卸货实存，不在前端相减预留、隔离或累计作业量。切工序、存储、企业或会话时清理来源页码；保存及排程继续由原服务复核。
- 装车从原运单列表按本接收合同读取已分派运单，再显示本企业、本项目和同一接收货物流的选项；节点、原预留、计划延续与可装量由原服务复核。项目返工在原项目质检来源未接通时明确不可办理。

[列表](index.tsx)展示原项目、接收合同、计划版本和执行依据；[事实组件](project-facts.tsx)在交接、存储、作业详情展示交出和接收两套原引用。[详情](detail.tsx)沿原登记路由连接实收与差异、接收存储、场站作业以及获权本方项目计划。接收确认仍逐行填写真实数量和差异；不把中间交接作为全程签收，不再登记一次项目首接，不计算货运总重。

## 尚需中心接续的窄口

1. **项目质检／复检／返工的领域来源。** [HandoverQuality.source/standard](../../src/handovers/quality.ts)仍从 `store.transportPlans.get("position", id)` 及单合同 movement/hold 读取，并核 `position.orderId/enterpriseId`；项目位置在 `transportPlans.projects`，使用 `projectId/contractId/custodianEnterpriseId`。现 `SaveQuality` 也没有项目执行引用。本组仅保留原单合同检验入口和项目实收差异，不提交旧账伪造项目检验。最小接续是原质量服务沿项目存储／交接快照复权，读写同一项目位置及隔离，并提供可消费的原来源字段；不能只加一个前端 projectId。A05/A24 的项目质检闭环尚未据此验收。
2. **历史单合同交出选项。** 原交出保管位置和接收预留仍保留原引用输入。已有存储的作业位置窄口已兼容旧合同，但旧合同页面尚未消费；既有 `/transport-orders/:id/cargo` 仅供原合同企业、`waybill cargo-options` 仅供草稿起运领用，不能代替接收方到达实存。原节点版本、位置版本和经营权仍由原服务核验。

箱封引用仍沿原服务拒绝未接区间的规则，本入口不提供手填箱号作为装箱证据。源模块仍未提供初始站点收货、拆合后作业重新定位、独立场站服务委托、排程改派和超时续排；本页面不虚构这些命令。原照片与一般计量依据仍按原合同字符串显示；双磅原件沿上文公共附件字段，缺正式场景时保持不可用，不能从说明文字解析文件关系。没有历史版本HTTP，详情明确为当前对象及其原事实。

## 必要验证入口与边界

只读依赖、内存官方 Prisma 声明及所选类型入口：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/admin/tsconfig.json packages/multimodal-core/admin/handovers/index.tsx packages/platform-admin/src/vite-env.d.ts packages/platform-admin/src/assets.d.ts
```

命令须在本任务树执行；检查器禁止落盘，不启动服务、不读取环境文件、不连接数据库，也不生成共享 client／dist。原 admin 配置未启用装饰器时，仅通过 stdin 将检查器内存 options 补 `experimentalDecorators/emitDecoratorMetadata=true`，不修改任何配置、检查器或断言。类型检查及路由参数定向核对只能证明源码接点；中心页面／菜单注册、标准包构建、真实事务、撤权与政府只读、多对象原收据恢复、浏览器操作及实际业务验收仍须由专项负责人沿原环境门槛完成。本目录没有新增测试脚本或临时环境。

## 固定集成材料（2026-12-05）

本组范围为本目录根层14文件，明确排除整个 `containers/`。本轮修改 [actions.tsx](actions.tsx)、[detail.tsx](detail.tsx)、[editor.tsx](editor.tsx)、[facts.tsx](facts.tsx)、[fields.tsx](fields.tsx)、[index.tsx](index.tsx)、[project-receiving.tsx](project-receiving.tsx)及本 README；新增 [project-facts.tsx](project-facts.tsx)、[project-selection.ts](project-selection.ts)、[project-sending.ts](project-sending.ts)、[project-task.tsx](project-task.tsx)。[choices.tsx](choices.tsx)、[shared.tsx](shared.tsx)保持原字节。服务端、其他作者目录、公共装配及包配置没有本组写入。

现场源码基线为 `codex/multimodal-core` 的 `1b949b164e1adceaafedffb08ff95c9bc1cb0651`，不是本组提交。本轮没有暂存、提交或推送。根层13个 TS/TSX 文件集合摘要为 `91ecea5fa482256bca8f903f054208eb2776d8378477e0dddab0f822f5662ad8`；本轮11个变更实现文件集合摘要为 `2bfcb7d114abffb2ad6a62f226caf3a174df702c1ee6bbb38397d0671d20759c`。计算方式均为：文件名排序，逐文件拼 `文件名 + NUL + 文件内容SHA256 + LF`，再对拼接结果取 SHA256；README 不计入自引用摘要。

实际必要验证：

- 上述官方内存检查入口：3个入口、2129个源码文件，TypeScript 5.9.3 / Prisma 5.22.0，最终 **0 diagnostics / 0 diskOutputs**。首次检查的既有支付模块类型诊断在最终复核时已不再出现；本组未修改支付来源。
- 一段 stdin 冒烟消费本组真实来源函数及原 schema，核直接合同无委托字段、委托原 ID/版本、接收来源与节点版本变化拒绝、交出预留版本变化拒绝，以及卸货使用原实存 `2.500` 且不把已冻结后的可交 `0` 当可卸量。也核项目返工保持明确未接。没有调用业务写入、真实 HTTP、数据库或渠道；未验证 React 渲染或服务端业务执行。
- 根层差异空白检查、README 本地链接检查通过；没有本组临时文件、生成物或常驻进程。容器子目录未改，原多对象收据与 unknown 恢复实现未改。

本组是可供中心接入的普通页面改动，不等于 MM-A05/MM-A24 或全部交接／质检验收完成。两种模式的真实100吨5→1→3、部分交接继续履约、逆向更正、撤权、同事务数量守恒及实页交互仍须正式环境核收；上节尚未接通的来源继续保留。

中心已将本组页面列入标准包，并在[原交接读取](../../src/project-handover-sources.ts)补齐按存储任务复权的位置入口，经[同源合同](../../src/project-handover-contracts.ts)、原 Guard/Nest/OpenAPI 和本页消费。必要固定索引类型检查5入口、2165源码、0诊断，4份变更服务端声明在内存生成；原成员读权、授权后分页、卸货实存及旧版本/他企/撤权拒绝冒烟通过。该窄口不增加表、不移动数量、不产生业务收据；普通保存/排程继续沿原持久动作，尚未作实库或页面核收。

## 原检验材料与待核字段

[货物检验详情](facts.tsx)沿原样本追加置信及原文件页码／样本位置，复用[原材料事实](../resource-safety/inspection-materials.tsx)显示文件号、版本和模板。当前及原版本沿同一已获权记录展示；字段只读，不触发保存、检验登记或隔离释放。无材料标记保持原行为，提取置信不等于专业结论或已人工复核。

检验材料文件用途与原件读取尚未接入，当前仅展示已保存的原材料定位，不能借纸签／双磅场景或拼URL补读权。真实文件、页面与完整T14入口仍未验。
