# 原内容定时发布参加者

[module.ts](module.ts) → [service.ts](service.ts) → 原 [PortalContentService](../content.ts) / [PortalRuntime](../runtime.ts)。预约只把已审核的准确版本、真实发布者和两个原操作号固定到原自动化不可变规则，并保存原 `PortalReceipt`；内容仍为 `approved`，不推进发布指针、不发未来事件。到时首次派发才在原 Native 内调用同一 `decideIn`，生成原发布版、事件和收据。规则、内容、索引、审计及消息交接失败均交原外层事务回滚。

HTTP和浏览器输入/确认/绑定只消费 [contracts.ts](contracts.ts) 的纯Zod合同；其唯一运行时依赖是Zod与原纯内容/企业合同。[plan.ts](plan.ts)继续同源转出这些对象，保留原服务端入口；它的日历预览属于服务端，页面不能从plan或本目录完整index加载该运行时。

## 计划与原号

[plan.ts](plan.ts) 复用原 `AutomationScheduleSchema` 的每日合同，用已审核 `publishAt` 的 UTC 绝对瞬间及 `[publishAt, publishAt+1ms)` 窗口表达一次发生，并用原预览核唯一时刻。只接受整分钟；秒／毫秒计划拒绝，不取整。补跑沿公共 `skip`：scheduler 只接受最近60秒内的发生点，不移用周期报告168小时规则；已入原队列的执行仍重新核实际到时、有效期和当前权限。公共能力尚无任意精度 `once`，漏期重设政策未在本模块新增。

`SchedulePortalPublication` 接原内容ID、审核版、预约 `operationId`、固定 `publishOperationId` 和原说明。两个UUID不同，最终发布始终使用这一个发布号。规则ID由原 `AutomationRulesApplication.save` 生成，初次不可变版为1；取消只停用，不修改或重发该规则。新预约必须先明确取消旧待发布计划；该批准版有原持久派发时只能核原结果，不换预约／发布号。

[records.ts](records.ts) 核原规则、委托、定义摘要、原scheduler触发键、AsyncJob、准确时刻及Portal收据；原审核快照与原发布实际版均需一致。原号无正文不当作未执行。`readOriginalResult` 在改版、撤回、计划取消或失去新发布权限后仍可沿当前原结果读权核收据；收据读取不恢复正文发布权或再次执行权。

## 根装配

1. [createScheduledPublishingServices](module.ts) 输入原 `PortalContentService` 的延迟引用、[真实Native映射](natives.ts)、[原规则命令](rule-commands.ts)和[原动作权威](platform.ts)，只创建一份 `scheduledPublishing`。`content()` 必须始终返回根已有实例，不能再建Portal服务或早期访问尚未完成的根对象。
2. 把返回的同一 `publishGuard` 安装为原 `PortalSources.scheduledPublishing`，与动作参加者一起收取；未安装此围栏时预约／执行明确拒绝。原人工发布也会核原预约和派发，不能借HTTP更换操作号。停用自动化不卸载已持久预约的围栏。取消预约不修改内容，不等于撤回已经实际发布；已派发未知即使停用仍显示 `unknown`。
3. 将 `PORTAL_SCHEDULED_PUBLISHING_ACTIONS` 合入原唯一 `multimodal` 自动化贡献，交原 `AutomationEngine` 使用返回的 `participant`；不另登记第二个Core或启动worker。原根未来事件拒绝保持，实际发布事件只使用原 `PortalSources.events.appendIn` 和同事务flush。
4. 发布者范围必须由原 `createCoreAutomationDelegation` 签发当前 `portal:read`／`portal:publish`，原结果权限只用 `portal:read`；本人取消可用该原工厂的 `disablePermissionCodes`。规则命令消费其 `management` 及真正 `AutomationRuleAccess`，仍核原账号/角色锁、Core grant/deploy/数据版本及当前已审核对象。`createScheduledPublishingAuthority` 拒绝未签发或错动作范围，不回退管理员、补权限或规则字面量身份。
5. `ScheduledPublishingCoreAuthority.withCurrentIn` 由根提供真实Portal主体、当前原对象/文件/受众权限和已登记仓储，持有原Core租户锁到事件flush、末次复权和提交。`createPostgresScheduledPublishingNatives` 只取原仓储WeakMap中的同一Native；宿主更强类型须返回原检查后的同一引用。
6. `scheduledPublishing.confirm/cancel/read/forContent` 供原HTTP／后台后续挂载；当前模块不新增路由或页面。`forContent(principal,id)` 返回 `{rows}`，在一次原事务内按当前内容读权与真实本人委托查询该内容各批准版预约，逐项复用与 `read` 相同的原确认／派发／结果投影；空集也结束复权，不返回其他发布者的预约号或正文，不另开逐项事务。`state` 是原收据、派发、规则和当前批准版事实派生；原版已发布与 `current` 的现行状态分开，已改变的未派发计划显示 `changed`。`due` 只表示原时间已到，不证明worker已运行。取消已实际发布内容会指向原撤回入口。

没有新增SQL表、预约账、授权账、事务、连接或定时器。本域只使用原自动化规则／AsyncJob与原Portal操作收据；包、manifest、根HTTP／Nest、数据版本及真实worker由根接入。

## 必要验证与未验

沿原 `scripts/check-selected-prisma-types.cjs` 的同源内存声明入口和原源码加载器做定向noEmit／方法核对。源文件类型、单次窗口与原收据行为不代表真实SQL、账号/角色/Core复权、原事务隔离、MM20投递、实际调度或页面已接通。本模块不启动worker、连接业务或新增测试脚本。
