# 公共后台

`@rental-os/platform-admin` 承载原 React/UIArc 后台的真实公共呈现。业务 Core 用 `/core` 声明页面与操作，使用 `/ui` 的表单、列表和反馈。宿主提供已经验证的身份、唯一 HTTP 客户端和查询缓存。公共包不导入 Rental 页面、权限模型、业务 API 或 AI 执行器。

退出使用同一请求客户端的 `revokeSession(originalRefreshToken)`，独立于本地退出时中止的业务请求。调用者立即清空本地会话并等待原撤销 Promise；同一客户端正在刷新时先等待原刷新，迟到的后继凭证只用于撤销，不覆盖新身份。刷新失应答保留错误，不把原凭证撤销成功说成后继会话已确认失效。[请求与撤销](src/runtime/browser-http.ts) · [公共会话](src/runtime/browser-session.ts)

## 阅读路线

租户共享工作入口为 `/work`，提供静态 Core 工作来源、受权实时搜索以及本成员常用/最近页面；原 Core 首页可以通过 `initialPage` 保持。接入规则和两个真实来源见 [我的工作与受权搜索](src/core/README.md#我的工作与受权搜索)。平台只读原业务投影并导航，不新增业务执行或跨 Core 数据授权。

宿主登记 `automationPage` 后，已验证且具原自动化管理权限的租户成员可从“通知与审批”打开原平台本人通知，不依赖任何 Core。入口点击时再次核当前会话代次、快照、权限与组件寿命；关闭装配、离页或失权后的旧回调不会导航。实际内容与执行详情仍沿原自动化 inbox 和管理权威，不能把这条管理通知入口当作普通成员权限或通用通知账。

开发宿主更换公共应用实例时先调用旧应用的 `dispose()` 释放 Router 监听，再用同一 React root 渲染；会话由宿主单独持有。上下文读取或刷新遇到网络/5xx 时进入未验证重试态，不把暂时不可用当作撤销；只有原身份运输明确拒绝刷新或用户退出才清理凭据。

| 入口 | 职责与直接消费者 |
| --- | --- |
| [公共应用工厂](src/application.tsx)、[组合参数](src/application-context.ts) | `/application` 为零Core及工单宿主提供同一登录/设置/受保护路由，宿主只传品牌、唯一会话和已登记页面 |
| [Core授权目录](src/CoreAccessPage.tsx)、[可见性口径](src/application-access.ts) | SaaS选择真实租户和已登记Core；租户选择真实成员和服务端可分配Core，复用同一授权面板与原操作核对 |
| [Core包管理](src/features/core-packages/README.md) | `/core-packages` 提供同一 SaaS 页面与请求，发现、版本、固定发行及 pending 候选共用原会话和查询缓存 |
| [公共订阅](src/features/subscription/README.md) | 六条原路由、版本对比、申请与办理、目录与年费、无金额到期浮窗，复用同一宿主会话和请求 |
| [商业运营页面](src/features/commerce/index.ts)、[正式经营合同与办理说明](../platform-server/src/modules/commerce/README.md) | `/commerce` 显式选装自助开通、租户套餐/用量/原账单与经营者目录/核款/退款；沿原会话和权限，不替换旧年费合同 |
| [公共第三方服务](src/features/integrations/README.md) | 原目录、配置抽屉和测试反馈；零Core与工单宿主共用同一路由、权限、请求及双语文案 |
| [公共租户/人员/角色](src/features/access/PublicManagementPages.tsx)、[权限编辑器](src/features/access/PermissionMatrix.tsx) | SaaS租户创建/资料/状态与本租户人员角色管理；共用原目录、保存、草稿与权限组件，旧Rental入口转接 |
| [公共平台管理](src/features/platform-settings/README.md) | 原组织、安全、平台参数/运维、演示预约和官方日历，保持原字段、列表、弹层与双语文案；公共应用和原后台消费同一实现 |
| [公共字典与编号](src/features/platform-tools/README.md) | 原两个页签、列表与表单、首组字典创建和取号结果，原后台与公共应用共用请求及词条 |
| [公共邀请、寄件与客服](src/features/messaging/README.md)、[成员入口](src/features/access/PublicMemberInvitations.tsx) | `/messaging` 提供原页面和请求工厂；公共应用登记匿名邀请、对应租户登录及受保护邮件目录，基础角色/组织和原操作键保持 |
| [正式出口](src/index.ts)、[壳组合](src/PlatformShell.tsx) | Provider、完整侧栏、面包屑/页名、通知、休息和面板，导航由获权 Core 页面声明生成 |
| [运行时端口](src/runtime/index.ts)、[查询边界](src/runtime/session-queries.ts) | 宿主提供当前服务端会话、请求、订阅及代次；切身份先中止旧请求再清缓存，不推断业务回滚 |
| [公共浏览器会话](src/runtime/browser-session.ts)、[HTTP](src/runtime/browser-http.ts)、[登录/改密](src/session-pages.tsx) | 独立公共Web宿主使用同一认证执行者；请求绑定发出时的会话与凭据，旧401在同一主体已刷新后只沿当前凭据重读一次，切身份或取消即停止。原Rental只适配原存储、空间与刷新收据 |
| [页面接入手册](src/core/README.md)、[Core 出口](src/core/index.ts)、[路由](src/core/CoreRoutes.tsx)、[页面](src/core/CorePage.tsx) | 路由、主按钮、真实就绪/范围、表单/列表和原结果管理；服务端继续复核授权 |
| [UI 出口](src/components/ui/index.ts)、[主题](src/app/theme.tsx)、[语言](src/app/locale.tsx) | 单一 Context 与原组件适配，提供卡片事实、原图标及列表宽度；Core 可提供字典；只读自身登记的词条，未知文案保留原文，原后台保留完整业务字典 |
| [原生卡片控件](src/native-ui.ts) | `/native-ui` 提供原 UIArc Button / Checkbox、HoverCard / HoverCardProfile、BarChart 及头像样式，保留原变体、命中区域和动效；一般业务 Form / Button 使用 `/ui` |
| [外壳](src/components/BusinessShell.tsx)、[页头插槽](src/components/workspace/WorkspaceHeader.tsx) | 原几何与动效、单个活动路由、表单原生提交关联及卸载清理 |
| [详情与事实布局](src/components/RecordDetailLayout.tsx)、[看板](src/components/kanban-board/KanbanBoard.tsx) | `/ui` 供给原记录布局/内容栈、事实/可选展开、QueryState/内容切换、列表控件和受控看板，Core提供业务事实和回调 |
| [构建适配](config/vite.ts)、[样式](src/styles.css) | 同源 UIArc 别名、动效偏好、按钮图标与严格看板适配；环境/代理由宿主管理 |
| [原后台适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/admin/src/app/adminRuntime.ts) | 原 authStore/request/queryClient 消费端口，旧源码入口窄转接同一公共实现 |

## 宿主与业务贡献

| 消费者 | 职责与依赖入口 |
| --- | --- |
| [零 Core](../../apps/platform-admin/README.md) | 以公共浏览器会话和空页面注册表组装公共应用，保留公共管理、设置与个人入口 |
| [Rental](../../apps/rental-admin/README.md)、[Rental＋工单](../../apps/example-multi-core-admin/README.md)、[Rental＋CRM](../../apps/crm-admin/README.md) | 本仓宿主登记所选页面，共用 [Rental 浏览器装配](../rental-core/admin/browser/README.md)，由已验证会话提供经营范围、原深链接和业务通知。业务菜单及空间按当前 Core 隔离，显式协同贡献沿原权限登记 |
| [工单](../../apps/example-tickets-admin/README.md) | 公共浏览器会话加 [工单页面贡献](../example-tickets-core/admin/index.tsx)，页面与操作使用所属 Core 的绑定、就绪和访问状态 |
| [原管理后台](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/admin/src/app/App.tsx)、[原路由](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/admin/src/app/AppRouter.tsx) | 保留原会话、路由和业务组合，逐项转接公共组件和 Rental 页面。原 AI 工作台与平台模型配置消费 [AI 呈现包](../ai-native-admin/README.md)，Operator/Copilot 的业务接点由 Rental 宿主提供 |

业务页面从本仓 [Rental 后台导读](../rental-core/admin/README.md)与 [CRM Core](../crm-core/README.md)进入。Rental 统一登记订单、工单、能力、地点、商品资产、商业、治理、会员、工作台与报表、渠道、开业、支付对账十二组页面。各组导读给出业务数据、操作和权限来源。页面贡献使用公共 UI、宿主请求与查询缓存，服务端按身份、经营范围及业务权限裁定。

Rental 的[租户网站](../../apps/tenant-website/README.md)、[企业门户](../../apps/enterprise-portal/README.md)、[客户小程序](../../apps/miniprogram/README.md)和[员工小程序](../../apps/staff-miniprogram/README.md)均在本仓 `apps/` 装配。可复用页面、会话和业务客户端分别进入 [网站 UI](../rental-core/clients/website-ui/README.md)、[网站请求](../rental-core/clients/website/README.md)、[企业门户页面](../rental-core/clients/enterprise-portal/README.md)、[企业请求](../rental-core/clients/enterprise/README.md)、[客户原生贡献](../rental-core/clients/miniprogram/README.md)及[员工原生贡献](../rental-core/clients/staff/README.md)。Web 宿主提供构建、站点入口与会话运输，原生宿主负责原页面、设备运输及存储。服务端对应 [Rental HTTP 入口](../../apps/rental-api/README.md)。

[独立 Zelo 官网](https://github.com/JinPen-G/Zelo-website)维护公开介绍和演示预约，预约提交到[公共演示申请入口](../platform-server/src/modules/demo-requests/public-demo-request.controller.ts)。登录演示使用本包的定稿副本，不安装或加载官网工程。租户商城的商品、预约和订单页面在 Rental 独立宿主。第三方组件和保留适配从 [UIArc](../ui-arc/README.md) 及本页的来源说明追溯。

## 登录、外观与原页面呈现

侧栏底部显示 `Zelo v<底座版本>`。构建适配读取本仓根 `package.json.version`；正式源码导出将同一版本写入公共后台包的 `zeloPlatformVersion`，独立 Core 宿主使用该来源值。进入获权 Core 页面时同时显示该 Core 的名称和版本，SaaS／租户 Core 选择器也带版本，均读取当前授权目录的原 `core.version`。切换 Core 或退出原授权范围会同步更新显示。侧栏折叠时显示底座版本，展开后可查看完整名称及当前 Core 版本。

拆分沿用原管理后台的呈现。侧栏的分组、顺序、简称、图标、搜索与收展保持原样；租户业务项由当前 Core 和成员授权过滤，SaaS 增加 Core 管理。页头的面包屑、时钟、通知、休息及页面操作使用原同行结构，正文继续复用原组件。由可信宿主提供的 `PlatformShellProps.layout` 可接回原 Agent/Copilot 的导航与内容插槽，接口授权仍由所属服务端核验。

面板收展始终由公共外壳提供。宿主未提供业务工作区时，打开面板只显示准确空态；无 Core 也可使用收展按钮，不因此开放 Agent 任务。已提供的 Core 工作区和原 Agent/Copilot 插槽继续使用同一外壳。

默认公共面板的正文使用同一 `workspace-main-panel` 容器，继承底座的背景、边界、圆角和窄屏规则；Core 页面只贡献正文，不另造外壳。账号菜单提供“个人中心”和“外观与音效”。个人中心沿原本人资料读写接口汇集账号安全、外观音效，以及宿主选装 `enterpriseAccountPage` 后的“登录方式”；本人绑定不放入业务菜单，也不要求租户配置管理权限。资料编辑仍受原未保存提醒与保存状态约束。管理员的 `federationSettingsPage` 使用“账号权限 → 登录设置”，与本人绑定分别核权。个人主题、浏览器动效和音效不要求租户管理权限；租户共用圆角仅在当前基础成员具备原 `system:integration:manage` 权限时显示并读取／保存。

公共平台页面继续使用原路由和权限。宿主显式提供 `platformAiPage` 时，原平台 AI 配置页进入同一 SaaS 菜单及 Router；[组合工厂](../ai-native-admin/src/public-platform-application.tsx)复用宿主唯一 `AdminRuntime`，页面选择不启用模型或业务工具。Rental 的原公共页面领域文案由 [Core 文案贡献](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/public-page-content.ts)提供。

所选 Core 的 SaaS 管理页通过 `saasPages` 提供原路径、标题、权限和组件，经过同一 SaaS 身份守卫；这类管理页不借用租户 Core 分配或经营空间。工厂返回的 `App.navigation` 只定位真实 Router 中已登记且当前公共权限允许的页面，供原助手受控跳转；未登记、撤权或 Core 页面不会借此获得公共权限。[导航实现](src/application-navigation.tsx)

通用经营页面由宿主向 `createPlatformAdminApplication` 显式传 `commerce: { tenantPage, operatorPage, onboardingPage }`，三个页面均从 `@rental-os/platform-admin/commerce` 导入。公共 Web 已选择该贡献；其它宿主未选择时没有新增菜单或开通路由。租户的 `/platform/commerce` 使用原订阅读/管理权限，经营者的 `/platform/commerce-operator` 使用 SaaS 租户管理身份；账单详情仍在同一 Router，切换身份会中止原请求并丢弃旧页面结果。匿名 `/onboarding` 不附带已有登录凭据，自助开关关闭时仍可查询原申请。登录页的开通链接只定位这个明确装配的入口。

商业写操作单次提交，不随认证刷新重发。账单、付款和退款的原操作键按当前用户/租户保存在浏览器；结果不明时保留定位，先读取原结果。匿名开通分别保管原恢复凭证与邮件验证凭证，密码只用于本次提交；浏览器丢失恢复凭证不会降低服务端证明要求。页面回跳、刷新、菜单可见或付款页打开均不证明到账。金额按 API 返回的 USD 分精确展示；用量缺来源保持待核，不显示为零。配置凭据不回显，省略保留原版本内容，明确停用才清除新版本中的能力。

自助开通的恢复记录使用同一浏览器锁串行写入和清理。完成或明确未创建的响应只处理相同操作键与恢复凭证；旧标签页的迟到响应不能清除或覆盖另一申请。完成提交前再次核对原引用和未决标记，网络／提交未知继续只读原结果，缺少浏览器锁时不另建或重派申请。

验证邮件在同一标签页或新页面打开均沿原验证入口，片段凭证转入本标签页后从地址移除，不自动提交验证或开通。设置密码直接使用带强度提示的原表单控件，校验与确认仍由同一表单负责，不另保存密码。

[登录页](src/features/auth/LoginPage.tsx)保留原双栏演示、租户专属网址、验证码与第三方预览、语言主题切换及原密码表单。可选 `loginDisplay` 只提供公开品牌和显式开发快捷入口，登录继续调用宿主唯一会话；`initialPage` 与 `onboardingPage` 只能在当前获权登记页面里选择。主面板没有额外 Core 状态抽屉。

[外观与音效](src/features/appearance/AppearancePage.tsx)复用原主题、账户色、租户圆角、动效与音效四组设置，保留乐观修订和账户/租户/浏览器各自归属；旧后台通过可选配置面板和会话回调消费同一页。原首次改密由[同源组件](src/features/auth/PasswordChangeGate.tsx)呈现。

四个独立 Web 宿主将公共 Vite 接点的 `publicDir` 用作品牌和登录演示素材目录。默认名称与资源由 [branding](src/app/branding.ts) 单一维护，采用 Zelo 黑白纯矢量定稿；[来源与摘要](public/brand/zelo-source.json)登记全部九枚原稿。登录组合标保留24px高度，侧栏裸标保留24px，按站内主题选择原黑白文件；favicon 独立随浏览器明暗适配。租户名称、专属登录及自有图片仍优先，失败回退各自处理。原后台保持已登记公共目录中的同字节兼容副本。源码导出包含公共包 `public` 目录，不依赖仓库外部设计文件。类型和离线断言通过后仍需用同一固定发行在实际浏览器核对布局及交互。

## 宿主接入

普通宿主从 `/runtime` 创建一次 `createBrowserAdminSession`，将它与品牌、可选页面注册表传给 `/application` 的 `createPlatformAdminApplication` 即可挂载。零Core省略 `pages`；增加Core只改宿主组合与Core自身贡献。实际最小组合见[零Core App](../../apps/platform-admin/src/App.tsx)和[工单入口](../../apps/example-tickets-admin/src/main.tsx)。公共应用创建唯一 Data Router，并将同一注册表用于菜单、直接路由和面包屑。

无可用菜单时首页使用[导航状态提示](src/coreNavigationMessage.ts)，只有 `coreNavigationEntries(pages, context, locale)` 生成可访问侧栏入口时才提示选择 Core。当前 Core 已授权而宿主未装配其页面时提示部署管理员处理，已有登记页但没有可导航入口时提示核对页面入口与权限。租户未开通、成员未分配、部署准入不可用和 SaaS 管理提示继续分别呈现，中文与英文使用同一判断。

Core 的界面词条通过可选 `messages` 传给同一应用工厂，沿原语言 Context 与公共词条合并。多个 Core 由宿主按受控顺序合并资源。Rental 组合从 `@rental-os/rental-core/admin/messages` 导入 `rentalAdminMessages`；[实际资源](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/messages.ts)保留原词条及六模块合并顺序，Core 作者可以用相同接点提供自己的词条。[组合参数](src/application-context.ts)

有业务容器的宿主再提供 `getCoreContainer(coreId, pageId)`，返回当前已验证范围的 `{ type, id }`；租户范围页面可返回 `undefined`。路由每次读取当前值，变化后替换旧页面及主动作，同一个 Router 不捕获首次装配的容器。所需范围和配置就绪仍由所属 Core 的服务端贡献裁定。

已有深链接通过 `coreRouteAliases` 指向同一已登记页面，保留路由参数、查询、锚点与状态，随后仍经过原 Core 准入。`getCorePageIcon` 供给原页面图标。公共 `platformAdminVite` 对旧目录及 Rental assistant 的 Copilot 归档统一隔离 `data-admin-content`，归档 CSS 正文和动效保持原样。[路由接点](src/core/CoreRoutes.tsx) · [样式边界](config/copilotArchiveStyles.ts)

需要经营空间选择、业务通知或详情的宿主，可向 `/application` 提供 `Shell` 组件。它接收 `PlatformShellProps` 并包装同一 `PlatformShell`，传递公共菜单、页面、退出和正文。`contextSwitcher` 供给当前已验证业务上下文的控件，`notifications` 与 `notificationDetails` 供给真实通知和详情。原空间切换仍提交服务端响应并推进同一会话的请求与缓存代次。[组合参数](src/application-context.ts) · [公共壳及插槽](src/PlatformShell.tsx)

桌面或其他宿主的无 DOM 桥接可通过 `RouterBridge` 挂在同一 Router 中，覆盖登录与受保护路由。`clientAuthorizationPage` 接原客户端授权内容和固定租户权限守卫。`App.navigation.useSections()` 与 `useMenuAccess()` 返回当前已过滤的公共/Core 菜单，宿主用 `useNavigationPresentation` 沿同一业务术语重排呈现，页面准入继续读取当前权限和 Core 范围。[应用入口](src/application.tsx) · [同源菜单呈现](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/browser-navigation-presentation.tsx) · [桌面宿主示范](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/desktop-browser.tsx)

通知文案从 `/notifications` 使用 `useNotificationText`。有正式待办来源的 Core 可在已登记的消息中心使用 `OriginalTaskAttentionInbox`，与 Agent 工作台共用原事项读取和复核，打开任务不修改消息已读或审批状态。结果声音从 `/sound` 使用 `captureSoundScope` 和 `emitSoundEvent`，沿用宿主唯一 UI Provider 的已验证身份范围、原偏好和跨标签去重。[通知出口](src/notifications.ts) · [声音出口](src/sound.ts)

通知铃铛由 [HeaderNotifications](src/features/notifications/HeaderNotifications.tsx) 消费宿主的消息、读状态更新、刷新和详情投影。Rental 组合经 [业务通知适配](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/browser-notifications/README.md) 读取原待办与事件，并按当前身份重新建立范围。休息计时与播放器由 [RestProvider](src/features/rest/RestProvider.tsx) 按当前租户会话挂载。声音由 [交互监听](src/features/sound/GlobalInteractionSounds.tsx) 和 [结果事件服务](src/features/sound/soundService.ts) 使用本机偏好与同一身份范围。验证入口见[原休息播放器行为](../../tests/admin-rest-player.test.cjs)和[原声音行为](../../tests/admin-sound.test.cjs)。

宿主采用服务端返回的新业务范围后，同步调用 `session.invalidateBusinessScope()`。它中止旧请求、递增会话代次、清除同一查询缓存并通知页面，保留公共登录身份和凭据。已有宿主自行供给 `AdminRuntime` 时，在原切换提交点执行等价的取消、代次、缓存及订阅通知；不要创建第二套缓存。[组合参数](src/application-context.ts) · [范围与路由](src/core/CoreRoutes.tsx) · [公共会话](src/runtime/browser-session.ts)

该应用同时登记 `/invite` 和 `/login/:tenantCode`。公开邀请客户端复用会话创建时的公开 API 基址 `session.apiBaseURL`，与认证请求、租户头和刷新凭据隔离；租户编码只用于表单预填。人员邀请默认提交空业务范围，已有 Rental 宿主从 `/messaging` 提供原经营空间插槽；具体业务授权仍由所属 Core 在原事务裁定。寄件和客服目录按当前集成权限进入，邮件配置目标沿正式公共集成路由。

公共应用在 `/platform/core-packages` 登记 Core 包管理页面和菜单，要求已验证的 SaaS 身份及 `system:tenant:manage` 或 `*`。原后台通过 `/core-packages` 消费同一页面，并传入原品牌解析结果。公共语言 Provider 合并同源包管理词条，页面继续使用宿主唯一 AdminRuntime 和 QueryClient。[页面与操作状态](src/features/core-packages/README.md)

浏览器路径常量及投影类型来自 `platform-core-host` 的三个正式协议子出口。公共、Rental、工单、双 Core 和原 Web 宿主均在 dev、build、lint 前构建 `@rental-os/platform-core-host`，随后按原入口运行。实际 API 对应公共包管理装配，缺实际部署证据或原包材料显示 `unavailable`。[公共 API 接入](../../apps/platform-api/README.md)

已有完整宿主可按下面端口逐层接入。

1. 用 `platformAdminVite()` 的 `plugins`、`postcss`、`alias` 合并宿主 Vite 配置，再按原顺序接 Tailwind 与 React 插件。仅宿主加载环境配置。
2. 入口加载 `@rental-os/platform-admin/styles`。单一 `AdminUiProvider` 提供主题、语言、UI 与同一查询缓存。
3. `AdminRuntimeProvider` 提供 `AdminRuntime`。快照必须稳定，只有原服务端响应可以置 `sessionVerified`。
4. 受控组合调用正式 Core 页面注册函数，将同一注册表传给 `PlatformShell.pages` 和 `createCoreRouteElements`。公共菜单由宿主按原权限提供。
5. 页面通过 `CorePage` 的操作声明复用原主按钮，通过 `useCoreRequest` 消费本 Core 路径和会话/页面围栏。实际例子及 Agent 模板见[五步接入手册](../core-contracts/README.md#五步快速接入)。

CorePage 的 `title`、`summary` 可显示当前受权对象；`actions` 可声明图标、危险程度、等待状态和等待文案，公共按钮继续等待真实Promise并复验当前操作。`RecordDetailLayout` 接收事实、返回回调及可选Core页头，`RecordDetailStack`提供原内容间距。`KanbanBoard`只映射已经获权的数据和业务回调，宿主调用一次 `platformAdminVite()` 即带入保留看板的严格构建适配。实际接入见[Rental养护工单](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/work-orders/README.md)和[工作台与经营报表](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/operations/README.md)。

多分区配置页从 `/shell` 复用 `SettingsGroups` 和 `WorkspacePageActions`，由当前页声明配置分组及主操作；内容、保存请求和权限由 Core 提供。治理类页面直接使用 `/ui` 的原导航、日历、通知、安全及团队图标出口，复用同一主题与几何。[外壳出口](src/shell.ts) · [UI 出口](src/components/ui/index.ts)

`CoreAdminPageAction.slot` 省略时进入顶部主操作栏；返回声明 `slot: "navigation"`，刷新等辅助动作声明 `slot: "tools"`。它们共用当前权限、等待状态和卸载保护。页签传入 `CorePage.view`；要把工具放在同一内容行，设置 `toolsPlacement="view"`，无需自行调整页头 CSS。[页面适配](src/core/CorePage.tsx)

使用 `RecordDetailLayout.header` 自定义页头时，第二个参数提供 `actions`、`navigation`、`tools` 三个插槽；原单参数回调仍收到主动作和返回的组合。类型 `RecordDetailHeaderSlots` 从 `/ui` 导出。[详情布局](src/components/RecordDetailLayout.tsx)

需要沿用原详情分组类时，从 `@rental-os/platform-admin/record-detail.module.css` 默认导入原 CSS 模块。该正式出口直接供给 `RecordDetailLayout` 使用的同一文件，会员详情可复用 `disclosure`、`sectionTitle` 和 `stack`。[详情样式](src/components/RecordDetailLayout.module.css) · [包出口](package.json)

面包屑、休息/通知、当前页面主操作和面板收展共用首行，常规首行52px，4px视觉内距计入其中；可选时间在下方独立20px行，`null` / `false` 不留空行。窄屏由公共壳安排操作换行和收展入口，整个页头按内容增高。Core 只声明自己的 `actions`，公共壳负责按钮样式和位置。已有自定义宿主用 `BusinessShell.headerPanelControl` 提供末尾面板入口，`headerActions` 的旧时钟自动移到独立时间行，其余操作保持。[公共壳](src/components/BusinessShell.tsx) · [面板入口](src/components/workspace/WorkspacePanel.tsx)

浏览器标签随当前路由更新，加载和错误期间使用登记页名；业务页附当前受权 Core 名称，共享 Agent 附 `Agent`，公共设置不继承上次选择的 Core。演示名称仅出现在演示入口。`PageHeading` 自动供给实际页名，没有该页头的页面从 `/shell` 使用 `usePageDocumentTitle(title, brandName)`；保留但未激活的页面与退出页面不能覆盖新标题。不自行长期写入 `document.title`。[标题生命周期](src/components/workspace/WorkspaceDocumentTitle.tsx)

需要保留原操作的单次提交语义时，使用 `runtime.request<T>(path, { method: "post", data: command, retryAuthentication: false })`。这会禁止401后刷新并重发该请求；普通请求仍沿原规则最多刷新一次。结果不明时调用该Core的原查询或收据接口，不换操作键重发。[请求合同](src/runtime/index.ts) · [唯一执行者](src/runtime/browser-http.ts)

`/forms` 同时提供 `readSettingsReference`、`retainSettingsReference`、`clearSettingsReference` 和对应类型，供页面保留非敏感原操作引用。沿用既有导出名和错误标识；键由业务按当前身份与对象限定，损坏或不可写的存储会阻止新操作，不把本地引用作为权限。[操作引用实现](src/operation-reference.ts)

设置分区从 `/forms` 使用 `SettingsWorkspace`、`SettingsGroups`、`revealSettingsValidation` 和 `SettingsSection` 类型。卡片事实、列表宽度、原图标与 `ListPreflightError` 从 `/ui` 使用。聚合出口再导出同一组件、常量和错误类，隐藏表单校验、预览退出及列表写入前的错误识别沿原实现。[设置分区](src/components/settings/SettingsWorkspace.tsx) · [表单出口](src/forms.ts) · [UI 出口](src/components/ui/index.ts)

订单和经营展示从 `/ui` 使用原动作图标、`ADMIN_TABLE_COLUMN_WIDTH`、`ADMIN_INSIGHT_METRICS`、`AnimatedCountText` 与 `PageEnter`。页面加载复用 `/shell` 的 `LoadingState`。这些入口供给同一常量、数值展示、路由入场和像素网格组件，业务页面保留原参数及动作位置。[UI 出口](src/components/ui/index.ts) · [加载出口](src/shell.ts) · [原路由入场](src/components/workspace/PageEnter.tsx)

已呈现动作的定位标识是 `data-core-page`（当前 `page.key`）与 `data-core-action`（声明的 `action.id`）。深链接必须先映射为本页已登记动作，再用两个值一起查找当前入口；只滚动或聚焦，执行继续等待用户操作。禁用按钮有可聚焦容器，原因沿原Tooltip展示，撤权后不会留下动作入口。[页头动作适配](src/core/CorePage.tsx)

无 Core 时传空注册表，壳保留侧栏、面包屑/页名、铃铛、面板及联系管理员的提示。休息入口向已验证租户会话开放，SaaS 账号隐藏该入口。未装配通知时显示“尚未接入通知来源”，不冒充已成功读取且消息为零；宿主可通过 `ShellNotifications.available: false` 显式停用来源，旧宿主省略时保持原读取行为。不开放通用 Agent。通知内容/详情和可选面板通过宿主端口提供。公共包本身不拥有登录凭据、API 代理或可用权限。

## 来源与验证

原 UIArc 源码仍在 [ui-arc](../ui-arc/README.md)，保留来源与许可。侧栏许可及来源随[实际源码](src/components/animate-sidebar/LICENSE.md)移动；[路由动效来源](src/components/workspace/sources.json)、[休息组件来源](src/features/rest/archive/SOURCE.md)及[看板来源/原hash](src/components/kanban-board/SOURCE.md)保留。

`npm run lint -w @rental-os/platform-admin` 检查源码类型，宿主负责 Vite 产物。只读组件来源核验为 `node scripts/audit-admin-components.cjs --json`。这些命令不证明浏览器、真实 HTTP、数据库保存或独立安装通过。

真实零Core消费者见[公共Web宿主](../../apps/platform-admin/README.md)。新宿主使用 `/forms` 的草稿同步/离页保护及 `/motion` 的启动入口、`usePrefersReducedMotion` 与原 `motionTokens`，同一偏好驱动保留组件。既有 `/source/` 转接路径在 [包配置](package.json) 中逐项映射实际文件及扩展名，TypeScript与Vite均消费同一出口；它们只承担原后台兼容。新业务页面使用正式 `/core`、`/ui` 等出口，统一能力查询不重复列出这些兼容路径。

原消息中心的 CSS 转接也由包配置明确登记，读取同一[通知样式](src/features/notifications/notifications.css)。新宿主仍从 `/styles` 加载公共样式，不复制旧宿主样式或依赖未登记的子路径。

公共应用按当前身份显示“租户 Core 授权”或“成员 Core 分配”。前者只由 SaaS 管理员读取当前部署目录并为租户开通/停用；后者从服务端 `assignable` 选择本租户已获权 Core，不要求管理者先分配给自己。地址参数只定位真实目录对象，缺失对象不挂载命令。提交中的路由/对象切换被阻止，未知结果保留原核对编号；分配与业务角色各自管理，界面可见性不代替服务端权限。

人员、角色和 SaaS 租户沿原列表、行内操作及侧窗维护，旧 `/settings/users/:id` 等地址定位同一目录中的编辑器。租户行操作补“Core 授权”，只把当前真实 `tenantId` 带到 `/platform/core-access?target=<租户ID>` 预选目录；开通仍由授权页重读并单独确认。租户成员 Core 分配保留原 `/settings/member-cores` 受权入口。一次性密码仅在原结果弹窗显示。[管理路由](src/features/access/PublicManagementPages.tsx) · [原账号列表与侧窗](src/features/access/PublicOperationsAccountPage.tsx) · [原租户列表与弹层](src/features/access/PublicTenantManagementPage.tsx) · [授权目录](src/CoreAccessPage.tsx)

资料保存的按钮与回车共用一次请求，结果未确认保留草稿，重新打开前先重读目录。目录显示账号停用、租户冻结/停用及原授权记录，新开通需先恢复账号状态；unknown 按原对象、Core、账号和 `operationId` 核对收据。成员入口消费服务端 `canManageMembers`，候选仍取 `assignable` 或已注册目录。租户、人员和角色目录页的保存、口令重置、角色删除及 Core 开通/分配/绑定显式关闭401刷新重发。其他请求默认允许401后刷新并重发一次，网络和业务错误沿原失败处理。无 Core 时公共资料与角色页照常使用。[面板与原结果](src/core/CoreAccessPanel.tsx) · [单次命令客户端](src/core/management-client.ts)

SaaS“租户管理”读取公共租户目录；创建还须有 `system:tenant:bootstrap` 权限。无 Core 时保留原租户名称、编码及管理员资料表单；所选 Rental 通过 `PublicManagementCoreAdapter` 补回原品类/版本/币种、可选首履约点和经营空间管理，仍由同一原 bootstrap 事务创建。编辑弹窗只修改原租户名称，不清除既有后台简称。状态弹窗保留原目标状态、必填原因及会话撤销说明，恢复租户保留原 Core 授权和成员分配。

[本人资料、账户外观与租户设置](src/SettingsPage.tsx)共用草稿同步和原保存 Promise，其中租户外观携带原 `expectedRevision`。保存显式禁止401后刷新重发；失败保留草稿，重新读取原设置核对后再保存。本人资料的空电话明确清除，人员资料沿原账号表单提交电话字段，处理规则由原管理服务裁定。

“人员管理”和“角色权限”复用公共目录/保存接口；角色权限从实际已登记目录选择，默认新角色为本人数据范围，不采用Rental经营空间默认值。固定管理员角色只读，人员资料保留原角色/组织/管理员字段；一次性创建口令只在当前页显示，不进入缓存或存储。保存与回车共用同一Promise，失败先重读核对，后台刷新保留草稿。权限搜索/对照组件和草稿模型通过 `/access` 正式导出，数据和保存由宿主提供。

公共管理按基础租户成员的完整租户范围识别明确权限或 `*`，当前 Core 的权限不能替代它。新增/编辑成员读取角色选项时，人员管理权和角色管理权任一满足即可；创建、修改及删除角色继续要求角色管理权，提交和返回前由服务端复验。

“工作能力管理”沿 `/settings/agent-capabilities` 纳入公共账号权限分类。企业管理员从原 Core 目录选择准确版本模板，分配原人员／角色，只在模板允许范围内收紧工具、模型策略、数据范围、资源和审批。保存携带原修订和单次编号，未核定结果只查原操作；旧模板不可编辑时仍保留停用路径。[页面、接入与恢复边界](src/features/agent-capabilities/README.md)

共享 Agent 的“我的任务／待我处理／最近任务”通过应用选项 `agentTaskSources` 消费原任务读口；[来源合同](src/features/workbench/agent-task-sources.ts)只提供摘要和原会话定位，没有创建、批准或执行端口。来源须绑定实际登记的静态任务页及当前 Core／空间，旧响应不能进入新身份。共享列表沿原页面权限、当前 Core 准入及原读口的主体／范围／对象校验，不额外要求新业务 `scope.readiness` 或新建能力目录成功；原读口自身的限制继续生效。任务列表使用原状态、创建时间、编号／场景搜索和每来源稳定游标；可再选择当前获权来源与已登记的准确原场景，原场景通过服务端 sceneCode 条件在分页前过滤。筛选变化立即废止旧页与打开回调，从第一页重读；所选来源暂不可用时保留选择并提示重试，不自动扩大到全部来源。单场景工单来源在原读取成功并核对正式响应后，对其他合法场景返回空匹配；读取失败仍保持失败，不把跨来源场景筛选报成非法输入。来源失败独立显示并可单独重读，失败时隐藏该来源旧行，不显示为成功空列表。最近任务也支持获权来源及准确原场景筛选，筛选后仍按最后打开时间排序，只重读该来源已保存的合法定位；切换筛选会立即取消旧打开操作，迟到读取不能恢复旧行。最近最多保存20个本机任务定位，名称和状态重新读取，业务页面访问与演示不进入任务历史。[共享集合](src/features/workbench/AgentTaskCollection.tsx)按当前来源加载[原任务读取页](src/features/workbench/AgentTasks.tsx)，零来源宿主保留可用工作台并准确显示未接入。

[工作范围候选](src/features/workbench/agent-task-collection-scope.ts)合并获权业务菜单与当前视图可读的原任务来源，只有原读页而没有菜单的 Core 也可进入候选。集合仍按实际选中的 Core 过滤；选项只定位，不增加页面或任务权限。

原读口支持 `searchSceneCodes` 时，来源可声明 `registeredSceneSearch: true`。列表和最近任务将已登记的场景名称及翻译匹配为准确场景码，与原编号及场景码搜索一并交原读口过滤，早于分页和当前任务投影。游标绑定这次搜索的全部条件。Rental 和工单来源使用此接点；参与读取仍沿原关系与字段权限。没有声明支持的来源沿用原编号／场景码搜索。原目标正文、提示词和文件不进入列表搜索。

来源可为明确登记的场景提供 `taskLabels`，用同一可见 Task 的编号、修订和场景版本重读短名称。我的任务、待我处理、最近打开和首页交付沿用同一读取规则。名称仅在本次任务和原字段授权均有效时显示；期限到了或失去读取权就撤下。名称到期但任务仍可读，或名称暂时不可读时，可单独重试；明确拒绝时仅显示仍获权的原场景和编号。名称不保存到最近记录或浏览历史，也不进入搜索；只获元数据的关系来源不取得原目标正文。

共享任务集合也监听当前成员的 Core 目录。某个 Core 的读权或准入版本变化时，即使页面还没刷新，也拒绝该来源的迟到结果和打开操作；恢复读权后用新读取重建该来源，其他 Core 的任务不受影响。目录准入未知时，只对当前成员已有登记页读取权限的来源提示重试；未知状态不发原任务请求。宿主容器读取失败则保留该来源的独立重试入口。

点击任务先读取服务端原 Task→会话→admission 关联。只有宿主实际装配共享聊天，且原轮次匹配当前获权能力及准确版本时，才进入该原会话；否则打开原已登记任务页的 `taskId` 查询。独立原读页会在导航前再次核权。历史轮次不能被同一对话的最新轮次替代，引用和最近定位都不授予新执行。原业务待办的“查看全部”继续进入 `/work?view=tasks`，Agent 任务与业务待办分别使用原来源。

原任务来源可通过页面的 `originalReadPage` 指向同 Core 的独立 `purpose: original_read` 页面。共享集合与导航使用 `canReadAgentTaskSource`／`visibleAgentTaskSources(..., chosen, cores.canReadPage)`；暂停新业务仅允许已声明的原读页，`unknown` 不放行，普通页面和创建仍使用原 `canAccess`。会话代次（包括宿主空间切换）、成员、当前页面、显式范围及页签活跃状态变化时废止旧读取和在途打开。单个 Core 的授权或来源绑定变化时，只清理受影响来源的查询和游标；其他来源的已核结果与集合筛选保留。恢复授权会重新读取该来源。翻页和应用筛选会重新读取对应的页面；旧页应答不能恢复其操作。打开任务遭拒后撤下该来源旧行，仅用撤权后重新核对的源结果恢复列表。

当前目录明确某个来源不可读，或已挂载来源被移除时，集合清除该来源保存的游标，取消其旧绑定。授权随后恢复会建立新读取；其他来源保留当前页。初次加载目录不作为失权，不提前清除本次返回条目的有效分页。

原目录暂时读取失败同样撤下所有未能重新核权的旧结果和在途打开，但保留尚未到期的分页展示位置。重试取得当前目录后，只有来源登记、授权修订、实际容器与 getter 都一致时才以新的绑定恢复该来源页面；原读口仍重新核对游标和对象权限。明确拒绝、来源移除、授权修订或容器变化清除对应锚点；getter 本身失败继续锁存并要求该来源显式重试。恢复不会复活旧查询或旧导航回调，也不会把失败目录解释为租户范围。

“我的任务”“待我处理”“最近任务”将已应用的筛选保留在同一浏览历史条目；前两者还按各来源保存有时限的分页位置。前进或后退回到该条目时，只在同一浏览器文档、会话代次、租户、成员及所选 Core 范围下恢复筛选。恢复页还须匹配原登记页面、来源和实际业务容器，并通过原读口重新核对。一个游标过期或失效，只让对应来源回到第一页。浏览记录不保存任务正文、审批或读取结果；新文档不重用旧游标。外层工作范围选择可使用[同一历史接点](src/features/workbench/agent-task-collection-location.ts)的 `useAgentTaskCollectionCoreSelection(view)`，保持下拉选项与返回后的实际范围一致。

“我的任务”内的全部／最近视图可复用 `useAgentTaskCollectionViewLink(chosen)`，把返回的 `to` 和 `state` 一起交给原路由。两个视图分别保留已选 Core、来源、筛选和有效分页；切换后创建新的读取器。展示状态只随同成员和会话代次的本次浏览记录流转，换文档或身份不恢复，目标 Core 与容器仍须由当前目录和原读口核对。调用方须消费此接点，单独跳转 URL 不恢复另一视图的筛选。

首页的 Core 选择和各任务列表分属各自的浏览历史条目。首页任务区的入口沿当前成员把选中的 Core 带到新列表，返回首页恢复它当时的选择；选择已失权时提示范围不可用。记录仅保存展示选择，切换成员或会话代次时不继承，目标页仍从当前获权目录挂载原读取。

“我的任务”“最近任务”和“最近交付”的“打开原任务”可沿原 Task 查找已装配的会话。只提供原记录的来源声明 `originalRecordOnly: true` 并登记独立原读页，直接重读同一 Task。会话定位暂时读取失败、无法核验或发生版本冲突时，已登记独立原读页的来源也可重读唯一原任务。只有当前成员、空间、页面权限以及任务和场景均复核通过，才打开原记录。明确拒绝、会话失效、限流、有效会话回执指向另一任务或场景，或者未核到可信原记录时不回退。原记录页继续独立核对实际详情和各项材料权限。

原会话回执有效但没有当前可消费的会话时，也先按准确 Task 重读原摘要，再提供独立原记录定位。已取得会话目的地后，当前能力在打开前失效，则本次定位失效，需要重新核对；旧回调不会直接改开尚未复权的原记录。任务打开被原读口明确拒绝与入口暂时无法核实分别显示，重读同一来源后才恢复列表。

“我的任务”和“最近任务”的摘要从请求开始最多保留 30 秒。原读口给出更短期限时，记录和续页按各自期限显示。到期撤下对应记录，当前页面仍可读时只重读该来源；其他来源继续显示。同一任务仍有另一条当前获权来源时，可从该来源显示。暂不能复核的项目不计为有效空结果；过期行不能打开或用于续页。重新挂载的任务、待办和交付视图不复用上次打开的读取结果。浏览器只持久保存原来的最近定位，不保留授权期限或摘要。

来源提供原事项变更信号时，“我的任务”、首页“正在推进”和“最近任务”会立即撤下该来源旧行及在途打开操作。“我的任务”带当前筛选重读对应来源的当前页，游标到期或被原读口判为失效时回到该来源首页；“最近任务”仍按原本机定位和最后打开时间核对。重查失败只显示该来源的读取错误，其他来源继续工作。信号不包含状态、正文或授权，所有摘要仍由当次原读口重新核对。

工作台的原任务集合、精确事项页和等待保存的最近访问在会话失去验证或页面可见性变化时废止旧读取。即使同一成员很快恢复验证，旧读取也不会回填或被记录为新访问；新页面仍须核原 Task 与来源权限。此整组失效与单一来源范围读取失败分开，后者只影响该来源并保留明确重试。

首页“正在推进”通过原读口筛选未结束任务，包含排队、运行、等待和取消待核；详情仍以原任务和事项为准。“最近打开”按来源核对本机已保存的有限定位（每来源最多 20 个），先复权再合并、去重并按最后打开时间显示最多 3 条，不因较新的定位已撤权漏掉较早仍可读的任务。各来源单独过期、重试，打开前沿同一原读口复核。本地定位记录损坏时不拿它查任务；下一次已核权的真实打开才为该成员、空间和来源重新记录。[首页任务区域](src/features/workbench/AgentTaskCollection.tsx)

明确打开原详情后，Rental 和工单原读页用 `useOriginalTaskReadExpiry` 限制本次材料的可见时间。到期撤下正文和已打开的原收据，并取消这次详情请求；重读仍走同一 Task 和当前原权限。这个浏览器期限只是显示上限，不能授予读取权或证明服务端已撤权。

本人任务游标绑定当前成员、租户或工作空间、权限和数据范围及原筛选。使用旧游标时也要核对原页末任务的归属和当前读取权限；锚点不可读时从第一页重新查。浏览器给每页保留发出该游标时核对的期限；上一页、下一页和重读均不能使用过期游标。“我的任务”和“待我处理”收到原读口明确的续页失效响应时立即废止该来源的旧分页请求，保留筛选并从第一页重读；其他来源停留在自己的页，临时网络失败可重试仍有效的页。服务端在逐条复权后重读同一页及续页依据；列表内容或排序已变化时要求重新查询。关系分页只移除同一主体下已确认缺少关系、已撤权或已失效的任务，并在原扫描限额内继续查找；返回的任务及续页依据还须核对原摘要版本。有关联时间线的详情只展示与当前摘要同版本的内容。身份变化、无法核实的拒绝、来源故障或超出核对限额不当作空列表。

来源的 `relations` 只声明实际服务端覆盖，未声明保持本人发起。分配、参与和组织监督须接独立受信服务端关系读口，不从 owner 列表、管理员身份或历史审批记录推断。组织监督来源必须单独登记，不能与本人关系混合；它不会进入“我的任务”或其首页摘要。独立关系来源可固定自己的 `relation` 查询，仍共用原 Task 摘要合同、当前对象权限及交付复权；“需要跟进”状态不是审批资格，最近定位不是当前读取授权。

来源如能由原读口明确识别未装配，可以通过 `isNotConfigured` 在任务列表、最近任务、待处理和首页交付展示未接入提示。明确拒绝时撤下原内容并显示不可读；暂时故障可单独重试。超时、限流和服务端故障不凭响应中残留的领域错误码判为撤权，重试仍须走当前原授权。该分类不影响读取准入；普通 404 不代表未装配，目录未知也不代表已获准。其他仍获权来源独立展示。

任务集合区分未登记来源、当前成员没有可读来源和部署准入暂无法确认。目录状态无法确认时可重试，当前仍可读的其他来源继续显示。已接入的任务读取遇到网络错误，显示对应来源的失败及重试入口，暂时无法读取不计为有效空结果。任务来源的宿主容器还须匹配当前已授权 Core 的登记范围；缺少容器只在该 Core 明确支持租户范围时有效。读取范围失败或返回无效范围时，立即废止该来源的原绑定；同次页面访问中，即使整个目录恢复，也须显式重试该来源。重试只解除当前这次失败，并建立新绑定，旧响应和旧按钮不会因此恢复。正常切换到另一个有效范围会自动重新读取，从第一页开始；即使范围快速切回，先前的响应和续页依据仍作废。首页待办也标明只覆盖提供原事项的来源。

浏览器前进、后退或可见性变化都会废止任务集合和原事项页的旧读取。地址已切换、旧组件仍在退出时，迟到的读取也不能打开详情或写入最近访问。任务集合在地址相同但浏览记录已经切换时也会废止旧读取。本集合自己更新本条记录的筛选或分页时，其他来源可以继续原读取；仍属于本次访问的各来源分页更新合并到同一条浏览记录，一个游标失效不会恢复另一个已经删除的游标。同一有效浏览记录可恢复筛选及未到期的原分页定位，重新核对后才显示结果。

“待我处理”使用来源可选提供的 `AiTaskAttentionSource`。完整列表可选择当前获权来源。已接入 `readFilteredAttention` 的来源使用原 Task 查询，在分页前按编号／登记场景名称、准确场景、状态和创建时间筛选。选项变化立即废止旧事项及导航，从各自第一页重读。旧来源仍可使用无筛选列表；有筛选时列明未覆盖的来源。来源须从原读口核对当前有效的补充请求、待确认方案、未定结果或接管请求，只交付原任务及事项定位。同一任务的多项原事项可在首页、待我处理和消息中心展开，每项显示原编号和已确认的截止时间；有登记精确原读页时可直接打开该项。集合仍沿原任务游标分页。首页、待我处理和消息中心在打开前重读同一原事项组。已登记独立原读页的来源可直达单个事项；[只读目的页](src/core/OriginalTaskAttentionRoute.tsx)按当前成员、租户、空间、来源及原任务／事项修订重新核对，只展示仍有效的原事项。待办列表及详情从读取开始最多显示 30 秒，并分别遵守已确认的原摘要读策略期限和事项自身的期限。事项绝对截止时间按服务端核对时间换算为本地单调期限；没有服务端核对时间时不展示该到期事项。续页按应用筛选后的完整原 Task 候选页核定，不能从显示的事项行推算。到期只撤下对应记录或续页；过期游标重新读取时回到第一页。精确原事项页在仍显示同一事项时，到读取期限或事项期限会先撤下旧内容，再沿同一精确 Task／事项定位只读复核；确认已处理、缺失或版本变化后停止该跟随，不自动打开替代事项。到期、已处理或版本变化仍可回原任务记录，暂时失败可重试。

获权成员可另行打开登记的原任务中心；办理跳转前重读同一事项。选择单个事项时核对同一 Task 和所选事项，同任务的其他事项暂不可读时仍可打开已复核的一项；打开事项组则复核整组。来源可用 `taskAttentionManagementQuery` 为登记的办理页面提供一个原事项定位参数，也可用 `taskAttentionRecordQuery` 在独立原读页定位同一事项。原事项页的只读入口无需等待当前待办读取完成；选择它或返回任务记录会取消尚未完成的办理跳转。待办已处理、失效或暂不可读时，仍可打开已登记的同一事项只读定位。没有任何有效事项定位时，只提供单独的原任务记录入口。目的页独立核对当前成员、范围、原对象和修订，打开页面不批准或继续执行。未登记独立原读页的来源沿原任务导航。运行器建议转人工不代表存在接管请求。对于原提案与 Task 状态处于不同生命周期的来源，可显式声明 `approvalWhileRunning`，但须由原提案读口证明批准仍待处理；不得为匹配通用列表改写原 Task 状态。[工作台待处理入口](src/features/workbench/AgentTaskAttention.tsx)

首页预览每个来源最多核对三页原候选，显示最多三个仍有效的任务组。候选页没有当前待办但仍有有效原游标时，会继续核对下一页；未读尽原来源时提示从“待我处理”继续。后页暂时失败只保留已在本轮独立核对且仍有效的前页；失权、范围变化、无效续页和限流不会沿用此前已读内容。原“待我处理”和消息中心仍按各自游标逐页读取，首页不保存或改写它们的历史位置。

“最近任务”按各来源重读当前获权摘要并合并排序。同一 Core、同一经营容器内的同一原任务只显示最近一次打开；不同容器的同号任务分别保留，按当前筛选最多显示20个。遇到原批量读口拒绝、返回资源不可用或报告原 Task 修订冲突时，按同一筛选逐条核对本机定位。对可读记录再次合并复核；若其中一条再次失权或换版，则只交付最后核对后仍获权的记录。逐条核对中的明确权限拒绝显示为该来源的不可读定位，暂时失败或无法核实则保留重试；两者都不沿用旧行，不因最初的批量拒绝判定整个来源失权，也不显示为已确认空列表。会话失效、限流或响应契约不符时停止该来源的本轮读取。真实打开写入定位后，同标签和跨标签只刷新变动的来源；刷新撤下旧行和在途打开。浏览器只记录任务编号和打开时间；支持浏览器锁时按同一存储键合并跨标签写入，等待期间失效的打开操作不会补记。已存标准容器的本机定位可沿用。[最近任务](src/features/workbench/AgentTaskRecent.tsx)

独立“待我处理”和已接入的消息中心待办视图只绑定登记了原待办读取的来源。只提供历史摘要的来源不参与该视图的范围探测或重试。从已登记的消息中心打开原事项后，浏览器后退会恢复该消息中心已应用的筛选和仍有效的原分页位置，按当前权限重新读取；这份浏览状态与 Agent 页面及其他 Core 的消息中心分别保存。

消息中心切换“消息／任务待处理”时核对当前已验证成员、租户、会话代次、登记页面和浏览历史条目。隐藏、切页或核验中断后，旧切换回调不能恢复；同地址的较新筛选或分页替换也不能被旧回调覆盖。一次切换只发起一次导航，原消息已读、归档等状态仍由原通知 Provider 维护，不改变原事项的批准、回答或执行状态。任务待处理仍重新读取原 Task 与事项修订；不从普通消息的业务编号或本地演示记录推导真实任务授权。

支持 `subscribeAttentionChanges` 的来源可在原补充、批准、停止、恢复或读策略操作返回后，通知待办列表、首页、原事项页和消息中心重读。已发请求的响应丢失时，只要发起时的租户、经营空间和成员仍是当前范围，也可提示重读；信号不证明该操作已提交或失败。收到通知时废止该来源的旧查询和打开操作，保留筛选并重读当前页；原游标到期或被正式读口判为失效时，只从对应来源的第一页重新读取。精确事项仍核对同一 Task 和原事项修订。缺少通知或信号失败时沿原期限、焦点和手动重试复核。

从通知或业务链接进入登记的原任务页时，页面在原任务读取成功且请求仍有效后调用 `/core` 的 [useOriginalTaskReadRecorder](src/core/useOriginalTaskReadRecorder.ts)。它只为当前页面唯一配对的任务来源记录定位，沿同一租户、成员和空间存储键；相同任务的后台重读不刷新访问顺序。切换路由、页面代次、身份、来源或权限后，旧回调失效。范围 getter 失败、返回无效范围或范围切换也会推进读取代次；即使随后恢复到同一空间，等待保存的旧访问也不能复活，须由新一轮有效原读取重新记录。普通业务页面、演示、单纯选择任务及读取失败都不生成最近记录；存储不可用不阻止已获权详情显示。此接点不发任务请求，也不授予后续读取或执行权限。

从任务列表、最近、待办或交付进入时，入口只核对并打开目的页。“我的任务”中可能进入会话且另有获权原读页的记录，可在更多菜单选择“查看原任务记录”。直接打开原记录时按同一 Task 和场景版本重读摘要；没有可消费该场景的当前会话能力而有独立原读页时，“查看任务”也走这条读链。共享会话宿主可调用同一 `/core` 出口的 `useAgentConversationTaskReadRecorder(preset, sourceId)`：原会话、轮次与 Task 已由目的页读回并匹配时，交付原定位和当前读状态检查。若只取得跳转地址、原详情失败，或等待跨标签存储时切换了任务或失权，不更新最近打开时间。

业务页返回的[定位解析器](src/features/workbench/agent-task-sources.ts)在原来源识别到历史视图定位时，直接复核同一 Task 的原摘要读权。来源可把结果、收据或事项定位编码为登记原读页的查询参数；页面路径与 Task 编号仍由底座确定，筛选及分页只留在浏览状态。已识别但不合法的指定定位由来源保留拒绝标记，目的页显示提示，经用户选择才重读原任务。来源不能生成合法导航参数时，保留当前页并允许重试。会话定位故障不会挡住独立原读路径；目的页仍要核对所选结果或收据。没有历史视图定位时，只有宿主装配了共享会话消费者才尝试原会话，再按当前原读权选择合法落点。

业务页返回只接受从请求开始 30 秒内仍有效的核对结果。明确拒绝或来源确认未装配时沿宿主回获权工作台；普通 404、410 和无法核验的响应保留在业务页。任务或页面代次变化、请求超出核对期限后，连迟到的拒绝也不能触发回跳。重试仍读同一个原 Task。

按助手原场景读取时，来源由当前获权 Core 和来源 ID 共同确定。任务列表使用 `list({ sceneCode, ... })`，待办使用 `readFilteredAttention({ sceneCode, ... })`，支持按场景读取成果的来源提供 `deliveryNavigation.readScenePreview(sceneCode, signal, current)`。成果选择只使用该来源登记的场景，切换时取消旧读取和打开操作。场景必须在原候选分页前生效，返回结果逐条核对场景，缺该读口时不以全部成果替代指定场景。场景不是对话归属、参与关系或成果读取许可。

首页“最近交付”来自来源可选的 `AiTaskDeliverySource`。每个接入来源只抽取少量原候选，按现有读权核对方案、分析或原业务收据；显示核对时间与覆盖情况，保留原结果待核对状态。来源可选登记 `deliveryNavigation`，在同一次预读提供确切定位。点击时重读同一任务及原结果，通过后进入已登记的独立原读页；直接链接和业务返回也由目的页重新核对。没有确切定位时提供“打开原任务”。点开原成果遇到拒绝、临时失败、材料缺失或换版时，先撤下相关 Task 的显示并独立复核其原摘要。摘要仍完全一致时只撤下失败的成果，保留其余仍在期限内的材料；原读口确认该 Task 已不可见或版本已变时，只撤下该 Task。无法区分原 Task 与来源的读取问题时，废止该来源的旧预览。每个来源的预览从请求开始最多显示 30 秒；原事项变更信号、摘要或续页依据失效只撤下受影响来源的内容，并取消正在打开该来源成果的请求。首页不保存正文或收据字段。[最近交付](src/features/workbench/AgentTaskDeliveries.tsx)

来源可在同一已复核候选窗口内提供覆盖提示。原读口仍有续页，或同窗口内另有未展示的获权候选时，提示到“我的任务”继续查看；该提示不证明另有已交付成果，也不显示候选数量。即使 Task 已取消，原成果仍按其独立读取权限和证据决定是否展示。

独立原收据定位可随同一项已复核的业务收据提供原 `committedAt`。首页把它显示为业务提交时间，和本次核对时间分开。缺少原时间或无法核对时明确提示，不拿任务更新时间代替。该字段不写入路由或浏览历史。

新任务取得原受理回执后，由发起它的输入区同步会话、受理和任务定位，并替换当前地址记录；草稿沿同一原回执迁移。已经切换页面或身份的迟到回执不能改写当前地址，导航本身不再次创建或执行任务。

人员目录保留原“编辑授权”行操作、启停开关和重置密码确认框，当前账号不能在此停用；管理员账号仍由服务端复验权限。所选 Rental 在同一大侧窗中保留账号资料、基础角色及全部空间/地点授权，整体走原 `/platform/users/access` 单事务。普通角色的删除仍明确确认，固定/已分配角色由原服务端拒绝；权限矩阵的隐藏授权、草稿与键盘行为保持原实现。写入不自动重发，已确认结果不被后续目录刷新失败替换，临时密码只留当前弹窗。订阅接入见上方公共模块。

“组织管理”沿 `/settings/organizations` 显示原列表、筛选、编辑及状态控件；受权读取与全租户维护分别判定。“安全基线”沿原 `/platform/system` 提供登录限流、密码策略、脱敏和二次确认设置，保存要求当前 SaaS 身份及参数管理权限。原后台组织页签与安全页复用同一组件，六个请求通过宿主唯一客户端发送。个人改密仍使用“账号安全”。[路由、权限、草稿及接入](src/features/platform-settings/README.md)

“账号安全”让所有已验证账号用当前密码修改本人密码，复用 `/session-pages` 的同一表单和会话端口。首次强制改密仍使用完整面板，公共设置使用嵌入形式；确认输入只参与前端校验，HTTP只发送当前/新密码。草稿和提交中有离开保护，成功清空输入并由原会话轮换更新当前身份，失败保留输入。不在本地存储密码。

“第三方服务”沿原 `/tenant/integrations` 进入。公共应用与原Rental后台共用同一页面；租户平台管理员、明确集成权限或通配权限可见，SaaS账号沿原规则不进入租户配置页。目录、保存及连接测试使用宿主唯一请求入口，供应商可用性与历史配置由服务端裁定。集成双语在公共模块维护，Core无需再复制词条。[页面与请求](src/features/integrations/index.ts) · [公共文案](src/features/integrations/messages.ts)

记录事实和浮层退出可从正式 `/shell` 的 `RecordFacts`、`RecordFact` 及 `/ui` 的 `useModalDismissal` 使用。旧Rental路径已转接这些实际出口，Core作者无需导入兼容源码路径。

可选 `/collaboration` 页面提供显式对象关联、冲突/历史和各步原结果，通过应用工厂 `collaborationPage` 装配；零Core不强制提供行业目录。[接入与恢复边界](src/features/collaboration/README.md)

“平台工具”沿原 `/platform/tools` 使用 `/platform-tools` 的页面与 `usePlatformToolsTabs`；需要嵌入原页面时复用其页签和结果浮层。`/platform-tools/client` 提供五个原请求方法，消费宿主唯一 HTTP 客户端。字典与编号各自按原权限开放，SaaS 账号不进入租户工具。零 Core 缺省列表为空，可填写首个字典项建立第一组；编号保存省略页面没有编辑控件的当前流水，由服务在锁内保留最新值。取号成功与随后刷新失败分别反馈。[简单接入及表单行为](src/features/platform-tools/README.md)

### 登录后的 Agent 入口

强制改密、首次初始化和 SaaS 管理路由沿原入口办理。受保护的站内深链接在原登录请求发出前核对并记录，登录页只用该次已采纳的回执恢复一次，目标页面随后核权。会话中断留下的返回定位仅供原租户及原账号恢复。普通登录和联邦登录在当前页领取回执时共用此规则，跨外部身份提供方的页面跳转沿原联邦协议。`agentInitialPage` 继续按当前 Core 目录核验已登记页面，显式装配的 `agentPage` 沿公共工作中心权限和原页面的服务端检查。

共享 `agentWorkspace` 的默认落点取决于当前成员。如果宿主装配了 `agentWorkspaceChat`，且本人目录有仍获权的会话能力，默认进入 `/agent`。也可凭已获权来源的原任务摘要读取进入工作台，成功返回的空列表仍可进入。两类读取独立进行，任一取得有效入口即可进入，不等待另一目录；首页预读与共享任务列表均沿已登记页面权限、当前成员和空间以及原任务接口的校验，不用新业务就绪替代历史读权限。无可用会话或原任务读取依据时使用已获权的 `initialPage` 或 `/work`。检查与跳转沿当前会话代次，开发预设及演示只从显式入口打开。[应用路由](src/application.tsx)

直接打开 `/agent` 时，任务读取沿各自原来源继续。工作能力读取失败可重试，未接通、当前账号无可用配置及权限拒绝分别反馈，并提供业务工作台入口。会话失去验证时立即终止旧能力目录读取；即使会话代次未变、同一成员随后恢复验证，也须重新读取正式目录后才能使用。会话能力目录只提供目标准备依据，模型、批准和业务执行继续由原服务端裁定。`agentWorkspaceChat` 复用宿主聊天组件，通过当前身份内的受控草稿保留视图和业务页面往返输入。刷新前提醒，身份代次变化时清除，显式新建前确认丢弃。零 Core 底座保持独立。

新建与历史由共享左侧菜单负责，聊天组件隐藏重复标题栏和新建按钮。桌面端左侧导航栏（展开态）与右侧成果工作区均支持拖拽分隔条自由调整宽度及双击恢复默认宽度，收起态保持 56px 图标轨，窄屏沿公共抽屉/浮层呈现。成果工作区只通过外壳右上角的侧栏按钮开合；未接通原任务的空工作区默认收起，不占据内容宽度。未接通原任务来源时说明不可用，不伪造计划/成果/审批。实际执行宿主继续提供原结果组件与权限。模型菜单保留当前状态，未配置时不能发送或选择演示模型；真实模型选择仍须匹配服务端政策和运行快照。

固定工作能力默认由[本人目录](src/features/workbench/useAgentCapabilities.tsx)读取企业启用、明确分配并经过原业务权限过滤的模板。菜单和工作台使用同一目录，各 Core 独立读取，结果绑定当前会话、成员和 Core 授权修订。已停新、目录不可用、无权、已读取但没有配置以及准入待确认分别投影；未知准入可重试，已获权的其他 Core 和原任务读取不依赖该失败来源。静态预设只提供目标示例，不携带真实模板配置或对话场景。点击时再核当前登记页面及准确配置、场景和权限；配置写入成功或结果未知时清除旧目录并重读，不重发配置命令。

新任务先选择能力，各能力与原会话按准确模板版本保留独立未发送草稿。同名能力显示来源，同一能力多个版本额外显示版本；从当前能力开始新任务只清空当前草稿。原创建收据取得会话定位时，将这次新目标草稿移到同一原会话，历史选择不搬动另一份输入。拒绝、结果待核或停止接收回复时保留文字；原回复完成后只清空同一对话中未再编辑的提交文本。配置修订／模板摘要不是执行票据，服务端仍重新核验；填入目标示例本身不创建任务或调用模型。

实际消费者可从 `/application` 使用 `AgentWorkspaceNavigationPortal` 和 `AgentWorkspaceContentPortal`，将同一原会话状态的历史导航和任务材料呈现到共享侧栏与成果区，不在插槽另挂 Runtime 或认证。当前搜索和侧栏导航来自同一外壳；收起、窄屏及身份变化继续沿原组件。新旧会话切换先核原定位，旧响应不能回写新选择；模板摘要变化的原会话只读核对，不据此启动新轮次。[原 Rental 消费者](../rental-core/admin/assistant/ai-operator/AgentWorkbenchChat.tsx)保留成果、原步骤、审批和原用量／收据视图；步骤登记不等于完整目标计划，组织路由标签不等于真实模型选择已经完成。

`agentCapabilities`静态预设只在宿主同时显式选择`agentCapabilitySource: "preview"`与`agentDemo`时使用。所选双Core开发宿主用Vite DEV选择预览，正式构建改为本人目录；未配套接口时显示不可用，不拿开发预设冒充企业授权。未登记的Core不填造预设。真实Core运行时贡献、持久化对话与执行者仍须配套接入，不能用此目录替代业务闭环。

宿主可显式启用 `agentDemo`，通过 `/agent?demo=multimodal` 体验多式联运双通道动态交互演示：点击示例后，对话流逐段运行工具步骤与分析，右侧成果工作区同步自动展开并实时构建订单约束、路径比选与三段运单草稿页面，在刚性审核节点停顿等待人工确认（支持局部重规划或批准续跑生成模拟回执与核验结果）；全部只在当前身份内存运行，不接模型、任务写口或业务数据，也不进入真实历史。组合开发宿主仅在 Vite DEV 启用；默认安装不开启。它不证明真实 Runtime、模型选择或业务闭环通过。

租户侧栏只保留 Agent 和“业务管理”两个一级分区。上方 Agent 包含任务入口、固定能力和显式演示；下方使用统一的“业务管理”标题，Core 与公共功能都沿原可展开／收起的菜单组呈现。当前 Core 的全部业务组在前，业务协作、自动化、订阅管理、账号权限、服务管理等公共组在后，不再逐组平铺为独立分类标题，也不另设“系统管理”“Core 工作能力”或“平台底座”分区。各组功能与权限由原贡献定义，公共外壳不猜行业分组。行业适配可重排业务菜单；分出公共路由后，公共组名称与图标恢复原公共贡献，避免旧 Core 文案覆盖平台名称。左上角保留唯一原生企业身份切换器，负责切换业务 Core 与经营空间。菜单正常滚动，不使用贴底布局或大段空白；组间距沿共享 SidebarGroup 与菜单 token，不叠加正文列表默认 margin。展开和移动侧栏保留原组名点击收展，56px 折叠轨保留原生弹出菜单。业务／公共组键分别标识来源，公共页面选择沿原路由别名归一化。搜索匹配组名及原／展示／翻译后的功能名称；命中组名时保留其受权功能，整个菜单无结果时只显示一次空态。共享 Agent 工作台可用时不再重复显示“我的工作”组；共享工作台保留业务待办、业务搜索和常用与最近页面入口，原 `/work` 路由继续可达。外观音效归账号菜单与个人中心。无 Agent 或使用自定义 `agentPage` 的宿主保留“业务工作台”和原菜单组，SaaS 运营导航沿原入口。动态导航图标通过 AnimatedIcon 统一消费已固定来源的 Animate UI 原组件及减少动态偏好，不为空闲菜单循环播放。公共工作中心仍只提供已经装配的文本校验能力，任务记录与待处理视图不能代表其他 Core 的全量任务。
