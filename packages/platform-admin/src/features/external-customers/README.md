# 外部客户管理

`@rental-os/platform-admin/external-customers` 提供 `ExternalCustomersPage`、正式路径及当前权限判断。宿主在 `createPlatformAdminApplication` 传 `externalCustomersPage: ExternalCustomersPage`；同版 API 必须选择 `externalClients`，默认未选 API 不显示此选装页面。权限来源为基础租户 membership：租户管理员，或完整租户数据范围和 `system:client:manage`，不读取当前 Core 的管理员名称来放行。

[页面](ExternalCustomersPage.tsx) → [同一宿主请求及原定位](client.ts) → [客户服务](../../../../platform-server/src/modules/external-clients/README.md)。页面复用原 React／UIArc、表单、列表筛选、刷新、确认与未知结果提示；没有另一套身份、主题或开户服务。

“客户账号”支持服务端名称／号码尾四位查找、状态及游标翻页，名单不含明文号码或邀请；人工开户在专用表单输入完整号码，成功后生成只交本人使用的短时邀请。“申请审核”区分开户与注销，保留原原因、当前检查、审核依据和时间。“客户政策”只选择当前固定 Core 登记的精确业务、原收据和 Agent 权限；保存不授予角色。

客户政策可主动重新读取当前政策与 Core 目录；存在未保存草稿时先确认放弃。暂时读取失败保留已有表单并暂停保存，恢复读取后才能继续；权限或其他永久拒绝则清除旧受保护表单。两项读取全部成功且原页面身份仍有效后才采用新依据；这项读取不会重派或解除尚待核对的原写入。

管理命令先在本标签保存原键；失应答和普通 HTTP 错误都保留原定位，只能查询或原子关闭同一请求。关闭请求时若已完成开户邀请，仍返回同一当前可用的本人链接，不能把已完成说成撤销。刷新失败不抹掉已确认的结果，存储失败关闭新写入。切身份、卸载或隐藏页面使旧回调失效；恢复页面不会采用隐藏前的迟到结果。未保存表单使用原离开保护，不以切页丢弃政策草稿。

源码检查不替代实际登录后台、窄屏及真实数据验收。开户／审核／停用、短信外发、Core 注销责任和迁移仍遵守宿主的独立运行授权。

本仓 `dev:external-client` 使用真实客户管理入口及公共 Vite 合同预构建；生产 `build:external-client` 通过不代表开发页面已正确解析 linked workspace 的 CommonJS 出口。宿主继续复用同一 React／UIArc 和原公共合同，不另造主题或身份实例。
