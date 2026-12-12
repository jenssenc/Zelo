# 真实票据批量登记

本组写入范围为本目录、原`invoices/registry.ts/ports.ts/context.ts/service.ts/index.ts`、共用`invoices/read-authority.ts`和`admin/invoices/external-import.tsx/external-import-csv.ts/external-import-save.ts/index.tsx`。原`registry.register`的校验与持久动作提取为同事务参加者，普通登记与批量登记复用，既有本方原文、第二方合法更正、附件ACL及原票差异保留不改。共享文件还包含[票据列表与详情复权](../README.md#当前业务范围与历史读取)的窄改，固定候选时一并核收。

按原任务4.3先逐行预检，再以真实票据身份逐票登记；只形成原隔离账簿或待核差异，不自动匹配费用、释放开票占用或核实税务结果。金额全部来自真实原票，未知不能填零。新参加者不另开事务、不建导入账；同源重复读取原`multimodal_operations`，不同内容冲突不能覆盖。

导入操作号绑定租户、企业、原办理人及票据身份，符合原`/operations`仅本人恢复的约束；跨办理人仍由原票身份和本企业账簿防止重复业务。相同内容重新上传时，文件按名称和摘要核对，上传得到的新文件ID不制造票面冲突；当前上传和原收据中的附件均须重新通过ACL。不同票面或依据继续拒绝覆盖。

重复操作先核原收据及其当前全部业务范围，再读取当次结果；不以新登记的状态、额度、当前匹配或金额变化改写旧结果。新登记才执行来源指纹和当前已确认费用校验。原申请带入的费用与显式选择的费用共同复权，不能只核CSV列出的部分。

模块已通过[原服务入口](../service.ts)提供`invoices.externalImport`，从[模块出口](../index.ts)导出合同、服务和`INVOICE_IMPORT_HTTP`。中心[HTTP贡献](../../http.ts)与[原分派](../../finance-http.ts)登记以下两项，不另造Execution、操作账或鉴权：

| 路由ID与POST路径 | 原服务方法 |
| --- | --- |
| `previewExternalInvoiceImport`：`enterprises/:enterpriseId/invoices/external-import/preview` | `invoices.externalImport.preview(principal, enterpriseId, body)` |
| `saveImportedExternalInvoice`：`enterprises/:enterpriseId/invoices/external-import` | `invoices.externalImport.save(principal, enterpriseId, body)` |

两项均为`audience=operator`、`purpose=business`、`permission=invoices:register`。后台已经挂在原票据工作台账簿页签，复用原`InvoiceAdminFiles`、会话、公共HTTP、确认、错误、未保存保护和原`/operations`查询。失应答只保留原操作定位并停止后续登记；会话缓存不保存票面、附件或凭据。

中心[财务来源](../../finance-sources.ts)将`business/readScope`分别绑定同事务原合同当前权威和[完整范围生产者](../../finance-read-scope.ts)，与结算共用。逐费用核主体／方向，文件继续消费真实`attachment`与原摘要；企业财务成员身份不能替代原业务授权。[包清单](../../manifest.ts)登记本目录、范围和原收据依赖及三个后台导入文件，不修改正式迁移。原票历史附件只取本方来源，见[原模块说明](../README.md)。

验证已覆盖原导入服务、原登记服务及原ContextRunner的内存事务：预检不写、来源变化、同号防重、办理人绑定、相同原文件重传、后续匹配后的原收据、当前业务/文件撤权、申请隐含费用和第二企业独立原文。CSV短冒烟核同票多行、引号/换行、整票与附件冲突、缺金额不补零；服务端模块出口/仓储及后台定向noEmit均0诊断。后台运行依赖扫描274个本地模块，未引入Node或Prisma；界面检测无命中，未新建测试脚本或临时产物。这些不代表实际SQL、HTTP、上传/下载、页面或整Core验收已通过，源码装配已提供，真实环境核收仍未完成。
