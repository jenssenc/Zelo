# 官网附件消费者

[唯一官网装配](../application.tsx)在原 CustomerWebsite 上接本人合作申请、补件材料和当前匹配票据的只读文件。本目录使用同一客户会话、原 Core 文件服务及公共传输，不创建 Shell、QueryClient、身份、文件 SDK 或业务账。

[官网字段与页面接线](assembly.tsx) → [当前页面寿命](runtime.ts) / [当前文件准入](access.ts) → [原客户 HTTP 与上传定位](http.ts) → [Core 正式浏览器出口](../../../../packages/multimodal-core/src/attachments/browser.ts) → [文件面板](panel.tsx) / [本人场景](scenes.tsx)。[后台普通附件](../../../../packages/multimodal-core/admin/attachments/README.md)消费同一原服务。

## 本人材料与票据

- `createCustomerAttachmentSlots` 接公共 `renderActionField`、`renderPageSupplement`。合作申请和补件的原 `files` 字段保留受控文本输入，并嵌入 `CustomerCooperationAttachments`；原 `materials`、方案、联系资料和提交动作仍由原贡献负责。
- 材料名称来自原页面 `actionBasis` 中的要求。选入前按原寿命重新核对 file/version，准确引用追加到 `材料名称 | fileId | version | caption`；已有材料说明保留，没有对应材料行时采用本次用户填写的说明。组件不会自动提交。原文本解析器固定 document，因此此字段只接受 PDF，最大 20 MiB；图片和视频不伪标成 document。
- `CustomerInvoiceAttachments` 只打开当前本人已匹配原票的文件。客户票据投影的可选 `attachmentTargets` 来自原账簿、原申请及获权费用的业务关联；官网只在这组有限来源内按 `selection.invoiceBookId` 核对选中文件，fileId、名称、摘要和当前冻结证明一致后才呈现打开入口。缺来源、错企业、错票据、摘要变化或当前撤权均不可用，不把全部文件猜成 invoice_book。
- 打开原票只报告“已打开”，不生成票据签收或下载完成收据。独立的 `InvoiceClientFiles` 仍必须由真实完成来源提供，不能以打开链接或 HTTP 成功代替 completed。
- 客户 `merchant`、`portal_content` 和 `closeout_business` 不进入这条本人文件链。`CustomerCloseoutAttachments` 的真实本人来源尚未接入；`PublicPortalAttachment` 保留独立当前发布媒体消费者，本次官网本人装配不把它作为匿名或私有文件兜底。

## 唯一贡献与同会话请求

[浏览器入口](../browser.tsx)将已有 `createBrowserClientSession` 的 request/session 交给 `createCustomerAttachmentHttp`，固定映射由正式 `attachmentHttpRoutes(target, "client")` 提供。附件使用专用客户路径，不扩普通 `isMultimodalCustomerPath` 白名单。PUT 和打开文件沿 `@rental-os/platform-admin/files` 的公共运输，ClientLifetime 转为 AbortSignal，finally 释放监听，不携业务凭据、不自动重传。

`attachmentClientRoutes(source, bridge)` 追加到原 multimodal 客户贡献，提供三条非菜单路由：

- `multimodal.attachment-files`：当前获权原对象文件分页。
- `multimodal.attachment-file`：准确原文件的冻结证明。
- `multimodal.attachment-upload`：只读原上传状态。

`attachmentClientParams(locator)` 只生成 scene、targetId、enterpriseId 及必要的 invoiceBookId/cooperationId 定位；文件页和原上传页分别带 fileId/sessionId。URL 和本地存储不提供身份或权限，实际对象与文件仍由原 Guard 和逐请求文件权威决定。

[官网命名空间适配](../client-business.ts)在唯一装配边界将原业务短路由映射为 `multimodal.*`，同步映射页面目标、动作及原收据。业务端口和同一原操作存储继续使用原路由、原操作号；既有带前缀定位也能读取和按原记录移除，不新建操作账。

## 输入保护与原上传恢复

`CustomerAttachmentConnection` 必须携原页面 generation。当前 client、sessionRevision、authorizationRevision、空间、地点或页面变化后取消请求并隔离迟到结果；旧 connection 不能在同一路由的新页面重新激活。所有动作经原 Runtime 请求前后复权，合作字段绑定原机会/申请，票据字段绑定当前本人匹配原票。

`createCustomerAttachmentOriginals` 按正式 `clientOperationOwnerKey` 保留原安全定位，键格式沿用 `multimodal:attachment-original:<owner>:<target>`。只存 target/uploadKey/sessionId/fileId，写后回读，不存正文、URL 或凭据。创建前先保留原 key；响应丢失只观察同一个 key/session，HTTP 无记录的 null 映射为 browser 合同的 undefined/unknown。过期、失应答和取消不证明失败，不能换号创建；只有原服务确认 completed/failed 后才能结束跟进并释放定位。

`onActivityChange` 并入原父编辑器 dirty/busy。同页办理后的重新读取隐藏并停用旧依据，同时保留编辑组件和输入；拒绝、unknown、准备失败不清草稿，仅当前动作 recorded 后清理。文件忙碌时阻止父提交、同页其他动作、切范围和离开；空闲但有未保存输入时沿原确认。选入回调使用原 ClientLifetime，最终仍由原用户确认及服务端提交，不建立嵌套 form。

## 验证入口与边界

公共字段槽使用原 `npm run build -w @rental-os/platform-client-web`（noEmit）。本组源码沿 [原内存类型入口](../../../../scripts/check-selected-prisma-types.cjs)核对，组合检查保留官网 JSX/strict 选项，并按 Core 正式选项解释源类型链中的服务端 legacy decorators；配置和生成声明只在内存，不覆盖共享 client/dist。短内存冒烟核对命名空间、原操作定位、创建失应答恢复、撤权/旧页面隔离及票据原来源；静态 SSR 只核官网贡献和公共组件能装配。

这些检查不证明真实客户 HTTP、SQL、文件 ACL/存储配置、PUT 字节、浏览器交互或实际下载完成。正式包、DTO/OpenAPI 产物、宿主装配及真实运行由原集成入口核收；本目录不执行迁移或环境操作。
