# Zelo 公共 AI 后台

公共 `0.3.0` 源码包提供公共 Agent 工作中心、原 SaaS 模型设置页、财务页、租户模型设置页和原请求会话。宿主使用自己的稳定 `AdminRuntime`，将 `createPublicPlatformModelSettingsPage(session.runtime)` 传入已有 `platformAiPage`。同一宿主已经登记 `PublicPlatformFinanceModule` 及其 Guard 政策时，传入 `{ finance: true }`，在原页显示费率、预算和额度申请。所有调用使用同一当前会话；保存和决定失应答后按原键读取。

公共宿主注册 `PublicTenantModelSettingsModule` 后，可将 `@rental-os/ai-native-admin/tenant-model-settings/public-application` 的 `createPublicTenantModelSettingsPage(session.runtime)` 接入同时受 `system:params:manage` 和完整租户数据范围保护的设置入口。同一个编辑器支持平台服务／BYOK、供应商目录和原保存收据；租户操作引用与原 Rental 空间引用分别保存。额度、调用记录和模型连接测试由各自的选装宿主提供。

按 `package.public.json` 和服务包的 `assemblePublicAiPackage` 取公共页面源文件、原样式及直接依赖。浏览器宿主继续用公共后台的构建与主题。租户的申请、空间分配和调用记录仍按其业务宿主选择。

[package.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/package.json) 与 [package.public.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/package.public.json) 登记相同正式出口。[公共保留清单](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/public-source-files.json) 包含完整 TS／TSX 和 CSS；[tsconfig.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/tsconfig.json) 只从这些公共根和原 Vite 声明展开依赖。页面通过 `platform-admin` 的原 UI、主题及 `AdminRuntime` 使用已有会话，运行合同来自 `platform-contracts`，React 由宿主提供。

直接消费者为 [start-ai.tsx](https://github.com/JinPen-G/Zelo/blob/main/apps/platform-admin/src/start-ai.tsx)，API 对应[公共服务端](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-server/README.md)。`@rental-os/ai-native-admin/work-center` 的 `createPublicAiWorkCenterPage(session.runtime)` 传入公共应用的 `agentPage`，在 `/agent` 接入同一 Router 和 Agent／Admin 切换。无需 Rental 或经营空间；SaaS 账号不因此取得租户身份。Rental 继续贡献自己的行业工具、事实和上下文；旧空间兼容合同留在[独立 Rental 仓库](https://github.com/JinPen-G/Zelo-rental-core)。

`createPublicAiWorkCenterLanding(session.runtime)` 单独供默认首页使用，分别读取本人原会话历史和服务端 `textPreparation`。两者均不可用时沿原 GUI 落点；临时失败保留重试。该选择不改变显式 `/agent` 入口及设置权限，不发起校验或发放执行权限。

公共零 Core 当前登记的场景为 `ai.capability.text` 文本能力校验，尚不提供任意自由聊天或自动发现业务工具。工作台读取本人会话、请求、Task 和原结果；创建对话与切换模式不调用模型。需当前完整租户范围与 `system:params:manage` 才可读取。缺模型或政策显示配置入口；实际运行继续核原订阅权益、文本许可、版本政策与累计额度。显式允许文本校验和发布限额分别保存，只有“运行校验（调用模型）”进入原 Runner／Gateway。

会话读口的版本和可用状态必须成对且一致。旧服务未返回绑定、历史版本为空或版本不可用时，页面保留原历史读取，显示新建对话提示并关闭“准备校验”；提交前还核当前选中的会话和修订。该检查不提供执行授权，服务端仍重新验证。未决写入继续只读原键，不能借新建对话绕过恢复。新服务与本页须配对更新；这里的版本提示仅覆盖公共文本校验，不代表行业Agent模板已接通。

页面的 [请求](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/src/work-center/client.ts) 复用同源 HTTP/schema；[会话](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-admin/src/work-center/session.ts) 只在浏览器 sessionStorage 保存当前租户／账号的非敏感原操作定位。失应答保留原键并阻止新写，刷新后“核对原操作”只读原收据；queued 不能证明未执行，不自动重发。切换身份或离页会取消原等待并隔离迟到结果，取消不证明服务端回滚。类型、正式取源、离线行为与真实数据库／Chrome 分别验证；实际结果以对应固定提交的 CI 为准，不等同真实模型验收。

宿主从同次固定源码调用服务端的 `assemblePublicAiPackage('admin', sources, new Map(), ts)` 收集实际源闭包，随后使用原后台构建和主题。类型检查及源码投影分别验证声明与取源，实页检查由实际 Web 宿主执行。

## 模型变更与原用量

租户设置在保存前通过 `@rental-os/ai-native-admin/model-change` 对比原配置修订与本次候选。模式、模型、协议、地址或凭据变化需要明确核对；已有任务保留原绑定，旧连接或能力证据不能证明新配置兼容，unknown只读原结果。确认不授予执行权，保存仍沿原操作键与CAS。

“读取原模型能力”消费 `@rental-os/platform-contracts/ai-model-development` 和公共租户设置的正式只读端口，显示输入类型、结构输出、工具调用的原允许范围、真实/受控来源及修订。未保存草稿不触发供应商探测，缺证据保持未验证；旧工作空间宿主不默认接入此租户端口。

两种工作台原结果读取共用可选 `usage` 投影。只有原金融读取权及Gateway结算证据成立时才显示tokens、calls或六位小数金额；活动毫秒与输出字节单独显示，预留不是已扣费用。受控响应明确标识，供应商账单缺失不按零计算；提示词、供应商响应正文和凭据不进入页面。

“读取本任务脱敏诊断”沿宿主共享采样器和原Task当前权限读取，交付前再次核对。采样默认关闭、重启或缺样本均不证明未执行；查询失败清除旧观察，脱敏关联ID不作为授权或恢复令牌。观察不会启动模型、工具或重发原unknown。
