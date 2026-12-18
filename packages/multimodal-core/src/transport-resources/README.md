# 运输资源模块

公共节点和参考线路没有企业归属；企业服务、资源和班期必须关联同租户真实企业。模块维护资料及发布版本，不把发布、来源确认、运力预留或执行混为同一事实。

## 接入路径

- [合同](contracts.ts) → [服务](service.ts) → [原事务端口](ports.ts) → [PostgreSQL参加者](postgres.ts)。模块总出口为[index.ts](index.ts)。
- [HTTP定义及解析适配](http.ts)只交给本Core原Guard、Nest和OpenAPI注册。[后台贡献](../../admin/transport-resources/index.tsx)交给原Core后台注册表。
- [004迁移](../../migrations/001-postgres-baseline.sql)制备版本表、版本引用和原操作表兼容列，模块导入和应用启动均不执行DDL。

## 中心装配

1. 将`TRANSPORT_PERMISSIONS`接入当前权限联合，并由原Auth/Guard/ALS取得`TransportAccess.transportPermissions`。公共维护和审核必须是`dataScope=all`且具有对应显式权限；监管只读不能推导经营或公共写权。企业办理还检查原成员关系和岗位。
2. 用原执行器提供`TransportExecution.run(request, work)`：`request`是原`ExecutionRequest`仅替换permission类型；回调取得原`EnterpriseRepository`加`transportResources`，原`EnterpriseAccess`加`transportPermissions`。原租户写锁、提交前复权和事务隔离继续适用，不创建嵌套事务。
3. 同一事务内构造`PostgresTransportResourcesRepository(tx, tenantId, writable, { enterprise, audit })`。`enterprise(id)`委托本事务原企业仓储的`find(id)`；`audit(receipt)`沿原审计参加者处理`transportAuditProjection(receipt)`。业务版本、引用、原收据、审计必须一起提交或一起回滚。
4. 构造`MultimodalTransportResourcesService(execution, clock)`。如需关联计费规则，原同事务仓储提供`billing.rule(enterpriseId,id)`，接口直接复用计费模块`BillingRepository`；未装配时带报价规则的保存明确拒绝。引用保存MM16逻辑`version`，不把其修订号当版本号，只接已发布销售规则。
5. 将`MULTIMODAL_TRANSPORT_HTTP`并入本Core原HTTP定义；`createTransportHttpHandlers(service)`给出每个定义的闭合解析和服务映射。原控制器调用这些处理器，继续用原错误信封与当前principal。`transportSavePublic`和`transportSaveEnterprise`分开，路径企业在原事务内再次校验；公共审核不提供修改企业业务内容的动作。
6. 将`transportResourcesPages()`并入原`admin/index`页面贡献及配套菜单清单。模块内部只相对导入本Core合同；跨包公共组件均使用`@rental-os/platform-admin/core`和`/ui`正式出口，无私有外壳、主题、token或HTTP客户端。

## 唯一原收据

`multimodal_operations`仍是唯一操作账。公共运输收据的`enterprise_id/result`同时为SQL NULL，`transport_result`保存`TransportReceiptSchema`；企业运输收据还保存真实企业原结果以满足原外键和兼容约束。

中心统一`GET operations/:operationId`须在`EnterpriseSchema.parse(result)`之前按`transport_result`分派。用`decodeTransportReceipt(tenantId,operationId,row)`校验原数据，row字段为`actorId/fingerprint/enterpriseId/result/transportResult`。先核本人actor，再在当前原事务通过`service.assertReceipt({store,access},receipt)`复权，最后只投影`operationId/action/record`。统一Lookup增加`TransportReceiptLookup`分支；原企业Receipt合同仍保留必填enterprise。统一入口的Guard与服务权限需支持运输读取者，不可强制其具有无关企业申请权限。

本仓储`operation()`明确返回`absent/other/recorded`。任意其他模块占用相同操作号均返回`operation_conflict`，原表主键冲突也如此。中心旧企业和计费路径遇到运输收据同样必须报告冲突，不能把它当未找到后插入。unknown只读取原号；后台保留定位，不自动重试写入。

## 版本与能力边界

每次保存或决策均CAS更新当前修订并追加完整版本。原节点引用、来源时间及确认依据不被后继改版覆盖；停用保留历史。已发布班期编辑后撤下原公开能力，后继须重新核权及核容量发布。

物理身份按登记体系、资源类别、编号唯一保存。普通可空列`live_identifier`由原仓储同事务维护，只有可删除草稿置NULL，CHECK和唯一约束共同约束其与原身份一致；不依赖生成列扩展公共结构解释器。发布班期核当前发布的真实资源版本、经营关系、同单位容量和重叠班期；司机不贡献重量或箱位。自有车辆和挂车各自构成容量上限，不能简单相加；外部总量未知时只登记已确认份额，不推导供应方剩余量。外部接口状态固定为真实`not_connected`，人工材料确认不表示接口连通。

`transportPublicProjection`是供公共官网接入的最小字段投影，不是公开授权入口；调用者仍须核实际发布指针、当前企业状态和公开范围。它不暴露采购价、资源私档、凭证正文或成员信息。原MM04公共入口由中心接入。

原MM07负责容量预留与占用；原MM18负责安全停用窗口；原MM17负责优化。尚未接入这些事实时，此模块只说明原版本登记／确认容量，不能宣称当前可售余量或安全可调度。跨企业物理资源授权引用仍待补充，现阶段跨企业只能登记真实采购份额，不能复制物理档案。

## 校验入口

后台和后端沿既有TypeScript检查；先审阅package脚本，因为prelint/prebuild会重建公共依赖。可使用已安装TypeScript的`noEmit`源码合同检查，不连接业务、不生成产物。HTTP schema没有ZodEffects，关联、时间、身份、容量和业务状态语义由原服务严格校验，OpenAPI描述明示这些限制。类型检查不代表迁移、原宿主接线或业务验收。
