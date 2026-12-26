# 多式联运官网接点

[运输准入](src/access.ts)与[页面动作](src/transport/index.ts)共用声明，读取、提交和原操作回查仍由客户会话与各业务端口逐次核验。拆分份额、周期模板、按原合同复制需求使用同一套准入。新建草稿先核本人需求读权，复制只生成待核草稿。

货主从原需求核对时窗和询价对象，选择线路后按设备时区逐段填写发到时间。单主承运按全程范围办理，多直接合同逐段办理。[报价核对](src/transport/project-inquiry.ts)展示该次本人报价的版本、服务份额、签署要求、付款节点和完成条件。确认只作用于该报价。断线后从原操作读取结果，再查看原合同的生效、签署及履行状态。

这是独立多式联运货主网站，不改名或复用 Rental 的业务网站。[正式客户端装配](src/application.tsx)已组合[运输客户贡献](src/transport/index.ts)，提供本人需求草稿、提交／撤回、报价接受、签署凭证和服务回执入口。[浏览器入口](src/browser.tsx)使用公共客户会话，已接入同一Core的当前本人读取和原结果权威；源码接线不代表实际宿主和业务全链已验收。

`createMultimodalWebsite` 必须得到真实 `ClientSessionPort`、`ClientAccessPort`、原操作定位存储和本 Core 的 client 业务贡献，再通过原 `createClientRuntime`／`createClientView`／`CustomerWebsite` 工作。它不创建登录、token 存储、QueryClient 或业务规则，不提供恒真／模拟身份适配。

[官网路由登记](src/route-registration.ts)在这一个装配处将原业务短名映射为公共Runtime要求的`multimodal.*`。页面目标、扫码和动作引用使用同一有限映射，业务端口及持久原号保留原定位；待核操作逐条交所属业务的当前原收据准入，重新登录后仍只查原号。未获权、无本页原定位或损坏引用不提供恢复权限。

`createMultimodalCustomerContribution`消费`@rental-os/multimodal-core/client-orders`及`/client-bookings`正式出口，组合[班期申请贡献](src/transport/bookings.ts)，HTTP由宿主按当前会话及Core范围提供。客户动作和后台共用原订单、预订服务；失应答沿公共ClientOperations保留原键，只读取客户专用原收据。公开班期入口携准确班期ID和版本，申请、企业可供量提议、客户接受与外部确认分别记录。周期及多行需求等余项仍按原业务范围继续实现。

[财务贡献](src/finance/README.md)经`/client-customer`、`/client-settlements`、`/client-benefits`和`/client-invoices`正式出口装配。从本人订单进入费用、账单、原款项、转账凭证、退款草稿、优惠积分及开票申请；所有页面、动作与原收据分别进入同一ClientAccessPort。[共用业务端口](src/client-business.ts)不创建第二会话。公共文件能力由宿主传入`invoiceFiles`；缺失时原票资料可按权限读取，下载动作不提供，不把请求成功当文件下载完成。

[本人附件](src/attachments/README.md)已在原 CustomerWebsite 可选字段槽接入合作申请/补件，并在原票页面核对、打开当前本人已匹配文件。浏览器复用同一客户会话、正式附件 HTTP 和公共文件传输，选入材料只填原草稿，原上传失应答只读同一 key/session。票据读取使用原服务投影的有限文件来源，不产生下载完成收据；原 `invoiceFiles` 完成能力仍单独核实。唯一官网装配将原短业务路由映射成 `multimodal.*`，原业务动作、操作号和存储保持同一来源。

浏览器消费同版`@rental-os/platform-client-auth-web`的`createBrowserClientSession`，使用原`/api/platform/client-auth`登录、刷新、改密及撤销。身份和待核原操作按客户受众与站点隔离，未建第二套token存储。[准入](src/access.ts)在请求前后调用原Core本人读取；新草稿也先核当前需求入口，原结果只查原操作号。它不把页面准入当作业务批准，实际金额、数量、客户成员、报价与履约状态仍由原服务决定。

[项目运踪](src/transport/tracking.ts)从已有成交合同的运输项目进入。普通客户受控接口 `GET /my/transport/projects/:id/progress` 按原项目合同分组并逐合同核当前读权。每页展示至多五份合同及各自近期运单、原定位或站点记录；可从同一页面进入原合同和完整运踪。项目更新后从项目页重新开始翻页。老单主承运项目继续沿其原合同查看记录。

连接[选装货主任务 API](../multimodal-api/README.md#货主任务选装数据)时，受信宿主可在官网构建配置设 `MULTIMODAL_WEB_TRANSPORT_TASKS=1`，在本人运输合同详情启用[查运助手](src/transport/task-panel.tsx)。它沿同一个签名客户请求和原操作定位，刷新、断线或同一人重新登录后按原号核对。结果显示查询当时的运输段、运单与原轨迹，货主可从结果进一步查该运单或该集装箱。轨迹以原装箱、运单承载和站点记录为准，未登记位置时显示无记录。当前合同修订用于新查询，原结果不重新执行。默认官网不挂载该选装入口，普通进度和轨迹仍可用。

构建前由受信宿主显式设置`MULTIMODAL_WEB_TENANT_CODE`，例如专用本地测试租户`demo`；站点不从URL选择租户。已有锁定依赖与同版Core正式产物后，运行本包`build`生成站点；`dev`仅监听`127.0.0.1:5189`，可由进程环境`API_PROXY_TARGET`接同一已授权API。配置不读`.env`，不启动API、迁移或分配权限。原公共外壳承担登录、改密、主题、加载与确认，未添加私有样式。

与组合后台一起开发时，由[同仓开发入口](../../scripts/dev-workspace.cjs)准备共同源码根并启动同一个 API。官网使用 `npm run dev -w @rental-os/multimodal-web -- --mode monorepo`，继承该入口的 `ZELO_SOURCE_DEVELOPMENT`、`CORE_DEPLOYMENT_LOCK`、`API_PORT` 和 `API_PROXY_TARGET`。该模式读取同一工作区的公共登录、客户外壳及页面源码；编译合同仍由原入口统一重建。工作区、部署锁或 API 地址不一致时拒绝启动，不另开一套 API。

同版[独立API](../multimodal-api/README.md)及显式选装本Core的[组合宿主](../crm-api/README.md)都登记正式客户Guard。需要原公共账号、租户Core授权、成员分配和业务绑定；进入已成交企业业务还须本Core客户成员关系。地址簿及本人账户经正式client-profile出口接入同一CustomerWebsite/Session/Access，原账户修改能力未接时不开放编辑。官网公共内容、完整履约、消息发布及Agent继续按原模块接入；已有客户端装配仍待实际宿主核验，不能当作整官网完成。

[原优惠与取消返还](src/finance/benefit-returns.ts)通过正式 `client-benefit-returns` 出口读取原占用及已保存返还，页面和准入共用原客户服务。原合同只给最小占用定位，URL 不授读取权；当次券恢复与当前可用性、退费基数与资金退款分别展示，没有新增写动作。

本人订单详情通过正式 `client-customer` 的 `customerOrderItems`，从同次已获权订单投影进入本单费用、付款、账单和开票申请。企业、客户与业务号均来自原订单；目标页继续使用各自原客户权限和服务。账务中心也可回到原合同与履约详情。

运输订单通过[本人运输进度](src/transport/order-progress.tsx)读取原合同已确认的运输段和可见运单。计划更新后，旧运单仍显示其绑定的原计划段；装载、发运和到达时间与最终签收分开。订单、货物轨迹和履约数量页均可打开[原交付批次](src/transport/delivery-progress.ts)，签收继续沿原客户权限与操作号办理。独立服务保留原服务完成回执及确认入口。轨迹消费正式 `@rental-os/multimodal-core/client-tracking`，服务端按原装拆及运单保管区间投影来源记录，不向客户开放原企业定位凭证；外部GPS仍为未连接。

客服建议详情从原本人已获权工单的企业、客户和建议号导航到建议奖励页；[页面](src/application.tsx)与[准入](src/access.ts)消费同一个正式 `client-benefits` 目的地。奖励页仍重新核本人范围，建议采纳不代表积分或券已发放，导航不新增发奖动作。

纸签核验页在正式附件能力已装配时提供[查看原件](src/transport/receipt-file.ts)入口。文件定位只取本次已获权预览的明确原文件、交付批次及实际录入企业；目标页再次核当前本人及原文件权限，客户仅查看或下载，不开放代录上传。旧历史缺明确原件时显示不可用；文件证明可用不代表用户已阅或已确认签收，最终实收仍须走原异体核验动作。

[本人消息原业务](src/messages/origins.ts)沿正式客户读口进入需求、报价、原订单、班期/铁路申请及签收异常；父订单和本单财务定位均来自已核权的原对象，缺来源不猜关联。[账单逐行入口](src/messages/statement-orders.tsx)在点击时重读原账单版本和对应费用，再核同一本人订单；原服务回执、订单与[投诉工单](src/messages/support-links.tsx)可往返原业务。投诉提交或失应答核回后只从原收据找到原工单，签收、费用异议、退款和赔偿各自仍由原业务办理。

消息首次打开沿原已读动作保存，未读总数来自当前本人服务端列表；[批量管理](src/messages/inbox-batch.ts)只处理当前页明确选择的接收记录，保存前核原修订，失应答核同一原号。上述贡献均由原CustomerWebsite和准入装配，不创建另一份消息状态、计数或操作账。实际浏览器、HTTP和租户权限仍须原宿主核验。


[付款项原结果](src/messages/payment-statements.tsx)在原付款明细页提供逐子项的原账单、原收款和核销记录入口。定位取当前本人付款子项及各自销售企业、客户与原合同；点击前复读同一付款及原目标。没有正式原款项号或到账记录时保留待核，不把付款确认当核销成功；目标仍由原客户账务服务决定当前可读范围，不在页面改金额或重做付款。

[账单逐行付款](src/messages/statement-payments.tsx)从当前待确认或已确认账单的准确费用进入原付款准备，保存原账单号；原服务提交及确认时再核买卖双方、有效状态、该行金额、费用余额和其他待付占额。保存后的同号结果可打开原付款方案，结果未知时只查原号。重新打开账单可按费用查看原付款、到账款项及核销，历史仅关联费用的付款继续明确显示关联范围。

[账单原票据](src/messages/statement-invoices.tsx)按当前原费用行读取已存在开票申请和实际匹配原票；没有申请的独立原票也沿本企业活动匹配查回对应账单。点击时重读账单和匹配版本，同申请或同文档不能代替费用匹配；旧响应缺匹配时仅保留可核的原合同入口。[开票进度](src/messages/invoice-submission-result.tsx)接入原官网补充槽，提交后按同一操作收据打开这次申请，申请和原票详情可回原合同及已证明的账单。原文件及其他页面补充槽继续由同一宿主提供，读取仍核当前本人范围。

[签收异常与原投诉](src/messages/support-links.tsx)从本人签收或异常详情核对原合同，再进入原单投诉。投诉详情可返回同一合同的签收与异常办理页；运输或财务范围不可读时仅保留其他已获权入口，不推定具体签收、赔偿或退款结果。

账单费用可进入[开票准备](src/messages/statement-invoice-preparation.ts)，原开票额度由票据服务核定，准备页也可返回包含该费用的原账单。[人工转账](src/messages/customer-transfer-progress.tsx)按本合同已核实的收款账户打开凭证表单，提交后按原操作号回查待核款项。账单沿原款项查看[退款草稿及申请](src/messages/statement-refunds.tsx)，保存草稿后按同一操作收据核对原款项、草稿号及版本，再进入原申请准备页；结果未知只读原号，草稿变化须重新核对。申请提交后可核对[本笔退款结果](src/messages/refund-progress.tsx)和实际结果时间。凭证登记、申请进度和资金核实分别展示。

[蓝红票回链](src/messages/invoice-colour-links.tsx)核对原分配、费用、合同及票面行，打开前重读当前本人权限和匹配版本。历史来源缺失时明确待核，原票文件、合同及账单入口由同一官网装配提供。


显式开启查运任务后，[原项目运踪页](../../packages/multimodal-core/src/orders/customer-transport/project-progress-client.ts)也挂载[查运助手](src/transport/task-panel.tsx)。同一项目每页最多五份合同，执行读取原项目及合同事实，已保存结果标明查询时间。合同和项目分页共用原客户操作存储，按既有路由、项目及页偏移隔离原请求号；失应答、刷新或同一货主换会话时仅核对原准备、创建及结果，不因无可见回执重发。后续修订可查看仍获权的原快照；撤销合同或原运踪承载关系后拒绝正文。计划时间、原事件与实际签收继续分开。

项目页的可选说明助手提供概况、原货物余额、合同金额及计划四个章节，入口依据来自该页实际加载的本人项目修订。每个章节/页码的原操作保存在同一客户 OperationStore；恢复只读取原请求、任务及成果，不重新查询或隐式换号。原结果明确终止后才可再查当前项目。后端须显式发布 T04；未发布时普通项目及合同入口继续可用。

普通货主办理从原订单、班期、项目和异常入口继续：[订单与原结果](src/transport/customer-order-flow.ts)、[签收与售后](src/transport/customer-aftercare.ts)及[逐货物实收输入](src/transport/delivery-actual-field.tsx)共用原本人权限和操作记录。合同待生效、班期待确认、方案已同意及实际履约分别展示；补正或失应答后按原操作号查回。
