# 承运商连接管理后台

[index.tsx](index.tsx) 导出 `carrierPages()`，沿公共 CorePage/CoreList/useCoreForm/RecordDetailLayout、原会话/HTTP/查询缓存、确认/错误/未保存保护及 `useMultimodalOriginalOperation`。没有私有 Shell/Router/QueryClient、主题 CSS、token 或客户端身份。

| 页面 ID | 准确输入 | 用途 |
| --- | --- | --- |
| `carriers` | 无 | 当前受权企业目录 |
| `carrier-enterprise` | `enterpriseId` | 企业连接列表及状态分页 |
| `carrier-detail` | `enterpriseId, connectionId` | 就绪、主办、在途/水位、启停/切回人工、映射及原交换结果 |
| `carrier-edit` | `enterpriseId, connectionId`，新建用 `new` | 连接草稿、能力/字段、逐领域责任、范围、静态引用及切换证据 |
| `carrier-mapping` | `enterpriseId, connectionId, mappingId`，新建用 `new` | 对象绑定核验、更新依据及退役 |

中心已将返回 pages 合并原 admin contribution，菜单定位 `carriers`，注册 `carrier-integrations:read/manage/operate`，并接原13项HTTP及唯一操作恢复。不要向公开官网或客户中心注册本组经营页。字段选择不授服务端业务权，政府可读状态也不能启停或替企业切主办。

直接消费者与输入来源：

- [shared.tsx](shared.tsx)：原操作定位/恢复、固定页面导航；映射收据同时核连接和映射对象。unknown 保留原号，只查中心 `/operations/:operationId`。
- [editor.tsx](editor.tsx) / [fields.tsx](fields.tsx)：消费同源 `CarrierDefinition/SaveCarrierConnection` 和真实目录，服务身份/目标/凭据只选服务端引用；无能力可保存资料草稿，不能启用。责任人沿既有本企业 AssigneeSelect。
- [detail.tsx](detail.tsx)：消费 `CarrierDetail`；原结果另读当前领域授权后的 `CarrierReceiptLookup`，技术收件、业务受理与完成分开。提交前核当前修订；范围切换或迟到请求不能恢复旧页面。
- [mapping.tsx](mapping.tsx)：消费 `SaveCarrierMapping/RetireCarrierMapping`，既有绑定标识不可改写，曾有业务的连接须完整在途水位。退役不删除原历史。
- [sources.tsx](sources.tsx)：消费[carrier-sources两项正式定义](../../../src/integrations/carrier-sources/http.ts)，连接范围从本企业原客户/合同/项目目录分页选择。新映射回填真实ID/修订；既有映射用准确原对象回读采用当前版本，保留身份及dirty/unknown保护。缺路由报原请求错误，不用手填同名对象冒充已接来源。
- 服务定义及根接线见 [服务模块 README](../../../src/integrations/carriers/README.md) 与 [11条管理HTTP定义](../../../src/integrations/carriers/http.ts)。使用原 `/enterprise-pages`、企业 assignees 与本组路由，不从URL或本地缓存取得授权。

映射保存、退役或按原号取得收据后，可从同一结果提示“读取本次原映射”，直接采用原收据中的企业、连接与映射号进入已登记 `carrier-mapping` 页。入口保留该页原 `carrier-integrations:manage` 及连接读取权限，当前会话变化、失权、办理中或未知时不可导航；不经连接前100项列表猜号。详情回读当前真实绑定与可办理状态，历史修订仍保留在原收据，不自动保存、退役或重办业务。

目录的种类、偏移和页长通过原 `useCoreRequest` 的 `options.params` 传递，路径只保留已登记的 `carrier-source-choices`；不在路径内拼接查询串。客户、合同和项目选择器继续沿原会话、成员及字段范围读取，失败不解释为空目录，不改变原服务端分页或授权。

连接合同范围可切换本方销售合同和本企业受托合同，切换来源及分页保留已选原引用。受托来源直接消费原 `received-commissions` 和 `SupplierCommissionPage`，需要本企业 `plans:read`，不读取买方订单或借其 `orders:read`；只从真实已签发且明确关联本企业的委托取 `orderId`。同合同多份委托仅在当前页合并选项，原总数与翻页仍按委托计算；缺原受托关联的选项保持待核，失败、刷新、失权或来源变化不采用旧结果。选择只设置原 `scope.contracts`，原 [assertDraftIn／selectedIn](../../../src/integrations/carrier-logistics/source.ts) 保存时继续核合同及真实委托，不表示接受、实收或可执行运输。只缓存合同引用和段名，不展示受托计价或买方内部资料。

整组无应用/浏览器启动；仅原内存类型入口核对，不代表页面真实保存、主题/600px、连接启停或厂商联调验收。路由、权限、原收据联合及标准包资产已装配，真实SQL和普通账号实页仍待集中核验。没有创建后台进程、临时文件、依赖或产物副本；没有暂存、提交或推送。

受托委托映射沿原连接的物流choices接口选择`kind=commission`，只采用已获权原委托及其准确修订，不需要受托人取得销售方orders:read。保存仍交原SaveCarrierMapping及assertMappingIn核当前企业、真实合同/委托、连接范围与修订。固定委托选择器不提供销售合同切换；目录不完整、失权或读取失败仍保持原语义，不补造可选委托。

既有commission映射的“读取并采用原对象版本”沿原received-commissions/:id只读详情，严格解析SupplierCommission并核本企业实际受托关系后回填修订；不改变外部号、本地号或映射身份，不复制销售方内部资料。失权/错委托/读取失败保留原输入，采用版本不代表保存，仍须原映射保存时复核。

既有受托委托映射可通过“查看原受托委托”进入已登记的transport-plans-received页；先读取本企业真实受托投影，页面继续沿原委托应答、运单与接收办理。跳转和版本采用共用原对象读取，前后核当前会话查询中的同一连接/映射资料；读取中资料变化、刷新、失败或撤权均不采用旧修订或跳转。未保存输入保持原保护，查看不提交映射、不代办应答，也不借销售方权限。

连接详情提供原交换操作号输入，复用已登记的本连接operations/:operationId只读口；最近50项入站表仅是展示窗口，不限制按准确历史原号核对。每次查询仍核当前连接、会话和读权；输入改变隐藏上一号结果，同号重读等待原请求，unavailable/unknown不改号或触发重办。原领域结果明确完成且引用本方合同、当前仍有orders:read时，可进入已登记orders-detail核对原合同；缺原业务来源或只有技术收件不显示该入口。查询输入不写入连接办理表单，也不标为未保存业务变更。

委托应答与运单装发到可从连接详情“按物流原号核对”进入carrier-logistics-original，原操作号只用于预填原物流查询表单。用户明确选择所属业务与获权合同或受托段后，继续调用既有logistics/original读口，保留原字段、连接版本、成员及完整原收据复权；不从号推断范围、主体或业务结果。新路径复用原核对组件，普通review入口及内嵌Panel仍可用；带号入口不默认业务类型、不自动查询或办理客服/运输，换原号或会话会重建本次表单。新增页面声明仍使用原carrier-integrations:read，未增加HTTP或业务权限。

原合同/受托段选择按kind、id和revision区分选项，目录当前版本不冒充表单里的旧引用。“重读原对象目录”只刷新原目录，保留原选择；有新修订时显示旧引用版本，由操作者明确选择当前项。映射采用同一ID的新修订后仍更新未保存保护，保存继续由原服务核当前版本与归属。刷新、失败和占位读取不释放旧目录选项，分页及完整性语义保持；未提供另一套权限、历史或业务来源。
