# 公共身份、组织与安全管理

[会话读取](platform-identity.repository.ts)按原会话号或刷新凭据摘要读取会话行，不预加载用户和租户关系。登录态与刷新流程仍独立核对当前账号及租户，联邦绑定、锁定读、到期和撤销检查保持。角色按分配顺序去重，旧主角色在后，权限按首次出现顺序汇集。

本模块提供公共身份读取、租户和人员角色管理、组织管理及全平台安全配置。宿主从正式包出口导入服务，供给唯一数据库实例，通过同一个请求上下文执行管理操作。[公共服务入口](../../../README.md) · [正式包出口](../../../package.json) · [请求上下文](../../common/request-identity.ts)

## 调用链与授权

| 阅读顺序 | 入口与职责 |
| --- | --- |
| HTTP 输入 | [Controller](platform-management.controller.ts) 与 [DTO](platform-management.dto.ts) 接收原字段和路径参数 |
| 接口声明 | [公共管理政策](../../platform-http-policy.ts) 与 [同源 OpenAPI](../../platform-openapi.ts) 登记租户、人员和角色路径；[组织与安全声明](platform-settings-http-policy.ts) 及 [schema](platform-settings-openapi.ts) 提供对应查询和输入定义 |
| 应用服务 | [PlatformManagementService](platform-management.service.ts) 取得当前主体，锁定原会话、租户、账号和角色，执行事务并在返回前复验权限 |
| 主体围栏 | [PlatformPrincipalAuthority](platform-principal.authority.ts) 验证 operator audience、原会话有效期、签名空间证据和当前持久化权限 |
| 可信 SaaS 管理 | [assertTrustedPlatformSaasManagement](platform-saas-management.authority.ts) 从正式子出口 `@rental-os/platform-server/saas-management-authority` 接收已经认证的闭合 binding，在原调用方 Native 事务内通过同一身份仓储重读账号；保留 active、SaaS、首次改密限制和冻结的最小返回值 |
| 仓储与持久化 | [PlatformManagementRepository](platform-management.repository.ts) 通过 [存储端口](platform-management.store.ts) 读取及维护公共表，写入和原审计在同一 Serializable 事务 |
| 组织范围 | [原数据投影](../../common/platform-data-permission.ts) 和 [启用组织子树](../../common/organization-location-scope.ts) 将读取限制在当前租户及受权组织范围 |
| 认证前安全读取 | [PlatformAuthenticationRepository](platform-authentication.source.ts) 委托 [readPlatformSecurityBaseline](platform-security-baseline.ts)，显式读取 `tenant_platform` 的最新 EFFECTIVE `system-rules` |
| 直接消费者 | [公共 API 装配](../../../../../apps/platform-api/src/app.module.ts)、[访问管理页](../../../../platform-admin/src/features/access/PublicManagementPages.tsx)、[本人/租户资料页](../../../../platform-admin/src/SettingsPage.tsx)及[组织/安全页](../../../../platform-admin/src/features/platform-settings/README.md)。[原服务装配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/application-services.module.ts)将[原 PlatformService](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/platform/platform.service.ts)的[HTTP 适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/platform/public-management.adapter.ts)接到同一公共实现及数据库 |

[公共 Guard](../../platform-auth.guard.ts)仅在已登记的租户列表和详情读取政策中恢复原 SaaS 身份分面，HEAD 沿同一 GET 政策匹配。`listTenants` 与 `getTenant` 使用各自的只读允许闭包，每次在原 `run` 事务内锁定当前 operator 会话、租户和账号，再在返回前复验最新 SaaS 身份。租户创建、更新、状态和密码重置继续各自的显式权限及原写入闭包。

可信 SaaS 管理函数是原管理身份复验的窄出口。宿主供给 `usePostgresDataSource()` 和同一仓储的 `findUserById(id, transaction)`；调用前的签名会话、audience、租户/原操作绑定及事务锁仍由原认证和 MCP 管理参加者负责。函数只接受 `userId`、`tenantId` 两个可枚举数据字段，不读取 getter，不接受业务通配权限代替 SaaS 身份，也不自行建立事务。它不代表任意传入的客户端对象已通过认证。

已选择 PostgreSQL 的受控宿主可显式调用 [原身份仓储](platform-identity.repository.ts) 的 `findUserByIdInPostgresTransaction(id, native)`。它在每次原主体租约复验中，用一条参数化关系查询取得活跃用户、活跃租户、组织、`UserRole` 和旧 `roleId` 及完整权限，再交同一 `toUserRow` 映射；没有缓存或聚合截断，也不读取密码哈希。分配角色按原复合主键顺序在前，旧角色在后，去重、停用角色展示、固定全权、按钮权限、数据范围及首角色范围保持。PostgreSQL Boolean、JSONB 和映射枚举显式还原，关联缺失或查询失败拒绝，不能退回根查询。原会话/时间检查、主体锁序和提交前后复权仍由调用方沿原权威执行；此方法本身不授予身份或权限，拒绝根 Client。默认 `findUserById`、登录及其他旧消费者保持原 ORM 读取。[工单显式装配](../../../../../apps/example-tickets-api/src/assembly.ts)仅为选装 AI/MCP 的事务身份读取选择该入口。

同一宿主还可向 `PlatformPrincipalAuthority` 第三个构造参数显式供给 `read` 参加者，委托原仓储的 `readCurrentIdentityInPostgresTransaction(native, input)`。每次原 `lease.revalidate()` 都在该 Native 以参数化 JOIN 重读当前 session 和上述完整身份，绑定原 sessionId、userId、tenant、audience、workspace、撤销状态与到期条件。只返回实际所需会话字段和同一 `toUserRow`，不读取 refreshTokenHash/passwordHash。原主体锁序、token 前后时钟检查及会话末次到期复验保持；活跃会话缺有效账号仍拒绝，新路径失败不回退。省略该构造参加者时继续原 session→user 两次读取，不能仅凭对象存在同名方法选择新路径。

Core 目录、范围与 HTTP 粗准入的纯读取可显式调用 `PlatformPrincipalAuthority.lockRead(transaction, actor)`：同租户的 Tenant、User、原会话、角色及权限按原顺序取得共享行锁（`FOR SHARE`），当前会话读取、返回复验与到期检查相同。共享锁允许这些读取并发，撤权、刷新、停用及其他需要排他锁的写入仍等待事务结束；不是无锁快照或授权缓存。该入口只用于完整只读事务，不支持目标成员管理、跨租户管理，也不得在取得共享锁后升级为业务写入或跨外部回调持锁。原 `lock` 管理路径保持排他锁。[PostgreSQL 显式行锁语义](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS)

`getAuthSession(id)` 在选装联邦后，由仓储自建的完整只读事务对原会话取得共享锁，允许普通页面并行核身份；原联邦参加者仍在会话锁前和返回前核关联、提供方及绑定。锁定读的当前撤销/期限/空间与后续投影核同，拒绝等锁前的旧快照；返回前再核期限。显式传入调用方事务的可信浏览器认证保留排他会话锁，刷新、撤销和空间切换的写入入口不变，不从请求开放锁模式，也不跨请求复用授权。

联合读取的成员关系按同一参数化 userId 分别取 `UserRole` 和旧 `roleId`，避免两分支重复展开 session、租户与组织关联。它们只能经外层已核原 session 和活跃账号连接返回；账号不可用时不泄漏角色，原顺序、完整关系和缺行拒绝不变。此调整不复用上一轮身份查询的结果。

两个显式 PostgreSQL 读口在旧 `roleId` 已有同一 `(userId, roleId)` 分配时，通过参数化 `NOT EXISTS` 省去该旧角色的重复展开，采用原先就排在首位的 `UserRole` 及完整权限。不同的旧角色和仅有旧角色仍照常返回，停用角色仍交原映射决定展示与权限；不按角色状态或权限条数过滤，不改变每次当前身份和会话复验。

角色列表沿原账号管理或角色管理权限读取本租户角色，支持人员表单和邀请中的角色选择；基础成员仍需要全租户数据范围。创建、修改和删除角色继续要求角色管理权限，选择一个角色不会自动授予成员业务 Core。公共 Guard、管理服务的事务前后复验与 OpenAPI 使用同一读取权限声明，文档中的 `x-requiredPermissions` 按 `x-permissionMatch: any` 匹配。[读取声明](platform-permissions.ts) · [公共政策](../../platform-http-policy.ts)

人员读取按当前可信主体投影到本人、归属组织、门店或当前组织连续启用的子树。普通账号的 `tenantId` 查询沿原规则落到本人租户；角色目标和管理写入核对当前租户。人员写入及角色管理还核对全租户数据范围和全部地点范围。SaaS 租户管理使用专用租户路径，管理员重置选择该租户最早创建的原管理员账号，并在同一事务更新密码状态、令牌版本及原会话。

角色编码沿原大写口径保存，省略状态和业务范围沿原缺省处理；编辑人员时省略电话或组织保留存量值。权限单独保存只更新权限关系及按钮投影，保留角色资料；固定全权角色沿原返回语义处理。

账号保存的重复名、固定管理员角色和可分配角色核对只读取所需 ID 与固定全权标记；事务主体、被编辑账号、权限撤销与返回投影仍沿用完整原读取。

保存公共普通账号资料时，如果启用状态未变化、原主角色和唯一真实角色关系均与请求一致，保留原关系，只更新账号并记录审计。新建启用的公共普通单角色账号保留本事务首次写入的角色关系；停用、兼容宿主、管理员、多角色以及关系不完整或发生角色变化的场景继续沿原写入与提交复验。

角色权限按已登记的 `Permission.kind` 分类，按钮码无需含 `:button:`。列表将 `BUTTON` 仅列入 `buttonPermissions`，普通权限列入 `permissions`；两种保存入口从同一登记类型生成按钮投影，显式按钮字段不能提交操作或菜单权限。原历史权限码仍由宿主的固定兼容映射解释，当前成员的 Core 分配另行校验。[类型及保存](platform-management.repository.ts) · [登记存储](platform-management.store.ts)

原组合宿主提供固定的 [Rental 兼容适配](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/public-management-compatibility.ts)，在同一公共事务补充租户品类、能力、空间和订单汇总，解释原四个历史权限码及按钮，并核对角色空间引用和目标账号的活跃空间管理员身份。公共默认宿主直接读取公共表和已登记权限。

原组合的合法自身状态、密码和角色撤权在具体写入前复验。当前主体、会话、租户和角色行锁保持到提交，预期失权后的响应使用原事务结果。该接点由服务端固定适配选择；公共默认本人保护及其余管理操作的返回前复验沿现有服务执行。[提交点](platform-management.service.ts) · [角色和人员写入](platform-management.repository.ts)

组织读取沿原 `system:user:manage` 及数据投影。组织范围账号只读取当前组织连续启用的子树，缺失或停用组织返回空集合。组织维护要求当前租户、账号管理权限、全租户数据范围及完整地点范围。SaaS 组织接口按原准入拒绝，查询参数仅参与原租户投影。

组织保存沿原租户父锁和同一事务核对上级的完整祖先链，自身、子孙回挂及既有循环均拒绝，停用组织也参与层级校验。`parentId` 省略保留原上级，明确传 `null` 移回根级；新建省略时为根级。编辑页清空原选择器后提交 `null`，其他字段和页面布局沿原实现。层级写入与审计一起提交，审计失败不保留新层级。[保存入口](platform-management.repository.ts) · [输入合同](../../../../platform-contracts/src/index.ts) · [原编辑器](../../../../platform-admin/src/features/platform-settings/OrganizationsPage.tsx)

全平台安全保存要求当前 SaaS 身份及 `system:params:manage`，通过平台租户锁串行化，在写入点匹配原行 ID、版本和生效状态。更新保留原生效版本及 JSON 中其他字段，历史 JSON null 使用原缺省语义。五个数值沿原有限且非负的规则，小数继续兼容。唯一键和事务冲突明确返回，由调用方重读核对。

二次确认管理工具保留原演示确认码 `000000` 和返回消息。实际业务批准与执行继续消费各自的正式授权及收据。[原管理工具](platform-management.service.ts) · [原响应字段](platform-settings-openapi.ts)

## 宿主装配与方法对应

`PlatformManagementService` 的构造依赖为 `PLATFORM_AUTH_DATA_STORE`，类型为 `PlatformManagementDatabase`。宿主使用原 Prisma 实例供给该 token，并将同一服务实例注入原业务适配。内部仓储与主体围栏由该服务创建。[数据库 token](platform-auth-data-store.ts) · [公共模块装配](../../platform-server.module.ts)

所选 Core 可通过 `PlatformApplicationBindings.tenantSummaryProjection` 为 SaaS 租户列表和详情补充原数量列。公共模块将此参加者注入 `PLATFORM_TENANT_SUMMARY_PROJECTION`，读取使用同一管理事务并在返回前复验 SaaS 权限。`workspaceCount` 和 `orderCount` 是可选兼容字段，Core 从实际数据供给，未提供时省略。Rental 使用原经营空间与订单数量，保留公共租户字段及其他 Core 的开通状态。[投影端口](platform-management.store.ts) · [Rental 统计](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/public-management-compatibility.ts) · [同一宿主组合](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/application-platform.ts)

| 原方法 | 公共接点 |
| --- | --- |
| `listTenants` / `getTenant` | 同名公共方法，SaaS 当前权限及所选 Core 的受控业务数量投影 |
| `updateTenant` / `updateTenantStatus` | `updateTenant` / `tenantStatus`，租户变更和原前后值审计同事务 |
| `listPermissionTree` / `listRoles` | `permissionTree` / `listRoles`，实际登记及原历史权限解释 |
| `saveRole` / `saveRolePermissions` / `deleteRole` | 同名公共方法，固定全权、原引用和具体自身撤权提交点 |
| `listUsers` / `saveUser` | 同名公共方法，原数据投影、角色分配、存量字段及管理员保护 |
| `setUserStatus` / `resetUserPassword` | `userStatus` / `resetUserPassword`，当前目标及原会话撤销 |
| `resetTenantAdminPassword` | 同名 SaaS 专用公共方法，原管理员选择和同事务密码重置 |
| `listOrganizations(tenantId, currentUser)` | `PlatformManagementService.listOrganizations(tenantId)`，当前主体从原 ALS 及持久化复验取得 |
| `saveOrganization(input, currentUser)` | `PlatformManagementService.saveOrganization(input)` |
| `setOrganizationStatus(id, status, operator, currentUser)` | `PlatformManagementService.setOrganizationStatus(id, status, operator)` |
| 管理 HTTP 的 `getSecurityBaseline()` | `PlatformManagementService.readSecurityBaseline()` |
| 认证前 `getSecurityBaseline()` | `PlatformAuthenticationRepository.getSecurityBaseline()` 或 `readPlatformSecurityBaseline(database)` |
| `saveSecurityBaseline(input, currentUser)` | `PlatformManagementService.saveSecurityBaseline(input)` |
| `checkSecondConfirmation(action, confirmationCode)` | `PlatformManagementService.checkSecondConfirmation(action, confirmationCode)` |

认证前读取使用已供给的原数据库，管理读取使用当前原会话围栏。原内存演示入口及其调用方沿原适配保留。正式公共导入通过本包出口登记，宿主同时组合公共 HTTP 政策、查询和 schema。[包出口](../../../package.json) · [公共政策](../../platform-http-policy.ts) · [公共文档](../../platform-openapi.ts)

## 验证入口

原 [组织范围回归](../../../../../tests/access-data-scope-regression.test.cjs) 包含启用子树、缺失组织、数据投影、内存及 Prisma 入口断言，[管理员保护](../../../../../tests/tenant-admin-privilege-write.test.cjs) 覆盖固定全权角色与空间权限边界。定向验证还需覆盖两个 Controller 到同一服务的正常与拒绝入口、存量字段、角色权限单独保存、空间引用、当前会话、具体自身撤权、审计回滚和并发冲突，以及组织与安全原有门槛。Nest 容器可核对 Controller 与服务及数据库实例一致。[验证与隔离规则](../../../../../AGENTS.md#修改验证与交付)

类型、明确 fixture 与 Nest 容器分别记录证据。真实 HTTP、数据库并发、浏览器及完整宿主验收按所选部署组合办理。[公共宿主](../../../../../apps/platform-api/README.md)
