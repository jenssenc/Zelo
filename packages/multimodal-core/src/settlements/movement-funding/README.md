# 当前款项资金读取

[模块贡献](module.ts)通过[服务工厂](services.ts)复用中心已有的 `settlementRunner` 和 `settlementMoney()`，再由[只读服务](service.ts)调用原 [money.detailIn／prepaidFundingIn](../money.ts)。工厂延迟取得 money 实例，兼容中心先构造子域、后构造原结算服务的顺序；不访问原服务的私有 runner，也不创建执行器、仓储、账表或另一资金计算。

[HTTP 定义](http.ts)与[原宿主控制器](nest.ts)提供唯一 operator GET：`enterprises/:enterpriseId/settlements/movements/:recordId/funding`，沿原 `settlements:read`、身份和 Native。输入只含原企业、款项 ID，不允许排除退款、填写金额或执行业务。当前财务成员、政府监管及运营范围继续由原 runner 和[逐业务复权](../read-authority/index.ts)决定；原款项及所有核销、退款关联在读取前后复权。

## 金额与来源

[返回合同](contracts.ts)分别保留银行账未核销／可退余额、受益分配占用、已结转预收用途、当前未核销上限和当前可退资金上限。后两项只取原资金消费者的结果，不以浏览器浮点相减，也不改原银行金额、核销、退款或历史收据。

已核实客户收款必须取得同 Native 的 `SettlementSources.prepaid.funding`；缺来源、金额不守恒或同次用途版本不一致时读取失败，不把缺来源当成零占用。供应商付款沿原付款资金，不套客户预收用途。pending、unknown 和 rejected 的金额上限及占用字段为 null，不能把内部待核计算的零值显示为已确认可用金额。

银行资金指纹与用途来源指纹分别保留，组合生成只读来源指纹。原用途接点没有更新时间时，组合更新时间为 null，不能拿银行时间冒充完整来源时间。

## 原详情消费者与中心装配

[款项详情](../../../admin/settlements/detail.tsx)保留原银行账事实，使用[资金面板](../../../admin/settlements/movement-funding.tsx)显示当前上限。面板绑定原企业、款项 ID、精确修订及银行资金指纹；原详情占位、刷新、失败或暂停时隐藏金额并停止新查询。资金请求失败、占位、刷新或暂停时也不显示缓存金额；新银行来源与原详情不一致时要求先刷新原款项。用途变动不一定改变银行指纹，因此此查询设为立即过期，原详情重新读取后须重新核用途，不能沿宿主30秒缓存继续显示旧上限。原退款、核销、余款退还／双签结转导航及办理权限不变。

中心须把 `settlementMovementFundingModule` 与 `createSettlementMovementFundingServices` 注册到原子域模块／服务集合，并把 GET 纳入原宿主、OpenAPI 和标准包。工厂依赖现有中心的 `settlementRunner` 与 `settlementMoney()`，无需新增持久化或迁移；后台贡献不新增菜单或独立页面。未注册前该 GET 不可用，详情不能回退使用银行账余额冒充当前退款上限。

本模块的源码检查及内存冒烟与真实 SQL、HTTP、页面、资金渠道验收分别记录；模块存在和银行账读取成功不证明中心已安装或完整原义务来源已具备。
