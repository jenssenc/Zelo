# Rental 治理后台

[页面贡献](<index.tsx>)提供品类与业务规则的单一入口。[页面描述](<pages.ts>)复用原 `/rental/settings` 地址、页名与入口权限，页签内的保存、发布及历史读取继续使用原业务权限。

## 三个行业的配置模板

原[新建品类向导](<CategoryCreationDialog.tsx>)提供“场地与空间租赁”“会展与活动设备租赁”“服饰与礼服租赁”三个可选来源。模板由 [Core 模板目录](<../../src/category-creation-templates.ts>)和[行业定义](<../../src/category-industry-templates.ts>)提供；前端、HTTP 合同和 AI 读取器消费同一模板标识。原单件、数量和套装三个通用模板继续保留。

模板只是新草稿的起点。平台管理人员填写独立品类编码、名称和版本，选择受支持的库存、计价、履约及能力，先核对预览，再创建草稿。新草稿的品类开放范围仍是“未开放”；后续校验、发布、采用政策、租户开通和空间采用沿原治理办理。选择模板不会自动修改旧品类、建立经营空间、登记库存或发布价格，也不会代替租户订阅与当前权限。

当前服务保留原动态创建门禁：只有非 production 环境且原 `RENTAL_CATEGORY_DYNAMIC_CREATION=true` 时可新建；门禁未开时可查看模板、核对预览，不能提交新建。本文不授予修改部署开关或生产启用权限。原操作收据读取独立于新建门禁，仍核当前 SaaS 身份及原权限。

### 场地与空间租赁

| 配置对象 | 建议配置及原机制 |
| --- | --- |
| 场馆与资源 | 场馆使用原地点；每个可独立预约的会议室、摄影棚、活动厅或分区建立独立商品和一件实际资产。面积、人数、布局、设施和使用限制放商品属性，内部进场指引放单件资产字段。 |
| 整场与分区 | A、B 分区各有一份实际库存，整场商品是引用 A×1、B×1 的套装。整场不再建另一份实物；组件为必选、无替代，不用嵌套套装。原组件占用与同单合并需求核验防止整场和分区重复出租。 |
| 预订精度 | 指定场地采用原 `exact_model` 预占；不同房间不应作为可替代型号混入同一预订组。可以复用价格，但需核对该入口实际冻结的预订精度。 |
| 时间与价格 | 经营空间配置营业时区、周营业模板、例外日期和入离场时段。支持小时、24 小时、自然日；默认小时。费率、小时粒度、起租量、日期及时段价格由原价格版本设置。30 分钟粒度表示按原半小时计费块计数，不能把每块金额当整小时价直接填写。 |
| 布场与清场 | 原领取前/归还后缓冲扩大库存占用，不加到计租时长。场地布置、清场保洁、技术支持是可选服务名称预设，实际售价、适用范围及容量需单独配置。 |
| 交接验收 | 复用原交接和检查：设施完好、清洁状态、钥匙/通行物及说明。需要维修/清洁时走原处置、工单和阻租恢复。 |

“容纳人数”是公开商品信息，模板不自动判断报名人数；检查或现场规则仍由原业务办理。固定每周预约、入场码核销、门禁设备和场内人员调度不属于该模板能力。营业时段约束原预订/履约动作，不能据此声称已有覆盖每一分钟的场地开放时间验证。

### 会展与活动设备租赁

| 配置对象 | 建议配置及原机制 |
| --- | --- |
| 设备与物料 | 音响、灯光等需逐件追踪的设备使用单件库存；同规格桌椅、展架等使用数量库存；活动套装引用实际组件。设备类型、型号、功率、接口及安装条件放商品，序列号、成色放资产。 |
| 套装 | 默认可选原 `kit_handover`，仅在套装上适用。启用须有已注册的 `kit-1.0` 实现和对应空间能力，交接必须明确记录附件是否齐全；缺实现时原校验拒绝。 |
| 租期与费用 | 小时、24 小时、自然日、周，默认24小时。原租金、押金、运输、安装、撤场和技术服务分别定价；模板没有提供商户售价或费用占用量。 |
| 出入库与现场 | 复用原门店交接、配送和现场交接；仓库、配送点、项目地点由商户配置。原订单配货、套装组件、部分归还、检查及异常处置继续决定库存。 |
| 配送范围 | 配送权益、地址/地点、人员与服务容量仍核原授权和配置。添加“运输”服务名称不会创建运输任务、车辆或人员排程。 |

本片不新建项目制多批次出库、布撤场任务编排或车队调度。需要这些能力时应明确接原订单、库存和调度对象，不能用一段商品备注代表正式执行结果。

### 服饰与礼服租赁

| 配置对象 | 建议配置及原机制 |
| --- | --- |
| 款式、尺码与颜色 | 每种款式＋尺码＋颜色建立独立商品，例如“A款白色礼服/M”和“A款白色礼服/L”。不同尺码分别有库存，使用指定型号预订，不允许仅在订单备注中选尺寸。 |
| 库存 | 贵重礼服、婚纱逐件登记衣物编号；同规格演出服可按数量管理；服饰与配饰套装引用实际组件，同样使用原套装交接检查。 |
| 属性可见性 | 服饰类型、款号、尺码、颜色、面料、成衣尺寸和护理要求为商品字段。单件编号、成色和修改摘要仅在原资产权限内读取；客户量体信息不得填进公开商品属性。 |
| 租期与履约 | 支持24小时、自然日、周，默认自然日；门店取还、配送和承运寄送沿原入口。自然日按经营时区切分，承运能力及费用必须实际可用。 |
| 清洗与修改 | 清洗、尺寸修改、配送是服务名称预设。清洗费与周转占用分别配置；归还污渍、破损及配饰检查沿原模板，实际待清洗/维修通过原处置或单件工单办理，验收后按原恢复动作释放。固定缓冲不代表清洗已验收。 |

模板不包含独立试穿预约、客户量体档案或裁缝排程。款式字段不会生成上述记录；后续确需开发时继续沿原对象、权限、同一库存和操作收据扩展。

### 启用核对

1. 平台先预览完整定义，核对所选能力及其执行版本；新建、发布、开放与采用分别由原权限执行。
2. 商户配置地点、营业时区/日历、商品与实际库存，确认场地/尺码的预订精度和套装组件不重复。
3. 发布商户实际价格、规则、检查模板及所需服务；模板样例金额为0，不代表已批准的售价，不能直接当营业价格使用。
4. 在获准的验证环境沿原报价、预占、交接、归还代表链核对。库存不足、未开放、未发布、能力缺失或权限不足都应由原服务拒绝；unknown 使用原操作核对。
5. 三个行业模板不自动绑定“行业扩展八模块”的 Pro 权益。采用基础租赁能力遵循原权限/订阅，若使用单独的 Pro 经营功能，再核该功能的正式权益。


## 接入

宿主从 `@rental-os/rental-core/admin/governance` 导入 `createRentalGovernanceAdminContribution`，传入实现版本和当前上下文 Hook，再将贡献合入同一 Rental 页面注册表。[上下文工厂](<page-context.tsx>)接收原已验证会话、当前范围读取、原请求 Runtime、会话刷新和列表身份。范围变化时更换宿主的 `lifetimeKey`，请求派发前与返回后均复验同一身份。

宿主提供真实 `getSession`、`refreshSession` 和 `currentScopeKey`，经营空间、租户、用户、权限及 epoch 沿原身份投影。治理页引用商业页的正式描述定位价格入口，商业页须在同一受权注册表中。

- `admin/governance` 导出页面贡献、上下文工厂和语言资源。
- `admin/governance/pages` 导出页面、聚合入口权限和原权限码。
- `admin/governance/context` 导出当前会话与组件插槽合同。
- `admin/governance/client` 导出治理和品类准备客户端。
- `admin/governance/logic` 导出原 AI / Copilot 使用的权限、字段映射、选项及兼容关系编辑器。

公共 UI、表单和页头来自 platform-admin，SettingsGroups 与 WorkspacePageActions 沿公共 shell 同源出口消费。按钮、回车和确认入口共用已有公共 Core 表单驱动，保存中保护原编辑对象。宿主将 [rentalGovernanceMessages](<messages.ts>) 合入同一个 LocaleProvider。

“品类版本助手”使用 `CorePage` 的页头辅助动作，保持原默认按钮和展开状态。它仅在品类页签、当前采用权限和实际助手接点均可用时显示，离开当前页面或撤销权限后的旧动作不能打开助手。

## 调用链

[RentalGovernancePage](<RentalGovernancePage.tsx>)按同一权限对象生成页签，分别进入 [CategoryTab](<CategoryTab.tsx>)、[RulesTab](<RulesTab.tsx>)、[CalendarTab](<CalendarTab.tsx>)、[MembershipRewardRulesTab](<MembershipRewardRulesTab.tsx>)和 [NotificationsTab](<NotificationsTab.tsx>)。[治理客户端](<client.ts>)委托原 Rental HTTP，金额、版本生效、日历冲突与投递结果继续由原服务端裁定。整体 business-settings 保存由最近的服务端快照合并当前页签补丁，未保存分区保持各自草稿。

规则编辑与向导共用 [ruleSections](<ruleSections.tsx>)的原字段和映射。恢复从原版本生成新草稿，发布沿原预览、生效时点和原因。日历的月历、全年及列表共用原日期对象，范围覆盖保留预览与确认、已选字段、时分秒和 expectedRevision。

## 品类准备与恢复

[CategoryPreparationDialog](<CategoryPreparationDialog.tsx>)使用 [品类准备客户端](<category-preparation-client.ts>)读取候选、实体及原批次。已保存批次、采用操作、损坏引用和 unknown 继续沿 [原批次 Hook](<useCategoryPreparationSave.ts>)、[原采用 Hook](<useCategoryAdoption.ts>)与 [原引用记录](<categoryAdoptionPending.ts>)处理。

采用引用的稳定存储键仍按租户、用户、经营空间三元组构造，epoch 单独绑定当前视图。确认收据后先刷新真实会话，再核当前 profile 的 adoptionRevision 和 targetVersion，最后刷新原查询。保存或采用已确认、页面刷新失败时保留 saved_unread / adopted_unread，继续读取原结果。

[兼容关系编辑器](<CategoryCompatibilityRelationsEditor.tsx>)接收实际读取 API、原 scopeKey 和父级禁用状态，供治理与原品类助手共用。读取保持当前实体范围与取消信号，编辑只更新原本地草稿。[AI / Copilot 插槽](<page-context.tsx>)由宿主按实际接线提供，原宿主注入 CategoryAssistFlow、RuleSourceEntry、CalendarSourceEntry 和 CopilotSection，沿原任务、字段投影和批准链运行。

## 兼容与验证

原 [治理路由](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/settings/RentalGovernancePage.tsx>)和 [会话适配](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/features/settings/legacy-governance-context.tsx>)消费同一正文。[旧 Rental API](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/apps/admin/src/api/rentalCore.ts>)的 30 项治理请求委托同一客户端，URL、方法、载荷和原操作键保持。原 AI 的字段、权限和关系编辑入口保留薄适配。

既有验证从 [治理表单](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/admin-governance-forms.test.cjs>)、[日历视图](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/admin-calendar-views.test.cjs>)、[准备字段与原批次](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/category-preparation-admin-fields.test.cjs>)、[采用恢复](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/category-adoption-ui.test.cjs>)、[安全规则](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/rental-security-rule-form.test.cjs>)和 [品类对齐](<https://github.com/JinPen-G/Nativark/blob/1999dd8bb0cb84f07a6ef16935853aa895835ba0/tests/rental-category-core-alignment.test.cjs>)进入。必要类型检查覆盖页面贡献、旧入口及直接消费者。浏览器、真实服务和完整标准装配按各自环境验证。
