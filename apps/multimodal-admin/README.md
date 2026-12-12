# 多式联运管理后台装配

使用原 `createPlatformAdminApplication`、公共 Shell／Router／会话／HTTP／主题，业务仅由[多式联运页面贡献](../../packages/multimodal-core/admin/index.tsx)登记。政府与企业按原权限进入同一个后台。

与 [API](../multimodal-api/README.md)选择相同的本地标准包和 `CORE_DEPLOYMENT_LOCK`。构建会检查实际包摘要与清单，不接收浏览器提供的清单、不使用 mock 宿主。

```sh
npm run build -w @rental-os/multimodal-admin
```

构建不读取 `.env`；可由进程设置 `VITE_API_BASE_URL`，默认 `/api`。本地启动须另有运行授权，默认仅监听 `127.0.0.1:5188`，`API_PROXY_TARGET` 由获权环境显式提供。

页面包括企业列表、详情、申请、审核、开通、停用／恢复、企业成员及 Core 设置。每个表单使用 `useCoreForm`／未保存保护，写入禁用认证重试，未知结果只核原收据。公共样式没有本 Core 覆盖值。开发宿主显式预构建当前公共页面实际消费的 CommonJS 合同出口，避免 workspace 链接跳过预构建导致首屏缺少具名导出；正式构建仍走原 Vite 接点。实际主题、窄屏、键盘、撤权、持久化和双端联调验收须在真实选中宿主另行完成。
