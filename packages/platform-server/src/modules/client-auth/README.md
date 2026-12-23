# 公共客户身份

从 `@rental-os/platform-server/client-auth` 显式选择已有公共租户账号的 `client` 会话。密码、失败保护、JWT、刷新、改密和撤销沿[同一认证算法](../auth/auth-session.service.ts)及[原账号仓储](../platform/platform-identity.repository.ts)；不建立第二套账号或会话表。客户与企业的关系、业务范围、对象和字段权限仍由所属 Core 决定。

该入口使用已经由原账号管理开通的公共账号，原席位、订阅和费用规则保持；它不提供免席位外部开户，不从联系人或客户档案自动建号，不迁移 Rental 原客户账号。SaaS 运营账号不能使用此入口。客户令牌不能用于公共管理、员工或 Rental 原客户入口；普通管理密码入口仍按原账号权限处理。

[会话合同](../../../../platform-contracts/src/client-session.ts) → [服务](service.ts) → [HTTP 与同源 OpenAPI](http.ts) → [Guard](guard.ts)。[客户主体](../platform/platform-principal.authority.ts)与[Core 客户准入](../../../../platform-core-host/src/platform-client-core-http-access.ts)负责服务端接线。官网使用[客户端端口与页面寿命](../../../../platform-client-contracts/README.md)和[原 Web 外壳](../../../../platform-client-web/README.md)，不能把后台会话转换成客户会话。

## 宿主装配

公共 API 的 [client-main](../../../../../apps/platform-api/src/client-main.ts) 是显式零 Core 启动入口；完成原宿主构建后可选 `npm run start:client -w @rental-os/platform-api`。它使用相同配置、公共数据库和请求排空，不执行迁移、开户、Core 分配或外发。默认 `start` 没有客户 HTTP。启动前仍须按该部署的运行与数据库条件核验。

自有 Core 宿主供给真实目录、统一期限和同一数据库，将以下部分装配到原应用图：

1. `PlatformClientAuthModule.register({ imports, provider: { inject, useFactory } })`：工厂用原 `PlatformAuthenticationRepository`、`ConfigService` 和同一公共数据库构造 `new PlatformClientAuthService(authentication, config, undefined, undefined, database)`。提供数据库才能复用原持久登录失败保护，不另建仓储或复制实例。
2. `composePlatformClientCoreHttpAccess({ database, users, term, catalogue, deploymentForTransaction })` 从 `@rental-os/platform-core-host/client-access` 返回登记及准入。`catalogue` 必须是当前固定部署目录，HTTP 明确声明 `client` 受众。PostgreSQL 部署观察通过 `deploymentForTransaction` 复用当前事务，不能持主体锁再申请另一根连接。
3. `withPlatformClientGuard(originalGuard, clientAuth, clientCoreHttp)` 包装原 Guard。客户认证五个固定操作和静态登记的客户业务分别处理，其他请求仍走原 Guard。沿原 ALS 和完整请求生命周期消费结果；通用 Nest Guard 可能返回 Observable，排空包装须等其实际完成。
4. `createPlatformClientAuthOpenApi(originalDocument)` 增加同源认证合同，重复路径直接拒绝。Core 自己的业务 Controller、OpenAPI、对象授权和事务保持原归属。

公共宿主的 `createSelectedPlatformAppModule` 通过受信静态 `clientIdentity` 选择同一装配；其 `coreHttp` 是上述实际准入参加者。未提供 Core 参加者只开放认证，不开放业务。HTTP、URL、租户设置或模型不能开启该装配。

## HTTP 与会话规则

路径固定为 `/api/platform/client-auth`，字段严格校验，响应沿 `data` / `requestId` 信封：

| 方法与子路径 | 身份证明及结果 |
| --- | --- |
| `POST /login` | 原 `tenantCode`、`account`、`password`；返回客户访问／刷新令牌及最小会话投影 |
| `POST /refresh` | 原 `refreshToken`；旧会话消费与后继创建同事务，并发只允许一个成功 |
| `POST /logout` | 原 `refreshToken`；只撤销对应客户会话，不根据账号批量退出其他身份 |
| `GET /session` | 当前客户 Bearer；返回本人 ID、显示名、租户、强制改密和修订 |
| `POST /change-password` | 当前客户 Bearer、`currentPassword`、`newPassword`；原账号密码变更使其所有旧会话失效 |

`mustChangePassword` 为真时不能进入客户业务，只能读取会话、改密或退出。它不是 Core 的批准标记。`sessionRevision` 为原会话标识的摘要，`authorizationRevision` 为公共账号权限观察的摘要；二者不含凭据，也不代表 Core 授权、客户成员、组织或对象关系版本。Core 的当前关系仍须每次核验，并通过原事件失效页面观察。

客户会话同时核验 `client` 受众及持久 `zc1.` 来源标记，不能仅凭前缀建立身份。签发要求与已验密码同次读取的版本，并在创建事务核对，防止旧密码验证结果在改密后重新建会话。刷新保留受众、本人和来源；客户端不能借刷新切换租户或空间。公共客户会话没有业务 `workspaceId`。

## 业务权限与恢复

`PlatformClientPrincipalAuthority.current()` 只接受原 Guard 建立的客户 ALS；`lock` / `lockRead` 在调用方事务锁定原租户、本人、会话及角色权限，复验撤销、到期、停用与强制改密。它不能锁定另一租户或替其他成员管理账号，原 `PlatformPrincipalAuthority` 仍只接受 `operator`。

公共 PG17 宿主通过 `currentClientIdentity` 向客户 Core 准入及平台事实桥接提供同事务查询。首次读取与返回前各查询一次会话和完整身份，按当前权限复核。旧宿主可继续分别读取会话与账号。纯读取的 `lockRead` 对权限行也取共享锁，允许其他读取并行。写事务仍用 `lock` 取得排他锁。

客户 Core 粗准入复验原租户授权、成员分配、部署可用及部署接单状态，新业务还核统一期限。它不代替业务绑定、客户组织关系、对象和字段权限；Core 在自身原事务及提交点再次复权。`original_receipt` 目的只跳过普通业务重新开通，仍核原主体和登记权限，并必须由 Core 的原收据服务核本人可见范围，不能用它读取任意对象或重发动作。

客户端必须隔离后台和员工的凭据存储、刷新锁与缓存，在采用登录／刷新结果前复核 `ClientLifetime`，退出先清本机身份，再等原撤销。网络失败、超时、断线或迟到响应不能证明刷新未消费、动作未执行或可换键重发。业务 `unknown` 沿 Core 原键读取，不从当前对象状态猜原结果。

服务端认证、客户主体、Core 粗准入和显式宿主选择配套[公共客户浏览器适配](../../../../platform-client-auth-web/README.md)与原 Web 外壳的强制改密表单。浏览器沿同一公共 HTTP 算法选择固定客户认证路径，不能直接使用后台的 `/auth/refresh`。客户 Agent 通过[显式客户 Task 工厂](../../../../ai-native-server/README.md#公共客户账号-agent)复用原任务及 Gateway，必须装配当前 Core 客户成员、工具权限和数据迁移，不能借后台身份。具体 Core 客户成员接线和真实官网完整链仍须各自核收。源码类型及合成事务／运输下的原算法核对，不代替真实 Nest 宿主、PostgreSQL 17 并发和浏览器验收。

本片没有数据模型或迁移变更。回退到未选择客户模块的宿主会关闭客户入口，保留原账号／会话记录；新受众不会被旧运营或员工入口接纳。恢复该入口仍须满足原版本、部署和当前权限条件，不重置数据或自动重做失败操作。
