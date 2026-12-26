# 报表、监管与绩效接点

[运营企业目录](operations/enterprise-directory.ts)只供获权全市运营人员使用。原租户事务按主键分批读取企业标识、名称和修订，在授权范围内先按企业名称检索再分页，只对本页读取原业务字段并复核版本。企业登记超过千家仍可查询目录和指定企业。跨企业明细及统计保留各自的单次规模限制，不截取部分企业冒充总体。

专职监管按已开通或暂停新增业务的企业分别查询统计范围。企业联系人、登记材料与内部人员标识不随统计对象返回。企业原周期报告导出在[原报表服务](service.ts)内核对当前企业身份及报告引用，跨企业统计查询权不能用于导出。期间财务资料、原期间收据与期间引用要求结算读取权或本企业期间办理权。明细授权不足时仍可返回监管范围，不能将拒绝读取的业务量计作零。

财务汇总的费用、成本版本和本企业票据页逐页核对稳定总数、完整页长、租户／企业范围及不重复的原对象。声明仍有记录却返回空页、缺页、重复或范围变化时拒绝本次汇总，不能提前结束并保存为完整零额；真实完整空范围仍可为零。原金额、时间口径和已保存报告不重算，也不由分页校验补造业务成本齐备事实。

[入口](index.ts) → [应用服务](service.ts)及[监管／绩效服务](governance.ts) → [原事务仓储](postgres.ts)。[合同](contracts.ts)、[HTTP贡献](http.ts)与[后台贡献](../../admin/reporting/index.tsx)使用同一结构；[正式迁移](../../migrations/001-postgres-baseline.sql)已纳入中心迁移链，运行时不得扫描模块草稿。

`MultimodalReportingService(execution, visibleEnterprise, sources, clock)` 使用原企业事务及唯一 `multimodal_operations.reporting_result`。期间、报告、监管意见、说明事项、企业经办和绩效结果均由原收据分派、当前复权和审计消费。

同号办理先核原办理人、请求指纹和当前读取权，并按原引用复权历史结果；只有首次办理才要求当前写入岗位。原财务人员改为只读业务岗位后，获权的原期间收据仍可恢复，新期间保存仍拒绝，原HTTP动作权限不放宽。必要内存冒烟已核原结果不变、没有重复写入、不同正文／办理人冲突及当前成员／读取权限撤销。该修复的服务根noEmit未发现本模块诊断，但依赖图仍有中心附件`observeUpload`合同三项错误，整体编译未通过；真实SQL、HTTP和页面未验。

## 监管身份与确认预览

[监管签发](supervision-submissions/service.ts)将核查用途、所需最少材料和签发时的账号显示名、所属单位随原期限保存。预览和确认都从当前宿主核实签发人，原件、签发人或材料变化后须重新核对。历史未分列的要求沿原文读取，附件仍按当前文件权限逐件核对。

[统计下钻](../../admin/reporting/shared.tsx)经原明细进入[说明要求](../../admin/reporting/supervision-submissions.tsx)。链接只携带原件定位和当前会话的选择号。刷新丢失指标时须重新选择，仍可凭原操作号核对已提交结果。[指标核验](service.ts)在签发事务内按原期间、截止和当前监管范围重新取数，已保存的报告只回读原版。企业、类型、编号和版本须同时出现在所选指标的获权组成行中。预览后的范围或组成变化须重新确认。

责任企业和监管方沿原事项回看签发时的指标定义、单位、期间、截止、筛选维度和报告版本。汇总金额、筛选值、其他企业的名单和明细留在统计域。市级工作台和企业说明列表可用 `metricId` 在计数及分页前筛选，`includeMetric=true` 只附带原指标编号和名称。旧事项缺少指标时沿原业务读取。独立运营联查沿原权限和字段范围办理。

[事项详情](governance.ts)通过 `include=timeline` 为监管方和责任企业提供签发材料与每次往返的首次站内收件时间。[收件依据](postgres.ts)来自同租户、同企业和同版原操作关联的站内记录。个人清空后仍可核实首次收件，缺少记录时返回空时间。收件人名单和个人已读状态只留在消息域。

从[监管事项](../../admin/reporting/governance.tsx)打开[业务明细](../../admin/reporting/reference.tsx)时，原下钻请求可附带 `caseId`。[报表服务](governance.ts)核对同企业、同版本、完整往返和当前明细权限。签发原件可回查原指标，企业答复引用的版本列出相应的答复次序。独立运营联查只返回关联方式及次序。普通下钻沿用原响应。

[监管消息](supervision-events.ts)沿原操作号和待答复版本接入[站内收件](../communications/platform.ts)。要求和退补发给当前具备答复权限、能查阅原依据的企业成员，企业回复通知本轮签发人，办结通知本轮答复人。订阅、当前岗位、企业范围和原资料权限逐次核对。消息只带事项引用，正文和附件从原事项读取。

监管岗在[原事项](../../admin/reporting/governance.tsx)可对逾期且仍待企业回复的要求发起站内催办。已认领时只通知当前经办人。原轮次和上次催办次数共同防止并发重复发出，无有效收件人时事务回滚。已签发要求、答复草稿和催办分别沿各自修订回查，历史无期限的事项须回看原签发依据。

[答复更正依据](../../admin/reporting/reply-correction.tsx)可从本事项往返、已确认期间和本企业周期报告明细选择。其他运输与账票凭原编号和版本回读。仅带入企业、类型、原编号和版本。保存草稿、提交原保存版及直接回复均按[对外用途](references.ts)重新核对，内部考核与尚未确认的期间不得作为更正结果。原经办人可按原读权打开旧草稿、移除不适用的引用后重存。

[企业经办](reply-work.ts)以本轮要求修订定位 `supervision_reply_work` 原收据，另核经办修订。受理人可认领本企业待回复事项，保存内部草稿并转给仍能核对原件和材料的在岗答复人。企业经办列表只读归属，当前经办可取本轮草稿，原操作人回查本人收据仍须通过当前资料及答复授权。已认领事项只能审核提交本轮保存版，未认领事项兼容原直接回复。对外往返只保存选定说明、依据、措施、计划、披露范围和获权附件及更正引用。内审意见和转办记录只留在企业经办原件中。退补后新一轮重新认领。

在[报表来源](../../admin/reporting/reference.tsx)选择“要求企业说明”，沿原对象及修订进入[签发预览](../../admin/reporting/supervision-submissions.tsx)。企业在[事项列表](../../admin/reporting/index.tsx)按本轮经办筛选，从[原事项](../../admin/reporting/governance.tsx)认领、[保存草稿或转办](../../admin/reporting/reply-work.tsx)，核对对外版本后提交。政府按原回复版本预览退补或办结。原号恢复、普通事项详情、企业列表和市级工作台使用同一监管事项范围。获权签发岗可核对已确认期间的身份和修订，金额、凭证、普通明细和监管批注仍分别核权。

两级列表按事项、问题、企业、原业务类型和编号检索。传入 `timing=all` 可读取签发期限，`pending` 和 `overdue` 仅筛选待企业回复的事项，`unspecified` 匹配历史无期限事项。回复期限按起含止不含筛选，状态计数和分页只包含来源可见的匹配记录。普通详情以 `include=schedule` 取得同一口径的期限。退补沿原签发时间和期限，企业回复后退出待答复逾期列表。

政府汇总按当前监管与报表权限读取已开通、暂停新增业务的企业。合同、原发布、首接及履约统计在同一事务按真实租户与企业归属投影，统计查询复用原货物和签收判定。成本期间统计从原费用、合同关联与核准版本读取金额依据。原业务明细、附件、企业报告导出和经营动作继续分别核对各自的读取与办理权限。

[监管统计投影](statistics-scope.ts)先计算获权范围的完整指标，再逐个核实原对象及版本。缺明细权时保留时间、区域、项目和趟次汇总，收起原始组成行、客户分组以及全部未获权的嵌套引用。按客户筛选须具备原订单读权。历史报告仍逐条复核全部来源。

[场站周期报告](station-activity.ts)按原经营企业、场站版本、工序和单位分组。按计划开始、实际完成或取消时点分别计数，期末待办含跨期未结任务。工时取开工、恢复到暂停、完成或取消的区间与本期的交集。已登记处理量取起止累计修订差额，未登记任务单列。实收储位沿原交接和释放记录计算本期占用，预留未实收、撤销的交接不计入。交出至实收耗时、仓位占用和处理能力分别展示。监管查看场站分组须能回查全部组成修订，保存、导出及历史回读沿当前交接读权复核。

首接支持现场计量后补登。原合同须在登记时已经接受，现场时间须早于或等于登记时间。截止时已知的原收据按现场时间归期，沿项目、货物、原首接键去重。

[线路采用](route-adoptions.ts)沿原计划关联读取采用收据、草稿和确认版本。按计划类型与计划编号去重，确认时间决定归期，登记时间决定截止时是否已知。单方确认、候选和重放均不增加计数。汇总沿监管或运营范围，原明细再核当前线路、计划及合同权限。

[确认参加者](supervision-submissions/service.ts)和[根原收据复权](service.ts)对当前获权政府身份使用监管范围，不让同一账号兼任运营时的`operationsEnterpriseIds`覆盖政府监管范围；只复制本次读取上下文，不修改原access。预览、提交及原号仍要求原政府权限，仅有运营身份不能提交，企业的运输、财务和经营动作没有新增权限。

普通政府总览、监管事项列表／详情、原明细下钻及报表原收据读取同样按当前政府权选择范围，须同时具备`supervisionRead`、`dataScope=all`及`reporting:read`；兼任运营不缩掉合法监管范围，也不补造政府权限。专用`previewOperationsIn`继续核原运营企业集合，不走这一政府读取选择。

[原确认页面](../../admin/reporting/supervision-submissions.tsx)绑定原页面/会话和路由代次，核事项企业、ID及预览命令与本次输入一致。预览后的“返回修改”仍保留未保存保护，只有取得原提交收据才清理该保护；预览不作为事项已持久化的证据。

必要stdin冒烟先复现政府身份被运营企业集合误挡，以及根原收据同样被误挡，再调用实际确认服务和报表收据入口验证修复：预览不写、原事项/事件/期限/收据只存一次、同号恢复、原access不变、纯运营提交拒绝。服务根noEmit本组无诊断，但完整依赖图仍有中心文件`observeUpload/scanFiles/listFilePage/FileContentReadResult`类型接线错误；没有绕过这些诊断登记全绿。页面仅做源码/类型检查和Impeccable detector，真实HTTP、SQL、Agent宿主及实页未验，没有新增测试脚本或临时环境。

## 独立运营查询与事项

[运营查询](operations/service.ts) 分为 `analyze(principal, input)` 当前原记录和 `statistics(principal, input)` 原期间指标。[HTTP贡献](operations/http.ts) 分别为 `operationsAnalyze` → `POST reporting/operations/query`、`operationsStatistics` → `POST reporting/operations/statistics`，统一要求独立 `platform-operations:read`，不能复用本人原收据 `operations:read`。

[运营页](../../admin/reporting/operations.tsx)默认查询获权企业目录。企业名称检索在当前运营授权集合内、分页前执行，查询业务和期间指标使用选中的原企业标识。只有企业目录与名称字段均获权才返回归属企业名称。清除企业筛选恢复当前运营范围，不改变登录账号的企业岗位。

[业务记录](../../admin/reporting/operations-records.tsx)按原项目、合同、运单和异常的状态与更新时间筛选，结束时间不含在内。字段许可在筛选和计数前核对，合同与项目货位按原所属或保管企业读取。进入[治理材料](../../admin/reporting/operations-cases.tsx)时携带原企业、对象和修订，关联多项来源须逐项核对。拟接手人沿[客服受理规则](../communications/governance-intake/participant.ts)从当前企业在岗人员中选择，保存与分派仍核每项材料的接收范围。

[企业目录分页](operations/enterprise-directory.ts)在当前租户读取同一授权集合的登记名称和修订，每批一百家，先核总数与唯一归属，再按名称和原企业号筛选。本页仍从原字段来源逐家核实，缺页或修订漂移时停止返回。单次跨企业统计、其他业务查询的处理上限不限制目录翻页，运营查询权不产生经营岗位。

`createOperationsSources(authority, other, reporting)` 的第三参数取原 `MultimodalReportingService`。`statisticsIn` 通过 `previewOperationsIn(store, access, principal, enterpriseIds, reportQuery)` 在同一 Native 共用原期间、时区、筛选、同比、收入确认和金额算法；不在当前记录页加总收入，不保存另一报告。`OperationsAuthority.metrics` 必须明确当前获权指标，查询前后重核版本；企业集合取原权威。结果分页不改变指标总值，缺金额仍null；统一来源更新时间没有原事实时保持null，读取时间和数据截止单列。每行来源/事实最多50条，并返回原总数，不能把截断显示当全量。

运营读取历史报告、账票时，原宿主须供给 `operationsRead + operationsPermissions=['platform-operations:read'] + dataScope=all + operationsEnterpriseIds`；经营写入仍拒绝。中心负责原 Auth/Guard、目录当前授权，以及 `finance-sources/finance-reporting-sources` 的同事务对象／文件复权。运营身份不能以政府意见或企业资料确认方法写业务。

[治理事项](operations-cases/service.ts) 的 `assertReceiptIn(context, storedReceipt)` 供根 `/operations` 直接复权并返回原草稿收据，不再次进入 execution。`OperationsCaseDraftReceipt` 从独立 enterprise-contracts 消费企业结构，避免根统一收据注册时循环初始化。

T43 原提交收据必须是 `support/create_assign/operator` 且 targets 为空；收据 enterpriseId 属于**现任责任**（可以null），不是草稿目标企业。返回 `currentResponsibility` 和 `pendingAssignment` 分别表示原版本现任与待接手目标；原版本/请求者/标题正文、目标企业/人员/期限及命令摘要仍精确核对。中心 [治理参加者](../communications/governance-intake/README.md) 校验当前责任、逐材料释放和唯一 `createAssignedSupportIn` 写入，完整治理来源存原客服对象；本域不代写工单。旧提交结果回读原版本，当前事项详情另按当前对象复权。后台恢复先读取精确草稿绑定的原收据，不能把另一工单的收据认作本次提交。

## 事实与计算

政府跨企业汇总在返回前再次读取原监管企业集合，并逐企业复核当前可见性和报表读取权。集合增减或其中一家企业退出可读范围时拒绝本次结果，集合顺序变化不影响同一范围；只复核原授权，不重算本次金额、裁剪旧汇总或新增事务。

普通报表、期间、监管与绩效读取在原查询结束后再次核当前企业范围与读取岗位；统一原收据、周期报告同Native读取及同号恢复也在原引用检查后复核。运营批量预览再次核完整的原企业集合，不借政府权限放行。此次复核不重算已保存报告，不新增事务；新报告仍要求原保存权限和财务岗位。

[ReportingSources](ports.ts)只读原责任模块：`dataset` 提供当前获权企业集合、截止时间、来源版本及各类完整性；`reference` 按同一对象版本复权原明细和附件；`supervisionEnterprises` 提供政府正式可读企业；`attachment` 核对本企业公共文件的ID、名称、SHA-256。缺来源明确待核，不回填零值。历史报告、导出和绩效确认再次核原记录当前权限。

报告、监管事项和绩效确认列表由[可见分页](list-scope.ts)在原事务按仓储顺序完整读取候选，逐原引用复权后计算可见总数和窗口。任一来源已撤权或不可见时整条记录不进入结果；历史报告的金额、明细和快照不裁剪重算。结构或企业范围异常、来源故障、候选总数变化和重复记录直接失败，不能伪装为空列表。当前接点只有逐对象授权，此路径成本随候选数增长；窗口满后仍须核完剩余候选，不能截断后声称总数完整。仓储原筛选及排序保持，后续范围索引须由真实来源权威提供。

[财务计算](finance.ts)读取原费用、收入、核销、成本与蓝红票；[规则](rules.ts)负责时间窗口、精确比例和完整期间净利润；[聚合](aggregates.ts)提供业务时区趋势、区域排行、客户收入占比、主合同联运口径和共享趟次。主合同成交额与企业营业额分开，未实际发生两种方式不计实际联运；缺里程、金额或完整成本不补齐。

不完整范围的财务总额返回 `null`，已知明细保留；只有来源完整的空账可确认为零。期间确认指纹包括原费用、调整、核销、成本、票据及业务维度；之后变化须追加期间更正确认。税费明细逐条引用原期间项目，不复制整体净利润或税费合计作为每行金额。

[期间原账预检](period-review.ts)对已保存的企业草稿核对同一期间、时区与全部业务。具有期间办理和结算读取权的企业财务或管理员在[期间资料页](../../admin/reporting/period.tsx)复核合同数、账内未税收入、成本与待办。预检和确认共用原销售与采购行、附加费、理赔、自营成本及对账争议检查。核准未入账、税务暂估、原范围不全或账外收入成本未排重时保留缺项。旧版确认与缺项确认保留原语义。

确认时重读原账并核对经办人、草稿修订和已展示的来源。仅同口径核齐后保存企业确认依据。报表再按截止时间核对原流水和[费用来源版本](postgres.ts)。同企业、同期间筛选时先复核完整核账版本，再取命中合同的原分摊金额。企业报告保存核账版本引用，实缴税费与净利润仅按企业整期列示。[期间更正](../../admin/reporting/period-history.tsx)对比原确认金额与本次预检或更正确认的金额，补充明细另按来源凭据对比。期间确认与合同财务结清分别办理。

[成本下钻](financial-references.ts)按原分摊来源核对[核准依据和原收据](../settlements/direct-cost-basis/service.ts)，核实全部分摊业务的当前读取权后列整笔含税金额、进项税及可抵扣、不可抵扣部分。分摊明细只列本合同金额。未核税额保留未知，旧版缺依据时保留原账，不从后继版本补值。

每笔原费用的调整、收入和正反核销，在期间筛选前核对正文的租户、企业、费用ID及明细唯一性；原索引与正文不一致或重复记录时拒绝本次汇总，不能跳过异常行后报完整金额。期间金额、负待收余额与已保存历史的原计算语义保持。

从原件返回同一报告时恢复财务指标及待收筛选，客户和账单选项只取重新获权的明细。原件时间附业务时区。[独立运营统计](operations/service.ts)逐项选取登记的来源字段，企业看板用于筛选往来方的附加信息留在原报表内。

[企业统计与原报告](../../admin/reporting/view.tsx)共用[财务看板](../../admin/reporting/financial-dashboard.tsx)。[查询](../../admin/reporting/workspace.tsx)用 `revenueShareBy` 选择客户、线路或归属地区，用 `revenueInterval` 选择业务日或月。未指定时按客户、业务日汇总。分组保留净额，零分母和缺成本保留原因。同比按业务时区核对上年同期两个边界，其他对比期只列两期金额。新报告的 `financialBasis` 随快照保留毛利和对比期收入，历史快照缺少的依据不反算。

[区域明细](finance.ts)沿[财务确认与冲减](../settlements/charges.ts)逐项记录地区净额。查询的运输区域筛选仍按原业务起讫地，收入归集只用财务确认的份额，缺项单列未归属。监管统计先汇总再按当前来源权裁剪原行，分组下钻限于已获权的引用及相应地区。看板分别呈现实缴税费与 `financial.invoiceTax` 的销项蓝红票税额净值，两项各自保留缺项。

[期间资料列表](../../admin/reporting/index.tsx)按创建日期、核算期交集、币种、来源凭据、确认状态和修订查询。核算期用含起点、不含终点的时间范围，凭据按不区分大小写的字面子串匹配。[仓储](postgres.ts)在分页前应用条件。传 `includeAmounts=true` 时，[期间核算](rules.ts)按原确认口径分别返回账外收入、账外成本、期间费用、实缴税费和其他损益，缺来源、未核实或未排重的类别保留空值。

[期间草稿](../../admin/reporting/period.tsx)由本企业有期间办理权的财务或管理员按已保存修订退回补正。暂存保留退补要求，提交 `supplementReply` 后才能核对确认。最近一轮意见与回复保存在原草稿，早期修订沿原操作收据回查。本企业可按 `supplementStatus` 筛选待补正和已补正记录，监管及独立运营的期间读取排除内部意见。

[期间更正](../../admin/reporting/period.tsx)从已确认版本另建同一核算期和时区的草稿。保存、退补与确认都核实原件仍然有效。[版本回查](../../admin/reporting/period-history.tsx)按来源凭据比对两版明细。查询周期报告时传 `periodId` 仅匹配该企业、期间编号及确认修订，仍按整份原报告的可见范围分页。

[财务分页包装](financial-pages.ts)在原报表服务的当前查询、同比及期间确认入口核费用、直接成本和票据的完整分页。每页须与原总数、请求窗口及前页连续，原记录逐类去重并核租户／企业；来源仍有记录却返回空页、部分页、重复记录或变化总数时拒绝汇总，不能结束读取后报成精确零值。完整空范围仍可为零。包装保留原仓储实例、Native、查询与范围参数，金额及历史指纹继续由已冻结的财务计算决定。

本接点由原服务内部消费，无新增HTTP、权限、表或收据结构；中心标准包须一并纳入新增包装源码、编译JS及声明。必要内存冒烟已用原报表服务复现空页仍报零，并核费用／成本／票据缺页、跨101条来源的漏页／重复／总数变化及原租户归属；完整空范围为零，原收入70.00和待收余额-20.00及财务指纹不变，读取不写入。服务及包装两根原配置noEmit无本地诊断，完整依赖图仍有9项公共附件／文件出口错误，整体退出1。未运行真实SQL、HTTP或页面，完整业务来源和整Core验收仍须原中心核收。

订单计数、合同组成和货运指标同样区分已知明细与全量总值：原范围不完整时总值为`null`，按客户／线路／方式／区域筛选货运时也要求所依赖的业务范围完整。在途或待运状态存在未知项时不能计作零；完整空范围可以返回零。原组成行及其来源保留，已保存报告不重算。

上述普通监管读取与完整性修复已分别用stdin复现并调用原服务／计算入口验证：政府与运营范围分开，读取不写入；缺范围或未知状态保留`null`，完整空范围为零，明细不丢。当前服务根noEmit本组无诊断，整体仍有9项公共文件接点诊断，未做真实SQL／HTTP／页面验收。

`ReportReference.kind='period'` 由[共用下钻](references.ts)在当前报表事务读取本域期间仓储，校验租户、企业、原ID及精确修订后返回原金额、来源和确认依据；[报表服务](service.ts)、普通监管和[监管确认参加者](supervision-submissions/service.ts)共用它，外部 `ReportingSources.reference` 仍负责其他原业务对象。期间更正另建版本，旧报告、下钻、导出及原收据继续指向原确认，不以当前期间替代，也不因运输来源不处理期间引用而阻断报告保存或监管说明。来源返回其他对象、企业或版本是错误，不能过滤成空列表。

[报表图表](../../admin/reporting/charts.tsx)消费正式 `/native-ui` 的 `BarChart` 与 `/ui` 的 `DonutChart`，数据和下钻均来自同一报告快照。绘图使用安全整数，未知、负值或超精度数据保留表格原值，不虚构图形。区域地图仍需原区域定位事实和正式公共地图接点，当前区域表格不代表地图验收。

`ReportingDataset.trips` 由原共享趟次唯一责任模块提供，使用 `ReportReference.kind='trip'`。每个原趟次只给一次，不能按运单展开重复计次；结束时间、装载核实、全程空载、空驶里程和各原单位消耗分别提供。未接来源使用 `coverage.trips='unavailable'`；可核趟次为零不计算空载率。按客户筛选共享趟次时保留整趟口径并明确未分摊。

[实配资源利用率](trip-capacity.ts)按原趟次发运与结束收据核对当次货物清单，取结束释放前的占用修订以及发运时引用的资源发布版。每个承载实体、占用窗口和计量单位分别列示，牵引车与挂车、实配资源与班期份额不相加。[箱位消耗](../waybills/box-capacity.ts)按同趟实体箱去重，缺箱份额时 TEU 待核。整趟发运清单无运单且没有货物占用才计入空载。缺失的计量或历史不按零处理。此口径覆盖已结束趟次，闲置与场站能力另核。明细和原报告回查沿当前趟次读权。

[粒度规则](granularity.ts)把期间有效对客合同数、涉及项目数、在线/核实线下成交数额分别保存到报告，运输与独立服务合同均可进入销售口径；采购委托和付款总单不进入对客成交。`ReportingBusinessFact.project` 由原合同/项目责任模块给 `projectId/transactionMode/contractOrderId/serviceScopeId/sourceVersion/sourceUpdatedAt`，缺关联不能按一合同一项目推定。独立服务明确不属项目可给 `project=null`；`contractOrigin` 区分 `online/verified_offline`，未核来源不冒充线下成交。

`ReportingFreightFact.firstReceiptSource` 必须包含原 `projectId/cargoSourceId/firstReceiptId/sourceVersion/sourceUpdatedAt`。相同原首接跨三个直接合同只计一次，来源数量/时间/区域或版本矛盾直接拒绝；三合同引用100吨的总量仍100吨，段作业量继续按原运输段单列。缺去重键时保留原明细，总量为null。发布/采用优化用原 `eventKey` 去重，不按分享企业计次数。这些字段由中心 `finance-reporting-sources` 接唯一运输事实，不由本报表补造；来源更新时间不得晚于报告截止。

绩效权重从本模块企业已确认版本取得，按报告截止时间选择当时已经保存且生效的版本。`dataset.weights` 不授予外部来源替换本企业规则的权限。报告保留 `policyId`、企业、样本、各分项和缺项，争议责任不扣为确定分数。

[趟次绩效](trip-performance.ts)按实际发运时间归期，取截止时原修订。每名指派司机及实际承运方每趟各计一个任务，自营由本企业承担。多张运单命中同一筛选条件仍只计一次。任务完成取趟次结束，准时率仅对已到达的任务比较计划与实际到达时间。安全和货损责任缺少归属依据时保留待核，交付批次十分制评价不能直接计入个人或承运商五分制评分。企业权重、考核明细、奖励改进和含考核的已存报告只供本企业内部使用，原趟次读取权变化后须逐样本复核。

绩效综合分直接对原样本比例加权，最后保留两位；显示为两位的平均评价和分项百分比不能作为下一步计算输入。运输平均时长与趋势分组使用原首发/完成毫秒差累计后取均值，单行小时数仅供展示；缺原时间保留未知，已保存报告仍按原快照读取。

[企业绩效确认](../../admin/reporting/governance.tsx)从已有报告分页选择，回读选中的报告后只能确认其中的司机或承运商。更换报告清空原选择，查询失败或样本失权时停止提交。更正时关联原记录并复核原样本与本次样本。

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

## 可见列表、期间下钻与计算精度的核收边界

本组入口为本说明、[service.ts](service.ts)、[governance.ts](governance.ts)、[list-scope.ts](list-scope.ts)、[references.ts](references.ts)、[supervision-submissions/service.ts](supervision-submissions/service.ts)、[rules.ts](rules.ts)、[aggregates.ts](aggregates.ts)和[确认页面](../../admin/reporting/supervision-submissions.tsx)，共9文件。原HTTP、仓储签名、权限及收据结构保持，中心标准包须补入两个新增助手的编译文件和声明；监管确认参加者仍随其原服务、期限仓储及HTTP贡献装配。未修改中心接线、迁移或冻结的[财务计算](finance.ts)。

必要noEmit检查无诊断；stdin调用实际服务配内存事务，核了三类列表跨105条候选的可见窗口与总数、不可见旧来源、结构或来源故障拒绝、期间准备/确认/更正、旧报告/原号/导出不变，以及期间监管说明→企业回复→政府复核→过期后原号读取。新期间利润35.00时旧报告仍45.00；撤权拒绝读取。没有新增测试脚本、临时文件或服务；这些证据不包括真实SQL、HTTP、页面、消息或模型验收。

计算精度的必要冒烟调用原规则与聚合：原时长1.0001/1.0051小时的总均值和同日分组均为1.00，单行显示仍1.00/1.01；评分5/5/4仅按评价权重得到93.33，混合样本比例权重得到78.00。缺原时间或争议责任不生成确定值，输入原事实不变；规则及聚合完成原配置noEmit。

## 原费用版本与抵扣覆盖来源

[财务明细](financial-references.ts)在原报表事务内复用账务与票据读取权威。费用、收入、核销、成本分摊及票据逐项核对企业、原业务及修订。票面取本企业的登记和更正来源，附件单独复权。监管预览、说明事项、历史报告及待办沿同一入口回查。无法核实抵扣收据时显示含税暂估。

[待收分列](receivables.ts)沿[原账仓储](../settlements/postgres.ts)回读截止时的费用修订、净核销及原账单提交版。正余额汇总减去负余额绝对值等于待收净额。已核到账扣实际退款和净核销后的账面预收、未确认费用草稿各自单列。在途退款和预收用途占用仍由收付账裁定可用额。按合同维度筛选时，只纳入已关联相应业务的预收。

[财务看板](../../admin/reporting/financial-dashboard.tsx)按往来方、收款类别和原账单筛选已获权的费用行。账单归集额只供核对。查看客户资料另需原主体读取权。保存报告一并记录独立明细的原引用，回查按[当前权限](statistics-scope.ts)逐项核实，历史报告缺分列时保留原值。

票税行按原匹配与本企业票面共同生效的时间和来源指纹回读，旧数字修订仅在账簿版本仍一致时可用。监管说明岗位可针对已确认的期间提出问题，缺少财务读权时仅校验该期间身份与修订，期间明细仍单独核权。

[原费用历史来源](../settlements/charge-history.ts)的唯一工厂`createChargeHistoryReportingSources(options)`返回`reference`与`costTaxBasis`，只读取原multimodal_operations费用收据。原号元数据与领域结果继续由同Native的store.receipt解码；原actor不作为收件人或查询人的授权，当前与所用历史结果分别经过原读取权威。缺收据、冲突修订、漏页或当前失权不能当作完整来源。

中心在原ReportingSources构造后，将工厂返回的两项合入同一sources：`nativeIn`取[原仓储登记的Native](../postgres.ts)，`referenceIn`交尚未包装的原当前下钻函数，`assertReceiptIn`交[原财务服务](../settlements/service.ts)的同Native`assertReceipt`，保持调用者当前身份。不能将新reference回传给自身或另开统一原号execution。新文件的源码／JS／声明须进入原标准包，Root构造与资产仍由中心固定；没有新表或迁移。

[报表服务](service.ts)的本期、同比及期间确认都在原store／access调用该抵扣来源，[财务计算](finance.ts)按原确认修订与每次税额调整的可核收据判断覆盖关系；不能靠金额相同或updatedAt猜已核。未接来源或未覆盖时只保留含税暂估，原人工重新确认且原收据可核后使用确定抵扣。当前成本与已保存报告分别读取，旧报告不重算。

`reference.kind=charge`的旧修订从准确原费用收据读取，当前业务和该历史收据均复权。返回当次Charge原价税、抵扣和依据，不用当前配置或当前余额替代；原价税字段仍是该费用原金额，原报告中的调整后金额继续来自当次报表快照。其他来源保持原reference，当前版本保持原下钻入口。

## 跨期采购差额

[财务计算](finance.ts)同时核原费用和不可变差额的发生时间。两者落入不同查询期间且缺明确成本归属时，期间成本及暂估总额保持待核：不能把本期差额静默漏掉，也不能把当前整笔价税回填原期间。原费用在期外、本期有差额时列原调整、发生时间与有符号含税变动，期间成本值为空；含税变动不等于已确认净成本或可抵扣税额。原费用在期内而调整跨期时也保留待核原因，不输出一个貌似完整的成本值。原数据和该缺项共同进入报表指纹。

原抵扣收据证明累计抵扣及覆盖的调整。采购费用和差额的期间归属取[财务核准](../settlements/cost-periods/README.md)。[报表服务](service.ts)在本期、同比期间及原期间资料确认中读取截止时已保存的核准，按有效期间行计入一次，并保存原核准单号、期间及对应费用下钻。已保存报表继续读取当时快照。
