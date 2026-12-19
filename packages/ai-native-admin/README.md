# Zelo 公共 AI 后台

公共 `0.3.0` 源码包提供公共 Agent 工作中心、原 SaaS 模型设置页、财务页、租户模型设置页和原请求会话。宿主使用自己的稳定 `AdminRuntime`，将 `createPublicPlatformModelSettingsPage(session.runtime)` 传入已有 `platformAiPage`。同一宿主已经登记 `PublicPlatformFinanceModule` 及其 Guard 政策时，传入 `{ finance: true }`，在原页显示费率、预算和额度申请。所有调用使用同一当前会话；保存和决定失应答后按原键读取。

公共宿主注册 `PublicTenantModelSettingsModule` 后，可将 `@rental-os/ai-native-admin/tenant-model-settings/public-application` 的 `createPublicTenantModelSettingsPage(session.runtime)` 接入同时受 `system:params:manage` 和完整租户数据范围保护的设置入口。同一个编辑器支持平台服务／BYOK、供应商目录和原保存收据；租户操作引用与原 Rental 空间引用分别保存。额度、调用记录和模型连接测试由各自的选装宿主提供。

企业使用「平台管理 → AI 与助手 → 供应商与模型」`/settings/ai`，选择「自带密钥」后管理企业供应商。岗位助手与技能、供应商与模型分别按各自权限显示。平台使用「AI 服务 → 平台 AI 配置」`/platform/ai`，查看须有 `system:ai-provider:view`，编辑另须 `system:ai-provider:manage`。两者不互授权限。已有经营空间配置的宿主保留原页面与别名，不重复登记同一路径。

未选择模型配置服务的组合宿主可在以上两个工厂显式传入 `{ preparationOnly: true }`。此时只显示非敏感参数，离开即清空，不能推断原配置、输入密钥、启用、保存、发现模型或检测连接。该状态由宿主确定，不由 URL 控制；读失败、被拒绝或失去授权不能自动切换到准备模式。正式公共租户编辑器只接受无经营空间的已验证租户身份。

<a id="directory-only"></a>

### 单次模型目录读取

未选装 AI 数据服务时，企业宿主可显式选择 `createPublicTenantModelSettingsPage(runtime, { preparationOnly: true, directory: true })`。先在 HTTPS 或本机 localhost 核对当前管理权限；未通过时不显示密钥输入。切换身份会卸载原编辑器。此选项不用于平台凭据或已保存的企业配置。

1. 在「自带密钥」选择协议，填写供应商提供的 HTTPS Base URL。OpenAI 兼容地址通常以 `/v1` 结尾，Anthropic Messages 自动补齐 `/v1`。不要填入完整的 `/models`、`/responses` 或 `/chat/completions` 地址。
2. 核对展开的请求地址，输入仅供本次使用的测试密钥，确认后点击「获取模型」。[表单](src/tenant-model-settings/AiServiceSettingsCard.tsx)在发起读取时清空密钥和确认；修改协议或地址也会清除上一家供应商的候选、选择及密钥。目录请求是否收费取决于供应商。刷新认证不会重发该请求。
3. 结果最多列出 200 个候选，可选 20 个并指定默认模型。401/403 表示供应商不接受此次认证；空目录或不支持目录均可手填模型 ID。所有选择留在当前页面。目录可读不证明生成、流式、计量或其他能力可用。正式保存和付费检测须另经[原配置和任务授权](../platform-server/src/ai-gateway/README.md#supplier-preflight)。

按 `package.public.json` 和服务包的 `assemblePublicAiPackage` 取公共页面源文件、原样式及直接依赖。浏览器宿主继续用公共后台的构建与主题。租户的申请、空间分配和调用记录仍按其业务宿主选择。

[package.json](package.json) 与 [package.public.json](package.public.json) 登记相同正式出口。[公共保留清单](public-source-files.json) 包含完整 TS／TSX 和 CSS；[tsconfig.json](tsconfig.json) 只从这些公共根和原 Vite 声明展开依赖。页面通过 `platform-admin` 的原 UI、主题及 `AdminRuntime` 使用已有会话，运行合同来自 `platform-contracts`，React 由宿主提供。

直接消费者为 [start-ai.tsx](../../apps/platform-admin/src/start-ai.tsx)，API 对应[公共服务端](../ai-native-server/README.md)。`@rental-os/ai-native-admin/work-center` 的 `createPublicAiWorkCenterPage(session.runtime)` 传入公共应用的 `agentPage`，在 `/agent` 接入同一 Router 和 Agent／Admin 切换。`createPublicAiWorkCenterLanding(session.runtime)` 单独供默认首页使用：同一成员的原会话历史和 `textPreparation` 分别读取。后者由服务端观察原租户权益、当前发布政策及所选模型的文本许可，不发起校验或发放执行权限。无需 Rental 或经营空间；SaaS 账号不因此取得租户身份。Rental 继续贡献自己的行业工具、事实和上下文；旧空间兼容合同留在[独立 Rental 仓库](https://github.com/JinPen-G/Zelo-rental-core)。

公共零 Core 当前登记的场景为 `ai.capability.text` 文本能力校验，尚不提供任意自由聊天或自动发现业务工具。工作台读取本人会话、请求、Task 和原结果；创建对话与切换模式不调用模型。需当前完整租户范围与 `system:params:manage` 才可读取。缺模型或政策显示配置入口；实际运行继续核原订阅权益、文本许可、版本政策与累计额度。显式允许文本校验和发布限额分别保存，只有“运行校验（调用模型）”进入原 Runner／Gateway。

会话读口的版本和可用状态必须成对且一致。旧服务未返回绑定、历史版本为空或版本不可用时，页面保留原历史读取，显示新建对话提示并关闭“准备校验”；提交前还核当前选中的会话和修订。该检查不提供执行授权，服务端仍重新验证。未决写入继续只读原键，不能借新建对话绕过恢复。新服务与本页须配对更新；这里的版本提示仅覆盖公共文本校验，不代表行业Agent模板已接通。

页面的 [请求](src/work-center/client.ts) 复用同源 HTTP/schema；[会话](src/work-center/session.ts) 只在浏览器 sessionStorage 保存当前租户／账号的非敏感原操作定位。失应答保留原键并阻止新写，刷新后“核对原操作”只读原收据；queued 不能证明未执行，不自动重发。切换身份或离页会取消原等待并隔离迟到结果，取消不证明服务端回滚。类型、正式取源、离线行为与真实数据库／Chrome 分别验证；实际结果以对应固定提交的 CI 为准，不等同真实模型验收。

宿主从同次固定源码调用服务端的 `assemblePublicAiPackage('admin', sources, new Map(), ts)` 收集实际源闭包，随后使用原后台构建和主题。类型检查及源码投影分别验证声明与取源，实页检查由实际 Web 宿主执行。

## 模型变更与原用量

租户设置在保存前用 [`model-change`](src/tenant-model-settings/model-change.ts) 对比原配置修订和本次候选。模式、模型、协议、地址或凭据变化需明确核对；已有任务继续原绑定，旧连接或能力证据不能替新配置背书，unknown只读原结果。原 `SettingsSaveSession` 的操作键和CAS保持，确认不是执行授权。

公共租户宿主的“读取原模型能力”只调用 [`ai-model-development`](../platform-contracts/src/ai-model-development.ts) 合同。各输入类型、结构输出、工具调用分别显示原允许范围、真实/受控来源及原修订；未保存草稿不触发供应商探测。旧工作空间宿主不默认接此租户端口。没有证据保持未验证，保存后须按原验证入口取得新证据。

工作台两种原结果读取共用可选 `usage` 投影和同源schema。只有原金融读取权及原Gateway结算证据成立时显示tokens、calls或六位小数金额；任务活动毫秒与输出字节独立，预留不是已扣。受控响应明确标识，供应商账单缺失不按零计算。页面不显示提示词、供应商响应正文、凭据或未经授权的金融字段。

“读取本任务脱敏诊断”先后复核同一原Task快照，只接宿主共享采样器的受权对象投影。采样默认关闭、进程重启或没有样本均不证明未执行；查询失败清除旧观察，脱敏关联ID不作为权限或恢复令牌。此操作不启动模型、工具或原unknown恢复。
