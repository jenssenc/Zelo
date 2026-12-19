# CRM 管理端宿主

普通同仓开发预览按当前可用的客户页和运输计划页提供销售续租、延误跟进的目标示例。进入岗位助手的「持续委托」可填写或清除本人会话内的条件草稿。范例不代表已有客户与订单关联、模型授权或事件订阅，不能自动创建客户待办或更改运输安排。

同仓开发从 Zelo 根运行 `npm run dev:prepare`、`npm run dev`；5175 为当前源码 HMR。原 `rental-collaboration` 模式继续服务完整固定包，新增 `monorepo` 只接受显式本机 serve 和本树开发回执。底座统一 Shell/token，Core 仅贡献获权页面。

开发热更新复用同一浏览器会话与 React root，并释放旧 Router 的监听，页面工厂更新传到入口时不会再创建第二份会话或挂载根。会话工厂或配置变化才释放旧本地会话实例并重新创建，仍通过原服务端核权；移除入口时清理 root、Router 和会话。普通页面组件沿 React Fast Refresh，宿主／页面工厂重建可能重置局部表单状态，不会自动提交业务。生产构建没有 HMR 状态。

本应用默认选择独立 CRM Core。登录、公共设置、侧栏、面包屑、主题、会话、HTTP 客户端和查询缓存由 `@rental-os/platform-admin` 提供，CRM 配置、客户、服务记录和跟进页从 `@rental-os/crm-core/admin` 装配。业务规则与授权仍由 CRM API 和公共身份服务裁定。

显式 `build:collaboration` / `dev:collaboration` 选择 `rental-collaboration` 模式，按同一部署锁选择 Rental＋CRM、Rental＋多式联运或三 Core 的完整包，挂载原自动化页与业务协作页。Web 必须与[组合 API 宿主](../crm-api/README.md#可选-rental-服务协作)支持并选用的组合一致，单独通过 Web 构建不开放服务端组合。此模式只读进程配置、不读取环境文件；必须显式提供 `API_PROXY_TARGET` 指向同一 API，缺失即拒绝启动，不回落默认API端口。它不安装模型、不自动启用规则，也不把单 CRM 页面证据当作组合业务通过。

组合模式中的 CRM 和多式联运都按实际部署锁加载。Vite 对每个选中 Core 核完整包及正式后台出口，通过虚拟模块导入其页面贡献，并按锁中顺序登记；未选中 CRM 时不解析 CRM 包、不导入其页面／工作来源，也不预构建其合同。源码模式的别名和扫描同样按原 `dev:prepare` 回执选择，回执必须与锁的 Core 集合和版本一致。宿主使用唯一 Shell、会话、请求和查询缓存；页面可见性仍来自当前租户授权、成员分配及服务端目录，装配不能代替开通。依赖声明中的 CRM 改为与 Rental、多式联运相同的可选 peer；选择独立 CRM 或含 CRM 的组合时仍须安装锁定的正式 CRM 包。

## 装配入口

- [组合后台](src/rental-collaboration-main.tsx)使用同版本 `@rental-os/ai-native-admin`。企业管理员从「平台管理 → AI 与助手 → 供应商与模型」进入 `/settings/ai`，SaaS 管理员从「AI 服务 → 平台 AI 配置」进入 `/platform/ai`。入口独立于当前展开的业务菜单。普通组合的企业页可经[单次模型目录读取](../../packages/ai-native-admin/README.md#directory-only)检查供应商返回的候选。平台侧仅准备非敏感参数。两者均不读取旧连接、不保存、不启用模型或发起推理。
- 组合后台使用同一监督器提供的 `RENTAL_AI_MODE=enabled` 和已核包的 `entries.ai` 共同选择正式入口。普通升级中即使包已含该入口，仍保留目录读取页。实际 AI 组合不提供演示聊天。企业链接沿原经营空间的登记页、权限、当前容器与接口复核，平台侧沿原配置与财务服务。服务未安装、无法读取和未配置是三种不同状态。普通组合不能通过改 URL 或手工改清单切换成正式服务。独立 CRM 不加载这组页面。
- [main.tsx](src/main.tsx)：注册 CRM 页面贡献，并创建唯一公共浏览器会话与后台应用。当前 Core 提供客户、企业联系人、联系偏好、共享、商机、活动、待办、线索、本人线索联系点及转化预览、配置页面；宿主不复制页面或业务实现。
- [vite.config.ts](vite.config.ts)：读取显式部署锁，经 `requireCorePackagePin` 核对每个所选标准包的身份、版本、源码来源及完整摘要，再把清单交给前端。默认只接受单 `crm`；显式 `rental-collaboration` 模式接受 Rental 与 CRM／多式联运的固定组合，仍拒绝未接入的数据能力。同时确认各包的后台正式出口就是清单声明入口。
- [CRM 页面](../../packages/crm-core/admin/index.tsx)：登记首次绑定、日常设置与业务页面；各动作沿原操作核对。公共页面接入和会话约束见[平台 SDK](https://github.com/JinPen-G/Zelo/blob/bfaa1bfe752ec2e0f10ad4a0086251dae751d524/packages/platform-admin/src/core/README.md)。

## 构建与运行

先按 [API 宿主](../crm-api/README.md) 准备所选标准包、同一部署锁及实际数据库和授权。选择 CRM 时，npm 解析的 `@rental-os/crm-core` 必须是该固定完整包，含 `core.manifest.json`、编译产物、后台入口、资料及迁移；其他所选 Core 同样核完整包。只构建源码或仅有相同版本号不满足完整包校验。不要覆盖正在使用的源码目录来补齐包材料。

在已准备依赖和固定材料的宿主中，使用当前进程变量选择与 API 相同的锁和地址：

```powershell
$env:CORE_DEPLOYMENT_LOCK = 'C:\crm-host\prepared\core.deployment.lock.json'
$env:API_PROXY_TARGET = 'http://127.0.0.1:3000'
$env:CRM_PROCESS_ENV = '1'
npm run build -w @rental-os/crm-admin
npm run dev -w @rental-os/crm-admin
```

`CORE_DEPLOYMENT_LOCK` 为构建必填，不进入浏览器。`PORT` 默认 `5180`；`VITE_API_BASE_URL` 默认 `/api`；开发代理由 `API_PROXY_TARGET` 指向同一 CRM API。部署 Web 使用同源 API 或受控反向代理。环境加载复用[公共读取器](https://github.com/JinPen-G/Zelo/blob/bfaa1bfe752ec2e0f10ad4a0086251dae751d524/config/environment.cjs)的公开字段白名单，正常 dev/build 会读取项目环境文件；`ai-offline` 模式关闭此环境文件读取，但仍要求真实固定包和锁。

`predev/prebuild/prelint` 会构建公共 Core 宿主依赖；`build` 还会生成 Web 产物。运行前应核对本应用 [package scripts](package.json)，这些命令不负责安装、迁移或启用生产功能。

`CRM_PROCESS_ENV=1` 仅使用显式进程配置，不读取环境文件，并强制填写 `API_PROXY_TARGET`，适用于独占本地安装与部署。常规环境文件模式仍按上面的公共读取器办理。

构建和开发沿 Vite 的 `runner` 配置加载器消费公共 `@rental-os/platform-admin/vite` TypeScript出口；原CJS环境读取器通过Node `createRequire`加载。开发服务器每次启动重新预构建实际浏览器使用的公共和CRM合同CJS出口，避免链接workspace被当作原生ESM，或同版本合同重建后仍读取旧预构建缓存。预扫描明确选择与页面相同的单CRM／双Core入口，React及ReactDOM从宿主解析同一副本，避免只扫描原HTML的单Core入口后在浏览器加载中途更换依赖批次。两者保持各自模块语义，无须改写公共SDK或补装构建依赖。

同仓源码出口经精确alias指向本树TS/TSX，保留源码HMR，不加入依赖优化的exclude：exclude会连同其内部的第三方依赖一起跳过扫描，造成浏览器加载后再次预构建。原CJS正式出口仍显式include，不因这个调整改成源码合同或跳过标准包校验。

同仓 `npm run dev` 监听后端及合同输入的实际字节；重复保存事件不会重复停服，失败输入也须字节改变才重试。构建期间有后继输入时先完成后继构建，再启动API和Web，前端页面仍沿源码HMR。此入口不迁移数据库、不播种或重置账号。

公共应用会静态读取服务身份、联邦、Webhook与连接器的路径常量，因此这四个正式合同子出口也须预构建；登记它们不选装对应服务或启用外部接入。

完成服务端准备后，依次由 SaaS 管理者登记部署准入并开通租户 CRM，由租户管理者分配 CRM 成员和业务角色。首次绑定要求租户管理者本人也有 CRM 成员分配；日常维护要求 `crm:settings:manage`。未分配时菜单与直接地址均受公共会话目录限制，服务端对每个操作重新核权。未知结果保留原操作键，仅通过原收据核对。

从 `/cores/crm/customers` 查看客户，从 `/cores/crm/opportunities` 查看商机，从 `/cores/crm/settings` 进入配置。本人客户详情还提供[客户综合时间线](../../packages/crm-core/README.md#客户综合时间线)。`/cores/crm/task-reminders` 展示当前获权的本人待办提醒。Agent 页面、持续执行和对应宿主能力属于后续实现范围。

## 验证入口

离线源码类型检查复用现有入口，不加载 Vite 配置、不读取环境文件、不启动服务或生成磁盘产物：

```powershell
node scripts/check-selected-prisma-types.cjs --deps '<已有 node_modules 绝对路径>' --mode platform --config apps/crm-admin/tsconfig.json
```

类型检查不能代替固定标准包字节检查、实际 Web 构建、浏览器登录、首次绑定和保存验收。实际宿主还需覆盖缺包/错锁拒绝、无成员分配、无设置权限、切换身份、停止 CRM 新业务、原操作收据恢复，以及与公共后台共存的路径。


双Core前端沿 rental-collaboration-main.tsx 复用底座唯一壳、会话和各自空间；源码与公共token规则见底座接入手册。
