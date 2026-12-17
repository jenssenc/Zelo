# 承运运输查询与原号核对页面

[index.tsx](index.tsx) 导出 `carrierLogisticsPages()`、`CarrierLogisticsPanel` 和 `CarrierLogisticsReviewPanel`。中心将页面贡献并入原 `carrierPages`，由原父页面 `carrier-integrations` 管理导航与权限。

| 页面 | 路径与入口 |
| --- | --- |
| `carrier-logistics` | `/carrier-integrations/enterprises/:enterpriseId/:connectionId/logistics`，实现见 [query.tsx](query.tsx) |
| `carrier-logistics-review` | `/carrier-integrations/enterprises/:enterpriseId/:connectionId/logistics/review`，实现见 [review.tsx](review.tsx) |
| `carrier-standard-webhook-entry` | `/carrier-integrations/enterprises/:enterpriseId/standard-webhooks`，从企业连接页进入，使用公共Webhook配置中的准确连接号；实现见 [webhook-entry.tsx](webhook-entry.tsx) |
| `carrier-standard-webhook` | `/carrier-integrations/enterprises/:enterpriseId/standard-webhooks/:connectionId`，实现见 [webhook-page.tsx](webhook-page.tsx) |

两个面板都接收 `{ enterpriseId, connectionId, anchor? }`，`anchor` 为原合同或真实委托的 `{ kind, id, revision }`。中心可在原连接详情注册导航动作，或由原业务页提供准确引用进入。HTTP 与领域装配见[服务端说明](../../../../src/integrations/carrier-logistics/README.md)。

页面沿公共 CorePage、RecordDetailLayout、Form、QueryState、Table、SaveButton、ActionButton 与 useCoreForm。请求、查询键、原会话及权限来自宿主，原号恢复复用 [useMultimodalOriginalOperation](../../../transport-resources/operation.ts) 和 `/operations/:operationId`。

[shared.tsx](shared.tsx) 提供真实合同／委托分页选择、窗口说明和获权事实表格。[query.tsx](query.tsx) 显示获权记录查询和历史窗口，保留原截止及游标；修改查询范围清除旧结果。[review.tsx](review.tsx) 显示原结果、交换历史、关闭核对依据及差异受理，保存失败保留输入，未知结果只查询已保存的原号。查询和受理权限由服务端再次复核。

有界目录未列出目标时，可在同一选择器输入准确合同或委托号，调用原物流 `anchor` 只读口单独核定。当前连接修订、完整请求和会话共同隔离查询，输入／关系／连接变化或读取失败时隐藏旧依据；操作者明确采用后才设置原 `{ kind, id, revision }`。服务从同一 Native 原仓储生成当前修订并核原合同／受托和连接范围，不能手填修订、借销售方读权或扩大目录上限；首次及同号重读都等待原请求，采用不保存或重办业务。

分页合同／委托目录也按当前连接修订隔离缓存；目录读取前后、选择及翻页均复核同一当前连接目录、会话和承运读取权限。连接更新、刷新、失败或撤权时隐藏旧选项，迟到读取不再作为可选依据；已有原引用保留待核，不自动替换成当前版本。来源切换或翻页后旧回调不能采用上一目录，原页长、总数及不完整语义保持，重读只使用原只读口。

原事实表格按[原投影](../../../../src/integrations/carrier-logistics/projections.ts)的领域类型识别委托、运单、趟次、交接、存储及站内作业，数量明细仍沿同一原对象号打开已登记的业务详情。受托委托只回本次准确委托，销售方继续原委托详情；交接与场站沿当前企业进入 `handovers-detail`。呈现和点击均须有当前承运读取及原领域读取权限，不从类型后缀、货物行或其他领域的同名对象推断入口。历史表格仍保留所查修订，详情重新读取当前原对象及可办理动作；导航不代表实收、装载或业务完成，不创建记录或重发原操作。

获权事实同时显示中文字段含义与原字段码。计划、委托、运单、趟次、预订、交接及场站状态按原页面词义呈现，并保留原状态值；仅识别已知原类型及其状态范围，其他状态和外部状态原样显示。原数量、小数精度、时间、布尔值及字段集合不变，缺值保持“未知／未发生”；“到达待交接”不表示整单签收，展示不推断后继状态或触发办理。

获权原预订、资源占用及承运单证同样进入 `waybills-detail`，采用明确的 `waybills` 领域类型及原对象号。预订由[原详情](../../../waybills/bookings.tsx)回读当前原对象后识别真实铁路请车，导航不根据 `booking_id` 或缺班期推断业务；承运单证的分配明细仍回同一原单，不把计划域单证或未核类型当作承运单证。是否可确认、取消或补录凭据继续由原页面和原服务核定。

铁路大宗请车选项只在当前读取方式已批准 `booking_id` 字段时显示，提交时再次核对当前目录。服务按原合同及委托限定来源后再应用上限；存在无法核定的请车来源时，窗口明确待核，完整总数、水位和下一游标不可用。未关联请车依据的班期仍从原业务按号核对，不作为完整空列表。

受理按钮须具备 `carrier-integrations:operate`、`support:create` 和 `support:read`，且服务端确认原业务来源可用。中心装配受托客服参加者后，真实有效委托可使用受托企业自身的原 MM20 来源；缺来源时显示当前范围暂不能受理。受理成功显示原客服工单。关闭依据分别显示原差异相符、仍有差异或待核，并保留原因；最终工单关闭仍由 MM20 核原争议／退款和其他门槛。

[outbound.tsx](outbound.tsx) 的 `CarrierOutboundPanel` 嵌入核对页，独立使用公共 Form，接收 `{ enterpriseId, connectionId, revision, anchor? }`。沿 `outbound` 和 `outbound-original` 只读入口提供最多 31 日的原出站窗口、原截止／游标及按原出站号恢复。作业状态、技术接收、业务状态分列；缺原事件或超过扫描上限时显示窗口不完整，缺业务收据不会显示完成。保留原作业号、原操作号和缺证原因，只回读原结果。

核对页和出站详情通过 `LogisticsBusinessResultView` 显示原业务受理／完成时间、拒绝规则码及原处理要求。出站的远端原结果、本地原结果和综合核对状态分开；unknown 仍只能查询原结果。缺时间或结果如实标缺失，不填当前时间，不把原处理要求变成自动重发按钮。

当作业结果引用缺失而原出站结果已经持久，详情保留从准确 outbox／execution 绑定恢复的原操作号并注明来源，继续显示原作业的实际状态；不以补回原号宣称作业完成。

事件出站已在发送前保存原请求但尚无结果时，同一详情仍显示准确原号及其准备来源。原准备不证明已经发送，技术与业务状态保持缺失；恢复入口只回读原号，不能触发厂商调用或新尝试。

同一公共面板以 `mode: commands` 呈现原命令及结果，使用 `outbound-commands`／`outbound-command-original`。按原命令操作号恢复，不要求伪造出站事件号。已登记但无结果的原命令仍显示原号及实际作业状态，技术与业务结果保持缺失；界面明确已保存不代表已发送。当前合同／委托、历史服务身份和每个原结果对象继续由服务端核权。

标准Webhook页沿[原请求与结果合同](../../../../src/integrations/carrier-logistics/webhook-read-contracts.ts)读取原投递或固定历史窗口。其连接号来自公共Webhook配置，和运输业务的 `carrier-connections` 号分别使用；企业号来自当前登记页面。完整请求和会话共同隔离查询键，编辑、切换、刷新、失败或占位时隐藏旧事实；重读只使用原号、原截止和原游标，不发送或办理委托。[原结果视图](webhook-result.tsx)和[历史视图](webhook-history-view.tsx)分别呈现传输、接收方处理与平台业务状态，窗口完整不代表委托完成。缺已批准企业范围、当前成员或原合同／委托读权时由原服务拒绝。

类型检查与短冒烟入口见[服务端说明](../../../../src/integrations/carrier-logistics/README.md#文件与验证入口)，实际页面和宿主验收随中心装配核收。

标准Webhook原号结果可通过“转客服核对”受理。按钮使用原 `support:create`，服务另核承运读取、客服读权、真实受托关系和原签发；合同、委托和四个投递引用来自当前完整查询，输入变化后须重新核对。原MM20创建号、工单首版和不可变材料在同一事务保存；成功后进入已登记工单详情。未知提交保留原号，只调用 `/operations/:operationId` 读原收据；切换查询或离页不会把未知号当成可新建操作。收据只说明工单已受理，处理、修复和关闭仍沿原工单业务门槛。
