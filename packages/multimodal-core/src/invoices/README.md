# 票据接点

[入口](index.ts)导出 [合同](contracts.ts)、[服务](service.ts)、[HTTP贡献](http.ts)及原收据投影。[MySQL仓储](mysql.ts)只使用传入的企业原事务；[正式迁移](../../migrations/014-invoices.sql)已纳入中心迁移链，导入模块不执行迁移。

`MultimodalInvoiceService(execution, visibleEnterprise, sources, clock)` 依赖真实费用、MM02主体和财务成员、原公共文件ACL与当前客户订单授权。原操作号、企业快照、`invoice_result` 和审计一起提交；开票申请、额度占用、真实票据、匹配版本及税务事实分开保存，没有税务或支付执行器。

## 人工核实开票依据

[人工确认服务](basis.ts) `service.basis.prepare(principal, enterpriseId, chargeId)` 读取原实际费用、主体及上一确认版本；`confirm(principal, enterpriseId, input)` 使用 `ConfirmInvoiceBasis`、当前财务成员和 `invoices:review` 追加不可变版本；`history(principal, enterpriseId, chargeId)` 读取原版本链。对应HTTP为 `prepareInvoiceBasis`、`confirmInvoiceBasis`、`invoiceBasisHistory`。后台工作台提供“人工核实开票依据”，缺失的双方纳税身份、票种、渠道、合并条件与依据须真实填写，不生成默认税务事实。

中心直接将 `InvoiceSources.basis` 绑定为本模块导出的 `readVerifiedInvoiceBasis(store, access, enterpriseId, chargeId)`，在原事务内读取，不嵌套 `execution.run`。确认核原费用修订、主体、调整指纹、价税及原计费快照；当前事实变化后拒绝旧依据用于新申请。旧申请、已匹配票据及原收据仍保留当次版本。返回 `kind='basis'` 复用原 `invoice_result` 与审计；政府只能读取，Agent无确认执行器。

仓储新增 `verifiedBases/appendVerifiedBasis`，使用 [正式后继迁移](../../migrations/017-invoice-basis.sql) 的 `multimodal_invoice_verified_bases`；每费用的版本与前驱受原租户事务和唯一键约束，只追加。源码草稿不作为运行输入。若尚未确认真实资料，`readVerifiedInvoiceBasis` 返回缺失；禁止用MM02名称或MM16税率填充缺失的税务身份和渠道。

蓝票额度与原蓝票行可红额度分别计算。审核后占用，外发 `unknown` 保留原号与原额度，成功匹配真实外票才从申请占用转换为实际分配。真实原票按租户统一身份查重，两家企业分别保存业务账簿和各自获权附件，错票先隔离，不改企业债权。红字更正沿原蓝票行保留真实历史。

两种交易模式仍逐实际销售企业、原费用与销购抬头核额度。付款总单/受益分配不进入开票额度来源，不因合并付款合并不同销售方。人工确认的 `InvoiceBasis.project` 只从原费用保存的 `FinancialProjectSnapshot` 取得，客户申请行保留该当次项目/合同服务范围；旧依据缺项目关联时返回null，不拿当前项目配置填历史。

同号但正文指纹不同的登记保留为不可变原文的 `InvoiceObservation` 待核记录，返回原收据 `kind='observation'`，不覆盖原票、不冒充重复成功。受影响费用暂停继续开具，关联在途申请不能按无结果释放。

首次在另一企业登记同号差异时，同事务创建本方隔离账簿并在观察记录 `bookId` 中引用；双方分别核实各自版本，不因另一方先录入而无法纠错。未匹配蓝票可按核实原文补正漏录行，红票既有原蓝行关联不能静默转接。

| HTTP路由ID | 服务方法 |
| --- | --- |
| `invoiceObservations` | `registry.observations(principal, enterpriseId, query)` |
| `invoiceObservation` | `registry.observation(principal, enterpriseId, recordId)` |
| `resolveInvoiceObservation` | `registry.resolveObservation(principal, enterpriseId, recordId, body)` |
| `matchCorrectedInvoice` | `correctedMatches.match(principal, enterpriseId, recordId, body)` |
| `correctInvoiceTranscription` | `transcriptions.correct(principal, enterpriseId, recordId, body)` |

核实观察记录须关联同企业同原票及全部受影响费用，保存官方原票核实引用和当前账簿版本；它只确认原登记内容，不修改原票事实，原账簿仍隔离时不会因此解除隔离。

首次人工录入有误时，先登记同号的正确官方原票内容，再通过 `POST enterprises/:enterpriseId/invoices/observations/:recordId/transcription` 确认录入更正，使用 `ResolveInvoiceObservation` 输入。服务只给本企业未匹配且未进入红冲、作废链的原票追加 `InvoiceTranscription`；原 `invoice_documents` 不覆盖，账簿 `activeTranscriptionId` 指向本企业核实版本，观察收据仍为 `kind='observation'`，`resolution.transcriptionId` 定位原更正结果。票面唯一身份、颜色及原蓝票行关联不能被静默转接。已参与匹配的票据继续走业务纠错，不把录入更正当作税务更正。

[票面读取](documents.ts)提供 `invoiceBookDocument(repository, book, cutoff?)`，费用匹配、红冲、客户与报表使用本企业核实原文；历史截止读取只选择当时已登记的版本。账簿详情保留首次 `originalDocument` 和追加的 `transcriptions`。注册、详情、客户票据及原收据重放均重新核公共文件权限与摘要；撤销文件访问不能通过旧收据取回附件资料。列表不携带未核权文件内容。

`customer.options(principal, enterpriseId, customerId, business)` 对应 `customerInvoiceOptions`，逐费用复权后返回当前销售抬头、原额度与冻结原因，不公开采购、预算或原内部依据。客户申请由原服务再次核权、计税和校验额度。

客户申请和账簿的 `revision/sourceUpdatedAt` 来自原对象，原操作查询保留当次收据版本。申请行沿保存的 `chargeRevision/sourceVersion` 找精确人工核实版本，找不到来源时间则返回 `null`，不取最新依据。可申请额度另给 `quotaSource`。`invoiceBookDocumentSource` 与原票面读取共用历史版本选择，同时提供首次登记时间、当前本方录入更正版本及时间；客户 `documentSource` 区分票面来源与账簿修订，开票日期不代替记录时间。

T17 的独立运营读取由 [InvoiceContextRunner](context.ts) 消费当前 `operationsRead`、`platform-operations:read`、`dataScope=all` 及 `operationsEnterpriseIds`，无需借企业财务成员或政府身份。经营草稿／票据写入拒绝；原票、历史更正及收据仍复核公共文件ACL。中心须在原 Guard、Native角色投影及实际费用来源中接入相同读权，不能只在页面放行。

`createInvoicesClientPort(http, files)` 位于[客户适配](client.ts)。原HTTP由宿主注入，`files.prepare` 只准备公共文件原下载定位，`execute` 仅沿该原下载；只有服务端 `downloadReceipt` 核实真实完成后才记录票据下载。点击、响应成功或临时URL都不视为下载完成。失应答保持原操作待核，不能自动重下；缺公共下载恢复事实仍须由原文件域处理。客户原收据增加 `bookId`，用于核对下载账簿目标。

部分隔离红冲通过 `POST enterprises/:enterpriseId/invoices/books/:recordId/corrected-matches` 配对。本次输入包含蓝票完整行分配、全部已核实红票的当前账簿修订及完整行分配；每一红票分配由服务端关联本次同费用原蓝票行。原事务内校验净可开额度、保存蓝红票完整金额、转出蓝票原申请占用。原 `kind='book'` 收据可选携带 `relatedMatches: [{book, match}]`，中心须保留此字段并按本模块投影校验，不另造操作收据。服务复用当前实际费用依据，不支持把错误主体或税目强配到费用。

`InvoiceRepository.documentRedIds(documentId)` 只返回同租户已登记红票引用，校验同一张票在另一企业登记的更正事实是否仍未在本企业核实；不读取对方业务分配或私有文件。双方各自按原权限核实账簿，不相互代写。尚未核实的原红票阻止继续申请红冲；依法作废不能与真实红票重复释放额度。

[后台贡献](../../admin/invoices/index.tsx)以申请、票据与同号差异集中办理，文件服务由宿主 `upload/download` 供给。[客户合同](customer-contracts.ts)及[客户HTTP](customer-http.ts)只开放当前本人或原企业客户财务授权；下载回执必须来自公共文件真实完成记录。中心应将新增收据种类、仓储、权限和路由加入原宿主后再做真实页面验收。
