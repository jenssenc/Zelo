# 无 Core 公共后台

本应用只依赖公共合同、公共 React 后台和对应[公共 API](../platform-api/README.md)。默认不安装或装配任何业务 Core，原 Rental 后台继续使用自己的组合入口。

新部署沿[零 Core 安装与首次登录](../../scripts/ops/self-host/README.md#从零开始自部署)准备同源 API。使用初始化的 `platform / admin` 完成首次改密后，由 SaaS 管理员创建业务租户及首位管理员；租户成员使用自己的账号。Admin 公共管理不依赖模型，Agent 按下方显式选装，不用截图中的行业页面或模型结果判定本部署已启用这些能力。

## 阅读入口

- [默认入口](src/start.tsx)选择空 Core；[main](src/main.tsx)加载正式公共样式与动效，挂载同一个[公共 App](src/App.tsx)。公共应用沿验证后的身份过滤菜单与直接地址。
- [session](src/session.ts)创建唯一浏览器会话，实际逻辑在[公共会话](../../packages/platform-admin/src/runtime/browser-session.ts)及[HTTP客户端](../../packages/platform-admin/src/runtime/browser-http.ts)。登录、刷新、改密、退出和 storage 失效共用原取消/代次边界。
- [公共SettingsPage](../../packages/platform-admin/src/SettingsPage.tsx)调用本人资料、账户主题色、租户名称和品牌名 API。租户本人资料页只编辑名称，SaaS“租户管理”还提供后台简称。保存等待原 Promise，租户外观携带原 `expectedRevision`，本人资料、账户主题与租户名称使用草稿同步保护。后台读取保留草稿，明确重新读取才放弃草稿。设置保存显式禁止401后刷新重发；失败保留草稿，重新读取原设置核对后再保存。菜单隐藏不能替代服务端授权。
- [Vite配置](vite.config.ts)复用公共适配与原环境白名单。开发端口5176，API代理使用原配置，Core代码不决定代理或读取秘密。

## 商业运营

默认公共 App 同时显式选择[商业运营页面](../../packages/platform-admin/src/features/commerce/index.ts)。SaaS“商业运营”维护不可变沙箱目录、经营者专用配置及目标租户原账；租户“套餐与账单”展示原套餐、席位、用量、预览和原付款结果，路径 `/platform/commerce`。原年费“版本与订阅”仍保持独立。登录页的“申请开通或恢复原申请”进入匿名 `/onboarding`；自助是否开放还须由服务端部署开关和经营配置共同决定。办理步骤、角色权限与付款边界见[经营服务说明](../../packages/platform-server/src/modules/commerce/README.md)。这些入口不依赖 AI 选装。

## 工作台与平台通知

默认公共 App 同时登记原[自动化页面](../../packages/platform-admin/src/features/automation/README.md)，匹配公共 API 已装配的同一模块。具有 `system:integration:manage` 的已验证租户成员可从 `/work` 的“通知与审批”进入“平台 · 我的自动化通知”，读取原本人 inbox，再沿原执行详情核对来源。入口不依赖 Core 或 AI；普通成员、SaaS 和撤权会话不获得自动化管理权限。规则编辑、发布和推进仍是原独立明确操作，打开页面不会启动 worker 或派发任务。

未开通 Core 的成员仍从“常用与最近”访问本人资料、外观和安全设置，工作来源显示真实未接入状态。页头铃铛未供给通知时显示“尚未接入通知来源”，不等同原自动化 inbox 为空，也不制造第二份消息账。

## 选装公共 AI 管理

如果 API 已在同一部署选择[公共 AI 管理](../platform-api/README.md#选装公共-ai-管理)，在 Web 组合安装同源的公共 AI 后台源码包 `0.3.0`，执行 `npm run build:ai -w @rental-os/platform-admin-app`。产物在 `dist-ai`。原应用、会话、路由及视觉规范保持，通过已有 `/platform/ai` 权限入口提供原模型、费率、预算和额度页面；页面启用不会授予权限。默认 `build` 不需要安装 AI 源码包。[选装接点](src/start-ai.tsx)

企业管理员在「系统设置 → 供应商与模型」打开 `/settings/ai`，选择「自带密钥」配置供应商地址、协议、模型列表及默认模型。SaaS 管理员在「AI 服务 → 平台 AI 配置」打开 `/platform/ai`。两处都使用原设置编辑器和已验证会话。零 Core 默认不选装时没有这两条路由；直接链接不能代替各自的管理授权。

同一 `start-ai` 入口显式装配[公共工作中心](../../packages/ai-native-admin/README.md)，租户外壳显示 Agent／Admin 模式切换，地址 `/agent`。切换保留同一会话、Router、主题、语言和缓存代次，不调用模型；SaaS 继续使用平台管理入口。当前零 Core 能力是文本校验：读取本人会话和 Task、显式准备／运行、原结果核对。已验证且获权的租户默认独立读取本人原会话和新工作准备；零 Core 未登记优先业务落点时，这两项与业务目录并行读取。少一段等待不改变租户初始化、已登记默认页或已配置业务 Agent 的优先顺序。没有记录且未准备好时回原 GUI，临时读取失败可以重试或继续办理业务。显式进入 `/agent` 仍使用原权限，可查看配置与原记录。原服务端继续核权益及执行许可。默认未选 AI 时不装配工作台；选装须配套同源公共 AI API、完整 Client 与已明确部署的数据材料。

开发时在已完成上述选装前置的源码组合执行 `npm run dev -w @rental-os/platform-admin-app -- --mode public-ai`；独立公共 AI 归档的根 `npm run dev` 已选择该模式。生产构建仍用 `build:ai`，部署 `dist-ai`。这些命令不自动迁移用户现用库。写入结果不明时在原会话使用“核对原操作”；刷新、退出或切换模式都不自动重新提交。
- 公共应用内置[Core管理目录](../../packages/platform-admin/src/CoreAccessPage.tsx)。SaaS管理员选择租户开通Core，租户管理员选择真实成员分配已开通Core；两层授权分别保存。无Core部署保留目录入口和准确空态。
- “Core 包管理”位于 `/platform/core-packages`，同一应用工厂按当前 SaaS 管理权限提供菜单和受保护页面，普通租户及撤权会话在管理查询挂载前拒绝。页面复用原会话、QueryClient 和完整外壳，零 Core 显示实际空注册目录，缺部署或包证据显示不可用。原后台的同名入口通过正式公共出口消费同一页面，品牌沿原解析传入。[页面与客户端](../../packages/platform-admin/src/features/core-packages/README.md)
- [人员/角色页面](../../packages/platform-admin/src/features/access/PublicManagementPages.tsx)读取公共目录并创建/编辑，角色权限复用原搜索编辑器。无Core也可维护公共角色；Core业务权限需先由部署入口按清单登记。
- 人员目录的“邀请成员”读取当前租户受权的基础角色和组织，不查询 Rental 空间；关闭弹窗保留原邀请请求，结果待核对时只读取原键。[成员邀请接线](../../packages/platform-admin/src/features/access/PublicMemberInvitations.tsx)
- 公开 `/invite` 从原邮件凭证预览并接受邀请，使用独立匿名客户端；随后进入 `/login/:tenantCode`，预填对应租户编码。已登录其他租户仍能进入该登录页，服务端继续核验账号和密码。[邀请页面](../../packages/platform-admin/src/features/messaging/AcceptOperatorInvitationPage.tsx)
- “账号安全”使用当前密码修改本人口令，复用首次改密同一表单和原会话轮换；密码输入不进入公共设置保存接口、缓存或浏览器存储。
- 人员目录的“重置密码”和普通角色的“删除”进入独立确认页，复用原服务端接口；当前本人、固定角色和越权管理员账号不可操作。保存结果与后续读取分开，一次性口令可在当前页复制。
- SaaS“租户管理”可创建无Core租户、修改资料及单独变更状态；创建需租户初始化权限，冻结/停用沿原服务端撤销会话，恢复保留Core及成员设置。创建临时密码只在当前保存结果显示。
- “第三方服务”复用[公共集成页](../../packages/platform-admin/src/features/integrations/README.md)，路径沿原 `/tenant/integrations`。同一应用工厂提供菜单和受保护路由，页面按当前租户身份及原集成权限开放；目录、配置保存和连接测试共用唯一请求与缓存边界。短信、支付和云存储仅显示服务端实际提供的能力。
- “寄件中心”和“客服中心”位于 `/settings/dispatch` 与 `/settings/support`，读取当前租户的原投递记录和邮件；客服同步等待原请求，未确认结果不自动重做。[公共消息页面](../../packages/platform-admin/src/features/messaging/README.md)
- “组织管理”位于 `/settings/organizations`，复用原组织列表、筛选、编辑和状态操作；受权只读与全租户维护分别开放。[公共组织页面](../../packages/platform-admin/src/features/platform-settings/README.md)
- “安全基线”沿原 `/platform/system` 提供原登录限流、密码策略、脱敏和二次确认配置，读取与 SaaS 保存分别授权，保存失败保留草稿并明确重读核对。个人改密使用上方“账号安全”。[同源页面与请求](../../packages/platform-admin/src/features/platform-settings/index.ts)
- “平台工具”位于 `/platform/tools`，字典与编号分别按当前权限显示，复用同一公共页签、表单及取号结果。零 Core 租户可从空列表创建第一组字典或编号规则；编号保存保留服务端最新流水。[页面与请求](../../packages/platform-admin/src/features/platform-tools/README.md)

## 本地使用

从[公共 API 五步](../platform-api/README.md#默认零-core-的五步)取得已构建、迁移和初始化的独立 API，在所选源码根目录继续。

| 步骤 | 操作 | 应看到什么 |
| --- | --- | --- |
| 1 | 按同一发行锁准备依赖和 API，保留本树公共 Client | Web 前置公共包可构建，登录请求指向该独立 API |
| 2 | 提供公开 API 基址与开发代理，构建本宿主 | 产物为本宿主 dist，页面与公共运行时来自同一公共包 |
| 3 | 启动 Web，使用初始化账号登录并完成首次改密 | SaaS 可创建租户，租户公共设置按角色开放，首页与业务目录显示真实空态 |

`VITE_API_BASE_URL` 默认 `/api`，`API_PROXY_TARGET` 指向同一 API 服务。开发端口由当前进程 `PORT` 指定，默认 5176。Vite 沿[原环境读取器](../../config/environment.cjs)读取配置，仅向浏览器注入公开白名单。部署 Web 时提供同源 API 或受控反向代理。[实际配置](vite.config.ts)

```sh
npm run build -w @rental-os/platform-admin-app
npm run dev -w @rental-os/platform-admin-app
```

workspace 名来自本宿主 [package.json](package.json)，可直接用于完整检出和零 Core 源码发行。

正式交付使用同次构建的 `dist`（选装 AI 使用 `dist-ai`），由部署方静态服务提供 HTTPS、SPA 路由回退及同源 `/api` 反向代理。`API_PROXY_TARGET` 是 Vite 开发代理配置，不能替代生产代理；构建输出不包含 API、数据库或服务端密钥，`VITE_*` 均按公开浏览器配置处理。默认 Git 根包装器与源码发行的 API 端口可能不同，启动前按所选入口核实际端口，再设置代理。运行材料/锁与失败恢复沿[发行接手](../../scripts/ops/deployment/README.md#自部署开源版发行接手)。

平台账号可登录公共后台；租户管理员或普通账号的可见设置由原权限决定，临时密码先完成改密。未开通 Core 的首页提示联系管理员，侧栏、面包屑/页名、铃铛和面板仍存在。休息入口向已验证租户会话开放，SaaS 账号隐藏该入口。通知默认为空；公共 Agent 工作中心按上方显式选装，行业业务工具由 Core 贡献。休息组件沿原本地媒体与选择文件行为，默认录音没有随包分发，缺失保持真实失败。

dev、build 和 lint 的前置脚本构建 `@rental-os/platform-core-host`，准备包管理的同版本协议运行时。对应公共 API 已装配十二个包管理接口。发行与候选存储使用宿主配置的绝对 `CORE_PACKAGE_STORAGE_ROOT`，默认零 Core 的实际版本、部署材料和候选规划按可用证据显示 `unavailable`。[服务端配置与前置](../platform-api/README.md)

当前入口已有类型、认证请求围栏和下方零 Core 浏览器/真实保存回读证据，完整公共管理与业务 Core 页面分别验收。公共实现与边界从[后台模块导读](../../packages/platform-admin/README.md)读取。构建命令不是安装、迁移或启服务的授权。

## 验证入口

以下保留 [46db0945 固定版本的历史验收](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/platform-admin/README.md#验证入口)，原 MySQL 8.4 已归档。该零 Core 源码发行曾在独立依赖根实际构建，并由 headless Chromium 149 连接同根公共 API 和专用 MySQL 8.4 验证；本段不作为当前 PostgreSQL 17 浏览器证据。真实登录后可见原侧栏、面包屑/页名与空 Core 提示；侧栏收展、Core面板开关、休息时长选择、通知弹层、本人资料保存后刷新、中英文切换及600px英文窄屏面板均通过。浏览器异常与外部请求为零。API/数据库重启后本人、租户、品牌和主题等已保存快照保持；这里只核所列行为，其他公共页面、Core业务主操作与多Core切换另行验证。[服务端组合与前置](../platform-api/README.md#验证入口)

必要类型沿[现有内存类型入口](../../scripts/check-selected-prisma-types.cjs)，选择 `--mode platform --config apps/platform-admin/tsconfig.json`。公共应用的[同一注册和会话出口](../../packages/platform-admin/README.md)提供默认路由、权限与请求验证路线，运行包证据见[公共 API](../platform-api/README.md#验证入口)。浏览器首次改密、公共保存重读、窄屏与双语验收使用各自真实环境证据。
