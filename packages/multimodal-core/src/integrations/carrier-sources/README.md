# 承运商权威来源与首组只读能力

本模块是当前 v0.2 需求第17节、任务7.2及第三方清单第8节的实际来源适配。入口 [index.ts](index.ts) 导出 `createCarrierSources`、`createCarrierSourceManagement`、HTTP定义和浏览器安全选择合同；沿[原承运商服务](../carriers/README.md)与[普通后台](../../../admin/integrations/carriers/README.md)，不另建认证、操作、作业或业务账。

## 实际调用链

| 入口 | 原生产者与当前实现 |
| --- | --- |
| [source.ts](source.ts) `createCarrierSources(options)` | 返回 `{sources, operations, identity, objects, results}`，直接供 `MultimodalCarrierService(execution, sources, operations)`。草稿保存调用新增可选 `CarrierSources.assertDraftIn` 核已填写对象及身份，允许尚无配置的空草稿，不因保存自动启用 |
| [identity.ts](identity.ts) | 正式 `@rental-os/platform-server/identity` 的 `findUserByIdInPostgresTransaction`；原 MM02 `find/members`；正式 `/service-identities` 的 `serviceIdentityRow/serviceScopes/serviceClock/assertIntegrationManagementUser`。服务主体保留实际 serviceId，负责人不是operator替身 |
| [objects.ts](objects.ts) | 原 `OrdersRepository.get/version/project/projectVersion/projectOrders/projectShares` 及 `DirectoryRepository.party`；复用原 `projectSnapshot/validateProjectShareTree/legacyProject`，核 `SINGLE_LEAD/MULTI_DIRECT`、合同卖方、原客户、项目及准确服务范围。无新数量、计费或履约算法 |
| [queries.ts](queries.ts) | 三项静态受控查询。原对象、原版本、当前负责人读权、历史/当前连接范围及字段、当前租约字段交集；输出前复读并比对，提供固定截止/范围摘要，不输出整份订单正文 |
| [results.ts](results.ts) | 原 `orders.operation/version` 和唯一 `carriers.operation/inboxKey/version`，只观察原号。签署登记、服务提交、服务确认的已存办理收据可回读；表示这次动作已提交，不表示运输全程、资金或客户后续确认已完成 |
| [switching.ts](switching.ts) | 在原Core租户锁内核收件、发件及唯一operations的完整数量，逐条走原仓储解码；出站直接调用正式 `/automation.readAutomationExecution`，关联原 `AsyncJob`、eventId、jobId、actionKey。作业时间先转ISO保留水位差异 |
| [management.ts](management.ts) / [http.ts](http.ts) | 普通operator目录与准确对象版本回读，参加原执行器。目录来源为原客户page、订单page及projectPage（仅本方合同关系），原授权后计数，不把协调企业当合同卖方 |

`CarrierSourceNative` 是原 `PlatformAuthTransaction & ServiceIdentityTransaction & SqlRateLimitTransaction`。`repositoriesIn(context)` 返回 `{native,tenantId,orders,directory}`，必须是传入Native和当前租户绑定的原仓储；不接受根 `$transaction`。可注入的 `external` 仅是已有出站就绪/MM20冲突与差异参加者，本组未提供厂商成功适配。

## 首组准确调用

服务HTTP仍是原 `POST /api/integrations/services/multimodal/carrier.query/v1`。使用原 `CarrierQuery` 信封和已核外部映射，`object.id`、`object.expectedRevision` 不得为空。服务授权必须是明确选定连接ID的 `carrier.query` v1；租户全量 scope 不获本组授权。

| 能力（均v1） | 原对象与payload | 释放内容 |
| --- | --- | --- |
| `orders.contract.read` | `object.type=order`，准确合同ID/修订；`payload={}` | 本方合同号、当前状态、类别、币种、客户ID、项目/模式/服务范围引用、接受及更新时间；逐所选字段释放，无金额/客户联系方式/附件 |
| `orders.project.read` | `object.type=project`，准确项目ID/修订；`payload={contractId,contractRevision}` | 必须由本方准确合同证明该项目与服务范围；只读项目号/模式/状态/配置版本及本方服务摘要，无其他企业合同/报价/财务 |
| `orders.result.read` | `object.type=order`，准确合同ID/当前修订；`payload={operationId}` | 原 `register_signature/submit_delivery/confirm_delivery` 的准确历史对象、状态及版本；原操作号不变。原历史起点、当前对象读权仍生效 |

字段名唯一来源是 `CARRIER_READ_CAPABILITIES`，管理能力目录自动消费。前两项只读当前对象，第三项只读指定原操作；每次是有界准确对象读取，`total` 是本次原记录数量、`cursor=null`，不是全量/增量/历史分页实现。`carrier.command`、金融操作及未接原领域仍明确拒绝。原 `carrier.original` 仅对已注册、提供 `readOriginalIn` 的原命令有效，本组不会为未知历史能力补造一个命令实现；普通管理的 `readBusinessResultIn` 与第三项查询已接上支持的原订单收据。

公共身份拥有者必须为本企业当前有效管理员/调度成员，具 `carrier-integrations:manage`；只读动作另核当前 `orders:read`。授予服务身份时还核当前 manager 的公共 `system:integration:manage` 和本企业连接管理权。政府权限不能代企业委托或办理，租户/企业/dataScope/location仍相交。身份到期与凭据到期分别由公共Runtime核定：租约可早于身份到期，不能延长。

入站查询的连接分钟额度实际消费正式 `consumeRateLimitBucket` 与 `platform_api_rate_buckets`。公共函数的事务回调直接进入传入Native，不打开根事务、不建内存桶。身份认证、凭据摘要、撤权及原公共审计仍由 `ServiceIdentitiesApplication.withCredential` 完成；本模块不读取凭据密文，不处理任意URL。未认证入口限流和请求网络边界仍属于原HTTP宿主。

## 管理与恢复

- 普通连接编辑消费实际服务身份目录，只枚举原表ID，再经正式行读口/有效期/当前账号/本企业成员复权；无凭据值。该ID枚举固定参数SQL参加原Native（公共 `list()` 会另开事务，未调用）。目录最多遵循原 `SERVICE_IDENTITY_POLICY.maxPerTenant`，超限报错，不截断为完整。
- 新接线先保存不带身份的连接草稿和真实业务范围/能力，再在原service-identities管理创建或修订“选定该连接”的授权，回到连接草稿选身份，单独核验启用。无需为了身份创建而伪造连接ID或跳过企业来源。
- 普通后台客户/合同/项目选择使用两个新只读定义：`GET enterprises/:enterpriseId/carrier-source-choices?kind=customer|order|project&offset&limit`；`GET enterprises/:enterpriseId/carrier-source-choices/:kind/:id`。前者只列活动客户、已接受合同、本方合同关联项目；准确回读仍可核本方保留历史对象。无项目模式的独立服务合同在目录显示空模式，不能据此生成服务身份范围。
- 映射创建从原目录回填 `localId/localRevision`，外部号仍由操作者核实填写；已有绑定不变更身份，可用“读取并采用原对象版本”刷新版本后提交原保存路由。退役保留历史，unknown仍查原管理收据，失败保留输入，切范围/离页不能写回旧表单。
- 无交换活动的首组只读连接也核三份原账数量和从1到当前修订的完整连接版本链才能得到完整水位。曾启用命令或出站的历史须原动作注册方完整AsyncJob范围证明，不能只因发件表为空判安全。每类超过1000、数量/索引不一致、超过100条未决或缺原终态时 `complete=false`、watermark为空；绝不以最近50项展示清单作为切换依据。
- 支持的原合同动作从原订单收据核已存终态；原收件差异/防循环未关闭、held发件、未知/派发过的外部动作保留未决。只有原作业明确未派发且已终止的 cancelled/denied/skipped 可排除；success/failed不会单独证明外部业务终结。停用不解除 `governingRevision`，历史核对不授新写。

## 中心接线与明确边界

[中心管理参加者](../../carrier-management.ts)已消费本来源，并与原执行器、当前账号/Core成员授权和数据绑定一起装配13项普通管理接口。当前未挂原服务身份业务HTTP，启用核验明确拒绝；三项只读能力的领域实现不等于实际网络入口已接通。完整范围/历史物流由后继消费者办理，不扩大这组三项准确对象查询。

1. `options.authentication` 传原宿主身份仓储；`repositoriesIn` 从原 `createPostgresMultimodalExecution` 的Native及已构造的orders/directory返回，不另开事务。中心统一同一Tenant/主体/Core租户锁顺序，管理读/写及服务 `joinIn` 都须持原Core租户共享/排他锁，保证在途枚举期间原交换账不变。
2. `const prepared=createCarrierSources(options)`；原管理执行适配供 `new MultimodalCarrierService(execution,prepared.sources,prepared.operations)`。原 `createCarrierServiceParticipants({service,joinIn})` 返回的 authority/operations 接公共service-identities唯一注册，保留原权益、租约、字段和最后复权。不能只调用本模块校验就跳过公共认证。
3. `createCarrierSourceManagement(options,execution,prepared)` 的返回值供 `createCarrierSourceHttpHandlers`；合并 `MULTIMODAL_CARRIER_SOURCES_HTTP` 两项及既有11项管理定义到原Guard/ALS/OpenAPI。原后台 `carrierPages()` 保持页面ID；新增来源选择器已在原连接/映射页面消费，无新菜单/壳。原三项权限、唯一carrier_result联合、正式SQL及包出口由中心注册，本组不修改根文件。
4. 原存储来源固定为 [carriers/postgres.ts](../carriers/postgres.ts)、[orders/ports.ts](../../orders/ports.ts)、[orders/project-postgres.ts](../../orders/project-postgres.ts)；公共来源为平台 [identity](../../../../platform-server/src/modules/platform/platform-identity.repository.ts)、[service-identities/store](../../../../platform-server/src/modules/service-identities/store.ts)、[automation/store](../../../../platform-server/src/modules/automation/store.ts)、[公共限流](../../../../platform-server/src/modules/public-rate-limit/postgres-rate-limit.ts)。没有新增表或SQL草稿。

尚缺的最小原接点，不影响上述连接草稿/入站只读/目录/映射来源开发：

- [orders/service.ts](../../orders/service.ts) 的 `assertReadIn` 和 [orders/context.ts](../../orders/context.ts) 要求operator/client；本模块不伪造owner主体调用。首组只复用原仓储与原纯关系校验；报价、订舱、履约、财务写入仍需各领域 `scopeIn/assertCurrentIn/invokeIn/readOriginalIn/assertRecordedIn` 真正保留ServicePrincipal的同Native参加者。
- [CarrierDomainScope](../carriers/contracts.ts) 当前规定凡contractId须有项目交易模式，而独立无项目服务合同的原Order没有此模式。中心需给该类合同正式可空/非运输范围语义，或原领域提供真实模式依据；本组不默认SINGLE_LEAD，不修改冻结contracts。
- 原 `CarrierRepository` 只有限长inbox/outbox。本组已有固定原表计数和1000以内完整核对；更大历史需中心提供同Native稳定分页/终结水位来源。曾启用命令/出站的连接，还需原动作注册方按完整连接版本集枚举所有相关AsyncJob（包括没有outbox引用的直接命令）并回传完整性水位；现有公开 `readAutomationExecution(tx,tenant,id)` 只能读已知原号，不能证明未列举作业不存在。已派发出站需要准确旧target/operationId及原领域最终结果；MM20需提供原差异事项关闭依据。本组不创建新号、不重发、不把空列表作为这些缺口的替代。
- 当前无本企业静态target/credential/callback目录及厂商适配，也没有新增命令生产者。本组只启用无外部引用的inbound查询；outbound/bidirectional和回调策略保持未接。技术ACK不转为业务完成。原公共人工入口继续可用。

## 本阶段必要验证

2026-12-05 原内存类型入口已核本组服务端与后台，roots=4、sources=2218、diagnostics=0、diskOutputs=0；服务端单入口复验 roots=1、sources=998、diagnostics=0、diskOutputs=0。映射版本回读与保存互斥补齐后，受影响后台入口 roots=3、sources=1479、diagnostics=0、diskOutputs=0。短stdin冒烟实际调用本组来源、原交换查询及公共原行读取/时钟/限流函数（Native/身份仓储采用内存隔离数据），核同Native授权、短于身份期限的凭据租约、MULTI_DIRECT映射查询、原合同动作收据、无活动且纯只读历史完整水位、历史出站仍不完整、撤成员/跨企业/范围收窄拒绝、held发件保留未决。冒烟发现并修复了严格公开收据schema误接内部actorId/fingerprint的问题。最终固定文件与复验结果留本对话。

没有新增测试脚本、依赖、文件副本或后台进程，没有环境/浏览器/真实HTTP/DB/支付/渠道操作，没有暂存/提交/推送。类型及内存冒烟不证明正式迁移、宿主路由、真实保存/重启、权限竞争、并发切换、窄屏/主题实页或厂商联调验收；这些仍由中心集成后集中核收。

本阶段冻结范围为20文件：本目录 `contracts/http/identity/index/management/objects/ports/queries/results/source/switching.ts` 与本README；原carriers的 `ports/service/domain.ts` 与README；后台carriers的 `sources/fields/mapping.tsx` 与README。其余冻结组、中心根、正式SQL及其他作者目录未改。排除三份README后的17个实现文件集合SHA-256为 `29092d9e3e6399044fabcf5227301082ae19bc6195822c1ad21859d8cc935ad3`；算法按仓库相对路径字典序拼接 `path + NUL + sha256(bytes) + LF` 后取SHA-256。固定来源是这些字节，开工HEAD `1b949b164e1adceaafedffb08ff95c9bc1cb0651` 仅定位共同WIP，不代表已提交本阶段。
