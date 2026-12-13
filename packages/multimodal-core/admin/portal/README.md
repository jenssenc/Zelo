# 官网后台页面贡献

[index.tsx](index.tsx) 导出 `portalPages()`，由原 CoreAdminContribution 总装配加入。内容列表 → [editor.tsx](editor.tsx) 草稿编辑 → [records.tsx](records.tsx) 审核、独立发布、撤回、归档和原版本；分类、评论举报和合作办理沿同一公共页面/表单/错误及原收据机制。

业务、存储和 HTTP 由 [官网模块](../../src/portal/README.md) 提供。这里不实现权限真值，不保存正文缓存，不接管 Shell、Router、主题或 QueryClient。文件字段只引用原文件及版本，下载授权仍归原文件服务。页面表单的启用状态不能代替服务端核权。

[客户端渠道管理](channel.tsx) 位于系统设置。品牌与站点、首页与公告、栏目文案、联运通道、常见问题、联系与备案沿同一草稿版本。发布和撤回单独确认。品牌色只供官网及货主中心使用，管理账号的个人外观与租户主题不变。
