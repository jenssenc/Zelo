# 多式联运官网内容贡献

[index.ts](index.ts) 导出 [public.tsx](public.tsx) 的 `MultimodalPublicPortal` 与 [client.ts](client.ts) 的 `portalClientRoutes`。公共内容区域接已有网站 Shell、路由、主题和只读公共 HTTP；本人操作加入原 `CustomerWebsite` 的正式 client contribution，由原会话、准入、未保存保护和原操作存储处理。

正式依赖为 `@rental-os/multimodal-core/portal-contracts` 及 `@rental-os/multimodal-core/client-portal`。站点绑定、公共 QR、受控文件流及版本下载的业务边界见 [Core 模块导读](../../../../packages/multimodal-core/src/portal/README.md)。页面只消费同源发布投影和原公共样式。

[urls.ts](urls.ts) 的 `createPortalPublicUrls({siteOrigin, basePath, corePath})` 编解码宿主固定挂载内的八个原栏目。例如固定 `basePath=/portal` 时，列表为 `/portal/news`，原版本为 `/portal/news/<id>/versions/<revision>`；列表筛选只接原有限字段，客户 hash、身份参数、重复参数、外源和路径逃逸均拒绝。`read` 对未登记或损坏地址返回 `undefined`，宿主显示真实不可用状态，不回退到另一站点。原版本为零仍可分享；详情按响应核版本，不把最新正文当作所分享原版本。

[http.ts](http.ts) 的 `createPortalPublicHttp` 只消费已登记的[七个公开 JSON GET](../../../../packages/multimodal-core/src/portal/http.ts) 和公共 `ApiResult` 信封。`corePath` 是宿主登记的 `/api/cores/multimodal` 等固定本源根；`assertCurrent` 核原站点绑定与挂载寿命。请求不带会话、Cookie 或 Bearer，采用 `credentials:omit`、`same-origin`、`no-store`、`redirect:error`、原取消信号，不自动重试。失败、撤回和返回页面继续由原组件重新读取。`readTarget` 核准确 id/revision，只返回原目标投影，不能把其 URL 直接用作备用导航；媒体不进入 JSON 读取器。

[host.ts](host.ts) 的 `createPortalPublicHost` 将这些端口交原 `MultimodalPublicPortal`，导航只把已生成路径交宿主。客户目的地转换只接受原合作、评论、订阅、兴趣、需求及班期入口，在原唯一官网实际登记的 `multimodal.*` 集合中查找；缺项拒绝，原参数与版本保持，登录、准入及后续业务仍交原客户区。二维码必须注入真实 `renderQr`，只编码本源原版本／目标入口，无占位二维码。

[双区装配](dual-zone.tsx) 用已锁定的 `QRCodeCanvas` 在本机编码该地址，二维码与复制按钮共用原发布版本 URL。[货主工作台](shipper-workspace.tsx) 复用 Core 的 `PORTAL_CLIENT_ROUTES`，合作申请、评论、举报和资讯偏好各沿其原路由办理，详情返回所属列表。服务需求携带原企业和发布版本，评论及回复按打开正文时的版本复核。合作机会按原材料清单填写，补件和任务更新沿本人申请的修订办理。明确拒绝可以核对后修改，响应不确定时只读原操作。

[资讯与合作表单](portal-fields.tsx) 从本次本人授权页读取原兴趣、方案和交付依据。新闻订阅须主动选定范围，指定分类按编号提交，分类目录不可读时仅沿原端口停用已启用的订阅。兴趣排序和新闻订阅分别保存。

[公开目录](directory-pages.tsx) 从企业详情进入该企业的服务和班期。[班期检索](schedule-search.tsx) 按原标题或班号、本页已发布节点和出发窗口查询。节点名称不能替代编号。设备时间转换为 UTC，公布运力与实时余量分开，申请保留班次原号及版本。业务通知设置只作用于本人业务事件，单班次动态订阅尚无正式入口。下载和外部服务要核对同一发布版本的正文类型与正式目标，再由访客选择是否继续。

[物流查询](tracking-page.tsx) 按现有匿名接口用合同内部单号或运单号及收货手机后四位读取脱敏摘要。首页只在该次页面切换时传入查询条件，浏览器地址与分享链接不携带核验信息。更换条件立即清除旧结果并取消尚未结束的读取。查无匹配、限流和服务不可用分开展示。

宿主还须接公开干净路径的首次解析、push/pop 导航、卸载及站点变更寿命；不能用会随客户会话清 hash 的 `bindClientBrowser` 顶替。原 `PortalPublicRoute` 的 `target` 路径为 `/portal/download|external_link/<id>/versions/<revision>/target`，必须由宿主登记并在每次进入／返回时用同一公开 HTTP 复核后沿受控目标映射处理；本目录不另建目标页或 Router。`media` 路径准确指向原公开媒体端点，只由宿主匿名 Guard、只读事务及受控文件流返回，禁止公开 `internalFilePath`。站点租户绑定、公开限流与真实媒体流仍需根装配。

原详情 GET 将分享 revision 传给服务端，服务端和页面都核当前仍可读的准确发布版本；旧链接不扩大历史可见性。target/media 与 `PortalReference` 使用同一非负版本合同，零版本仍指原对象，不换号或外链回退。以上源码接点不代表公开宿主、真实 HTTP、媒体、二维码或浏览器已验收。

报价发生修订时，货主从原需求返回最新可见的份额列表。议价理由、期望价格和条件预览合成一条原诉求，逐合同接受时分别勾选本版的各组条款，切换到另一版本清空勾选。前端不会据此代签、支付或另行议定价格。

## 站点品牌与开户

[渠道外壳](channel.tsx) 首次进入和窗口重新可见时读取本站公开配置。顶栏、登录页、货主中心与页脚共用租户品牌。租户未设置名称、标志或浏览器图标时，逐项使用官网已发布的备用值。图片加载失败时尝试备用标志，再回退到文字标识。租户上传图片须由同源的当前租户公开资源接口提供，官网备用图片及栏目照片使用 `/branding/` 下预先发布的 PNG、JPG 或 WebP。站点不匹配或配置不可用时使用 Zelo 默认值。

后台「系统设置 → 客户端渠道管理」可配置网页标题、简介、搜索关键词、首页各栏目及图片、登录页、联系方式与备案。网站标题保留默认值时跟随品牌名。首页主图、助手配图、页尾和登录背景缺失时使用内置照片。公开电话与邮箱可直接拨号或写信，未配置时隐藏。

主按钮优先采用官网发布色，其次沿用租户品牌色，均为空时使用黑白。链接按明暗背景调整对比度。浅色正文纯白底、纯黑字，深色正文纯黑底、纯白字。菜单、辅助文字及分隔线只用 RGB 三通道相等的灰阶。草稿和管理账号的个人主题不影响官网。

内置通道照片来自 Unsplash 的[港口](https://images.unsplash.com/photo-1578575437130-527eed3abbec)、[铁路](https://images.unsplash.com/photo-1474487548417-781cb71495f3)和[机场](https://images.unsplash.com/photo-1542296332-2e4473faf563)。

首页、栏目页和登录页使用本地 WebP 照片，来源为 [集装箱码头](https://unsplash.com/photos/cargo-ship-loaded-with-colorful-containers-at-a-busy-port-4ZornyPnGlA)、[铁路与田野](https://unsplash.com/photos/an-aerial-view-of-a-train-on-the-tracks-cMGuoMtCdw8)、[货运列车](https://unsplash.com/photos/a-freight-train-travels-through-a-dry-rural-landscape-q2QWsSe26mA)、[公路运输](https://unsplash.com/photos/trucks-drive-on-a-highway-at-sunset-qms-kprAgJM)、[海上货轮](https://unsplash.com/photos/an-aerial-view-of-a-cargo-ship-in-the-ocean-0A7YwYhZhWw)。使用与分发遵循 [Unsplash 许可](https://unsplash.com/license)。

[申请开户](register-page.tsx) 先选货主或物流企业，货主再选企业或个人。登录客户和站点申请人各沿原身份读取自己的申请。资料校验定位到字段，提交前可预览和返回修改。原接点没有开户草稿保存，预览仅在本页保留。重复递件返回 existing 时切回原提交编号，补件沿原申请号和修订。补件命中另一份在办申请时保留当前表单，提示查阅本人申请，不能合并两份资料。提交前保存本次操作号，结果未知时保留查询入口并锁定重提，重新进入后仍从同一申请人分区读取。身份未核实或服务未开放时只显示材料说明，不能查询他人申请或创建本地成功记录。

[登录页](login-page.tsx) 使用原客户密码会话及改密动作。短信登录和找回密码显示底座身份接点待接通，账号问题可联系本站客服。[现场签收](quick-sign-page.tsx) 引导货主登录原客户中心，从本人原交付批次核对数量、办理签收和读取回执。短信身份核验及免登录签收仍待正式宿主接入。

[货主工作台](../profile/index.ts) 只展示登录会话的当前主体。返回工作台时丢弃旧单据参数，货主身份和岗位权限回原客户关系核对。

[货主助手](assistant-guide.tsx) 只在客户主动选择后打开[原业务列表和明细](assistant-records.tsx)，可按身份、需求、报价、合同、订舱、交付异常、账票、合作或工单分项办理。筛选仅对本页有效，翻页沿原列表定位。明细记录读取时间，链接沿原记录进入已登记的页面，写入仍由原页确认。摘要沿原登记路由和会话复权，切换范围或离开即失效。货主工作台可在合同列表直接展开[原查运任务面板](../transport/task-panel.tsx)，先经本人详情复核合同和修订，再与详情共用同一个任务及结果。全新查询在保存操作号前核对任务回查服务是否可用。中断的查询只按原号核对。查运使用结构化任务，不提供自由模型对话。

[工作台待核操作](pending-operations.tsx) 在本人点击后读取同一客户端原操作存储，逐项通过原收据权限后显示动作与操作号。换身份、范围或离页会丢弃旧结果。业务拒绝、结果未知、无权读取分别处理，不能根据本机无记录判断业务未执行。整单与逐行对账、同一工单的补充回复、关闭和重开在登记原号前检查同一对象尚未核清的决定。最终状态、并发和去重仍由各原服务保证。

[服务评价](../messages/service-evaluation.tsx) 从已签收且有实收的运输批次或已确认的独立服务回执进入。[本人评价记录](../client-business.ts) 按该次交付显示历史和空状态，可回到原批次、回执或合同复核。评分逐项选择，至少一项适用，提交结果沿原操作号读取。评价、投诉结案与退款、奖励分别核实。

[报价对照](shipper-views.tsx) 使用[原正式报价列表](../transport/project-inquiry.ts)同次返回的需求份额、服务范围、数量和销售价税。份额序号、勾选和并排对照只在本页生效，计量测算与参考估价分别标明。每份报价单独核对签署和付款条件。[议价](../quote-negotiation.ts) 以同一原报价修订核对有效期。设备时间只用于临近提交时拦截已到期版本，实际成交和议价仍由服务端逐次判定，原答复与收据可继续读取。

[对话发货](shipping-assistant.tsx) 在本次新建页内按明确字段整理单项货物，可补充品类、总重、体积、运输限制、特殊要求与设备时区的提送货时窗。用户确认后只填空白地区、时窗和未编辑的货物行。多项、估算数量和含义不明的箱数须手填。对话不写浏览器存储、不发给外部模型，不替用户判断危险品、温控、超限或提交需求。
