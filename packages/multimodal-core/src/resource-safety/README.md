# 资源安全维护

维护检查标准、场站设备、检查计划、实际检查、缺陷维修、不可用限制、司机计划／实际工作、培训和工时规则。真实资源及场站仍引用运输资源模块原版本；本模块不复制运输资源档案，不操作检测硬件，不代替船舶、铁路或航空责任方的专业结论。

## 原Core接入

- [同源合同](contracts.ts)、[确定性规则](rules.ts)、[业务服务](service.ts)和[PostgreSQL仓储](postgres.ts)从[index.ts](index.ts)导出。
- [ResourceSafetyExecution](ports.ts)沿原`ExecutionRequest`仅扩展permission，回调为原`TransportRepository`加`resourceSafety`，原`TransportAccess`加`resourceSafetyPermissions`。中心提供当前原授权、租户锁、提交前复权，不另建Runtime或权限来源。
- 中心构造`PostgresResourceSafetyRepository(tx,tenantId,writable,{enterprise,audit})`及`MultimodalResourceSafetyService(execution,clock)`。企业读取和审计回调均参加同一事务。`safetyAuditProjection`供原审计统一映射。
- `RESOURCE_SAFETY_PERMISSIONS`为read/manage/review；企业办理另核原administrator/dispatch/operations成员角色及原dataScope。公共资料写入同时要求all和transport-public:manage；监管读权不能办理企业安全经营动作。企业暂停新运输不阻止维护既有安全责任。
- [HTTP定义](http.ts)的`MULTIMODAL_RESOURCE_SAFETY_HTTP`及`createResourceSafetyHttpHandlers`交给原Guard、Nest和OpenAPI。安全核对是只读POST，不生成调度动作。
- [公共后台贡献](../../admin/resource-safety/index.tsx)的`resourceSafetyPages()`并入原admin/index及菜单清单。表单和详情消费同一合同，原收据恢复复用运输模块的公共HTTP／缓存钩子。

## 持久化与原收据

[007-resource-safety.sql](../../migrations/001-postgres-baseline.sql)由专项负责人制备为正式迁移，原模块草稿已核同正文后移除。它追加当前／不可变版本／引用表，并为唯一`multimodal_operations`追加`resource_safety_result`。公共安全记录不伪造企业，同步扩展004的公共结果CHECK，保留原企业必填结果和复合外键。没有新操作表；制备迁移不表示已经执行。

中心统一原收据入口须在解析企业JSON前按`resource_safety_result`分派。`decodeSafetyReceipt(tenantId,operationId,row)`需要`actorId/fingerprint/enterpriseId/result/resourceSafetyResult`；核本人actor后调用`service.assertReceipt({store,access},receipt)`当前复权，再只返回`operationId/action/safety`。原企业合同不变，统一Lookup增加`SafetyReceiptLookup`。其他办理方遇到此操作类型必须返回operation_conflict，不能按absent重试插入。

所有写入均CAS追加版本并在同一原事务保存原收据及审计。执行事实确认后不可覆盖编辑；配置后继草稿保留原生效指针。只有从未生效、未被引用的草稿可删除；已使用对象停用且保留历史。

## 直接消费者

- MM07／17：`readiness`读取当前原资源、检查、维修和限制后返回eligible/blocked/needs_review及依据版本，现沿同一`readinessIn(store,access,resourceId,input)`当前授权方法。已核任务／资源关系的原调度参加者可调用[assessResourceSafetyIn](readiness.ts)，显式提供同事务仓储、可信tenant/enterprise及明确资源版本，复用同一检查与司机规则，不再开启嵌套执行。该评估只返回安全门槛、不授予资源使用权；资源已替换／撤回直接阻断，缺来源确认待核。此读结果不是可调度授权；正式占用仍须在同一个原调度事务核资格、容量和当前关系。当前安全状态不能追溯证明过去时段安全。
- 缺陷不因另一份无关检查通过而消失。维修必须开始→登记完成→引用同对象、完成之后实际通过的检查→有权复核。计划结束、预计维修截止或客户端离线均不解除限制。原检查计划停用也不能清掉旧失败事实。
- 司机规则没有内置监管数值；维护者提供有依据的原规则。滚动24小时工作／驾驶和任务前连续休息分别核对，原记录不完整或未经核实则needs_review，不能把缺失时段计为零工时。连续休息可由首尾相接的多条已核实际记录共同证明；工作、时间缺口或未核记录会中断连续区间，重叠记录仍须核清。
- MM08：`validateInspectionStandard`及`evaluateInspection`按原货类标准、单位、数值阈值、必检项目和有效样本数给出判断。`requiresCargoIsolation`只说明须由MM08在原货物事务应用隔离，不能据此宣称已隔离或已机械剔除。
- 原运输影响接口为可选同事务参加者`transportImpacts.forResource(resourceId,access)`。尚未装配时返回明确not_connected，不返回伪造空清单。接入方必须逐运单当前复权，不能泄漏其他企业任务。

## 仍需接线与核收

中心权限与仓储装配、统一收据和HTTP／菜单由专项负责人接入。MM07真实在途影响、正式占用重核、MM08货物隔离及设备任务冲突尚未集成；设备记录和培训可保存不等于这些验收已经通过。现有安全核对入口针对运输资源／公共节点，设备级任务准入需与MM08同事务接点一并核收。

采用已有TypeScript的noEmit检查与同源OpenAPI转换检查；不启动宿主、不连接业务数据库、不执行迁移。原有包prelint/prebuild可能重建共享依赖，执行前须审阅。完整业务验收仍需要中心装配后的原宿主和真实持久行为证据。

## 原材料填入待核检查草稿

[材料准备合同](material-preparation-contracts.ts)和inspectionMaterialPreparationIn沿原检查、计划及其历史模板复权；saveInspectionMaterial复用原save、版本和收据，只接受既有本企业检查草稿。材料只更新观察字段，检查对象、计划、采样人及实际时间保持；不调用record、评估或解除限制。

[材料元信息](material-contracts.ts)只保存原准备号、结果定位、输入／来源摘要、文件版本及字段位置／置信；值仍只存原observations，requiresHumanReview不表示已经人工复核。普通HTTP保存DTO不接受materialDraft；普通人工改稿不继承旧材料标记，原历史版本保留。旧记录无此元信息仍可读，新响应及JSON快照的消费版本须由根负责人核定。

[运输材料参加者](../ai/transport/inspection-drafts.ts)加入同一原Task Native；原文件ACL／用途、原完成模型结果及正式Task消费者尚需宿主供给。图像识别不在Core事务内重跑模型，缺来源不保存、不判通过。原业务方法的正向、同号恢复和收据／来源失败整体回滚已用明确内存夹具核对；真实文件、Gateway、SQL、HTTP／页面与完整T14门槛仍未验。

## 原材料的普通人工核对展示

[检查详情](../../admin/resource-safety/detail.tsx)在原样本表追加提取置信与材料位置，并复用[材料事实组件](../../admin/resource-safety/inspection-materials.tsx)显示原模板、文件号及版本；原版本历史消费相同组件。无材料标记的旧记录保持原展示，空置信不按零值处理，零置信仍明确显示。样本值、单位与正式评价始终取原记录，展示不保存或确认任何业务。

当前附件合同尚无检验材料场景，页面明确保留原件读取未接边界；不解析说明为文件关系、不拼URL或借其他附件用途读取。真实原件及当前文件权限、普通页面和完整T14仍需原宿主核收。

## 检验材料文件的原业务依据

[文件业务合同](material-document-contracts.ts)固定原检查／货物检验、实际录入企业及独立材料用途。inspectionMaterialDocumentBasisIn只核真实资源检查；新增文件须现有未确认草稿及原计划／模板，读取沿原读权保留历史事实，不要求旧模板当前仍生效。

[同Native参加者](../ai/transport/inspection-document-authority.ts)核当前Core身份、权限范围、仓储及原事务，按分支只消费实际已接的服务。它不上传、读取或持有文件，不写业务收据，也不授文件ACL或模型外发权；正式附件宿主须逐次调用该服务，再沿公共文件的当前用途／ACL办理。材料场景和原图像模型结果尚需根装配，不能借其他附件场景补读权。
