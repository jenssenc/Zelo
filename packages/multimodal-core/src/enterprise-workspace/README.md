# 登录后的企业业务与运营资料

[业务首页和菜单入口](../../admin/enterprise-workspace.tsx)从[当前岗位查询](service.ts)读取登录账号在本租户的有效任职。企业建档人、同组织人员、客户成员或曾经在岗者都不能据此取得当前企业身份。只在本人数据范围内查询已开通、暂停新增的企业。暂停企业保留原历史查询和受限处置，原服务继续核每项办理权限。

只有一个适用岗位时直接展示该企业业务。兼任人员明确选择企业，选择仅在当前登录会话内生效。切换通过登记导航，岗位撤销、修订变化或不适用于目标菜单时须重新确认。没有在岗关系时仍可从物流企业管理回看本人获权的入驻申请。原对象深链不改写企业参数。

[业务概览](../../admin/workplace-overview.tsx)按当前岗位和菜单权读取询价、合同、运单、客户、费用、收付款、开票申请或在岗成员。数字取各自的原列表总数，在岗人数按原成员有效状态计算。点击进入登记的原业务页。每项失败独立提示，不以空数据替代失败，不合并多家企业的资金和人员。

[运营查询](../../admin/reporting/operations.tsx)默认显示授权企业目录，名称筛选在服务端分页前执行。运营明细另核本租户原企业集合和企业资料读取权，仅返回登记身份、联系方式、状态和版本时间，不携带人员账号、审核意见和原始证明。兼任政府开通、监管人员保留原入口。仅有运营读权不能代企业经营。

## 装配与核对

- 在[服务端子域](../subdomains/registry.ts)登记 [enterpriseWorkspaceModule](module.ts)，由[原服务](../service.ts)使用同一 execution 调用 createWorkspaceServices 并提供 enterpriseWorkspace。原成员表与企业表通过同一 Native 读取，不增表或新权限。
- [HTTP 汇总](../subdomains/http.ts)仅引入[浏览器安全合同](http.ts)中的 WORKSPACE_HTTP。原宿主安装控制器和服务提供者。两个 GET 均为后台身份且不缓存，范围与主体不由请求提交。
- [后台子域](../../admin/subdomains.ts)登记 enterpriseWorkspacePages。独立多式联运后台在 createPlatformAdminApplication 的 initialPage 指定 coreId 为 multimodal、pageId 为 my-business。宿主仍按已登记页面权限决定能否进入，不改变其他 Core、SaaS 管理员或客户官网的登录行为。
- 核对单企业直达、多任职切换、岗位变更、运营授权范围及按名称翻页。真实登录、未保存保护、数据库和附件授权仍需在对应宿主核验。
