# 原对象附件办理

公开入口 `@rental-os/multimodal-core/admin/attachments` 提供可嵌入原表单的文件面板；纯浏览器合同和固定HTTP映射从 `@rental-os/multimodal-core/client-attachments` 读取。没有独立文件账、会话或查询缓存。

[connection.ts](connection.ts) 接原后台身份、HTTP与公共 `/files` 传输；[runtime.tsx](runtime.tsx) 隔离页面、会话、权限及容器变化；[panel.tsx](panel.tsx) 处理选择、上传、归档、核对与原号恢复。[originals.ts](originals.ts) 仅保存本主体的 `{target,uploadKey,sessionId?,fileId?}`，不保存URL、正文或提供者头。

[商户编辑页](../integrations/merchant-verification/editor.tsx) 已嵌入 `MerchantEvidenceAttachments`，选择准确proof后附原核验用途，保存草稿与人工核验仍是独立动作；[商户详情](../integrations/merchant-verification/detail.tsx) 沿当前原记录逐文件复权后打开下载。[门户编辑页](../portal/editor.tsx) 通过 [portal-media.tsx](portal-media.tsx) 将准确文件版本、类型和说明选入已保存的原稿；新稿先无媒体保存，媒体不因此自动审核或发布。

[场景字段](scenes.tsx) 还提供票据和结单的原引用转换，具体业务页面须传真实原对象与选择范围。每个父表单将 `onActivityChange` 的dirty/busy合入原未保存/忙碌保护，异步 `onSelect` 必须在 `life.assertCurrent()` 后更新原表单。组件不创建嵌套Form或第二QueryClient。

[服务端](../../src/attachments/README.md) 和 [固定HTTP映射](../../src/attachments/client-routes.ts) 复核当前对象、受众、权限和冻结版本。上传只发送一次PUT；创建或传输失应答保留原定位，只查询原键/会话。原结果completed/failed后可明确结束本机跟进；过期、缺记录和pending不会释放定位或重新上传。

公共浏览器传输来自 `@rental-os/platform-admin/files`，取消沿原页面寿命，禁止业务凭据、重定向与自动重试。原文件列表已接当前对象和选择范围，服务端完整复权后分页；客户票据仅列本人当前已释放文件。私有下载只报告已打开传输，不生成票据下载完成收据。门户发布媒体须逐请求复权，其字节传输未接时不返回脱离撤回检查的私有地址。客户结单文件源仍未接通。类型/内存冒烟不代表真实对象存储或页面验收。
