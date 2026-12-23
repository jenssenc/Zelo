# 签收与异常

[origin-return.ts](origin-return.ts)办理原项目首接散货在起点交还货主：企业沿原异常提出`origin_return`方案，货主同意方案后，在原客户入口逐行填写实际收回量及真实计量。`originReturns.confirm`同Native核本人、异体身份、准确原位置、已释放预留、冻结与当前在箱关系，单次转到原项目`returned`位置；企业不能调用普通execute代确认。已装载须先实际卸回，已有发到或跨合同交接的批次仍走原逆向，不重建首接。

[原来源核验](origin-return-source.ts)导出`createOriginReturnCargoParticipant(scope)`供PM给`dependencies.originReturnCargo`接同一Native中的真实containers仓储；缺接点或仍在箱即拒绝，不能以空成功补生产来源。新增客户POST `my/transport/dispositions/:id/confirm-origin-return`及`transport-origin-return-confirm`普通客户路由；HTTP/Nest按子域贡献装配，当前没有连接真实宿主或执行SQL。原号恢复沿既有本人异常收据入口，并由[历史核验](origin-return-receipts.ts)检查原方案、本人及准确数量前后版本。

实物退回不直接解除合同、释放重订份额或退款。`pendingOriginReturnDispositionIds`保留这些退回对应的合同处置待办，即使异常已经办结也不显示履约完成；原成团条件解除现由[退还来源参加者](origin-return-release.ts)核对准确回链后核消；其他减量／解除仍列待办，不凭文字或已退回数量推定责任／费用已结清。手机OTP/H5与纸签代录异体复核继续沿各自正式接点，本入口仅是原已登录货主本人动作。

[origin-return-release.ts](origin-return-release.ts)导出`createOriginReturnReleaseParticipant(() => exceptions, scope)`，供原[成团失败运输参加者](../waybills/trunk-failure-release.ts)作为第四参数接入。两次scope均须保持原store/access/principal。写入前沿原项目锁核全部根批次首接与货主实际收回收据、原指纹、逐批守恒及无在箱／保管／冻结／预留；支持receive→return，以及原load／unload逐次完整闭合后再return；[装卸历史核验](../waybills/unloaded-cargo.ts)校验原运单前后版本、唯一操作收据及输入指纹、同批原位置和一一反向移动。已有发到、跨合同交接或尚未卸回仍拒绝。原合同解除保存`origin_returned_before_departure`及原收据引用，退款继续仅为原路待核义务。

原解除恢复、重订来源及履约读取沿原订单收据继续核这些准确历史。恢复只核当时首接、本人接受／收回、货物移动与版本；后续无关合同用箱不撤销原结果。合同有效义务归零后仍保留累计首接和退回，不能把退回从首接扣除；仅有对应原解除时清除`pendingOriginReturnDispositionIds`，已取消合同与未完项目不冒充交付完成。普通合同后台和本人客户详情同步显示原起点实物已交还及独立退款待办。根装配由PM供给上述真实参加者，本模块没有代接未知来源。若原合同存在已消费权益，本分支当前还缺对应权益取消来源，整笔解除拒绝；不冒用无实收全额取消来源。

未发卸回增量的原服务内存证据：沿真实趟次保存／预留、运单保存／分派、装载／卸回、异常提案／本人接受／实际收回及条件解除，100吨首接和100吨退回保留，解除阶段不再改货物账。原卸回解除tripId后仍回读装载历史释放原空趟资源；共享趟次存在其他合同有效任务时保留原趟及占用。父收据／审计失败整体回滚，缺原卸回收据、恢复缺原装载收据及成员撤权拒绝；同号重放无新增写入。三入口沿当前正式公共源码出口noEmit为1290源码、0诊断；155份实际运行源码固定时无漂移。节点、资格、检查、工时及其他合同占用为明确快照夹具，串行内存仓储／Native不替代真实SQL锁或HTTP／Guard。未验浏览器、真实退款及已消费权益的起点退还取消来源；未新增落盘测试脚本、临时目录、编译物或服务。

退还解除切片原服务内存证据：100吨首接／100吨退回后有效义务为0，累计首接与货物位置不变，原处置待办核消、项目仍未履约完成；同号恢复无第二次写入，原收据与审计失败整体回滚。缺实际退还、缺原收回收据和撤权均拒绝；后续其他合同用箱不影响原历史恢复。6入口noEmit为2522源码、0诊断；普通客户／后台3入口2436源码、0诊断。局部OpenAPI补足两个实物互斥分支后，相关服务／契约3入口1320源码、0诊断，两个原schema由原转换器通过；未运行真实HTTP、SQL、页面或退款。

本次起点退还增量的必要检查：服务、客户、后台与官网四入口沿正式公共源码出口完成noEmit，2510源文件、0诊断；补强原客户决定收据核对后，受影响服务入口1305源文件、0诊断。原服务内存链使用已确认合同／共同计划快照夹具，实际首接100、释放原预留、企业提案、货主同意及本人确认收回后，首接仍100、退回100、净交付0、在库／运单保管0；原号恢复无第二次移动。原收据、审计、消息失败均同Native回滚；缺原接受收据、缺movement历史、当前权限撤回、在箱及缺真实参加者均拒绝。全部退回并办结异常后仍保留合同处置待办，履约未完成。客户端runtime因REPL不允许动态代码生成而未执行，前端仅取得类型证据；SQL、真实HTTP／Guard、浏览器、OTP及退款均未验。

此19窗口是原未集成异常模块上的增量，前态为95347bebd4a79e40f9f126ddbf5fb165341171f5时的本人WIP字节，不能直接当作该HEAD可应用候选。新增四个origin-return源码文件，其余既有WIP保留。正式异常迁移、039操作索引适配、originReturnCargo同Native装配、HTTP子域与客户壳由PM核接；内存仓储索引证据不代表实际SQL已接通。没有新增落盘测试、临时目录、编译产物或后台服务。

[service.ts](service.ts)提供MM09同事务服务，[contracts.ts](contracts.ts)是普通接口与消费者的闭合合同，[http.ts](http.ts)提供103条显式路由；[module-http.ts](module-http.ts)合并原逆向九项接点及最终退回六项接点为118条静态贡献。当前切片实现收货授权、逐批签收、纸签代录与异体核验、拒收/短少冻结、异常准备材料/确认报告、处置提案撤回与客户确认同批接续、逆向安排与实际接回、实际数量处置、变更申请及双方方案确认、旧合同未履行数量调整、整份未开始项目合同解除/重订、原未执行委托取消及双方后继状态读取、保单覆盖、客户赔付/供应商追偿确认、应急预案/实际保全/后补确认和未完事项投影，并提供相应普通前后台贡献。旧合同和项目直接合同/真实委托共用原签收/异常动作，项目末端签收只移动唯一项目货物量。项目部分改约、完整取消收尾、逆向版本接续、索赔费用/收付及真实集成验收仍未完成，不能将本切片计为MM09验收通过。

### 纸签明确文件引用

`RecordDeliveryProxy.receiptFileId`是新代录必填的原`FileAssetSummary.id`，保存到原`DeliveryProxy`；历史可选字段不补默认值，旧版本仍可解析。新代录在同Native调用`deliveryDocuments.readIn`核本批`delivery.id`、实际录入`proxy.recordedEnterpriseId`及该原file id的真实关系、当前ACL和active内容；返回proof.fileId必须与保存引用完全相同。缺参加者或文件不可用时不保存新代录，文件齐全也仅进入`proxy_pending_verify`，不结转净交付。

原核验再次读取同一明确文件及原版本，文件／权限变化使preview失效；核验成功沿原`DeliveryProxyVerification.document`保存文件摘要。`signatureEvidence`继续为内容及来源说明，不解析其中的ID、URL或文字推断文件关系。旧无引用代录的文件状态固定`unavailable`且不调用参加者猜测，不能新确认交付；原已完成历史与原号结果保留，不回写或撤销既成事实。旧confirm-external仍仅保存未核事实，其无文件结果须原补证／异体核验。

[普通纸签文件字段](../../admin/exceptions/delivery-receipt-file.tsx)嵌入原详情表单，复用原`AdminAttachmentField`及`useOriginalAttachmentConnection`，固定`delivery_receipt`场景、实际deliveryId与当前录入enterpriseId。上传或核对既有原file id后，明确选入才保存receiptFileId；附件活动并入原未保存／办理中保护。正式场景尚未提供时显示不可用，不能退到门户文件权限；实际附件HTTP与文件生产者由原附件域接入。

此增量必要验证：四入口＋11份后台声明，2492源码完整0诊断、noEmit。原服务内存验证保存ID后6吨仍保管／冻结待核；沿原货主授权和异体核验后结转交付，原号恢复不再读文件或写量。代录／核验各自事件或收据失败整体回滚；错file id、文件不可用、文件参加者拒绝、同人／同企业自审及客户撤权均拒绝。旧历史无引用可读，即使说明含file文本仍不可用；新命令缺ID拒绝。83份真实源码的原服务运行器通过，文件ACL／真实关联、已确认计划／委托、会员与串行Native是明确夹具；未验真实文件上传下载、对象存储、SQL、HTTP/Guard、浏览器或OTP/H5。原客户通用prepare的一次派发修复另有独立固定补丁，不能因文件引用再次发送未知业务动作。

## 原变更申请的批准与恢复

[changes.ts](changes.ts)的`prepareSubmission/prepareSubmissionIn`与普通提交共用原申请校验：本人原草稿、客户或真实经营企业申请权、准确修订及已保存／当前影响依据必须一致。准备只读，不提交申请、消费批准或改变货物与承诺。`submit/submitIn`继续调用原`submit_change_request`动作、唯一指纹、申请版本、消息和收据；后者供已经持有同一Native的参加者使用，不另开事务。

[运输T36参加者](../ai/transport/change-submission.ts)将原C05批准消费与该提交放在同一Native。客户与企业分别使用自己的受众和申请权，不能代其他主体改约。批准等待期间当前影响的观察时钟可变化，原草稿完整快照及真实影响仍须相同。`observe/observeIn`只按原命令、当前读取权和准确历史申请核原号结果；缺结果unknown，不重提。正式申请仅进入原责任企业处理，合同、实际运输、费用、外部释放和退款各走原领域。

本组原服务与C05必要冒烟通过客户／企业两种入口，原收据或批准结果证明失败时申请、消息、审计和批准消费整体回滚；真实来源变化拒绝，单独观察时间变化不误拒绝。同号观察及恢复零业务写入，成员／本人读取权撤回拒绝，写入权限或Task撤回不撤销仍合法可读的原结果。两个业务入口完整noEmit为2007源码、0诊断，三份声明仅内存生成；840份真实源码的运行使用明确内存仓储和批准夹具，不代表真实SQL、HTTP／Guard、页面或完整Task宿主验收。普通变更的原动作／指纹／收据和当前118项路由保持，不新增表、迁移、退款或外部资源办理。

## 原事务与接线

[module.ts](module.ts)是本域`SubdomainModuleContribution`，[services.ts](services.ts)接原执行器和真实参加者创建唯一实例；[nest.ts](nest.ts)及[execution-nest.ts](execution-nest.ts)只转交同源handler和当前主体。根只静态聚合路由、控制器、provider及资产；[execution-http.ts](execution-http.ts)提供原计划／运单／交接七个已有同企业逆向接点，另加原委托完整命令只读观察；源服务须提供`transportPlans.commissions.observe`。不能同时再收三个旧HTTP活动文件中的重复增量。原读取、保存、批准与执行权限仍各自由原服务核对。

独立收据适配使用原`PostgresExceptionsRepository.saveReceipt/operation`及真实操作索引helper完成必要内存冒烟：保存与原号只读恢复、同号／跨域冲突、缺结果拒绝、只读围栏、收据／审计失败整体回滚。SQL与外层事务为明确夹具，不证明真实数据库锁或宿主通过。公开模块的118项路由保持显式受众、权限、原号purpose及同源schema；MM09全量、OTP/H5、跨企业逆向及真实索赔收付仍未完成。


`MultimodalExceptionsService(execution, dependencies, clock?)`使用[ports.ts](ports.ts)的`ExceptionsExecution.run`：原`HandoversStore & { exceptions: ExceptionsRepository }`，原`HandoversAccess & { exceptionPermissions: readonly ExceptionPermission[] }`。新增企业权限为`exceptions:read/manage/confirm`，客户沿原`orders:self`；写入拒绝监管身份，企业须当前成员、岗位和数据范围，客户继续原`orders.assertReadIn`及`workflow.customerParty`。`confirm`岗位为administrator/business，`manage`另允许dispatch/operations。中心负责根权限、当前授权投影和Guard装配。

`PostgresExceptionsRepository(tx, tenantId, writable, { enterprise, audit })`只接受宿主同事务对象。当前业务索引及不可变历史使用本模块两表；[operations.ts](operations.ts)把原结果写入独立`multimodal_exception_receipts`，与039全域操作号索引和审计参加同一Native。[schema.sql](../../migrations/001-postgres-baseline.sql)是待PM定序的三表草稿，不再向旧operations添加结果列或CHECK。正式迁移不得直接读取模块草稿；未执行SQL。

中心原操作分派须登记`exceptions`存储类型并LEFT JOIN独立异常收据，使用`decodeIndependentExceptionReceipt`、`ExceptionsReceiptSchema`和`ExceptionsReceiptLookup`，随后调用`assertReceipt(context, receipt)`重核当前权。缺独立结果、索引领域或原企业／租户不一致均拒绝，不能降为可重发。`operation`遇其他领域结果返回`other`，写动作原子返回`operation_conflict`。客户原结果只读`my/transport/exception-operations/:operationId`，同时核原actorId、client入口与本人合同；不开放operator全领域原收据。

`dependencies.orders`必须使用原订单服务的`assertReadIn`、`workflow`及`projects`，由`projects.contractScopeIn(context, order)`核准确项目/合同来源。`dependencies.waybills`注入原`waybills.workflow`，使用`readBasisIn(context: WaybillsContext, waybill: Waybill): Promise<WaybillExecutionScope>`；这是无写锁、无写入的同事务依据观察，调用方先核自己的合同/签收读取权，客户不会获得operator身份。`dependencies.events.appendIn(context, event)`参加同一次原事务，缺供给拒绝提交。事件时间来自原收据第一对象的准确`version(kind,id,revision).updatedAt`；事件包含原租户、合同企业、实际办理企业/客户、订单和对象修订，项目记录再携带原版本的`projectId`。`delivery_confirmed`收据第一对象是delivery，其后包含本次产生的差异incident；消息不得把后续对象混为另一签收。客户签收事件的actorEnterpriseId为null，requesterUserId沿原合同本人。

`assertReadIn(context, record, enterpriseId?)`供中心消息复权：客户只本人合同；整单企业读本合同，受托企业只读其实际运单的delivery/incident及自己登记的emergency/emergency_plan，不能借此读收货授权或整单处置。企业预案仅其登记企业可读，客户读实际措施的最小预案摘要。`fulfillmentIn(context, orderId)`供已完成原对象授权的结单消费者在同一事务读取数量及未决事项，不推定财务、税票或单证完成。

项目记录在原不可变JSON版本内保存`projectId`，delivery另保存准确`projectExecution`，不增加例外的操作账或修改已编号SQL。`fulfillmentIn`只返回本合同量；项目合同的`balances[].handedOver`是下段真实实收，不能加到`delivered`。本方未收量按合同承接范围计算，不能套用项目首接量。`projectFulfillmentIn(context, projectId)`供已复核项目汇总权的同事务消费者，只返回项目唯一货物余额及逐合同最小完成状态；不暴露其他合同价格/内部异常原件。本人`fulfillment`额外重核全部项目合同客户关系后返回`project`汇总，企业本合同入口不返回此跨企业汇总。

`deliveryPreparation(principal, enterpriseId: string | null, id)`在一次原读取事务中返回`DeliveryPreparationSchema`：原交付版本、逐位置货名/单位/本批量及当前有效收货授权。客户只取得本人收货授权；受托企业仅取得本批货物，根本不查询合同方授权。`dispositionPreparation`同样复用原对象读取权与位置账，返回`DispositionPreparationSchema`，供客户决定和企业实际处置核对货名、单位及原方案量。两者不产生操作收据，页面选择不代替提交时复权及CAS。新增四个GET入口如下，其余23条原动作与读取路径保持：

- `enterprises/:enterpriseId/transport-deliveries/:id/preparation`
- `enterprises/:enterpriseId/transport-dispositions/:id/preparation`
- `my/transport/deliveries/:id/preparation`
- `my/transport/dispositions/:id/preparation`

`deliveries.previewConfirmation/previewConfirmationIn(context, id, command)`只面向本人已获权收货入口，沿原合同、末段实到、授权、逐行真实计量与数量守恒校验返回`DeliveryConfirmationPreview`；不保存签收、批准或额外冻结。准确原合同/计划/运单、收货授权、位置和冻结修订与逐行货名、单位、实收/拒收/短少/破损进入预览。`cargo.confirmationLinesIn`与普通`cargo.confirmIn`共用这些原数量/计量断言，正式确认仍在原位置锁后重核。

`deliveries.confirmIn(context, enterpriseId: string | null, id, command)`与普通confirm共用原动作，`observeConfirmationIn(context, id, command)`只读客户原收据。[T51批准参加者](../../ai/transport/delivery-submission.ts)只传null客户入口，不能让operator代平台客户签收。企业旧`confirm-external`入口转为纸签代录待核，不再直接结转交付；原已确认历史不重写。T51沿原C05消费与Core数量移动、异常差异、消息、审计/收据同Native提交，中心仍负责原Task/来源复权及Runner注册。

`GET enterprises/:enterpriseId/transport-incidents/:id/disposition-options`是新增第28个路由。它先核本合同企业的`exceptions:read`，再从正确合同/项目账返回本异常的最小位置、货名/单位、数量和本异常冻结；不要求页面另调旧`transport-orders/:id/cargo`，不返回其他企业货物。提交仍重核当前位置版本、异常范围和客户决定。

重订项目的逐合同状态从[已核份额树与原解除收据](../orders/projects.ts)区分仍需履约的合同与已解除历史合同。旧合同仍在项目详情中，单合同不计为交付完成；只有合同余量、在库、运单保管、冻结、预留和未完运输事项均核清时，历史合同才不再阻止项目履约完成。双方办理解除时，只排除准确原解除对应的已实施申请，不能将同合同下其他申请或异常一起核消。项目仍须以唯一货物账和有效合同的实际履约结果核收；原费用、退款和票据另行处理。

## 普通后台与客户贡献

[后台入口](../../admin/exceptions/index.tsx)导出`exceptionsPages()`，由中心合并到原后台贡献。十一个登记页为`exceptions`、`exceptions-enterprise`、`exceptions-order`、`exceptions-create`、`exceptions-incident-draft-edit`、`exceptions-detail`、`exceptions-disposition-replacement`、`exceptions-delivery-proxy-verification`、`exceptions-change-agreement`、`exceptions-change-contract`、`exceptions-change-commissions`。工作台从本方销售合同或本方执行运单进入；原合同/运单选择读取仍分别要求`orders:read`、`waybills:read`。处置选择消费上述本异常专用投影，业务页面与动作沿`exceptions:read/manage/confirm`，不由URL的owner/supplier显示模式赋权。工作台和客户页面分别显示本合同后继实收与最终净交付；货主同时可读已复权的项目唯一量及逐合同完成状态。

[创建办理](../../admin/exceptions/create.tsx)集中收货授权、提出交付和异常报告；[详情办理](../../admin/exceptions/detail.tsx)集中纸签代录/补证、撤回、处置提案、实际执行和异常办结；[纸签核验页](../../admin/exceptions/proxy-verification.tsx)由真实上游另行核验。客户是否同意处置只在客户入口决定。复用`CorePage/CoreList/useCoreForm`、`RecordDetailLayout/RecordFacts`、公共确认、错误/加载、未保存保护和[原操作Hook](../../admin/transport-resources/operation.ts)。Hook以`actorEnterpriseId`核实际办理企业，以原orderId或原记录ID核对象；普通异常动作从企业模块的`transport-exceptions/operations/:operationId/receipt`恢复，不依赖尚未装配的根操作分派。页面不另存业务收据或建立缓存/会话层。

[client.ts](client.ts)导出`createExceptionsClientPort(http: OrdersClientRequest): ExceptionsClientPort`，仅消费宿主原HTTP和`ClientLifetime`；中心需提供正式`./client-exceptions`包出口。客户动作在prepare时固定原版本、原操作号和完整输入，execute不重分号、不自动重试认证；未知结果仅从`my/transport/exception-operations/:operationId`复权核对，不开放operator的全领域收据。

[官网贡献](../../../../apps/multimodal-web/src/transport/exceptions.ts)导出`exceptionsClientRoutes(port)`。宿主沿同一已认证client贡献登记下列路由，Core权限均为原`orders:self`，不得以operator权限代接：

| 路由ID | 用途及原动作 |
| --- | --- |
| `transport-exception-orders` | 本人运输合同入口，唯一导航项 |
| `transport-exceptions` | 本合同签收、授权、异常、处置分页 |
| `transport-exception` | 原记录及待办定位 |
| `transport-fulfillment` | 原货物量与未决事项 |
| `transport-exception-report` | `report-transport-incident` → 原`report_incident` |
| `transport-receipt-authority` | `grant-receipt-authority` → 原`grant_authority` |
| `transport-receipt-revoke` | `revoke-receipt-authority` → 原`revoke_authority` |
| `transport-delivery-confirm` | `confirm-transport-delivery` → 原`confirm_delivery` |
| `transport-delivery-proxy-verify` | `verify-transport-delivery-proxy`、`dispute-transport-delivery-proxy` → 原`verify_delivery_proxy` |
| `transport-disposition-decide` | `accept-transport-disposition`、`reject-transport-disposition` → 原`decide_disposition` |
| `transport-change-draft` | `save-transport-change` → 原`save_change_request`，先保存并观察原影响 |
| `transport-change-submit` | `refresh-transport-change` → 原`save_change_request`；`submit-transport-change` → 原`submit_change_request` |
| `transport-change-withdraw` | `withdraw-transport-change` → 原`withdraw_change_request` |
| `transport-change-agreement` | `accept-transport-change-agreement`、`reject-transport-change-agreement` → 原`decide_change_agreement` |

客户签收按页面真实货物序号逐行输入实收、拒收、短少、破损实收、实测净重、体积和货况依据；[纯输入转换](client-input.ts)只将序号映回已展示位置，数量零必须明确填写，缺行/重复行拒绝。计量原件、时间和来源由用户给出，不从照片或交付量推算。该入口暂用同批同一计量来源；不同来源可由企业后台按行代录真实纸签，待异体核验。动态多行表单及公共客户壳的失败输入保留/未保存体验仍须底座接点核收，Core没有另造外壳。

## 交付前核对合同付款条件

[报价付款节点](../orders/contracts.ts)可明确某项运输尾款须在交付前核实到账。该标记随原报价接受版本保存，只适用于正额的约定尾款；普通月结和其他未约定交付前付款的节点不因此阻止交付。原出发前门槛仍只计算合同生效款和发运款。

[签收工作流](context.ts)按合同读取同一事务的原净收款，只比较本单、本企业和原币种。提出交付、本人签收预览、最终签收或纸签核验提交会复核；真实纸签仍可登记待核，但不能提前计作交付。后台及本人页面只展示付款检查状态和待办方。本检查不认定放货指令、提货车辆或适用监管凭据已齐，也不办理收款、退款或扣货。

## 签发本批放货指令

新登记的末段交付批次先保留待签量，未签发放货指令时仍由原方保管。合同责任企业的有权人员在[原交付详情](../../admin/exceptions/detail.tsx)按实际到达地点、本批冻结数量、当前有效收货授权和原交付前付款条件签发。指令有独立操作号及原批次历史版本，受托方不能代合同企业签发。签发不移动货物；本人签收和纸签正向核验按该指令的准确授权及签发时间办理，代录材料仍保留待核。

已有历史待签记录缺少独立放货字段时沿原历史口径，不补造指令；新批次显式待签发。原到货或批次通知不表示放货。指令不替代提货车辆、监管或外部单证证据，也不产生电子签章或财务结果。

## 客户自提与现场核验

[原销售报价](../orders/contracts.ts)可明确约定站点交付、客户自提或门到门送达；仅约定自提时校验原合同的自提节点和人车。历史未约定交付方式的合同仍沿原签收流程。货主可在[原收货授权页面](../../../../apps/multimodal-web/src/transport/exceptions.ts)指定提货人姓名、证件类型和末四位、车辆号牌；线下客户授权沿[后台原件登记](../../admin/exceptions/create.tsx)。不另授代理整单读取权限。

合同责任企业签发后，由实际保管企业从[本批详情](../../admin/exceptions/detail.tsx)如实填写所见人车。原[现场核对](deliveries.ts)按放货指定的有效授权、末段到达及本批冻结核验，保留同号收据和准确批次修订；受托保管方不读取授权证件尾号。核对只记录结果，正式签收或纸签代录须在核对后，实际交接仍沿原本人签收或异体核验结转货量。监管凭据、H5 验证码和独立末端配送不由本环节提供。

## 门到门的合同终点

报价约定门到门时，[普通计划](../transport-plans/context.ts)和[共同计划](../transport-plans/project-context.ts)核对原承接终点。客户原地点有节点引用时核准确版本，只留文字地址时核原区域和详细地址；铁路站、港口、机场和中转节点沿原交接及后继运输段办理。项目中途可以办本合同的交接，项目最终签收仍由实际终点的获权收货方确认。

[交付选择](service.ts)只列本合同可交付的实际到达量。[签收工作流](context.ts)按原运单及该节点历史版本再核合同门点；旧节点失效不改已实际发生的原交付，错点也不能借调度、放货指令或纸签代录替代。末段用原计划、委托、运单及双边交接，不另建货量状态。

## 数量与签署

[deliveries.ts](deliveries.ts)将“提出交付”与“收货确认”分开。提出时核最终计划批次、实际到达及可用保管量，冻结本批原位置；确认时逐位置核实收+拒收+短少等于本批量，破损实收不超过实收。实收转入原delivered位置，拒收/短少各有原异常冻结，破损但交付只记货况不再计lost。撤回仅针对未确认批次，保留原授权与签署。

<a id="delivery-waybill-completion"></a>

本人签收与已核纸签共用[原签收提交点](delivery-confirmation.ts)：数量移动后重读原运单全部实物余量，同事务保存运单结果版本。余量为零才变为`completed`，部分交付、拒收、短少及其他待签批次仍为`arrived`；随后原`trips.finish`继续核实际保管量并释放资源。签收保存`resultWaybillRevision`供原号恢复核对准确历史，同号只读；旧签收缺该字段仍可读取，不补造结束版本。运输结束不表示合同费用或理赔结清。

### 普通合同的未开箱签收

[末段整箱来源](sealed-delivery.ts)按同一普通合同、本次实到运单、当前原装箱区间和封志读取可完整交付的箱及清单。企业在[提出本批交付](../../admin/exceptions/create.tsx)选择实际所见整箱，原服务按完整位置生成待签量并冻结；仍在箱的部分货物不能通过逐行计量入口单独提出交付。

原已授权本人在[官网签收字段](../../../../apps/multimodal-web/src/transport/delivery-actual-field.tsx)逐箱独立核对实见封志、外观及完整收货，服务在原签收事务重核箱版本、封志、位置、原授权与冻结。本批签收按完整清单保存，箱内逐件实测为空；原收据、交付位置、运单状态及消息同事务。签收与趟次结束不改变箱的装箱历史，不登记开箱、还箱或费用结清。有封志或箱体外观异议时先记录实际异常；异议整箱、跨票同箱、项目箱货以及未入驻收货人的整箱纸签／H5仍需沿各自真实来源接续。

必要内存核对已沿真实计划保存/确认、首接100吨、自营委托签发接受、趟次排程、运单建立/分配/装载、发运到达、交付与本人签收走到趟次结束；原账最终实收100、交付100、保管0，资源释放。另核60吨交付、20吨拒收和20吨短少仍保留到达/冻结并阻止趟次结束，原收据失败会回滚数量、运单、签收及消息，同号恢复与结束后观察无新增写入。合同、目录、资源资格及计量为明确历史样本，原安全/资源/数量规则真实执行；固定候选3入口1447源码完整0诊断、noEmit。未运行真实SQL、HTTP/Guard、浏览器、项目全链或纸签附件实页；这些不由本次内存证据替代。

收货授权逐合同货物行、姓名、有效期及依据留原版本。客户可确认原收货人或代签；企业只可登记客户真实书面原件。平台签收限本次authority.signerUserId与原本人一致；他人收货先用真实外部签署凭据代录，不自动取得整单/财务读取权。独立收货人最小客户端入口尚待后续实现。

### 纸签代录与异体核验

[delivery-proxies.ts](delivery-proxies.ts)提供`deliveries.proxies.record/preview/decide/observe`及同事务`In`入口。代录保存原签署人、时间、地点、逐行量、原件/身份/授权说明、实际录入人和企业，状态为`proxy_pending_verify`；不移动货物、不释放待签冻结。核验争议转`proxy_disputed`，原录入人可补证重存，旧争议及旧材料留不可变历史。这两种状态均进入`pendingDeliveryIds`并阻止结清。

同一录入人或同一企业不得自审；货主沿原本人合同和当前客户成员权核验，企业核验须为本批真实上游合同责任方，并有准确delegated委托、实际supplier及原签发/响应事实。不能仅凭不同企业ID取得核验权。预览固定原合同、项目、计划、运单、委托、位置/冻结修订、纸签材料、原授权及文件版本的`previewHash`；提交在原事务中重核。原授权按纸签实际签署时判断，签署后的过期/撤权不抹掉当时事实，撤权后的签署仍拒绝。

正向核验必须由`dependencies.deliveryDocuments.readIn(context, delivery, proxy)`取得原文件服务的本批真实关联、当前ACL与active内容版本。服务须将准确文件版本持有到原事务提交，返回真实文件ID、名称、JPEG/PNG/PDF、大小、版本与SHA-256历史投影；本模块不签发下载地址，也不从说明文字生成文件事实。当前附件场景尚未提供签收回单权威，此依赖未接时返回`not_connected`，仍可代录、争议和补证，正向核验拒绝。

已核纸签与本人平台签署共用[delivery-confirmation.ts](delivery-confirmation.ts)的原`cargo.confirmIn`、差异异常、消息和唯一异常收据提交点。新增企业4/客户3共7个HTTP定义：企业`/:id/proxy`代录，企业/客户`/:id/proxy-verification`读取、`/decide`办理、只读POST`/observe`核原完整命令。后台核验页通过原持久操作机制保留完整`VerifyDeliveryProxy`，结果未知锁定原号；重载仍可恢复，不能换号重办。观察须核原指纹、批次、准确历史版本及文件事实，不写入或补认交付。客户贡献展示原待核材料和量，按原版本/摘要/号准备人工核验或争议，未知结果沿原本人收据入口处理。

[ledger.ts](ledger.ts)通过[cargo-scope.ts](cargo-scope.ts)选择原MM06合同或项目仓储，只写原位置、移动及冻结记录；CAS、项目/位置锁和宿主租户写锁沿用原链。项目读全量只用于`projectCargoBalances`守恒，本合同办理集合先按真实contractId过滤。创建项目位置保留原批次、当前保管企业及来源flow；冻结保留实际责任企业，不能换账重复首接。客户实际签收的项目movement.actorEnterpriseId为null，原createdBy保留本人；原项目仓储只允许exception来源的deliver具有该null，其他经营移动继续要求真实企业。`reverse_delivery`从原delivered分配扣减，再登记原交付节点实际重收，保留签收历史；拒收/退回不再首接。确认灭失仅按客户已确认原处置执行，不能直接把短少或货损当损失。

[fulfillment.ts](fulfillment.ts)从首接及原双边交接移动计算本合同净实收与后继实收，逆向更正扣回原移交量；在库、运单保管、净交付、退回、损失仍是原互斥位置。中间合同已将100吨交下段可按本范围完成，项目最终交付仍为0；不靠把三个合同的received相加生成300吨项目量。实际签收须原共同计划末端flow和项目终点，中间合同自己的服务终点不代替项目终点。

[incidents.ts](incidents.ts)的处置先由合同企业提出，再由客户确认，实际执行另外留证。带结构化`reverseArrangement`的已交付接回由本服务的`reverseArrangements`直接核对；其他历史接法仍须真实`dependencies.reverseTransport`，缺供给拒绝。数量只由原cargo移动，不能仅凭退回申请或对方签署减少净交付。确认最终退回还须原逆向计划/运单、到达保管量、准确接回来源和对方签署，不能把中段到达或在库重收当退回完成。普通最终退回沿下述原逆向计划、实际交出及货主逐行核实办理；旧企业`execute_disposition`不能代货主确认。计量调整仍需原数量账合同扩展，不能绕过守恒补量。

### 未确认撤回与同批接续

`incidents.withdraw`通过`POST enterprises/:enterpriseId/transport-dispositions/:id/withdraw`撤回责任企业尚未由客户决定、没有实际结果的原`proposed`提案。沿原`exceptions:confirm`、当前成员和CAS保存`withdrawn`历史、撤回人/时间/依据、一个`disposition_withdrawn`事件及唯一`withdraw_disposition`收据；不改变合同、货物或已接受方案。客户详情显示撤回依据，已撤回提案不再提供决定入口。

[disposition-supersession.ts](disposition-supersession.ts)支持已接受但未执行方案的重新协商。普通`ProposeDisposition.supersedes`固定原方案ID/修订；服务核同一合同、客户、异常、处置类别及相同原位置/数量，当前数量依据仍重新校验。原客户接受历史必须关联准确`decide_disposition`操作及其唯一收据，缺关联的旧记录可读，接续保持拒绝，不能补造确认。保存新提案、客户拒绝或撤回新提案均保留旧`accepted`方案；只有客户接受新提案时，在同一原事务保存新`accepted`和旧`superseded`两份版本及双向引用。旧确认和历史完整保留，数量不变，原`disposition_decided`只以新方案为第一事件对象，两份结果共用一份原决定收据。收据恢复核准确双版本及共同操作回链，被接续方案不再执行或列待处置。

[重新协商页](../../admin/exceptions/disposition-replacement.tsx)从原已确认详情进入，固定同批范围、复制原安排供重新填写窗口/接收人/费用依据；表单回车不提交。继续复用普通提案API、公共表单、确认及持久原操作恢复，结果未知锁定完整原命令。`incidents.observeProposal`及只读`POST enterprises/:enterpriseId/transport-dispositions/observe`使用原`ProposeDisposition`重核办理人、完整原指纹、准确历史版本及当前读取权；缺结果返回`unavailable`而保持待核，命令冲突拒绝，不重提、不分新号。该观察只需当前原读取权限，不授予已撤销的确认执行权。后台与客户原详情可定位接续前/后方案；客户仍从原`transport-disposition-decide`入口决定。当前普通页仅支持已接通的原处置与本合同企业自营接回，未接通的最终逆向运输不会因接续功能获得执行权。中心消息接收`disposition_withdrawn`时从准确历史`withdrawal.evidence/updatedAt`重建，接续决定不能拆成第二次客户确认或第二操作账。

### 逆向安排与实际接回

[reverse-arrangement-contracts.ts](reverse-arrangement-contracts.ts)把路径/批次、交货人及授权说明、最终接收人/地点、费用承担及依据嵌入原处置版本；[reverse-arrangements.ts](reverse-arrangements.ts)提供`prepareIn/assertCurrentIn/assertPickupIn/assertReturnIn`。来源保存准确合同/项目修订、原签收位置/批次/行/单位、原交付移动及签收操作号、承运企业和公共节点快照，经原schema规范化形成`basisHash`，不创建第二计划、首接或业务操作账。

准备与客户接受时核当前原交付位置、已确认签收、同次`deliver`移动及分配、`confirm_delivery/verify_delivery_proxy`唯一收据和准确历史。`confirmed`字段本身不构成来源证据；历史签署后的撤权不抹掉原签收，当前办理仍须原客户/企业权。起点必须为原交付地，最终批次必须到本次双方确认的接收地。`dependencies.transportPlans.workflow.qualifications`复用当前原资格规则，节点沿原`transportResources`版本及货物能力；当前仅承诺本合同责任企业自营接回，其他企业须后继真实逆向委托，不能拿正向委托替代。

保存方案和客户接受均不冻结或移动货量。实际接回核同一原来源、已接受方案、获授权交货人的本次签署及起运窗口，再由原`cargo.dispositionIn`从delivered转回原交付节点在库量，保留原签收历史及唯一收据。`assertReturnIn`核同一异常已执行接回的原移动/收据、原货物后继分配、完整逆向路径及最终arrived运单、双方确认的接收人；混合未核来源拒绝。`createReverseTransportArrangementsSource`只供中心延迟取得本服务实例，始终使用调用者Native，不另开事务或提供空成功。

[后台逆向表单](../../admin/exceptions/reverse-arrangement.tsx)复用原处置表单准备段/批次及原货量；企业和客户原详情展示节点实际地址、路径、费用承担及最终接收人。该表单不修改正向合同端点，不代表运输已执行。

[reverse-plan-sources.ts](reverse-plan-sources.ts)经`service.reversePlanSources.sourceIn/availabilityIn`向[原计划服务](../transport-plans/reverse-plans.ts)提供只读来源。`sourceIn`核原客户接受版本/唯一收据、实际接回版本/唯一收据、接回前原签收分配与接回后初始位置，以及原交付移动/收据；不以状态字段或申请替代实物。来源保持准确历史，不随当前位置已领用而伪称原接回没发生。`availabilityIn`另读当前原合同或唯一项目账，已领用、冻结、预留或保管关系变化时拒绝重复承诺；它不保存计划、货物或收据。内部`assertExecutionSourceIn`沿相同事实核对准确来源，只返回void且保留调用者原principal/store/access；原三类历史收据通过`ExceptionsWorkflow.assertReceiptFactsIn`核准确业务版本和结果回链，公开收据读取仍由`assertReceipt`逐项重核当前权限；受托执行须先由原计划参加者核本份接受与当前企业关系，不能替换成责任方身份或借此取得异常整单读取权。

中心使用`createReverseTransportPlanSource`转换同一Native视图，保留原principal/store/access对象，并同时满足原异常读取、合同/项目权威和计划权限；不能制造一个获权视图或另开执行。逆向计划保存和确认仍只使用原`PlansReceipt`，路径/费用/接收人取原双方安排，正式迁移与逆向事件接线见[计划模块](../transport-plans/README.md#原实际接回的逆向计划)。原实际接回详情新增本合同逆向计划入口；最终`confirmed_return`须沿下述准确运单和实际最终接收办理，缺来源保持拒绝。

[reverse-return.ts](reverse-return.ts)的`service.reverseReturns.preparation`只读同次接回的最终arrived逆向运单及其原位置/冻结。普通[退回准备页](../../admin/exceptions/reverse-return.tsx)使用原`ProposeDisposition`提出准确planId/waybillId/pickupId的confirmed_return提案，再由原货主接受方案、实际保管企业交出和货主逐行核实指定接收人实收；不拿到达或同意方案替代实物接收。[中转接收页](../../admin/exceptions/reverse-receiving.tsx)与[作业准备页](../../admin/exceptions/reverse-station-task.tsx)沿原Handovers服务保存，后续预留、实卸/装、双签和作业均到原详情独立办理，不修改冻结交接根页或增加操作账。

### 实际保管企业交出与货主最终收回

[reverse-return-execution.ts](reverse-return-execution.ts)沿原已接受方案、原接回来源及最终实到运单办理。责任企业保留提案权；实际执行企业须是原自营方或项目内已接受逆向委托方，逐位置核真实保管企业及`receivingCommissionId`。交出仅保存准确运单版本、办理企业、本人、实际发生时间和原件依据，不结转退回量；货主沿本人入口逐行填写实际数量与主辅计量，核指定接收人后，原位置、returned位置、运单、异常、事件和唯一收据同Native提交。承运企业同人或当前成员不能自审；差异未核时不能按方案量自动完成。

[reverse-return-receipts.ts](reverse-return-receipts.ts)核原客户决定、交出命令指纹、历史运单及最终数量移动；同号恢复只读，不重做货物移动。受托方只取得本份运单的最小交出准备与本次收据，不能读取整单处置或合同内部资料。交出后尚未最终核实的量保留最后可核保管状态；已有交出或确认的方案不能当未执行方案替换。旧`execute_disposition`的`confirmed_return`入口拒绝，缺结构化原接回关系的旧方案须另核来源，不能解析纸签文字代最终实收。

[reverse-return-http.ts](reverse-return-http.ts)及[薄控制器](reverse-return-nest.ts)提供企业列表、固定准备、交出和原完整命令观察，以及本人准备和确认六条静态路由。[普通交出页](../../admin/exceptions/reverse-return-handover.tsx)有固定办理地址，unknown时先恢复原完整命令，只读核原号；当前准备已不能加载也不换号重发。客户`transport-reverse-return-confirm`消费`reverseReturn/prepareReverseReturn`和原五列实收输入。官网路由、动作和表单贡献仍待宿主接入。原普通签收保留`confirm-receipt`路径，避免与旧独立服务回执冲突。

[原异常消息参加者](../exception-communications.ts)已将`handover_reverse_return`映射为已接受方案的`reverse_return_handed_over`，将`confirm_reverse_return`映射为已实际执行的`disposition_executed`。真实消息宿主和送达须另验。确认方式`customer_platform`只表示原登录货主本人核实；无账号收货人的移动H5仍需公共宿主签发仅限本批的手机核验凭据。实物退回不自动解除合同、核费用或产生退款成功。

固定源码必要证据：五入口及十一份后台声明noEmit，2506源码、完整0诊断；118条声明method/path无重复，新增六条与handler/薄控制器对应，十六个接口schema经正式转换器通过。原服务内存链保留首接10吨、净交付4吨；受托企业交出6吨时returned仍0，货主真实计量确认后returned为6、保管为0。原号只读恢复及当前成员/客户撤权核对通过，事件或收据保存失败整体回滚。仓储、串行Native、原计划/委托/运单readBasis及资格关系为明确夹具；未验真实SQL锁、HTTP/Guard、浏览器、公共消息来源、OTP/H5或完整跨企业端到端。未新增落盘测试脚本、编译物或后台服务。

### 逆向后继的原双方方案

[reverse-plan-change-contracts.ts](reverse-plan-change-contracts.ts)扩展原变更申请的`reversePlan`方案，适用于原合同责任企业与货主核定改线、调整分批或时限。方案绑定准确原确认计划、剩余节点位置、原已装/在途/到达待交接运单及新路径和最终接收人；已退回和已确认损失量不重复承诺。[reverse-plan-change-source.ts](reverse-plan-change-source.ts)只观察同次实际接回的真实父链和数量，不释放预留、不改计划或移动保管。

[reverse-plan-sources.ts](reverse-plan-sources.ts)的`planChangeIn/assertContinuationIn`在原Native核企业提案、货主接受及各自唯一收据。草稿确认重新核当前来源、占用和保管前置；已确认执行核不可变双方决定、准确父链和新路径，不因后续合法领用要求原确认人重做。缺历史、未释放占用、异企保管接续未落实均保持拒绝，不能用正向委托或确认字段替代真实接受和实收。

[最终退回](reverse-return.ts)及[实际交出](reverse-return-execution.ts)沿当前已确认后继的末段、节点和双方新接收人核原货主实收；原接回安排快照保留。早期内存样本已核原5吨未执行运单撤配、双方后继确认、原30吨已装运单发到、跨版本双签和两批30吨后继运输，最终100吨首接与100吨退回守恒。资格、资源、装卸材料和串行Native为明确夹具，未验真实SQL及宿主。

换承运与场站装载合入后，另用同一原服务样本续核第四版逆向计划：第三家实际保管企业发运、到达并交出30吨时，累计退回仍为40吨；原货主核实指定接收人实收后累计退回70吨，另30吨仍在节点。原运单与趟次结束、占用资源释放，前承运方不能代交出。最终收据保存失败整体回滚，同号重查不重做。该次为内存原方法核对，未执行真实SQL、认证HTTP、宿主营运消息或页面验收。

## 末段到达后未提货

在[原待签批次详情](../../admin/exceptions/detail.tsx)，本合同责任企业或实际末段承运方可登记收货人未到场、无人提货、实际等待时间、联系结果和现场货况。企业报告沿[原异常 HTTP](http.ts)及[原报告服务](incidents.ts)，复核本次末段运单、批次修订、当前成员和实际保管。报告结束本次待签，同一事务把原待签冻结转为本异常的逐行冻结；货物仍在原位置，不计实收、退回或应收费。原异常与本次结束的批次共用一个原号，原收据校验两份准确历史版本。货主在原签收和异常详情查看情况与后续安排。

原责任企业使用已有数量处置入口提出下一步。再次交付前，只有客户确认相应方案且责任企业完成原解除冻结动作，才可用原运单提出新一批签收。挂起期间仍进入履约待办；通报未提货、联系未果或结束原待签不能直接办结异常。改收货人、实际改线或退运继续沿原授权及对应业务动作。

### 无答复后的主管接续

原合同责任企业在未提货异常详情选一份准确、尚待货主答复且仍涉及原冻结的处置方案，凭实际联系记录转为待主管接续。原企业管理员在现行岗位、权限及数据范围许可下接手、补录跟进或接续前一主管；原方案修订、原转办凭据及各次经办均可从同一异常历史与原操作收据回查。已答复的方案不能作为首次转办的无答复依据。已约定的跟进时间按实填写，未约定不生造时限。主管信息、跟进凭据和办理入口仅本合同责任企业内部可见。

原异常保持待处理，现有保管、冻结及货主决定不变。接手不代答、不解冻、不实际签收，待处置步骤仍按原客户确认、实际办结门槛。以上为人工转办；自动提醒和升级需有已配置规则及原通知来源。

### 末段货物未交付的原站退运

原责任企业从真实未提货报告、原到站运单和本异常原冻结提出退运。方案保留逆向路径、承运方、费用依据和最终接收人；货主同意只记原决定。现场卸货须提供原交货人签署及逐行计量，才把冻在原到站运单的同批货物移到原站退运位置。累计首接和净交付不动，卸货和逆向到达不记作退回完成。独立的来源与历史见[原站退运依据](uncollected-reverse-source.ts)。

后续沿原逆向计划、运单、实际交出及获权货主核实接收办理。项目新位置不允许正向领用。原受托方在[本方待办](../../admin/exceptions/uncollected-custody.tsx)登记卸货后仍保管该批散货。原接受退运委托仅确认运输责任；原受托方从同一节点登记交出、新承运企业实际确认后，才移动保管并允许领用。仍在箱的货物须先走原拆箱流程。实际退回后仍保留合同处置待核，不能把数量结清当成履约、费用或退款完成。

### 实际退回后协商终止未履行交付

合同责任企业从[原退回详情](../../admin/exceptions/detail.tsx)准备本批交付终止申请。沿[原变更](changes.ts)草稿、提交、受理和[双方方案确认](change-agreements.ts)办理。[来源](uncollected-reverse-source.ts)在同一事务核对原未提货报告、原站实际卸货、原货主实收退回和对应货物行；变更方案只覆盖这一份准确退回版本，不以火车／公路到达或对方交出替代货主实收。货主确认后仍明确待原合同实施。本入口不扣已实收量，不释放重订份额，不取消已履约委托，也不结算费用或退款；现有未实收减量与委托取消入口不消费此方案。

责任企业在[原合同实施页](../../admin/exceptions/change-contract.tsx)实施已确认方案。[同一合同服务](change-contract-execution.ts)追加[本批交付终止](../orders/contract-adjustments.ts)，不减已实收的承运范围，保留原签约、费用与在途记录；订单、申请和原号收据同一事务。原履约读口仅在实施收据、对应合同版本与货主实收收据可核后核消这一笔待办，并分别展示原承运量、终止量和有效交付量。终止不记为货物交付；其他未完批次、冻结、合同、费用和票据继续各自核收。

## 待核异常材料与正式报告

[incident-drafts.ts](incident-drafts.ts)的`service.incidentDrafts.source/save/preview/submit/withdraw`保存`incident_draft`原版本，不建立另一操作账。`source`只返回当前合同、所选真实本方运单的修订及项目定位；保存须匹配这些修订，编辑不能换合同、运单或责任来源。全部草稿状态仍只供原申请人在原client/enterprise入口读取，分页在计数前按作者与入口过滤。私人草稿不发事件、不冻结数量、不影响他方未完事项。

`previewIn(context, enterpriseId: string | null, id)`比较当前原来源与保存时来源；变化后须重新读源并保存。明确提交核草稿revision和previewHash，沿原`incidents.recordIn`建立open事项；同一原收据先列incident、再列submitted草稿，只产生一个`incident_reported`事件，时间仍取第一对象准确历史版本。提交后的正式异常不能通过撤回材料取消；`submittedIncidentId`留在原JSON中，原不可变索引不被改写。

[incident-draft-http.ts](incident-draft-http.ts)随父HTTP贡献导出10条路由：企业`enterprises/:enterpriseId/transport-incident-drafts`与客户`my/transport/incident-drafts`的GET source、POST根保存、GET `/:id/preview`、POST `/:id/submit|withdraw`。后台沿[普通草稿页](../../admin/exceptions/incident-drafts.tsx)编辑与确认；客户贡献追加`transport-incident-draft`、`transport-incident-draft-edit`、`transport-incident-draft-submit`、`transport-incident-draft-withdraw`，沿公共表单与原收据恢复。普通人工直报保留原入口。

`incidentDrafts.submitIn(context, enterpriseId, id, command)`及`observeIn`供[原批准参加者](../../ai/transport/incident-submission.ts)使用；普通submit转调同一方法。`workflow.changeIn`与普通change共用原指纹、CAS、复权、事件和唯一收据，不另开事务；中心须将同一根store/access视图供给。`observeIn`只核当前原作者与原收据，不消费批准或重发。

## 普通变更申请与影响观察

[change-contracts.ts](change-contracts.ts)、[changes.ts](changes.ts)与[change-http.ts](change-http.ts)提供原`service.changes.preview/save/refresh/submit/withdraw/respond`。申请可表达改线、改派、分批、时限、货物变更、取消/终止及退回；这里只保存拟安排，不能由申请字段直接改合同或运行运输。后台沿原创建/详情页集中办理；客户沿上表三个普通入口保存、核对、提交或撤回。已存草稿可经服务`save`编辑，本组页面提供刷新原影响与撤回，客户完整草稿编辑仍待补齐。

`previewIn(context: ExceptionsContext, order: Order, proposal: TransportChangeProposal): Promise<TransportChangeImpact>`供已完成原合同复权的业务消费者观察。普通`preview`自行复权，只有一个原读取执行边界，不保存申请、收据或事件。影响包含本合同逐货物行原量、准确计划/运单修订、在用委托数量和冻结位置数；客户不取得供应商采购价格或其他合同明细。费用与外部占用解除均为`not_connected`，不能当零成本或已退款。拟节点须有准确当前已发布版本，拟企业须真实且当前有效，这些候选仍不等于路线/承运确认。

申请作为原异常对象`change_request`保存在同一当前/历史表与唯一`exception_result`；没有第二操作账。未提交及撤回的草稿仅原申请人在原client/enterprise入口读取，分页SQL在计数前过滤，提交后才进入责任企业处理范围。编辑、刷新、提交和撤回继续核原申请人、客户成员或企业岗位及CAS；监管经营写拒绝。`submit`重算原合同、项目、计划、运单、位置、预留、冻结、委托修订和逐行余额的`basisHash`，与已保存草稿和请求中的观察摘要均一致才提交。原事实变化须刷新后重新确认，页面缓存不授权。

原事件追加`change_submitted/change_withdrawn/change_responded`，中心仍从原收据同修订版本读取`updatedAt`和`revisionEvidence`重建；draft保存/刷新不产生通知事件。`respond(review)`只表示责任企业进入核定，不批准客户条款或更改承运责任；拒绝/撤回保留所有原版本。`fulfillmentIn`新增`pendingChangeRequestIds`，已提交和正在核定的申请阻止履约结清，私人草稿不影响他方状态。

新增11个显式POST定义随原`MULTIMODAL_EXCEPTIONS_HTTP`和handlers一并导出：企业`transport-change-requests/preview`、根保存及`/:id/refresh|submit|withdraw|respond`；客户`my/transport/change-requests/preview`、根保存及`/:id/refresh|submit|withdraw`。预览仍以`exceptions:read`或`orders:self`调用只读服务；保存/提交/撤回为原manage或本人权限，企业受理/拒绝为原confirm。客户T36可消费`changes.submit`，R0预览消费`changes.preview`；不是另一执行器，也不表示MM22注册已经完成。

受托变更申请沿相同`changes.preview/save/refresh/submit/withdraw`，`proposal.waybillId`必须是本企业真实直接执行或已接受委托运单；责任企业仍独自使用`respond`受理。新增`supplierOptions(principal, enterpriseId, waybillId)`及`GET enterprises/:enterpriseId/transport-waybills/:id/change-options`只提供本方运单货物、原orderRevision及准确commission修订。后台从[本方申请表单](../../admin/exceptions/supplier-change.tsx)进入，继续原保存草稿→核影响→提交流程。

`previewIn`可选第四参数`supplierEnterpriseId`时再次核本企业/原运单，`TransportChangeImpact.supplier`保留本段货物及准确引用，`cargo=[]`不冒充整单余额，`frozenPositions=null`不把未提供的全单冻结视为零。原合同/project/计划/本方运单/委托修订共同进入basisHash，事实变化须刷新。申请归属operatorEnterpriseId始终是原申请企业，责任方受理不会改其来源；原仓储按真实运单及企业筛选。受托内部申请不直接对客户开放，分页计数、get、receipt和消息复权一致；客户条款变更另由合同责任企业提出。未决申请仍阻止结清，但客户投影不暴露受托内部ID。

## 双方变更方案与原合同实施

[change-agreements.ts](change-agreements.ts)提供`changes.agreements.preparation/preview/offer/decide`。原责任企业先受理申请，再明确本次拟剩余合同量、原费用条款/实际证据/待核项及后续计划、货物去向与责任安排；货主沿本人合同和当前成员权决定准确版本。受托内部申请不能直接向客户提出条款或暴露采购资料，仍由合同责任企业另沿对客申请核定。

减量/货物方案逐行使用原合同单位与当前余额，拟变更后的约定量包含已实收量；不得低于已实收责任，取消不能增加合同量，其他类型不能夹带减量。货物变更须与原申请中的逐行数量一致。改线/退回须明确当前获权节点版本，改派须明确真实候选企业；候选不代表其已承接。费用依据只保存双方核对的原条款、证据及待核项，实际金额/税务/费用/退款继续由原财务域核定，缺项不补零。

预览只读，将原申请修订、合同/项目/计划/运单/位置/冻结/委托来源、拟剩余义务及所示依据固定为`previewHash`；企业提出时重核，状态为`agreement_offered`。货主接受前重核原事实，变化后须由企业重新核定；拒绝保留历史并回到reviewing，可再提出新版本。接受后为`agreement_accepted`，不能由申请人单方撤回。两种状态均阻止履约结清；确认本身不改合同、移动货物、取消资源或生成资金结果。`executionStatus=not_connected`表示尚未实施，下述独立原动作成功后才标`contract_applied`。

方案保存在原`change_request`当前/历史JSON中，使用原`offer_change_agreement/decide_change_agreement`收据及`change_agreement_offered/decided`事件，没有另一份业务操作账。新增企业GET`/:id/agreement-preparation`、只读POST`/agreement-preview`、POST`/agreement-offer`和客户POST`/:id/agreement-decision`四个定义，随父HTTP与handlers导出。[后台核对页](../../admin/exceptions/change-agreement.tsx)复用原公共表单、确认、详情布局和持久操作，所示输入变化即清除预览；完整原命令未知时只读核原收据，不能换号重提。客户贡献展示原方案量、费用依据、后续安排及未实施状态，固定原修订/摘要/号后人工同意或拒绝。

[change-contract-execution.ts](change-contract-execution.ts)提供`changes.agreements.contract.preparation/apply`，只实施已确认`cancel/cargo`方案的未履行减量。原企业收据须匹配租户、合同、双方主体、办理人及准确提出版本；历史条款与当前已确认方案逐项一致，当前合同、计划和实收来源变化则拒绝。订单数量由[原Orders参加者](../orders/contract-adjustments.ts)在同Native追加，`Order.allocations`及旧报价/主体/签署保留。项目合同仅支持整份未开始解除，不将某一合同减量推导为项目货物总量减量。

[project-release-source.ts](project-release-source.ts)另核双方原方案中的`noExternalCommitmentsEvidence`，全部货物行拟有效量和实收量须为零。原运单/发生事实、未释放运输容量、活动委托、本合同实物、预留/冻结及上下段交接承诺均阻止解除；缺外部订约观察不能视为没有占用。核通过后原Orders在同一异常操作内追加重订子份额与项目/需求投影，`contractAdjustment.releasedShare`回链准确项目/份额结果版本；原accepted父份额、签约快照和项目货物不变。子份额沿原询价和客户接受重新成交，再逐方确认后继共同计划；普通方案页展示核查依据，原结果页只导航正式项目入口。

中心须给原订单依赖注入本文件的`createTransportContractChangesSource(() => exceptions.changes)`，异常依赖`orders.contractAdjustments`使用同一原实例；缺store/access或参加者拒绝，不跨事务读签署。成功后的`ExceptionsReceipt.contractAdjustment`与申请`agreement.contractExecution`均保存同一operationId、订单结果修订和调整ID；原历史核对及仓储保存检查回链，任何收据/事件失败使两域一起回滚。申请继续`agreement_accepted`阻止结清，`contract_applied`只表示数量义务已调整。

新增企业GET`/:id/contract-preparation`、POST`/:id/contract-apply`，随原[变更HTTP](change-http.ts)合入父定义。[人工实施页](../../admin/exceptions/change-contract.tsx)核原方案量、当前来源及未完项，沿公共表单/确认和持久操作保存最终完整原命令；结果未知只读原号，不换号提交。客户及企业合同详情分别显示原签约量、有效义务和实施结果；表单回车不执行业务。

### 已确认方案的原委托取消

[change-commission-execution.ts](change-commission-execution.ts)提供`changes.agreements.commissions.preparation/apply/status`。[准确确认来源](change-confirmation.ts)重核原提出与货主接受历史、原操作收据及双方主体；原影响必须保存准确委托ID、修订、版本、计划、段与状态，原货主决定必须有操作引用。缺这些来源的历史方案不自动补造取消依据。自身已核的合同减量与委托取消可沿真实历史前序重建已确认依据，当前其他来源发生变化仍拒绝；当前影响继续返回实际现状。

`dependencies.transportPlans`注入原计划服务，与订单/异常共用同一store/access。准备逐份核原委托历史、当前状态、完整货物范围及原执行/预留观察；有运单执行、预留或部分范围的委托不能直接取消。办理调用[原PlansCommissions.cancel](../transport-plans/commissions.ts)，恰好一次执行回调绑定外层同一Native，保留原`plans:confirm`、当前成员、事件、审计及计划收据。未接受委托撤回；已接受外委进入`cancel_pending`，受托方仍沿原`respond(confirm_cancel|reject_cancel)`办理，不能由合同企业替其确认。

完整父命令固定父操作号和逐份子操作号。子动作写原`plans_result`，父回链写原`exception_result`；原计划收据或父收据保存失败必须一起回滚，不新建表或业务账。[change-commission-results.ts](change-commission-results.ts)核原子命令指纹、准确前后历史和方案关联；原号恢复不重新取消。`agreement.commissionExecutions`及父收据的`commissionCancellations`保存准确原结果，不用当前状态覆盖旧`cancel_pending`。

企业GET`/:id/commissions-preparation`、POST`/:id/commissions-apply`及企业/本人GET`/:id/commissions-status`随原变更HTTP导出。`status`只读原结果与准确当前历史；原待确认后只接受紧接的真实受托确认/拒绝，来源缺失或后继关系不符返回`unavailable`和空当前结果，不推定取消生效。本人读取仍核当前客户成员与本合同，不输出采购价、供应商原件或新增经营权。[客户详情](client.ts)校验原申请、合同、修订、完整逐份关联与空值语义，分列原办理和当前结果；读取失败继续失败，不显示为空列表。

[普通取消页](../../admin/exceptions/change-commissions.tsx)核完整范围及当前来源，沿公共表单、确认、未保存保护和持久操作保存包含子操作号的原命令；unknown只核原号，回车不执行业务。原结果确定后读取同一`commissions-status`，逐份核准确关联并显示原办理/当前状态；当前读取失败仍保留本次原收据结果。只有获原计划读/写权限且当前核明已取消的委托才展示后继编辑入口，继续进入原运输计划/委托页面，不自动重订或另开动作账。合同减量、外部取消费、订舱释放、实物及账票仍独立核收。

整份未开始解除后的共同计划已沿有效合同量排除原解除合同，保留未变批次及来源；原结果和当前合同仍分开核读。下一实施入口是项目部分改约、原外部占用释放和费用参加者、逆向版本接续及正式其他企业承接。须沿原领域核准确来源和当前权，把实际运输/费用结果回链；不能覆盖旧计划、已接受委托或旧账票。同批处置接续不替代这些合同或运输动作。

## 保单覆盖与索赔

[insurance.ts](insurance.ts)的`service.insurance`提供`options/save/verify/cancel/withdraw/coverage`，普通企业与本人客户共同消费[闭合保单合同](insurance-contracts.ts)及[10条HTTP定义](insurance-http.ts)。只从原已确认计划选择段，从本合同allocations或原项目货物读取单位和约定量；草稿保存、原件核验、撤保原件登记是三个不同事实。核验保存保险人确认时间及原凭证；`externalConnection`始终为`not_connected`，本系统没有向保险人投保或自动承保。

统一项目保单只登记一次，由项目货主明确`shareCoverageWithProject`后，其他合同企业才可读取最小覆盖摘要。企业只有本合同保单登记范围，协调授权不扩大投保或签约权。完整保额、投保人、被保险人及原件继续按登记所属合同读取；跨合同摘要只包含保单号、保险人、覆盖状态及免赔/除外。覆盖按准确段节点版本、运输方式、原货物单位/量及计划或实际运单期间核对，不能把原路线保单自然套到新路线。缺保单、量不足、期间不足和待核验分别显示。撤保生效前的历史运输仍按原覆盖判断，之后不再宣称覆盖；覆盖摘要不裁定法律责任或实际赔偿。

`ExceptionsRepository.policies(orderId, projectId)`在同租户原两表读取合同及项目统一保单，服务负责关系与字段投影。普通可空`policy_key`在同事务维护，由scope+原范围ID+保险人+保单号计算，租户内唯一；仅草稿撤回释放该键，已核与撤保历史不消失。没有generated列。保单事件为`policy_documented/policy_cancelled`，原版本中的`verification.evidence/cancellation.evidence`及`updatedAt`是准确重建来源。

[claims.ts](claims.ts)的`service.claims`提供`preparation/submit/recover/offer/decide/registerDecision/reject/withdraw/finance`。原客户或本合同责任企业登记客户申请，责任企业提出实际责任/交接依据及精确金额方案，客户本人确认或企业登记真实对方签署原件。单一主承运和多合同都定位实际合同责任企业；平台不自动赔付，协调方不能代其他合同经营。申请量沿本合同allocations，已确认金额与实际到账分开，不套通用赔偿上限或根据保额自动算赔款。

供应商追偿另存`claim`原版本，必须关联同合同同异常已确认客户赔付、原已接受采购委托及其准确修订；货物不能超原赔付/委托范围。保留原合同卖方/客户快照与委托供应商快照，缺历史主体不拿当前目录补造。旧委托未保存主体类别时，只接受相同目录修订或明确企业关联可证的类型，否则保留null待原费用核实。客户入口在分页计数前排除`supplier_recovery`，原get/receipt也再次拒绝读取。客户不能替供应商确认。普通可空`claim_key`在租户内约束同订单、异常、方向、实际对方的未终止索赔，拒绝/撤回释放；已确认索赔不能覆盖或重新当申请重复成债权。

[claim-contracts.ts](claim-contracts.ts)与[13条HTTP定义](claim-http.ts)分别保存申请、方案、对方决定、时效依据及准确保单引用。`claim_submitted/claim_offered/claim_decided/claim_closed`事件从原收据同revision的`revisionEvidence/updatedAt`重建，消息须按原`assertReadIn`筛选：供应商追偿不向客户发送内容。索赔收据额外含原`incidentId`；客户submit的操作目标是该异常，收据核对其来源，后续决定/撤回目标是claim。未确认索赔阻止异常办结；`fulfillmentIn`新增`pendingClaimIds`，客户只取得对客索赔ID，内部追偿细节不进入客户投影。

后台仍沿原工作台，[insurance.tsx](../../admin/exceptions/insurance.tsx)和[claims.tsx](../../admin/exceptions/claims.tsx)是原创建/详情页内表单与查询组件；共用原操作恢复、HTTP、公共表单和确认，未新增QueryClient、外壳、主题或token。企业后台可编辑本人保单草稿，客户先登记和撤回本人草稿。客户新增`transport-insurance-draft/coverage/withdraw`及`transport-claim-submit/decide/withdraw`六个路由，由原`createExceptionsClientPort`与`exceptionsClientRoutes`导出。客户原件再次编辑、对方拒绝后的补充协商、保险人直接理赔材料往来留后继，不伪装当前已接通。

## 应急预案与后补确认

[emergency-contracts.ts](emergency-contracts.ts)、[emergency.ts](emergency.ts)提供`service.emergency.options/savePlan/activatePlan/retirePlan/preparation/record/decide/registerDecision/close`。预案保存原货物行、适用场景、时间窗、负责人、措施、联络上报及客户告知安排；启用/停用由本企业当前confirm岗位核定，启用版本不可原位编辑。受托企业只能沿自己的真实运单编制预案和登记保全，协调权限不代其他企业经营。预案本身没有执行或对客承诺效果。

实际保全绑定原未办结incident及其准确修订；每项措施留实际处置人、时间和来源，不从天气/定位告警推断事故。量只表达本合同/运单内受影响范围，不移动货物、不释放预留、不改运单发到或账款。引用预案核当时有效版本、场景、货物及期间；补录可读已停用预案历史，停用后的措施不能继续套旧版本。临场措施可无预案，但必须登记紧急事由、原材料、后续安排和后补确认原时限。`externalDispatch=not_connected`，登记不表示救援指令已下发。

客户在`my/transport/emergencies/:id/decide`沿原本人身份后补确认或提出争议；`registerDecision`仅由本合同责任企业登记客户真实外部签署，不由受托方代客户决定。决定针对所显示的准确修订，历史争议不删除；逾期保留原时限，不自动判同意。确认实际保全不批准客户价格、交货承诺、货物或主体变更，这些继续走原改约/数量/费用动作。企业`close`须客户已确认及真实完成凭据；争议或未完成措施阻止incident.resolve和履约结清，`fulfillmentIn`新增`pendingEmergencyIds`。

两个kind `emergency_plan/emergency`使用原异常当前/历史两表，没有新增操作账或仓储参加者。分页在计数前过滤他企内部预案，客户仅读本合同实际措施；原件get/receipt再次复权。保全货物名称、单位及本次量保留原快照，客户确认时展示同一准确范围。新增`emergency_recorded/emergency_decided/emergency_closed`事件仍从原收据同revision的`revisionEvidence/updatedAt`重建，收据保留原`incidentId`。中心消息须沿`assertReadIn`核本合同客户与实际处置企业，不以项目协调方代收完整内容。预案保存和启停只留收据，不冒充实际处置通知。

[9条HTTP定义](emergency-http.ts)已合入原HTTP及handlers，签名均保持`(principal, enterpriseId, input)`或`(principal, enterpriseId, id, input)`；客户`decide(principal,id,input)`。后台沿[原应急表单](../../admin/exceptions/emergency.tsx)嵌入原工作台，支持草稿编辑、人工启停、逐措施登记、外部确认和核结；客户贡献追加`transport-emergency-decide`及固定confirm/dispute动作。继续使用公共表单、确认、未保存保护、HTTP和原操作恢复。

## 原费用接点

`service.claims.feeBasisIn(context: ExceptionsContext, enterpriseId: string, id: string, revision: number): Promise<ClaimFeeBasis>`是供MM10原事务读取的权威，调用方先完成原财务对象授权；不新开transaction。只返回本企业当前准确已确认claim、原合同/project快照、实际debtor/creditor、金额/币种、期限、确认时间及责任凭据。客户赔付为`payable`给原customer，供应商追偿为`receivable`向原carrier；不把二者伪装成运输销售或采购角色。税额/税务配置/收费项仍由MM16/10核定，异常模块不造BillingCalculatedLine、费用或资金账。

实际未接原因：[SettlementChargeService.source](../settlements/charges.ts)目前将receivable固定要求customer、payable固定要求carrier，并按该方向校验seller/buyer与sales/purchase规则。这不能原样承接向客户赔付及向供应商追偿；改目录角色或交换历史买卖方会破坏原合同事实。中心/原财务须提供按`source.kind='claim'`核真实债务主体的正式接法，并沿原实际费用、税务和收付服务处理；本模块不写这些活动文件。可选`dependencies.claimFinance.readIn(context, basis): Promise<ClaimFinanceStatus>`仅供原费用观察，缺供给返回`not_connected`；未双方确认返回`not_ready`。目前尚无实际费用/付款/追偿到账证据，不把业务确认当财务完成。

## 当前验证与后续

整份未开始项目合同解除/重订的原服务内存主线已通过：首段原100吨实收40吨，后段原100吨合同经双方确认解除为有效零，同次形成原项目open子份额；原分派/受理/本人接受新合同后，两家企业分别确认后继共同计划，原首接仍40吨、未接60吨。原父合同/份额/报价保留，新成交不破坏原解除历史。父异常收据失败时调整、子份额、项目/需求和事件一起回滚；新成交后的原解除收据恢复、成员撤权、缺双方外部订约核查依据及确认后新增原委托的拒绝已核。缺核查依据核的是原只读来源参加者，新增委托核的是原准备/实施服务；均未写业务。七业务/后台入口此前noEmit为2490源码、0诊断、0产物，该次原运行最终加载122份源码，固定时与原工作稿字节一致。Native、仓储、成员/资格和核准报价均为明确夹具；新报价金额由原计算函数消费快照生成，未验实际计价发布/审批、SQL、HTTP/Guard、签署或浏览器。未新增测试脚本、临时目录、依赖、产物或服务。

当前逆向服务、运输Agent和普通后台九入口的noEmit为3004源文件、0诊断、0产物。原服务内存正向已走实际接回→单段或双段实装/整趟发到→中转场站实际卸货/双办理人确认→下段原预留/实际装车→最终实际退回；合同样本原约定100、首接40，最后节点20、净交付15、退回5、运单保管0，尚未首接60仍阻止整单完成。原交接收据失败整体回滚、更正收据失败回滚、无load实绩及下游已领用的更正拒绝、原号恢复与成员撤权已有证据。两个准备读口另经真实HTTP handler函数与页面只读来源方法核准确运单定位、数字分页、原卸货范围及下段预留量，三次读取前后业务事实不变；四个改动后台入口的定向AntD lint无诊断。全部仓储、Native、签署及资格/节点/检查/设备/培训均为明确内存事实夹具，不是SQL、HTTP传输/Guard、Task批准、浏览器或真实宿主验收，没有新增落盘测试脚本、临时目录、依赖或后台服务。

处置撤回及双方接续沿服务、客户、后台三入口和原后台/UIArc别名完成noEmit：2395源文件、0诊断、0产物；八项受影响schema经原OpenAPI转换器通过。定向原服务内存冒烟走原提案接受→同批新提案拒绝→重新提出并接受，核扩大数量/旧修订/成员撤权/缺原确认操作关联拒绝，保存或拒绝新提案不改变旧方案；接受后新旧版本双向接续，旧确认保留，收据失败时两版本/事件整体回滚，同号只读恢复不重复办理，被接续方案不可执行。再核撤回未确认接续提案不改变当前已接受方案。原合同、位置/移动及容量全过程不变。完整提案只读观察接线后，相同三入口最终noEmit为2407源文件、0诊断、0产物；当前101路由/handler无重复，观察params/body/response均经原schema转换通过。实际原handler调用只运行一次`original_receipt`读取Native，核换接续来源或数量的同号命令拒绝、缺结果保持`unavailable`、成员撤权拒绝、仅有读取权限可核原结果，以及后续已接受状态不替换原提案历史，观察前后版本/事件/数量无新增。使用当前原Orders/Exceptions服务、原数量规则、真实handler和历史收据，Native、仓储与成员目录为明确串行内存夹具；真实SQL锁、HTTP/Guard、签署、宿主及页面未验。初次冒烟只修正夹具断言的原版本拒绝文案和跨VM对象两端的structuredClone规范化，保留严格结构与数量比较。没有新增落盘测试脚本、临时目录、依赖、编译物或服务。

逆向来源及实际接回增量沿服务、客户、后台三入口完成noEmit：2367源文件、0诊断、0产物。定向原服务内存冒烟核缺原签收收据拒绝准备、方案保存/客户接受不移动量、接受后合同修订变化及成员撤权拒绝接回、原收据失败时数量/处置/事件整体回滚。实际接回5吨后有效约定50/首接40/未接10保持，净交付20→15、在库20→25、退回完成量仍0；同号只读观察返回同一收据且不重做版本或数量。前置签收/资格/节点/成员及串行Native仓储为明确内存夹具，跨源码VM的收据经structuredClone统一原型后逐字段比较；没有真实SQL锁、HTTP/Guard、文件/签署、页面或最终逆向运输验收。初次冒烟发现夹具计量原号为空、位置锁端口缺失及跨VM原型差异，补齐夹具后通过，未据此修改业务断言。没有新增落盘测试脚本、临时目录、依赖、编译物或服务。

原委托取消办理组七入口noEmit为2896源文件、0诊断；客户当前状态接线后，受影响服务/客户/后台/官网四入口为2390源文件、0诊断、0产物。后台当前状态/后继导航和有效合同量选择完成后，两个后台入口最终为2363源文件、0诊断、0产物。父HTTP共99路由/handler，无重复，新增取消/状态四路由9处schema经原转换器通过。原服务内存冒烟核未接受委托取消→合同减量→已接受外委申请取消→原受托确认，保留原价格材料与货物；原计划/父收据失败一起回滚，撤销原计划权限拒绝，父原号恢复不重办。本人和企业状态读取保留原`cancel_pending`而返回当前`cancelled`，客户成员撤权拒绝，只读前后业务事实不变；当前历史缺失返回`unavailable`和空结果。实际客户适配显示两种状态，原读取失败继续失败，待核状态夹带非空当前结果拒绝；63个实际加载的浏览器运行时源码无Node依赖。仓储、Native、成员与合同/采购材料均为明确夹具，calculation为null；真实价格、SQL、HTTP、Guard、宿主及页面未验。未新增落盘测试脚本、临时目录、编译物或服务。

合同减量组的七入口noEmit为2882源文件、0诊断、0产物；补核原确认后，受影响订单/异常两入口1191源文件、0诊断。原服务内存冒烟将100吨原签约、40吨实收/在库调整为有效50吨，原报价和货物逐字不变，只新增一条订单调整、一份父收据和一个事件；同号恢复、企业/客户撤权及收据失败整体回滚已核。补核另验证企业原收据办理人不符、原提出历史条款变化拒绝，合法来源仍可实施。实际调用原MM06 `PlansCargo.receive`核40+11吨拒绝无写入、40+10吨成功，有效50/实收50/未接0。五个客户/后台入口的104个运行时源码依赖未引入Node、无本地缺失；当前REPL无法加载原rolldown的node:process依赖，本片实际browser bundle未完成。所有仓储/Native/成员、确认材料和首接计划均为明确夹具，原报价calculation为null，未验原计价或费用；真实SQL、HTTP、Guard、文件、Task/宿主和实页仍未验。未新增落盘测试脚本、临时目录、编译物或服务。

纸签阶段5入口（服务、客户、后台、运输工具、官网贡献）沿正式公共源码出口和原decorator配置完成noEmit：当时2856源文件、0诊断、0产物。89路由无重复，236处schema经原OpenAPI转换通过。定向内存冒烟使用原Exceptions/Orders/WaybillsWorkflow和数量规则：代录/争议/补证不动原40吨及冻结，缺文件拒绝核验，同企业/同录入人拒绝自审；上游角色和本人客户夹具合法核验均进入原签收，净交付38吨、运单保管2吨，保留拒收/短少/破损三项差异。收据失败时货物、冻结、异常、代录核验、事件和收据整体回滚；原号读取不重复移动，客户成员撤权拒绝办理。仓储、Native事务、成员、合同材料及文件来源均为明确内存夹具，不证明真实PDF/ACL、SQL、Guard、宿主或浏览器验收。未新增落盘测试脚本、临时目录、服务或编译物。

方案及逆向门槛增量最终沿上述5入口完成noEmit：2867源文件、0诊断、0产物；93路由/handler一一匹配，247处schema经原转换器通过。原服务内存冒烟走客户申请→企业受理→拟50吨方案→客户拒绝→重新核定→接受；原约定100吨与原实收/在库40吨不变。低于实收量的方案、合同修订变化后的旧确认、撤权成员和已确认后单方撤回均拒绝；收据失败整体回滚、同号仅返回原收据，已确认方案仍列待实施，7份原收据、7个历史版本、6事件。当前源码另核缺真实逆向接回绑定时拒绝登记，未新增数量或收据。仓储、Native事务、成员和合同材料仍是内存夹具；完整逆向正向链、SQL、HTTP、Guard、文件、宿主及实页未验。

受托申请增量沿原配置6入口noEmit为0诊断；当前72路由、191处schema和100表结构描述转换通过，未执行SQL。定向原服务冒烟完成save→运单修订变化拒旧submit→refresh→submit→责任方review→withdraw，5份原收据、3事件；私人草稿跨企业、客户读取受托内部申请均拒绝，同操作无第二事件，原数量账不变。最后补齐应急货物快照与客户防御后再次完成同6入口检查，0诊断。本组没有新增测试脚本或落盘临时产物。

初始持久化切片的源图noEmit通过；当时23路由、61处schema由原OpenAPI转换通过；正式001～018加本草稿由原结构解释器得到77表，新增本模块2表。一次内存数量规则冒烟覆盖100吨首接、40实收/30拒收/30短少、破损已交付不增损失、实收后退回5吨先转节点、确认30吨损失及监管写拒绝：最终35已交付+30保管+5在库+30损失=100，仍未履约完成。该核对只证明领域规则，不是SQL持久化或真实Guard验收。

普通入口组必要检查：6个源图入口noEmit为0诊断；仅本模块及客户贡献在内存生成18份声明，0诊断；27路由69处schema由原转换器通过；原rolldown浏览器构建两个客户入口成功，未加Node polyfill。一次原读取服务的内存仓储冒烟核货名/单位、当前有效授权、受托方不查询授权、一次调用只用一次原读取事务，以及项目合同拒绝进入旧数量账。客户行号转换核实收/拒收/短少原量映射及缺行/重复拒绝。未新增测试脚本、未生成落盘产物；这些结果不代表真实Guard、SQL持久化或实页验收。

项目贯通组已做6入口源图检查及27份定向内存声明，0诊断；连同本片运单/父交接共78路由、215处schema通过原OpenAPI转换，正式链加本片草稿由原结构解释器得到100表。签收客户和网站两个入口沿现有rolldown完成内存browser bundle，3份输出，无Node/polyfill或磁盘产物。

本次100吨/3合同/9运单内存主线走原MM09服务：逐批提出、本人授权与确认后项目净交付100；中间合同后继实收100且净交付0；随后客户确认原签收5吨退回，实际重收后净交付95、在库5、首接仍100且项目未完成。撤掉客户成员关系的签收回滚且无收据；同原操作重读没有第二次移动，逆向货物尚在库时不准办结。此组23次原执行调用保存11份异常收据和10个事件，参加者没有另开事务。它是内存仓储与夹具证据，不能替代真实SQL、Guard、双边签署或页面验收。

变更申请组复用原配置做6入口noEmit与本模块23份内存声明，0诊断；39路由102处schema由原OpenAPI转换通过，正式链加本模块草稿由原结构解释器得到100表。现有rolldown对客户适配和网站贡献生成3份内存输出，没有Node polyfill、测试脚本或磁盘产物。一次沿同一100吨原服务夹具的冒烟走preview→save→事实变化拒提交→refresh→submit→review→withdraw，原数量/移动/合同/计划逐字不变；预览无收据、同操作无第二事件、私人草稿跨入口拒读，待定变更阻止结清。该链包含12份原异常收据和9个事件，不是SQL/真实宿主验收。

保单/索赔组沿原配置做6入口检查及仅本模块31份内存声明，0诊断；62路由163处schema经原OpenAPI转换通过，正式链加本草稿仍为100表，未执行SQL。原rolldown对客户适配及网站贡献产生3份内存browser输出，无Node polyfill或落盘。原100吨项目夹具上的原服务冒烟走保单save→verify→cancel→withdraw、客户索赔submit→offer→decide和真实委托追偿recover→offer→外部原件确认，12份本异常原收据、9事件；同操作没有第二事件，跨合同只取得覆盖摘要，客户读供应商追偿被拒绝，撤保前覆盖保留、之后未覆盖，货物与移动账逐字不变。期间发现公共字段函数参数和客户kind联合缺项已修复；一次内存夹具局部变量遮蔽已改作用域后重新通过，没有新增测试脚本或框架。这些仅是内存/合同/类型证据，不是SQL或实页验收。

应急组沿同一原配置6入口noEmit与本模块35份内存声明通过，0诊断；71路由189处schema经原OpenAPI转换通过，正式链加本草稿仍为100表，未执行SQL。客户两个入口生成3份内存browser输出，无Node依赖。定向原服务冒烟复用原项目/合同夹具，未重复100吨跨段运输链：预案save→activate、record→客户dispute→confirm→企业close、异常resolve及预案retire，9份原收据、6事件，事件时间来自准确原版本；监管写、撤权客户、越合同办理及有争议核结被拒，同操作无第二事件，原货物账逐字不变。冒烟发现新建预案expectedRevision误限1，已改为与原新建一致的0并复验通过。未新增测试脚本、未生成磁盘产物，也未启动服务。

异常材料组的服务、客户、运输工具入口源图检查无诊断；新后台两处公共组件签名问题修正后，受影响3入口检查无诊断。82路由、217处schema通过原OpenAPI转换，正式链加本模块草稿由原结构解释器得到106表，未执行SQL。一次复用原合同夹具的T13→客户编辑→预览→确认→同号恢复冒烟生成1条正式异常、3份原收据、1事件；来源变化拒绝旧预览，草稿只原作者可读且不发事件，监管经营写被拒绝，原数量账逐字未变。T29另外沿原C05持久批准类、严格Task事务边界及原仓储Native登记完成prepare→原Core提交→批准commit；原收据证明失败时两边都回滚，随后同原号成功并可恢复，只有1份提交收据和1事件。该验证使用内存仓储/已批准夹具，不代表真实人类批准、SQL/宿主或实页验收；没有新增测试脚本或磁盘产物。

签收批准组对受影响2入口源图检查无诊断。复用既有项目/到达量夹具，只跑本批签收：40吨待签，实收38、拒收1、短少1、实收中破损2；原项目首接100、在库60、运单保管2、净交付38、冻结2。原C05 prepare/commit与原签收共用已登记Native；预览不写量，错误总量及承运人准备被拒，收据证明失败整体回滚，成功只产生一条签收事件与三项差异异常，恢复不重复移动。未重跑九运单主线；真实数据库与用户签署仍待。客户两个入口另外通过原rolldown的3份内存browser输出，无Node/polyfill或落盘。

原两表草稿的历史摘要及101路由证据只对应当时版本。当前独立异常收据、103项本域路由与七项已有同企业执行接点以本节模块入口及固定候选记录为准；正式迁移、全域索引领域、根实例／消息／文件权威、客户包出口和宿主仍须由PM核收。MM05～08既有固定片不自动包含本组。

第四轮MM05/06的项目、合同范围及唯一货物链已由本切片消费，旧合同保留原SINGLE_LEAD读取语义，项目不会落入旧合同位置账。原消息与收据/逆向增量中心装配、逆向版本接续与正式其他企业委托、申请核定后的差额确认与正式改约/取消执行、保险人实际对接、索赔补充协商/调整、MM10费用及实际收付和真实环境验收均保留未完。原收货人之外的最小授权客户入口、已核措施的后续事实更正、项目在箱货物及项目检验也不因本散货签收主线通过而视为完成。

### 已确认逆向变更的后继入口

原责任企业的变更详情只在当前已获权、`agreement_accepted`且货主接受的原`reversePlan`存在时，提供[普通后继计划](../../admin/transport-plans/reverse-change.tsx)导航；从原申请、合同、接回定位，不拼外部URL或授客户／受托方经营权。[execution-http.ts](execution-http.ts)及[execution-nest.ts](execution-nest.ts)提供同一只读来源GET，运行时继续调用原计划服务及MM09来源参加者；module静态登记新增合同、后继资产和已有冻结接续合同，原公开聚合的显式类型保持。新页面保存、计划确认、货物／占用与资金各自办理；完整提案编辑见下节，后续异企保管仍未完成。

### 完整逆向后继提案

[只读准备](reverse-plan-preparation.ts)从原计划确认、实际接回及逐代货物账读取节点库存、原运单保管、未解除占用和异企保管待办；同时供[原影响校验](reverse-plan-change-source.ts)复用。`changes.prepareReversePlan`保持只读，并按原责任企业、当前成员岗位和数据范围核准入，监管及客户身份不能借此办理。GET由[原HTTP声明](change-http.ts)及[nest.ts](nest.ts)挂载，没有另开仓储、操作账或迁移。

[普通提案页](../../admin/transport-plans/reverse-proposal.tsx)复用原运输段／拆合字段，用户明确填写新路径、节点逐位置分配、原在途去向和最终接收人。原在途量不允许重填为新库存。预览、保存、提交与双方方案确认均调用原变更服务；unknown保留完整原命令并查原收据。客户与企业由[同一展示](reverse-plan-proposal-view.ts)呈现本版本全部安排和未解除待办，方案确认不移动货物或代办取消、退款。

本切片必要源码检查为19入口／2620源码，完整0诊断；6份受影响公开声明也为0诊断，均只在内存生成。原服务内存冒烟覆盖100吨首接中的已退回40、节点30、运单保管30及5吨未释放预留，准备、草稿保存和方案发给客户均保持原数量；收据或事件失败整体回滚，同号恢复无新增写入，缺结果保持unknown。成员岗位／监管／客户入口与错运单修订拒绝；新只读响应通过原OpenAPI转换。首次冒烟仅修正夹具对客户拒绝文案的预期，产品权限未放宽。仓储、串行Native及历史资料为明确内存夹具，实际SQL锁、HTTP／Guard、浏览器和完整运输验收未完成；没有新增落盘测试脚本、编译产物或服务。

### 实际保管企业的后继答复

[保管答复](reverse-custody.ts)从本方原已接受逆向委托进入，只投影本企业在原双方已确认方案中的实际保管位置和后继分配。企业必须明确接受或拒绝；决定、原方案摘要、位置与唯一操作号追加在原变更申请的不可变版本中，同一企业对同一方案只答复一次。[历史核验](reverse-custody-facts.ts)同时核原版本、完整命令指纹和唯一收据，待办展示也不能只信状态字段。当前成员、岗位、数据范围和监管边界沿原服务。

[普通待办与答复页](../../admin/exceptions/reverse-custody.tsx)复用原表单及持久操作恢复；unknown锁定完整命令，只读原号。接受只解除后继计划中准确位置的保管待办，拒绝保留阻断；原合同、委托、库存、预留和费用不变。新计划下的运输委托与原保管位置承接仍须独立实现，不能清空receivingCommissionId或把保管接受当成新运输接受。

[纯HTTP声明](reverse-custody-http.ts)提供本方委托待办、准备、答复和只读观察四路由，[薄控制器](reverse-custody-nest.ts)沿原Guard与Native；子域聚合及资产沿原module登记。根消息来源须由根作者为respond_reverse_custody精确接change_responded及assertReverseCustodyReceiptIn，不能通用放宽他企整单读取；根页面登记和真实宿主验收另核。


## 保管答复的普通消息接点

[原异常消息来源](../exception-communications.ts)只将 `respond_reverse_custody` 的原 `agreement_accepted` 历史映射为 `change_responded`，并通过[原保管事实核验](./reverse-custody-facts.ts)复核双方方案、本次保管决定、追加历史和同号命令收据。该只读核验只接原仓储与租户，不构造当前用户授权。其他异常动作仍核原合同／办理企业；消息候选和正文继续经原成员关系与逐收件人读权，保管方不因此取得异常整单。

[四项保管 HTTP](./reverse-custody-http.ts)已随原异常子域接入根登记，两个普通页面由原 exceptionsPages 贡献沿签收异常父级导航。后继委托、原库位及场站作业接续的源码资产均在根清单登记；接受保管、接受新委托、完成作业、实际装载和费用结清仍是各自原业务动作。

<a id="delivery-waybill-continuation"></a>

## 签收后接续原运输

从原运单提出交付时，[交付选择](./http.ts)按合同和运单 ID 读取该运单的可交付保管量。合同入口只列正向最终段，逆向运单仍沿原退回处置核收。

[原签收详情](../../admin/exceptions/detail.tsx)向当前获权合同方或实际执行企业提供原交付运单入口。它只定位当前Delivery的waybillId，由原运单服务重新核读取权；货主签收结果不会由导航改写。实际执行方可从原运单返回趟次，核齐其他运单和保管量后结束趟次；分页或单批签收不代替整趟核收。

## 索赔所引保单的历史修订

[索赔读口](claim-http.ts)按本人索赔及其当前修订定位已存保单引用。读取时同时复核索赔合同和原保单合同的本人权限，再返回原引用的已核历史修订。跨合同共享的覆盖摘要继续只给覆盖信息。缺少历史时该读口报错。

官网从索赔详情进入所引修订，展示当时的原登记与核验材料，并提供独立的当前保单链接。保险人的后续撤保继续显示于当前版本，索赔的实际赔付另沿原费用读口核对。
