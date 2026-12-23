# 企业退款金额核准

财务人员从已核实原收款选择一条原正向核销，填写原财务核准单号及行号、已核应退金额、业务调整及金额核准凭据。确认仍须当前企业 `settlements:refund`。原客户、合同、收费行、收款账户及办理人从本次原事务取得，不能由表单改写。同一企业的同一核准单号及行号只有一份不可变记录。运输变更接受和原资金上限只可供核对，批准金额由获权财务凭据确认。

[领域服务](service.ts)读取 [原款项资金](../money.ts)，同时限制实际可退款资金、选中原核销可退余额及已经核准而尚未用尽的金额。核准只写一份金额依据与审计收据。客户通过 [原款项和退款草稿](../refund-applications/README.md) 选择原依据，企业正式占额继续使用原退款。实际退款、失败、未知及反向核销由原钱款服务记录。未核销合同预收仍走 [完整最终义务及余款](../prepaid-balances/README.md)，本入口只核准已关联的正向核销。

财务可从已读核准清单或本次核准收据进入[原退款表单](../../../admin/settlements/form.tsx)。[原对象映射](../../../admin/settlements/refund-approval-selection.ts)重新读取核准与款项详情，准确带入原收款账户、正向核销、核准编号和原因，办理人填写本次退款金额与依据。核准金额只作原依据展示，不作为当前可退余额；保存、正式占额和实际结果继续走原退款服务，不新增资金账或退款通道。

费用已确认调减且净核销超过现有应收应付时，财务可从[原费用详情](../../../admin/settlements/detail.tsx)选定其中一笔正向核销，再在[原核准页](../../../admin/settlements/refund-change-approvals.tsx)选真实调减记录。核准额同时受该笔款项资金、正向核销、整笔费用的多收付款与原调减尚未核准金额限制。整笔费用即使对应多笔银行款项，也扣减其他款项的在途退款和未用核准；已成功的退款只随原反向核销计一次。正式提交时再核当前多收额，核准收据仍返回原金额。普通合同变更核准保留原入口，未核销余款继续走各自的原处置路径。复用原 053 表及收据 JSON，不改迁移；子域资产加入 [fee-credit.ts](fee-credit.ts)。

## 接入现有中心

- [index.ts](index.ts) 导出 `RefundChangeApprovalService`。以原 `SettlementExecution`、同一 `SettlementContextRunner` 和 `SettlementMoneyService` 构造。`nativeIn` 返回原注册 Native，`repositoriesIn` 返回同一 `store/native/tenantId`、`records` 和 `operations`。`assertWriteIn` 须确认原退款写权限、准确操作号及原写锁。读取和正式核准不另开事务。
- [PostgresRefundChangeApprovalRecords](postgres.ts) 只追加业务表。[schema.sql](../../../migrations/001-postgres-baseline.sql) 是业务表候选，中心负责正式前进迁移、全域操作号登记及独立收据。`operations.operation` 查询全域操作号并明确 `absent/other/recorded`。`saveReceipt` 在同 Native 登记独立操作类别（建议 `refund_change_approval`）、不可变收据及审计。`receiptIn` 可从根原号在同一 Native 返回企业可读结果，核当前原办理人、原款项和不可变正文，无需新的办理权或重新核可退余额。业务行先追加，随后登记原号和独立收据；任一失败整笔回滚。业务表候选不对尚未登记的操作号添加即时外键。
- 在原 `SettlementSources.refundBases` 接此唯一实例的 `refundBases` 方法。来源只给本原收款已确认的使用范围与金额，原余款仍沿 `SettlementSources.refund`。该参加者不调用资金读或退款结果以形成循环。客户面仅投影可选编号、时间、范围及当前可申请上限。
- [HTTP](http.ts) 和 [Nest](nest.ts) 提供原款项下的读取、确认、按原号回读三个入口；`REFUND_CHANGE_APPROVAL_SERVICE` 注入上述同一实例。[后台](../../../admin/settlements/refund-change-approvals.tsx) 提供 `refundChangeApprovalPages()` 和 `refundChangeApprovalAction(enterpriseId, movement)`。在原资金详情传入已读真实款项并继承当前忙态。路由、权限、资产与正式包由中心一起登记。

## 原采购付款退回

同一金额核准入口也接受本企业已核实的普通采购付款及其一条原应付核销。财务凭原业务决定填写退回金额和依据，按真实供应商、原付款账户、原合同与费用保存 `movementKind: payment / supplierId`；客户历史收据仍保留原 `customerId` 形状，不填默认字段、不更换往来主体。未核销预付款及理赔款不在本次核准范围。

服务的 `supplierRefundBases` 是独立的企业财务同事务只读来源。中心将同一实例该方法接入 `SettlementSources.supplierRefundBases`；客户本人来源仍只接受原收款。原[退款提交](../money.ts)经 [supplier-basis.ts](supplier-basis.ts)复核原供应商、付款账户及正向核销，提交额度同时受不可变核准上限和原资金余额限制。unknown保留原号和占用，核实实际退回后沿原退款账追加一次反向核销，不另记一笔客户收款或撤销原银行付款。

业务及独立收据仍用现有表的原JSON字段；无需新增表或改写旧数据。中心需将 `supplier-basis.ts` 和 [openapi.ts](openapi.ts) 的源码／声明／运行资产加入原子域清单，并将原子域 `openApiSchema` 接到 `refundChangeApprovalOpenApiSchema`。它只为本域严格客户／供应商形状、公开收据和原号查询作等价文档投影；公共转换器不支持该联合形状，不能直接回退到公共转换器或放宽原业务合同。后台从已读采购付款提供“核准供应商退回依据”，原核准到退款草稿仍复用同一定位及当前读取。供应商退回的普通人工路径不表示已对接银行退款通道或完整预付款义务；金额调整、来票红冲和正式财务结清分别核定。

原服务内存冒烟已覆盖：付款12,000元、核准退回2,000元、原退款正式占额及unknown、核实成功后唯一反向核销，原付款仍为12,000元、净付款10,000元；同号重放及旧客户收款退款保持原结果。退款草稿从已读核准重新读取原款项和核销，只带准确引用，实际金额仍由原服务限制。没有真实银行连接、SQL事务／锁／回滚、HTTP／Guard或页面验收，未核销预付与理赔退款仍不在本片范围。
