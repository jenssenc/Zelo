# 企业商户人工核验后台

[merchantVerificationPages](index.tsx) 返回六个普通页面贡献：企业选择、核验列表、草稿、详情/人工办理、换版、原历史版本。中心统一注册页面、父菜单、权限、包资产；唯一服务与准确接线见 [领域 README](../../../src/integrations/merchant-verification/README.md)。

- [editor.tsx](editor.tsx)：复用 CorePage/useCoreForm/Form/Select，当前企业已核账户与底座公开配置选择；已归档文件引用及用途、签约金额/依据输入。草稿保存不产生核验，已核身份换版另建；保留 CAS、未保存保护、错误/加载、切会话请求寿命。
- [detail.tsx](detail.tsx)：RecordDetailLayout/RecordDetailStack 展示原主体、账户尾号、证据摘要/版本和核验引用；先读当前材料再确认人工核验，或停用/登记新版；公共受保护下载、原收据恢复和只读历史版本。服务回显 canEdit/canVerify/canDisable 与当前页面权限共同控制呈现，服务端独立复权。
- [shared.tsx](shared.tsx)：沿 `useMultimodalOriginalOperation` 的唯一 `/operations/:id`，只保存原操作定位，unknown 不重做。中心须将本模块收据注册进该统一入口；专用观察定义只是同一原账投影。

普通 HTTP 均为 `/enterprises/:enterpriseId/merchant-verifications` 系列，目录为 `/enterprises/:enterpriseId/merchant-verification-catalog`；原路由定义见 [http.ts](../../../src/integrations/merchant-verification/http.ts)。核验操作只消费原 payment-integrations read/manage/verify 权限，不赋权客户/政府。

公共文件未装配时草稿可保存，核验/查看按真实状态拒绝；编辑页已嵌入[原材料上传与选择](../../attachments/README.md)，消费公共原会话/传输；当前草稿可选入本人新材料，原审核人按原创建者及准确记录读取。详情沿同一文件参加者和当前页面寿命下载，原文件ID不按UUID截断。没有私有样式、token、QueryClient、登录逻辑或业务金额计算。必要类型检查和短服务冒烟详见领域说明；未启浏览器或验证实际页面，不据静态结果声称前后台验收通过。
