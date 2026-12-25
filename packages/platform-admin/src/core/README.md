# Core 页面适配

`@rental-os/platform-admin/core` 把Core页面和动作声明接到原React/UIArc组件。Core只提供路由、正文、权限与真实业务方法；公共应用维护登录、导航、面包屑、页头按钮、主题、通知和面板。先看[五步Core接入](../../../core-contracts/README.md#五步快速接入)，页面按下方模式开发。[正式出口](index.ts)

## 先接入公共应用

1. 在Core清单声明后台入口、业务权限和实现版本，在自己的后台入口返回页面贡献。实际四页样例见[工单贡献](../../../example-tickets-core/admin/index.tsx)。
2. 宿主从同一已校验标准包取得清单，用 `registerCoreAdminPages` 注册贡献，将成功的 `pages` 传给 `createPlatformAdminApplication`。多个Core放入同一注册调用，共用一个会话和查询缓存。
3. SaaS管理员授权租户，租户管理员分配成员，再进入Core自己的配置页完成绑定。菜单与直接URL都从服务端目录核权；新Core不会自动分配全员。

下面沿用[工单Web宿主](../../../../apps/example-tickets-admin/src/main.tsx)的实际装配。`virtual:core-manifest` 由其[Vite配置](../../../../apps/example-tickets-admin/vite.config.ts)核固定标准包和部署锁后提供；新Core修改自身包及宿主的包选择、贡献和配置即可。

```tsx
import { registerCoreAdminPages } from "@rental-os/core-contracts";
import { createTicketsAdmin } from "@rental-os/example-tickets-core/admin";
import { createPlatformAdminApplication } from "@rental-os/platform-admin/application";
import { createBrowserAdminSession } from "@rental-os/platform-admin/runtime";
import manifest from "virtual:core-manifest";

const registered = registerCoreAdminPages([{ manifest, contribution: createTicketsAdmin() }]);
if (!registered.ok) throw new Error(registered.issues.map(issue => issue.message).join("\n"));
const session = createBrowserAdminSession({ baseURL: "/api", storageKey: "my-app:admin" });
const App = createPlatformAdminApplication({ brandName: "云雀SaaS", brand: "云雀SaaS", session, pages: registered.pages });
```

入口加载 `@rental-os/platform-admin/styles`，渲染 `<App />` 并沿示范释放 `session.dispose()`；动效与Vite适配也沿同一示范。零Core省略 `pages` 即保留公共后台。已有业务容器或通知的宿主通过正式 `getCoreContainer` / `Shell` 选项供给当前已验证范围和展示，见[宿主接入](../../README.md#宿主接入)。

原记录需在新业务暂停或创建配置未齐时保持可读的 Core，可在受信任页面贡献中登记 `purpose: "original_read"` 的独立纯读组件，再从原混合详情页用 `originalReadPage` 指向它。`useCoreSession().canReadPage` 只供该显式登记使用；`canAccess` 和普通页面的 scope/ready 要求不变。原读页的宿主只核当前目录及该读页权限，不提供合成绑定；实际空间、对象、字段范围仍由原服务端逐次授权。部署 unknown、授权撤销和目录失败均不能回退获准。

[CoreRoutes](CoreRoutes.tsx) 保留原路由参数/查询，在已确认停新或已读取到未就绪范围时进入同 Core 的独立读页；页签失活、账号、租户、容器、目录修订和路由代次变化释放旧正文与回调。组件只能使用已核原读口，不装配执行、审批、取消、恢复或可见性写回。实际 [Rental 原任务读页](../../../rental-core/admin/task-center/OriginalTaskPage.tsx) 复用原任务列表、快照、事件、模型结果、来源与确认记录；业务收据独立手动读取并在前后比对原 Task 水位，模型读取失败不会挡住收据。未知/缺失结果明确表示，读取不产生模型调用或业务写入。

宿主的动态容器读取失败时，该 Core 路由撤下正文并提供原读取重试；失败与合法的无容器范围分别处理，不能以空租户范围回退。可信 Core 目录尚未取得或已失效时不调用宿主容器读取器；只有当前目录明确允许的范围才能解释为空容器。目录首次加载显示原加载态，读取失败保留原错误和显式重试。原读页与普通业务页的当前访问回调再次核同一 Core 目录修订和容器，失败返回拒绝，其他 Core 来源保持独立。

## 我的工作与受权搜索

公共 `/work` 以“业务工作台”聚合当前获权来源，具体动作仍进入 Core 原页面。未装配 Agent 的租户继续保留该入口与原首页回退；宿主显式 `initialPage` 和登录开业引导优先级保持。共享 Agent 工作台将业务待办放在工作台与“待我处理”，并提供“业务搜索”“常用与最近”快捷入口，分别定位 `/work?view=search`、`/work?view=pages`；刷新、前进和后退沿 URL 选择原页签，未知值回退待处理。最近访问的业务页面仍与 Agent 任务历史分开。各 Core 菜单、经营空间和服务端授权保持独立，跨 Core 查询须在界面明确选择。

宿主可将静态 `CoreWorkSource[]` 传给 `createPlatformAdminApplication({ workSources })`。每个来源登记 `coreId`、原列表 `pageId`、唯一 `id`、`kind`（`tasks`/`search`）、固定 Core 内只读路径与 `load`。读取使用传入的同一 `request`、`signal`、当前 `offset/limit`；POST 仅允许登记原有查询协议，不能接业务命令、任意外部 URL 或自定义身份头。贡献来自受信代码，不声称为不可信插件沙箱。

有原生稳定游标的来源声明 `pagination: "cursor"`，使用传入的 `cursor/limit`，返回有界摘要与 `nextCursor`。`hasMore` 为真时必须提供不同于当前值的非空游标（最多 2048 字符），无需也不得遍历此前全部页来模拟 offset。平台保留当前会话/范围内的页游标以支持前后翻页；查询、语言或权限范围改变时重新开始。游标只是翻页位置，服务端每页仍核当前权限，不能把它作为授权或完整快照。

返回有限 `CoreWorkItem` 摘要和 `CorePageLocation`，不能返回 HTML、任意 href、凭据或执行回调。平台先核原目录/分配、页面权限与 Core 范围就绪，读取前后继续核原会话/范围，结果与点击都重核同 Core、同容器的登记目标；其他范围须进入原业务页重新选择。改变租户、账号、空间、部署准入或退出页面会中止旧读取；失败独立显示，不当作零结果。常用和最近仅保存当前租户成员的菜单键，每次展示/进入按当前登记及权限过滤，不保存对象或搜索正文。

实际贡献见 [Rental](../../../rental-core/admin/work-sources.ts) 和 [CRM](../../../crm-core/admin/work-sources.ts)，宿主见 [双 Core](../../../../apps/crm-admin/src/rental-collaboration-main.tsx)。Rental 来源使用标准 portable `/v1` 读口和原当前经营空间；待办沿原全量受权聚合接口读取后每页展示十条，本片不将其称为服务端分页；订单与 CRM 客户使用原服务端分页。CRM 本人待办沿原客户/商机任务读取口和稳定游标分页，保留原负责人/字段范围。没有全局本人任务读口的 Core 不得假造待办数量，也不能把平台自动化管理 inbox 开放给普通成员。

## 通知与审批入口

工作台的“通知与审批”直接消费原页面描述中的 `workEntry`，无需另设路由或复制消息。`kind: "notifications"` 登记通知列表，`kind: "approvals"` 登记审核列表；可选 `data` 明确该页面比 Core 基础绑定更高的可读版本要求。只允许没有对象参数的普通业务页。即使该页不显示在左栏，获权的已登记工作入口也可成为工作范围；没有接入或没有权限时明确显示无可用入口，不报告零条消息。

平台按原 Core 目录、成员/页面权限、容器、绑定及就绪读取入口状态，版本不符显示“需升级此 Core”。切身份/空间、撤权、读取失败或离开页面后旧入口不能继续导航。点击只进入本 Core 的原登记页；已读、归档、审批及其幂等/收据仍由原页面和服务端负责，不在聚合页复制正文、数量或处理命令。

当前接入 Rental 消息中心和会员审核，以及 CRM 待办提醒。Rental 个人已读/归档沿原本人、租户、空间的浏览器状态，不称为跨设备持久通知；CRM 提醒使用其原持久已读接口，要求绑定数据至少 `0.1.18`，未启用提醒执行器的状态仍由原页说明。平台集成管理通知日志保持原管理权限，不能用其填补普通成员通知来源。

## 页面只声明当前操作

下面是页面代码的最小形态。`openEditor`由业务打开自己的编辑器，不会在打开时创建记录。

```tsx
import { CorePage } from "@rental-os/platform-admin/core";

export function TicketsPage() {
  return <CorePage actions={[{
    id: "create",
    label: "新建工单",
    kind: "open",
    emphasis: "primary",
    permissions: [{ resource: "ticket", action: "create" }],
    open: openEditor
  }]}>
    {/* 这里放本Core的列表/详情正文，复用原Table、QueryState等适配。 */}
  </CorePage>;
}
```

`actions.slot`省略时进入顶部操作区。`navigation`和`tools`分别选择正文导航与工具位置，保留原顶部位置的返回、刷新及次操作继续使用默认槽位。详情复用 `/ui` 的 `RecordDetailLayout` / `RecordFacts`，页签使用 `CorePage.view`。实际详情见[工单详情](../../../example-tickets-core/admin/index.tsx)。

原报价卡片、结果卡片和流程区使用命名的正文槽位。动作只声明一次，由 `CorePageActions` 在原布局位置呈现，继续经过同一权限、活动页面和异步驱动。原按钮需要保留大小或圆形时，`presentation`选择公共原Button及其呈现字段。

```tsx
import { CorePage, CorePageActions } from "@rental-os/platform-admin/core";
import { Card } from "@rental-os/platform-admin/ui";

<CorePage actions={[{
  id: "quote", kind: "save", slot: "content:quote", label: "生成报价",
  emphasis: "primary", form, onSave: editor.submit,
  presentation: { control: "button", block: true, size: "large" }
}]}>
  <Card>
    {amountSummary}
    <CorePageActions slot="content:quote" />
  </Card>
</CorePage>;
```

`presentation`仅接受原Button的变体、大小、形状、宽度、样式和图标按钮意图。原正文刷新可声明 `presentation: { control: "button", type: "text", iconOnly: true }` 保留原text按钮；省略type继续按主次和导航位置呈现。导航、打开、保存及命令仍由动作声明驱动。原Button模式保留原加载呈现，保存先校验并复核当前Form，异步命令合并本按钮在途调用，离页或撤权后的校验与回调停止派发。

页面的名称只在路由描述中填写，`CorePage`从宿主当前注册项读取。`actions`随实际业务状态变化，离页后自动从原页头卸载；每页操作ID唯一，最多一个`primary`。没有操作时传空数组或省略，不保留业务按钮占位。

| kind | 业务填写 | 实际呈现 |
| --- | --- | --- |
| `navigate` | `to: { coreId, pageId, params? }` | 原Button，按登记目标和当前权限导航 |
| `open` | `open` | 原Button，仅打开表单或弹窗 |
| `command` | `execute`，可选`confirmation`和`confirmTone` | 原ActionButton或ConfirmAction，等真实Promise后反馈 |
| `save` | 当前`form`及`onSave(values)` | 原SaveButton，先校验再等待同一业务请求 |

业务请求要返回`mutateAsync`等真实Promise；业务拒绝必须抛错，HTTP成功但业务`ok=false`也要在本Core的类型化API层转成失败。领域错误、金额和unknown由Core解释，适配器不猜测返回对象或自动重试。普通失败使用原反馈入口，字段校验保留原Form提示，确认失败保留原ConfirmAction状态。需要常显的业务限制放正文，不能只放瞬时提示。

`disabled`和`disabledReason`表达当前不可用状态，附加`permissions`交给宿主判断显示；最终动作仍由服务端授权。动态命令标签可传原 `ActionButtonIntent` 的 `intent`，不自行写图标规则或CSS。危险命令显式声明确认文案和 `confirmTone: "danger"`。

## 列表只提供业务列和读取结果

`CoreList`复用原Table、筛选工具栏、分页、加载和QueryState。提供稳定rowKey、业务列、当前查询结果与分页状态，Core仍负责自己的schema、可见范围和实际请求。服务端返回 `{ rows, total }`，total与正文使用相同筛选和授权范围；只有数组的接口可继续用原Table，不把数组长度当作总数。[列表适配](CoreList.tsx)

```tsx
import { CoreList } from "@rental-os/platform-admin/core";

<CoreList query={query} queryKey={queryKey} rowKey="id" columns={columns}
  pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
  controls={filters} />;
```

`query`来自本Core原useQuery，包含data/isPending/isFetching/error/refetch；分页默认条数由本Core明确选择，条数变化沿原分页回首页，筛选变化也应重置offset。服务端的一页不再本地截取/排序，未提供服务端排序合同默认关闭；导出/批量按自己的正式接口另接。首次加载只显示Table数据区骨架，首次读取失败显式提示；刷新失败或读取中暂停旧行操作。总数缩小后只读回有效页，不重发业务动作。宿主仍负责当前身份与Core页面权限。[实际工单分页](../../../example-tickets-core/admin/index.tsx)

## 保存保留原 Form

将 `CorePage`放在表单内部，让原页头portal能关联实际Form和回车提交。`useCoreForm`接业务唯一保存方法，按钮用 `editor.submit`，Form展开 `editor.formProps`，无需分别维护提交状态和错误事件。[表单Hook](useCoreForm.ts)

```tsx
import { CorePage, Form, Input, UnsavedChangesGuard, useCoreForm } from "@rental-os/platform-admin/core";

type Values = { subject: string };

export function TicketEditor() {
  const [form] = Form.useForm<Values>();
  const permissions = [{ resource: "ticket", action: "create" }];
  const editor = useCoreForm({ form, onSave: saveTicket, permissions });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy} />
    <CorePage<Values> actions={[{
      id: "save", label: "保存", kind: "save", emphasis: "primary",
      form, onSave: editor.submit, disabled: editor.busy, permissions
    }]}>
      <Form.Item name="subject" label="标题" rules={[{ required: true }]}>
        <Input />
      </Form.Item>
    </CorePage>
  </Form>;
}
```

以上`saveTicket`/`openEditor`需要本Core自己的实现，例子不是已接通的工单业务。SaveButton及Form先校验，`submit`等待真实保存Promise；同一输入同步重入共用一次请求，等待中换输入不能另发。Form事件中的异步失败使用原反馈，直接调用submit仍向调用者拒绝。`dirty/busy/error`供业务呈现，恢复初始值可解除未保存状态；校验或保存等待中的新输入保留为草稿，离页/身份变更或撤权后的旧结果不标为已保存。主动调用submit前须自行使用 `form.validateFields()`，它接收的是已校验值。

业务转换、冲突和unknown继续由Core解释，不在Hook猜测响应或重试。已可信读取原收据且当前草稿对应原操作时，才调用 `markClean()`，不能以按钮点击或超时清稿。工单新建和详情分派页已有实际消费，unknown后保留原键只读核对，原结果暂缺不会重发；同页另一业务动作的成功不代表这份表单已保存。已确认的业务收据与后续查询刷新分别处理，刷新失败沿只读查询恢复。[工单表单](../../../example-tickets-core/admin/index.tsx)

## 请求和缓存沿用公共边界

`useCoreRequest()`返回原HTTP封装的`request`与当前Core/会话/页面代次的`queryKey`。请求只传Core内路径如`/tickets`，它补 `/cores/<id>`，查询参数单独传`params`；不允许外部URL、上级路径或借其他Core前缀。返回值是原平台`{ data, requestId }`中的data，调用方用业务schema核对响应。

请求仍经原Axios身份/刷新/信封，不另建客户端；离页、宿主代次变化会中止原请求，响应返回后再核会话代次和当前页面权限。React严格模式清理再挂载会建立新的中止信号，不把旧已中止信号带入新页面。该前端限制不授予服务端权限，也不能判断中止的业务写入是否已经提交。

保持单次写入语义的请求显式设置 `retryAuthentication: false`，禁止401刷新后重发；unknown沿该Core原操作只读核对。请求返回与业务已提交分别判断，取消不证明回滚。

Core使用`queryKey`作为自己的查询前缀。正常列表、表单与详情复用本出口的原Table、QueryState、Form及UnsavedChangesGuard；已装配的业务需要取消/核对时由自身原操作收据负责，不在通用请求层重做。实际使用示例见[工单页面与首次设置](../../../example-tickets-core/admin/index.tsx)，没有另建壳或按钮样式。

## 管理Core开通与成员分配

SaaS租户资料中使用 `CoreTenantGrantPanel`，租户成员资料中使用 `CoreMemberAssignmentPanel`。传入当前已读取的对象与Core的id/name，面板从原会话判断可见管理面，再通过服务端读取当前授权及修订。两个管理动作分别保存，新Core不会自动分配全员。[管理面](CoreAccessPanel.tsx) · [同源HTTP消费](management-client.ts)

```tsx
import { CoreTenantGrantPanel, CoreMemberAssignmentPanel } from "@rental-os/platform-admin/core";

// 平台租户资料页，tenant和core来自实际读取。
<CoreTenantGrantPanel tenant={tenant} core={core} />;
// 本租户成员资料页，member来自原成员目录。
<CoreMemberAssignmentPanel member={member} core={core} />;
```

开通/分配先读当前修订，停用/撤回显示对象和后果并确认。界面未保存业务表单，不另挂一个路由离开拦截器。发送前将原请求定位写入当前标签的sessionStorage，按原操作者、租户、对象和Core隔离；它只用于刷新或重新进入后核对，不能自授权、自动重发或证明已提交。明确的提交前拒绝解除本次核对引用；网络失败/未知结果只提供“核对原操作”。原收据暂缺时继续保留引用，取得收据后再读取当前状态。

已确认的变更与随后读取分别处理。当前状态或Core目录刷新失败时显示“操作已记录，最新状态尚未读到”，暂停新的变更；“重新读取”只调用原读取，不重发授权/分配。本人使用权变化先取消变更前的目录请求，撤去目标Core的旧可用条目并清理其业务/范围/绑定缓存，再读取真实目录；其他Core缓存保留，给其他成员或租户变更不清理本人的业务数据。完整目录读取失败仍沿原查询和权限边界处理，不把保留缓存当当前授权。同步重复点击只合并同一动作，不同变更、读取或原结果核对不能共用另一动作的成功。

`coreManagementApi`提供登记目录、变更、绑定、当前事实、原收据及会话/范围的类型化方法，使用 `@rental-os/core-contracts` 唯一路径/schema和原HTTP信封。请求与迟到响应受当前会话代次和中止信号限制。可单独在自己的管理页使用这些方法，但不得根据本地缓存或清单开放服务端权限。公共应用的租户Core授权与成员分配页、同源Controller/Guard已经接通，独立与原组合宿主共用此管理实现。浏览器与真实数据库结果按实际验证另记。

## 部署停新与移除预检

SaaS管理员在公共Core管理页使用 `CoreDeploymentAdmissionPanel`，读取该Core的部署准入、停止或恢复新工作，并查看移除预检。自定义管理页可从同一正式出口导入面板并传入当前登记的 `core`；服务端继续复验平台管理权。[管理面板](CoreAccessPanel.tsx) · [公共管理页](../CoreAccessPage.tsx)

部署准入、租户授权、成员分配和业务绑定分别保存。首次登记明确使用修订0，缺失或损坏状态显示unknown；管理请求沿原operationId单次派发，失应答只核对原收据。移除预检只展示已观察阻碍与覆盖缺口，不能据此自动删除代码、数据或执行迁移。[单源状态与收据](management-client.ts)

目标Core状态变化先取消其旧目录、范围和绑定请求，并使所属页面与业务缓存失效；其他Core的草稿、缓存和原操作继续保留。菜单和直接URL共用当前服务端目录与准入修订，迟到响应不能恢复旧页面。停止新工作后的原结果、控制和必要善后仍由原服务端权限与所属Core裁定。[本人目录](useCoreSession.ts) · [范围](useCoreScope.ts) · [路由](CoreRoutes.tsx)

## Core首次设置

Core在自己的配置页使用 `useCoreBinding(coreId, container?)`。Hook先读原绑定，当前租户管理权与成员Core使用权满足后调用 `initialize(configuration?)`；没有初始业务配置的Core省略参数。已有绑定直接复用，业务配置更新仍走Core自己的接口。[绑定Hook](useCoreBinding.ts)

```tsx
const setup = useCoreBinding("my-core");
// 初始化动作返回原Promise；未取得当前状态或存在未知操作时不可提交。
const completeSetup = () => setup.initialize();
const readOriginal = () => setup.reconcile();
```

`busy`、`original`与当前读取/管理权限决定动作。网络或未知结果保留原operationId，只调用reconcile；缺原收据继续保留引用，不能换键重做。本标签sessionStorage只保存Core/容器及原键，不保存初始化配置或权限；刷新/重入仍读服务端收据。身份/Core范围变化中止旧请求，已有修订不被当成新的初始化。成功先刷新原绑定、标记范围查询失效，下次访问重新读取实际就绪。

配置页面声明 `purpose: "configuration"`，用原CorePage呈现动作；公共壳与服务端授权仍沿原宿主。实际示例是工单设置页，它没有业务初始化配置，完成绑定后再进入工单。工单配置页已由公共应用工厂、同源Core Guard和绑定服务消费。

## 读取登录成员的Core目录

`useCoreSession()`从 `coreManagementApi.sessionContext(signal)`读取原服务端的本人Core目录，复用认证会话与原查询缓存，identity/tenant/session代次进入查询键。未验证会话或读取失败时不返回旧目录供页面授权；当前精确权限通过 `canAccess(coreId, permissions)`查询。[Hook](useCoreSession.ts) · [合同](../../../core-contracts/src/session-http.ts)

`data.cores`用于过滤受控注册的业务入口；`data.assignable`仅是当前租户管理者可给成员分配的Core候选，可供上面的成员面板选择。`tenantHasRegisteredGrant`区分联系SaaS管理员开通与联系租户管理员分配。业务配置、范围及真实就绪仍由宿主/所属Core核定，不能只把这个Hook赋给恒真可用性。公共应用将该目录用于菜单和直接路由；无Core目录为空，公共页面和外壳照常保留。

## 宿主只装配一次

宿主须完整遵守[Core 后台职责边界](../../../core-contracts/README.md#后台接入的职责边界)。默认 `PlatformShell` 已拥有右侧工作区容器，Core 页面不要另造 `.workspace-main-panel` 或覆盖它的背景、边框和圆角。自定义 `Shell` 应组合公共壳并供给业务范围/通知等正式选项；缺失公共能力时在底座修复，不复制公共实现。

租户公共壳保留 Agent 与业务管理两个工作区域；业务管理按当前 Core 保留原折叠菜单组，公共功能排在其后。`useCoreWorkspaces` 返回以 Core ID 为键的当前受权空间 `{ label, options, value, onChange }`；`onChange` 必须接所属 Core 原切换命令并在成功时更新原会话／业务范围，不只改本地文字。若需回到业务入口，原命令在 Provider 外层核页面寿命与当前主体后导航，不以迟到回调覆盖新路由。不同 Core 的空间状态由各自适配保存；租户级 Core 不登记空间。底座只记当前用户的 Core 和可用菜单入口偏好，深链接以真实登记的 Core 为准，未获权条目不可由偏好恢复。无需为每个 Core 新建 Shell、Router 或 QueryClient。

验收必须包含普通成员的个人外观、动效和音效入口，以及管理员的租户圆角权限；两者不能共用一个整页管理权限门槛。底座版本和各 Core 已安装实现版本分别显示。多 Core 模式分别注册各包真实页面及其 Provider，共用原会话和 QueryClient，并核对后端相同部署锁，不能把“第二个 Core 的 API 能启动”当作后台装配完成。

默认宿主使用上面的公共应用工厂，它负责同一注册表、会话、壳和路由。已有完整宿主需保留自己的Router时，才在已认证Routes中展开 `createCoreRouteElements(pages, { brandName, getContainer? })`，沿同一AdminRuntime与WorkspaceHeaderProvider提供当前身份和页头。新Core仍只加自身贡献到组合。路由ID按带Core前缀的登记键生成，组合到Data Router时保持全局唯一。[路由适配](CoreRoutes.tsx)

宿主将所选 Core 的词条通过 `messages` 传给 `createPlatformAdminApplication`，由同一 `AdminUiProvider` 供给语言状态和翻译。公共词典维护壳级文案，Core 资源供给业务文案及原宿主兼容词条，业务录入事实沿原页面展示。[应用组合输入](../application-context.ts) · [公共语言提供器](../AdminUiProvider.tsx)

公共壳和双Core上下文沿Router的路由优先级与URI解码选择登记页，面包屑参数取该次匹配，菜单选中沿已匹配路径定位当前有权入口。静态页与对象页并列时，壳和正文按相同优先级选择页面。壳级标题和控制文案由壳已有语言字典转换，Core维护自己的业务标题与语言资源。

### UI 与 token 接入

Core 负责业务语义，底座负责统一呈现。先选 `/core` 的 `CorePage`、动作槽、表单和列表，以及 `/ui` 的公共组件；不要直接引入另一套组件库或覆盖公共组件选择器。[按钮适配](../components/ui/Button.tsx)与[主题适配](../app/theme.tsx)在底座内部维护，不是 Core 的深层导入入口。

```tsx
import { Button } from "@rental-os/platform-admin/ui";
<Button type="primary" onClick={openCreate}>新建客户</Button>;
<Button onClick={cancel}>取消</Button>;
<Button danger onClick={openDeleteConfirmation}>删除</Button>;
```

颜色使用语义属性，不能给这些按钮写固定背景／文字色或重新定义 hover/focus。主要操作随当前账户主题，危险色、业务状态、禁用和加载由底座适配；不能把固定品牌蓝当作公共主操作规范。原生特殊组件只沿底座明确导出的适配使用。

以上按钮只打开界面。实际保存沿 `SaveButton` 的原表单校验与 `onSave` Promise，其他异步命令沿 `ActionButton.onAction`，危险提交沿 `ConfirmAction`，或使用 `CorePage` 的正式动作声明；不能用 fire-and-forget、吞异常或定时器伪造完成。外壳按钮颜色统一不替代当前业务授权、幂等和原结果核对。

确需业务布局 CSS 时，以 Core 命名空间限定，并消费当前主题的 `--rental-color-bg-container`、`--rental-color-border-secondary`、`--rental-ui-radius-container`、`--rental-ui-radius-button`、`--rental-ui-radius-input` 和 `--space-*` 等既有语义 token。不得在 Core 的 `:root`、`body` 或公共类上重定义 token；业务资产中的真实颜色不因此改写。状态、字体和动效也沿公共组件／正式出口，缺语义在底座补齐，不复制 `designTokens` 文件或硬编码其当前值。

交付同时核浅／深色、账户强调色、普通／危险／禁用／加载／键盘焦点和减少动效；容器与按钮圆角变化须真实生效，600px与收起侧栏不得溢出。源码导入检查、实际计算样式和原交互一起核对；截图像素接近不能代替统一 token 的接入。

```tsx
// pages是受控registerCoreAdminPages的成功结果；放在原已认证Routes内部。
<Routes>
  {existingRoutes}
  {createCoreRouteElements(pages, { brandName })}
</Routes>;
```

路由先读本人Core/页面权，再读实际Core范围和就绪；未获权或失败读取不挂载业务正文。Core页面通过 `routeParams` 可选prop或 `useCorePageHost().params`取得当前已匹配的登记参数，绑定通过同一host读取。成员授权、角色/范围/绑定或对象变化使业务页代次变化，清理旧动作与表单。配置页面可在元数据声明 `purpose: "configuration"`，在获权且范围读取成功的未绑定/配置缺项状态仍能进入；它自己的动作继续核原权限及服务端校验。

菜单使用 `coreNavigationEntries(pages, context, locale)`，面包屑使用 `coreBreadcrumbEntries(pages, page, params, context, locale)`，均由同一份页面描述生成，当前无权父页只显示名称不带链接。默认公共应用与PlatformShell已经共用此生成链；自定义宿主也须使用同一已验证会话与注册表。

宿主可用 `useCoreScope(coreId, container?)`读取当前Core自己的绑定及就绪。结果按原租户/成员/Core/容器和会话代次隔离，未验证或失败读取不返回旧准入结果；`ready`仅在当前真实bound/ready结果成立。先以 `useCoreSession`核成员/页面权，再将Core范围结果用于业务页面准入。配置缺项/未绑定分别给出正式配置入口，不能补空成功；最终API仍重新授权。[范围Hook](useCoreScope.ts)

`CorePageHostProvider`接收[CorePageHost](CorePage.tsx)并包裹对应业务路由。`page`须直接来自`registerCoreAdminPages`返回的`pages`；宿主提供平台品牌、原路由导航、当前授权判定和`lifetimeKey`。key取原会话/租户/Core范围及当前业务对象代次，变化时释放旧页面；权限变更仍需原宿主订阅当前事实。不要用自己填写的恒真函数或清单权限数组实现`canAccess`。

`canAccess(coreId, permissions)`必须同时核对租户Core授权、适用成员分配及额外业务权限。当前页无权时只呈现原Result，不渲染业务正文；动作执行前再次读当前判定，确认等待和已离页回调不能沿旧授权继续。这个前端判断不能代替服务端Guard，也不建立新的身份或查询缓存。

现有宿主提供 `WorkspaceHeaderProvider` 的标题/动作目标后，原 `PageHeading`自动把标题和按钮呈现到顶部面包屑行，保留对应Form上下文；独立页面仍沿原PageHeading回退。公共左栏、通知、主题与面板收展由外壳负责。Core 沿公共主题变量显示明暗两态的中性表面、文字和边界，不向它们混入品牌色。

零Core、工单与双Core宿主已经消费同一公共应用、注册表、服务端身份和授权链。类型、内存构建及定向离线行为已经验证；真实浏览器、数据库保存/重启及独立安装按相应宿主记录核收。构建前置和固定包要求见[公共包](../../README.md#来源与验证)及[工单宿主](../../../../apps/example-tickets-admin/README.md)，不依赖维护者私有output或其他树dist。

源码路线为[路由/动作合同](../../../core-contracts/src/admin.ts) → [CorePage](CorePage.tsx) → 原[PageHeading](../components/PageHeading.tsx)/[WorkspaceHeader](../components/workspace/WorkspaceHeader.tsx) → 原[ActionButton/SaveButton](../components/ui/ActionButton.tsx)/[ConfirmAction](../components/ui/ConfirmAction.tsx)。列表/详情/查询沿[UI出口](../components/ui/index.ts)、[QueryState](../components/QueryState.tsx)和[界面标尺](../app/designTokens.ts)，不通过页面JSON建立第二套渲染器。

动作的可选 `onActionError` 与表单的可选 `onError` 只承接原页面尚未报告的失败。业务 mutation 已提示时不再次追加通用消息；失效代次、`AbortError` 和字段校验失败保持原静默或字段提示。`ariaExpanded` 只传递原打开按钮的展开状态，不改变执行和权限。

## 从业务页面返回原任务

共享应用把已登记的 `agentTaskSources` 和原 `getCoreContainer` 交给公共壳。Core 在独立读取业务收据后，可用公开 `/core` 出口的 [useAgentTaskNavigation](AgentTaskNavigation.tsx) 取得 `{ coreId, sourceId, taskId }` 的导航状态，并随原已登记业务页面传给同一 Router。状态只含任务定位、成员、容器及本浏览文档的会话标记，不记录凭据、任务正文或执行许可；未装配原任务来源时返回 `null`，正常 GUI 导航继续可用。

业务页的“返回原任务”先核当前成员、Core 页面和原容器。带有效原收据、结果或列表定位时，直接用已登记原读页的权限和同一 Task 的摘要核对，目标页再独立读取指定记录。来源可用 `taskListReturnState` 校验保留的浏览状态，并用 `taskRecordReturnQuery` 编码准确的结果或收据参数。平台始终提供已登记路径和同一 Task ID。

普通返回与任务列表共用[目标映射](../features/workbench/agent-task-sources.ts)。实际装配共享会话且原能力仍有效时可打开原会话、轮次和 Task。无适用会话时，优先读取获权的原任务页。同一已验证会话内可往返，返回前仍须核验当前租户、用户、容器和页面权限。退出登录、重新验证为新会话、切换范围或开启新浏览文档后，旧历史项不再显示原任务关联。显式原任务链接不依赖这一浏览历史，仍由原入口单独核权。原任务明确被拒绝或已不存在时退回工作台，读口暂不可用时保留重试。

该入口仅负责往返，不执行暂停、取消或接管。人工编辑、批准、接管与后续派发继续由原业务服务和 Runtime 的当前权限、版本、执行围栏及原收据决定。

## 原任务计划与交付核验

公开 `/core` 出口提供 [AgentTaskPlan](AgentTaskPlan.tsx)、`AgentTaskPlanSource` 和 [AgentGoalVerificationSummary](AgentTaskPlanPresentation.tsx)。它们复用现有 UIArc、主题、语言与 `AdminRuntimeProvider`，展示原目标、完成条件、选定 Run 的计划与依赖、实际登记状态、资源上限及逐条件原证据。Core 不需要复制计划界面或建立另一份执行记录。

宿主提供稳定的 `source.plans(taskId, signal)` 及可选 `source.verification(taskId, signal)`；返回值分别沿 `@rental-os/platform-contracts/ai-task-plan` 和 `/ai-goal-verification` 的公共合同。读口必须使用宿主同一认证运输与服务端当前权限，不能使用模型生成地址。未提供核验读口时不显示核验按钮，并明确表示尚不可用。Core 可用 `toolLabels` 提供自己的双语工具名称；工具标识未登记名称时只作安全文本显示。

`identity` 必须随 Core、容器、会话准入、读取政策和完整任务依据改变；`current` 实时复核这些原有边界，`onAccessDenied` 通知父级撤下受保护材料。已取得任务快照时传 `taskBasis`，按同一 Task、revision、cursor、状态和场景绑定响应；会话消费者再用 `beforeRead` 于前后核对准确 admission／轮次。公共会话检查不能代替这些 Core／对象校验。真实接法见 [Rental 薄适配](../../../rental-core/admin/task-center/TaskSavedPlans.tsx)，其他 Core 使用自己的原接口与授权。

[读取生命周期](useAgentTaskPlan.ts)对计划与核验按公共合同和大小限制验证，并采用独立快照；身份、来源、任务依据改变、页面隐藏或卸载即中止读取并撤下正文。换任务同时重置历史 Run 与展开状态。`autoRead` 只在有效入口或页面重新可见时读取一次当前计划，不轮询、不核验写操作、不恢复执行；未启用时由用户显式读取。

每次读取先撤下旧核验。核验发生网络、超时、限流或服务端临时故障时，只有重新读取并完成前后授权核对的当前计划可以保留，界面同时报告核验失败；不会让失败按钮显示成功。拒绝、版本冲突、无效材料和失权撤下整组，失权还通知父级；重读不能复活旧授权。当前目标条件与历史 Run 分开显示，成功读取、Step 成功或条件满足均不代表未声明业务已履约或财务账已结清。

`AgentGoalVerificationSummary` 也可用于原成果页，调用方继续负责响应的当前身份、Task 水位、显示生命周期和失效撤回。摘要验证公共合同，只展示读到的证据，不额外读取、不创建 Task、不批准或派发动作。
