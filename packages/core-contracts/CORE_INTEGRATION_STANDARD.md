# Zelo 底座 · Core 强制接入规范（Hard Integration Standard v1）

> **权威性声明**：本规范是所有业务 Core（第一方同仓 Core、独立仓 Core、第三方扩展包及编码 AI）接入 Zelo 底座的**单一强制红线总纲**。
> 详细实现背景与接口说明见 [Core 接入契约手册](README.md)、[公共后台接入说明](../platform-admin/README.md) 与 [AI 服务端执行边界](../ai-native-server/README.md)。
> **所有标注为 `MUST` / `MUST NOT` 的条款均为硬性红线**：`STD-01` ~ `STD-08` 由自动化门禁 `npm run core:gate` 静态与导出契约强阻断（`STD-09` 静态受众声明亦在 `STD-03` 中强制校验）；`STD-09` 运行时跨受众隔离与 `STD-10` 多态实页/负例恢复为交付验收强阻断。违反任一硬条款的 Core 不得合并、打包、装配或上线。**

---

## 总则：不可逾越的权责红线

| 边界项 | 唯一权威归属 | 硬性红线（零例外） |
| --- | --- | --- |
| 身份、登录、会话、租户与 RBAC | **底座**（`platform-server` / `platform-admin/runtime`） | Core **MUST NOT** 自建登录、token 存储、`axios.create` 刷新链路，或采信客户端/模型传入的身份、租户、角色与权限字段。 |
| 后台外壳、导航、顶栏、主题、中性色 | **底座**（`platform-admin`） | Core **MUST NOT** 改写侧栏、52px 顶栏、16px 顶距、`.workspace-main-panel`、全局主题变量或公共组件内部样式。 |
| Agent 工作台、模型网关、预算单账、审批与原收据框架 | **底座**（`ai-native-*` / `platform-admin`） | Core **MUST NOT** 直连模型厂商 SDK、复制第二套聊天壳/执行账/计费逻辑、或绕过审批与幂等边界执行写入。 |
| 行业对象、状态机、计价、对象/字段 ACL、SQL 表与迁移 | **业务 Core** | 底座 **MUST NOT** 反向导入任何业务 Core 或内置行业表；Core **MUST NOT** 修改底座表或跨 Core 直接读写他包表与源码。 |
| 跨 Core 对象引用与协作 | **契约层**（`@rental-os/core-contracts`） | 引用 ≠ 权限。跨 Core 寻址只允许使用 `CoreObjectReference` 与显式协作映射，每次读写须实时复核双侧 ACL。 |

**门禁执行命令**（提交、发包、CI 必跑）：

```sh
# 1. 单 Core 强硬门禁检查（静态源码 + 清单 + 路由/AI/前端/样式红线）
npm run core:gate -- packages/<your-core>

# 2. 单 Core 含已构建 dist 导出契约全量强检（校验 HTTP / OpenAPI / AI / Events / Server 导出契约与 Admin 入口红线）
npm run core:gate -- packages/<your-core> --verify-exports

# 3. 打包前标准发布包强检（路径/软链/SHA-256/版本兼容/OpenAPI）
node packages/core-contracts/dist/check.js <unpacked-core-dir> --host <host-versions.json> --json

# 4. 全仓所有 Core + 零 Core 底座纯净度总检
npm run core:gate -- --all --verify-exports
```

退出码：`0` = 全部硬性门禁通过；`1` = 存在硬性红线违规（阻断）；`2` = 命令用法或运行环境错误。

---

## STD-01 · 清单、标识、版本与包准入

- **唯一契约**：[src/manifest.ts](src/manifest.ts)（`CoreManifestSchema.strict()`）、[src/package.ts](src/package.ts)（`inspectCorePackage`）、[src/compatibility.ts](src/compatibility.ts)（`checkCoreCombination`）。
- **MUST**：
  1. 必须提供符合 `CoreManifestSchema`（`manifestVersion: 1`）的 `core.manifest.json`，`id` 为小写字母、数字和单个连字符（如 `crm`、`example-tickets`），不得复用品类编码或已有 Core ID。
  2. 版本号必须为精确三段式数字（如 `1.2.0`）；兼容范围必须使用 `{ minInclusive, maxExclusive }`，不得使用 `latest`、`^`、`~` 或预发行标签。
  3. 所有业务权限必须在 `manifest.permissions` 提前声明，最终权限码统一为 `<coreId>:<resource>:<action>`。
  4. `scope` 必须显式声明为 `{ kind: "tenant" }` 或 `{ kind: "container", containerType, tenantScope?: true }`；未显式声明 `tenantScope: true` 时，容器缺失必须拒绝，禁止扩大为全租户范围。
  5. 发布包必须包含 `core.manifest.json`、`README.md`、`LICENSE`、`CORE_GUIDE.md` 及所有声明的 `entries` / `assets` / `data.migrations`，且经 `check.js` 零错误通过。
- **MUST NOT**：
  - 禁止在包内包含符号链接 / junction、上级路径 `..`、绝对路径、`.git`、`node_modules` 或真实 `.env`。
  - 禁止跳过「部署准入（SaaS） → 租户开通（SaaS） → 成员分配（租户） → 业务绑定与就绪」四级独立门禁。
- **门禁阻断码**：`STD-01-MANIFEST-INVALID`、`STD-01-MANIFEST-MISSING`、`STD-01-PACKAGE-INVALID`、`STD-01-COMPATIBILITY-INVALID`。

---

## STD-02 · 数据主权、SQL 迁移与幂等收据

- **唯一契约**：[src/manifest.ts](src/manifest.ts)（`CoreDataContractSchema`）、[src/deployment.ts](src/deployment.ts)（`createCoreMigrationDeployment`）、[src/lifecycle.ts](src/lifecycle.ts)。
- **MUST**：
  1. 每个 Core 独占自身数据库表与前向原始 SQL 迁移文件，并在 `manifest.data.migrations` 中逐一登记 `id`、`file` 与精确 `sha256`。
  2. 派生表名、索引名与约束名长度不得超过 PostgreSQL **63 字节**（UTF-8）上限，且以 `core_<core_id>_` 或本 Core 唯一命名空间隔离。
  3. 所有有副作用的写操作必须绑定唯一原操作键（`operationId` / `idempotencyKey`）与服务端原操作收据表；超时、断线或 5xx 等 `unknown` 结果**只允许按原键只读核对收据**。
- **MUST NOT**：
  - 禁止 Core 迁移 SQL `CREATE` / `ALTER` / `DROP` / `TRUNCATE` / `DELETE` / `UPDATE` 底座公共表（如 `"Tenant"` / `"User"` / `"Role"` / `"Permission"` / `"OperationLog"`、`auth_sessions`、`tenant_subscriptions`、`_prisma_migrations` 及 `platform_*` / `ai_*` / `commerce_*` / `automation_*` / `collaboration_*` / `federation_*` / `webhook_*` 等公共控制与基础设施表）或其他 Core 的业务表。
  - 禁止修改已发布的旧迁移文件；禁止在超时后换新操作键自动重试写操作；禁止把“缺少支付/金额记录”当作 `0` 或未支付。
- **门禁阻断码**：`STD-02-MIGRATION-UNDECLARED`、`STD-02-MIGRATION-CHECKSUM`、`STD-02-PLATFORM-TABLE-MUTATION`、`STD-02-SQL-IDENTIFIER-TOO-LONG`。

---

## STD-03 · 后端 HTTP 路由、鉴权与 OpenAPI 三方闭环

- **唯一契约**：[src/http.ts](src/http.ts)（`CoreHttpContributionSchema`、`registerCoreHttpRoutes`）、[src/openapi.ts](src/openapi.ts)（`CoreOpenApiContributionSchema`、`checkCoreOpenApi`）、[platform-core-http-access.ts](../platform-core-host/src/platform-core-http-access.ts)。
- **MUST**：
  1. **唯一路径前缀**：所有新 Core 后端接口必须挂载在 `/api/cores/<coreId>/...`（Nest `@Controller("cores/<coreId>")` 或等价常量），禁止通配符、正则路由、外部 URL 及重复路径参数。
  2. **单源路由表**：必须由单一路由定义导出 `CoreHttpContribution`（如 `create<Core>HttpContribution()`），明确每条路由的：
     - `method` 与规范 `path`；
     - `audiences`（`operator` / `staff` / `client`）；
     - `permissions`（每项必须已在 `manifest.permissions` 中声明）；
     - `purpose`（`business` 或 `original_receipt`；`original_receipt` 只允许只读方法且 `startsNewBusiness: false`）；
     - `startsNewBusiness`（停新后立即阻断新增业务，同时保留受控只读收据）。
  3. **三方强闭环**：
     - 宿主通过 `registerCoreHttpRoutes([{ manifest, contribution }])` 登记，静态段与参数段重叠、同 `(method, audience)` 冲突或引用未声明权限**直接整包拒绝**。
     - Nest `@Controller(...)` 实际暴露的每一条路由，必须能在 `CoreHttpContribution` 中找到唯一登记项（运行时未登记路径同样默认 403 Fail-Closed）。
     - `openapi.json`（`entries.openapi`）必须由同一请求/响应 Schema 生成，路径、方法、`<coreId>.` 命名空间与本地 `$ref` 与 `CoreHttpContribution` 保持一致。
  4. **主体与事务复权**：Controller 只能从宿主注入的 `CorePrincipalAccessor`（ALS / `PlatformPrincipalAuthority`）获取当前已验证身份，写提交须在事务内锁读复核权限与对象范围。
- **MUST NOT**：
  - 禁止绕过全局 Guard 新增“无登记后门路由”或空权限兜底放行；面向匿名访客的专用公开站点端点必须隔离在独立 `@Controller("cores/<coreId>")` 下的 `/cores/<coreId>/public/...` 且显式声明 `Cache-Control: private, no-store`，禁止与已认证业务路由混装。
  - 禁止从请求体 `tenantId` / `userId` / Header 伪造主体；禁止在 OpenAPI 中声明未实现的假路由或引用其他 Core 的私有 schema。
- **门禁阻断码**：`STD-03-CONTROLLER-NAMESPACE`、`STD-03-WILDCARD-ROUTE`、`STD-03-HTTP-CONTRIB-MISSING`、`STD-03-HTTP-REGISTRY-INVALID`、`STD-03-UNREGISTERED-ROUTE`、`STD-03-PUBLIC-ROUTE-UNPROTECTED`、`STD-03-OPENAPI-INVALID`、`STD-03-OPENAPI-DRIFT`。

---

## STD-04 · 前端路由注册、动作槽与公共外壳独占

- **唯一契约**：[src/admin.ts](src/admin.ts)（`CorePageDescriptorSchema`、`registerCoreAdminPages`、`resolveCorePageLocation`）、[src/navigation.ts](src/navigation.ts)、[packages/platform-admin/src/core/README.md](../platform-admin/src/core/README.md)。
- **MUST**：
  1. **唯一前端路径**：Core 后台入口必须导出 `CoreAdminContribution`，由宿主经 `registerCoreAdminPages` 统一注册到 `/cores/<coreId>/...`。
  2. **元信息强校验**：每页必须声明唯一 `id`、规范 `path`、双语 `title`、清单内已声明的 `permissions`；面包屑 `parent` 不得缺失或循环；配置页声明 `purpose: "configuration"`；独立原记录读页声明 `purpose: "original_read"`，普通页的 `originalReadPage` 必须指向同 Core 的 `original_read` 页且保留完全一致的路由参数。
  3. **动作与导航**：页面主按钮与正文动作必须经 `@rental-os/platform-admin/core` 的 `CorePage` / `CorePageActions` 声明（仅限 `navigate` / `open` / `command` / `save` 四类，每页最多一个 `primary`）；跨页跳转必须经 `resolveCorePageLocation` 校验。
  4. **请求与表单生命周期**：所有业务 API 调用必须走 `useCoreRequest()` 或宿主唯一 `runtime.request`（写操作显式设置 `retryAuthentication: false`）；表单保存复用 `useCoreForm` / `SaveButton` / `UnsavedChangesGuard`，对象或会话代次切换必须中止旧请求并清空失效表单。
- **MUST NOT**：
  - 禁止 Core 自行创建 `BrowserRouter` / `createBrowserRouter`、渲染第二套 `PlatformShell` / `BusinessShell`、或通过 `window.location.href` 绕过受控导航。
  - 禁止把前端菜单隐藏或按钮 `disabled` 当作服务端授权。
- **门禁阻断码**：`STD-04-ADMIN-CONTRIB-INVALID`、`STD-04-PRIVATE-ROUTER-OR-SHELL`、`STD-04-UNSAFE-WINDOW-NAV`。

---

## STD-05 · 前端 UI 出口白名单、样式隔离与中性色红线

- **唯一契约**：[packages/platform-admin/AGENTS.md](../platform-admin/AGENTS.md)、[packages/platform-admin/src/components/ui/index.ts](../platform-admin/src/components/ui/index.ts)、[packages/platform-admin/src/app/designTokens.ts](../platform-admin/src/app/designTokens.ts)。
- **MUST**：
  1. **正式 SDK 出口白名单**：Core 后台代码只能从包公开声明的非 `./source/*` 正式子出口导入底座能力（高频入口如下，完整清单以 `packages/platform-admin/package.json` 公开 `exports` 为准）：
     - `@rental-os/core-contracts`（及其非 Node 公开子出口如 `/ai`）
     - `@rental-os/platform-contracts`
     - `@rental-os/platform-admin/core`、`/ui`、`/native-ui`、`/shell`、`/runtime`、`/files`、`/forms`、`/motion`、`/locale`、`/theme`、`/styles`、`/application`、`/record-detail.module.css`（及按需公开业务域出口如 `/access`、`/collaboration`、`/messaging`、`/notifications`、`/business-components`、`/automation` 等）
  2. **样式作用域与语义 Token**：普通 CSS 的每个选择器须以 `.<coreId>-` 开头（如 `.crm-sales-board`）；`*.module.css` 使用局部类。允许用 `:root[data-theme="dark"] .panel` 或 `:global([data-reduced-motion="true"]) .panel` 读取宿主状态，禁止用全局类、编译后的组件类名或 `[class*=…]` 覆写公共展示。展示差异在底座适配层处理（如[聚光网格](../platform-admin/src/components/presentations/spotlight/integration.css)）。布局消费底座语义变量（`--surface`、`--surface-raised`、`--foreground`、`--text-secondary`、`--border`、`--space-*`、`--rental-ui-radius-*`）。
  3. **中性色严格等值（`R = G = B`）**：浅色与深色模式下的背景、表头、卡片、边框、普通文字、次文、图标、阴影和选中态均必须保持等值灰阶（`R = G = B`），绝不允许蓝灰/暖灰偏色或主色混底。
- **MUST NOT**：
  - **严禁**导入、重导出或动态加载 `@rental-os/platform-admin/source/*` 内部兼容路径，或通过相对路径穿透进入 `packages/platform-admin/src/*`。
  - **严禁**从第三方 UI 组件库值导入、转发或动态加载控件。包括 Ant Design 布局件在内，统一走底座 /ui；纯类型引用可用 import type。脚手架、工作区和交付包采用[同一检查器](src/admin-policy.ts)。
  - **严禁**手写按钮、表单、输入框、表格等受管控件，或用普通节点模拟点击。卡片、日历、排程等使用 [ContentAction](../platform-admin/src/components/ui/ContentActions.tsx) 和底座 Button 的 presentation；业务可计算条带坐标，不得自设控件皮肤、交互状态、内部类或选中颜色。组件缺口先在底座补齐。
  - **严禁**在 Core `admin/` 中调用 `axios.create`、直接操作 `rental_os_access_token` 或手写 `Authorization: Bearer`。
  - **严禁**在 Core CSS 中覆写 `:root` / `html` / `body` 底座 token、修改 `.workspace-main-panel` / `.platform-shell` / `.business-shell` / `.ant-layout*` / `.ant-btn*` / `.arc-btn*` / `.arc-form*` 公共类，或在样式属性/自定义 CSS 变量中硬编码偏色中性灰（如 Tailwind Slate/Cool Gray/Zinc/Stone 及常见冷灰 `#f8fafc`、`#f5f7fa`、`#e2e8f0`、`#64748b`、`#1e293b`、`#334155` 等）。
- **门禁阻断码**：`STD-05-INTERNAL-SOURCE-IMPORT`、`STD-05-RAW-ANTD-MANAGED`、`STD-05-PRIVATE-HTTP-AUTH`、`STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE`、`STD-05-NEUTRAL-COLOR-TINT`、`STD-05-PRIVATE-CONTROL`、`STD-05-UI-LIBRARY`、`STD-05-CONTROL-OVERRIDE`。

---

## STD-06 · Agent 岗位、技能与工具暴露强制规范

> 核心原则：**底座统一拥有 Agent 主工作台、业务页「问 Agent」右栏、模型网关、预算单账、审批与原收据框架；业务 Core 只按标准契约暴露“岗位目录 + 强类型受控能力 + 刚性检查点 + 业务页对象引用”，绝不自建 Agent 平台。**

- **唯一契约**：
  - 服务端能力与岗位目录：[src/ai.ts](src/ai.ts)（`defineCoreAgentDirectory`、`CoreAiContributionSchema`、`parseCoreAiContribution`、`recoverableCoreAiCapabilities`）
  - 服务端装配：[src/server.ts](src/server.ts)（`registerCoreServers`）与 [packages/ai-native-server/README.md](../ai-native-server/README.md#agent-service-boundaries)
  - 前端工作台与业务页引用：[packages/platform-admin/src/features/workbench/agent-contributions.tsx](../platform-admin/src/features/workbench/agent-contributions.tsx)（`PlatformAgentContribution`、`assembleAgentContributions`）、[agent-reference-registry.ts](../platform-admin/src/features/workbench/agent-reference-registry.ts)、[packages/platform-admin/README.md](../platform-admin/README.md#agent-contributions-v1)

### 6.1 服务端技能暴露（MUST）

1. **单源岗位目录（前后端共用）**：必须使用 `defineCoreAgentDirectory({ version: 1, coreId, assistants })` 声明岗位与技能列表（自动深冻结）：
   - 岗位 `id` 在整个宿主内必须全局唯一（`registerCoreServers` 自动拦截跨 Core 岗位 ID 冲突）；
   - 每个技能 `id` 在本 Core 内只能归属一个默认岗位（最多 64 岗、每岗最多 64 技能）；
   - 所有名称、描述及多语言翻译不可为空白。
2. **能力与工具声明（`CoreAiContributionSchema.strict()`）**：
   - 必须通过 `parseCoreAiContribution(manifest, contribution)` 校验，并在 `manifest.entries.ai` 中显式声明入口，版本与 `manifest.version` 严格一致。
   - 每个能力 `id` 必须遵循 `<coreId>.<domain>.<action>`（至少三段），`tool: { code, version }` 在贡献内唯一，且必须提供真实可 `.parse()` 的 Zod `inputSchema` / `outputSchema`。
   - 所有能力与模板引用的 `permissions` 必须全部在 `manifest.permissions` 中声明。
3. **写能力防失控铁律（Fail-Closed）**：
   - `effectLevel` 严格分级：`read` | `simulate` | `draft` | `commit`。
   - **任何 `draft` 或 `commit` 能力，MUST 同时声明 `idempotencyPolicy` 和指向同一贡献及同一模板内已登记准确版本 `effectLevel: "read"` 能力的 `reconcileRead`**；缺少只读恢复链或形成循环的写能力会被 `recoverableCoreAiCapabilities` 自动裁除。
   - **刚性检查点双向锁定**：`checkpoints` 引用的能力必须在 `capability.preconditions` 反向声明该检查点，反之亦然，单向声明直接拒装。
   - **模板与企业只收不放**：`presets` 包含写能力时必须包含其 `reconcileRead` 能力；能力为 `approvalPolicy: "mandatory_proposal"` 时模板必须保留在 `requireApprovalFor` 中；企业配置只能收紧工具/模型/资源上限/范围，绝不能放宽。
   - **正式会话不可变绑定**：接入正式对话的模板必须声明 `conversationScene: { code, version }`，会话创建事务内生成 `CoreAiConversationBinding`，后续轮次与工具调用按准确模板版本与摘要复核。

### 6.2 前端工作台与业务页「问 Agent」挂载（MUST）

1. **统一贡献入口**：通过 `PlatformAgentContribution`（`version: 1`）挂载到 `createPlatformAdminApplication({ agentContributions })`，复用同一份 `agentDirectory`；中英文切换不得改变岗位 ID、技能列表、手动办理页或委托触发结构。
2. **四类合规接入形态**（按需提供，缺件自动降级回手动 GUI）：
   - **只读原任务**：提供 `taskSources`（绑定已登记静态任务页，只读摘要，无执行回调）。
   - **资料核对 / 显式交办面板（`preparations`）**：
     - 普通核对：精确绑定 1 个 `read` 且无审批工具；
     - 显式交办（`assignment`）：精确绑定 3 个本 Core 工具（`read` 核对 + `commit` 强制 `mandatory_proposal` 写入 + 对应 `read` 原收据）及唯一 `taskSources`。
   - **正式会话与历史（`conversation`）**：`bindings` 按 `(presetId, templateVersion?, scene)` 显式绑定，历史经 `AgentConversationHistory` 与原接口复权，不得伪造历史或跨 Core 代答。
   - **业务页对象引用（`references` + `CoreAgentReference`）**：
     - 必须在 `PlatformAgentContribution.references` 显式登记 `{ pageId, kind: "record" | "setting", resourceType, skills }`（不声明即默认封闭引用）；
     - 页面仅在已获权记录/设置旁挂载 `CoreAgentReference`，`facts` 最多 6 对已展示的非敏感纯文本，切换对象/修订/撤权立即卸载。

### 6.3 Agent 领域绝对红线（MUST NOT）

- **严禁**在 Core 中直接导入模型厂商 SDK 或编排框架（`openai`、`@anthropic-ai/sdk`、`@google/genai`、`@google/generative-ai`、`langchain`、`@langchain/*`、`@ai-sdk/*`、`ai`）绕过底座唯一 Model Gateway 与财务预算单账。
- **严禁**新 Core 在 `PlatformAgentContribution` 中使用已废弃的旧 `assistants` 回调（无 `agentDirectory`），或在宿主/后台中混用旧全局 `agentWorkspaceChat` / `assistantHistory` / `agentPage`（注：`PlatformCoreAdminContribution.agentTaskSources` 为 Core 向宿主提供原任务来源的正式钩子，不等同于已废弃的宿主级全局混用）。
- **严禁**从页面 DOM 扫描、传递整行对象/隐藏列/凭据/原始密码/身份证号到 `CoreAgentReference`（含 `label` 与 `facts`），或让前端右键菜单/按钮直接发起模型调用或业务写入。
- **严禁**在缺少真实执行器、权限、预算或审批证据时使用恒真 adapter、mock 或静态假数据伪造成功。
- **门禁阻断码**：`STD-06-PRIVATE-MODEL-SDK`、`STD-06-AI-CONTRACT-INVALID`、`STD-06-AI-AGENT-DIRECTORY-MISSING`、`STD-06-AI-RECONCILE-BROKEN`、`STD-06-ASSISTANT-ID-COLLISION`、`STD-06-LEGACY-AGENT-API`、`STD-06-SENSITIVE-AGENT-REF`。

---

## STD-07 · 事件、自动化与跨 Core 隔离

- **唯一契约**：[src/events.ts](src/events.ts)（`CoreEventContributionSchema`）、[src/automation.ts](src/automation.ts)、[src/reference.ts](src/reference.ts)（`CoreObjectReference`）、[src/collaboration.ts](src/collaboration.ts)。
- **MUST**：
  1. 领域事件必须按精确 `coreId + implementationVersion` 单次登记，单 Core 不超过 `CORE_EVENT_DEFINITION_LIMIT`（256），每条事件显式声明 `readPermissions` 与标量投影字段（≤ 32 字段）。
  2. 跨 Core 引用只使用 `CoreObjectReference`，读写时重新校验双侧实时权限。
- **MUST NOT**：
  - **严禁**业务 Core 通过包依赖或相对路径直接导入另一个业务 Core 的源码（`packages/<other>-core`）。
  - **严禁**底座公共包（`packages/platform-*`、`packages/core-*`）反向依赖或导入任何业务 Core。
- **门禁阻断码**：`STD-07-CROSS-CORE-IMPORT`、`STD-07-PLATFORM-IMPORTS-CORE`、`STD-07-EVENT-CONTRACT-INVALID`。

---

## STD-08 · 服务端生命周期贡献

- **唯一契约**：[src/server.ts](src/server.ts)（`CoreServerContribution`、`registerCoreServers`、`defineCoreInitializer`）。
- **MUST**：
  1. 必须实现 `resolveScope`（验证当前主体的租户/容器归属与绑定）与 `readReadiness`（真实读取配置就绪状态，缺项返回 `configuration_required`，不可用返回 `unavailable`）。
  2. 需要初始业务事实时使用 `defineCoreInitializer(schema, fn)` 在宿主事务锁内初始化一次；支持安全下线评估时实现 `assessRemoval`。
- **MUST NOT**：
  - 禁止用恒真 `resolveScope` / `readReadiness` 跳过真实授权或绑定核查；禁止在 `registerCoreServers` 注册阶段产生任何数据库写入或网络副作用。
- **门禁阻断码**：`STD-08-SERVER-CONTRACT-INVALID`。

---

## STD-09 · 多受众隔离（Operator / Staff / Client / Service）

- **唯一契约**：[src/http.ts](src/http.ts)（`audiences`）、[src/service-identities.ts](src/service-identities.ts)、[packages/platform-client-contracts/README.md](../platform-client-contracts/README.md)。
- **MUST**：每条 HTTP 路由与 AI 任务权威必须显式限定受众分面（运营 `operator`、员工 `staff`、客户 `client`、服务身份）。
- **MUST NOT**：严禁向外部客户、企业成员或供应商复用内部运营会话或发放后台角色；服务身份不得代具体员工执行人工审批。

---

## STD-10 · 交付验收与强硬门禁清单

任何新 Core 或存量 Core 变更在交付前，必须**分别验证并记录**以下 5 层结果（源码通过 ≠ 类型通过 ≠ 实页通过 ≠ 真实业务通过）：

1. **强硬门禁全过**：`npm run core:gate -- packages/<core> --verify-exports` 退出码为 `0`（0 条硬性错误）。
2. **标准包静态准入**：`node packages/core-contracts/dist/check.js <core-dir> --host <host.json> --json` 退出码为 `0`。
3. **零 Core 底座纯净度**：`npm run core:gate -- --check-base` 退出码为 `0`，且 `npm run test:admin`、`npm run lint` 通过。
4. **多态实页验证**：在真实已登录宿主中核验浅色 + 深色两态中性色 `R = G = B`、桌面 `1440×900` + 移动端 `390×844` 无横向溢出、0 控制台 `FormContext` / `useForm` / 废弃警告。
5. **安全负例与恢复验证**：实测未授权/跨租户/跨空间拒绝（403）、停新后新建被拒且原收据可读、写操作失应答后按原操作键查证收据无重复写入；接入 Agent 的 Core 额外核验缺模型/撤权/审批拒批后的状态一致性。
