# 公共后台

[业务与空间切换](src/components/animate-sidebar/BusinessSpaceSwitcher.tsx)只预览当前目录。切换空间由[公共外壳](src/PlatformShell.tsx)核对目标、未保存输入和正在办理的操作，确认后交原宿主。结果不明时仅可重新核对当前身份和空间或退出。重新核对不会再次提交切换。

[未发送的目标](src/features/workbench/WorkspaceGoals.tsx)仅在本标签页内存中保留。只有原切换成功、同一成员进入指定空间且会话代次符合预期时才暂存。返回相同业务和空间组合后，重新核对目录授权及岗位技能版本，不覆盖新输入。刷新、退出或身份变化会清除。表单、会话、附件和业务引用不随目标迁移。

[登录状态与页面恢复](src/components/PageRecovery.tsx)在身份未确认时只展示核验和登录入口。会话过期提示来自原认证客户端的失效事件。页面加载或渲染失败时可回首页或重新加载，不自动重发业务请求。[读取反馈](src/components/QueryState.tsx)区分断线、超时、限流和失权，仅临时刷新失败可保留同范围旧内容。

[首次改密](src/features/auth/PasswordChangeGate.tsx)和普通登录共用[品牌、语言与外观切换](src/features/auth/LoginHeader.tsx)。改密页仅使用已核身份的品牌信息，保留临时密码、强度和重复输入校验；不提供绕过改密进入后台的操作。

[列表排序](src/components/ui/data-table/DataTableSortList.tsx)和[列设置](src/components/ui/data-table/DataTableViewOptions.tsx)在确认后生效。固定列不参与换序，恢复默认值使用该表的初始可见列。服务端分页表通过 `remoteSort` 反映实际请求条件，窄屏可提供 `compactRow`，与完整表共享数据和翻页。

租户后台普通正文统一从上下文栏下方 16px 开始。通过公共 [PageStack](src/components/ui/PageStack.tsx) 组织区块，通过 [DataTableLabel](src/components/ui/data-table/DataTableLabel.tsx) 提供业务图标、色彩角色及可读名称。表格可用 initiallyHidden 声明初始收起的非关键列，用户可在显示列中恢复。侧栏默认 256px，收起 56px，主行 34px、子行 32px，行距 2px。不允许业务包覆盖外框、公共组件内部或主题。

登录后的企业后台优先使用成员明示保存的主色，未选择时使用当前已验证企业的主题色，最后回退平台默认值。侧栏选中标记、页签、操作和焦点使用同一主题。明暗底面及普通字色保持中性，状态和岗位图形各自表达含义。

企业或社交登录离站前，[返回定位](src/runtime/federation-return.ts)仅在当前页签保留受限的站内任务、待办和业务页面定位。发起和换票的流程标识、租户及已知原成员相符时才采用一次，最长六分钟。存储不可用、过期、定位不受支持或身份不符时使用默认入口。原页面仍须复核当前权限。切回本地密码保留本次登录意图，绑定账号不参与返回。

`@rental-os/platform-admin` 承载原 React/UIArc 后台的真实公共呈现。业务 Core 用 `/core` 声明页面与操作，使用 `/ui` 的表单、列表和反馈。宿主提供已经验证的身份、唯一 HTTP 客户端和查询缓存。公共包不导入 Rental 页面、权限模型、业务 API 或 AI 执行器。

所有 Core 都按[强制接入规范](../core-contracts/CORE_INTEGRATION_STANDARD.md)与[后台接入说明](src/core/README.md#ui-与-token-接入)开发。控件缺口先在底座补齐，业务只传入数据、位置和原动作。普通命令使用 [Button](src/components/ui/Button.tsx) 或动作槽；选项、日历、图层与拖动柄通过 `/ui` 的 [ContentAction](src/components/ui/ContentActions.tsx) 指明用途。禁止在业务侧通过类名、行内样式或内部选择器重新设定颜色与交互状态。

专业展示使用 [岗位工作台](src/components/agent-presentations/index.ts)（/agent-presentations）、[收件箱](src/components/inbox-triage/inbox-triage/InboxTriage.tsx)（/inbox-triage）、[分段图](src/components/split-bar/SplitBar.tsx)（/split-bar）、[会员卡](src/components/presentations/hologram.ts)（/holo-card）、[聚光网格](src/components/presentations/spotlight.ts)（/spotlight-grid）。组件与归档样式的正式出口以[包配置](package.json)为准。业务仍负责授权、数据装配和原收据读取。

[业务表格](src/components/ui/Table.tsx)的卡片和展开行共用原行标识。批量操作逐项保存当前结果，失败或结果未知时停止后续操作。宿主提供 `onRefresh` 时，用户可在完成回调刷新失败后单独重读表格。该入口只调用页面的读取器，逐项结果仍可下载。[批量结果和导入](src/components/ui/data-table/ListCapabilities.tsx)

批量确认列出每行是否符合条件，原预览未入选的项目不会因中途状态变化追加执行。CSV 导入显示本次文件、校验错误和逐行进度，未知项须按编号核对原记录。复制失败时仅显式允许手动选择的普通值会增加只读选框。

退出使用同一请求客户端的 `revokeSession(originalRefreshToken)`，独立于本地退出时中止的业务请求。调用者立即清空本地会话并等待原撤销 Promise；同一客户端正在刷新时先等待原刷新，迟到的后继凭证只用于撤销，不覆盖新身份。刷新失应答保留错误，不把原凭证撤销成功说成后继会话已确认失效。[请求与撤销](src/runtime/browser-http.ts) · [公共会话](src/runtime/browser-session.ts)

## 阅读路线

新宿主从[公共能力分工表](../core-contracts/README.md#platform-capabilities)和[岗位助手接入规范](#agent-contributions-v1)开始。需要在现有表单提问时，沿[业务页引用规范](#business-agent-v1)接入。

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
| [正式出口](src/index.ts)、[壳组合](src/PlatformShell.tsx) | Provider、完整侧栏、面包屑/页名、主题、通知和面板，导航由获权 Core 页面声明生成 |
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

登录、会话校验、常规工作台、导航权限和到期提醒随壳加载。管理、设置、消息等页面在路由命中且原有守卫放行后按需加载；失败可在正文重试。宿主可用 `/application` 的 `lazyAdminPage` 包装组件加载器，只复用模块，不复用会话数据。只做权限判断时，从 `@rental-os/platform-admin/access/permissions` 引用 `canManagePublicResource`，避免引入管理页；原 `/access` 出口仍保留。默认 Vite 构建只归并初始依赖，不覆盖宿主的自定义输入或输出。

公共后台按实际匹配的路由判断登录外观。登录入口、有效租户短地址及已登记的公开入驻页不沿用账号颜色；`/work` 和 `/agent` 等已登记的单段后台路径保留已验证账号的外观。普通导航只更新路由内容，颜色、明暗或圆角变化时才重新应用对应的全局样式。

租户侧栏把当前业务版本与 `Zelo v<底座版本>` 并列显示在账号上方。构建适配读取本仓根 `package.json.version`；正式源码导出将同一版本写入公共后台包的 `zeloPlatformVersion`，独立 Core 宿主使用该来源值。进入获权 Core 页面时同时显示该 Core 的名称和版本，SaaS／租户 Core 选择器也带版本，均读取当前授权目录的原 `core.version`。切换 Core 或退出原授权范围会同步更新显示。侧栏折叠时显示底座版本，展开后可查看完整名称及当前 Core 版本。

拆分沿用原管理后台的呈现。租户侧栏按当前任务和业务分组，保留图标和收展，不放通用菜单搜索框。租户业务项由当前 Core 和成员授权过滤，SaaS 增加 Core 管理。页头由宿主组织面包屑、当前动作和工具。桌面工具区提供外观菜单、明暗切换、专注模式及可用的助手入口，通知在外观菜单内。由可信宿主提供的 `PlatformShellProps.layout` 可接回原 Agent/Copilot 的导航与内容插槽，接口授权仍由所属服务端核验。

[公共灰阶](src/app/designTokens.ts)统一生成[UIArc 变量](src/app/arcTokens.ts)和[Ant Design 主题](src/app/theme.tsx)。浅色菜单、正文、表头依次为 `#F7F7F7`、`#FFFFFF`、`#FAFAFA`，深色为 `#141414`、`#191919`、`#242424`。用 `--surface`、`--surface-raised`、`--foreground`、`--text-secondary`、`--text-muted`、`--border`、`--ux-hover` 和 `--ux-selected` 区分层次。普通文字、边框和背景要求等值灰阶。账号主色用于明确的交互提示，不给这些表面叠色。

面板收展始终由公共外壳提供。宿主未提供业务工作区时，打开面板只显示准确空态；无 Core 也可使用收展按钮，不因此开放 Agent 任务。已提供的 Core 工作区和原 Agent/Copilot 插槽继续使用同一外壳。

默认公共面板的正文使用同一 `workspace-main-panel` 容器，继承底座的背景、边界、圆角和窄屏规则；Core 页面只贡献正文，不另造外壳。账号菜单提供“个人中心”和“外观与音效”。个人中心沿原本人资料读写接口汇集账号安全、外观音效，以及宿主选装 `enterpriseAccountPage` 后的“登录方式”；本人绑定不放入业务菜单，也不要求租户配置管理权限。资料编辑仍受原未保存提醒与保存状态约束。管理员的 `federationSettingsPage` 使用“账号权限 → 登录设置”，与本人绑定分别核权。个人主题、浏览器动效和音效不要求租户管理权限；租户共用圆角仅在当前基础成员具备原 `system:integration:manage` 权限时显示并读取／保存。

公共平台页面继续使用原路由和权限。宿主显式提供 `platformAiPage` 时，原平台 AI 配置页进入同一 SaaS 菜单及 Router；[组合工厂](../ai-native-admin/src/public-platform-application.tsx)复用宿主唯一 `AdminRuntime`，页面选择不启用模型或业务工具。Rental 的原公共页面领域文案由 [Core 文案贡献](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/public-page-content.ts)提供。

所选 Core 的 SaaS 管理页通过 `saasPages` 提供原路径、标题、权限和组件，经过同一 SaaS 身份守卫；这类管理页不借用租户 Core 分配或经营空间。工厂返回的 `App.navigation` 只定位真实 Router 中已登记且当前公共权限允许的页面，供原助手受控跳转；未登记、撤权或 Core 页面不会借此获得公共权限。[导航实现](src/application-navigation.tsx)

通用经营页面由宿主向 `createPlatformAdminApplication` 显式传 `commerce: { tenantPage, operatorPage, onboardingPage }`，三个页面均从 `@rental-os/platform-admin/commerce` 导入。公共 Web 已选择该贡献；其它宿主未选择时没有新增菜单或开通路由。租户的 `/platform/commerce` 使用原订阅读/管理权限，经营者的 `/platform/commerce-operator` 使用 SaaS 租户管理身份；账单详情仍在同一 Router，切换身份会中止原请求并丢弃旧页面结果。匿名 `/onboarding` 不附带已有登录凭据，自助开关关闭时仍可查询原申请。登录页的开通链接只定位这个明确装配的入口。

商业写操作单次提交，不随认证刷新重发。账单、付款和退款的原操作键按当前用户/租户保存在浏览器；结果不明时保留定位，先读取原结果。匿名开通分别保管原恢复凭证与邮件验证凭证，密码只用于本次提交；浏览器丢失恢复凭证不会降低服务端证明要求。页面回跳、刷新、菜单可见或付款页打开均不证明到账。金额按 API 返回的 USD 分精确展示；用量缺来源保持待核，不显示为零。配置凭据不回显，省略保留原版本内容，明确停用才清除新版本中的能力。

自助开通的恢复记录使用同一浏览器锁串行写入和清理。完成或明确未创建的响应只处理相同操作键与恢复凭证；旧标签页的迟到响应不能清除或覆盖另一申请。完成提交前再次核对原引用和未决标记，网络／提交未知继续只读原结果，缺少浏览器锁时不另建或重派申请。

验证邮件在同一标签页或新页面打开均沿原验证入口，片段凭证转入本标签页后从地址移除，不自动提交验证或开通。设置密码直接使用带强度提示的原表单控件，校验与确认仍由同一表单负责，不另保存密码。

[登录页](src/features/auth/LoginPage.tsx)在桌面左侧办理登录，右侧[欢迎区](src/features/auth/LoginIllustration.tsx)可打开原工作演示，窄屏优先展示表单。通用入口使用黑白主题，手填租户编码不切换颜色。企业专属网址显示当前企业并可切回通用入口，只有公开品牌与网址租户匹配且主色有效时才使用企业主题。切换账号密码和验证码时，标题和页签位置保持不变。可选 `loginDisplay` 提供公开品牌与独立的开发快捷入口。验证码、忘记密码的前端预览不依赖开发账号开关。企业登录与第三方授权使用宿主登记入口及当前租户实际提供的方式。预览按钮只说明未接入，不发起授权。已装配开通页的宿主在两种入口均提供申请与恢复。登录继续使用宿主唯一会话，`initialPage` 与 `onboardingPage` 只能在当前获权登记页面里选择。

[外观与音效](src/features/appearance/AppearancePage.tsx)复用原主题、账户色、租户圆角、动效与音效四组设置，保留乐观修订和账户/租户/浏览器各自归属；旧后台通过可选配置面板和会话回调消费同一页。原首次改密由[同源组件](src/features/auth/PasswordChangeGate.tsx)呈现。

独立 Web 宿主将公共 Vite 接点的 `publicDir` 用作品牌和登录演示素材目录。默认名称与资源由 [branding](src/app/branding.ts) 单一维护，采用 Tandem 蓝青双翼圆角纯矢量定稿；[来源与摘要](public/brand/tandem-source.json)登记全部九枚原稿。登录与侧栏采用圆角白底彩色双翼徽章配深浅色纯矢量字标；favicon 独立随浏览器明暗适配。租户名称、专属登录及自有图片仍优先，失败回退各自处理。源码导出包含公共包 `public` 目录，不依赖仓库外部设计文件。类型和离线断言通过后仍需用同一固定发行在实际浏览器核对布局及交互。

## 宿主接入

普通宿主从 `/runtime` 创建一次 `createBrowserAdminSession`，将它与品牌、可选页面注册表传给 `/application` 的 `createPlatformAdminApplication` 即可挂载。零Core省略 `pages`；增加Core只改宿主组合与Core自身贡献。实际最小组合见[零Core App](../../apps/platform-admin/src/App.tsx)和[工单入口](../../apps/example-tickets-admin/src/main.tsx)。公共应用创建唯一 Data Router，并将同一注册表用于菜单、直接路由和面包屑。

无可用菜单时首页使用[导航状态提示](src/coreNavigationMessage.ts)，只有 `coreNavigationEntries(pages, context, locale)` 生成可访问侧栏入口时才提示选择 Core。当前 Core 已授权而宿主未装配其页面时提示部署管理员处理，已有登记页但没有可导航入口时提示核对页面入口与权限。租户未开通、成员未分配、部署准入不可用和 SaaS 管理提示继续分别呈现，中文与英文使用同一判断。

Core 的界面词条通过可选 `messages` 传给同一应用工厂，沿原语言 Context 与公共词条合并。多个 Core 由宿主按受控顺序合并资源。Rental 组合从 `@rental-os/rental-core/admin/messages` 导入 `rentalAdminMessages`；[实际资源](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/messages.ts)保留原词条及六模块合并顺序，Core 作者可以用相同接点提供自己的词条。[组合参数](src/application-context.ts)

有业务容器的宿主再提供 `getCoreContainer(coreId, pageId)`，返回当前已验证范围的 `{ type, id }`；租户范围页面可返回 `undefined`。路由每次读取当前值，变化后替换旧页面及主动作，同一个 Router 不捕获首次装配的容器。所需范围和配置就绪仍由所属 Core 的服务端贡献裁定。

已有深链接通过 `coreRouteAliases` 指向同一已登记页面，保留路由参数、查询、锚点与状态，随后仍经过原 Core 准入。`getCorePageIcon` 供给原页面图标。公共 `platformAdminVite` 对[公共 Copilot 归档](src/components/presentations/copilot/SOURCE.md)和旧宿主目录统一隔离 `data-admin-content`，归档 CSS 正文和动效保持原样。[路由接点](src/core/CoreRoutes.tsx) · [样式边界](config/copilotArchiveStyles.ts)

需要经营空间选择、业务通知或详情的宿主，可向 `/application` 提供 `Shell` 组件。它接收 `PlatformShellProps` 并包装同一 `PlatformShell`，传递公共菜单、页面、退出和正文。`contextSwitcher` 供给当前已验证业务上下文的控件，`notifications` 与 `notificationDetails` 供给真实通知和详情。原空间切换仍提交服务端响应并推进同一会话的请求与缓存代次。[组合参数](src/application-context.ts) · [公共壳及插槽](src/PlatformShell.tsx)

桌面或其他宿主的无 DOM 桥接可通过 `RouterBridge` 挂在同一 Router 中，覆盖登录与受保护路由。`clientAuthorizationPage` 接原客户端授权内容和固定租户权限守卫。`App.navigation.useSections()` 与 `useMenuAccess()` 返回当前已过滤的公共/Core 菜单，宿主用 `useNavigationPresentation` 沿同一业务术语重排呈现，页面准入继续读取当前权限和 Core 范围。[应用入口](src/application.tsx) · [同源菜单呈现](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/browser-navigation-presentation.tsx) · [桌面宿主示范](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/desktop-browser.tsx)

通知文案从 `/notifications` 使用 `useNotificationText`。结果声音从 `/sound` 使用 `captureSoundScope` 和 `emitSoundEvent`，沿用宿主唯一 UI Provider 的已验证身份范围、原偏好和跨标签去重。[通知文案](src/notifications.ts) · [声音出口](src/sound.ts)

通知铃铛由 [HeaderNotifications](src/features/notifications/HeaderNotifications.tsx) 消费宿主的消息、读状态更新、刷新和详情投影。Rental 组合经 [业务通知适配](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/admin/browser-notifications/README.md) 读取原待办与事件，并按当前身份重新建立范围。页头已移除休息按钮。兼容的计时与播放器仍由 [RestProvider](src/features/rest/RestProvider.tsx) 按当前租户会话挂载。声音由 [交互监听](src/features/sound/GlobalInteractionSounds.tsx) 和 [结果事件服务](src/features/sound/soundService.ts) 使用本机偏好与同一身份范围。验证入口见[原休息播放器行为](../../tests/admin-rest-player.test.cjs)和[原声音行为](../../tests/admin-sound.test.cjs)。

[成员目录](src/core/useCoreSession.ts)和[空间绑定](src/core/useCoreScope.ts)在可见页面沿 30 秒缓存期限重新读取，恢复焦点或网络连接时即时复核。短暂错误允许一次请求重试，仍不可用时在前台每 15 秒重取，明确拒绝不轮询。失验时不沿用旧授权。租赁术语由原工作区切换、配置失效和按需读取更新。

公共目录、空间绑定和订阅标签通过[查询结果投影](src/runtime/project-query.ts)按需订阅刷新状态。消费端只读取所需字段即可，展开整个结果会订阅全部字段。菜单按页面登记、目录和语言复用展示结果，工作台在打开目标时仍核对当前身份、空间和页面权限。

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

面包屑、公共工具、当前页面主操作和面板收展共用首行，常规首行52px，4px视觉内距计入其中；可选时间在下方独立20px行，`null` / `false` 不留空行。窄屏由公共壳安排操作换行和收展入口，整个页头按内容增高。Core 只声明自己的 `actions`，公共壳负责按钮样式和位置。已有自定义宿主用 `BusinessShell.headerPanelControl` 提供末尾面板入口，`headerActions` 的旧时钟自动移到独立时间行，其余操作保持。[公共壳](src/components/BusinessShell.tsx) · [面板入口](src/components/workspace/WorkspacePanel.tsx)

浏览器标签随当前路由更新，加载和错误期间使用登记页名；业务页附当前受权 Core 名称，共享 Agent 附 `Agent`，公共设置不继承上次选择的 Core。演示名称仅出现在演示入口。`PageHeading` 自动供给实际页名，没有该页头的页面从 `/shell` 使用 `usePageDocumentTitle(title, brandName)`；保留但未激活的页面与退出页面不能覆盖新标题。不自行长期写入 `document.title`。[标题生命周期](src/components/workspace/WorkspaceDocumentTitle.tsx)

需要保留原操作的单次提交语义时，使用 `runtime.request<T>(path, { method: "post", data: command, retryAuthentication: false })`。这会禁止401后刷新并重发该请求；普通请求仍沿原规则最多刷新一次。结果不明时调用该Core的原查询或收据接口，不换操作键重发。[请求合同](src/runtime/index.ts) · [唯一执行者](src/runtime/browser-http.ts)

`@rental-os/platform-admin/files` 提供[公共文件传输](src/runtime/browser-files.ts)，消费原文件服务签发且仍有效的上传或下载引用。直接上传不附业务凭据、不跟随重定向，也不自动重发。下载仅打开签发地址，不代表文件已下载；对象权限、重新签发与结果核对仍归原文件服务。

`/forms` 同时提供 `readSettingsReference`、`retainSettingsReference`、`clearSettingsReference` 和对应类型，供页面保留非敏感原操作引用。沿用既有导出名和错误标识；键由业务按当前身份与对象限定，损坏或不可写的存储会阻止新操作，不把本地引用作为权限。[操作引用实现](src/operation-reference.ts)

设置分区从 `/forms` 使用 `SettingsWorkspace`、`SettingsGroups`、`revealSettingsValidation` 和 `SettingsSection` 类型。卡片事实、列表宽度、原图标与 `ListPreflightError` 从 `/ui` 使用。聚合出口再导出同一组件、常量和错误类，隐藏表单校验、预览退出及列表写入前的错误识别沿原实现。[设置分区](src/components/settings/SettingsWorkspace.tsx) · [表单出口](src/forms.ts) · [UI 出口](src/components/ui/index.ts)

订单和经营展示从 `/ui` 使用原动作图标、`ADMIN_TABLE_COLUMN_WIDTH`、`ADMIN_INSIGHT_METRICS`、`AnimatedCountText` 与 `PageEnter`。页面加载复用 `/shell` 的 `LoadingState`。这些入口供给同一常量、数值展示、路由入场和像素网格组件，业务页面保留原参数及动作位置。[UI 出口](src/components/ui/index.ts) · [加载出口](src/shell.ts) · [原路由入场](src/components/workspace/PageEnter.tsx)

已呈现动作的定位标识是 `data-core-page`（当前 `page.key`）与 `data-core-action`（声明的 `action.id`）。深链接必须先映射为本页已登记动作，再用两个值一起查找当前入口；只滚动或聚焦，执行继续等待用户操作。禁用按钮有可聚焦容器，原因沿原Tooltip展示，撤权后不会留下动作入口。[页头动作适配](src/core/CorePage.tsx)

无 Core 时传空注册表，壳保留侧栏、面包屑/页名、通知入口、面板及联系管理员的提示。未装配通知时显示“尚未接入通知来源”，不冒充已成功读取且消息为零；宿主可通过 `ShellNotifications.available: false` 显式停用来源，旧宿主省略时保持原读取行为。不开放通用 Agent。通知内容/详情和可选面板通过宿主端口提供。公共包本身不拥有登录凭据、API 代理或可用权限。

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

公共管理按基础租户成员的完整租户范围识别明确权限或 `*`，当前 Core 的权限不能替代它。新增/编辑成员读取角色选项时，人员管理权和角色管理权任一满足即可；创建、修改及删除角色继续要求角色管理权，提交和返回前由服务端复验。普通运营账号列表使用账号响应已有的组织和角色名称，打开编辑时才并行读取两项下拉目录。编辑读取失败只在侧窗重试，不会挡住已获权的列表；经营空间宿主的适配仍沿用原准备条件。

“工作能力管理”沿 `/settings/agent-capabilities` 纳入公共账号权限分类。企业管理员从原 Core 目录选择准确版本模板，分配原人员／角色，只在模板允许范围内收紧工具、模型策略、数据范围、资源和审批。保存携带原修订和单次编号，未核定结果只查原操作；旧模板不可编辑时仍保留停用路径。[页面、接入与恢复边界](src/features/agent-capabilities/README.md)

共享 Agent 的“全部任务／等我决定／最近打开”通过应用选项 `agentTaskSources` 消费原任务读口；[来源合同](src/features/workbench/agent-task-sources.ts)只提供摘要和原会话定位，没有创建、批准或执行端口。来源须绑定实际登记的静态任务页及当前 Core／空间，旧响应不能进入新身份。共享列表沿原页面权限、当前 Core 准入及原读口的主体／范围／对象校验，不额外要求新业务 `scope.readiness` 或新建能力目录成功；原读口自身的限制继续生效。任务列表使用原状态、创建时间、编号／场景搜索和每来源稳定游标；来源失败独立显示并可单独重读，失败时隐藏该来源旧行，不显示为成功空列表。最近最多保存20个本机任务定位，名称和状态重新读取，业务页面访问与演示不进入任务历史。[共享集合](src/features/workbench/AgentTaskCollection.tsx)按当前来源加载[原任务读取页](src/features/workbench/AgentTasks.tsx)，零来源宿主保留可用工作台并准确显示未接入。

共享集合监听当前成员的 Core 目录。授权短暂失效后恢复，也须为受影响来源重新读取；旧响应、分页及打开任务的动作不再生效。工作空间容器暂不可读时仍只停用对应来源，保留单独重试。

“全部任务”“等我决定”“最近打开”会恢复同一浏览历史条目内已应用的筛选。前两者还会恢复各来源仍有效的分页位置。恢复仅限同一浏览文档、已验证成员、会话代次和所选业务范围。页码还须匹配同一来源、登记任务页和业务容器，恢复后重新读取原数据。某个来源的游标过期或失效时，该来源回到第一页。浏览记录只保存筛选和定位。[列表恢复](src/features/workbench/agent-task-collection-location.ts)

只提供原任务、未配置聊天的宿主也支持登录后默认进入 Agent。如果业务目录加载失败，或已授权业务的任务读取状态暂时无法确认，登录后的入口保留目录重试和继续办理业务两个选项。其他原任务来源通过当前权限校验后，仍可直接进入 Agent。[默认落点](src/application.tsx)

当前共享会话和能力可用时，点击任务会核对服务端原 Task、会话及受理的关联。无适用会话时，使用已获权且登记的原任务只读页。历史轮次保留原受理定位，最近访问与浏览定位仍需重新核权。原业务待办的“查看全部”继续进入 `/work?view=tasks`，Agent 任务与业务待办分别使用原来源。

新任务取得原受理回执后，由发起它的输入区同步会话、受理和任务定位，并替换当前地址记录；草稿沿同一原回执迁移。已经切换页面或身份的迟到回执不能改写当前地址，导航本身不再次创建或执行任务。

人员目录保留原“编辑授权”行操作、启停开关和重置密码确认框，当前账号不能在此停用；管理员账号仍由服务端复验权限。所选 Rental 在同一大侧窗中保留账号资料、基础角色及全部空间/地点授权，整体走原 `/platform/users/access` 单事务。普通角色的删除仍明确确认，固定/已分配角色由原服务端拒绝；权限矩阵的隐藏授权、草稿与键盘行为保持原实现。写入不自动重发，已确认结果不被后续目录刷新失败替换，临时密码只留当前弹窗。订阅接入见上方公共模块。

“组织管理”沿 `/settings/organizations` 显示原列表、筛选、编辑及状态控件；受权读取与全租户维护分别判定。“安全基线”沿原 `/platform/system` 提供登录限流、密码策略、脱敏和二次确认设置，保存要求当前 SaaS 身份及参数管理权限。原后台组织页签与安全页复用同一组件，六个请求通过宿主唯一客户端发送。个人改密仍使用“账号安全”。[路由、权限、草稿及接入](src/features/platform-settings/README.md)

[本地列表筛选](src/components/ui/useListFilter.ts)只接受已经获权的完整列表。数据更新时传入新数组，搜索字段和状态提取器只读取该行允许展示的信息。使用稳定的提取器时，翻页和打开编辑器可以复用同条件结果。多词搜索仍允许各词命中不同字段。较大的本地列表从第二次不同关键字开始复用有界的字段规范化缓存；清除、原数据或字段提取器变化时丢弃。首次筛选不预建索引，服务端分页列表继续由原查询处理。

[公共表格](src/components/ui/Table.tsx)对未排序且无自定义排序值的本地平面列表，先截取当前页，再构造行对象。行键、渲染和展开回调仍使用原数据下标。全选只作用于本页，已选记录从完整筛选结果中解析。启用排序后先对全部数据排序，再分页。本地导出保留全部筛选结果，远端分页仍只导出已取回的当页。树形、分组和其他不支持的表格配置沿原兼容入口呈现。

“账号安全”让所有已验证账号用当前密码修改本人密码，复用 `/session-pages` 的同一表单和会话端口。首次强制改密仍使用完整面板，公共设置使用嵌入形式；确认输入只参与前端校验，HTTP只发送当前/新密码。草稿和提交中有离开保护，成功清空输入并由原会话轮换更新当前身份，失败保留输入。不在本地存储密码。

“第三方服务”沿原 `/tenant/integrations` 进入。公共应用与原Rental后台共用同一页面；租户平台管理员、明确集成权限或通配权限可见，SaaS账号沿原规则不进入租户配置页。目录、保存及连接测试使用宿主唯一请求入口，供应商可用性与历史配置由服务端裁定。集成双语在公共模块维护，Core无需再复制词条。[页面与请求](src/features/integrations/index.ts) · [公共文案](src/features/integrations/messages.ts)

记录事实和浮层退出可从正式 `/shell` 的 `RecordFacts`、`RecordFact` 及 `/ui` 的 `useModalDismissal` 使用。旧Rental路径已转接这些实际出口，Core作者无需导入兼容源码路径。

可选 `/collaboration` 页面提供显式对象关联、冲突/历史和各步原结果，通过应用工厂 `collaborationPage` 装配；零Core不强制提供行业目录。[接入与恢复边界](src/features/collaboration/README.md)

“平台工具”沿原 `/platform/tools` 使用 `/platform-tools` 的页面与 `usePlatformToolsTabs`。需要嵌入原页面时复用其页签和结果浮层。`/platform-tools/client` 提供工具请求与原字典保存结果查询，消费宿主唯一 HTTP 客户端。字典与编号各自按原权限开放，SaaS 账号不进入租户工具。零 Core 缺省列表为空，可填写首个字典项建立第一组。编号保存省略页面没有编辑控件的当前流水，由服务在锁内保留最新值。取号成功与随后刷新失败分别反馈。[简单接入及表单行为](src/features/platform-tools/README.md)

### 登录后的 Agent 入口

最近任务只在原详情页或原会话已成功读取并核对同一 Task 后记录。[公共记录器](src/core/useOriginalTaskReadRecorder.ts)分别提供原页面与共享会话的接点；点击列表、创建回执和演示不会登记访问。记录按当前成员、租户、Core、来源和业务容器隔离，只保存最多 20 个定位与访问时间，标题和状态继续向原来源读取。跨标签页沿 Web Locks 合并，保存前再次检查当前读状态；暂存被占用、不可用或访问已失效不会阻断原页面。页面轮询和隐藏后恢复不重复刷新同一次访问时间。

强制改密、首次初始化和 SaaS 管理路由沿原入口办理。受保护的站内深链接在原登录请求发出前核对并记录，登录页只用该次已采纳的回执恢复一次，目标页面随后核权。会话中断留下的返回定位仅供原租户及原账号恢复。普通登录和联邦登录在当前页领取回执时共用此规则，跨外部身份提供方的页面跳转沿原联邦协议。`agentInitialPage` 继续按当前 Core 目录核验已登记页面，显式装配的 `agentPage` 沿公共工作中心权限和原页面的服务端检查。

共享 `agentWorkspace` 的默认落点取决于当前成员。如果本人目录中的会话能力匹配当前宿主的正式适配器且仍获权，默认进入 `/agent`。也可凭已获权来源的原任务摘要读取进入工作台，成功返回的空列表仍可进入。两类读取独立进行，任一取得有效入口即可进入，不等待另一目录；首页预读与共享任务列表均沿已登记页面权限、当前成员和空间以及原任务接口的校验，不用新业务就绪替代历史读权限。容器读取异常或与 Core 范围不符时，仅撤下对应来源；该来源须显式重试，重试前的回包不能恢复入口。没有其他有效入口时保留来源错误和重试，也可主动继续办理业务。无可用会话或原任务读取依据且没有读取故障时使用已获权的 `initialPage` 或 `/work`。检查与跳转沿当前会话代次，开发预设及演示只从显式入口打开。[应用路由](src/application.tsx)

直接打开 `/agent` 时，任务读取沿各自原来源继续。工作能力读取失败可重试，未接通、当前账号无可用配置及权限拒绝分别反馈，并提供业务工作台入口。会话能力目录只提供目标准备依据，模型、批准和业务执行继续由原服务端裁定。公共入口按登记匹配会话组件，旧宿主沿用 `agentWorkspaceChat`，通过当前身份内的受控草稿保留视图和业务页面往返输入。刷新前提醒，身份代次变化时清除，显式新建前确认丢弃。零 Core 底座保持独立。

新建与历史由共享左侧菜单负责，聊天组件隐藏重复标题栏和新建按钮。桌面端左侧导航栏（展开态）与右侧成果工作区均支持拖拽分隔条自由调整宽度及双击恢复默认宽度，收起态保持 56px 图标轨，窄屏沿公共抽屉/浮层呈现。成果工作区只通过外壳右上角的侧栏按钮开合；未接通原任务的空工作区默认收起，不占据内容宽度。未接通原任务来源时说明不可用，不伪造计划/成果/审批。实际执行宿主继续提供原结果组件与权限。模型菜单保留当前状态，未配置时不能发送或选择演示模型；真实模型选择仍须匹配服务端政策和运行快照。

固定工作能力默认由[本人目录](src/features/workbench/useAgentCapabilities.tsx)读取企业启用、明确分配并经过原业务权限过滤的模板。菜单和工作台共用一个Provider，各Core独立失败、按原会话代次／Core授权修订隔离；失败内容立即隐藏，其他成功来源仍可用，不回退到静态预设。按原登记页面再过滤可达性，点击前复核当前缓存状态。配置写入成功或结果未知时清除本人旧目录并重新读取，不重发配置命令。

新任务先选择能力，各能力与原会话按准确模板版本保留独立未发送草稿。同名能力显示来源，同一能力多个版本额外显示版本；从当前能力开始新任务只清空当前草稿。原创建收据取得会话定位时，将这次新目标草稿移到同一原会话，历史选择不搬动另一份输入。拒绝、结果待核或停止接收回复时保留文字；原回复完成后只清空同一对话中未再编辑的提交文本。配置修订／模板摘要不是执行票据，服务端仍重新核验；填入目标示例本身不创建任务或调用模型。

实际消费者可从 `/application` 使用 `AgentWorkspaceNavigationPortal` 和 `AgentWorkspaceContentPortal`，将同一原会话状态的历史导航和任务材料呈现到共享侧栏与成果区，不在插槽另挂 Runtime 或认证。当前搜索和侧栏导航来自同一外壳；收起、窄屏及身份变化继续沿原组件。新旧会话切换先核原定位，旧响应不能回写新选择；模板摘要变化的原会话只读核对，不据此启动新轮次。[原 Rental 消费者](../rental-core/admin/assistant/ai-operator/AgentWorkbenchChat.tsx)保留成果、原步骤、审批和原用量／收据视图；步骤登记不等于完整目标计划，组织路由标签不等于真实模型选择已经完成。

`agentCapabilities`静态预设只在宿主同时显式选择`agentCapabilitySource: "preview"`与`agentDemo`时使用。所选双Core开发宿主用Vite DEV选择预览，正式构建改为本人目录；未配套接口时显示不可用，不拿开发预设冒充企业授权。未登记的Core不填造预设。真实Core运行时贡献、持久化对话与执行者仍须配套接入，不能用此目录替代业务闭环。

宿主可显式启用 `agentDemo`，通过 `/agent?demo=multimodal` 体验多式联运双通道动态交互演示：点击示例后，对话流逐段运行工具步骤与分析，右侧成果工作区同步自动展开并实时构建订单约束、路径比选与三段运单草稿页面，在刚性审核节点停顿等待人工确认（支持局部重规划或批准续跑生成模拟回执与核验结果）；全部只在当前身份内存运行，不接模型、任务写口或业务数据，也不进入真实历史。组合开发宿主仅在 Vite DEV 启用；默认安装不开启。它不证明真实 Runtime、模型选择或业务闭环通过。

集成工作台的租户侧栏按常用、我的助手、我的工作、业务空间、平台管理分组。每个可见分类名右侧显示识别图标。常用保留首页和消息中心。我的助手列出已固定岗位和全部助手，技能、偏好及新对话归入具体助手。我的工作聚合我的任务、工作成果和持续委托。等我决定和最近打开归入我的任务。管理端的自动化规则仍为原业务规则。业务空间先呈现当前 Core 菜单组，再放业务协作。订阅、账号权限和服务等公共配置归平台管理。各组功能与权限由原贡献定义，公共外壳不猜行业分组。行业适配可重排业务菜单；分出公共路由后，公共组名称与图标恢复原公共贡献，避免旧 Core 文案覆盖平台名称。左上角展示品牌和企业身份。默认租户在“业务空间”标题前使用[业务与经营空间选择器](src/components/animate-sidebar/BusinessSpaceSwitcher.tsx)。宿主通过 `businessPresentation` 提供名称与图标，通过 `coreWorkspaces` 提供当前空间和原切换命令。可选业务来自当前授权目录。桌面向右展开两列，手机在业务和空间间逐级返回，单一固定选项不显示切换箭头。菜单正常滚动，不使用贴底布局或大段空白；组间距沿共享 SidebarGroup 与菜单 token，不叠加正文列表默认 margin。展开和移动侧栏保留原组名点击收展，56px 折叠轨保留原生弹出菜单。业务／公共组键分别标识来源，公共页面选择沿原路由别名归一化。默认租户侧栏不再显示菜单搜索框或折叠轨搜索按钮。独立管理端保留原搜索。共享 Agent 工作台可用时不重复显示原业务工作台菜单；共享工作台保留业务待办、业务搜索和常用与最近页面入口，原 `/work` 路由继续可达。外观音效归账号菜单与个人中心。无 Agent 的宿主保留原自动化菜单组，自定义 `agentPage` 保留独立最近任务入口，SaaS 运营导航沿原入口。动态导航图标通过 AnimatedIcon 统一消费已固定来源的 Animate UI 原组件及减少动态偏好，不为空闲菜单循环播放。公共工作中心仍只提供已经装配的文本校验能力，任务记录与待处理视图不能代表其他 Core 的全量任务。

<a id="agent-contributions-v1"></a>

## 岗位助手与业务能力接入规范 v1

**默认启用的是底座工作入口。** 标准租户应用通过 `createPlatformAdminApplication` 提供工作台、岗位入口、个人任务、成果、委托和业务页提问。企业授权并发布可用技能，成员决定常用项。未安装执行端时可看获权原记录或回到手动办理。客户应用、平台管理员和独立工作中心沿各自身份与页面，不能通过启用工作台获得租户业务权限。

### 一个 Core 一份登记

从 `@rental-os/platform-admin/application` 导入 `PlatformAgentContribution` 和 `createPlatformAdminApplication`。每个 Core 导出与服务端共用的[岗位目录](../core-contracts/README.md#一个-core-的多个岗位与技能)，通过 `presentation(english)` 按岗位 ID 补充图标、原页面和委托示例。宿主在 `registerCoreAdminPages` 成功后，按同一安装清单传入 `agentContributions`。旧版 `assistants(english)` 仍可单独使用。组件和读取器只由本地受信代码提供。

| 需要提供的能力 | 最小登记 | 缺件时的行为 |
| --- | --- | --- |
| 岗位和手动办理 | `version: 1`、已登记的 `coreId`、`agentDirectory` 和可选的 `presentation` | 没有可见技能时隐藏岗位。旧版未归类技能按业务分组。 |
| 只读原任务 | 同一 Core 的 `taskSources`，登记原记录页面、定位与读取器 | 允许单独接入。没有对话适配时仍可打开有权访问的原记录。 |
| 对话及原历史 | `conversation.bindings`、`Chat`、可选 `history.useSource` | 已发布目录必须同时匹配 Core、技能 ID、场景代码和场景版本。没有匹配时不会用别的 Core 代答。没有历史读取器时不拼接虚构记录。 |
| 本地目标演示 | 明确开启 `agentDemo` 和 `agentCapabilitySource: "preview"`。`PlatformCoreAdminContribution.agentPreview(pages)` 提供 `previewGoals`，使用各自 `pageId` 的页面权限。原宿主也可传 `agentCapabilities` | 缺页的目标不展示。静态预设禁止携带配置依据和执行场景，不进真实任务、审批、额度或业务收据。 |
| 原页面选中项 | [CoreAgentReference](#business-agent-v1) | 可核对当前页面公开给侧栏的内容，带入目标须本人确认。没有正式适配时不得发送模型请求。 |

[登记实现](src/features/workbench/agent-contributions.tsx)在装配时检查版本、所属 Core、原任务来源和场景绑定。岗位 ID 在同一宿主唯一，技能以 Core 和技能 ID 确定默认岗位。岗位和技能引用使用稳定的小写标识，不用译名或顺序作键。不同语言的岗位、技能、手动入口和委托类型须一致。手动办理限本业务已登记的静态页面，禁止参数页和原记录纯读页。委托示例要引用岗位内技能并写清目标、范围、触发方式和条件，不得自动激活。岗位可以预先引用尚未发布的技能，只有当前有效目录才能使它出现。

[成员目录](src/features/workbench/useAgentCapabilities.tsx)只向有正式会话适配且当前可访问的业务读取对话技能。模板版本、摘要与企业配置修订来自服务端。点击、发送、续读、切换对象后重新检查，不把陈旧目录当授权。首页、岗位、任务定位和侧栏共用这份目录。个人隐藏只改变快捷入口，不影响原任务、审批、团队授权或其他员工的设置。

### 共用聊天与消息流

标准工作台与业务侧栏从 `@rental-os/platform-admin/application` 复用 [AgentChat](src/features/workbench/chat/AgentChat.tsx)、[agentChatState](src/features/workbench/chat/chat-state.ts) 和同一套[聊天样式](src/features/workbench/chat/chat.css)。消息树只维护当前可见分支，状态不写入任务账。页面不得创建独立的模型连接或从展示消息恢复业务权限。

- 普通文本直接使用 `AgentChat`。已有富文本、品牌标识和工具呈现时，在模块作用域调用一次 `createAgentChat` 绑定受信任的本地渲染器，禁止随输入或流事件反复创建组件。正式消息禁用任意链接及远端图片，演示来源限固定样例。工具摘要仅显示允许公开的字段。
- 明确提供 `respond`、`models` 和 `host.canSend`。响应器接收可见消息、当前模型、对话定位和取消信号，必须先复核原身份、范围、版本及原操作状态。输入由受控草稿提供，`host.sendAvailable` 只做无副作用的按钮判断，最终发送仍走原准入。未绑定响应器、没有模型或原选择失效时不发送。组件不带默认模型、默认消息或自动应答。
- `ChatStreamEvent` 按当前回复归属更新。仅消费后端可公开的执行摘要，不向成员展示私有推理或工具凭据。空回复、明确待核对与错误均不得记作成功。停止接收只中断本地流。业务停止、接管、继续和恢复必须走原控制入口。
- 重新编辑将文字放回草稿，不能覆盖已有不同草稿。重试按钮只交给 `host.onRetry` 核对原操作，未提供就不显示。业务附件用原上传与绑定动作，默认关闭本地附件选择。保留未结清输入，只有原回执与当前草稿修订匹配才能清除。
- 换会话、改权限和切换空间时，宿主应使原读取失效并按原定位恢复。核收时区分消息显示、Task 受理、审批、执行和原凭证。示例演示须单独注入，不能给正式入口补充响应。

### 共用对话历史

岗位工作台和完整历史页统一使用 [AgentConversationHistory](src/features/workbench/AgentConversationHistory.tsx)。新接入在 `conversation.history` 提供 `useSource({ capability })`，返回 `@rental-os/platform-admin/application` 的 `AgentHistorySource`。需要原业务上下文时可提供 `Provider` 包裹原读取器。不得自建历史列表、代理另一业务的查询或根据标题猜测原任务。

- `api` 是稳定的读取器实例。`scope` 隔离已验证的成员、租户、容器和登录代次，禁止放入凭据。`signal` 绑定原会话。`current()` 确认当前权威仍有效，`accessDenied(error)` 将确切拒绝和暂时失败分开。
- `list(query, signal)` 沿原接口复权，返回当前状态的摘要和下一页定位。每页最多 20 条，下一页传回原 `beforeId`，末页返回 null。服务端响应须先通过原协议校验。底座按场景、版本、Core、技能、模板版本和摘要匹配，只保留列表需要的元数据。空匹配页面仍可继续读取。
- 最近对话只预览前三条当前记录。完整页可查看归档，不从归档继续草稿。原会话失效、切换范围或页面转后台时中止在途读取。可选 `resumePoint(id)` 只返回本人已核实的修订、原受理键和可选 Task 号。点击时恢复点发生变化就重读，不转入另一个轮次。原详情和后续执行仍各自授权。
- 迁移时把原列表 API 放入来源适配，原岗位及草稿定位保持不变。旧全局 `assistantHistory` 仅兼容旧宿主。检查在途撤权、空页续读、切换归档、同号不同版本、草稿与原轮次恢复。无历史服务的宿主不得补造会话。

### 共用模型选择器

从 `@rental-os/platform-admin/application` 引用 [useAgentModels 和 agentModelMenu](src/features/workbench/agent-models.ts)。业务适配器按 `AgentModelSource` 提供已验证的主体与会话位置、场景版本、模板、当前状态、读取消信号和拒绝分类。新对话用原模板读目录，原会话用原会话定位；业务适配器还须核对响应与原请求一致。不得返回密钥、私有地址或其他成员的候选。

1. 将主体、租户、范围和会话代次纳入 `owner`，让 `current()` 检查原位置和当前权限。传入同一草稿的 `presentation`，只保存选择偏好。地址变化、会话撤销或卸载后，旧请求不得重新填入当前列表。
2. `readCatalogue(signal)` 返回正式 [Gateway 目录](../platform-contracts/src/ai-model-selection.ts)。底座校验候选与默认选择的一致性，区分平台托管、组织限定和成员自选。旧回执未提供策略时，不根据候选数量推断管理员锁定。
3. 用 `agentModelMenu(models, english)` 呈现默认标记、选择状态、失效原因和策略文案。刷新走 `read()`，人工选择走 `choose(id)`。读取失败、空目录或选择过期时保留输入。原选择失效必须显式重选，即使只能选组织策略。
4. 发送前检查 `canSend()` 与当前选项，服务端仍须核对选择修订和预算。明确选择无效时调用 `requireReselection()`。结果未知时先按原调用核对，禁止借此触发自动重发。模型切换只影响后续请求，原费用和实际调用仍从原收据读取。

示例见[租赁模型读取适配](../rental-core/admin/assistant/ai-operator/conversation-models.ts)。业务侧只需映射原请求、响应与错误，配置页跳转仍由其已授权路由决定。

### 宿主组合示例

以下写法使用宿主已经取得的清单、会话和已注册页面。工单例子只提供读取能力。租赁的会话场景来自该 Core 的正式定义，公共层没有业务 ID 分支。

```tsx
const agentContributions: PlatformAgentContribution[] = [
  rentalHost.assistant.agentContribution(rentalAiSelected),
];
if (ticketsAiSelected) {
  agentContributions.push({
    version: 1,
    coreId: manifests.tickets.id,
    taskSources: [createTicketsAgentTaskSource(session.runtime)],
  });
}
const App = createPlatformAdminApplication({ ...baseOptions, session, pages, agentContributions });
```

对照[租赁工厂](../rental-core/admin/assistant/index.tsx)、[独立工单](../../apps/example-tickets-admin/src/main.tsx)、[工单与租赁](../../apps/example-multi-core-admin/src/main.tsx)和[销售、运输与租赁](../../apps/crm-admin/src/rental-collaboration-main.tsx)。普通组合中的销售与运输示例仅演示准备目标。现有租赁对话与历史仍通过原 React 适配器接入；新 Core 不应复制租赁组件、创建新工作台或把它作为共用 Runtime。

### 兼容和验收

- 存量宿主未传 `agentContributions` 时沿用原全局 `agentWorkspaceChat`、`assistantHistory` 和 `agentTaskSources`。迁移时一次移除这三个全局字段，独立 `agentPage` 保持独立。空数组表示当前没有业务适配器，不能转回全局聊天。标准 Shell 包装层须转交原 props，不能丢弃 `assistantDefinitions`。
- 发布前先核[工作台各项行为](src/features/workbench/README.md#agent-behavior-v1)与[服务端授权及收据](../ai-native-server/README.md#agent-service-boundaries)。用两个主体、不同空间、只读来源和真实对话来源检查权限隔离。改版或停新后分别验证新建受阻和仍可获权的原收据可读。
- 新增可选字段不得改变旧岗位标识、任务定位或收据含义。新版本由宿主显式选择。回退须同时恢复上一版页面贡献和适配器，未核实的原操作仍按原键查询。预览、页面加载及类型通过均不能证明模型或业务执行成功。

<a id="business-agent-v1"></a>

## 业务页 Agent 接入规范 v1

Zelo 标准租户后台默认提供 Agent 工作台和业务页「问 Agent」。固定助手、会话、个人工作、成果、持续委托、模型选择、审批与恢复归底座。Core 提供职责、可用技能、对象读取、业务约束、执行和原收据。每个成员独立工作，共享某个岗位不共享对话、草稿、客户或委托。共享任务须有独立的原任务授权和撤权。

### 开始接入

1. 先用 [Core 接入手册](../core-contracts/README.md) 登记业务页面、所属 Core、权限、容器和路由。把模型可用的正式能力按 [Core AI 合同](../core-contracts/src/ai.ts) 交给受信宿主注册。目录按当前成员返回已发布的精确模板。岗位只组合已登记技能，不能通过页面标题、地址或模型推断工具。
2. 在实际通过权限校验的表格行、已加载详情或表单设置项旁，从 `@rental-os/platform-admin/core` 引用 [CoreAgentReference](src/core/BusinessAgent.tsx)。该组件是显式引用按钮，不能包住整张表单。列表使用 `compact`，详情使用带文字按钮。只有当前已准入页面提供引用，独立旧宿主、历史纯读降级页或上下文缺失时不生成业务按钮。
3. 声明稳定对象定位和当前版本。仅投影页面已显示且通过业务字段授权的非敏感事实。过期、重取失败、切换对象或权限撤销时卸载旧按钮。详情中的已生效值和正在编辑的值必须分开，不能把未保存输入标为生效配置。
4. 需要对话时，由宿主将模板映射到原会话与 Task 读写端，提供同一 Gateway、预算和原操作恢复能力。目标准备、页面核对、正式对话、审批和执行分别给出清晰状态。每个阶段仅有一个原始权威。

```tsx
import { CoreAgentReference } from "@rental-os/platform-admin/core";

<CoreAgentReference
  kind="record" id={row.id} revision={row.revision}
  label={row.number} skills={["order-review"]} compact
  facts={[{ label: t("状态"), value: displayStatus(row.state) }]}
/>
```

| 输入 | v1 约束 |
| --- | --- |
| `kind` | `record` 用于订单、运单等原对象，`setting` 用于设置项。 |
| `id`、`revision` | 非空原定位最长 191 字符，版本为非负安全整数或最长 128 字符的原修订值。仅在当前页面内判断引用寿命。静态设置说明可以绑定说明版本，不能据此认定动态业务配置的修订。 |
| `label` | 最长 96 字符的可公开展示单号或设置名称。明确带入时，该名称和本人问题进入未发送草稿。不得使用联系人、证件、自由备注、密钥、凭据或签名地址。 |
| `facts` | 可省略，最多 6 对纯文本，标签最长 32、值最长 100 字符。字段名应唯一，金额和时间由原 Core 显示，缺失值省略。不得扫描 DOM、采集整行 JSON、传表单对象、读取隐藏列、附件或其他页面缓存。 |
| `skills` | 同一 Core 内的技能 ID 白名单，最多 32 项。省略则依据技能所需的已登记页面匹配，空数组明确限于本页核对。运行时与当前已获权目录再取交集。多候选让用户选择，不自动切换到另一项能力。 |
| `compact` | 仅改变按钮外观。保留键盘、工具提示、带对象名称的无障碍标签，不提交表单。 |

### 业务记录与设置的右键入口

使用 [公共菜单](src/components/ui/AgentReferenceMenu.tsx)。业务组件只挂载上面的引用按钮。共享表格行、记录卡片、带对象标志的详情可复用已有记录边界。自定义摘要或独立设置卡在最小可见容器加 `data-agent-reference-scope=""`，里面只放一个通过当前授权的引用按钮。容器标志仅用于事件定位。未挂载按钮、范围有歧义、数据加载中或失效时，保留原菜单。禁止给整页和包含多对象的表单统一打标。自有菜单区域可加 `data-agent-menu-exclude=""`。

- 在非交互区域右键，或在引用按钮上按 Shift+F10。触屏用原「问 Agent」按钮。输入、链接、业务按钮和选中文字保留原操作。Esc 退出菜单。平台提供询问和添加两种操作，Core 不得在菜单回调里自行发起模型调用。
- 已选表格行按同表当前选择解析，未选行只取自身。跨页、虚拟滚动或缺权限导致任一已选项未挂载时，整组不可引用，不取可见子集代替。侧栏按对象去重，当前页最多保留 10 项，记录加入时间。引用随原控件卸载、版本或主体变化失效。
- 添加只收集引用。询问单项可聚焦问题区，多项先选择一项核对。已有侧栏对话时先保留编辑器，返回引用后再选对象。切换对象后旧问题必须明确确认或清空重写。来源不能向模型授予对象访问权。批量对比、批量发送和批量写入没有隐含授权。

### 右栏与资料边界

- 使用 [WorkspacePanel](src/components/workspace/WorkspacePanel.tsx) 与 [公共样式](src/core/BusinessAgent.css)。业务页默认收起，通过顶栏或对象按钮打开，桌面默认 380px、最小 340px，沿原分栏规则调整宽度。窄屏用底部浮层，保留关闭、Esc、焦点回到触发位置及键盘操作。标题、当前引用、来源、快捷核对、技能、输入与主操作顺序固定。沿 UIArc 主题、圆角和字号，禁止 Core 自绘另一套聊天壳。
- 同页收展保留问题。更换对象、修订或展示事实时移除旧回答，未发送问题必须核对新引用。切换页面、账号和业务空间释放原引用。路由不得携带正文、标识、敏感字段和任意回调地址。支持显式移除、已有草稿冲突保护。点击引用或查看资料不能触发表单保存、交易、上传、派单、模型计费或新增 Task。
- 本页核对只读已选事实，输出字段原值、来源和可见标签。不能据此推理费用、审批、风险或推荐下一步。带到助手仅生成待核对文本，不把原定位、版本、字段、页面截图或文件隐式传入模型。需要真实对象分析时必须经已登记工具在服务端按主体、受众、范围、业务版本和字段权限重新读取，展示外发范围并按企业政策放行。仅有名称不证明原对象关联。
- 单据写入、设置保存和外发仍走原 Core 校验、提案、人工确认、幂等和收据。超时只核对原操作。没有真实模型、已批准预算或合规资料通道时保留可用的手动路径，不模拟答案和执行结果。开发演示始终独立标注。
- 标准产品默认提供上述能力。独立旧宿主可显式设置 `agentWorkspace: false` 保持兼容。已提供专用 `agentPage`、面板或布局的旧宿主不叠加第二侧栏。默认入口不修改已安装包、数据版本、租户权益、成员权限、预算、模型凭据或后台委托。

### 同一问题如何进入正式会话

已选中对象、技能有有效 configuration 和 conversationScene、当前成员仍可访问该对象且与宿主登记的会话适配器匹配时，用户点击「带到对话核对」后在原侧栏装载同一个正式聊天组件。问题只进入草稿，发送仍须本人操作。对话、成果与审批复用原组件和同一个草稿交接，完整工作台按原 conversation、admission 和 task 定位恢复。订单页只推荐订单履约，规则页只推荐开业诊断，运单页只推荐运输安排。缺正式配置时，仅在目标编辑器准备文字。缺技能时保留原页字段核对。

本页核对按已选字段名或快捷按钮匹配，显示该条可见事实和来源，不调用模型。比如在订单上问“当前状态是什么？”会显示已展示的状态。自由追问、跨单分析、工具执行和真实对话历史必须有正式服务。不得猜测用户意图后把其他页面资料拼接到问题中。

### 版本、升级与验收

v1 是 React 呈现接口，不作为服务端授权票据。新增可选参数要让旧接入保持原行为。改变字段含义、扩大投影或新增对象种类时发布新版本，配套更新 Core 对宿主版本的声明、清单、正式导出、组合宿主、OpenAPI 和兼容矩阵。发布前固定同一版本的合同、SDK、Core 和宿主，验证旧 Core、无 Core、单 Core 和多 Core。旧模板及原任务按原版本恢复，不静默改绑。回退时保留原业务 GUI、原任务与收据。不得通过新建表、替换数据或绕过原授权来修复版本不匹配。

| 必验场景 | 预期 |
| --- | --- |
| 列表选 A 再选 B，移除、回退、刷新、撤权 | A 的回答不随 B 展示。失去来源立即撤下。其他成员不可继承。 |
| 未保存表单、浮层、触屏及键盘 | 打开和关闭不提交表单，不覆盖输入。离页走原未保存保护。长内容和小屏仍能看到引用和回答。 |
| 缺模型、停新、额度不足、原操作未知 | 分开显示可读、可编辑、不可执行和待核对。无重复调用。 |
| 实际对话与写入 | 用原任务、工具、审批、消耗及原收据逐段核对。单凭前端、演示或类型通过不能验收。 |
