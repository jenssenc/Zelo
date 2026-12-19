# 箱货与来源轨迹

原记录列表按本企业权限先筛状态和来源再计数分页。轨迹的定位对象为集装箱、运输资源或趟次。发生时间按 UTC 比较，包含开始时刻、不含结束时刻；不以接收时间代替。

[入口](index.ts) → [应用服务](service.ts) → [唯一箱与授权](registry.ts)、[装拆与换封](packing.ts)、[运单参加者](loading.ts)及[轨迹登记及投影](tracking.ts) → [原SQL事务仓储](postgres.ts)。普通后台贡献在 [containersPages](../../../admin/handovers/containers/index.tsx)，客户HTTP适配在 [client.ts](client.ts)，网站贡献在 [transportTrackingClientRoutes](../../../../../apps/multimodal-web/src/transport/tracking.ts)。

## 中心接点

- `MultimodalContainersService(execution, dependencies, clock?)` 沿原执行器、租户写锁、提交前复权与原权限。`ContainersStore` 在原 `HandoversStore` 上增加 `containers: ContainersRepository`；access沿原 `HandoversAccess`。执行请求只扩展既有 `handovers:read/manage` 和客户只读 `orders:self`，不另建权限或事务。
- `PostgresContainersRepository(tx, tenantId, writable, { enterprise, audit })` 使用同一个原SQL事务。唯一箱身份和提供方事件有原子唯一约束；版本CAS写当前索引并追加不可变版本。`version(kind,id,revision)` 不以当前版替代历史。
- 正式结构见 [018-containers.sql](../../../migrations/001-postgres-baseline.sql)，模块 schema.sql 仅保留原来源草稿，不由加载器读取。新增两张业务表，唯一 `multimodal_operations` 增加 `container_result`；企业收据仍须同时有 `enterprise_id/result`。不能让迁移加载器读取本草稿，也不能覆盖父 [016-handovers.sql](../../../migrations/001-postgres-baseline.sql)。此说明不表示迁移已执行。
- 根操作读取在原企业schema前分派 `container_result`，使用 `decodeContainerReceipt`、闭合 `ContainerReceiptSchema/ContainerReceiptLookup`，并调用 `assertReceipt` 当前复权。其他模块占用同一个operationId时仓储返回 `other`，写入口返回 `operation_conflict`，不会重新插入。
- [HTTP](http.ts) 导出 `MULTIMODAL_CONTAINERS_HTTP/createContainersHttpHandlers` 共18个显式路由。所有写均operator及原企业成员岗位；监管身份显式拒企业写。客户 `/my/transport/tracking` 仅 `client/orders:self`，通过依赖 `orders.assertReadIn(context,{kind:'order',value:order},'customer')` 核本人及原客户关系。不开放原始企业轨迹凭证或全领域收据。
- `dependencies.events.appendIn(context,event)` 沿原消息参加者。六类事件使用准确已存版本 `updatedAt`；`event.record` 精确匹配收据第一对象。定位更正收据同时含新点与旧点新修订，事件只指新点。绑定事件带原orderId，其余为null；保留tenantId、enterpriseId和actorEnterpriseId，不伪造requesterUserId。
- MM07全部load在原移动前接 `assertLoadIn(context,waybill,occurredAt)`；depart在任何phaseIn前接 `assertDepartIn(context,trip)`。中心以同一store/access补齐containers及handovers。漏箱号、非同趟整箱、多票后取消导致未装齐均拒绝；真实散货仍可沿原检查通过。缺参加者不放行。
- 客户独立导出 `createTransportTrackingClientPort(http)`，复用原 `OrdersClientRequest` 和客户请求寿命。中心注册 `transportTrackingClientRoutes(port)` 并从原订单页传 `orderId`，不建token、HTTP客户端或QueryClient。

## 数量、来源及范围

箱只登记物理身份、能力、授权和装拆关系，货物仍只在MM06原位置/移动/冻结账。装箱绑定完整、未预留或冻结的位置；部分装箱先做原拆分。真实净重和体积校容量，缺失不当零。装载后的后继位置按原逐行移动追溯，同货物行分在不同箱也不相互吞并。混合重组无法证明原量时明确拒绝，不能把原位置归零当作箱已空。

项目散货装载保留原执行范围中的接受委托，逐项核同项目、合同、企业、计划、批次、运输段及逆向执行引用；本方受托预留不能被改作自营预留。项目存在原在箱货物或运单申报箱货时仍拒绝，须先接通真实项目箱货关系。

一箱多票逐份核同趟完整预留，发运前再核全箱已装入该趟。箱容量和TEU不同于货物吨数；MM07现有 `amount('teu')` 仍明确拒绝，TEU共享容量去重接点尚待实施，不以本参加者声称整组容量已接通。

轨迹保持原提供方、原事件号、准确目标版本、实际采集、接收、坐标系、质量和更正链。箱按实际装拆半开区间，资源/趟次按原实装移动与完整移出/反向更正的保管区间投影；只到达不结束保管。晚到点按occurredAt投影，解绑后复用不开放后续客户位置。原始依据默认不下发客户，只有手工或文档来源时保持 `not_connected`，不补造连续GPS。

## 当前验证与未完边界

采用现有TypeScript和公共合同/结构转换器做必要内存检查，不创建测试框架或验证文件。类型检查涵盖本子目录、后台贡献及客户贡献，0诊断；本切片20份定向声明已在内存生成，服务端最终源图生成171份声明、0诊断。18路由、51处schema可沿公共OpenAPI转换；正式001～017加本草稿可解析75表。声明诊断若把整个公共后台源码包含进来，会报告公共locale和WorkspaceHeader两个不可命名导出，中心标准包需按实际正式出口核验；不修改公共组件迁就模块。

定向内存逻辑核对覆盖两订单同箱同趟的装载与发运成功路径、漏箱与未装齐拒绝、原卸回关闭保管及晚到点的半开边界；这只证明模块逻辑，不代表数据库事务或宿主验收。客户出口使用本树既有rolldown做内存browser bundle，成功生成一份输出，无Node/polyfill，无落地构建产物。模块README本地链接均存在。

目前未执行SQL、真实Guard/HTTP、服务或浏览器验收。中心已接同事务仓储、装载/发运参加者、准确版本消息、统一原收据、18条HTTP、正式client-tracking出口、后台贡献及原订单轨迹导航；正式018已登记但未执行。MM08不能标验收完成。

后续仍需：TEU同箱多票容量分配；箱在途保管/拆合后责任转移的普通页面；历史轨迹查询、地图与回放；普通导入坐标转换和定位更正表单；父模块场站/交接/质检普通页面、正式联运单证，以及父模块README已有其余原需求缺口。当前箱详情主要提供当前办理方；新接收企业拆箱服务已核真实实收关系，普通受理列表仍待补齐。
