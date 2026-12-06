# 公共双区官网模板

本入口把匿名官网和认证客户中心放在同一站点。没有行业 Core 的默认装配只提供外部账号；品牌、公开页面、富业务视图、客户关系和工具由明确选择的 Core 提供。它不替换 Rental 官网，也不把员工或后台账号变成免席位客户。

[main.tsx](main.tsx) → [受信设置](connection.ts)／[设置合同](config.ts) → [公共客户会话](../../../packages/platform-client-auth-web/README.md)与[双区网页壳](../../../packages/platform-client-web/README.md)。正式 UI 和 Provider 沿公共窄出口复用，不加载管理后台应用来呈现官网。

## 固定源码准备与构建

在包含本模板的固定 Zelo Git 检出中使用原准备器，无需 Rental 来源：

```powershell
node templates/platform-clients/prepare.cjs --surface public-customer-web --client-commit <完整本地提交SHA> --plan
```

`--plan` 只查看固定源码闭包；改成 `--out <尚不存在的绝对目录>` 才写出源码，父目录须已存在且不经过链接。默认底座与客户端使用同一提交；分别固定时同时提供 `--platform-repo` 与 `--platform-commit`，不能只凭包版本组合。

准备保留公共客户端及公共 UI 包的真实依赖和原 npm 锁，不携带 Rental／CRM、其他客户端模板、私有 docs、依赖目录或构建产物。公共 UI 元数据声明的服务端依赖源码仍保留在闭包中，但浏览器构建不启动或构建它们。独立根补录固定底座版本，原 Vite 适配不从网站工程版本猜测 Zelo 版本。

在获准准备依赖后，使用 Node >=22.12 和输出原锁执行 `npm ci --ignore-scripts --no-audit --no-fund`，再 `npm run build`。原命令只构建三个公共合同和此浏览器入口，不生成 Prisma，不读取 `.env`，不启动服务；输出在本目录 `dist/`。`client.workspace.json` 保存固定来源、所选锁摘要和未安装／未构建状态，源码准备不是运行验收。

## 配置与同源代理

`connection.ts` 默认 `undefined`，缺失时显示不可用。部署者填入已核 tenantCode、独立 namespace、真实品牌和公开页；客户业务的 `access`、`contributions`、`pageViews` 由 Core 原工厂返回，不创建恒真适配。

本机预览可在同目录使用已忽略的 `connection.local.ts`，沿相同合同导出 `connection`。仅开发服务器替换本模板入口的配置导入，正式构建仍读取 `connection.ts`；本地测试租户和页面不会成为模板默认配置。结束预览后清理该本地文件，不在其中保存凭据。

API 的 `externalClients.sites` 固定登记网站 `id`、准确 `host`（含端口）、完整 `origin` 和 `tenantCode`。生产仅 HTTPS；显式回环开发站点可用 HTTP。本站只请求同源 `/api`，租户与 API 不能来自查询参数或模型。代理必须保留登记的原 Host，并限制可信代理来源；不能信任任意 `X-Forwarded-Host` 或开放通配来源。存在 Origin 请求头时须准确匹配登记值。

本机 Vite 默认 `127.0.0.1:5179`，只代理到 `127.0.0.1:3092`，`changeOrigin:false`。`ZELO_EXTERNAL_CLIENT_WEB_PORT`／`ZELO_EXTERNAL_CLIENT_API_ORIGIN` 只接受显式有效回环配置，端口被占用即拒绝，不自动另占现有 Agent 端口。管理页另用 `5178`。API 原密钥、数据库、短信和文件配置通过已有受控配置供给，绝不放进 `connection.ts`。

开发服务器沿公共 Vite 适配显式预构建浏览器使用的 linked workspace 合同，并指定真实入口和同一 React 实例。合同继续消费正式 CommonJS 产物；不要用源码副本或另一份运行时类解决开发页的命名出口错误。生产构建与开发实页须分别核收。

托管时将 `/api` 交给同版 API，已登记页面、客户页及账号页通过原浏览器历史回退到 `index.html`；静态文件正常处理，不把 API 错误转成 HTML。必须逐项验证直接打开和刷新行业详情／客户深链，不能只核首页跳转。

## 页面与生命周期

| 区域 | 路径与责任 |
| --- | --- |
| 匿名官网 | `/` 及 Core 登记的干净路径；Core 返回当前发布投影，使用受信 React View，不执行服务响应 HTML |
| 账号 | `/account/login`、`/account/register`、`/account/recovery`、`/account`；注册、短信、找回、改密、改号与注销复用公共表单 |
| 客户业务 | `/customer` 与登记 routeId；登录后沿原 ClientRuntime/View/OperationStore 复核深链和对象权限 |

左侧／顶部行业导航由 Core 的公开页面或客户贡献决定，不能用 URL 追加未登记页面。公开浏览只保存允许的筛选字段和路径，不保存办理凭证；私有输入、查询和结果随会话／页面寿命清除。邀请只放 `/account/register#invitation=...` 的私有片段，组件读取后移除地址栏片段，不进入公开历史。

`PublicWebsitePage.View` 和 `pageViews` 可呈现路线、服务详情、表单或票据等富布局；行业逻辑仍调用 Core 正式服务。匿名提交使用 `createBrowserPublicPortal`：准备前保存原定位，同次执行闭包只能调用一次，刷新／隐藏／BFCache 恢复只查原结果或原子关闭，不恢复派发许可。单次办理使用 `VerifiedPublicAction` 和绑定对象的原凭证，不要求收件人注册为货主。

账号区域按当前政策展示登录与注册方式，政策读取失败可重新读取；返回前台重新核政策。只开放短信时默认进入短信登录，关闭入口后仍保留原申请查询。直接打开或切换注册／找回路径会采用对应表单并清除旧输入，不重派旧请求。

公开图片使用 Core 发布证明和原文件短时下载引用，浏览器 `mediaOrigins` 只接受部署者固定的合法存储来源；缺证明不回退私有附件。原地址可能在短时有效期内仍可读取，撤回立即停止新的签发。

实际短信、存储、数据库及业务 Core 未完成宿主接线时明确不可用。类型、源码准备和浏览器构建不能替代完整注册／审核／登录／撤权／原结果及私有文件保护的真实验证。
