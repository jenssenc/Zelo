# 多式联运原文件参加者

本目录消费正式 `@rental-os/platform-server/files` 与 `@rental-os/platform-contracts/files`。FileAsset、上传会话、冻结摘要和下载审计仍属公共文件应用；本 Core 只拥有原业务对象的权限与引用，不另建文件账、存储 SDK、迁移或扫描器。

入口 [正式宿主](../attachment-platform.ts) → [场景工厂](participants.ts) → [公共文件权威](authority.ts) / [普通办理](application.ts) → [商户](merchant.ts)、[账票与结单](finance.ts)、[门户](portal.ts)。[HTTP](http.ts) 与实际 [Nest 控制器](../nest.ts) 共用 [根 HTTP 贡献](../http.ts)，[浏览器映射](client-routes.ts) 不导入服务端。公开 `/client-attachments` 与 `/admin/attachments` 接原商户/门户编辑页，具体传输和表单接线见[后台说明](../../admin/attachments/README.md)。

## 原对象与释放范围

| 场景 | 原来源与范围 | 领域消费者 |
| --- | --- | --- |
| 商户 | 原企业财务权限与逐核验资料引用。未核草稿引用还须出自原制单人或当前上传人；已核材料比对原冻结 proof。选择记录不能自授权。 | 原 MerchantVerificationService.files / downloads |
| 票据 | 原 InvoiceContextRunner 与当前业务读权；绑定原订单、申请或账簿。非上传人须有本企业原票或连续更正链的准确文件名与摘要，不回退同号票首录企业。 | InvoiceSources.attachment |
| 客户票据 | 真正 client、invoices:self、当前客户成员、已匹配销项票和全部原应收业务；只释放当前原票包含的文件。 | 原客户票据读取与下载 |
| 结单 | 原 SettlementContextRunner 与订单/服务读权；文件绑定准确业务，非上传人须有原结单逐文件引用。客户结单文件尚无完整生产者，保持拒绝。 | SettlementSources.attachment |
| 门户内容 | 编辑、审核、发布分别使用原管理、审核、发布权限；核当前稿件状态及准确 media。公开读取沿当前发布版本、分类、企业、有效期和受众。 | PortalSources.files |
| 合作材料 | 机会上传仅本人；已有申请按原申请人/办理权与逐材料引用释放。补件可以保留该申请已经引用的机会材料，不因同一机会扩大范围。 | 合作提交、补件、协议、任务 |
| 纸签回单 | 原deliveryId及真实录入企业复合绑定；上传/完成须原签收管理范围，原会话只由上传人观察。其他企业成员、当前客户或真实上游只读取本批明确receiptFileId，核验读取持有原active版本。 | [delivery.ts](delivery.ts) → 原 ExceptionsDependencies.deliveryDocuments |
| 交接双磅 | 原交接、原位置、实际录入企业和origin／arrival复合绑定；原发上传核交出草稿管理权，到站上传核接收方确认权。原件尚未引用时仅本企业原上传人可见，引用后沿当前交接读权及冻结版本读取。 | [weighing.ts](weighing.ts) → 原 HandoversDependencies.weighingDocuments |

## 同事务装配

[独立 API](../../../../apps/multimodal-api/src/assembly.ts) 和 [协作 API](../../../../apps/crm-api/src/multimodal-core.ts) 均使用原数据库、TenantIntegrationService 和公共操作日志。构造只登记能力；不读取配置、连库或启动外发。

`composeMultimodalPlatformHost` 通过原 Guard/ALS、operator/client 租约、Core 成员/准入/绑定和原租户锁建立上下文。已有 Native 必须原样加入，提交前复验；新上传另核新业务准入。政府和独立运营读权不取得经营写权。

- `finance.contextIn(store, access, write)` 保留同一 store/access/Native。登记与更正从原申请、账簿和逐费用读权生成准确 `InvoiceAttachmentUse.targets`；结单传原 business。预检和历史读取不伪装写入。
- `portal.contextIn(original, use)` 保留原 store/access/principal，原已解析内容/机会/申请通过 `PortalSources.files.assertIn` 明确传入 use。审核核原在审稿，发布核原已审稿，不把审核权限当发布权限。
- `weighing.contextIn(original, write)` 保留同一交接store/access/principal/Native；按原运单、合同与货物行重查位置，两阶段分别核真实交出／接收企业。保存原发、提交与接收确认调用同一文件版本持有口，文件变化或缺失保持不可用，不用当前内容替代历史。
- 写入引用调用公共 [holdActiveFileVersionIn](https://github.com/jenssenc/Zelo/blob/c1452a95f987e3eebc37f1a35a3ebbff4e88ee74/packages/platform-server/src/modules/files/file-active-version.ts)，按原 Session→File 共享锁持有完整 active 冻结快照直到业务 Native 提交。缺持有口拒绝持久引用，不用同值 UPDATE 或无操作替代。
- 原文件生命周期仍使用公共短事务；对象存储等待不包在长业务事务中，不把 Native 保存到后续请求。
- `ledgerAuthority` 接原 FileLedgerApplication，逐 ID 回读并过滤。[列表](ledger.ts) 在同一原只读 Native 中，先按 ID 递增读取完整候选、逐文件复权，再计算可读总数和分页。授权变化、重复游标或不完整范围均拒绝；响应不包含存储键或对象地址。
- `assertAttachmentCleanupRetention` 是公共清理的附加保留条件，不授予删除权。现有仓储不能完整证明全部历史引用释放，因此拒绝已有业务文件的新 pending_delete；原暂存清理继续公共算法。本模块不开放清理 HTTP。

## 普通办理

原商户、票据、结单和门户的38个固定POST入口保持原受众和业务读权限，再逐对象复权。纸签回单另由[独立HTTP](delivery-http.ts)、[Nest](delivery-nest.ts)及[子域贡献](delivery-module.ts)登记10项入口：operator七项、client三项；客户只有list/inspect/download，不开放上传、完成或恢复。新上传仍检查当前原办理权限。

双磅原件由[HTTP](weighing-http.ts)、[Nest](weighing-nest.ts)及[子域贡献](weighing-module.ts)登记七项operator入口，复用相同上传／原号观察／完成／列表／核对／下载生命周期。普通字段按场景绑定原交接和货物位置，不接受手填文件ID替代原文件；文件选入不等于实际复磅或接收确认。客户不取得企业交接文件入口。

| 方法 | 语义 |
| --- | --- |
| list | 按原对象与选择范围返回当前可读 active 文件；完整复权后返回 rows/total/offset/limit，客户票据须仍有本人的已释放原账簿。 |
| createUpload | 绑定已经存在的原对象和原幂等键，返回公共上传会话。 |
| readUpload / readUploadKey | 通过公共 observeUpload 纯观察原会话或原键；缺键返回空，不创建、不续签 PUT。 |
| completeUpload | 原公共服务读取字节并一次冻结，返回 active proof；客户端 checksum 只是断言。 |
| inspect | 返回当前获权 fileId、版本、摘要与文件信息，无存储键或对象地址。 |
| download | 再次复核当前对象/文件/授权，公共成功审计后才返回 HTTPS 短时引用。签发不证明下载完成。 |

财务的 businessId 为 `enterpriseId/id`；其余场景为原对象 ID。字符串只定位，不能授权。创建门户媒体须先保存空媒体稿取得 contentId，再上传并按完成回显修订。仅允许已核公共格式，门户呈现限 JPEG/PNG/GIF/WebP、MP4/WebM、PDF，不接受 HTML/SVG/脚本或任意 URL。

## 受控媒体与未验传输边界

门户文件必须每次请求重核当前发布/受众/完整 proof，经公共受控读取与成功审计后释放字节，响应 private/no-store，不重定向对象地址，也不复用旧请求事务。通用 downloadUrl 无法保证撤回后立即失效，所以 portal_content 的通用下载拒绝。[媒体装配](media.ts) 已为当前 client 登记 `PortalAttachmentDelivery.referenceIn`，沿[媒体 HTTP](media-http.ts)和原 Nest/Guard 读取当前发布版本的准确媒体。公共 `FileContentReader` 核对冻结摘要，在读取前后及成功审计后独立复权；匿名主体尚未装配，仍保持 unavailable。

媒体路径的 `revision` 复用原 `PortalReference` 非负版本合同，零版本仍定位原内容；HTTP 仅转换数字串，不把空值或布尔值转成零。版本通过校验不代表可读，原传输仍核准确当前发布版本、客户受众和文件证明。

原文件宿主另提供 `attachments.publicMedia`，使用同一个门户服务和 `currentMediaIn` 核匿名发布及原文件绑定，公开服务端出口为 `@rental-os/multimodal-core/portal-public-media`。来源的 `readProofIn` 返回完整原证明，`resolvePublishedIn` 只给原文件ID与原文件版本；都要求调用方已核真实站点、tenant、Core准入和数据版本，并提供无 actor 的原仓储／Native。来源不建立匿名身份，不读取配置或文件字节；公共门户 SDK 上下文转换、Guard、限流、原 `FileContentReader` 配置／成功审计及受控流尚须正式宿主接线，不能将来源出口当作匿名媒体 HTTP 已开放。

票据实际下载完成收据尚无真实生产者。`file.download-url.issue` 只证明签发，不证明完成交付；InvoiceSources.downloadReceipt 继续缺省，不能以客户端声明、HEAD 或签发时间补造完成事实。

正式宿主HTTP、商户草稿/详情、门户稿件媒体字段、公共浏览器上传及当前 client 媒体字节入口已装配；账票/结单页面、客户字段槽、匿名媒体和实际下载完成仍须逐链接入。当前媒体实现的源码检查与内存冒烟不代替真实 HTTP、对象存储和浏览器验收。

必要源码检查复用 `scripts/check-selected-prisma-types.cjs`，入口为原 platform-host、nest、两个实际宿主和标准包；短 stdin 冒烟核同 Native 版本持有、准确对象、原号观察、客户受众及审核/发布权限。源码、类型和内存冒烟不代替真实 SQL 锁、HTTP、存储或实页验收。

## 纸签回单参加者

[createDeliveryAttachmentParticipants](delivery.ts)沿原公共文件应用登记delivery_receipt，只允许JPEG/PNG/PDF；target为scene、原delivery.id及recordedEnterpriseId，businessId为recordedEnterpriseId/deliveryId，不把合同销售企业当作实际录入企业。宿主提供原ExceptionsWorkflow、nativeIn和contextIn，后者返回保留同一store/access/principal的附件与签收窄视图。不能由客户端、整个企业或不同人员代拼权限；根装配及普通HTTP/UI另由宿主和运输域接入。

普通上传/完成沿原待签批次或本人争议代录与exceptions:manage，观察原会话保留原上传人。已引用原件的读取按原签收读权、实际企业成员、当前客户或本批真实上游委托复权；同事不能凭企业读权读取未被该批引用的他人文件，客户不能上传企业代录原件。资料读取不替代异体核验。

deliveryDocuments.readIn只取proxy的明确receiptFileId，不从signatureEvidence推断文件。新代录须原录入人且只能引用本人上传或本批已有原件；既存代录须与当前原批次相符。读取通过inspectAttachmentIn核active文件、当前ACL和准确复合绑定，并调用公共holdActiveFileVersionIn持有至原Native提交；返回原id/name/mime/size/version/SHA256，不签发URL或更改签收状态。旧记录缺引用返回unavailable，已核原件还须与原verification.document完全相符。

场景工厂的delivery依赖未提供时，不登记该场景或补成功来源。[正式附件宿主](../attachment-platform.ts)已接原ExceptionsWorkflow、nativeIn/contextIn和原公共文件hold；根服务保留同一deliveryDocuments实例。运输域的新代理明确保存receiptFileId，旧历史可缺；未保存的新代理按本次readIn参数核文件，不以旧delivery.proxy的引用代替。普通录入/核验UI、官网原件入口及资产/清单由原作者接线；源码接点已存在，实际HTTP、文件存储、页面与SQL锁仍未验。
