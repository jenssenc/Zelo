# 真实Webhook连接的人工企业读取范围

[服务工厂](services.ts)包装原`MultimodalExecution.run`；[人工参加者](service.ts)依次锁原operator会话、核当前Core管理权及逐企业管理岗位，再从[SDK读取](sdk.ts)取得原公共连接、准确目标配置和当前`commission.issued/v1`的已选合同／字段grant。请求只提交定位、企业选择、原版本与人工说明，不能自报tenant、owner或grant。

`prepare`回读实际配置并展示供人工确认的范围；`confirm`只允许当前配置版本，保留原企业／成员修订和批准来源。替换企业集合也须复权被移出的原企业。历史目标缺批准仍不可用，当前成员、owner或共同合同不能生成历史事实。企业确认不替代原合同、委托、消息及字段授权；原读取器仍逐原业务来源复核。

[仓储](storage.ts)只追加不可变版本和独立原号收据，以原当前指针的修订为保存门槛；统一索引、版本、收据及原审计参加同一Native。`revoke`追加撤销版本，保留原批准的serviceId、grant、企业集合及批准人，服务过期、grant收窄或当前服务更换不能阻止管理岗位撤掉旧批准。原号恢复只返回该号的原事实，不再确认或重新执行。

`connectionScopes`直接实现[既有读取源](../enterprise-scope.ts)的`readIn(native,{tenantId,connectionId,serviceId,targetVersion})`。当前和历史企业集合分别来自该目标的真实批准；任何一份缺失或撤回都不可用。释放前再次核原配置、当前服务scope和批准指针，旧scope缺件不返回空成功。服务租约及两方原业务复权仍由原消费者的正式`withConnection`执行。

宿主需提供原`principals.current/lock`、账号读取、`contextIn`、`nativeIn`及同Native原审计`auditIn`。`contextIn`必须消费这次execution的同一仓储和当前权限，`nativeIn`返回已在`multimodalNative(store)`登记的同一对象。不存在默认授权或审计回调。UTC时钟只检查有效期，稳定授权指纹不包含每次变化的当前时间。

[纯HTTP声明与handlers](http.ts)共五项，只读该连接目标版本、准备、人工确认、撤销及原号查询，权限均沿原`carrier-integrations:manage`。结果不含目标URL、密钥、完整信封或公共租户连接列表。[人工确认槽](confirmation.tsx)供原普通连接编辑页嵌入，沿原UI／表单及会话范围接点，客户端、AI和服务主体没有确认入口。原页面供当前企业选择、原会话／权限`lifetimeKey`、完整选择的`scopeKey/valueScopeKey`、真实读写Promise和本次动作固定的`operationId`；普通选择变化保留人工依据，异步校验后须仍属同一调用。未知时保留`uncertainOperationId`，只读原号，不因`unavailable`或重读登记而解除待核或换号。组件不独立创建业务号、请求、页面或授权。

[SQL候选](../../../../migrations/001-postgres-baseline.sql)只声明批准版本、当前指针和独立收据三表。根宿主须先登记`carrier_connection_scope`索引域、原operation JOIN和正式前进迁移，再接HTTP／页面／资产；本目录不执行SQL。未登记时`prepare/read`的`ready`为false，确认／撤销拒绝写入，读取源不可用。`ready`只表达本域登记接点，不能证明SQL已安装、当前服务有效或业务已完成。

本域不修改公共平台协议、service grant、公共连接／消息投递账、凭据、轮换／连接积压配额或运输状态；100活跃连接、2000积压、90天轮换继续由公共SDK与原根治理执行。类型、内存原方法、真实SQL／并发、Guard、页面及厂商分别验收；原登记收据不作为Webhook远端完成或MM20关闭依据。
