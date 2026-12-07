# 公共客户浏览器会话

`@rental-os/platform-client-auth-web` 显式消费[公共客户认证](../platform-server/src/modules/client-auth/README.md)，返回正式 `ClientSessionPort` 和受寿命约束的业务请求。身份、密码、刷新和撤销仍由原 Auth 处理；浏览器不签发身份、客户关系或业务权限。新外部客户模式由[外部客户服务](../platform-server/src/modules/external-clients/README.md)在同一账号内核开户，不兼容或迁移 Rental 原客户认证协议。

[入口](src/index.ts) → [公共 HTTP 单源](../platform-admin/src/runtime/browser-http.ts) → [公共客户会话合同](../platform-contracts/src/client-session.ts) → [客户服务](../platform-server/src/modules/client-auth/service.ts)。展示沿[客户端合同](../platform-client-contracts/README.md)和[Web 外壳](../platform-client-web/README.md)，不引入另一套 UI、模型网关或业务缓存。

## 显式接入

```tsx
import { createBrowserClientSession } from '@rental-os/platform-client-auth-web';
import { createClientRuntime, createClientView } from '@rental-os/platform-client-contracts';
import { createBrowserOperationStore } from '@rental-os/platform-client-web';
import { CustomerWebsite } from '@rental-os/platform-client-web/customer';
import '@rental-os/platform-client-web/styles.css';

// 来自受信宿主配置；示例租户并非可用账号，不从 URL 获取 API 或身份。
const identity = createBrowserClientSession({ baseURL: '/api', tenantCode: 'configured-tenant', namespace: 'customer-portal' });
// access 与 contributions 由已选 Core 提供真实客户成员、对象和字段准入。
// Core 运输：identity.request('/registered-core-path', lifetime, { method: 'get', params });
const runtime = createClientRuntime({ surface: 'customer-web', session: identity.session, access, contributions });
const view = createClientView(runtime, createBrowserOperationStore(window.localStorage, 'configured-tenant:customer-portal'));
// root.render(<CustomerWebsite view={view} brand={verifiedBrand} />);
void view.refreshSession();
// 实际卸载：root.unmount(); view.dispose(); runtime.dispose(); identity.dispose();
```

服务端必须选择同版客户认证与 Core 客户 HTTP 参加者。客户端只接受当前站点 `/api`，跨域服务由宿主配置同源代理；不从查询参数或模型输出选择目标。存储及刷新锁按客户受众、API 来源、租户与宿主命名空间隔离，不复用后台或员工凭据。存储只保存访问／刷新凭据，不保存可用来绕过复核的身份投影；宿主遵守原同源内容与脚本控制。新标签或存储变化清旧身份后，必须通过服务端 `/session` 才恢复业务。

未选择外部模式的客户使用原公共租户内部账号及原席位规则；`externalCustomer: true` 须与同版 `externalClients` API 配对，外部身份不占员工席位、不取得员工角色。既有内部客户身份仍保留原规则。`ClientAccessPort` 须逐次核 Core 授权、实际客户关系、对象、字段和原收据；本包不会根据菜单、缓存或角色名称放行。业务调用只接受 `/api` 下的受信登记路径，参数使用 `params`，写入默认禁用认证重派。业务失应答仍沿 Core 的原键和原收据核对。

## 外部账号与公开官网

外部模式提供 `session.externalCustomer` 的政策、短信挑战／核验／原请求关闭、注册、找回、改号、注销和原结果。短信登录仍经原会话执行者，改密沿原密码接口。私有恢复槽使用本标签 `sessionStorage`，只保存原定位和核验所需证明，不保存密码、验证码、完整手机号、公开历史或可自授权的业务事实。切账号只展示本人原记录；隐藏页面和取消寿命拒绝迟到采用。

单次办理核验必须同时绑定原验证码请求键、原挑战、号码证明和 Core 办理凭证，不能仅以相同手机号匹配。证明过期只关闭新消费，未知结果仍可按原定位查询或原子关闭；不自动重发。存储失败停止新写入。

验证码申请、账号办理和短信登录在普通 HTTP 错误后也保留原请求定位；状态码本身不能证明未持久化、未发送或未签发会话。查询原结果或服务端原子关闭确认后才能开始新的办理。迟到的准备失败不能覆盖已确认的完成／关闭状态。

账号办理和单次核验的原结果保持单向确认：较早发起的查询晚于完成回执返回 `unknown` 时，继续采用本次内存中已核定的同一原结果；完成与关闭冲突则拒绝采用，不覆盖另一终态。本机记录不能制造缺失回执，重新打开后仍沿原证明查询服务端。

本标签退出后，改号与注销各保留最后一份原申请定位，隐藏原身份投影；另一账号登录清除此入口。原注销证明可查询同一申请的当前处理结果，审核撤销会话不使本人失去这份受限结果查询；不恢复登录或读取后来账号资料。旧恢复槽按原记录迁移，容量整理保留这两个仍需查询的定位；明确清除本机记录会移除该查询证明。

`createBrowserPublicPortal` 使用不带 Auth 的正式公开运输，静态登记 Core 操作和合法文件来源。提交先持久原请求再准备，执行闭包只派发一次；刷新、隐藏或 BFCache 恢复丢弃旧派发权，只读原状态／收据或请求原子取消。公开 JSON 有界、文件地址短时且来源受控，不接受模型提供的 URL、HTML 或新操作。[独立官网模板](../../templates/platform-clients/public-customer-web/README.md)。

## 登录、改密与恢复

- `mustChangePassword` 映射为不带业务 `scope` 的 `password_required` 状态，公共外壳提供当前密码、新密码和确认字段。服务端确认并重新返回会话前，Runtime 不加载业务。具体密码政策仍由原 Auth 决定，界面不复制计价、权限或安全规则。
- 登录与改密采用前，以及真正派发前，均检查同一次 `ClientLifetime`、会话代次和原凭据。重复提交在本机串行；隐藏、取消、退出和卸载使旧寿命失效。已经签发的迟到成功凭据沿原撤销处理，不能进入新身份。
- 当前密码或新密码明确不合规时回到改密入口。网络、5xx、非完整回执无法证明改密未提交：本机退出并显示结果未确认，要求以新密码重新登录核对，绝不自动再次改密。登录失败、限流、暂不可用、在途和撤销未确认分别显示固定中英文信息，不显示服务端原始异常或秘密。
- 退出同步隐藏身份、取消读取并清凭据，再等待原刷新／撤销锁。远端失败显示本机退出但撤销未确认；不能把网络失败当作全部会话已撤销。共享刷新沿原算法执行，客户请求寿命已取消时拒绝采用并撤销可得的后继凭据；后台默认认证路径保持原行为。

## 兼容与验证边界

本包与包含 `createClientHttpClient`、`platform-contracts/client-session` 及 `password_required` 合同的同一固定 Zelo 来源组合，不能仅凭同为 `0.1.0` 认定旧底座兼容。它是独立选装包：原 `platform-client-web` 和固定 Rental 四端模板没有新增对本包的依赖，旧模板继续消费自己的 Auth。零 Core 不因本包登记 workspace 而启用客户服务。

现有依赖准备完成后，`npm run build -w @rental-os/platform-client-auth-web` 只核源码类型，宿主构建负责浏览器产物。原类型入口、内存 Axios 运输和原算法核对分别提供开发证据；它们不代表真实 Nest、MySQL、浏览器或多式联运官网的完整客户链已验。尚未接入的具体 Core 客户关系及客户 Agent 权威保持不可用，不能用 operator 代替。
