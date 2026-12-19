# 负开票余额与红冲待办

本模块落实费用调减后已开蓝票超额的持久待办，关联原销售费用、蓝红票分配与差额，并为原结单增加阻断。它不执行红冲或退款、不生成新债权，也不改写原票、费用、依据、报告和操作收据。入口是唯一工厂 [createInvoiceRedCorrectionTasks](index.ts)，返回 [原事务参加者](service.ts)；[合同](contracts.ts)与 [绑定端口](ports.ts)同目录导出。

## 原金额与历史

[assessment.ts](assessment.ts)复用原 [chargeAmounts](../../settlements/ledger.ts) 和 [invoiceQuota](../ledger.ts)，逐费用复核当前销售业务权威。只计原仓储的有效蓝红分配；每笔成功红冲还须不超过其引用的原蓝票行，不能借其他蓝票行的余额抵减。红冲申请 approved／issuing／unknown 不作为成功红票恢复额度。

费用调减可能使旧开票依据失效。此时不沿用旧 eligible 或当前计价配置，而以已确认费用价税作为合法可开额上界，保存可证明的各分量超额下限、`quota:null`及不完整状态。重新确认真实依据后，再按原额度核对。当前来源须锚定已确认版本，允许原争议来源缩小 eligible，不能更换票面、计税字段或扩大原确认额度。

未税、税额、含税超额下限分别表示已知差额，不能拼成一行可直接开出的红票。只有成功蓝票净额确实超过可开部分或已确认费用上界才首次建立待办；只有在途蓝票导致负额度时保留原请求阻断，不伪造红票任务。没有票据风险只证明本次已确认费用检查，不证明整个合同的费用、退款或采购义务已齐。

当前记录以原 chargeId 唯一，同源指纹不新增修订；源变化追加完整不可变事件。首次原操作、创建信息和 origin 始终保留；核平后再出现阻断追加 reopened。当前读取和历史读取仍核原费用、准确主体、每个蓝红分配的原 match 与当前岗位权限，不因原分配退出活动集合而重算历史。

## 同 Native 构造与原动作接点

`execution/visible/sources`沿原票据执行器、企业读取和当前 `InvoiceSources.business/basis`。`nativeIn`只能取得原执行器登记的 Native；`repositoriesIn`返回相同 Native、tenant、原 store 对象及 [PostgresInvoiceRedTaskRepository](postgres.ts)。不得使用根 Prisma client、新事务或复制的 store/access。`assertOriginIn`须核准本次原费用／票据写入授权、准确操作号和费用；不是新增开票或资金授权。

自动观察调用 `observeIn(originalInvoiceContext, chargeId, originalOperationId)`：

- 原 [charges.decide/adjust](../../settlements/charges.ts) 的已确认费用变化后。
- 原 [basis.confirm](../basis.ts) 保存新确认依据后。
- 原 [registry.match](../registry.ts)、[corrected-match](../corrected-match.ts) 及合法作废事件改变有效分配后。
- 原 [registry.registerIn](../registry.ts)、[corrections.resolve](../corrections.ts)、[transcriptions](../transcriptions.ts) 及 [requests.decideIn](../requests.ts) 改变隔离或在途状态后，对完整受影响费用观察。

这些钩子必须在原动作获权执行分支、原仓储变更之后和提交之前调用，失败随原事务回滚；操作号复用原动作。原收据重放分支只复权并返回历史收据，不再次执行观察、换号或创建待办。多笔费用各自关联同一原操作，不新建操作账。

中心现已在 [services.ts](services.ts) 绑定同 Native 仓储、原动作观察及结单来源包装。[changes.ts](changes.ts) 从原结果和更正前后关联穷尽受影响费用，再核当前已确认销售费用；原 `InvoiceChangeParticipant` 和 `SettlementSources.changedIn` 只在新动作执行分支调用，复权后的历史收据不再次观察。中心的 `invoiceCloseout` 沿原结单来源调用上述包装，正式财务结清仍复核本项阻断。

新销售费用调减确实入账后，同一原事务先退回受影响且尚未外发的已提交、已批准蓝票申请，再核当前红冲阻断。合并申请退回整份，保留原申请的逐行价税和修订历史；以后按最新费用与开票依据重新提交。原草稿本来可改，继续按原规则复核。已有外发号、外部受理引用、真实账簿或票面差异的申请不自动释放；原办理的退回／撤回也不能绕过已有真实票据依据。每份自动退回沿原票据收据及审计留痕，关联原调减与财务操作号。重复读取或已经入账的原来源不再退回后来的申请。

人工退回、撤回、原申请改版与自动退回共用[原外部证据核对](../requests.ts)。旧已审核记录仅留下官方引用时，可沿同一引用登记原结果待核，保留旧金额和占用；后续只有真实票匹配或核定失败才处理占用。登记待核不启动外发，也不表示已成功开票。审核、退回和撤回表单不附带新的官方受理或结果引用。

中心装配原 [SettlementSources.closeout](../../settlements/ports.ts) 时可直接用同一实例的 `wrapCloseoutSource(originalSource, contextIn)`。`contextIn`须返回原 store、原 access 和准确 enterprise 的 `InvoiceContext`，仍由原 Native 绑定核验。包装仅把原 `financialSourceComplete` 与本票据检查完整／无阻断条件相交，追加原因及确定性来源版本；复制本次 details 的来源版本，不改原对象。原完整性为 false 或原来源缺失时不会改成完整。原 `invoicesComplete`、履约和单证状态保留。

正式确认路径是原 [closeout.create](../../settlements/closeout.ts) 的 `confirmFinancialSettlement` 分支，仍保留原账单、资金、退款及付款分配门槛。原 `assertFinancialSettlementIn` 复核该分支，普通报告读取／保存不因存在待办而被禁止。

[结单票据核对](assessment.ts)还读取本企业已确认应付费用所关联的供应商红票，以及原已匹配来票的依法作废结果。迟来的更正会改变当前结单来源版本；供应商红票尚在待核账簿时，保留阶段报告并暂停正式财务结清，待原匹配或纠错办理后再确认。日常来票核验、交付等事件不作为红字更正，历史结单报告、原应付及原履约状态不变。该检查不生成采购方红冲待办、不返回票面或认定抵扣；缺原完整义务来源仍不能结清。

## HTTP、后台和持久化

[HTTP 贡献](http.ts)只有三项 GET，audience=operator、permission=invoices:read；沿原财务／政府监管／独立运营读权，均不取得企业写权。recordId 为原 chargeId：

| 路由键 | 原路径 |
| --- | --- |
| invoiceRedCorrectionTasks | enterprises/:enterpriseId/invoices/red-correction-tasks |
| invoiceRedCorrectionTask | enterprises/:enterpriseId/invoices/red-correction-tasks/:recordId |
| invoiceRedCorrectionTaskHistory | enterprises/:enterpriseId/invoices/red-correction-tasks/:recordId/history |

列表完成候选扫描及逐条当前复权后才计算可见总数与分页，不在原始单页删行。该读取开销随候选数量增长；失败不返回部分成功总数。后续完整范围生产者若转为数据库谓词，须保持同样授权和完整性。

[后台贡献](../../../admin/invoices/red-correction-tasks.tsx)导出 `invoiceRedCorrectionTaskPages()` 两页和 `invoiceRedCorrectionTaskAction(enterpriseId)`。原企业 [票据工作台](../../../admin/invoices/index.tsx) 的 actions 已接该入口；两页及三项 GET 沿 [module.ts](module.ts) 的原子域贡献装配。队列默认待处理，详情分最近核对、首次差额及完整历史；只导航既有 invoice-detail、invoice-basis、settlement-detail，金额仍取原服务。空列表和本项核平都不表示合同已财务结清。身份／企业／路由切换重置页面状态，失败隐藏旧事实，当前与历史版本不一致要求刷新。

[schema.sql](../../../migrations/001-postgres-baseline.sql)保留原结构候选；中心已登记 [035 正式迁移](../../../migrations/001-postgres-baseline.sql)，当前待办和历史分别保存到两张独立领域表，由同一 Native CAS 更新并追加事件。数据版本、HTTP／子域／宿主和清单由中心统一维护，不扩 `multimodal_operations` result 列或全局 CHECK。源码接线和迁移声明不表示真实数据库已应用，也不表示运行页面已加载该版本。

## 必要验证与边界

2026-12-07，stdin 调用实际工厂、原 schema 及内存仓储通过：1,200→1,000且旧依据失效仍保留200待办、同源重放不加版本、unknown／部分红冲不提前核平、成功红冲200后解除本差额、再次调减重开及原历史不变、当前业务／岗位撤权、准确 Native/store、历史 match 缺失、源变动与逐原蓝行限额；只有在途蓝票冲突时不制造红票任务。追加读取结束前岗位撤权、当前依据版本锚定及空范围权威撤销检查通过。原对象内容在观察前后未被修改。

实际工厂的结单来源包装在选定内存原来源中通过：超额追加财务阻断、核平改变来源版本、原完整性为false或原来源缺失仍保持、准确store/access拒绝复制视图；原结单来源和附件对象不变，不开启新事务或写入。未把该检查称为完整结单服务或SQL验收。

实际 Postgres 仓储在纯内存 SQL 端口验证成对当前／历史写入、CAS 冲突不追加历史、首次来源不覆盖、状态事件、只读拒绝及完整空页计数。原宿主 `postgresStructureFromMigrations` 识别草稿两表（11／6列、1项RESTRICT外键）。这些只是参数与结构检查，没有执行 SQL。

后台单根原配置 noEmit=0诊断，Impeccable detector=[]；本包13份直接运行时源码没有 Node／Prisma／Nest 引入，外部包仍沿正式出口。最终服务端本组无本地诊断，完整活动依赖图有11项诊断：9项公共文件接口错误（attachments application／ledger／ports及根 service 的 FileContentReadResult），另2项来自中心正在接入的退款申请组合（根 service:260 缺 settlementRunner／settlementSources，refund-applications/services:18 原执行器仓储尚缺 refundApplications）。整体 noEmit 退出1，不能称全包类型绿色；不修改中心活动文件或重复检查追赶其HEAD。原配置保留，未跑 npm 生命周期或生成产物。

自动观察、结单包装／确认分支、三项 HTTP、两页工作台入口与035迁移已在上述中心源码接线，中心固定候选检查以其原阶段证据为准。完整义务来源仍须原生产者，不能从现有费用或空记录推定合同已结清。真实 HTTP、SQL 事务／并发、对象存储、页面、税务渠道和整 Core 原验收未做；不以源码接线完成 MM-11 或 MM-10。
