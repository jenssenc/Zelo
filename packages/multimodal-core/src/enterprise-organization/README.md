# 物流企业的任职组织和首位管理员

已审核企业完成组织核定后，已有有效授权的账号可在开通页直接核实。无账号或尚未分配本业务时，由原开通人员进入[首位管理员账号准备](../employee-applications/README.md)。准备中的邀请和分配未办结前不得更换任职组织。

[企业资料](../../admin/index.tsx)的“核定任职组织”供有开通权、全市范围和公共人员管理权的开通人员使用。[核定页](../../admin/enterprise-organization.tsx)显示企业名称、信用代码与原组织。只列当前租户获权且已启用的组织，按名称及编码辨别，由经办人根据委托依据明确选择。建档人、同名组织或其他企业的管理员均不作为本企业的授权证明。

[服务](service.ts)只允许已审核或已开通的企业变更归属。保存重读组织、企业和修订。已开通企业有未结[开户申请](../employee-applications/README.md)或在岗人员在目标组织下将失去本企业范围时拒绝。原企业更新、变更依据、原号与审计在同一租户写锁内提交，[核定记录](postgres.ts)保留原组织和核定时组织快照，无需重写旧企业收据。撤销成员绑定、公共角色和账号调整分别沿原管理入口。

首位管理员按准确登录账号核对本组织已有人员，显示姓名、组织和编码。只投影本次选人的必要字段，不返回人员目录。开通前重新查验所选账号，实际开通继续由[原企业服务](../service.ts)核原账号、分配、数据范围和签署依据。这里只提供组织范围账号的核对入口，不修改原服务对其他正式授权类型的支持。后续企业管理员通过[员工申请](../../admin/employee-applications.tsx)办理其他岗位，登录业务入口取[本人当前岗位](../enterprise-workspace/README.md)。

变更已开通企业的所属组织前，原执行器逐一核对在岗管理员。至少一人在新组织范围仍能登录、已分配多式联运且具有企业和成员管理权限。保存只核同一候选人及任职版本，保留对所有在岗人员的范围检查，不创建或恢复账号授权。

## 接入

- [子域](module.ts)导出 enterpriseOrganizationModule、createOrganizationServices 和四个[路由](http.ts)。宿主的 manager 沿公共邀请的 currentInvitationManager，directory 使用 PlatformManagementService 原 listOrganizations、listUsers。units 取同一 Native 的 organizationUnit，userIn 取本租户原身份读取，auditIn 取原业务审计。
- 在员工申请表之后登记[前进迁移](../../migrations/002-postgres-business.sql)和统一操作号类型 enterprise_organization。原登记档案保留原历史，不从批量现有账号反推所属组织。公共组织停用和在岗人员变动仍由原平台执行。
- 后台登记 organizationPages 和企业资料动作，开通表单的 AdministratorPicker 保存前须核对同企业、同修订、同账号并调用选择结果的 verify。原号查询仍按原企业和原办理人读取。
