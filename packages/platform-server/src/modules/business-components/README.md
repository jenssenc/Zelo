# 可选通用业务构件

本模块通过 `@rental-os/platform-server/business-components` 发布服务、参数化 PostgreSQL 状态仓储、CSV/XLSX编解码、HTTP工厂、原文件应用参加者和站内提及引用适配。模块导入不建表、不连接数据库、不安装 Core、不启动调度。完整非Rental接手例见 [example-records-core](../../../../example-records-core/README.md)。

对象与请求/响应 schema 从 `@rental-os/core-contracts/business-components` 和 `/business-components-http` 导入；后台从 `@rental-os/platform-admin/business-components` 导入。它们不生成角色、身份、业务事实或字段读取权。

`platform-server` 已声明 `core-contracts` 的正式依赖，原 `build` / `lint` 入口先编译公共协议与Core合同；干净零Core检出无需手工补前置构建。Core迁移清单须与Prisma按迁移ID的字典序一致，新增构件迁移排在其原业务迁移之后，原迁移ID和SQL保持。

1. Core 声明 `BusinessObject`：稳定字段ID/类型/同源校验、分组条件、允许动作、适用端、当前权限与扩展权限方案。保留 `x_` 前缀给版本化扩展字段。
2. Core 实现 `BusinessObjectPort<Native>`：同一 Native 上查询、对象读取、预览事实、原动作和原收据。服务端先裁对象范围再过滤/分页，Core 动作仍执行自己的业务校验。字段配置影响范围必须有真实 `extensionTargets`，没有则拒绝结构迁移。
3. 宿主提供 `BusinessExecution`。平台宿主可使用 `@rental-os/platform-core-host/business-components` 的 `createPlatformBusinessExecution`，复用原 Auth/ALS/主体锁/Core准入及绑定；`join` 给已有文件事务使用，不创建嵌套事务。
4. Core 把 `businessComponentsMigration(coreId)` 的输出固定到本 Core 的原迁移清单与摘要，拥有 `core_<id>_bc*` 三表。零Core没有这些表；第二Core必须使用自己的表名，不能指向示例表。Core自己的移除预检合并 `assessBusinessComponentsRemoval(reader, coreId, tenantId?)` 的阻碍，再沿原平台依赖检查；任一状态或历史仍存在时保留受权实现，缺表/读取失败不能当作已排空。停用不删除表、unknown原键或公共通知/文件账。
5. 安装同一对象的 `createBusinessHttpContribution`、`createBusinessOpenApi` 和 `createBusinessHttpModule`。工厂只登记固定操作，每个请求/响应沿同源schema。写入口只装一套，不能同时开放绕过扩展版本的旧CRUD。
6. 可选讨论通过 `BusinessDiscussionService` 接同一对象服务与 `FileStorageApplication`。`businessHttpOperations` 按同一对象的 comments/attachments 声明提供 HTTP/OpenAPI 和请求校验；直接服务同样执行能力边界。缺文件配置或通知参加者保持unavailable；不能用mock或本地缓存表示接通。

`BusinessComponentsService` 负责字段投影、对象动作、个人/共享视图及扩展定义/值历史；`BusinessTransferService` 负责有界预览、逐行原键、部分结果和截点导出。共享视图不分享对象数据。字段配置只能选择 Core 明确声明的权限方案，配置者还须拥有变更字段的读写权。前端隐藏只是条件显示，所有查询/排序/校验/历史都重新检查当前字段权。

列表和视图的显示列核读取权，筛选及排序核查询权；导出列另核导出权，创建和下载时仍复核原筛选/排序的当前查询权。只修改 Core 普通字段时，已有扩展值及其历史保持不变；只有实际提交扩展字段才要求扩展写权并追加扩展值版本。

字段 `when` 使用同一事务、同一当前对象版本的受权事实，并叠加本次获写权的输入；可读但不可编辑的控制字段无需由客户端回传。只对实际提交字段核写权，未获权输入不能改变条件判断，Core 的 `inspect/apply` 仍接收原输入，绝不把当前只读值合并成写入。条件依赖不可读时，原字段投影继续隐藏相关字段；HTTP只返回通用校验错误，不暴露隐藏字段或事实。新建没有既有对象事实，命令保留部分字段语义，导入/批量沿同一 `validateAction` 复验。

后台原键在原主体/绑定命名空间使用同名 Web Lock，锁内读取、登记和匹配释放；同标签和跨标签订阅当前引用变化。获取锁和接收结果前核原会话及页面寿命，另一笔原键不能被迟到成功或确定拒绝删除。缺锁、存储不可读/不可写、引用损坏时阻止新提交；网络未知只读原收据，不更换键重发。批次及上传保留原引用，结束/清理仅匹配当前键。手动查询批次仅在锁内从空引用登记本次唯一查询引用，原受权读取明确not_found时才匹配释放；既有unknown即使404仍保留。导出创建及批量预览的确定拒绝可释放本次匹配键；原导出下载成功，或原受权下载明确409/expired、409/conflict而不能再交付时，允许用户显式结束本机引用。结束不删除服务端记录、不宣称下载成功、不派发新导出；网络/5xx/403/404不能作为结束unknown的依据。

批量确认前整批重核文件/映射/定义/业务事实，每行提交前继续重核。导入行领取后，在执行原动作的同一当前Native内再次核transfer权限；领取不保留已撤回的准入，批量动作仍沿自身动作权限。占用先持久提交；提交中和unknown只读原Core收据，继续仅派发尚未占用行。取消、HTTP超时和断线不证明业务回滚。标准客户端只保存原操作/批次/上传引用；正文不写浏览器持久缓存。

限制与公开操作顺序见示例README。传输正文24小时后不可交付，`redactExpired` 有界清正文并保留原键/结果；生产维护者应在自己的原维护生命周期调用，不在此模块新增调度。扩展值/动作/评论历史按业务审计保留，不冒称自动到期删除。

`createBusinessNotificationLedger` 在同一 Native 写原 `NotificationSendLog` 与 `AsyncJob`；键包含租户/Core/对象/评论/修订/接收者，只有queued引用，没有评论正文和外发时间。站内读取核当前接收者、当前评论修订/删除状态和对象ACL。旧通用mock执行器不得消费 `BUSINESS_MENTION_JOB_TYPE`；没有正式执行参加者应拒绝运行该类型，不修改queued状态来假称送达。

附件复用原15分钟上传会话、一次冻结、同事务绑定、审计和短时签名。上传/完成unknown保持原键；解绑拒绝新签名，显式回收沿原清理结果，unknown删除只查原对象。已经签发的URL遵守原存活窗口。原对象硬删除的授权、保留和文件清理策略属于Core；示例只归档，不提供硬删除。

Core关闭 `comments` 后，`save-comment` 的同源schema仅接受 `deleted: true`，服务还须确认评论已存在并复核作者/管理权；不允许新建或编辑正文，不产生提及。原评论、历史、提及和原键收据仍按当前对象/接收者权限读取。关闭 `attachments` 后不登记 `create-upload`，直接服务及原文件权威同样拒绝新会话；已存在且归属、输入一致的本人原会话仍可读收据/完成，原绑定可读取、下载、解绑和回收。关闭能力不撤回原ACL，也不删除历史；上述善后仍核当前身份、Core准入、对象/动作权限和原文件状态。宿主须保留讨论/文件参加者直至历史和在途依赖排空，不能关闭能力时直接移除实现。
