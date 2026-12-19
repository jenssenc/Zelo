# 公共订阅接入

订阅服务维护租户统一期限、下期排期、功能目录、标准年费、申请与办理审计。套餐、Core 使用权、成员分配和账号状态由各自正式服务共同校验。租户续费只更新本模块的订阅事实。

| 阅读入口 | 职责 |
| --- | --- |
| [租户 HTTP](subscription.controller.ts)、[SaaS HTTP](subscription-platform.controller.ts) | 保持原单数自读/申请与复数跨租户办理路径，主体来自公共 Guard 的当前会话 |
| [HTTP 政策](subscription-http-policy.ts)、[OpenAPI schema](subscription-openapi.ts) | 公共宿主和原 API 共用的权限、路径、请求/响应和查询字段 |
| [应用服务](subscription.service.ts) | 父锁、修订检查、价格版本、申请关联、办理与审计在同一原事务完成 |
| [存储与参加者](subscription-store.ts) | 七张订阅表、公共租户读取及参数化 SQL，由宿主唯一数据库提供 |
| [状态投影](subscription-state.ts)、[服务时区与周年](subscription-term.ts) | 读取按当前时间投影排期，写入保留原周年锚点和半开期间 |
| [独立公共 schema](../../../../../apps/platform-api/prisma/schema.prisma) | 公共期限和办理表，独立公共迁移链维护 |
| [公共后台](../../../../platform-admin/src/features/subscription/README.md) | 聚合视图、版本对比、申请、办理、目录和到期浮窗 |
| [Rental 转接](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/subscription/subscription.service.ts) | 原 Prisma 与真实已发布品类目录参加者，兼容员工投影和原 Core 调用 |

## 装配

`PlatformServerModule.register` 从同一 `useFactory` 数据库装配认证、管理、外观及订阅。两个订阅 Controller 通过 `SUBSCRIPTION_APPLICATION` 指向同一个 `SubscriptionService`，直接构造服务时从 `/subscription` 与 `/subscription-store` 导入。

行业目录由宿主提供可选 `subscriptionCategories`。`assertPublished(transaction, codes)` 在原办理事务核验已发布编码，`labels(tenantId?)` 返回当前可见的编码与名称。无 Core 组合具有真实空目录，可以处理公共无品类功能及一般申请。带非空适用范围的写入需要实际参加者，缺失时返回 503。历史申请重试优先读取原待处理申请，目录变化继续保留原申请事实。

租户路径位于 `/api/platform/subscription`。`view` 与 `category-labels` 沿原 `rental-os:subscription:view`，申请及撤销沿 `rental-os:subscription:manage`。`reminder` 为当前已登录租户的无金额摘要。SaaS 管理路径位于 `/api/platform/subscriptions`，沿原 SaaS 身份的 `system:tenant:subscription:manage` 口径。

办理输入保留 `expectedRevision`、服务时区、`serviceYears` / `endAt` 二选一、含税口径和价格版本。线下办理与原申请关联由服务端执行。PRO 正式销售沿原关闭条件，受控试点和历史登记需要实际依据。金额缺失保持待确认，未发布年费保持待公布。

核心边界从租户父锁开始。期限修订、分段、关联申请与审计任一步失败由原事务回滚。等待锁后重新读取当前时间与排期，处理周年、到期和相邻期间。功能授权依附当前有效订阅，Core 主动停用、成员撤权和账号冻结继续由原授权域裁定。

`lockCategoryCommercialContext` 在同一传入事务内依次取得原租户与指定目录锁，然后读取当前期限、目录和授权。第四参数可由静态宿主提供原场景时钟，仍在全部锁取得后才采样；省略时保持原系统时间。返回值可供本次立即判断，不能缓存到下一次复权或跨事务采用。调用方不必丢弃这份完整快照再重复读取，但每次当前授权检查仍须重新调用并核自己的能力映射和对象依据。

高频的静态 PostgreSQL 宿主可显式选择 `lockCategoryCommercialContextInPostgresTransaction`。它保持首次租户→目录锁序，用一条参数化 LEFT JOIN 读取原订阅和完整待生效排期的必要字段，再交给原 `projectSubscriptionState` 与权益投影。重复调用只复用同一 Native 已持有的行锁句柄；当前期限、目录和授权仍每次重读，同事务自身删除目录也拒绝。它不读取金额或处理备注，不写排期，不自行授予能力。普通宿主继续原 ORM 路径；新路径拒绝根 Client，缺行、异常或不完整字段不会回退根读取，退出 Native 后不保留任何可采用的授权结果。

只有一个静态功能码时，该语句同时读取该目录及当前租户授权，明确还原 PostgreSQL 枚举、JSONB 和 Boolean，并与原权益算法共用投影。多个功能保持原有序目录读取，避免把完整排期与多项目录相乘；每次检查仍按锁后时点重读，不在两次授权间保留快照。

## 接口与验证

构建后的 `npm run api:document:platform` 输出同源 OpenAPI，宿主的 `/api/openapi.json` 提供同版本声明。原 API 保留原 operationId，并消费相同公共订阅 schema。

定向验证复用 [服务与事务](../../../../../tests/saas-subscription-service.test.cjs)、[日历与时区](../../../../../tests/saas-subscription-calendar.test.cjs)、[表单与提醒](../../../../../tests/saas-subscription-admin.test.cjs)、[原路由与权限](../../../../../tests/saas-subscription-framework.test.cjs) 和 [Rental 品类参加者](https://github.com/JinPen-G/Zelo-rental-core/blob/f4d27fce7d53fa21b1d3fc94ade7d5eab44f1445/workspace/tests/category-subscription-identity.test.cjs)。公共三份测试使用 `npm run test:saas-subscription:public`，混合权限与品类参加者仍按所选 Rental 组合核验。执行方式与环境边界先核 [项目验证规则](../../../../../AGENTS.md#修改验证与交付)。

### 租户订阅读取基线（离线）

在已安装锁定依赖的仓库运行 `ZELO_SUBSCRIPTION_READ_BASELINE=1 node --test --test-name-pattern="SaaS 租户订阅只读基线" tests/saas-subscription-service.test.cjs`。PowerShell 先设 `$env:ZELO_SUBSCRIPTION_READ_BASELINE="1"`，执行同一条 `node` 命令，结束后清除该临时变量。复用现有服务回归的离线源码和官方内存 schema，不需要先构建公共包。不需要 PostgreSQL 实例、租户账号或额外服务，不写订阅。普通回归默认跳过这项计时。

从 [既有订阅服务回归](../../../../../tests/saas-subscription-service.test.cjs) 读取 `saas-subscription-browse` 的 JSON。工作负载是 240 个合成租户、200 条订阅、40 条待生效排期，先看 20 条一页的第一页和第二页，再打开第二页第一项。详情有 64 个功能、8 项授权、12 个申请、80 条历史（最多回 50 条）。控制器直调每轮 3 次，预热 5 轮、记录 25 轮，旁路 HTTP 传输和 Guard；该测试不代替原路由权限回归。分别记录两页和详情的 p50/p95、事务和存储方法调用次数。夹具读取耗时求和含并行，不能视作应用墙钟或 SQL 执行耗时；HTTP 实发 0、真实 SQL 次数与耗时未采样。不用机器相关的毫秒值作 CI 门槛。

若获准在隔离真实宿主采样：使用同形合成数据及专用 SaaS 测试身份，从 `/api/platform/subscriptions?page=1&pageSize=20` 浏览到第 2 页，再读取返回的目标 `/api/platform/subscriptions/:tenantId`。分别采冷/暖各至少 25 轮，保留每阶段总耗时、HTTP 请求与响应字节，将 Guard/会话核验、连接池/事务等待、列表计数/分页/回表、详情读取与序列化分开；记录实际 SQL 次数及 p50/p95（在隔离实例的 Prisma 查询事件只取时长和语句类型，或用 PostgreSQL `pg_stat_statements` 时序比对；不落参数、会话、账号或业务数据）。固定数据量和索引后再比较；需要放大时，重复到 2,400 和 24,000 个租户，保持订阅/排期比例、分页与详情规模一致。
