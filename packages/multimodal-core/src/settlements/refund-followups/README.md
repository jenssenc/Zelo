# 失败退款的准确后继

[普通服务](service.ts)提供读取、准备、确认和原号恢复；[唯一工厂](services.ts)供中心创建同一个 `refundFollowups` 实例，并提供 `refundFollowupResolutionIn` 只读参加者。这里只关联两次原退款，不重发退款、不更新资金结果、不重建退款账，也不认定客户放弃退款。

原退款必须有确定失败的银行结果、时间和办理人，后继须在该失败后正式办理，并已取得确定成功或失败。两者必须同企业、款项、账户、原变更依据、未分配部分及逐项核销金额；原付款人、收款人和币种仍来自同一款项。一次原失败只能对应一个直接后继，一笔后继只能承接一个前驱；连续失败按原引用成链，不用一笔成功退款清掉多个独立意图。金额、分项、依据或时间不符时沿原退款继续核实，本入口不做部分合并或自由冲销。

准备只读当前原账。确认核当前 `settlements:read/refund`、财务岗位、已读指纹及同 Native 写围栏；[仓储](postgres.ts)只追加不可变关联，[独立收据](operations.ts)沿统一 `multimodal_operation_index` 保存，领域为 `refund_followup`。操作号、actor、指纹、企业快照、原关系与审计同事务提交。缺中心注册即拒绝，不回退旧宽表。`decodeIndependentRefundFollowupReceipt` 供根 LEFT JOIN 和原号分派使用，`receiptIn` 加入原事务而不开第二个执行器。公共响应保留实际办理人和原退款快照，不带内部企业快照或请求指纹。

后继成功必须回读原唯一结果、已核实款项和一次完整反向核销流水；关联前后银行账不增减。`resolutionIn(context, refund)`仅返回履行布尔、末项ID和来源指纹；它继续要求本次财务读权，不借历史办理人或把客服权限换成财务权限。将它接到[结单退款合同](../closeout-refunds/ports.ts)的 `failedRefundIn` 后，只有本次准确链条的已核成功能解除旧失败阻断。原申请待审／退回、其他资金义务和基础完整性仍单独判断。没有后继、后继仍失败或未知、缺原收据／反向流水时继续待处理；历史结单与旧操作结果不改写。

[四项HTTP](http.ts)及[薄控制器](nest.ts)由[子域](module.ts)贡献，路径位于 `enterprises/:enterpriseId/settlements/refunds/:refundId/followup`。GET读原记录，POST `prepare`核对候选，POST确认关联，GET `operations/:operationId`仅恢复原办理人结果。页面采用[原后台](../../../admin/settlements/refund-followups.tsx)的 `refundFollowupPages`，详情仅从已读真实失败退款调用 `refundFollowupAction`；选项来自获权原记录，不接受页面输入金额或另一个企业。来源刷新／失败／暂停后停止新办理并保留输入；仅撤写权仍可核原收据，失应答不自动重发。

中心须将 `PostgresRefundFollowupRepository` 绑定原 Native 与真实审计、登记统一操作号领域／原号分派、子域／后台动作与根结单来源，并将[两表候选](../../../migrations/001-postgres-baseline.sql)转入唯一正式前进迁移和数据版本。候选只保存关系与独立收据，不改旧退款或旧 `legacy` 记录。未注册前不能把本目录作为可运行宿主使用。

普通财务关联不替代真实原路退款、客户申请审核或债权放弃；部分后继、多笔合并、失败意图撤销及客服专用读投影仍不由本片推定。必要验证为原服务／HTTP方法／结单参加者的内存核对和定向源码类型检查；数据库锁／唯一约束／事务回滚、真实HTTP／Guard、页面、银行渠道及整Core验收须沿中心同版核收。没有新测试脚本或测试环境。
