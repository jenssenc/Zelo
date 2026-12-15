# 交接与场站普通后台

[页面贡献](index.tsx)导出 `handoverPages(): CoreAdminContribution<ComponentType>["pages"]`，由中心 `admin/index.tsx` 注册页面、菜单顺序及标准包资产。本目录根文件消费已有交接与场站服务；不注册 HTTP、不改业务规则或事务、不创建后台外壳。`containers/` 是独立箱货页面贡献，不由本入口重复注册或维护。经营字段仅供原 operator 后台，不能将这些页面或响应接到客户官网。

## 页面与准确输入

| 页面 ID | 路径 | 输入 |
| --- | --- | --- |
| `handovers` | `/handovers` | 无参数，读取当前受权企业目录 |
| `handovers-enterprise` | `/handovers/enterprises/:enterpriseId` | 当前办理企业 `enterpriseId` |
| `handovers-detail` | `/handovers/enterprises/:enterpriseId/:kind/:recordId` | 当前企业、五类原对象 `kind`、原对象 `recordId` |
| `handovers-edit` | `/handovers/enterprises/:enterpriseId/edit/:kind/:recordId` | 原草稿标识，或 `recordId="new"` 准备新草稿 |
| `handovers-prepare` | `/handovers/enterprises/:enterpriseId/prepare/:kind/:sourceId` | 沿下表原对象准备，来源必须重新读取 |

`kind` 只接受 `handover / quality / station / stay / task`。公共 `resolveCorePageLocation` 要求参数集合与登记路径完全一致，不接受额外 query 型参数。`handovers-prepare` 固定映射：`handover` 的 `sourceId` 是本企业已到达运单；`stay` 是本企业启用场站；`task` 是本企业已预留或已实收存储任务；`quality` 是本企业已记录、尚未通过且具原隔离的检验。`station` 没有来源准备入口。地址只定位原对象，不能携带授权、实际数量或货物当前版本；新复检回填同份原隔离数量，但不拿前次货物版本、标准或样本充当本次事实。

所有页面要求 `handovers:read`。保存／排程／实际作业使用 `handovers:manage`，接收与更正确认使用 `handovers:confirm`，检验使用 `handovers:inspect`。企业首页额外消费 `enterprise:read`；已知受权企业可直接进入列表。来源选择还消费 `waybills:read`、公共节点读取、`resource-safety:read` 及原企业成员目录权限。前端仅按当前页面权限、原回显关系和实际用户提示可办理动作，当前成员岗位、监管只读、企业范围和每次业务资格仍由原服务重新核验；整单读取权不会转成交出或接收权。

## 入口、消费者与原存储

- [index.tsx](index.tsx)复用公共 `CorePage/CoreList`，从原企业目录进入五类当前对象；只传原列表支持的 `orderId / waybillId / stationId / state / offset / limit`，不自造搜索、排序或历史接口。
- [editor.tsx](editor.tsx)及[字段](fields.tsx)复用公共 Form、日期／版本／成员选择器与 `useCoreForm` 保存五类草稿。保存与提交、双签、检验登记、启用、预留、排程分开。原数量字符串和证据原样参与严格 schema；无数量、容量、差异或质量计算。
- [detail.tsx](detail.tsx)消费[动作](actions.tsx)及[原事实](facts.tsx)。交出提交／撤回、接收确认／拒绝、更正申请／撤回／对方确认／拒绝，按原服务状态分别办理；未入驻方真实签署仅在回显 `receiverPartyId` 非空时出现。平台双方仍按原实际提交人／申请人排除同人确认。
- 质检显示原样本、标准、结论、隔离引用和复检链。场站显示经营窗口、各存储维度及各工序小时能力；存储区分预留与实测占用。作业提供排程、指派人接单、开始、暂停、恢复、进度、完成、取消，展示实际时序和超时标记。进度提交本次增量，累计量只读原服务；此前实绩已全部记录时可提交空增量完成，由服务核定。
- [shared.tsx](shared.tsx)复用原 `useMultimodalOriginalOperation`、公共 HTTP／缓存／会话／请求寿命。一个收据按全部 `records` 展示，匹配当前 `kind/id`，不假定只有交接对象；确认及反向更正同时回显 `handover + stay`。unknown 保存原操作定位，只读 `/operations/:operationId`，不换号重做。核到收据后才解除未知，后续办理先读取当前版本。切企业／对象／会话／授权范围会隔离旧表单；后台版本变化不会自动把旧输入套到新版本。实际命令只经公共确认，表单回车不会绕过确认。
- [choices.tsx](choices.tsx)只查询当前企业原列表；失败或刷新时不启用旧选项。没有跨企业获取整单库存的替代请求。证据与照片引用作为普通文本呈现，不执行 HTML，不导航任意 URL。

生产者为 [交接合同](../../src/handovers/contracts.ts)、[场站合同](../../src/handovers/station-contracts.ts)、[13项交接HTTP](../../src/handovers/http.ts)及[15项场站HTTP](../../src/handovers/station-http.ts)。消费者通过原 `useCoreRequest` 到中心 Guard／ALS，再到 [MultimodalHandoversService](../../src/handovers/service.ts)、[交接与检验](../../src/handovers/README.md)、[场站经营](../../src/handovers/stations.ts)、[实际作业](../../src/handovers/station-tasks.ts)及[同事务仓储](../../src/handovers/mysql.ts)。货物位置、冻结及移动仍归原计划账；所有写入与审计、MM20事件、唯一 `multimodal_operations` 同事务。本页面不启动任何独立账或运行器。

## 尚需中心接续的窄口

当前固定28路由没有按交出／接收经营关系提供的以下来源选项：交出方已到达保管位置及当前版本、接收方待到运单来源、交出方可引用的接收企业同运单预留，以及节点检验／作业位置当前版本。页面现允许填入已有准确原引用，最终由原服务严格校验；这使原合同可提交，但不等于来源选择已完整接通。

最小补口应由原服务输出当前企业受权的运单、位置 `id/revision`、原单位、接收委托和同运单预留候选；不能把整单企业参数替换成供应商参数来读库存。既有 `/transport-orders/:id/cargo` 只面向整单企业，既有运单 `cargo-options` 是起运节点可分配量，都不能代替到达保管量。待正式投影到位后仅替换[草稿来源](editor.tsx)和[选择器](choices.tsx)，不复制规则。

箱封引用仍沿原服务拒绝未接区间的规则，本入口不提供手填箱号作为装箱证据。源模块仍未提供初始站点收货、拆合后作业重新定位、独立场站服务委托、排程改派和超时续排；本页面不虚构这些命令。原照片／计量凭证仅以原合同字符串保存与显示，文件上传及私有媒体预览未另造接点。没有历史版本HTTP，详情明确为当前对象及其原事实。

## 必要验证入口与边界

只读依赖、内存官方 Prisma 声明及所选类型入口：

```powershell
node scripts/check-selected-prisma-types.cjs --deps D:/工作文件/Zelo/node_modules --mode platform --config packages/multimodal-core/admin/tsconfig.json packages/multimodal-core/admin/handovers/index.tsx packages/platform-admin/src/vite-env.d.ts packages/platform-admin/src/assets.d.ts
```

命令须在本任务树执行；检查器禁止落盘，不启动服务、不读取环境文件、不连接数据库，也不生成共享 client／dist。类型检查及路由参数定向核对只能证明源码接点；中心页面／菜单注册、标准包构建、真实事务、撤权与政府只读、多对象原收据恢复、浏览器操作及实际业务验收仍须由专项负责人沿原环境门槛完成。本目录没有新增测试脚本或临时环境。
