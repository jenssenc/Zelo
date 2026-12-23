# 账单逐行认可与异议

[静态贡献](module.ts) → [原执行器绑定](services.ts) → [逐行往返服务](service.ts) → [同 Native 仓储](postgres.ts)与[独立原收据](operations.ts)。[合同及本方投影](contracts.ts)、[HTTP](http.ts)与[Nest 控制器](nest.ts)共用同一入口；[后台](../../../admin/settlements/statement-disputes.tsx)和[客户适配](client.ts)消费原请求、权限、查询缓存及操作寿命。

根仓储、统一原号、审计、子域及两端原账单入口已登记，客户与企业蓝票写入消费同一争议门槛。正式结构由[040迁移](../../../migrations/001-postgres-baseline.sql)声明；源码装配不代表迁移已执行或完整财务闭环已验收。

## 原账与往返

`StatementDisputeService.view/decide/respond/apply/originalReceipt` 都参加调用方原企业事务。`decide` 要明确全部原账单费用行，逐行保存原额、当前对账额、认可额、争议额和实际办理人；客户只办理本方，代登记须有真实反馈方名称、发生时间和凭据。`respond` 可逐次答复一行或多行，维持只登记解释，冲减或撤回只能引用已经落原费用账的真实 credit 调整。

每行满足“原额＝当前对账额＋已关联真实冲减”和“当前对账额＝认可额＋争议额”。同一原调整只归入一次答复，当前实现完整关联一笔调整，不拆分到多张账单。冲减不能侵占已认可部分；撤回整行须原账净额确实为零。答复不会成为对方认可，对方可以查看处理结果并再次提出异议，已保存的冲减关联和往返历史不能覆盖。

货主可从[逐行答复页](client.ts)选择已认可的原费用，进入原付款准备并保留账单号。[付款服务](../payment-orders/service.ts)在准备和确认时读取同一笔费用的逐行认可与替代链，并扣除原已核销和在途占用。从合同费用进入时同样冻结争议部分。争议未解除时，已有核销如果只关联费用，先从认可范围扣除；不能假定它已划给另一张账单。原在途结果与实际到账仍分别核实。

`apply` 关联原 `SettlementStatementService` 中准确金额、准确双方且实际双方确认的原账单结果。正金额变化继续在原账单建立替代、提交并由双方确认，本模块不复制旧签名创建替代。金额不变可关联已实际双方确认的原账单；整单原费用净额全部归零时才允许原账单变为 superseded。结果保留当次责任财务、时间、凭据及原／替代账单快照。原收款、核销、退款、税额和费用计算继续由原服务决定。

企业的[对账往返页](../../../admin/settlements/statement-disputes.tsx)从原读取取得可关联的账单及双方确认依据，不再填写替代账单编号。服务按已认可的原费用行和金额识别唯一直接后继；行顺序不改变认可依据，费用或双方确认不符时仍不能关联。已确认替代账单的[详情](../../../admin/settlements/detail.tsx)可返回前一张账单的对账往返；客户读取不增加内部结果候选。保存仍复核原账和当前费用，不改此前形成的账单、签名或收据。

[按已认可金额编制替代草稿](../../../admin/settlements/statement-replacement.ts)从同一原账单的逐行认可带入正金额费用。保存前重新读取原账、认可修订和费用指纹；原依据变化时保留说明且不提交。本入口只新增原账单草稿，提交、双方确认及后续结果关联仍分别办理。

历史按修订倒序分页，服务要求总数等于当前往返修订，并核每页连续修订、原账单和事件操作号。旧收据只返回原 actor、audience 当次快照，逐次核当前企业／客户成员及全部原业务引用；费用后来冲减或账单后来被替代不改写旧金额。原操作重放先复权回读，只有新办理才要求当前财务写入岗位。

## 原事务与独立收据

`createStatementDisputeServices({execution, settlementRunner, invoiceRunner, statementDisputeChangedIn?})` 返回 `statementDisputes` 和 `statementDisputeParticipants`。原 store 须登记 `statementDisputes: PostgresStatementDisputeRepository`；仓储构造参数为原 `tx/tenantId/writable/audit`，不能另建 raw 仓储、假审计或事务。绑定使用原 `multimodalNative/financeContext`，当前写入来源还须与原 principal、权限、操作号及 action 一致。

[schema.sql](../../../migrations/001-postgres-baseline.sql) 仅提供五张领域表结构候选：当前逐行记录、费用定位、不可变事件、原冲减归属、独立收据。正式序号、外键组合、迁移声明和执行由 PM 接入。操作号复用原 [operation-index](../../operation-index.ts) 的全域唯一键，`storageKind` 固定为 `statement_dispute`，真实企业快照与原 actor／指纹保留在统一索引；结果与 audience 写独立收据表，父外键指向统一索引，审计同 Native。不再插入旧 operations 行，既有退款／预收 legacy 历史不迁移。其他领域占用的号不是本域成功。

[独立解码器](operations.ts) `decodeIndependentStatementDisputeReceipt(tenantId, operationId, row)` 与 `StatementDisputeReceiptRow` 从本目录 [index](index.ts) 公开，根 LEFT JOIN 使用 `statementDispute*` 别名复用相同身份、企业、修订、动作、时间及正文核对；本域缺收据、部分空值或错域关联均拒绝，不能降为 absent。统一原号入口调用 `statementDisputes.receiptIn(principal, store, access, storedReceipt)`，复用调用方的原 Native，前后复核当前权限并核不可变事件，仅返回 `StatementDisputePublicReceipt`，不泄出内部企业快照、操作指纹或内部账行，也不再进入 execution。独立 HTTP 的 `originalReceipt` 继续沿原执行器。

## 票据与结单参加者

[差额读取](exposure.ts) 沿已获权原费用、调整、有效账单及替代谱系计算无争议含税额。缺前驱、替代循环、并行有效后继、重复／跨范围调整及不一致冲减都会拒绝。未完成的旧逐行异议不能被新替代账单抹去；缺最终义务来源不因此变成完整。

已经入账但尚未关联原答复的调减只改变费用实际金额，不能抵作争议处理；以逐行尚有异议的金额继续冻结当前费用。同一替代链保留尚未办结的较大差额，新整单异议只用本账单的逐行反馈细分。[普通人工核销](../money.ts)在原写事务也核同一无争议额度，扣除已净核销和其他待付占用；超过时不记分配，原银行收付及余款仍保留。原逐行答复须关联真实冲减后才按该记录更新冻结额。

`statementDisputeParticipants.invoiceExposureIn(context, chargeId, excludingRequestId?, excludingBookId?)` 叠加原已核开票依据与原蓝票、红票及在途占用。原 approved、issuing、unknown 占用保留，当前申请仅排除自身；负可开额不归零，负蓝红票占用不能用来增加额度。只限制新增蓝票含税上限，税种、未税额、税额和舍入继续由原票据服务校验。

`wrapInvoiceChanges(original)` 组合原 `InvoiceChangeParticipant`，在业务蓝票 save、submit、approve、start_external 前核无争议额度，保留原参加者、红冲、真实票登记、失败／unknown 核对和旧收据。原 [客户票据服务](../../invoices/customer.ts)的新建、改版、提交和[草稿提交参加者](../../invoices/submissions.ts)的实际提交已补同一 `sources.changes.beforeIn`，保持客户原权限及操作收据；旧收据回读不重新检查新申请额度。中心必须将本包装实际装入原 `InvoiceSources.changes`；只有调用接点而未装来源仍不算门槛接通。客户不调用企业红冲后置观察，也不获取审核权。

`wrapCloseoutSource(original)` 在原来源上追加逐行未结阻断、理由和源版本，逐原费用复权，不改履约、票据、单证或最终义务事实。缺真实完整采购／变更／本方预收来源的原 incomplete 继续保留，空账行不能证明无争议。客服实际关闭和原结单须由中心消费该组合。

## 前后台与 HTTP

| 路由 ID | 原企业路径及方法 |
| --- | --- |
| `statementLineReview` | GET `enterprises/:enterpriseId/settlements/statements/:recordId/line-review` |
| `statementVersionExport` | GET `enterprises/:enterpriseId/settlements/statements/:recordId/line-review/export` |
| `decideStatementLines` | POST 同上 `/decisions` |
| `respondStatementLines` | POST 同上 `/responses` |
| `applyStatementResolution` | POST 同上 `/resolution` |
| `statementLineReviewReceipt` | GET `enterprises/:enterpriseId/settlements/statement-reviews/operations/:operationId` |
| `customerStatementLineReview` | GET `enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/line-review` |
| `decideCustomerStatementLines` | POST 同上 `/decisions` |
| `customerStatementLineReviewReceipt` | GET `enterprises/:enterpriseId/customers/:customerId/finance/statement-reviews/operations/:operationId` |

企业读取沿 `settlements:read`，反馈／答复沿 `settlements:reconcile`，关联实际结果沿 `settlements:confirm`；客户沿 `settlements:self`，写入还须当前本方 administrator／finance。读取权限不会授权新办理，路径和缓存不取得业务范围。

后台导出 `statementDisputePages()` 与 `statementDisputeAction(enterpriseId, statementId)`，供中心登记并从已获权原账单进入。页面对象按原 queryKey、企业、账单及 mode 隔离；保存用已读修订和费用指纹，刷新揭示冲突并保留输入。答复从本账单争议行读取真实原费用，选择原 credit；结果未核时只读本域原操作号，收到的 action、原办理人及目标须准确一致。

[官网贡献](../../../../../apps/multimodal-web/src/finance/statement-disputes.ts) 导出 `statementDisputeClientRoutes(port)`；端口来自 `createStatementDisputeClientPort(originalFinanceRequest)`。公共 `ClientAction.fields` 只有静态 text／textarea，因此客户明确按页面费用序号逐行填写“序号 | 认可金额 | 本行说明”，[映射](line-decisions.ts)要求全部原行唯一完整，不接受其他费用 ID。请求捕获所见版本，准备不写，失应答只查同一原收据。原账单仍可进入相应原业务付款页面，部分认可和真实收付分别保存。

两端在原 `line-review` GET 用 `payment=current` 读取[同一当前付款投影](../statement-amounts.ts)。原账单金额不变；净核销沿原正反向流水和替代关系归属，另列待付占用及已归属在途退款。历史款项归属不明或费用调减未明确落到原行时，未清金额待核；可安排额仍按原付款和逐行认可门槛保守核定，零可安排额不代表已结清。无归属的在途退款、预收预付及实际核实继续在原款项查看。草稿与已替代版本不回填当前余额，原往返记录及收据不变。[客户付款准备](../payment-orders/client.ts)显示本账单所选费用而非整笔费用待收，额度缺失或为零时不开放该页准备动作；真实付款仍由原服务在办理时复核。

[后台付款准备](../../../admin/settlements/payment-statement.tsx)从已读销售账单按原修订读取同一投影，逐行提示可安排金额；额度缺失或为零时不能选入。不将报价、账单归集额或可安排上限自动填作实际付款额。

[财务导出](service.ts)须指定页面已读修订，获取原账单正文和同事务付款余额，文件内保留本次观察截止时间。原[客户导出](../customer.ts)保留本人文件和下载入口，内部余额同样按此账单逐行归属；官网在交付字节前核对页面所见修订。已替代版本不回填当前付款余额。导出截止是本次读取原账的时间，不请求重算过去任意时点的付款状态。

中心已登记子域／仓储／审计、后台贡献与原账单动作、客户路由与正式 `client-statement-disputes` 出口，以及040迁移和标准包资产。客户直接申请与草稿提交经过同一写入门槛；客服关闭读取逐行往返是否已关联原账结果。准确票据额度展示／匹配、最终结单完整义务来源仍须接续。账单通知及送达继续接原 MM20，保存反馈不代表通知已发送或送达。

## 已验与未验

必要 stdin 冒烟调用实际逐行服务及原账单服务配内存事务，核了部分认可、维持后再次异议、原 credit、明确认可、实际双方确认替代、原收据不变和当前撤权。另核真实差额函数与蓝票参加者的额度／在途语义、负余额、替代不抹旧异议、连续历史；客户端口直接对实际服务核准备不写、提交失应答后同号 GET 恢复、旧修订拒绝、准确行映射和当前成员／寿命撤销。结果关联核原双方确认并保留当次财务人名、时间及凭据。均不接真实 HTTP／DB／支付。

原源码类型检查使用现有 `check-selected-prisma-types.cjs`，stdin 沿正式公共 AI 出口在内存生成原 Prisma 5.22 声明，compilerHost 零落盘。服务根检查通过；前端源码检查初次缺原服务装饰器编译选项产生 117 项诊断，随后保留原前端配置与声明，并沿原后端配置取源码装饰器选项，完整对应依赖图 0 诊断，未改配置、公共源码或共享 dist。此结果不是浏览器／独立包构建验收。同包前端运行依赖扫描未发现 Node／Prisma 引用，外部公共包仍按正式出口消费。

真实 SQL、HTTP、对象存储、实页、通知、支付／税务渠道、完整义务来源、中心装配和整 Core 原验收仍未验证，不以源码检查或来源拒绝替代完成。
