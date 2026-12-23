# 签收后整箱开箱

原签收确认货物交付。如果箱仍按原封志和装箱清单完整签收，[本人入口](client.ts)允许本批实际平台签收人另行授予一次开箱权。只能指定原合同或实际末段企业，且该企业须有原箱管理权或当前有效的原箱使用授权。授权保存原签收、箱、地点、装箱清单和作业方，含授权说明与期限，可撤回。授权成功只表示允许后续实际作业。

[管理后台](../../../admin/handovers/delivered-unpacking.tsx)从原交付批次按本企业读取已授作业。办理时，[服务](service.ts)复核当前企业作业权和原客户关系，以及原签收收据、交付移动、封志、全部原在箱位置和授权版本；确认全部移出后，一次提交原装箱区间结束、开箱结果、箱货事件和原 `unpack_container` 收据。原货物保持已交付，不重复扣量；不改货物实测、法定检验、责任或费用，不确认归还。错封、散货交付、部分退回、外部代签及跨项目共箱须走各自原事实和核验。

[子域模块](module.ts)沿原 Guard／ALS 接入六条[路由](http.ts)，与原箱货、异常签收、货量及原事件同 Native；同操作号仅读取原结果。根根据[表源](../../../migrations/002-postgres-business.sql)登记前进迁移和 `delivered_unpacking` 独立授权操作类型，不改旧 `018` 或旧宽收据表。官网登记 `deliveredUnpackingClientRoutes` 与原本人封箱签收导航 `deliveredUnpackingDestination`；后台由原签收页接 `deliveredUnpackingAdminActions` 并登记页面。未接原保存、消息或权限时不开放办理。
