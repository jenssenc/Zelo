# 核准自营成本依据

[唯一工厂](services.ts)提供普通`directCostBasis`服务与原`SettlementSources.directCost`签名的`directCostSource`。前者准备、财务确认、读当前原文及历史，后者在原`allocateCost`事务只读核准依据；保存依据尚未生成成本账，实际分摊仍由[原结单成本服务](../closeout.ts)决定。[子域](module.ts)提供[六项HTTP](http.ts)、[薄控制器](nest.ts)、[后台](../../../admin/settlements/direct-cost-basis.tsx)及资产声明，导入模块不会运行服务、执行SQL或新增授权。

此普通路径覆盖本企业人工、燃油、通行、装卸等核准外部费用，以及财务核实的实际重量、体积、里程或经确认固定比例。原含税金额、币种CNY、已知税额、可抵扣额、税务依据、原业务及分摊凭据均明确保存。税务已核须提供原税额、可抵扣额和具体依据，零税或不可抵扣须明确填零；税务待核保持null，按含税金额暂估。金额使用[原精度](../../billing/decimal.ts)及[原金额与分摊工具](../ledger.ts)，不套运费税率，不为本法人生成自己的采购票。原运输计量自动采集及外部票据自动核验未包含在本路径。

按实核准须逐合同保存同一计量单位下的原数值、凭据引用、实际时间及核实依据：重量为kg或tonne、体积为m3、里程为km。原数值必须与用于分摊的权重完全对应；不能缺凭据、混单位、借其他合同或把未来计量作为已发生事实。财务核准不改变运输、交接或原计量账；读取和更正继续保留当次不可变凭据，缺真实材料先补核。固定比例历史不补计量字段。

普通页明确选择依据及共同单位，改变依据时清除旧权重和计量输入，重新准备再确认；不把原比例自动转换成实测数量。确认及入账仍是两笔原操作，原分摊算法守恒及明确尾差归属保持。新增凭据存于原依据JSON并由sourceId关联原成本，无新表、权限、独立服务或迁移；根HTTP／子域沿同源合同读取新增可选字段。

依据仅限已发生的正金额费用。[成本归零](../cost-reversals/README.md)沿原账追加受控零额替代，保留旧费用依据与每次收据；归零后重新入账仍须当前核准依据与完整原成本链。人工核准须核原凭据与采购或其他已计费用未重复；当前没有跨域外部凭据的完整唯一映射，本模块不会据手填引用、已有账行或核准记录数宣称全部成本齐备。

[领域服务](service.ts)沿原执行器、当前企业、财务岗位及逐业务读权。准备不写；确认保存[不可变对象](contracts.ts)，保留同一原外部引用与连续前版，再保存独立收据及审计。已消费的原成本不会被改写；新依据必须再次由原成本动作替代。前版尚未入账时，新依据可直接首次入账；只有已经落原成本的版本才作为本次成本替代依据，不能用一个未入账sourceId伪造前笔成本。

核准与入账只服务当前已获权原业务，沿原财务`active/suspended`状态规则；停用新报价／接单不阻断既有业务的费用处置。确认HTTP保持`startsNewBusiness:false`，未开通企业、岗位撤销或原业务撤权仍拒绝，不能由此打开新的运输经营权。

`directCostIn`把核准原文的`remainderBusinessId`连同金额与分摊项交给原`allocateCost`；新入账须逐项一致，不能在提交时改换承担尾差的合同。其他正式成本来源同样须供给其已核准归属，缺值时先补核原依据，不从请求或首行推定。旧成本及原号回读沿原保存结果，不按当前来源重新分摊。

已入账来源被另一操作号引用时，原`allocateCost`仍逐项复核本次调用人的分摊业务读权和准确来源索引，再返回原成本。不能以来源已存在绕过当前业务范围；复权不重新计价、不新增成本或改变历史分摊。

历史读取核完整连续页、每版本的同Native原收据及当前原业务权限。原号回读限原办理人，当前只剩读取权时仍可合法GET恢复历史；新确认仍核原成本与财务确认岗位。失应答只查原号，不自动换号或重发。`receiptIn`供根已处于事务的原号入口使用，不再次进入execution。公开收据不返回内部企业快照、actor/fingerprint或准备授权快照。

后台`directCostBasisPages()`给核准、新版原文与原成本入账三处普通页面。入账页固定已读sourceId，来源刷新或写权撤销不能抹掉尚未核清的原操作号；合法GET恢复不受写表单锁限制。`newDirectCostBasisAction(enterpriseId)`供已获权企业账务入口组合；`directCostBasisAction(enterpriseId,cost,已读DirectCostBasisView)`必须带实际读取且与原成本sourceId、企业及当次金额对应的原文，普通cost.sourceId不能证明属于本依据域。按旧来源读取时，`originalSource`保留当次原文，`value`另列当前版本，不能把新金额展示成旧成本依据。

[仓储](postgres.ts)只持有原Native，[独立收据](operations.ts)共用`multimodal_operation_index`，公开`decodeIndependentDirectCostBasisReceipt`供根LEFT JOIN复用。新增storageKind仅为`direct_cost_basis`；中心未注册即拒绝，不能借legacy写旧operations宽表。[两表schema](../../../migrations/001-postgres-baseline.sql)对应[048前进迁移](../../../migrations/001-postgres-baseline.sql)，执行仍沿原数据库升级窗口。

[根仓储](../../postgres.ts)注册`store.directCostBasis`及同Native审计、独立原号解码，[根服务](../../service.ts)将同一工厂的`directCostSource`绑定原`SettlementSources.directCost`；[子域注册](../../subdomains/registry.ts)与[后台登记](../../../admin/subdomains.ts)组合普通接口、四处页面及真实企业核准入口。原成本历史与归零消费者同片使用[ledger](../ledger.ts)，不另建计费或成本账。升级前须核原迁移账和备份，旧数据结构不能准入新服务；完整结单与最终利润仍须原采购义务、迟来费用及计量来源。

必要原方法已在内存执行实际准备／确认、原`allocateCost`及财务汇总，验证未入账前版、已入账替代、历史原文、撤权与仅读取权恢复；最终固定源码及声明证据留原开发记录。后台原组件的短服务端渲染核了只读／来源暂停时的原号恢复，同包运行时闭包没有Node或Prisma导入，detector无发现。这些不代替真实SQL、HTTP/Guard、页面、外部核准凭据、持久回滚及整Core验收。

按实计量增量已在固定父与最小候选上通过14入口／2736源码类型检查。原`prepare`、`confirm`及`allocateCost`内存冒烟核了重量20∶80分摊100元、体积1∶2的明确尾差、缺凭据／单位不符／未来计量拒绝，以及旧固定比例收据不变；没有连接真实业务或生成文件。此证据不证明外部材料真实，也不包含运输计量自动采集或实页验收。
