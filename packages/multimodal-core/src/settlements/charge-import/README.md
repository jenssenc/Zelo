# 费用来源批量准备

本模块由[合同](contracts.ts)、[服务](service.ts)、[HTTP](http.ts)、[入口](index.ts)、本说明及后台[面板](../../../admin/settlements/charge-import.tsx)、[原号办理](../../../admin/settlements/charge-import-save.ts)、[CSV解析](../../../admin/settlements/charge-import-csv.ts)组成。[原费用服务](../charges.ts)的预检／同事务准备是已提交的直接依赖，不随本片整收其其他活动差异。工作台仅提供最小挂载补丁，由中心合片处理。

每行只提供原业务费用来源引用和核对依据，金额、科目、交易双方及计价／优惠快照由同一原费用服务读取和校验。预检无写入，保存仍为费用草稿；应收应付确认、收入确认和资金核销保持独立。原来源冲突不得以导入覆盖旧账。

`SettlementChargeService.previewIn(context, source)`在当前原Native核营运身份、租户及用户、财务岗位、`settlements:read/prepare`、原企业和完整来源，返回金额、当前来源指纹与已有原费用引用。`prepareIn(context, input, expectedSourceFingerprint?)`复用同一校验，保存前再次核指纹；返回原`kind='charge'`结果，调用方须在该写事务写原操作收据。原`prepare`仍由`runner.change`包裹该参加者，未增加执行器或另一套金额算法。导入不确认交易／费用，不写收入与资金。

中心用同一`execution, visibleEnterprise, settlementSources, clock`构造唯一`SettlementChargeImportService`，将`CHARGE_IMPORT_HTTP`的`previewSettlementChargeImport`映射到该实例`preview(principal, enterpriseId, input)`，`prepareSettlementImportedCharge`映射到`prepare(principal, enterpriseId, input)`。两个POST路径分别是`enterprises/:enterpriseId/settlements/charge-import/preview`与`enterprises/:enterpriseId/settlements/charge-import`，保持operator及`settlements:prepare`；旧收据GET沿根`/operations/:operationId`及当前读取权。原结算服务工作稿中的构造、模块出口并不代表已固定中心装配，中心可沿原银行子域方式登记唯一实例，不能同时再建一份。保存仍通过原`runner.change`写唯一操作账及审计；同来源已有相同费用时复用原记录，内容变化或已作废时拒绝，客户端无权提交金额替代。无新增SQL、权限或结果类型。

后台`ChargeImportPanel({ enterpriseId })`导出可直接装配的原工作台面板。中心在[工作台](../../../admin/settlements/index.tsx)增加`import { ChargeImportPanel } from './charge-import'`，并在原列表后仅`tab === 'charges'`时渲染`<ChargeImportPanel enterpriseId={enterpriseId} />`。面板自身按公共queryKey／当前tenant、subject及enterprise隔离，复用原表单／确认／表格及`useCoreRequest`。每次只发一行，下一行重新核当前写权；换请求、身份或撤读权不再释放原金额，撤写权不会阻断当前合法GET恢复。

原号办理保留旧`useEnterpriseOperation`的同一sessionStorage键与`operationId`格式，仅保存定位；不建token／QueryClient或第二份定位账。费用收据必须先核原号、租户、企业、领域及本次原来源／指纹／依据，才清原号；无记录、错收据和存储清理失败均保留原号，不自动重发。旧会话只存操作号时，恢复依赖服务端当前原actor授权与不可变费用收据，不按新文件猜原来源。预检逐行核回执source与原文件，不能因行号相同就展示另一业务的金额。

服务端预检不吞掉`denied`；返回前沿原费用参加者重新核所有已读取来源并比较完整预检值，最后再核当前企业及财务岗位。撤权拒绝整批金额释放，依据改变要求重新预检；这不重算已存历史费用或旧收据，也不把一页预检作为后续保存授权。

CSV固定四列：来源类型、来源业务编号、来源费用行编号、核对依据。同文件重复来源全部标冲突；未知或缺失金额由原来源返回待核，不从文件补价。已有费用直接给原详情入口，冲突须人工修正来源或沿原费用调整，不能以“最新导入”覆盖。重新上传原文件会重新核当前权限和来源；保留已完成行，未完成行不会冒充成功。

此前与[银行凭证导入](../movement-import/README.md)共用的结算服务／出口工作稿保留，不能当作本片必须整收的前置。中心只消费上述唯一实例及原HTTP合同，并登记Nest、子域、包资产及工作台最小补丁；原`charges.ts`参加者及原收据领域已在固定父中。

本组服务／后台必要noEmit通过；stdin短冒烟直接消费原确定性计算和费用服务，验证预检无写、只准备草稿、来源防重、原号重放、依据变化、额外金额字段拒绝、成员撤权、监管及client身份拒写。固定金额冒烟输入采用原规则要求的整数计量精度，未放宽原规则。CSV短冒烟验证引用解析及金额列拒绝。无新增测试脚本、临时文件或环境。正式路由、清单、工作台挂载和真实PostgreSQL／宿主验收仍待中心，不据此宣称MM10完成。

后继必要核对沿实际费用计算／导入服务及保存hook，覆盖预检结束撤权、逐行来源、失应答原GET、仅读取权恢复、错收据留号和身份／请求寿命；原组件的短渲染核批次中途停写、撤读权隐藏与准确原费用导航。固定父、逐文件字节、工作台最小补丁及类型／声明边界留原开发记录；这些均是离线源码／内存证据，未替代真实SQL、HTTP／Guard或浏览器验收。

## 普通子域装配

新增[唯一工厂](services.ts)、[纯路由贡献](module-http.ts)、[原方法桥接](handlers.ts)、[薄控制器](nest.ts)及[模块贡献](module.ts)。中心可直接登记 `settlementChargeImportModule`，将原 `execution/visible/settlementSources/clock` 提供给工厂，并从 `SETTLEMENT_CHARGE_IMPORT_HTTP` 聚合原两个POST；它们仍使用 `settlements:prepare` 和 operator，准备草稿不标记新的运输业务，预检不写操作。

`createSettlementChargeImportHttpHandlers` 解码原路由的准确企业并调用同一服务，领域自行解析行合同、复核当前财务及原业务、比较来源指纹和写原唯一收据。Nest仅通过原 `invokeMultimodalHttp` 转交当前主体与错误，根 `/operations/:operationId` 保持唯一恢复入口。模块只投影预检的未知原始行，保存仍使用严格原合同；没有新表、权限或迁移。

中心应采用该唯一工厂，避免同时收 `MultimodalSettlementService` 活动稿里的第二个 `chargeImport` 构造。普通[工作台](../../../admin/settlements/index.tsx)新增的窄差异只在原企业费用列表挂载既有 `ChargeImportPanel`，沿原queryKey和企业隔离；后续费用确认、核销、账单与开票保持原入口。本片不改根登记、共享Git索引或已冻结的导入算法与面板文件。实际SQL、HTTP／Guard、工作台和整Core验收仍待真实宿主核定。

该后继已沿原方法核工厂构造无读写、预检同时保留有效与无效原行且不写、准备仅生成草稿、同号返回原收据、准确企业和严格保存载荷，以及未知行的OpenAPI边界。实际加载124份原源码，零落盘、无真实连接；一次冒烟断言把同步输入异常当作异步拒绝，改回相应断言后通过，业务源码没有为此放宽。原所选源码检查器沿正式公共AI声明出口核两个入口／1,473份源码，零诊断、零落盘。链接及空白核对通过；这些证据不代替真实HTTP、SQL和页面验收。

工作台两行挂载后，模块与原财务工作台完整源码／声明图13入口、2,746份源码、零诊断、零落盘；工作台界面检测无项。后续只补说明及冻结材料，复用上述同字节业务证据，不扩大回归。
