# 报表、监管与绩效接点

[运营企业目录](operations/enterprise-directory.ts)只供获权全市运营人员使用。原租户事务按主键分批读取企业标识、名称和修订，在授权范围内先按企业名称检索再分页，只对本页读取原业务字段并复核版本。企业登记超过千家仍可查询目录和指定企业。跨企业明细及统计保留各自的单次规模限制，不截取部分企业冒充总体。

专职监管按已开通或暂停新增业务的企业分别查询统计范围。企业联系人、登记材料与内部人员标识不随统计对象返回。企业原周期报告导出在[原报表服务](service.ts)内核对当前企业身份及报告引用，跨企业统计查询权不能用于导出。期间财务资料、原期间收据与期间引用要求结算读取权或本企业期间办理权。明细授权不足时仍可返回监管范围，不能将拒绝读取的业务量计作零。

财务汇总的费用、成本版本和本企业票据页逐页核对稳定总数、完整页长、租户／企业范围及不重复的原对象。声明仍有记录却返回空页、缺页、重复或范围变化时拒绝本次汇总，不能提前结束并保存为完整零额；真实完整空范围仍可为零。原金额、时间口径和已保存报告不重算，也不由分页校验补造业务成本齐备事实。

[入口](index.ts) → [应用服务](service.ts)及[监管／绩效服务](governance.ts) → [原事务仓储](postgres.ts)。[合同](contracts.ts)、[HTTP贡献](http.ts)与[后台贡献](../../admin/reporting/index.tsx)使用同一结构；[正式迁移](../../migrations/001-postgres-baseline.sql)已纳入中心迁移链，运行时不得扫描模块草稿。

`MultimodalReportingService(execution, visibleEnterprise, sources, clock)` 使用原企业事务及唯一 `multimodal_operations.reporting_result`。新增结果种类为 `supervision_case`、`performance_policy`、`performance_review`，与 `period`、`report`、`supervision_note` 一起由原收据分派、当前复权和审计消费。不得用类型检查代替中心注册、真实持久化或页面验收。

## 独立运营查询与事项

[运营查询](operations/service.ts) 分为 `analyze(principal, input)` 当前原记录和 `statistics(principal, input)` 原期间指标。[HTTP贡献](operations/http.ts) 分别为 `operationsAnalyze` → `POST reporting/operations/query`、`operationsStatistics` → `POST reporting/operations/statistics`，统一要求独立 `platform-operations:read`，不能复用本人原收据 `operations:read`。

`createOperationsSources(authority, other, reporting)` 的第三参数取原 `MultimodalReportingService`。`statisticsIn` 通过 `previewOperationsIn(store, access, principal, enterpriseIds, reportQuery)` 在同一 Native 共用原期间、时区、筛选、同比、收入确认和金额算法；不在当前记录页加总收入，不保存另一报告。`OperationsAuthority.metrics` 必须明确当前获权指标，查询前后重核版本；企业集合取原权威。结果分页不改变指标总值，缺金额仍null；统一来源更新时间没有原事实时保持null，读取时间和数据截止单列。每行来源/事实最多50条，并返回原总数，不能把截断显示当全量。

运营读取历史报告、账票时，原宿主须供给 `operationsRead + operationsPermissions=['platform-operations:read'] + dataScope=all + operationsEnterpriseIds`；经营写入仍拒绝。中心负责原 Auth/Guard、目录当前授权，以及 `finance-sources/finance-reporting-sources` 的同事务对象／文件复权。运营身份不能以政府意见或企业资料确认方法写业务。

[治理事项](operations-cases/service.ts) 的 `assertReceiptIn(context, storedReceipt)` 供根 `/operations` 直接复权并返回原草稿收据，不再次进入 execution。`OperationsCaseDraftReceipt` 从独立 enterprise-contracts 消费企业结构，避免根统一收据注册时循环初始化。

T43 原提交收据必须是 `support/create_assign/operator` 且 targets 为空；收据 enterpriseId 属于**现任责任**（可以null），不是草稿目标企业。返回 `currentResponsibility` 和 `pendingAssignment` 分别表示原版本现任与待接手目标；原版本/请求者/标题正文、目标企业/人员/期限及命令摘要仍精确核对。中心 [治理参加者](../communications/governance-intake/README.md) 校验当前责任、逐材料释放和唯一 `createAssignedSupportIn` 写入，完整治理来源存原客服对象；本域不代写工单。旧提交结果回读原版本，当前事项详情另按当前对象复权。后台恢复先读取精确草稿绑定的原收据，不能把另一工单的收据认作本次提交。

## 事实与计算

政府跨企业汇总在返回前再次读取原监管企业集合，并逐企业复核当前可见性和报表读取权。集合增减或其中一家企业退出可读范围时拒绝本次结果，集合顺序变化不影响同一范围；只复核原授权，不重算本次金额、裁剪旧汇总或新增事务。

普通报表、期间、监管与绩效读取在原查询结束后再次核当前企业范围与读取岗位；统一原收据、周期报告同Native读取及同号恢复也在原引用检查后复核。运营批量预览再次核完整的原企业集合，不借政府权限放行。此次复核不重算已保存报告，不新增事务；新报告仍要求原保存权限和财务岗位。

[ReportingSources](ports.ts)只读原责任模块：`dataset` 提供当前获权企业集合、截止时间、来源版本及各类完整性；`reference` 按同一对象版本复权原明细和附件；`supervisionEnterprises` 提供政府正式可读企业；`attachment` 核对本企业公共文件的ID、名称、SHA-256。缺来源明确待核，不回填零值。历史报告、导出和绩效确认再次核原记录当前权限。

[财务计算](finance.ts)读取原费用、收入、核销、成本与蓝红票；[规则](rules.ts)负责时间窗口、精确比例和完整期间净利润；[聚合](aggregates.ts)提供业务时区趋势、区域排行、客户收入占比、主合同联运口径和共享趟次。主合同成交额与企业营业额分开，未实际发生两种方式不计实际联运；缺里程、金额或完整成本不补齐。

不完整范围的财务总额返回 `null`，已知明细保留；只有来源完整的空账可确认为零。期间确认指纹包括原费用、调整、核销、成本、票据及业务维度；之后变化须追加期间更正确认。税费明细逐条引用原期间项目，不复制整体净利润或税费合计作为每行金额。

[报表图表](../../admin/reporting/charts.tsx)消费正式 `/native-ui` 的 `BarChart` 与 `/ui` 的 `DonutChart`，数据和下钻均来自同一报告快照。绘图使用安全整数，未知、负值或超精度数据保留表格原值，不虚构图形。区域地图仍需原区域定位事实和正式公共地图接点，当前区域表格不代表地图验收。

`ReportingDataset.trips` 由原共享趟次唯一责任模块提供，使用 `ReportReference.kind='trip'`。每个原趟次只给一次，不能按运单展开重复计次；结束时间、装载核实、全程空载、空驶里程和各原单位消耗分别提供。未接来源使用 `coverage.trips='unavailable'`；可核趟次为零不计算空载率。按客户筛选共享趟次时保留整趟口径并明确未分摊。

[粒度规则](granularity.ts)把期间有效对客合同数、涉及项目数、在线/核实线下成交数额分别保存到报告，运输与独立服务合同均可进入销售口径；采购委托和付款总单不进入对客成交。`ReportingBusinessFact.project` 由原合同/项目责任模块给 `projectId/transactionMode/contractOrderId/serviceScopeId/sourceVersion/sourceUpdatedAt`，缺关联不能按一合同一项目推定。独立服务明确不属项目可给 `project=null`；`contractOrigin` 区分 `online/verified_offline`，未核来源不冒充线下成交。

`ReportingFreightFact.firstReceiptSource` 必须包含原 `projectId/cargoSourceId/firstReceiptId/sourceVersion/sourceUpdatedAt`。相同原首接跨三个直接合同只计一次，来源数量/时间/区域或版本矛盾直接拒绝；三合同引用100吨的总量仍100吨，段作业量继续按原运输段单列。缺去重键时保留原明细，总量为null。发布/采用优化用原 `eventKey` 去重，不按分享企业计次数。这些字段由中心 `finance-reporting-sources` 接唯一运输事实，不由本报表补造；来源更新时间不得晚于报告截止。

绩效权重从本模块企业已确认版本取得，按报告截止时间选择当时已经保存且生效的版本。`dataset.weights` 不授予外部来源替换本企业规则的权限。报告保留 `policyId`、企业、样本、各分项和缺项，争议责任不扣为确定分数。

[报表查询页](../../admin/reporting/workspace.tsx)按当前会话与企业路由隔离查询表单。每次人工核对重新读取同口径来源，返回结果须与当前租户、查询参数及目标企业范围一致；政府全局查询须由原政府读取范围返回。占位、刷新、暂停和失败期间不显示旧指标，也不能保存为本次报告；恢复连接后沿原查询重试。原保存及unknown收据仍交原操作服务，页面校验不替代服务端授权。

## 具名服务与路由

| HTTP路由ID | 服务方法 |
| --- | --- |
| `supervisionCases` / `supervisionCase` | `supervisionCases.page(principal, enterpriseId, query)` / `.get(principal, enterpriseId, recordId)` |
| `openSupervisionCase` | `.open(principal, enterpriseId, body)` |
| `replySupervisionCase` / `reviewSupervisionCase` | `.reply(principal, enterpriseId, recordId, body)` / `.review(...)` |
| `performancePolicies` / `performancePolicy` | `performance.policies(principal, enterpriseId, query)` / `.policy(principal, enterpriseId, recordId)` |
| `savePerformancePolicy` | `.savePolicy(principal, enterpriseId, body)` |
| `performanceReviews` / `performanceReview` | `.reviews(principal, enterpriseId, query)` / `.review(principal, enterpriseId, recordId)` |
| `confirmPerformanceReview` | `.confirm(principal, enterpriseId, body)` |

监管从原明细发起说明要求，企业回复依据与受控附件，政府要求补充或办结。原事项状态和不可变往返事件在同一事务提交，版本冲突拒绝覆盖；政府全局读权不能代企业回复或确认财务绩效。企业更正业务仍调用原业务方法，监管记录仅保存引用。

新增权限 `reporting:supervision-reply`、`reporting:performance-configure`、`reporting:performance-confirm` 必须由原权限注册、成员分配和当前企业岗位共同授予。政府发起／复核仍使用 `reporting:supervision-note` 加独立监管权及 `dataScope=all`。权重与奖励／改进确认只保留企业记录，不执行工资扣罚或资金、积分发放。

`reportingPages(context)` 的 `context` 提供业务时区和公共 `upload/download`。监管与绩效集中在 `reporting-governance`；监管待办在 `reporting-records` 的 `supervision-cases` 类别。跨设备事项持久读取与MM20消息投递是两个接点，周期订阅及外部投递仍须接原MM20事件／作业机制。

`createReportingSubscriptionSources(service, bind)` 位于[周期参加者](subscriptions.ts)，实现MM20原 `ReportingSources.catalogIn/authorizeSubscriptionIn/generateIn/readIn`。`bind(PublishingContext)` 必须返回同一原事务的 `{store: ReportingStore, access: ReportingAccess}`；准入复用当前企业范围、财务成员和 `reporting:reports`。没有客户报表投影时不向client开放后台财务快照。

`saveReportIn(store, access, principal, enterpriseId, input)` 共用原报告计算，不另开事务或写第二操作收据。订阅原 `operationId` 固定报告ID，重复只读原快照，查询变化拒绝。MM20继续负责唯一操作、原作业、周期去重和同事务通知；订阅类型、半开期间与截止采用其原模板。`readReportIn` 每次复权原明细；通知携带报告查询与完整快照指纹，不能以页面当前结果代替历史报告。此接点不启动调度器，正式作业与消息接线仍由中心处理。

同号报告恢复先核当前读取权、原办理人、固定输入与每份原明细，再返回当时快照；首次生成才核 `reporting:reports` 和财务岗位。周期参加者的 `generateIn` 保留原活动订阅、本人、固定周期与方式校验，并由原保存服务区分首次写入和已存报告回读。订阅启用及新作业准入仍归MM20；外层原消息收据恢复须沿已保存报告的只读 `readIn`，不能以新报告生成资格替代原结果复权。
