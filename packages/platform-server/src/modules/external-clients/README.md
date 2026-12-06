# 外部客户与公开门户

从 `@rental-os/platform-server/external-clients` 显式选择本模块。外部客户使用原 `User`、密码、JWT 和 `auth_sessions`，身份类别为 `external`；没有员工角色、组织、经营空间或后台权限，也不计员工席位。现有内部账号客户模式和 Rental 历史客户认证继续沿原入口，不按手机号自动合并身份。

入口 [runtime.ts](runtime.ts) → [客户生命周期](service.ts)／[目的化短信](verification.ts)／[原认证适配](auth.ts) → [同库存储](store.ts)。[HTTP 与 OpenAPI](http.ts)、[Guard](guard.ts)、[公开业务](public-portal.ts)及[发布素材](public-media.ts)共用这一个实例、数据库、租户与原结果。正式合同来自 [platform-contracts/external-client](../../../../platform-contracts/src/external-client.ts) 和 [core-contracts/public-portal](../../../../core-contracts/src/public-portal.ts)。

## 同版宿主装配

公共 API 使用 [createSelectedPlatformAppModule](../../../../../apps/platform-api/src/app.module.ts) 的 `externalClients`，前后台分别选择 [客户管理页面](../../../../platform-admin/src/features/external-customers/README.md) 和 [双区官网模板](../../../../../templates/platform-clients/public-customer-web/README.md)。零 Core 的 [external-client-main.ts](../../../../../apps/platform-api/src/external-client-main.ts) 只提供账号能力；具体行业读写、发布与客户 Agent 仍由对应 Core 显式装配。

| 宿主输入 | 责任 |
| --- | --- |
| `sites` | 固定网站 ID、准确 Host、origin 和 tenantCode；禁止请求自行选择租户 |
| `cores` | 同版 Core 的静态公开声明及处理器；同一份内容生成 OpenAPI 和实际运行目录 |
| `useFactory` | 返回客户政策校验、HTTP 准入、生命周期、发布素材和客户 Agent 权限参加者；不能返回另一份 `cores` |
| `requireData` | 核当前所选组合的原迁移账及完整物理结构；零 Core 默认使用公共数据计划，含 Core/AI 时须提供真实组合观察 |
| 原 Auth/SMS/文件配置 | 由同一个公共服务模块提供；不复制凭据库、供应商 SDK 或发送账 |

Core 组合使用 `@rental-os/platform-core-host/external-client-admission` 的 `createPlatformExternalClientParticipants`，传入原数据库、身份来源、固定部署目录、订阅政策，以及该 Core 的公开／生命周期／文件／客户 Agent 参加者。返回值可直接作为宿主 `useFactory` 结果；`cores` 另在宿主静态字段登记，必须与传给辅助函数的固定目录相同。该函数不创建行业客户、KYC 或业务权限。

宿主从这份静态贡献提取 `publicCoreMethods` 传给 `ExternalClientsModule.register`，仅挂载实际使用的 GET／POST 分发控制器；零 Core 不挂载业务分发。OpenAPI 只列登记操作，并沿底座 `x-requiredPermissions` 约定记录权限；空权限数组表示由客户／公开权威另行裁定，不代表无条件访问。

初始化完成前全部新入口拒绝。`requireData` 不能使用恒真回调、只比版本号或只看某一新表存在；[公共数据检查](../../../../../apps/platform-api/src/external-client-data.ts)是零 Core 的实际前置。默认管理 API 没有选择本模块。

## 注册、登录与运营

租户管理员在“账号权限 → 外部客户”配置入口开关、自助关闭／手机号自助／手机号后人工审核、密码／短信登录、协议版本与路径，以及各 Core 明确的业务、原收据和客户 Agent 权限。普通人员还须具有完整租户数据范围和 `system:client:manage`；政府监管或某个 Core 的管理员名称不替代底座权限。政策只允许已登记权限，不接受 `*`，保存政策不会授予任何员工角色。

自助注册必须先完成本人号码验证及协议确认。审核模式保存待开通账号和申请；人工开户生成 48 小时的本人邀请，客户仍需验证指定号码和确认协议。邀请只能私下交付本人，不发布到公开官网；过期未验证邀请可以通过原管理入口重新办理。重复注册不恢复停用、拒绝或已关闭账号。

登录、找回密码、正常改密和登录号码变更均沿原认证内核。改密／改号最终提交复核原会话、账号状态和凭据版本，并撤销旧会话；业务联系电话由 Core 维护。客户账号名单支持名称／手机号尾四位搜索、状态筛选及服务端游标分页，显示脱敏号码。尾四位只作获权管理查询，绝不是公开订单的授权证明。

申请原因与人工审核依据分别保存，审核不覆盖客户原申请。注销先保存申请，由当前和历史准入过的 Core 检查在办业务及后续责任；缺参加者拒绝办理。批准关闭账号和会话，保留身份、业务、原结果及他人组织权利，不物理删除客户或订单。`closure/status` 凭同一租户、原注销用途、已消费证明、办理主体和原申请 ID 查询当前审核结果；批准或拒绝撤销会话后仍可读取。它不依赖已关闭的登录入口，不返回后来账号资料或其他申请，不改写原提交回执。

## 手机证明与原结果

注册、短信登录、找回、改号、注销和单次办理使用独立用途。号码、租户、政策修订、主体及相关邀请／办理对象绑定在原挑战中。挑战有效期 5 分钟，验证证明至多 2 分钟且不超过挑战期限；连续错误最多 5 次，错误计数提交后才返回错误。每个号码至少间隔 60 秒申请，并沿公共持久率桶核 IP、号码和租户限额。

发送先提交唯一请求与外发占用，再沿原 `sendVerificationSms` 发送。数据库只存密钥化验证码／证明摘要，不存验证码正文。投递 unknown 只查同一挑战和原供应商日志，不重发；已收到的正确验证码仍可核验。关闭原挑战使其不能再消费，但不承诺供应商撤回已经发送的短信。

网页先保存原请求定位再派发。注册／凭据变更、管理命令、办理核验和公开业务均有原结果读取及原子关闭入口。未到达请求的关闭墓碑与迟到请求使用同一租户锁；已提交操作返回原结果，不冒称取消。超时、隐藏页面或断线不证明未执行，不换请求键自动重做。证明、邀请、办理 token 不显示给模型，不进入公开历史或普通管理名单。

## 公开业务、文件和单次办理

公开 Core 单独声明 `anonymous_read`、`submission`、`original_receipt` 或 `verified_action`。提交必须登记对应原收据。公开网关核准确网站租户、固定 Core、当前发布／对象权限、限流和有界 JSON；不制造访客 `userId`。准备、执行和原收据分别核权，处理器仍调用原 Core 服务及 `context.operation` 的原键，禁止持锁直接外发。

Core 签发的单次办理凭证限定目的、对象、批次、版本、号码和期限；最长 24 小时。手机号验证只证明号码控制权，交接／签收资格、数量及真实业务结果仍由 Core 判断。办理凭证只消费一次，原收据只读取同一操作；收件人不会因此变成永久货主账号。

公开素材必须由 Core 的 `resolvePublished` 证明当前发布版本和文件绑定，并匹配已登记业务模块、类型与上传场景。文件签发复用原冻结内容检查和下载内核，复验发布、绑定、存储配置修订及停用状态；只返回短时地址，不使用 `FileAsset.publicUrl` 或把私有证件、票据作为公开兜底。浏览器还须静态登记允许的存储 origin。已签发地址仍在原有效期内，撤回会立即阻止新签发，不能承诺撤回此前已取得的字节。

客户 Agent 通过 `createPublicExternalClientTaskAuthority` 接入原 Task／Gateway。当前客户政策与 Core 实际关系求交；新业务、普通读取和原收据分别核准入。Core 必须提供真实场景、对象、字段、工具发布、批准和数据观察，不能使用管理员账号、默认允许的场景或另一套 Runtime。[接入说明](../../../../ai-native-server/README.public.md#公共客户账号-agent)。

## 升级与兼容恢复

本片公共数据候选为 `0.1.16`：原 19 份 SQL、固定通知迁移和本片外部客户追加迁移，共 21 份，84 个模型。只在同版源码和已批准窗口使用原迁移入口。新客户 Agent 组合使用服务 SDK `0.2.2`、数据 SDK `0.2.21`／能力发行 `0.2.20`／数据 `0.2.1`；MCP 候选为 `0.1.9`。原发行上界、SQL、客户 ID 和历史账保持。具体固定材料见 [公共 API](../../../../../apps/platform-api/README.md#外部客户与公开官网)。

运行迁移前固定原安装锁、实际账、备份和候选；迁移后核同次校验和及物理结构。获准执行原 `initializePublicPlatform` 可补录当前权限定义，不重置已有凭据或角色；人员授权仍由原管理入口明确办理。

**产生外部 User 后，不能直接回滚到没有外部身份隔离的旧应用。** 兼容恢复须保留本片身份隔离、数据与原结果，关闭新业务／注册入口，保留必要的本人原结果和管理善后。恢复旧数据库须使用已核完整数据恢复方案，不能删除客户行、回写迁移账或按手机号重造关联。

源码／类型、浏览器构建、实际数据库、真实短信／文件、完整 Core 业务和发布分别核收。本说明不是实际环境已开通或完整业务验收的证明。
