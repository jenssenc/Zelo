# 公共平台工具页面

手机清单与寄件页复用[紧凑列表切换](../../components/ui/data-table/useCompactList.tsx)。每行保留名称、编码、模块、项目数、更新人及原编辑或待核对状态，可在同一查询内回完整表格选择列。

有工具维护权限的企业成员可从「企业管理 → 平台工具与治理」进入原 `/platform/tools`。字典、编号和基础设施各按既有权限展示。仅有个人筛选预设不增加菜单，SaaS 仍使用自己的治理入口。手机字典编辑占满可用宽度，取消后可选择继续编辑或放弃本次修改。

[字典清单](DictionaryWorkspace.tsx)区分空表、筛选无匹配和刷新失败。刷新失败时暂停从旧清单新开编辑。[编辑窗](DictionaryEditor.tsx)将个人输入与原版本逐字段比较，保留手改内容时沿用同事更新的其余字段。冲突解除后仍需本人确认保存。保存结果不明时只按原操作核对，清单刷新失败不重复提交。

本模块持有原平台治理和文件与任务两组页面：字典、编号、筛选预设、文件、打印任务、异步任务和通知记录。原后台和公共宿主使用同一组件、当前会话、请求、缓存、语言及 UIArc 适配。[模块出口](index.ts) · [宿主端口](../../runtime/index.ts) · [字典与编号服务](../../../../platform-server/src/modules/platform-tools/README.md)

| 入口 | 用途 |
| --- | --- |
| [页面及页签](PlatformToolsPage.tsx) | `PlatformToolsPage` 提供公共页面，`usePlatformToolsTabs()` 返回 `items` 与 `overlay` 供原治理页签嵌入 |
| [客户端](client.ts) | 保留原方法并增加本人字典操作结果读取，读取传递取消信号，写入等待真实 Promise |
| [可见性](platformToolsAccess.ts) | 原 `/platform/tools` 路径和各自权限，SaaS 账号显示原租户工具说明并且不发起租户查询 |
| [双语词条](messages.ts) | 原英语值与新增错误/刷新提示，供两个宿主语言表合并 |

原 [平台工具页](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/admin/src/features/platform/PlatformToolsPage.tsx) 再导出同一完整页面。原 [API](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/admin/src/api/platformOps.ts) 的十九个对应方法委托公共客户端。[公共应用接点](../../application.tsx)

字典页保留原四个组信息字段，编辑已有组时保留原字典项数组。新组通过原 Form.List 输入首个字典项的编码、显示名称、值、排序、启停和备注，空编码/名称/值沿原表单和服务端校验拒绝，零 Core 租户可从空列表创建第一组字典。编号页保留原编码、名称、模块、前缀、日期格式、流水长度、重置周期与启停字段。编号表单没有当前流水编辑控件，保存省略该字段，由服务在事务锁内保留最新流水。

筛选预设保留原作用域、名称、说明、JSON 和默认开关；文件保留业务归属、名称、MIME、大小和上传场景；打印保留文档类型、模板及业务归属；异步任务保留类型、业务归属及计划时间。沿原 600 宽侧窗或对话框、表格列、默认值、状态和操作图标。文件提供方、打印及作业是否实际可执行由服务端决定，页面不补造成功。

字典和编号沿各自原权限；文件与任务沿 `tenantMembership` 的全租户 `system:integration:manage` 投影。筛选预设是已登录租户用户的自助设置，不因此给所有用户新增工具导航。服务端仍须复验当前主体、租户、数据范围及文件 ACL。[原消息权限投影](../messaging/messagingAccess.ts)

查询键包含当前会话代次，各工具分别判定原权限后启动查询，读取错误通过原 QueryState 反馈。保存按钮和回车共用单个 Promise。编号表单沿用 `useServerFormSync`。取号保留原链接按钮，取得服务端结果后显示可复制编号，再刷新当前流水。

[字典清单](DictionaryWorkspace.tsx)与[编辑器](DictionaryEditor.tsx)共用同一企业与成员会话。提交带原版本和操作编号。版本冲突时保留表单，逐项比较名称、模块和说明，未手改的字段采用最新值。选择保留个人修改后仍需明确保存。结果未知时仅在[当前标签](dictionaryOperations.ts)保留原编号和字典编码供核对，未查到原结果不能重新提交。新界面与支持原操作读取的服务成对使用。已确认保存但清单未刷新时只刷新清单。

字典页签显示本次已获权清单的实际总数，不随本地筛选缩减。失权或无法读取时撤下数字。

全部十一个写方法设置 `retryAuthentication: false`，401直接返回本次失败，不刷新凭据后重发写入；八个读取方法仍可沿原会话刷新重读。网络结果不明按原设置、文件或作业事实核对，不自动补发写入。实际请求范围见[客户端](client.ts)：`/platform/dictionaries`、`/platform/number-rules`、`/platform/filter-presets`、`/files`、`/notifications/templates`、`/notifications/logs`、`/jobs`、`/jobs/print` 及各自明确的子操作。HTTP 宿主必须沿[公共服务装配](../../../../platform-server/src/platform-server.module.ts)接通相同路径。

定向验证复用[既有源码加载入口](../../../../../tests/admin-work-order-board.test.cjs)，核对接口、取消信号、失败 Promise、原页签与字段、当前权限、单次提交及旧回调拒绝。类型和离线组件夹具各有边界；浏览器、Portal、实际回车/快速点击、窄窗口、完整主题和真实接口继续在原宿主验收。[项目规则](../../../../../AGENTS.md#修改验证与交付) · [Core接入手册](../../../../core-contracts/README.md#五步快速接入)
