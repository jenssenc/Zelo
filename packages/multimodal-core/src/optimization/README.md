# 运输优化与预计到达

[企业预计到达入口](eta-module.ts)沿原合同、计划、批次、运单和趟次计算并保存观察。企业后台入口位于“运输履约 → 预计到达”；观察、保存及原号恢复分别沿原读取权、管理权和当前业务读取范围办理。

## 预计到达

[服务工厂](eta-services.ts)在根的 Orders、TransportPlans、Waybills 初始化后复用同一实例和执行器。[原授权参加者](authority.ts)检查当前主体、企业成员、岗位、运输权限和数据范围。ETA只需要原运输仓储及自己的观察仓储，不依赖其他优化功能的存储或执行能力。

[来源准备](eta-prepare.ts)只列已确认合同、已确认计划和准确节点版本的已发布线路段。[观察算法](eta-observe.ts)按原货物流逐批衔接：拆批分别计算，合批等待最晚前序；全批原运单数量与实际发到一致才算实际到达。未发段按真实或当前预计到达、作业时间、缓冲、截单及下一可赶班期推进。缺来源、部分分派、不可见上游和未确认运输条件保留待核，不补造位置或成功。

合同承诺、计划到达上限、最新预计和实际到达各自保留；保存不会修改已接受合同、分派、订舱或容量，不计为真实采用。[历史读取](eta-source.ts)核原不可变版本和当前权利；后续普通修订不单独使历史失效，当前成员或来源读取权撤销仍阻止返回。

[服务](eta-service.ts)的 prepare/preview 读取来源，save 在同一事务重新观察并校验来源摘要。[PostgreSQL仓储](eta-postgres.ts)保存不可变观察，[独立收据](eta-operations.ts)以 plan_eta 登记全域唯一原号、真实企业快照、办理人及请求指纹，跟原审计共同提交。重放返回原结果，来源变化、占号或审计失败必须回滚；响应不明只核对原操作，不能自动换号重做。

[五条HTTP](eta-http.ts)与[薄控制器](eta-nest.ts)接原 Auth/Guard/ALS。保存未知结果通过原 operations 接口回读，同一个根服务再次核验当前合同和全部来源。[页面](../../admin/optimization/eta-pages.tsx)复用公共UI、会话、原合同选择器和操作恢复，按合同与计划隔离未决操作；班期、趟次和合同导航仅使用已登记页面。

结构由[正式057迁移](../../migrations/001-postgres-baseline.sql)提供，摘要在根清单登记；[schema说明](../../migrations/001-postgres-baseline.sql)保留同字节建表内容。数据版本0.1.56须经正式数据准入观察，源码登记不执行迁移。

## 其他优化来源

[调度候选](service.ts)、[线路观察](route-service.ts)、[容量读取](capacity-service.ts)及[企业政策](policy-service.ts)保留各自原业务边界，供[运输工具](../ai/transport/README.md)消费。ETA登记不自动挂载这些入口或授予执行权。真实数据库、认证HTTP、后台实页及整项业务验收按专项证据分别确认。

## T47原有限政策的批准暂停

[政策服务](policy-service.ts)提供preparePause／observePause及同事务入口，继续调用原stop(..., revoke=false)。准备核当前本方政策读取／暂停权和已启用版本，原定义、批准与额度范围保留；既有指纹表达式仅提取为policyOperationFingerprint，字段顺序和结果不变。暂停只减权，不恢复、不撤销已成交业务，不把pending／unknown当作未提交或释放额度。

[暂停观察合同](policy-contracts.ts)按原政策修订上界列未决占额，完整计数来自原仓储，每次观察记录时点及当前政策状态。业务读取权威缺失或撤回时pending为null，明确not_connected／restricted；可读时最多列50项并保留总数与truncated。原操作、金额、数量与责任仍留原占额，没有另建执行账。

[运输T47参加者](../ai/transport/policy-pause.ts)通过原C05、Task及同一登记Native重核政策后调用stop一次，原政策／审计／收据和批准消费共同提交。批准预览保留当时观察，执行及恢复返回当前观察；等待期间新增在途不是授予范围变化，仍允许停止同一原版本，新增占额继续待核。缺匹配批准消费的既有暂停号不得补认，unknown只读原号。

必要完整noEmit为2015源码、0诊断，四份声明只在内存生成。原Core/C05通过可读在途、缺源TMS主办、读取受限、等待新增pending、收据／批准证明回滚、当前权限／成员／Task／政策修订和零写入恢复；暂停后原候选为空，原业务和占額历史未变。运行846份真实源码。原启用／批准、占额、企业身份和Native／Task为明确内存快照，业务读取调用原orders.getIn的企业模式；没有伪造自动执行、重新授权或TMS结果。

当前policy-postgres.ts仍是未冻结的宽结果列草稿，不是本组固定前置；中心须提供符合现行独立收据规则的carrierPolicies同Native仓储、普通入口与真实原业务读取权威，再接Task／发布／资产。真实SQL、HTTP／Guard、页面、完整Runner及自动／TMS动作未验。本组保留PM的ETA、optimization/ports.ts／service.ts及所有其他WIP，不以此宣布MM17／MM22完成。
