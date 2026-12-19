# 客户地址与本人账户

[index.ts](index.ts) → [service.ts](service.ts) → [postgres.ts](postgres.ts) 是原 Core 事务的地址参加者。[contracts.ts](contracts.ts) 同源供 [HTTP](http.ts)、[后台](../../admin/customer-profile/index.tsx) 和 [客户端](client.ts)；[官网贡献](../../../../apps/multimodal-web/src/profile/index.ts) 合并到已有 CustomerWebsite。没有新增 Shell、会话、调度器或操作账。

## 地址和授权

个人地址簿由当前 client 的 tenant/user 唯一确定，输入不能传另一个 userId。组织地址簿定位为 enterpriseId/customerId；这是原 MM02 客户组织，不是租户，也不包含个人客户档案。`authorizeAddressBookIn` 每次读取原企业、客户、当前成员及岗位：客户组织成员可读，administrator/business 可写；operator 必须有 addresses 权限、当前企业业务范围和成员关系，办理岗位同样为 administrator/business。明确的全平台监管范围可读组织地址，不能写，更不能代读个人地址。原 Auth/Guard/ALS 和 tenant/workspace/location 粗准入由宿主继续负责，前端地址簿目录不授权。

三张领域表分别保存地址簿默认指针、当前地址及不可变地址版本。同一簿只有 sender/recipient 两个默认槽位；每次保存、设默认、清默认、删除都比较 `expectedBookRevision`，地址变更另比较 `expectedRevision`。在原租户写锁和一个 native 事务内保存；指定新默认替换原槽位，删除默认只清空，不自动选另一条。删除为逻辑删除，旧版本保留，普通读取和新快照不能再采用。

列表只返回脱敏姓名/电话和地区，不返回门牌、完整联系人及补充说明；详情逐次复权。已撤销客户关系时，即使保留旧地址ID、默认引用或原操作号也不能回读该组织地址。地区规则由受信 `AddressRules` 配置，内置仅中国大陆：省市区、街道门牌、联系人和电话必填，填写邮编时须六位。其它地区未配置时拒绝保存，不声称电话、门牌经过外部验证。

## 原事务及唯一结果

中心在 `createPostgresMultimodalExecution` 现有仓储上增加 `customerProfile: PostgresCustomerProfileRepository(native, tenantId, writable, {enterprise,audit})`，原 tenant 锁、提交点授权复核和审计保持。它直接读取/插入唯一 `multimodal_operations.customer_profile_result`，没有额外事务或第二份操作表。中心需将 `StoredProfileReceipt`、`decodeProfileReceipt` 和 `profileAuditProjection` 纳入原操作联合、审计及 `/operations/:id` 分派；后台使用既有 `useMultimodalOriginalOperation`，未知结果只读取原号。

`ProfileExecution` 新权限为 `addresses:read/manage`、`profile:read/manage`，由原宿主权限投影为 `profilePermissions`。`PROFILE_HTTP` 是 operator 地址入口；`PROFILE_CLIENT_HTTP` 是 `/my/profile/` 的 client 地址与本人账户入口。处理器 `createProfileHttpHandlers(service, audience)` 强制对应受众。地址原收据需要 addresses:read，账户原收据需要 profile:read；原收据仍检查当前本人/组织范围。地址维护不新增运输业务；停用企业不能绕过当前客户状态和岗位。

[正式019迁移](../../migrations/001-postgres-baseline.sql)登记三张地址表和原结果列，并扩展唯一原操作的个人结果约束。领域草稿不被正式包读取。新迁移未执行，读写需要数据版本0.1.18的完整结构。没有账号、验证码、实名或绑定表。

## MM05 地址快照消费者

现行 [orders/contracts.ts](../orders/contracts.ts) 的 `SaveDemand` 只有 `DemandPayload` 内的 `DemandAddress`；[orders/demands.ts](../orders/demands.ts) 的 save/submit 尚未消费地址簿引用。不能把浏览器复制的字段当作已核快照。

中心在原保存/提交 callback 内，用同一 store/access/principal 调：

- `defaultAddressReferenceIn(context, book, purpose)`：只为新选择读取当前默认引用，未设置时返回 null，不挑选替代地址。
- `addressSnapshotIn(context, reference)`：核当前主体、地址簿、精确地址版本、用途和未删除状态，返回 `AddressSnapshot`。它包含 tenant/owner、原引用、采纳时间、完整联系地址/备注和兼容现行 `DemandAddress` 的 `demandAddress`；`node=null` 不伪造运输节点。

保存原需求草稿时一起保存引用及快照。提交仍在编辑中的需求前，再用原引用核当前可用版本；删除/改版/撤权时拒绝并要求重新选择，不能默默采用最新内容。正式确认后，订单始终从其持久快照读取，不再查当前地址簿；重复下单也须按新草稿当前引用重新核权。快照全部字段应进入原单据数据合同，不能只保留展示文本而丢失备注/归属。两端下单选择器、订单合同扩展与原冻结文件由中心接线，本目录没有修改 MM05。

## 本人账户和安全

原正式来源为 [platform-client-auth-web](../../../platform-client-auth-web/README.md)、[client-auth](../../../platform-server/src/modules/client-auth/README.md) 及 `platform-contracts/client-session`。实际公共客户合同只给显示名、租户与会话修订；原浏览器适配禁止业务 request 调身份路径，而且 `session.changePassword` 当前仅在 `password_required` 状态执行。普通账户页不能借该接口自造普通改密流程。

`createClientSessionAccountSource(readSessionIn)` 是可选只读适配，消费真实 `PlatformClientSession`，不允许制造会话。当前[宿主](../platform-host.ts)在原client主体锁中读取公共SystemUserRow，经[profile-sources](../profile-sources.ts)仅投影本人显示名、账号及原电话；电话验证状态和其余缺失字段保持unavailable/null，不能把已登记电话当成已验证。账户无原写接点时不开放修改。客户页面同时消费同一个 `ClientSessionPort`，登录、强制改密与退出仍归公共外壳。

若接入原账号资料服务，提供 `AccountSources.readIn/saveIn`。读取须给原修订、最小本人资料、允许修改字段和真实能力；保存必须在 caller native 中执行原字段许可与电话/邮箱验证规则，返回原身份引用和 updated/pending_verification。缺接点时返回 `not_connected` 并拒绝写入；不会保存一份看似已验证的 Core 资料。资料编辑客户端仅在中心显式 `accountEditing:true` 后登记，仍逐次核原允许字段。未有正式接点的普通改密、两步、安全问题、实名、社交/支付绑定及注销保持未接，不采集密码、卡安全码或证件。

## 宿主与检查

后台将 `customerProfilePages()` 合入原 Core 贡献。官网将 `createCustomerProfileContribution` 的routes和`createCustomerProfileAccess`合入原runtime/access，复用原client-auth HTTP运输并只允许登记的`/my/profile/`路径。正式`./client-profile`出口指向`dist/customer-profile/client.{js,d.ts}`；[profile-http](../profile-http.ts)显式登记client受众，后台不能代读个人资料。账户安全无任意URL跳转。

现行 [ClientShell ActionForm](../../../platform-client-web/src/Shell.tsx) 在 `view.execute` 得到结果前就 reset/关闭表单，`ClientActionField` 也没有初始值或未保存状态接点。本贡献不改公共 Shell；编辑页采用留空保留原值的修改表单，后台沿原 useCoreForm 保留失败输入及未保存保护。客户新增/编辑失败保留输入、离开未保存提示仍需公共原表单提供接点后核收，不能据贡献存在宣称该交互已满足。最小修复是由公共表单所有者按原执行结果决定清理、保留拒绝/未知时输入并沿原寿命清理敏感字段；不另建 Core 表单或缓存身份。

必要检查沿现有 `scripts/check-selected-prisma-types.cjs --deps <只读依赖目录> --mode platform --config packages/multimodal-core/admin/tsconfig.json`，带公共 `vite-env.d.ts/assets.d.ts`、本目录 index/client 及后台 index。官网贡献待正式出口登记后纳入同组。该入口仅内存生成声明和 noEmit 检查，不证明 SQL、真实权限撤销、并发默认替换、下单快照、网页或原身份写入已验收；运行环境与正式链路仍由原集成验收处理。
