# 多式联运官网接点

这是独立多式联运货主网站，不改名或复用 Rental 的业务网站。[正式客户端装配](src/application.tsx)已组合[运输客户贡献](src/transport/index.ts)，提供本人需求草稿、提交／撤回、报价接受、签署凭证和服务回执入口。[浏览器入口](src/browser.tsx)使用公共客户会话，已接入同一Core的当前本人读取和原结果权威；源码接线不代表实际宿主和业务全链已验收。

`createMultimodalWebsite` 必须得到真实 `ClientSessionPort`、`ClientAccessPort`、原操作定位存储和本 Core 的 client 业务贡献，再通过原 `createClientRuntime`／`createClientView`／`CustomerWebsite` 工作。它不创建登录、token 存储、QueryClient 或业务规则，不提供恒真／模拟身份适配。

`createMultimodalCustomerContribution`消费`@rental-os/multimodal-core/client-orders`及`/client-bookings`正式出口，组合[班期申请贡献](src/transport/bookings.ts)，HTTP由宿主按当前会话及Core范围提供。客户动作和后台共用原订单、预订服务；失应答沿公共ClientOperations保留原键，只读取客户专用原收据。公开班期入口携准确班期ID和版本，申请、企业可供量提议、客户接受与外部确认分别记录。周期及多行需求等余项仍按原业务范围继续实现。

[财务贡献](src/finance/README.md)经`/client-customer`、`/client-settlements`、`/client-benefits`和`/client-invoices`正式出口装配。从本人订单进入费用、账单、原款项、转账凭证、退款草稿、优惠积分及开票申请；所有页面、动作与原收据分别进入同一ClientAccessPort。[共用业务端口](src/client-business.ts)不创建第二会话。公共文件能力由宿主传入`invoiceFiles`；缺失时原票资料可按权限读取，下载动作不提供，不把请求成功当文件下载完成。

浏览器消费同版`@rental-os/platform-client-auth-web`的`createBrowserClientSession`，使用原`/api/platform/client-auth`登录、刷新、改密及撤销。身份和待核原操作按客户受众与站点隔离，未建第二套token存储。[准入](src/access.ts)在请求前后调用原Core本人读取；新草稿也先核当前需求入口，原结果只查原操作号。它不把页面准入当作业务批准，实际金额、数量、客户成员、报价与履约状态仍由原服务决定。

构建前由受信宿主显式设置`MULTIMODAL_WEB_TENANT_CODE`，例如专用本地测试租户`demo`；站点不从URL选择租户。已有锁定依赖与同版Core正式产物后，运行本包`build`生成站点；`dev`仅监听`127.0.0.1:5189`，可由进程环境`API_PROXY_TARGET`接同一已授权API。配置不读`.env`，不启动API、迁移或分配权限。原公共外壳承担登录、改密、主题、加载与确认，未添加私有样式。

需要与组合后台使用同一源码工作区时，沿[同仓准备入口](../../scripts/dev-workspace.cjs)产出同根工作区记录和真实开发锁，再以 `--mode monorepo` 启动官网。由宿主显式传入 `ZELO_SOURCE_DEVELOPMENT=1`、同一 `CORE_DEPLOYMENT_LOCK`、`API_PORT` 和指向该端口的回环 `API_PROXY_TARGET`，以及现用租户配置。官网只配置页面源码解析和代理；锁不一致、未选多式联运或工作区版本不一致时拒绝启动。

同版[独立API](../multimodal-api/README.md)及显式选装本Core的[组合宿主](../crm-api/README.md)都登记正式客户Guard。需要原公共账号、租户Core授权、成员分配和业务绑定；进入已成交企业业务还须本Core客户成员关系。地址簿及本人账户经正式client-profile出口接入同一CustomerWebsite/Session/Access，原账户修改能力未接时不开放编辑。官网公共内容、完整履约、消息发布及Agent继续按原模块接入；已有客户端装配仍待实际宿主核验，不能当作整官网完成。

本人订单详情提供货物轨迹入口，消费正式 `@rental-os/multimodal-core/client-tracking`。服务端按原装拆及运单保管区间投影来源记录，不向客户开放原企业定位凭证；外部GPS仍为未连接。
