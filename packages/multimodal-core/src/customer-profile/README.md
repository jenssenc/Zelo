# 客户地址与本人账户

[index.ts](index.ts) → [service.ts](service.ts) → [postgres.ts](postgres.ts) 是原 Core 事务的地址参加者。[contracts.ts](contracts.ts) 同源供 [HTTP](http.ts)、[后台](../../admin/customer-profile/index.tsx) 和 [客户端](client.ts)；[官网贡献](../../../../apps/multimodal-web/src/profile/index.ts) 合并到已有 CustomerWebsite。没有新增 Shell、会话、调度器或操作账。

## 地址和授权

[下单选址](../orders/address-client.ts)与本人地址簿共用分页目录，发货、收货或服务联系地址分别选择。切换目录页保留本次需求和另一端已选引用，进入目标地址簿时从第一页开始，不复制联系人或电话到导航参数。

[企业地址簿](../../admin/customer-profile/addresses.tsx)从本人有效任职进入，兼任人员切换企业后分别保存查询条件。[本人地址簿](client.ts)将个人目录和组织目录分开。两端通过[地址簿目录控制器](../portal/account-applications/module.ts)复用根 customerProfile 服务，地址读取权与受众仍分别核实。[查询](postgres.ts)先按原关系、数据范围、搜索和维护权筛选，再计数分页。[服务](service.ts)逐项核对实际企业、客户及当前岗位，后台不返回个人地址簿。原地址列表随具体地址簿返回国家及地区规则，新建和编辑不需要读整份目录。旧 address-books 接口继续保留原有上限。

个人地址簿由当前 client 的 tenant/user 唯一确定，输入不能传另一个 userId。组织地址簿定位为 enterpriseId/customerId；这是原 MM02 客户组织，不是租户，也不包含个人客户档案。`authorizeAddressBookIn` 每次读取原企业、客户、当前成员及岗位：客户组织成员可读，administrator/business 可写；operator 必须有 addresses 权限、当前企业业务范围和成员关系，办理岗位同样为 administrator/business。明确的全平台监管范围可读组织地址，不能写，更不能代读个人地址。原 Auth/Guard/ALS 和 tenant/workspace/location 粗准入由宿主继续负责，前端地址簿目录不授权。

三张领域表分别保存地址簿默认指针、当前地址及不可变地址版本。同一簿只有 sender/recipient 两个默认槽位；每次保存、设默认、清默认、删除都比较 `expectedBookRevision`，地址变更另比较 `expectedRevision`。在原租户写锁和一个 native 事务内保存；指定新默认替换原槽位，删除默认只清空，不自动选另一条。删除为逻辑删除，旧版本保留，普通读取和新快照不能再采用。

列表只返回脱敏姓名/电话和地区，不返回门牌、完整联系人及补充说明；详情逐次复权。已撤销客户关系时，即使保留旧地址ID、默认引用或原操作号也不能回读该组织地址。地区规则由受信 `AddressRules` 配置，内置仅中国大陆：省市区、街道门牌、联系人和电话必填，填写邮编时须六位。其它地区未配置时拒绝保存，不声称电话、门牌经过外部验证。

## 原事务及唯一结果

中心在 `createPostgresMultimodalExecution` 现有仓储上增加 `customerProfile: PostgresCustomerProfileRepository(native, tenantId, writable, {enterprise,audit})`，原 tenant 锁、提交点授权复核和审计保持。它直接读取/插入唯一 `multimodal_operations.customer_profile_result`，没有额外事务或第二份操作表。中心需将 `StoredProfileReceipt`、`decodeProfileReceipt` 和 `profileAuditProjection` 纳入原操作联合、审计及 `/operations/:id` 分派；后台使用既有 `useMultimodalOriginalOperation`，未知结果只读取原号。

`ProfileExecution` 新权限为 `addresses:read/manage`、`profile:read/manage`，由原宿主权限投影为 `profilePermissions`。`PROFILE_HTTP` 是 operator 地址入口；`PROFILE_CLIENT_HTTP` 是 `/my/profile/` 的 client 地址与本人账户入口。处理器 `createProfileHttpHandlers(service, audience)` 强制对应受众。地址原收据需要 addresses:read，账户原收据需要 profile:read；原收据仍检查当前本人/组织范围。地址维护不新增运输业务；停用企业不能绕过当前客户状态和岗位。

[正式019迁移](../../migrations/001-postgres-baseline.sql)登记三张地址表和原结果列，并扩展唯一原操作的个人结果约束。领域草稿不被正式包读取。新迁移未执行，读写需要数据版本0.1.18的完整结构。没有账号、验证码、实名或绑定表。

## MM05 地址快照消费者

[需求合同](../orders/contracts.ts)支持选择地址簿或手填。新选默认地址时只使用对应收发用途的默认引用，未设置时不替换。保存和提交草稿由[需求服务](../orders/demands.ts)在原事务内调用[地址解析](../orders/addresses.ts)，按本人或组织授权核对用途、原地址修订和当前状态。删除、改版或撤权后须重新选择，改回手填须明确指定。

[地址服务](service.ts)返回原地址归属、引用、采纳时间、完整字段及需求可用的地址快照。运输节点仍须沿原业务选择。保存后修改地址簿不会覆盖已提交需求、报价或合同快照。

## 本人账户和安全

### 注销前核对

[注销影响页](closure-impact.ts)按本人订单分页，逐单回读原合同，核对运输异常、服务回执、未结金额、争议账单、退款、支付及票据。任一来源不完整时单列未核范围。账票与履约各自按当前权限回读，不能据空列表认定没有债务。组织管理员从原成员入口安排接替，公共身份服务决定注销受理和最终状态，此页没有注销写入。

### 当前客户身份

[我的客户身份](../portal/account-applications/organization-client.ts)按服务企业区分单位和个人货主，单独列出当前成员角色、关系更新时间，以及本人订单、结算和票据三类岗位权限。个人姓名仅显示首字。关系时间不代替账号注册时间；查看历史申请也不能获得其他成员的合同或账票。

### 对公转账引用

本人资料只返回转账引用入口是否可用，不加载组织账目。进入后由[组织服务](../portal/account-applications/organization-members.ts)按本人管理员或财务岗位查询，每次核对至多二十个组织。只有原服务企业、客户关系和本人岗位仍有效时才展示相应引用。更改前复核相同页与原依据，页面变动后须重新选择。原资料保存与原号回读接口不变。

[本人对公转账引用](client.ts)只接受当前组织管理员或财务人员从[原客户账户](../directory.ts)选择已核验、同一户名的人民币对公账户。原客户财务权与本人资料权限分别核实。银行全号、凭证和渠道秘密不进入本人引用或回执。绑定或解除只改变本人的转账核对引用，不发起交易、不改收款方账户、退款路径、其他人员或原账。托管支付签约与解绑仍走原渠道授权。

[可用范围](transfer-reference.ts)每次读取时重新核对当前任职、客户和原账户版本。来源变化后停止使用，保留原显示依据供解除，重新绑定须明确确认。原财务岗位撤销后不再返回账户及其原操作。[引用版本](../../migrations/002-postgres-business.sql)与原本人资料收据共用原号，随 002 迁移安装。

### 本人业务联系资料

本人在[业务联系资料](client.ts)维护业务昵称、业务电话、业务邮箱和通讯地址。当前本人有资料读写权限时显示修改入口，留空保留原值，填“清除”删除该项。业务联系资料和登录信息不能同次修改。登录名、验证结果、找回手机号、已签订单快照及组织档案均不变。

[业务联系版本](../../migrations/002-postgres-business.sql)在原事务中引用同号的本人资料收据。写入核对本人和独立的业务资料版本，旧操作回查不覆盖当前版本。正式安装须应用 002 迁移。货主认证走[独立材料审核](../customer-verification/README.md)，与底座身份能力分开。

原正式来源为 [platform-client-auth-web](../../../platform-client-auth-web/README.md)、[client-auth](../../../platform-server/src/modules/client-auth/README.md) 及 `platform-contracts/client-session`。实际公共客户合同只给显示名、租户与会话修订；原浏览器适配禁止业务 request 调身份路径，而且 `session.changePassword` 当前仅在 `password_required` 状态执行。普通账户页不能借该接口自造普通改密流程。

`createClientSessionAccountSource(readSessionIn)` 是可选只读适配，消费真实 `PlatformClientSession`，不允许制造会话。当前[宿主](../platform-host.ts)在原client主体锁中读取公共SystemUserRow，经[profile-sources](../profile-sources.ts)仅投影本人显示名、账号及原电话；电话验证状态和其余缺失字段保持unavailable/null，不能把已登记电话当成已验证。账户无原写接点时不开放修改。客户页面同时消费同一个 `ClientSessionPort`，登录、强制改密与退出仍归公共外壳。

若接入原账号资料服务，提供 `AccountSources.readIn/saveIn`。读取须给原修订、最小本人资料、允许修改字段和真实能力；保存必须在 caller native 中执行原字段许可与电话/邮箱验证规则，返回原身份引用和 updated/pending_verification。缺接点时返回 `not_connected` 并拒绝写入；不会保存一份看似已验证的 Core 资料。资料编辑客户端仅在中心显式 `accountEditing:true` 后登记，仍逐次核原允许字段。普通改密、两步验证、安全问题、公共身份实名、社交及支付绑定和注销沿底座正式身份与渠道办理。业务资料不接收密码、卡安全码或身份证件。货主业务认证单独通过[原材料审核](../customer-verification/README.md)办理，不改变公共登录身份。

## 宿主与检查

后台将 `customerProfilePages()` 合入原 Core 贡献。官网将 `createCustomerProfileContribution` 的routes和`createCustomerProfileAccess`合入原runtime/access，复用原client-auth HTTP运输并只允许登记的`/my/profile/`路径。正式`./client-profile`出口指向`dist/customer-profile/client.{js,d.ts}`；[profile-http](../profile-http.ts)显式登记client受众，后台不能代读个人资料。账户安全无任意URL跳转。

现行 [ClientShell ActionForm](../../../platform-client-web/src/Shell.tsx) 在 `view.execute` 得到结果前就 reset/关闭表单，`ClientActionField` 也没有初始值或未保存状态接点。本贡献不改公共 Shell；编辑页采用留空保留原值的修改表单，后台沿原 useCoreForm 保留失败输入及未保存保护。客户新增/编辑失败保留输入、离开未保存提示仍需公共原表单提供接点后核收，不能据贡献存在宣称该交互已满足。最小修复是由公共表单所有者按原执行结果决定清理、保留拒绝/未知时输入并沿原寿命清理敏感字段；不另建 Core 表单或缓存身份。

必要检查沿现有 `scripts/check-selected-prisma-types.cjs --deps <只读依赖目录> --mode platform --config packages/multimodal-core/admin/tsconfig.json`，带公共 `vite-env.d.ts/assets.d.ts`、本目录 index/client 及后台 index。官网贡献待正式出口登记后纳入同组。该入口仅内存生成声明和 noEmit 检查，不证明 SQL、真实权限撤销、并发默认替换、下单快照、网页或原身份写入已验收；运行环境与正式链路仍由原集成验收处理。
