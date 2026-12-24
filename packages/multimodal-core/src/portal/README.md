# 公共官网与内容后台

MM04 使用一份内容库及不可变版本，服务于公共官网、本人客户入口、运营后台和内容草稿工具。应用总装配、权限登记、迁移序号和原事务参加者由宿主统一接入。本目录不创建新的执行器、消息账、任务 Runtime 或 HTTP 客户端。

## 后台办理范围

公共内容维护岗位直接进入内容列表与草稿。兼具企业展示权限时沿公共内容入口办理，企业展示专岗按当前有效任职进入本企业。每次读取和写入继续由原官网服务核对当前范围与岗位。

[内容列表](../../admin/portal/index.tsx)按会话有效岗位进入企业展示与服务，平台保留公共信息和审核入口。企业稿修订沿原归属，由[官网服务](runtime.ts)复核租户、成员、企业状态和岗位。平台运营、入驻审核与监管读取权限不能用于代企业起草。后台评论及举报在已授权范围按原内容、原因检索，筛选先于总数和分页，不扩展官网公开检索。

[办理详情](../../admin/portal/records.tsx)按申请阶段、签署、责任方及未结事项筛选动作。历史版本仅展示原快照，实施汇总只在当前版本读取。写入仍由[合作服务](cooperation.ts)核对原版本、操作号和办理资格。

## 调用链

- [index.ts](index.ts) → [service.ts](service.ts) / [runtime.ts](runtime.ts)：原 Auth / Guard / ALS 主体、当前受众、企业成员及原操作防重。
- [content.ts](content.ts)：分类、草稿、提交审核、批准／退回、独立发布、撤回、归档；导出 `saveContentDraft`，保存不会发布。
- [scheduled-publishing/module.ts](scheduled-publishing/module.ts) → [原定时发布参加者](scheduled-publishing/README.md)：预约只固定已审核版与本人持久委托；到时在同Native调用根已有 `content.decideIn`，不新建调度器或内容服务。
- [public.ts](public.ts)：公开／本人受众投影、筛选排序、详情、媒体和目标重新核权；读取 MM03 实际发布的班期版本。
- [community.ts](community.ts)：本人阅读、兴趣、评论／回复／举报及审核。
- [cooperation.ts](cooperation.ts)：原申请补件、面谈、协议、任务／培训、反馈及进展汇总。
- [postgres.ts](postgres.ts) → [正式迁移](../../migrations/001-postgres-baseline.sql)：原 Native PostgreSQL 事务内追加版本及当前指针；收据写唯一 `multimodal_operations.portal_result`。迁移只由原数据管理入口执行。
- [http-contracts.ts](http-contracts.ts) 提供浏览器与宿主共用的请求、响应和权限声明，根 HTTP 及后台使用同一份 schema。
- [http.ts](http.ts) 复用静态声明并提供原业务处理器，由原 Nest/Guard/OpenAPI 注册，公开读取继续进入宿主已绑定站点的原事务。
- [后台贡献](../../admin/portal/index.tsx) → 公共 CorePage/CoreList/useCoreForm/RecordDetailLayout 和原操作恢复；[客户适配](client.ts) → [官网贡献](../../../../apps/multimodal-web/src/portal/index.ts) → 原 CustomerWebsite / ClientSessionPort / ClientAccessPort。

## 发布和读取约束

编辑与发布指针分开，待审修订保留原发布版本和原联系方式。不同编辑人审核后，另行发布才更新发布指针。未来计划保留审核稿，通过原定时参加者确认；到时才按当前发布权限、准确审核快照、文件／受众及有效期执行原发布动作，不提前生成发布版或事件。原 `effectiveContent` 继续只选取不晚于当前时间的最近发布版本，到期不会回退到更旧版本。撤回设置发布下界，后续再发布前不会重新暴露撤回前正文。归档冻结当前已生效版本。

定时参加者当前复用原每日合同的有限单次窗口，整分钟时刻不取整；秒／毫秒精度尚无正式 `once` 能力，明确拒绝。原公共 `skip` 补跑只接受最近60秒发生点，不继承周期报告168小时政策。取消只停原规则并保留审核稿，已经实际发布须走撤回；已派发unknown只查固定发布号。根未安装同一 `PortalSources.scheduledPublishing` 围栏时不能确认／执行预约，该围栏同时约束人工换号发布。原实际发布收据与当前内容状态分别回读，不将改版或取消当作未知执行已回滚。

公开列表先按租户、受众、企业可经营状态、分类、有效期及撤回状态过滤，再计数分页；详情、分享、下载和媒体访问都重新核对同一当前版本。后台原版本只从获权历史入口读取。公共投影不带账号、审核备注、许可证据、客户名单、文件标识和原目标地址。正文使用公共安全富文本节点；任意 HTML 按文本处理，正文中的链接需改为单独核准目标。

热门窗口为过去 7／30 天，统计值为窗口内去重的**真实登录客户读者数**；每日同一读者只保存一行及该日最近阅读时间，窗口统计再 `COUNT DISTINCT`，不同日不会叠加为多个读者。匿名访客没有可信身份接点时不计数。热门同分按发布时间和稳定 ID 排序。兴趣仅依据本人明确选择的分类；关闭后服务返回公共排序，不依靠设备缓存。

评论提交即待审，作者可查自己的状态，公众只见已批准评论。二级回复归入原讨论，父评论撤回后其回复不公开。文章失效同时阻止公开评论、回复、举报和阅读计数。合作申请保存机会原版本，在机会撤回后仍可继续原申请责任；签署凭证与草案分开，协议未签不建立实施任务，任一方仅更新本方任务。合作受理不授企业、账号、承运或金融权益。

## 宿主装配接点

1. 根 `MultimodalRepository` 加入 `portal: PortalRepository`，根 Access 从原权限观察投影 `portalPermissions`，根 Permission 加入 [PORTAL_PERMISSIONS](contracts.ts)。在现有 `createPostgresMultimodalExecution` 的 tenant lock / Native tx 内实例化 `PostgresPortalRepository`，复用真实企业回读和审计回调。禁止另开事务。
2. 原操作表新增 `portal_result`，根原收据联合、解码、HTTP/OpenAPI和 `assertReceipt` 分派识别 `domain: "portal"`。不能根据同名 `records` 字段把它当订单。事件只暂存本次事务，`saveReceipt` 后经既有 `flushCommunications` 确认原收据并提交；审计、版本、收据、事件一起成功或回滚。
3. 原后台页面数组加入 `portalPages()`。根路由详情 `/operations/:operationId` 需能回读 PortalReceipt，页面继续使用原公共原操作 Hook，unknown 只查原号。
4. 正式包出口为 `./client-portal` → `dist/portal/client.js` / `.d.ts`，`./portal-contracts` → `dist/portal/contracts.js` / `.d.ts`。官网只导入这两个出口，不以跨包源码深导入或临时 paths 补齐。客户总贡献合并 `portalClientRoutes(createPortalClientPort(http))`。
5. 公共 HTTP 与普通 client HTTP 分开装配：`MULTIMODAL_PORTAL_HTTP` 为原身份接口；`MULTIMODAL_PORTAL_PUBLIC_HTTP` / `createPortalPublicHandlers` 接宿主已核站点绑定的只读原事务 `PortalReadContext`，不从 URL/body 接 tenantId，不伪装 operator。独立 API 在开发或测试环境配置单站租户后，经[官网控制器](../../../../apps/multimodal-api/src/website-content.ts)读取公开内容、分类、评论、核准目标和班期。评论同时受当前文章和评论所对应发布版本的受众约束。撤回后重新发布时，从新的发布版本开始展示讨论。正式环境的公开受众与媒体流仍待宿主接入。
6. 官网只读内容组件 `MultimodalPublicPortal` 接现有公共 Shell/Router/主题区域和 `PortalPublicHost`：提供公共 HTTP、固定 HTTPS `siteOrigin`、登记导航/分享/下载/媒体路径、公共二维码渲染及进入真实客户区的入口。下载按钮和二维码使用同一个精确 `{id,revision}` 的本源绝对地址。没有核准目标时不显示有效下载或外链。二维码能力未注入时不得以空图宣称可扫码。
7. 所有公开正文、文件、目标响应采用 `no-store`；媒体定义 `MULTIMODAL_PORTAL_MEDIA_HTTP` 的结果只供原文件流适配，`internalFilePath` 不得序列化为公共 JSON、302到私有地址或缓存为持久下载地址。客户媒体沿 `MULTIMODAL_PORTAL_CLIENT_MEDIA_HTTP` / `createPortalClientMediaHandler` 进入原 client Guard 和当前本人受众；不能借公开流提供私有内容。真实文件ACL负责版本绑定、许可、原用户与对象可见性。页面恢复前台清除旧展示再读取。

匿名门户SDK使用正式出口 `@rental-os/multimodal-core/portal-public-contracts` 的[七对输入／输出合同](public-handler-contracts.ts)，与原领域schema及HTTP响应同源。版本字段为原数值版本，HTTP数字串先沿原portalHttpQuery归一；该出口不提供authorize/read、身份或事务。分页、媒体和班期等上限沿原领域，分类／评论全集及未定文本只使用SDK已有传输围栏；超界拒绝完整结果，不截断或补零。`PORTAL_PUBLIC_HANDLER_CONTRACT_GAPS`保留原总数、集合分页、时间／目标来源和整份JSON预算缺口，原SDK的boundedPublicJson仍须执行。合同可登记不证明匿名站点、授权、限流、媒体流或实际页面已接通。

## 外部业务窄口与消费者

| 接点 | 消费方及约束 |
| --- | --- |
| `PortalSources.files.assertIn/readIn` | 原文件 ACL；有附件的草稿、公开发布和合作材料都核原文件与版本。缺接点拒绝有文件写入；读取保留正文并显示不可用。 |
| `PortalSources.targets.assertIn/readIn` | 原核准外链／应用商店目标权威。只能核准静态目标，不能拼入当前 token、客户或订单字段。页面不接任意 URL。 |
| `PortalSources.customers.currentIn` / `audiences.assertIn` | 原客户成员关系，分别核当前读者及编辑的受众名单。没有当前关系不返回定向客户正文。 |
| `PortalSources.prices.readIn` | MM16 真实公开报价规则当前引用；未接或无有效公布价显示询价，不生成金额或价格规则。 |
| `PortalSources.events.appendIn` | MM20 内容发布、修订、撤回、合作更新；`currentAudienceIn` 提供当前类别、发布版本和受众，投递前必须针对每位接收人再核。 |
| `PortalSources.scheduledPublishing.assertPublishIn` | 根安装与原动作参加者同一份 `publishGuard`；按原规则／派发限制人工换号，不赋予发布权限。原Core自动化动作、持久委托、规则读权及原事件flush仍由根提供。 |
| 分类订阅 | 现 MM20 [publishing](../communications/publishing/index.ts) 的 `message-news-subscription`，本模块只提供入口，不建订阅表或消息收据。 |
| MM03 班期 → MM07 | 当前 `publishedVersion`，只取真实 published / public 班期；申请导航固定 `transport-booking-request` 并携准确 `{id,version}`，余量和预订规则全由 MM07。 |
| T22 | 调用 `saveContentDraft(principal, SaveContentDraft)`，返回原 PortalReceipt；此方法不审核、不发布。MM23 当前 `ContentDraftInput` 的 `category/source/audience` 与此合同不同，必须由有权来源适配提供真实 categoryId、受众、来源/许可和有效期，不能填默认许可、猜客户名单或把 support_reply 伪造成公告。返回 `FinanceDraftReference` 须从原收据及持久草稿读取。 |

## 集成时仍需解决的业务边界

- 根 [官网消息参加者](../portal-communications.ts) 将内容和合作事件送入原 MM20 队列，在原收据保存后核准确版本；内容收件来自原分类订阅，合作收件来自原申请人及实际办理人，投递和读取逐人重核当前权限。不得再把只支持内容的 `createPortalPublishingConsumer` 接到全部事件上。定时参加者已提供静态贡献和原号恢复；根唯一动作登记、真实发布者Core委托、当前Portal Native／规则权威、围栏、HTTP和实际调度仍须统一安装，原未来事件拒绝保留。未安装时保留审核稿或到时发布，不提前投递。
- 已有 MM20 客服 `CommunicationSource` 只允许 order/service，service 指原服务委托，不是官网目录文章；当前无正式客户客服页面和目录 `{id,revision}` 关联合同。需要扩展原客服接点后提供咨询按钮，不把目录文章 ID 当服务委托 ID，不建另一工单账。
- MM05 服务目录入口携原内容版本与实际提供企业。原需求保存 `serviceContent` 来源和 `targetEnterpriseId`，地址选择及原保存回执延续同一选择。保存与提交经原发布服务复核当前可见版本，写入期间锁定发布指针、分类及提供企业。客户从原需求明确提交后生成该企业的询价，报价与客户接受沿原业务分别办理。周期需求继续从原需求建立模板并按批复核。
- MM03 当前班期没有当地时区、实际离到、完整挂靠/经停及动态剩余配额字段，现页面仅展示已有事实并明示缺失；本模块没有补造这些数据或复制其修订/运力规则。
- MM20 当前客户订阅合同只有新闻分类和周期报告；Q07～09 的具体班次／运行日订阅尚无正式接点。公开班期已给准确原版本和 MM07 申请入口，班次订阅、变更前后值及历史比较须接 MM03 原版本与 MM20 原消息来源，不能用新闻分类订阅冒充。
- 公共文件上传控件／合作材料下载依赖原文件ACL/客户端文件选择接点；当前表单只接真实已上传文件标识及版本，不上传本地文件、不返回私有原始链接。真实扫码、文件流、公共站点和各端完整实页仍需宿主联调。
- 原 `ClientItem` 当前只有文字、状态及登记导航；本人内容贡献已消费同源正文、受众与业务动作，但客户区媒体、文件选择及目标按钮还需要公共客户端呈现接点，不能在本目录自行扩写 Shell 或另造客户端合同。

## 验证入口

只使用原 `scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform`。领域入口为本目录 `index.ts` 与 `client.ts`；后台入口为 `admin/portal/index.tsx` 加公共 `vite-env.d.ts` / `assets.d.ts`；官网入口为 `apps/multimodal-web/src/portal/index.ts`，需上述正式包出口。按各自原 tsconfig 检查，禁止落盘到 shared client/dist。

这类检查只证明源码类型/合同成立，不证明数据库 SQL、真实原事务/Guard、MM20投递、文件ACL、公共站点或网页操作验收。正式 SQL 已登记在清单中，实际迁移、服务启动和浏览器验收仍须按当前环境授权办理。

## 官网渠道

[渠道服务](channel.ts) 在同一租户的原官网版本表保存唯一渠道，使用平台运营全范围、官网读权和对应的维护或发布权限。后台的 /portal/website-channel 负责读，draft、publish、withdraw 分别保存、发布、撤回。保存不改变已发布指针。版本冲突重新读取，响应未知沿原操作号核收据。

[独立宿主](../../../../apps/multimodal-api/src/assembly.ts) 与[组合宿主](../../../../apps/crm-api/src/multimodal-core.ts) 共用[当前控制器](../nest.ts)的 `GET /api/cores/multimodal/public/portal/website-channel`。服务端与官网使用相同的 `MULTIMODAL_WEB_TENANT_CODE`，单宿主单站点，服务端缺绑定时不读取。租户状态、授权、部署、绑定及版本检查在[原事务](../platform-host.ts)内进行，公共限流按站点及来源计数。该入口不授予访客递件权限。

宿主在同一事务中调用 `TenantAppearanceProfileService.getBranding`。公开响应仅合并租户品牌名称、标志、浏览器图标、品牌色和官网已发布内容。名称及图标优先沿用租户，品牌色优先采用官网发布值。无发布或撤回时使用租户品牌和默认内容。继承值与草稿分开返回，不写入历史版本。租户图片限 `/branding/` 或 `/api/client/v1/public/website-assets/<当前租户代码>/<资源编号>`，后者须由当前站点提供对应公开资源服务。备用值仅来自已发布版本。后台登录配置与个人外观不投影到官网。
