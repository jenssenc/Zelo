# 可选 Web 客户端

客户网站与员工门店端共用会话隔离和 UIArc 视觉基础，分别从 `@rental-os/platform-client-web/customer`、`/staff` 选择入口。包根只导出浏览器辅助与类型；零 Core 底座没有反向依赖。源码出口沿现有公共 UI 包惯例交由宿主打包，不携带独立 Auth 或 Rental 业务。

新外部客户官网从 `/customer` 选择 `PublicCustomerWebsite`，同源匿名区与认证区共用原公开壳和 UIArc Provider；Provider 只从 `@rental-os/platform-admin/ui-provider` 导入，不带入管理应用。`PublicWebsitePage` 和 `pageViews` 为行业富视图插槽，Core 自行提供发布内容、真实关系和原业务。注册／短信／找回／改号／注销以及 `VerifiedPublicAction` 复用本包的公共表单。[双区模板、干净路径与代理说明](../../templates/platform-clients/public-customer-web/README.md)。

账号表单只展示当前客户政策允许的登录与注册方式；只启用短信时默认显示短信登录，不显示被关闭的密码登录。读取失败提供原读取重试，前台／BFCache恢复重新核政策，缺政策不展示可派发的表单；原申请查询独立保留。账号路径或本人邀请切换采用对应表单并释放旧输入和回调，不把注册模式带到找回密码路径，也不沿用前一份邀请；离开邀请注册页即清除其私有凭证。现有人员客户模式及 Rental 客户入口保持各自原宿主行为。

“我的申请与原结果”区分原提交完成与申请审核进度。注册和注销可按原证明查询当前处理结果、审核依据和时间；注销撤销会话后仍保留本标签最后一份受限查询入口。身份／页面世代变化或隐藏页面会清除旧进度展示，重新读取仍经服务端核权，不把本机状态当作完成依据。

[外壳](src/Shell.tsx) → [浏览器路由和原定位](src/browser.ts) → [客户端合同](../platform-client-contracts/README.md)。外壳只消费原服务投影与 Core 贡献。客户使用 `client`，门店使用 `staff`，选错受众拒绝装配。

## 显式装配

```tsx
import { createClientRuntime, createClientView } from '@rental-os/platform-client-contracts';
import { createBrowserOperationStore } from '@rental-os/platform-client-web';
import { CustomerWebsite } from '@rental-os/platform-client-web/customer';
import '@rental-os/platform-client-web/styles.css';

// session/access/contributions 来自已选 Core 的正式客户端工厂。
const runtime = createClientRuntime({ surface: 'customer-web', session, access, contributions });
const store = createBrowserOperationStore(window.localStorage, 'customer-web');
const view = createClientView(runtime, store);
// React 宿主：<CustomerWebsite view={view} brand={{ name: '已核租户品牌' }} />
// 卸载顺序：root.unmount(); view.dispose(); runtime.dispose();
```

员工宿主改为 `staff-web`、独立存储命名空间与 `StaffWeb`。连接多个 API 来源时也应分别指定命名空间；Rental 模板已自动包含端、API 来源及 tenantCode。上述变量须由原宿主提供，缺失时不要创建恒真授权或虚构账号。固定 Rental 工厂及其独立页面/动作/收据准入接线见 [客户端模板](../../templates/platform-clients/README.md)。`brand` 为已核品牌文本和合法十六进制主色；不接受原始 HTML、外链脚本或模型指定地址。

## 页面行为

- 客户导航置顶；门店采用工作范围与导航侧栏，窄屏转为纵向。公共配色、字体和翻译沿 `platform-admin` 正式窄出口复用。双区官网共享原语言／外观／反馈 Provider，但不采用管理员身份、请求或后台权限；普通历史单区外壳继续使用自己的语言和外观状态。
- 搜索交 Core 读取；扫码枪可直接输入并确认。相机扫码为微信原入口；Web 不承诺收银硬件或相机权限兼容。扫码结果只能进入已登记路由。
- 所有控件至少 48px 高，支持键盘、明确焦点和中英切换。列表、空态、加载、拒绝、停用、不可用、原结果待核分开显示。Core 文本按原事实展示，不翻译业务内容。
- 原单区路由 hash 只携带页面与业务定位；双区官网使用登记的干净路径，邀请片段读取后移除。两者都不采用 URL 中的身份／租户／地点。导航只列登记入口，详情按原登记参数进入。直接进入仍经过同一当前准入。会话变化同步清私有页面、输入与搜索；隐藏或 BFCache 离开时清展示并取消读取，恢复前台先核原会话。公开浏览只保留明确允许的路径和筛选，不保存证明或私有内容。
- 动作需展开确认；有待核原操作时仅可读取原结果。持久存储无法写入时不派发。取消请求、退出、弱网和失应答均不自动重发。原收据独立于普通页面停用检查，是否可读仍由当前权威决定。

宿主必须订阅原撤权/Core停用事件，更新会话权限修订或调用 `runtime.invalidate()`。这个通知不能替代请求前后及服务端的当前复权。原请求运输与 Auth 采用必须遵守 `ClientLifetime`；通用 UI 无法修复原 Auth 在旧响应中错误地保存令牌。

公共账号客户网站可单独选择[公共客户浏览器会话](../platform-client-auth-web/README.md)，使用同版正式 Auth 与共享 HTTP；原 Rental 模板继续使用其原客户/员工适配。`password_required` 状态显示公共改密表单并阻止加载业务，确认不一致时定位确认字段；采用前和提交前仍核原寿命。密码只留本次表单／请求，不写业务缓存。账号错误、限流、改密未确认和退出撤销未确认分别提供恢复提示。只有服务端确认改密并返回有效会话才进入业务；失应答要求重新登录核对，不自动重发。

双区官网在原注册表单旁打开协议阅读侧栏，调用同一份已登记公开页面的读取器与视图；不改路径、重建表单或缓存密码。读取失败可以重试，关闭恢复焦点，是否同意仍由客户明确勾选。未登记的协议没有任意 URL／HTML 兜底。单独消费 `ExternalCustomerAuth` 的宿主可通过 `renderAgreement` 接入同样的原位阅读；未提供时保留普通协议导航。公开页面读取器的同步异常和异步失败均进入可恢复的不可用状态。换账号、隐藏页面和恢复前台仍沿原私有寿命规则清理，原位阅读不放宽这些边界。

## 构建与实际边界

准备锁定依赖后运行 `npm run build -w @rental-os/platform-client-web`（源码包类型检查），实际浏览器制品由所选 Web 模板的 Vite build 生成。根 `build` 不自动选择客户端。只读依赖类型核对和进程内冒烟不代表真实 Rental 服务接通，也不替代微信开发者工具和真机证据。

业务读写与缺件由所属 Core 沿其正式接点适配；当前 Rental 源码在本仓，固定历史模板仍保留原来源。没有真实会话、当前准入或普通动作收据时保持不可用；禁止通过管理员会话、模拟数据或查询当前对象状态来冒充原收据。
