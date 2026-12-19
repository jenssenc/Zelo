# 银行凭证导入

本片最小文件集为本目录的[合同](contracts.ts)、[领域服务](service.ts)、[HTTP定义](http.ts)、[入口](index.ts)及本说明，后台 [导入面板](../../../admin/settlements/movement-import.tsx)、[CSV解析](../../../admin/settlements/movement-import-csv.ts)、[顺序保存与恢复](../../../admin/settlements/movement-import-save.ts)、[原来源恢复](../../../admin/settlements/movement-import-recovery.ts)和[原收付工作台](../../../admin/settlements/index.tsx)的面板挂载。复用原 `SettlementExecution`、`SettlementContextRunner`、`SettlementMoneyService.saveIn`，不改已冻结的金额、仓储、收据、正式迁移或中心接线。

批次先预检，逐行保存待核凭证。同企业、账户、收付方向和银行原流水号固定唯一原操作；重复来源不生成第二笔款项，冲突不得覆盖。保存前重核当前财务身份、原企业、账户、往来主体和可选原业务；预检不替代保存时复权。金额沿原精确字符串，空值不作零。上传或保存均不证明到账，仍须原人工核实动作。

原[结算模块服务](../service.ts)已经以同一`execution, visibleEnterprise, settlementSources, clock`装配`movementImport`，[模块出口](../index.ts)导出原导入服务、合同及HTTP贡献。中心直接映射 `previewSettlementMovementImport → settlements.movementImport.preview(principal, enterpriseId, input)`、`saveSettlementImportedMovement → settlements.movementImport.save(principal, enterpriseId, input)`。前者只读预检，后者每行进入原写事务和租户写锁；不可将批次拆为没有原事务的仓储调用。`MOVEMENT_IMPORT_HTTP`两项均为operator的`settlements:money`权限，领域再核当前财务成员及`settlements:read`，监管和独立运营不能借读权导入。HTTP的`z.unknown()`只允许预检保留坏行；保存必须通过完整单行合同，没有ZodEffects或需另投影的refine。

预检返回逐行状态、确定原操作号和依据指纹。指纹包含本次原文、账户当前版本、主体当前版本和可读原业务绑定；保存重新读取并核指纹变化。原流水号留在凭证说明，`bankReference/verifiedAt`仍为空且款项状态为pending。收到原收据后才显示已保存。相同来源其他当前财务成员可回读同一原历史，actor仍为原保存人；同源异内容、跨模块同操作号或已登记银行流水均拒绝，不更新既有记录。当前款项后续修改或核实不替换导入当次历史。

后台在原收付页内集中提供账户／主体选择、模板、预检、逐行结果及原款项入口，没有新增独立实页。批次若有任何冲突先人工修正；通过后逐行保存，已完成行保留原收据，失败停止后续。失应答、operation_conflict或无法清除待核定位时可查询原`/operations/:operationId`，也可重新选择原文件及原账户预检；不换号重发，不把not_recorded或预检ready当未执行。只有当前服务端预检返回原待核operationId对应的唯一existing行、原流水号和款项引用，才解除该号待核，不自动保存下一行。仅在原会话存储保留待核operationId，不存CSV、账户正文或凭据；公共请求、会话、权限代次及离页保护继续生效。

跨办理人恢复修复范围为本说明、后台`movement-import.tsx`、`movement-import-save.ts`及新增`movement-import-recovery.ts`。通用原收据继续只向原actor开放；原文件预检沿既有导入服务核原文指纹和当前财务／业务权，避免另一财务人员遇到同源已保存而响应丢失时永久卡在待核。待核期间允许选文件和预检，保存仍禁用；读取响应后再次核会话、权限与取消信号，存储清除失败则保留原号。没有新增HTTP、原操作号或业务写入。

必要内存冒烟实际串接原导入服务与前端恢复读取：两名财务读取同一银行来源，只有准确已存原文可恢复；不同内容、未存来源、重复行、业务撤权、响应前范围变化和取消均不解除待核。原款项仍为第1版pending，actor不变。前端三根noEmit为0诊断，Impeccable detector无发现；没有浏览器、真实请求或存储交互验证。

无新增SQL、操作结果类型或资金账；所新增源码须由中心登记manifest、服务和原HTTP/Nest/Guard。正式前后台接通及数据库事务并发仍由中心验收，本片不执行环境操作。

模块装配增量为原`settlements/service.ts`、`settlements/index.ts`及两个导入目录的README；领域算法及原绿色冒烟未重跑。公开模块入口短冒烟已确认两个导入预检使用传入的同一仓储／当前access，无写入，坏行保留反馈且撤销导入权限拒绝。两根noEmit本组无诊断，依赖图仍有中心附件`observeUpload`合同三项错误，未记整体通过。中心须同时将本目录四源码及已有费用导入四源码纳入包清单，再合入四条原HTTP；只固定模块入口会缺少导入依赖。

本片已通过模块服务和后台原收付入口的TypeScript noEmit检查；stdin短冒烟直接调用原导入服务，核对精确大额、只存pending、同来源跨当前财务成员回读、历史不被当前款项替换、同源异内容冲突、原依据版本变化、当前成员撤权／监管拒写及已登记银行号冲突。CSV冒烟核金额字符串和明确时区转换，空金额及无时区时间不被补造。无新测试脚本、构建产物或临时环境。中心路由、包清单和真实PostgreSQL／宿主／浏览器尚未验收，不据此宣称MM10完成。
