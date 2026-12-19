# 租户第三方与企业联邦登录

登录发起和成功换票响应中的 `data.loginFlowRef` 由同一个流程 ID 派生，仅供后台匹配当前页签的原任务定位。服务端不接收浏览器提供的返回地址或流程标识。回调仍只跳转至固定登录入口，换票仍须同源、原 HttpOnly 票据及原 Auth 验证。账号绑定不返回此字段。

## 四种第三方登录

Google、Apple、微信网站登录和 GitHub 复用本模块的配置版本、SecretBox、一次性流程、成员绑定及原 Auth 会话。仅 `/login/<租户编码>`（及既有 `/<租户编码>` 别名）展示并允许开始社交登录；通用 `/login` 手输租户不会开放它。发现、发起及票据交换使用 `/api/auth/federation/tenant/<租户编码>/{discover,start,exchange}`，服务端核同源与对应租户登录页，不能在通用企业入口兑换社交票据。

租户管理员在“第三方与企业登录”创建停用配置，登记保存后返回的回调地址，再启用。最多保留8份社交应用配置用于轮换，每个租户同时最多启用3种、每种1个；计数和启用在原Tenant父锁事务中完成。企业 OIDC/SAML 的5个提供方容量独立。社交配置的复核期限最多180天，是本平台的配置复核要求，不是第三方令牌期限；会话绝对期限仍为60–900秒。停用、绑定撤销和成员失权沿原即时本地撤销规则。

| 提供方 | 管理员参数 | 官方协议与身份 |
| --- | --- | --- |
| Google | Web应用 Client ID、Client secret | [OIDC](https://developers.google.com/identity/openid-connect/openid-connect)，Code、S256、nonce，验证签名、issuer、audience及sub；仅请求openid |
| Apple | Services ID、Team ID、Key ID、P8私钥 | [Sign in with Apple](https://developer.apple.com/documentation/signinwithapplerestapi/generate-and-validate-tokens)，code-only/form_post、nonce；P256私钥签5分钟client_secret，验证官方ID token；回调须公开HTTPS域名，不能用localhost或IP |
| 微信 | 开放平台已审核的网站应用AppID、AppSecret | [网站登录](https://developers.weixin.qq.com/doc/oplatform/Website_App/WeChat_Login/Wechat_Login.html)，qrconnect/snsapi_login，令牌和userinfo的openid须相同，身份隔离到原AppID；不混公众号授权 |
| GitHub | OAuth App Client ID、Client secret | [OAuth Web flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)，Code、S256，以官方/user的稳定numeric id绑定；不使用login/email，不申请仓库权限 |

回调固定为 `/api/auth/federation/<提供方ID>/social/callback`；Apple只接POST表单，其余只接GET。请求state与浏览器HttpOnly状态必须吻合；响应中的姓名、邮箱和角色不授予身份。原成员先以本地方式登录，在“登录账号绑定”亲自完成外部认证，再使用社交入口。未绑定明确拒绝，不自动注册。更换Client ID、Apple团队或微信AppID必须新建配置并重新绑定，不能继承旧身份。密钥只写不回显，外部access/refresh token不持久化。

双Core宿主的 `federation` 静态选装复用同一 Rental Auth、数据库及唯一 `FederationSessionAuthority`，明确启用原workspace会话支持；第一次回执列出原可进入空间，由原空间切换入口选择，社交身份不授予空间。正式入口设置 `FEDERATION_PUBLIC_ORIGIN` 为浏览器实际HTTPS origin。`npm run dev` 只给原loopback浏览器启用静态例外，不能改变官方出站端点、DNS/IP检查或TLS规则；Apple仍要求公开HTTPS。缺少应用参数时显示未配置，不用示例按钮冒充已接通。协议受控验证与官方应用真实往返分别记录。

OIDC与SAML是原Auth的显式选装。仅现有tenant成员可登录；外部邮箱、姓名、角色claim不建本地账号、不合号、不赋角色，SaaS与员工/客户分面保持原入口。先通过原密码或原受权邀请取得本地账号，再在当前原会话发起绑定；邀请不直接等于外部身份授权。

## 宿主接入

从`@rental-os/platform-server/federation`调用`createFederationSessionBridge()`一次，将其`runtime`同时导入原`PlatformServerModule`及`PlatformFederationModule`。原公共模块的`authSessionExtension`工厂注入同一`token`，返回这一个`FederationSessionAuthority`。联邦HTTP工厂调用`createPlatformFederation`，明确供给同一原数据库、`PlatformAuthenticationRepository`、`PlatformAuthService`、`SecretBox`、上述sessions与固定`publicOrigin`。

宿主用`withFederationGuard(originalGuard)`只放行已登记协议入口，`withFederationHttpAccess`包原受权HTTP，`createPlatformFederationOpenApi`合并同源文档。公共宿主从`createSelectedPlatformAppModule`的`federation`静态选项装配；未选装没有联邦路由，也不查询联邦表。协议入口仍须原限流表；启用前须完成正式公共数据迁移。选装代码不从HTTP或清单加载，不创建第二JWT、账号或数据库权威。

同根的自动化、协作和维护诊断读取共享原 `PlatformAuthenticationRepository`，包括其联邦会话参加者；显式PostgreSQL身份读口与登录/刷新一样拒绝缺参加者的 `zf1.` 会话，已装配时每次在原事务核当前绑定。身份一致不扩大权限：租户联邦成员仍须各入口原权限，不能读取要求SaaS及 `system:params:manage` 的维护诊断。旧默认主体读法继续核原会话撤销和绝对期限；自定义宿主须传同一个认证仓储，不能另建缺参加者的仓储读取联邦身份。

生产回调必须是固定HTTPS origin；SAML与Apple的跨站POST使用Secure、HttpOnly、SameSite=None浏览器状态cookie。企业OIDC使用Code＋S256＋state/nonce，SAML为SP发起、签名请求、双签名响应/断言、InResponseTo及持久NameID。企业回调只303到同源`/login`，短票据放HttpOnly cookie；页面随后同源POST`/api/auth/federation/exchange`，由原Auth创建会话。社交回调固定返回原租户专页，使用该租户的exchange入口。所有协议网络等待在数据库事务外，最终身份/配置/绑定再次在原事务复验。

## 配置、轮换和管理

管理前缀`/api/platform/federation`要求本租户原operator会话与`system:integration:manage`；本人绑定不要求管理权。`/api/openapi.json`提供同源请求约束。

- 新配置默认停用。企业OIDC/SAML由管理员固定发行者、回调/客户端、最长900秒会话和最长30天元数据有效期；元数据真实拉取后核发行者、端点与证书，SecretBox加密保存私料。社交配置保存仅核参数和密钥结构，沿上文180天复核期限；应用是否可用须完成真实授权码交换与绑定验证。不得用不可信XML或浏览器传来的claims替代协议核验。
- 每次修改发布不可变配置版，要求当前revision；旧流程失效。换发行者须新建提供方和显式绑定，不能把旧subject转到新IdP。列表不返回客户端密钥、SP私钥、断言、外部subject或IdP token。
- 企业OIDC仅同origin发现/token/JWKS并由成熟库校验签名；Google/Apple只使用代码中精确登记的官方端点，不能由租户改写。IdP轮换JWKS后按真实发布读取。SAML新/旧证书须均在当前受信元数据，最多2张，旧证书重叠最多24小时；证书有效期覆盖各自使用窗口。证书/SP私钥不匹配或过期拒绝。
- 管理员撤销绑定或停用提供方时，在同一原事务撤销关联`auth_sessions`。恢复只允许明确恢复原绑定、原成员和原稳定subject，不复活旧会话；成员仍须重新完成真实IdP登录。
- 本地联邦会话的绝对期限涵盖所有refresh，不能续成30天。会话ID的`zf1.`来源标记随刷新保留；关闭选装、关联缺失、当前绑定失效均拒绝，不能按普通密码会话接受。会话ID仍是原Auth的opaque标识，不充当业务授权或幂等键。

## 首次接入：从提供方配置到成员登录

先在原安装流程确认公共数据 `0.1.14` 的第19迁移与所选宿主一致，再由宿主开发者在已有 `PlatformHostContribution` 中选择 `federation: { publicOrigin }`。`publicOrigin` 是浏览器实际访问的固定 HTTPS origin，只含协议、主机及必要端口，不带路径或尾部 `/`；生产网络政策仍只接受公开 HTTPS 443。API 与后台必须由此同一 origin 提供，浏览器会话使用同源 `/api`。只有数据库表或后台菜单存在不表示服务端已经装配。[公共宿主装配](../../../../../apps/platform-api/src/app.module.ts) · [页面与会话接线](../../../../platform-admin/src/features/external-integrations/README.md#宿主启用三个页面)

以下以已完成真实协议往返的 Keycloak `26.8.2` 为接入参考。每个环境使用自己的 realm、客户端和账号；这份接入参考不表示其他 IdP 或完整浏览器 SSO 已验。管理员先保留普通密码登录，使用本租户具备 `system:integration:manage` 的成员进入“外部系统接入 → 企业登录”；本人绑定使用独立的“企业登录绑定”页面。

### OIDC 客户端

1. 在目标 realm 创建 OIDC 机密客户端，开启客户端认证和 Authorization Code（Standard flow），要求 PKCE `S256`。无需启用 Implicit、Direct Access Grants 或服务账号登录。准备该客户端自己的 `clientId` 与 `clientSecret`。
2. 在平台“添加登录提供方”选 OIDC，填写完整 realm issuer，例如 `https://sso.example.com/realms/company`。该值须与发现文档的 `issuer` 精确一致；平台从 issuer 发现元数据，不把发现文档 URL 当作 issuer。授权、token、JWKS 端点必须与 issuer 同 origin。设置60～900秒会话绝对期限及未来30天内的元数据核定到期时间。
3. 保存后提供方仍停用。平台返回自己的 `id` 和 `callbackUrl`；把这个**完整回调地址**登记为 IdP 的精确允许重定向，例如 `https://admin.example.com/api/auth/federation/{id}/oidc/callback`，用实际返回的 UUID 替换 `{id}`。不需要预猜 UUID，也不需要先放行通配回调。元数据发现不依赖客户端已有这个回调，故可以先保存、再完成 IdP 登记。
4. 重新读取平台配置，确认 issuer、回调与到期时间，再使用当前 `revision` 启用提供方。配置保存只核发现和材料；客户端密钥、实际代码交换和成员绑定是否可用，须由下方真实登录步骤确认。

### SAML 客户端

1. 准备 realm 的正式 IdP 元数据地址、其中的 `entityID`、HTTP-Redirect 登录端点及签名证书。Keycloak 的元数据通常位于 `/realms/{realm}/protocol/saml/descriptor`；以实际元数据为准。`entityId` 是 **IdP** 身份，不是平台 SP 地址；`entryPoint` 与 `metadataSource` 必须同 origin，不能带查询参数。
2. 由部署者提供本环境 SP 签名证书及相配私钥，平台只加密保存，不代为创建证书。IdP 与 SP 证书须为 RSA 至少2048位，当前有效且覆盖本次元数据到期时间。首次配置只填当前 IdP 签名证书，`previousCertificateUntil` 留空；密钥仅填原受控配置表单，不进入命令行参数、日志或公开材料。
3. 在平台保存 SAML 提供方，取得实际 UUID 和 `callbackUrl`，保持停用。随后读取 `GET /api/auth/federation/{id}/saml/metadata`；新提供方在停用且配置未过期时也可读取这份**公开 SP 元数据**，因此无需先启用登录来完成对接。SP entityID 正是该元数据 URL，ACS 是返回的 `/api/auth/federation/{id}/saml/callback`。
4. 用这份 SP 元数据登记 Keycloak SAML 客户端；精确核客户端 entityID、ACS 和 SP 验签证书。要求持久 NameID（`urn:oasis:names:tc:SAML:2.0:nameid-format:persistent`）、IdP 响应与断言双签名、SHA-256，并验证平台签发的 AuthnRequest。IdP 通过 HTTP-POST 回传响应，平台只发起带原请求ID的登录，不接受 IdP 自发登录。不要用邮箱映射或瞬时 NameID 代替稳定身份。
5. 完成 IdP 登记后，在平台按当前 `revision` 启用，再走下方本人绑定。SAML 跨站回调需要浏览器接受原 Secure、HttpOnly、SameSite=None 状态 cookie，TLS 必须受信；不能通过关闭验签或忽略证书警告“修复”回调。

### 首次绑定、登录与撤销

1. 成员先经原密码或已接受的正式邀请建立本租户账号并登录；访问 `/settings/enterprise-login`，选择提供方并完成 IdP 认证。回调显示“已绑定”只证明绑定成立，仍保留原账号及其权限。相同邮箱的未绑定外部身份不会自动取得此账号。
2. 使用平台原登出，再从 `/login` 的企业登录入口填写租户编码、选择提供方并完成 IdP 认证。回到平台后点击“完成登录”，由同源 POST `/api/auth/federation/exchange` 消费 HttpOnly 短票据。流程最多300秒，回调票据最多60秒；过期后从登录入口重新开始，不复制或重放回调 URL、断言或票据。
3. 在实际本人/会话入口核租户和原角色，并访问本账号已获权页面。企业登录不额外开通 Core 或授予 SaaS 权限。管理员撤销该绑定或停用提供方后，再次原会话读取/刷新必须拒绝；恢复绑定后也必须重新完成 IdP 登录，旧会话不复活。
4. 只有已确认成员可登录、维护者账号与恢复入口可用后，才将政策改为 `maintainers_only`。该动作会撤销普通成员会话；已登记维护者使用登录页“维护者恢复”入口，以本地原密码显式登录，不等待外部 IdP 恢复。外部停用通知时效见下节，不能把平台本地撤销与 IdP 退出混为一项。

发布配置或轮换证书/密钥会使旧的登录流程失效，操作前告知正在登录的成员。SAML 轮换时数组第一项是当前证书，第二项是旧证书；两张都须来自当前受信元数据，旧证书截止最多24小时。OIDC 客户端密钥轮换须同步 IdP 与平台的新配置版本；失败回调不自动切回旧密钥或密码入口。HTTP 操作与字段以[正式请求合同](../../../../core-contracts/src/federation.ts)、[同源路由](http.ts)及已装配宿主的 `/api/openapi.json` 为准。

### 定位接入失败

| 观察到的结果 | 核对入口与处理 |
| --- | --- |
| 管理路由404或没有企业登录页面 | 核固定运行版本、服务端 `federation` 选装，以及三个页面贡献和唯一浏览器会话开关；数据库迁移不会自动装配它们 |
| 找不到可用提供方 | 核准确租户编码、租户当前状态、提供方已启用且元数据未到期；匿名发现不返回内部配置错误或其他租户资料 |
| 配置核验失败 | 核 issuer/元数据/端点同源、HTTPS与DNS、证书有效期及SP密钥匹配；由受信宿主配置精确网络例外，租户不能用URL绕过私网限制 |
| 回调被拒绝 | 核实际回调地址、浏览器状态cookie、流程期限、配置版、SAML签名及持久NameID；从原入口重开认证，不重放旧协议报文 |
| 已绑定仍无法登录或刷新 | 核当前原成员、绑定、提供方及绝对期限；缺联邦会话参加者时保留拒绝，不能换成普通会话读取绕过 |
| 保存或票据交换失应答 | 配置先刷新原列表/版本；会话先由原会话读取核对。没有收到凭据不能宣称已建立或已撤销会话，也不自动再消费票据 |
| 429 | 原持久限流已拒绝；降低请求频率，保留原流程有效期。不能换地址或开第二入口绕过 |

故障材料只记录请求关联ID、阶段、响应状态及脱敏提供方/配置引用；不导出完整请求头、cookie、SAMLResponse、授权码、密码、密钥或IdP token。管理HTTP、真实协议往返、页面和最终部署分别记录结果。

## 撤销与维护恢复边界

本地撤销即时沿原会话权威生效。首版不承诺IdP back-channel logout：外部停用在下一次IdP认证或本地绝对期限（最多15分钟）时阻断，页面须显示此界限。登出沿原会话撤销，不声称同时退出IdP。

启用`maintainers_only`密码政策前，必须明确登记1至5位仍有效的本租户维护成员，并已有可用企业登录；它撤销原普通operator会话。维护者通过显式`/api/auth/federation/recovery`携原密码恢复，沿原失败锁与审计；普通密码入口不自动降级，SaaS账号不借此取得租户身份。绑定/政策读取与撤销始终复核当前原身份，不能仅凭旧管理页面继续。

## 运输、数据与恢复

默认只允许公开HTTPS443，DNS解析拒绝私网/保留地址，实际连接固定已核IP，不跟重定向，不转发Cookie或代理凭据。独占合成环境可由静态宿主源码限定最多8个精确origin及IP；环境变量、租户配置和请求不能放宽生产规则。元数据、响应大小和等待均有界。公共协议入口沿原持久限流桶按实际代理政策确认的地址计数，存储失败不退回内存无限放行。

备份须一致包含提供方/不可变版本、稳定绑定/政策、原会话关联与SecretBox必要密钥；流程私料、协议重放和原会话不等于可恢复的长期凭据。恢复空目标先停协议登录，撤销恢复的联邦会话/流程，并重新核元数据与外部绑定后再开启；不能重放快照中的票据或把IdP当前角色代入历史授权。原用户、角色、审计与会话账不另建副本。

公共数据 `0.1.14` 第19迁移提供7个 `federation_*` 模型：providers、provider_versions、bindings、flows、sessions、policies、replay。稳定身份摘要按租户/提供方唯一，票据摘要唯一，会话关联指向原AuthSession；原用户与提供方/绑定依赖不能直接级联删除。`POST /api/platform/federation/prune` 接受空对象，沿当前管理会话与原Tenant锁每类至多50条，清理已过协议有效期且再保留1小时的流程/票据、重放项和已撤销或过期原会话的过期关联；不删活跃会话、稳定绑定、配置、政策或审计。联邦会话的 `zf1.` 标记仍使缺关联拒绝，清理不会恢复普通密码身份。永久删除须由原用户/租户生命周期核定依赖。

## 协议实现和许可

使用固定`openid-client@6.9.1`（[官方源码](https://github.com/panva/openid-client)，MIT）和`@node-saml/node-saml@5.2.0`（[官方源码](https://github.com/node-saml/node-saml)，MIT）；XML元数据仅用`xml2js@0.6.2`（MIT）做有界解析，签名和协议仍由node-saml负责。`@types/xml2js@0.4.14`仅用于类型。随npm锁保留这些包及传递依赖原LICENSE；其中`sax`为BlueOak-1.0.0，不把它改标MIT。

沿项目Node最低22.12和锁定24.13.0：openid-client为ESM，CommonJS的require(esm)要求Node22.12及以上；不能在更早Node仅凭TypeScript转译通过声称支持。独占真实IdP的协议验证、真实页面、数据库迁移和生产启用分别核收，离线XML/token不构成登录验收。
