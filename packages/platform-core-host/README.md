# 公共平台与 Core 宿主

客户网站采用公共租户账号时，从 `/client-access` 选择 [composePlatformClientCoreHttpAccess](src/platform-client-core-http-access.ts)，配合[显式客户认证与 Guard](../platform-server/src/modules/client-auth/README.md)。它复用原 Core 授权／成员／部署和统一期限，领域客户关系及提交点仍由 Core 核验，不将 `client` 转换成 `operator`。

`@rental-os/platform-core-host` 把标准 Core 授权、绑定和 HTTP 接到真实公共身份、当前角色、有限数据库事务、订阅与审计。它不依赖 `apps/api`、Rental、shared 行业合同或生成的 Prisma 模型。具体 Core 和所需数据观察由宿主显式选择。[正式出口](package.json) · [公共身份服务](../platform-server/README.md) · [Core 合同](../core-contracts/README.md)

## 企业工作能力配置

[公共应用工厂](src/platform-core-application.ts) 装配 [企业配置服务](src/platform-core-ai-configuration.ts)，由 [Controller](src/core-ai-configuration.controller.ts)、原 Guard 和 [正式合同/OpenAPI](../core-contracts/src/ai-http.ts) 接入五个 POST 入口，前缀为 `/api/platform/core-host/ai-configuration/`：`configurations/read`、`templates/read`、`read`、`change`、`operations/read`。需要当前租户管理员，或全数据范围及原 `system:user:manage` 权限；管理能力不授予任何业务工具权限。旧应用不提供此服务时明确返回不可用。零Core或未贡献AI的Core没有可执行模板。

已有配置目录按原租户、配置命名空间和当前版本行，以稳定 ID 游标每页最多100条投影 Core／模板版本、开关及修订；不返回人员、限制正文或操作历史。模板撤下、Core 停用或当前目录读取失败不隐藏原配置。每页重核原管理身份，校验记录归属和完整性；游标不授予权限，也不提供跨页快照保证。

[存储](src/core-ai-configuration.store.ts) 使用原 `SystemParameterSet` 的独立命名空间，原租户/主体锁先于配置锁。当前配置、不可变原操作及 `OperationLog` 在同一事务提交，原键精确定位收据。当前配置缺失但有历史记录时拒绝重新初始化。应答未知只查询原操作；原结果查询仍验证当前管理员与原提交人，不因模板卸载或后续停用而抹掉记录。此能力不新增表、迁移或业务执行账。

保存采用修订比较，核验标准模板上限、精确模板摘要以及原成员/角色的租户归属和启用状态。只关闭原开关时允许保留旧配置，避免模板缺失、Core停用或被分配人员失效阻碍停止新工作。启用或修改配置须重新核验。模板摘要包含Core实现版本和原能力/工具版本元数据；不序列化或执行 schema 对象，旧版本的实际实现仍由部署来源负责保留。

启用时，[配置服务](src/platform-core-ai-configuration.ts)对收紧后的工具集合逐项检查结果读取路径。每一步都要匹配登记版本并能到达只读终点。缺少依赖、同一版本有歧义或间接成环时，不能保存为已启用。成员目录按当前权限再次计算可用集合，单项撤权只移除它和依赖它的动作。停新及按原操作键查回执沿原路径办理。

结果读取还须覆盖上游动作声明的每种业务范围。例如写入仅限容器、原结果仅能从租户范围读取时，该组合不予启用。成员目录不会自动把容器操作提升到租户范围。已保存的旧配置按同一条件过滤受影响的动作，其他可用能力和历史读取各自复权。

`composePlatformCoreAiConfiguration(...).readMemberRestrictions(tx, reference)` 是当前operator原事务内的附加限制读取，不是HTTP授权票据。它按当前配置、明确分配、启用中的原角色、原业务权限、Core使用权与部署/订阅取交集，并保留只读核对路径。原用户投影为管理展示保留停用角色，因此这里另核角色启用状态；管理员身份本身不绕过能力分配。结果含 `executionGranted: false`，不得缓存为执行许可，不能在身份事务内调用模型或外部服务。

成员目录、原会话绑定和逐次工具检查使用同一份成员可用能力集合。每个草稿或正式动作的 `reconcileRead` 须在收紧后的模板内按准确版本找到获权的只读能力。读取项若还依赖其他读取项，须一直核至末端。缺项、版本不符或循环时撤下依赖它的动作，同模板中无关的能力仍可独立使用。历史原结果仍按原对象与历史读权核对。

同一服务的会话接点不增加 HTTP 路由或数据库写入：

- `captureConversationBinding(tx, reference)` 在当前 operator 原事务内核权，返回冻结的主体／Core／模板版本／摘要／创建时配置修订及当前限制。原会话生产者须在同一 Native 事务保存绑定和原创建收据；原键重放先读原收据，不能重新捕获或改变旧绑定。
- `readConversationRestrictions(tx, persistedBinding)` 只接原会话记录中的绑定，核当前主体和准确模板，重读启用状态、分配、权限、部署／订阅及限制。配置修订前进时采用当前限制，低于创建时修订、摘要变化或空绑定均拒绝新工作；不补造历史绑定。
- `readConversationToolRestrictions(tx, persistedBinding, tool)` 在上述检查后核实际工具代码和版本，拒绝已被企业或成员权限排除的工具。`minimumApprovalRequired` 只描述模板和企业配置的审批下限；`policy_conditional` 仍由原政策求值，返回值不证明已获批准。

这些接点只适用于原请求的当前 operator。调用方继续核原会话拥有者、AI scope／业务范围、原 Task／Run、对象／用途、批准及资源账；worker须通过原任务主体权威接入，不能伪造 ALS。绑定与限制不可跨事务缓存；受理后的模型／外部调用不能持有这些身份锁。停用后的历史和 unknown 只沿原结果读权核对，不能调用新工作接点重派。尚未由实际 Core 贡献、会话持久层和 Runner 消费时，不能视为业务对话已接通。

本人目录通过 `POST /api/platform/core-host/ai-capabilities/read` 接入原operator Guard，与五个管理员接口分开。只接收Core标识，当前租户／成员来自原会话；SaaS不可读，普通员工不要求企业配置管理权。一个Core最多64个版本模板，当前配置用一次有界SQL读取，角色与Core准入不逐模板重复检查。未装AI贡献的获权Core返回空目录；配置损坏或准入失效明确失败，不构造可用结果。

目录和`readMemberRestrictions`共用原身份锁、启用角色、成员分配、业务权限、准确模板摘要、订阅与部署准入，过滤写工具时同时保留其可读恢复工具。公共应用的可选`permissionProjection`与本人Core会话共用；选中Core必须采用原精确投影，不能用管理身份的宽权限替代空间业务权限。返回前复核同一身份和权限，目录只投影本人模板／修订／必要工具摘要及有效强制审批，不泄露分配名单，也不发执行票据。

模板已声明的 `conversationScene` 同时投影到本人目录，供[共享工作台](../platform-admin/src/features/workbench/AgentWorkbench.tsx)配对原会话消费者；没有映射则不能按模板名称猜执行场景。目录服务不加载 Runtime、模型配置或凭据，也不证明该 Web／API／数据组合已就绪。

自行组合细粒度工厂的宿主也须显式提供 `aiConfiguration` 与同实例的 `aiCapabilities: aiConfiguration.members`。[独立 CRM](../../apps/crm-api/src/assembly.ts) 和 [Rental／双 Core](../../apps/rental-api/src/assembly.ts) 已沿各自原装配接入，保留唯一绑定运行时。Rental 复用[正式权限投影工厂](../rental-core/src/core-session.ts)，按“公共主体 → 经营空间身份 → Core 授权与成员分配”顺序持共享锁；记录仅限当前事务，后续复验仍读取原权限。配置/目录服务不自动选装 AI 数据或执行器。

营运成员的只读会话在锁定角色及角色权限关系后，从 [公共主体围栏](../platform-server/src/modules/platform/platform-principal.authority.ts)按原权限主键分批持共享锁，每批最多 128 项。租户与 Rental 空间投影共用这个读法；写入用的排他锁顺序和返回前的会话、角色复核保持原路径。

实际会话/任务生产者和 Runner 尚须在创建、调用与恢复各边界消费这些限制；后台worker必须沿原任务主体权威，不伪造operator请求上下文。历史结果仍沿原结果权限读取，不用本新工作目录阻断善后。对象、用途、数据投影、审批、模型/资源政策、Gateway预算和原收据继续由原Runtime/Core裁定。此源码装配不意味着现有宿主已重启、企业管理页面已接入或真实业务流程已验收。

本人 Core 目录、范围前后复核和 HTTP 粗准入是只读事务：原主体及租户授权/成员分配使用共享锁，允许并发读取，仍阻止撤权或停用写入与本次读取交错。迁移账、物理状态、部署停新、会话及返回权限继续按当前事务实际检查，不缓存就绪或扩大事务时限。范围读取释放宿主事务后才调用 Core，HTTP 粗准入完成后才进入业务；所属 Core 的对象授权和业务写事务保持原边界。会话 `permissionProjection.project` 也必须只读、沿同一事务共享原身份锁，不能升级为排他锁或写入；Rental 使用原 `lockMemberSessionUser` 的显式共享读取模式。管理、绑定、业务写入继续使用原排他锁入口。

物理观察仍在每次调用中读取原五组结构信息，仅将本次结果按表名索引后核对，保留原顺序、重复行、完整约束与摘要。该局部索引不会跨请求、事务或部署缓存结构，也不将部署锁声明当作已应用的物理证据。

| 阅读路线 | 源码与职责 |
| --- | --- |
| 受控组合 | [应用工厂](src/platform-core-application.ts)、[Nest模块](src/core-host.module.ts)；一个实际工厂供给管理、本人目录和范围读取 |
| 真实依赖 | [窄端口](src/ports.ts)；公共主体仓储、同一SQL事务、新业务订阅政策及同事务审计 |
| 授权与绑定 | [授权](src/platform-core-management.ts)、[绑定](src/platform-core-bindings.ts)、[使用权](src/platform-core-access.ts)；复用当前主体、租户Core授权、成员分配与原绑定 |
| 部署权限登记 | [登记函数](src/platform-core-permissions.ts)只消费所选Core清单及窄Permission事务；登记业务角色可选择的精确权限，保留原ID/关联，冲突先拒绝 |
| 当前读取 | [目录](src/platform-core-session.ts)、[范围](src/platform-core-scope.ts)、[管理事实](src/platform-core-management-reads.ts)；当前角色和修订在返回前复验 |
| HTTP和资料 | [准入与OpenAPI组合](src/platform-core-http.ts)、[业务粗准入](src/platform-core-http-access.ts)、[Controller](src/core-management.controller.ts)；政策/字段沿唯一合同，具体对象和提交点仍由所属Core核验 |
| Core包管理 | [公共装配](src/core-package-assembly.ts)、[提交意图审计](src/core-package-audit.ts)、[接口资料](src/core-packages/openapi.ts)供给发现、固定发行、包预检、候选及原结果读取 |
| 移除与审计 | [移除预检](src/platform-core-removal.ts)、[审计](src/platform-core-audit.ts)；缺平台依赖读取拒绝移除，原收据的引用同事务保存 |
| PostgreSQL 17 结构观察 | 从[固定迁移](src/postgres-structure.ts)取得预期，[单次目录读取](src/postgres-physical.ts)核对持久表、列、默认值及时间精度、已声明列的枚举顺序、主键、唯一性、CHECK 与外键。持久表变为 `UNLOGGED` 表或普通列变为标识列、生成列时拒绝就绪。现有迁移使用默认列排序规则。索引核对访问方法、全部键列、默认操作符类与排序规则、排序方向和空值位置。追加表达式键会改变索引，`INCLUDE` 只增加覆盖列。CHECK 按原值比较字符串和带引号的标识符，保留截断或取整的类型转换。每次核对当前验证状态，仅在声明和目录的两份表达式原文都相同时复用上次的匹配结果。 |
| 直接消费者 | [公共宿主](../../apps/platform-api/src/core-assembly.ts)、[原组合兼容适配](https://github.com/JinPen-G/Zelo/blob/46db0945dee92ac916f7265e95948943fc8b641d/apps/api/src/modules/core-host/README.md) |

```ts
import { composePlatformCoreApplication, createPlatformCoreHttpAccess, CoreHostModule } from "@rental-os/platform-core-host";

const application = composePlatformCoreApplication({
  database, users, term, audit, catalogue,
});
const coreModule = CoreHostModule.register({ useFactory: () => application });
const access = createPlatformCoreHttpAccess(application);
```

`database` 和 `users` 是宿主实际公共存储及当前身份，`term.requireNewBusiness` 消费真实统一订阅规则，`audit` 在同一事务保存关联，`catalogue` 是固定受控服务和真实物理 / 迁移观察的目录。字段从端口源码读取。Core 新增只在自己的包与宿主装配登记，不给公共Guard增加行业分支。Nest子模块须通过 imports/export 提供注入依赖；父模块的本地provider不会自动进入子模块。

SQL宿主通过 `deploymentForTransaction(tx)` 将同一固定目录的部署观察绑定到当前事务。授权、成员分配、初始化、业务范围与HTTP准入在持主体锁时复用该事务，不另占根连接；非SQL宿主仍可使用原可用性对象。实际组合见[Rental宿主](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/assembly.ts)与[单工单宿主](../../apps/example-tickets-api/src/assembly.ts)。

`createEmptyCoreCatalogue()` 表示宿主明确选择零Core，返回空目录并拒绝所有Core准入。它不生成业务表、默认授权或可用数据。当前公共宿主已使用此组合，本人目录无需查询Core授权表即可返回合法空集合。选中Core须改用 `createCoreDeployedCatalogue` 并提供真实数据观察，不能继续用空目录或默认成功适配。[部署目录](../core-host/README.md)

标准管理流为注册 → SaaS授权租户 → 租户管理员分配成员 → 绑定 / 配置 → 普通业务。新Core不自动分配给所有成员，Core开通与业务角色分别核验。单Core停用保留成员记录、绑定、配置及原收据；重新开通按当前条件恢复，不重放初始化或业务。已撤回的成员分配不会随重开自动恢复。

物理读取的外键关联同时限定库、所属表和约束名，避免在持有业务锁时反复扫描整个库的约束。每次仍读取当前结构并核对完整外键规则；不以缓存结果或延长事务超时替代当前数据就绪检查。

CHECK 元数据从 `pg_catalog.pg_constraint` 按当前 schema 与所选表限定读取，避免全库扫描；原关联谓词、参数、排序、执行状态及表达式核验保持，返回行和结构摘要含义不变；读取异常仍拒绝就绪，不缓存授权或改变事务、计量期限。

## 部署准入与存量切换

[部署准入服务](src/platform-core-admission.ts) 使用当前 SaaS 主体及 `system:tenant:manage` 管理同一公共数据库内的 Core 准入。`accepting` 允许继续按原授权检查普通业务，`stopped` 关闭新绑定、普通业务和新的任务准入；缺失、损坏或读失败是 `unknown`，拒绝新准入。三者都不代表物理数据就绪、租户授权或已经排空。原 [availability](../core-host/src/deployment.ts) 继续只核注册和实际数据；已派发结果、原收据和精确登记的善后仍由原对象与权限裁定。

管理端消费 [唯一 HTTP 合同](../core-contracts/src/management-http.ts) 的 `readAdmission`、`changeAdmission`、`readAdmissionOperation`。首次登记用 `expectedRevision: 0` 和唯一 `operationId` 明确提交目标状态；此后以当前修订做比较更新。应答未知只读原操作，后续状态已变化也返回原不可变收据，未观察到收据不证明未提交。停止、重开及首次登记都不修改租户授权、成员分配、绑定或业务数据，也不触发初始化。

状态复用原公共 `SystemParameterSet`：固定平台租户和 `core-deployment-admission:<coreId>` 模块，版本 1 是当前记录，后续版本保存不可变原收据。控制写先锁原管理主体与平台 Tenant，再锁当前记录；当前状态、原收据和 `OperationLog` 同事务提交。业务通过 [同事务 SQL reader](../core-host/src/postgres-deployment-admission.ts) 持当前记录共享锁直到原提交，不能用另一连接、缓存或进程变量代替。同库 replica 共用同一逻辑部署；升级的发行 SHA 不作为状态 key。原收据版本使用有符号 Int，达到上限拒绝写入，不回绕。

既有部署接入时按以下顺序进行，不能把缺行补成默认开放，也不能直接把尚未登记状态的宿主切到现有流量：

1. 保持原宿主处理现有业务，固定实际发行、已选择 Core、数据观察和原活动／主动停用依据。逐 Core 核定要保留的状态；单租户停用、订阅到期、进程停止或队列为空都不能代替部署状态。缺少可信依据时保留旧组合并核清，不批量停用现有租户。
2. 在同库受控候选中仅开放当前 SaaS 管理接点，由原管理身份逐 Core 登记明确状态，保存操作键并读回原收据及当前修订。已有记录按原状态和修订继续，禁止覆盖 `stopped` 或重放旧初始化。此步不需要新表、迁移或业务 seed。
3. 使用 [Rental 原授权对照与单项接管](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/README.md#历史与业务收尾) 核定原权限等价映射；保留已关闭授权、已撤回成员及原绑定，差异通过原受控事务处理。新 Core 继续按独立授权和初始化办理。
4. 核定 API、worker、AI 和前端均消费同一持久准入后再切换业务流量；各 Core 普通入口、原收据和收尾分别冒烟。旧进程未全部退出业务消费前，不能宣称部署停新已覆盖全部执行者。失败保留原组合和同一状态／操作记录，不能删记录或自动开放来回退。

会话目录投影当前准入及修订，保留原授权与权限配置；页面及缓存依此撤下普通业务。服务端仍在原事务复核，隐藏菜单不能代替门禁。真实 PostgreSQL 锁等待、实际切换和业务运行须在部署环境按原权限验证。[持久状态回归](../core-host/test/deployment-admission.test.cjs)

成员分配沿公共人员管理的同一权限规则：租户管理员，或当前租户内具有全部数据范围及 `system:user:manage`（或原 `*`）权限的营运主体。会话目录、管理读取和写入均使用同一正式权限匹配函数，并保留原身份、租户锁及返回前复验；`core:rental:*` 等业务权限不能取得公共人员管理权。[公共权限规则](../platform-server/src/modules/platform/platform-permissions.ts) · [唯一匹配函数](../platform-server/src/permission-match.ts)

部署者在核定标准包并应用所选迁移后，显式调用 `registerPlatformCorePermissions(tx, manifests)`，`tx`须来自同一公共库的Serializable事务。它先核全部清单、重复Core与现存权限归属/类型，再登记 `${coreId}:${resource}:${action}`，供原权限树和角色接口消费；不会创建角色、授予成员、初始化Core或删除历史权限。兼容升级可更新声明名称并保留原权限ID/角色关系。不同模块或原BUTTON占用同码时停止，先核清来源。[工单部署命令](../../apps/example-tickets-api/src/register-permissions.ts)展示实际调用。

所选 Core 可通过第三参数提供固定 `CorePermissionRegistrationParticipant`，每项登记仍须唯一对应已核定清单中的权限声明。Rental 宿主使用 `registerPlatformCorePermissions(tx, manifests, [createRentalPermissionRegistrationParticipant()])`，从原业务声明提供旧码、名称、说明及 ACTION / BUTTON 类型。其他 Core 继续登记规范码。全部清单、参加者、重复码和历史归属在首项写入前核对，已存在的权限 ID 与模块保留。[Rental 参加者](https://github.com/JinPen-G/Zelo-rental-core/blob/78edf34dea4ca7ee7d20abe318f6f9696413beb2/src/public-management-compatibility.ts)

登记前先固定参加者声明。支持 `permission.createMany` 的宿主整批新增权限，旧事务接口沿用逐项登记。已登记的名称和说明相同时省略写入，未提供说明时保留原值。登记结果统计本次声明的权限总数。并发占用新码或写入数量不符时，原事务整体回滚。

标准 Nest 宿主通过 `CoreHostModule.register({ permissions: { inject, useFactory } })` 提供同一 `CoreHostPermissionStartup`。启动对象只固定已校验清单与参加者，在 `onModuleInit` 的同一公共库 Serializable 事务登记定义，事务预算30秒。显式 `initialize()` 与 Nest 钩子共用一次 Promise。零 Core 使用空启动对象，权限登记读取为零。独立生命周期宿主在连接后、业务初始化前等待该对象，再恢复和启动作业。停止时 `stop()` 阻止尚未开始的登记，已进入的事务仍须等待原结果。登记失败由宿主排空并释放连接。[标准启动](src/core-host.module.ts) · [Rental 生命周期](https://github.com/JinPen-G/Zelo-rental-core/blob/dfb929a71e9e5802c0077ca8552f38f7b301f604/workspace/apps/rental-api/src/lifecycle.ts) · [单工单接线](../../apps/example-tickets-api/src/app.module.ts)

Rental 与双 Core 从同一已核部署目录取得全量所选清单，只为 Rental 提供固定原码参加者，其他 Core 按清单登记规范码。旧宿主省略新增启动配置时保留原显式登记方式，升级底座可继续消费其原 Core 和宿主代码。权限定义登记后的角色选择、租户授权及成员分配仍分别经原受控接口办理。

身份围栏复用 [公共原会话](../platform-server/src/modules/platform/platform-principal.authority.ts)，锁原账号 / 角色 / 租户后进入Core锁。旧签名wid只作为原会话一致性证据；公共workspace为空，业务容器仍由Core自身解析。租户和成员撤权、角色变化、令牌到期及提交条件分别复验。原收据只读核对原主体/原键，不用当前状态代替原结果。

受信 PostgreSQL 17 宿主可在 `PlatformCoreAccess` 第四参数显式选择 `postgres_with_tenant_lock`，前提是同一原 Native 已持当前租户父锁。`requireMember` 用参数化派生表和依赖它的 `LEFT JOIN LATERAL`，两个查询块各自 `FOR UPDATE`，按 grant→assignment 定位与锁顺序读取两份当前原行。`LIMIT 1` 阻止唯一行派生表合并；成员查询依赖锁后 grant，停用授权不读取成员。缺成员仍先解析并裁定 grant，随后用同一合同解析成员原修订、状态和操作引用。默认三参及旧宿主保留原两次读取。每次调用仍现场读取，两份授权不缓存；原 deployment、admission、binding 和调用方的所有当前主体复验保持。工单选装宿主从静态装配启用该项，客户端或包数据不能启用它。

公共平台的授权与绑定迁移单份归 [公共宿主迁移链](../../apps/platform-api/README.md)，包含在 PG 17 公共基线迁移中。这里不自动应用迁移；原组合库须按固定数据版本和部署顺序引入相同增量，不能使用新公共基线覆盖已有库。Core自身迁移继续归Core。[公共基线SQL](../../apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql)

公共宿主的 [数据计划](../../apps/platform-api/src/platform-data.ts) 核固定迁移摘要后提供 `readPhysical`，用于 `createPostgresCoreDeploymentObservation` 读取原Prisma账与实际结构。预期从已登记SQL构造，建表内与后续ALTER的外键共用同一解析，保留引用列和删除/更新规则；未知DDL明确报错。实际PostgreSQL元数据须匹配，不能直接返回清单版本。CHECK保留布尔优先级/NULL/范围含义，额外唯一键或未执行约束不会被当成当前数据版本。构造计划只读源码，真正的物理读取需要数据库许可。

结构解释器支持固定迁移使用的枚举类型、列与表注释、独立索引、列修改、默认值移除及 CHECK / 外键增删；引号内的逗号和分号保持原含义。CHECK 使用有限表达式解析，覆盖原 JSONB、长度、正则、CAST 和范围约束，保留业务字符串大小写及混合 AND / OR 的优先级。DECIMAL 默认值因列精度补齐的小数位按精确字符串数值比较，例如 `0` 与 `0.00` 相同；不同数值、NULL、文本及 ENUM 默认值仍区分，不使用浮点运算。生成默认表达式中的业务字面量仍须精确匹配。未支持的函数、索引表达式、可执行 SQL 注释和数据回填均拒绝进入结构预期；数据回填及迁移账必须由对应部署方案另行核定。

文件、通知、作业及公共邮件数据沿公共宿主的同一迁移链维护，版本和摘要从数据计划读取。引用表名和列括号间的合法空格沿原SQL识别，约束语义及未知DDL拒绝保持。文件/上传两表保留原清理状态和键，缺列、错误外键或迁移摘要变化不能取得当前观察。标准部署准备消费同一完整迁移链，输出仍是待部署文件。

所选Core在自己的迁移中给公共表追加外键时，宿主通过 `postgresForeignKeyExtension(statement)` 解析固定SQL，再把结果交给 `createPublicPlatformDataPlan(extensions)`。`extendPostgresPublicForeignKeys` 返回新的预期，不修改公共基线；只接受已存在的公共列和唯一的约束名称。物理观察继续核对目标表/列、删除和更新规则，缺少约束或出现未声明约束均不就绪。Prisma关系源码沿[公共组合入口](../core-contracts/README.md#组合-prisma-源码)追加。

`createPlatformCoreOpenApi` 先组合标准平台管理 / 目录 / 范围资料，再调用原Core贡献检查；业务路径/schema保留各Core命名空间，缺引用或冲突拒绝。公共宿主通过同一 `/api/openapi.json` 返回组合资料；原Rental文档与客户端路径继续由其兼容装配维护。

## Core 包管理接入

`composePlatformCorePackageAssembly` 共用当前 Core 应用的 `database`、`users` 和 `catalogue`，由 `CorePackageAssemblyModule.register` 在同一 Nest 容器供给读取、预检、发行选择、候选准备、私有来源及有界部署六组 Controller。通过 `createPlatformCorePackageAssemblyHttpAccess(packages, coreHttp)` 合并原 Core 准入，再交给唯一 `coreHttpProvider`。当前主体经过原签名 Guard 和应用事务复验，重复或未登记路径拒绝。[完整读取路线](src/core-packages/README.md)

宿主使用 `createPlatformCorePackageAudit<HostTransaction>()` 写入原 `operationLog` 事务。发行与候选发布前记录 `requested` 提交意图并复验当前主体，文件发布后的提交失应答或撤权沿原引用 / SHA 返回 `unknown`。发行引用与候选分别保存到 `storageDirectory/releases` 和 `storageDirectory/candidates`。根目录使用宿主配置的绝对路径，部署方须预先准备普通目录与服务账户访问权。[发行存储](src/core-package-selection/README.md) · [候选准备](src/core-package-preparation/README.md)

`localArtifacts` 供给已下载的固定包，`deployment` 供给实际活动组合、使用包和原迁移账，`materials` 供给该组合的完整原包与迁移。未供给的来源保留 `unavailable`。旧 API 兼容许可通过 `legacyApiRoutes` 从宿主可信策略按 Core ID 供给精确的 `METHOD /api/path` 集合，同一集合用于下载检查、预检、迁移组合和候选写入。请求与包清单的额外许可字段沿原严格 schema 拒绝。[预检端口](src/core-package-preflight/README.md)

### GitHub.com 私有固定发行

统一装配接受 `sourceVault: new SecretBox(config)`，复用 [原 SecretBox](../platform-server/src/common/secret-box.ts) 的 AES-GCM 信封、密钥版本及历史密钥环。来源配置复用原 `tenant_integration_configs`，固定为平台租户 `tenant_platform`、能力 `core-package`、提供方 `github`；不新增表或向普通租户开放集成能力。缺 Vault、密钥不可用、身份不符或来源未启用均拒绝获取。[来源实现](src/core-package-source-settings.ts) · [公共 API 装配](../../apps/platform-api/src/core-assembly.ts)

SaaS 管理员沿原 operator 会话及 `system:tenant:manage` 权限，在“Core 包管理 → 私有来源”配置允许仓库和凭据。只接受规范 `https://github.com/owner/repository`，不支持 GitHub Enterprise、任意地址或自动发现私有仓库。GitHub 凭据应仅获选定仓库的 Metadata/Contents 读取权，并完成所属组织要求的批准。页面每次保存使用当前 `expectedRevision`；新 token 轮换旧值，留空保留，撤销同时停用获取并清空密文。未知保存结果先刷新修订，不自动重发。生产环境仍由原服务端配置提供 `INTEGRATION_ENCRYPTION_KEY`，加密密钥轮换沿原 SecretBox 密钥环办理，不把 GitHub token 当加密密钥。

`GET/POST /api/platform/core-packages/private-source` 复用原 Guard、主体/会话/角色锁和配置行 CAS。响应只含允许仓库、启用状态、配置修订与 `credentialConfigured`，不返回 token、密文或临时 URL；响应禁缓存，审计只记状态、修订和保留/轮换/撤销动作。首次输入的 token 只用于本次安全提交，不进入查询缓存、本机存储或表单快照。允许仓库列表也是受限管理信息，不对公网发现或普通租户投影。[HTTP](src/core-package-source-http.ts) · [浏览器协议](src/core-package-source-protocol.ts)

固定发行的选择、下载、缓存命中与候选准备均核当前来源配置、原身份和 GitHub 远端完整 pin。缓存和在途下载按当前主体/会话及配置修订隔离；新主体不能复用他人的私有获取资格。远端不可达、撤权、移动 Tag 或资产变化即拒绝新的材料操作。凭据只发送到已核仓库的 GitHub API 首次请求，后续重定向均不带凭据。[固定发行规则与许可](../core-contracts/README.md#私有固定发行的服务端合同)

私有候选摘要包含原 `privateRelease` 身份，凭据及配置修订不进候选或归档。可信宿主可静态注入 `deploymentExecutor`，由原管理事务和 `deploymentSourceGuard.withAccess` 复核候选、当前组合、来源及主体，再持久绑定唯一派发 ID 并有界提交。执行器独立核部署/软件许可批准，沿同 ID 提供真实结果与失败恢复；失应答不自动重派。固定 HTTP 只接受候选摘要、UUID 和原批准引用，不接受路径、命令或凭据。默认公共 API 未注入执行器，官方双仓更新器仍只消费原 Rental 配对镜像，私有候选保持待部署。[正式端口、原结果与目标限制](src/core-package-preparation/README.md#私有候选与实际部署接点)

撤销取包权只阻止新的受限获取、准备和派发。已安装组合继续核本地原包及原数据观察，原回执仍由当前管理权限读取；不自动停用 Core、改租户授权、撤回成员、删除候选或业务数据。停用、运行权益及模型消费账分别沿原管理权威。商业授权只预留在原部署准入/租户授权/成员分配接点，收费、期限和离线宽限未实现，缺许可依据不得用下载成功补成允许。

配置 `storageDirectory` 时，本地包默认从 `archives/index.json` 的正式登记读取，归档位于同一普通目录。部署人员准备 `.tgz`、原完整发行投影和唯一引用，后台通过“使用已下载包”进入原校验链。首次成功读取固定本进程登记，原文件路径和字节每次复核；宿主显式提供 `localArtifacts` 时消费该来源。[登记与读取](src/core-package-preflight/README.md)

`createPublicCorePackageDeploymentSources` 为零 Core 标准底座读取启动锁及本地底座引用。宿主从当前运行入口固定底座根和六个服务端模块目录，读取器核当前 Node / 已加载合同版本，复用原发行检查及 `readPackageArtifacts` 核完整标准包，再核数据计划与锁定合同。版本读取委托原 `createPostgresCoreDeploymentObservation`，候选材料供给同一原迁移字节。缺证据、目录/源码差异及原账失败保留不可用，启动锁固定到本次进程。[源码](src/core-package-deployment.ts) · [默认宿主配置](../../apps/platform-api/README.md)

装配同版完整模块后，调用 `createPlatformCorePackageOpenApi(createPlatformCoreOpenApi(createPlatformOpenApi()))` 组合实际接口资料，路径或 schema 冲突立即拒绝。浏览器从正式协议子出口读取路径常量，Web 宿主在 dev、build 和 lint 前构建本包，准备同版本运行时出口。[公共 API 装配](../../apps/platform-api/src/app.module.ts) · [页面接入](../platform-admin/src/features/core-packages/README.md)

### 分阶段新装的只读运行证据

`@rental-os/platform-core-host/core-package-deployment` 的 `readPhasedPlatformRuntimeEvidence(input: PhasedPlatformRuntimeEvidenceInput): boolean` 专供完整 v2 新装观察。参数沿原 `readPlatformRuntimeEvidence` 的部署目录、公共六包实际 `runtimeDirectories/runtimeEntries`、已核底座归档 `platformFiles`、原 `receiptFile/deploymentLockFile`，唯独 `lock` 必须是完整 `CorePhasedMigrationLockSchema`。没有收据返回 `false`；收据、文件摘要或完整锁冲突会抛错，不能降级成成功。

该函数复用原 `platformBuild` 检查编译来源、公共 Client 依据和实际公共六包/入口，逐项读取原 v2 上下文文件表，再把实际锁连同 `postCapability` 与调用方的完整固定锁核同。根 `docs/` 私有资料、环境凭据、依赖和临时目录继续拒绝；标准 Core 包内公开说明沿原上下文摘要核验，不因目录也叫 `docs` 被误拒。原 v1 函数仍严格解析 v1，包管理及升级范围不变。受控文件摘要不是外部签名，不读取配置凭据，也不产生新运行收据。[实现](src/core-package-deployment.ts)

这一步只提供公共运行材料证据。完整安装观察还必须组合所属宿主原选择器对真实 Core、公共 AI 包、实际生成 Client 的 schema/模型及后置扩展的核验，以及同次原账/物理读取和初始化状态。Rental 使用其 `readFreshRentalAiSelection`；任一缺项均不能设置 `runtimeIdentityVerified`。HTTP 封套统一消费 `@rental-os/core-contracts/phased-installation`，接入及字段责任见[公开安装诊断](../../apps/platform-api/README.md#core公共-ai-的完整-v2-观察)。

纯 PostgreSQL 数据计划从 `@rental-os/platform-core-host/postgres-structure` 与 `@rental-os/platform-core-host/postgres-physical` 消费结构解析和物理读取，两个窄出口直接对应原实现，类型与运行时出口保持同版本。[结构解析](src/postgres-structure.ts) · [物理读取](src/postgres-physical.ts)

本包已有类型、实际Nest容器、明确离线SQL下的授权/成员/绑定/收据与停用恢复证据。真实数据库、选中Core业务HTTP/页面、安装升级和完整独立接手尚未验收。

## 分池平台事实与短时执行租约

`@rental-os/platform-core-host/platform-bridge` 提供同协议的 `createInProcessPlatformBridge` 与 `createRemotePlatformBridge`。平台事实只能调用已登记、带版本与摘要的固定读口，不能传 SQL 或把 Core 事务句柄交给平台。节点 RPC 核 HMAC、原访问证明与持久 nonce；服务端通过 `createPlatformBridgeEndpoint` 和 `createPlatformBridgeHttpHandler` 显式挂载，默认不启动监听器。超时、断线、坏签名与来源缺失明确拒绝或保持 `unknown`，不自动换键或重发。[协议与出口](src/platform-bridge.ts) · [平台原事实](src/platform-bridge-data.ts)

租约请求必须包含 `principalKind`、`audience` 与稳定 `itemKey`，原操作、项目、目标版本、对象范围和 `payloadHash` 都进入 `requestSha256`。单项显式取 `default`；协作沿来源 Outbox 的对象或 `mappingId:stepId` 项目键。平台租约与 Core 原操作水位按同一 `operationId + itemKey` 分项保存，使同操作的多 Mapping 可投向同一目标 Core；重复或恢复仍使用原项目，不换键重做。内部员工沿原 `PlatformPrincipalAuthority`；客户、企业成员和供应商可装配 `createPlatformBridgeClientAuthority`，沿原客户 Auth/Principal 核本人、角色和绑定，不要求员工 assignment。服务身份/Webhook 通过 `createPlatformBridgeServiceAuthority` 使用原 `withCredential` 或显式原持久连接；自动化通过 `createPlatformBridgeAutomationAuthority` 使用原 opaque 委托及已保存 invocation。机器与自动化不会创建 User 或人类会话。缺原凭据、调用、权限、开通、版本或绑定均拒绝；其他认证分面须显式装配原权威，不能降级冒用员工。[主体参加者](src/platform-bridge-authorities.ts)

操作登记了用户审批时，客户和自动化参加者须将当前核定的本人或原委托人交给审批函数。只允许服务主体的操作须由原服务身份权威裁定，要求原用户审批的操作对服务主体拒绝签发。

`createPlatformIsolatedCoreExecution` 在开启 Core 业务事务前签发默认 5 秒、至多 30 秒的 Ed25519 租约，并调用 `PlatformLocalLeaseVerifier.prepare`。Core 事务只执行本地验签、`clock_timestamp()` 有效期、主体 `authorityEpoch`、范围 `bindingRevision` 与原操作 `fencingToken` 水位检查，同时保存本 Core 业务、原 operations 收据与 Outbox。持有 Core 行锁和事务池连接期间不调用同步平台 RPC。撤权后的新请求无法取得租约；已签发的在途请求可在极短窗口内完成或进入 `unknown`，不承诺跨库行锁式即时线性化。[独立执行接点](src/platform-isolated-execution.ts) · [本地水位](src/platform-local-leases.ts)

平台租约与重放表由固定摘要的 [可选迁移材料](migrations/001-platform-bridge.sql) 提供，`readPlatformBridgeMigration` 和 `createPlatformBridgeDataPlan` 核原字节与物理结构。各 Core 使用 `postgresCoreLeaseWatermarkMigration(coreId)` 生成本 Core 的三张控制水位表，随其迁移和部署锁显式安装；这些表没有平台物理外键，标识符有界。请求期不自动建表，不在连接池中使用会话级状态。平台签名私钥只归平台，Core 仅持已配置的验证公钥；材料和水位缺失时拒绝执行。

过期租约只在 `observeCoreLeaseOriginalForRenewal` 从可信 Core 原结果读口核实未落库、数据库确认过期且旧 writer 已受围栏约束后续签。平台释放事务再读取 Core 负观察，之后重新复权并 CAS 同一 `operationId`/`itemKey`/`requestSha256`，递增 `fencingToken`；不能使用另一项目的负证明。首次未 prepare 就过期也可沿同键恢复；已有收据、忙锁、缺表、恢复未就绪或不完整观察保持原结果核对，不把 TTL、空数组或断线作为重做许可。

协作目标在 Core 事务前重新读取当前 Mapping 与委托人权限；事件中的旧映射只定位。租约绑定当前来源摘要、`eventId` 与 `stepId`，目标事务本地检查后读取或保存原收据。原收据必须匹配来源 Outbox 的完整键，包含 `itemKey`；上下文在持锁前后保持同一摘要。源 Core 本地提交仍显示待投递，目标断线或结果不明只核原操作。[协作桥接](src/platform-collaboration-bridge.ts) · [原收据读取](src/platform-original-receipt.ts)

[协议回归](test/platform-bridge.test.cjs)、[主体原权威回归](test/platform-bridge-authorities.test.cjs)、[本地租约回归](test/platform-local-leases.test.cjs)、[本地租约 PG 实证](test/platform-local-leases.postgres.cjs)、[协作回归](test/platform-collaboration-bridge.test.cjs) 与 [原生桥接实证](test/platform-bridge-postgres.test.cjs) 分别核不同层次；明确 metadata fixture 不代表生产外部环境。以上接点提供宿主分池能力，具体 Core 仍须完成全部原事实、移除、恢复与外部副作用检查后才能声明 L2/L3 运行就绪；Rental 及其 AI 双边迁移保持 L1 支持。
