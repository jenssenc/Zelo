# 企业收款渠道后台

[入口](index.tsx)导出 `paymentIntegrationPages(): CoreAdminContribution<ComponentType>["pages"]`，中心将其合并到原多式联运页面/菜单/包资产注册，传原CorePageHost、会话、HTTP与查询缓存。领域和持久化接线见[支付模块](../../../src/integrations/payments/README.md)，页面只消费其八条operator HTTP定义，不暴露经营字段给客户，不创建框架、token、QueryClient、颜色或私有主题。

| 页面 | 输入和普通办理 |
| --- | --- |
| `payment-integrations` | 无参数；原企业分页选择 |
| `payment-merchants` | `enterpriseId` UUID；本企业商户列表、新建草稿 |
| `payment-merchant-edit` | `enterpriseId`、`bindingId` UUID或`new`；[草稿编辑](editor.tsx)，原账户尾号/配置公开版本选择、签约核验引用 |
| `payment-merchant-detail` | `enterpriseId`、`bindingId`；[详情](detail.tsx)，核验启用/停用、原依据、实际就绪及原子单定位 |
| `payment-original` | `enterpriseId`、`bindingId`、`itemId` UUID；[原号恢复](recovery.tsx)，当前原子单、渠道付款与银行到账分别显示、持久证据、申请原作业查单 |

页面权限沿 `payment-integrations:read/manage/verify/recover`，动作执行前再由公共宿主检查。服务端仍逐企业、岗位和对象复权，前端状态不授予权限；政府仅可读。原子单读取还依赖 `originalForOperatorIn`的原客户/项目/财务范围，不能把普通连接读取权限当整单财务权限。

[共享适配](shared.tsx)复用原 `useMultimodalOriginalOperation`。仅保存原操作定位，失应答后走唯一 `/operations/:operationId`；中心须装配 `PaymentIntegrationReceiptLookup`、专用解码和当前复权。切租户/范围/对象时由原请求寿命释放旧页面；未知结果锁住提交，不生成新付款号。`CorePage/CoreList/useCoreForm/RecordDetailLayout/QueryState/UnsavedChangesGuard`及确认/错误处理全部沿公共组件，没有回车绕过确认的直接onFinish写入。

商户草稿不等于已核验，绑定启用不等于渠道可外发。未接通原因直接显示服务原结果，原财务人工方案继续可办。查单管理收据只表示原query任务已持久登记；付款是否成功仍读取原子单，不以技术ACK或任务创建代替资金事实。

2026-12-05必要类型检查：原内存入口3个roots、1467个sources、0诊断、0落盘。未启服务或浏览器，未做真实后台实页、HTTP/数据库持久化、客户二维码、支付环境验收。没有新增测试脚本或临时产物。
