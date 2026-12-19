# 货主实名与企业认证

[本人账户](../customer-profile/client.ts)与[本人关联申请](../portal/account-applications/link-client.ts)均可进入认证。个人客户仅按已核准开通的原申请、真实账号与当前有效成员修订确定本人；同名、联系方式、其他授权人员都不能代替。单位由当前组织管理员办理。资料只用于核验客户主体及经办授权，平台运营审核，独立于登录认证、开户申请、付款绑定和合同。

## 本人办理与审核

[客户适配](client.ts)列明个人实名证明或企业营业执照和授权委托书。在原 createProfileClientPort 第三个参数提供本次客户会话的公共上传连接。文件定位存储按登录租户、本人、工作空间、客户档案和材料类型分区；不能跨人共用同一原上传定位。宿主在 profile-customer-certify 调用 verification.materialInputs(params,scope,life)，每项 browser 沿原上传控件办理上传、回查和确定终态后的清理。仅上传完成不会提交审核。核对已冻结文件后从原 ClientAction 提交，失去响应只查同一操作号。未装上传连接时只读状态。

[运营审核页](../../admin/customer-verification.tsx)只列本人有权的当前待审记录。审核人需有原入驻审核、全市运营读取和 customer-verification:review，且在运营企业范围内，不能审核本人、任职企业或自己参与的客户组织。原件经[公共文件授权](../attachments/authority.ts)逐份核对当前提交人、企业、客户、用途、文件版本和冻结摘要后交原下载服务。客户仅可观察本人上传；普通企业、运营只读人员不能下载。公共存储必须提供真实冻结和准确版本持有。审核通过、退补、拒绝后原审核入口不再签发下载；已签发引用的有效期沿公共文件服务。

[原服务](service.ts)在同一事务追加[原版本](postgres.ts)、唯一操作号和审计。退补后重新提交，前次材料及原操作收据不覆盖。客户档案或原申请人任职修订改变，须按当前档案重新核验。[客户目录](../portal/account-applications/customer-accounts.ts)只取认证状态，不返回文件、内部证据或办理人。

## 集成和核对

- [账号服务工厂](../employee-applications/assembly.ts)创建唯一的 [customerVerification](services.ts)，复用原 execution、同事务 userIn 和 auditIn。[账号子域](../employee-applications/registry.ts)、[路由](../employee-applications/routes.ts)和[后台登记](../../admin/enterprise-accounts.tsx)均包含货主认证，无需二次创建。根 connectAttachments 调用[原工厂](../attachments/participants.ts)时传入 `customerVerification: this.customerVerification.connectFiles(input.files)`。同一实例只接受同一文件来源，缺少准确版本持有时保留进度查询并明确不能递件。
- 正式安装须沿 [版本表](../../migrations/002-postgres-business.sql) 前进迁移，统一操作索引登记 customer_verification；个人本人核验依赖原 [开户表](../../migrations/002-postgres-business.sql) 和 portal_application 原号。不得从企业联系人、上传人或当前登录名补建身份。公共对象存储登记 multimodal / customer_verification / customer_identity，仅支持 JPEG、PNG 和 PDF。
- [请求响应](http.ts)复用原上传收据和根 OpenAPI 对上传头的映射。[领域合同](contracts.ts)不向申请人发送原件定位或内部审核意见。定向检查入口为原 check-selected-prisma-types.cjs 的本目录 module.ts、客户资料 client.ts、后台审核及客户目录。实际验收还需真实客户和运营会话、原迁移、文件持有审计及受控上传下载。
