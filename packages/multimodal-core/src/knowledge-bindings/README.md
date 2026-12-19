# 知识来源绑定

本模块把 MM04 的当前分类、已生效发布版本与原 C06 文档版本、ACL 版本关联，供 T01 使用。只保存引用、来源指纹、启用证据及不可变修订，不复制正文、建设索引、发布 C06 文档或修改 ACL。

## 入口与行为

- [service.ts](service.ts) 提供列表、资料、原版本、发布来源、保存草稿、预览、确认启用、撤回及原操作结果。修订立即退回草稿，停止旧绑定参与新检索；撤回保留历史。新建的 `expectedRevision` 为 `0`，后续按当前版本办理。
- [source.ts](source.ts) 核原 MM04 当前指针、定时发布实际版本、分类、有效期和企业状态。公开、货主、企业、政府监管与平台运营各复用原读权；政府监管与平台运营不取得企业经营身份。
- [knowledge.ts](knowledge.ts) 通过原 C06 文档服务和授权端口核文档状态、版本、ACL、有效期及来源导入证明。启用预览和提交均复核；缺失或变化保持不可用。
- [postgres.ts](postgres.ts) 提供同 Native 的参数化仓储、版本 CAS 和有界分页。引用、历史及独立收据已按原候选登记到[038正式迁移](../../migrations/001-postgres-baseline.sql)，清单数据版本为0.1.37，SQL尚未执行。
- [HTTP 合同](http.ts) 提供 7 个管理端点；[后台贡献](../../admin/knowledge-bindings/index.tsx) 提供列表、编辑和详情 3 页，复用原 CorePage、表单、列表及操作恢复。未知结果只读原 `/operations/:id`，不换号重发。
- [子域贡献](module.ts) 只引用宿主原 `knowledgeBindings` 实例，静态声明原 HTTP、薄控制器、后台入口及源码／JS／声明资产；候选 `schema.sql` 不作为正式迁移资产。服务端不加载 React，也不创建第二份知识服务或 C06。
- [服务工厂](services.ts) 从原 `MultimodalExecution`、原适配器的 `bindIn` 和必需的原 `clock` 创建一份服务，并提供同Native `receiptIn`。[根装配](assembly.ts)在原portal建立后组合[宿主适配](host.ts)和根原操作账；普通入口、薄模块和统一原号恢复共用同一服务，不再次进入执行器。
- [原号参加者](operations.ts) 提供 `createKnowledgeBindingOperations`、`decodeIndependentKnowledgeBindingReceipt`及脱敏审计投影，消费[唯一操作索引](../operation-index.ts)，在同一Native保存独立收据及原审计，不再INSERT旧multimodal_operations。[存储包装](storage.ts)保留根同Native的企业／审计及只读围栏，公共NULL不伪造企业或填旧域结果，迁移和数据版本准入由根处理。
- [知识端口](ports.ts)提供原文档／ACL及来源证明引用；T01须经正式AI入口消费绑定，实际检索、片段与ACL仍由原C06执行。Task／工具消费者尚未在本阶段登记，来源选择须在检索前后复核，返回正文沿原`untrusted_data`契约。
- [引用合同](reference-contracts.ts)是T01原知识请求、来源、结果及人工接续schema的唯一声明；原AI合同转出复用。浏览器通过`import type { KnowledgeSearchOutput, KnowledgeDocumentSource } from "@rental-os/multimodal-core/knowledge-references"`消费[纯类型出口](reference-types.ts)，不加载服务、原收据或C06。选择及原来源查看仍须宿主按当前身份、请求寿命和原ACL复权，类型可用不代表知识已经接通。

## 宿主接线

1. 在原依赖就绪后，一次调用 [createKnowledgeBindingServices](services.ts) 并传入 `{ execution, bindIn, clock }`。工厂先调用原 [createKnowledgeBindingExecution](execution.ts)，再用该适配器与原时钟创建唯一 `MultimodalKnowledgeBindingsService`；返回的 `{ knowledgeBindings }` 供根与 [knowledgeBindingsModule](module.ts) 共用。`bindIn` 沿原适配器参数类型，须提供同一 Native 下的 MM04 服务、唯一操作账参加者、原 C06 端口及当前身份复权；绑定与操作收据须同事务提交、冲突回滚。根须在 portal／operations／knowledge／revalidate 来源可用后装配，不把工厂放入根实例尚未完成的早期循环；工厂本身不调用绑定、时钟或业务端口。
2. 在 `bindIn` 中以原Native、tenantId、可信writable和真实 `enterprise(tx, tenantId, enterpriseId)`／`audit(tx, receipt)` 依赖创建 [createKnowledgeBindingOperations](operations.ts)。保存依次调用原saveMultimodalOperationIndex且storage_kind=knowledge_binding、写独立BindingReceipt、写原审计，任一步失败交外层原事务。企业快照从同一Native查得并核租户／企业，只进入统一索引enterprise_snapshot；统一索引只有身份／指纹／企业及存储定位，动作、状态、受众、真实修订仍留独立脱敏正文和独立列。读取从multimodal_operation_index LEFT JOIN独立表，以request_sha256 AS fingerprint、enterprise_snapshot AS result及storage_kind交原统一索引／领域解码；legacy历史行有完整本域正文才可recorded，新知识定位缺正文或混域直接拒绝，其他定位无本域关联且领域列全NULL时为other，缺索引为absent。局部空值、JSON或原号不一致拒绝。根沿KnowledgeBindingReceiptRow具名别名登记，不因参加者存在取得业务授权。
3. 将 [knowledgeBindingsModule](module.ts) 加入根静态子域登记，供给准确的 `knowledgeBindings: MultimodalKnowledgeBindingsService`；`createServices` 仅返回该原实例。[module-http.ts](module-http.ts) 直接引用原 `KNOWLEDGE_BINDING_HTTP` 七个具名声明并重导出原 `callKnowledgeBindingEndpoint`；[nest.ts](nest.ts) 使用同一 `cores/multimodal` 前缀和原 `MULTIMODAL_HTTP_SERVICE`／`MULTIMODAL_HTTP_PRINCIPAL`，经 `invokeMultimodalHttp` 调用原处理器。七入口均 `no-store`，两个 POST 明确返回 200；参数与分页仍交原 schema 解析。HTTP 读取／保存需 `portal:manage`，确认动作需 `portal:publish`；服务读取仍核 `portal:read`，保存／确认沿原权限并核完整运营范围。根负责原 Guard/OpenAPI、包出口与后台登记，不重复贡献这七个旧键。
4. `BindingKnowledge.context` 必须是当前真实获权的 AI 上下文，`ports` 使用原 C06 持久化服务。`provenance.readIn` 必须从正式导入/文件绑定证据证明指定发布版本及指纹对应指定文档版本，并返回稳定证据版本；人工备注、相同标题和请求字段不能替代证明。
5. 在原 T01 同 Native 调用寿命内使用 `withKnowledgeSourcesIn`，将回调取得的来源交原 `CommonToolCall.knowledge`。`projection` 来自获权场景/Task，不由模型或 HTTP 选择。订单、客户关系引用还须由 `references.assertIn` 核原对象当前读权和来源关联；缺该参加者返回不可用。

## 尚未接通的边界

当前 T01 合同要求 `tenant` 范围，而原 C06 Prisma 检索适配只接受 `workspace`。本模块不伪造 workspace 或用户身份；宿主需先提供正式兼容的范围实现。缺真实范围或来源导入证明时，管理预览返回 `not_connected`，不能启用，AI 不取得假空知识源。

独立收据的tenant／operation父键沿原VARCHAR(191)／VARCHAR(36)和utf8mb4_bin；只保存脱敏领域结果，不保存知识正文、来源文件或C06凭据。enterpriseId=NULL时统一索引的企业／快照均为SQL NULL，本包装不再特设拒绝。038及候选schema／receipt-schema保留首次父键，不改历史SQL或旧030 CHECK；039前进迁移的统一索引、旧键回填与FK改接由根处理，未安装对应数据版本的宿主仍须拒绝准入，不能伪造企业或填旧域结果取得成功。

根中央合同、收据分派、七项HTTP／薄控制器、三页后台、包资产和038迁移已接静态登记，服务工厂、宿主、存储及原号参加者均使用正式源码／JS／声明资产。来源导入证明、真实tenant范围、公共NULL兼容及T01的Task／工具消费者仍待原负责人接通；薄模块继续只引用原实例。内存端口下的服务冒烟只能证明本模块与原服务的调用行为，不能代替真实 SQL、HTTP、C06 持久化或登录页面验收。
