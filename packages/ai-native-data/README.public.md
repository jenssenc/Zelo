# 公共 AI Native 数据

本数据 SDK 候选版本为 `0.2.25`，数据能力发行候选为 `0.2.24`，数据版本为 `0.2.3`。支持底座 `[0.1.0, 0.4.0)`、Core 合同 `[0.1.1, 0.2.0)`、Node `[22.0.0, 25.0.0)`，公共数据前置为 `[0.1.8, 0.1.17)`；未知 `0.1.17` 不准入。保留原74个AI模型和15个枚举，新增独立任务读取关系，共75个模型；原会话版本与标准能力绑定字段保持；所选公共schema与AI贡献仍由正式组合器生成。

数据发行号与SDK版本分别固定其包文件和摘要。数据 `0.2.1` 的客户账号约束迁移保持原字节；`0.2.2` 再追加会话版本及标准能力绑定两份迁移，共六份数据材料、四份SQL。`0.2.3` 再追加任务读取关系一份迁移，共七份数据材料、五份SQL；不回填历史会话或关系、不重放initial，也不授予模型或工具权限。候选仍需完整构建、组合、迁移及宿主核验，不是已发布Tag、Release或已安装结果。

| 数据发行 | 匹配SDK候选 | 原平台发行上界 | 公共数据前置 |
| --- | --- | --- | --- |
| `0.2.0` | 沿原固定发行 | `<0.2.0` | `[0.1.8, 0.1.10)` |
| `0.2.2` | `0.2.3` | `<0.3.0` | `[0.1.8, 0.1.10)` |
| `0.2.4` | `0.2.5` | `<0.4.0` | `[0.1.8, 0.1.10)` |
| `0.2.6` | `0.2.7` | `<0.4.0` | `[0.1.8, 0.1.11)` |
| `0.2.8` | `0.2.9` | `<0.4.0` | `[0.1.8, 0.1.12)` |
| `0.2.10` | `0.2.11` | `<0.4.0` | `[0.1.8, 0.1.13)` |
| `0.2.12` | `0.2.13` | `<0.4.0` | `[0.1.8, 0.1.14)` |
| `0.2.14` | `0.2.15` | `<0.4.0` | `[0.1.8, 0.1.15)` |
| `0.2.16` | `0.2.17` | `<0.4.0` | `[0.1.8, 0.1.15)` |
| `0.2.18` | `0.2.19` | `<0.4.0` | `[0.1.8, 0.1.16)` |
| `0.2.20` | `0.2.21` | `<0.4.0` | `[0.1.8, 0.1.17)` |
| `0.2.22` | `0.2.23` | `<0.4.0` | `[0.1.8, 0.1.17)` |
| `0.2.24` | `0.2.25` | `<0.4.0` | `[0.1.8, 0.1.17)` |

发行 `0.2.0～0.2.14` 仍读取原数据 `0.2.0`；`0.2.16/0.2.18/0.2.20` 读取 `0.2.1`；`0.2.22` 读取 `0.2.2`；`0.2.24` 读取 `0.2.3`。未知版本、错配schema／SQL和扩大旧包前置均拒绝。Rental选择新发行时，后置扩展须声明 `[0.2.24, 0.2.25)` 并显式消费SDK `0.2.25`；物理观察标记实际所选数据版本，不能用最新版本标记旧包。旧宿主不自动升级，SDK版本不能代替数据发行版本。

所选新生产者要求 `assertPublicAiConversationVersionData` 通过，实际Client须包含可空的 `AiConversation.capabilityVersion`（String）和 `coreAiBinding`（Json）。历史NULL表示创建时未记录对应依据，不能从当前注册或后续轮次推断回填。公共文本会话固定原场景版本；标准业务会话还须由原创建器在同一事务捕获并持久保存能力绑定，不共享文本诊断的执行权。历史会话在原ACL下读取已有原请求／结果，缺必要绑定时拒绝新轮次。恢复保留原operation、admission和Task收据；数据材料不会自动装配Core模板、政策或执行者。

任务参与读取接入须核对 `assertPublicAiTaskReadRelationData` 与新增 `ai_task_read_relations`：仅保存同 scope 原 Task 的受信任 assignee／participant／supervisor 关系、当前修订、来源、期限、精确权限及 metadata／timeline 投影。表存在不授予读取权，实际读写须由已登记服务端生产者在原事务核对当前主体、来源和范围；撤销或过期立即停止后续读取，不从管理员角色、历史批准人或 owner 推断关系。结果正文、批准、执行、租约和预算不在本表内。旧 owner 读口保留，旧数据包不能启用新关系读取；无生产者或未迁移明确不可用。

既有AI部署由所属宿主核定并验证匹配SDK、底座及数据包的前进顺序，按原更新预检与部署窗口执行。选择或准备候选不表示可切换，零Core维护bridge不适用于带AI组合；历史schema、SQL与收据保持。带AI历史 `0.1.0` 与公共 `0.2.0/0.2.1/0.2.2/0.2.3` 的切换仍需专用迁移桥接，不能重放initial或仅换应用。正式发行仍要求原Tag、同源归档、完整构建和配对证据。

- `@rental-os/ai-native-data/public-data` 从 `prisma-public/` 的固定字节读取贡献，给公共 `Tenant` 添加四条关系。`createPublicAiDataPreparation` 返回 `prepared / pending` 的 schema 和迁移材料，使用宿主自己的 Prisma Client。
- `@rental-os/ai-native-data/public-data-package` 的 `createPublicAiDataRelease` 从同一固定源码构建取得三个公共 JS 和类型入口、七份数据材料、`README.public.md` 与 `LICENSE`，返回完整文件集合、确定性归档和部署锁发行资料。`source` 指向实际构建提交。`readPublicAiDataPackage` 和 `requirePublicAiDataPackage` 分别核固定字节快照和已安装目录，历史包仍按各自原版要求三份、四份或六份数据材料。
- `@rental-os/ai-native-data/public-mysql-data` 只从固定迁移解析表、列、索引及约束，使用宿主 SQL 连接读取 `information_schema`。宿主须将它与 `platform-capability.ai-native.20261126000000-public-initial` 的原 Prisma 收据一起核对。迁移中的原额度回填不在结构观察时执行。

公共数据 `0.1.11` 的自动化表和游标属于平台，不进入 AI schema 或 AI 任务账。备份恢复须同时保留原 `AsyncJob`、事件、规则版本、实例/领取、计划游标与去重记录；目标默认关闭自动化 worker 和外部派发，重新启用前核原动作收据、当前委托身份与批准。`unknown`/在途实例只读原结果，不因租约过期或恢复而换键重发。原账与停派发步骤见[自动化运维说明](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/automation/README.md)。

公共数据 `0.1.14` 新增的服务身份、联邦登录及 Webhook 账同属平台。恢复时默认关闭外发和协议登录，保留原服务/连接版本、事件、回执、派发标记及 SecretBox 密钥版本；联邦旧流程和会话须撤销后重新认证，Webhook unknown 只核原键结果。具体边界见[服务身份](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/service-identities/README.md)、[联邦恢复](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/federation/README.md#运输数据与恢复)与[Webhook](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/integrations/README.md#可选连接器与-webhook)，不能只恢复 AI 表后启用这些入口。

公共迁移名称用于新安装。已存在的混合 AI 安装保留原锁、原执行账和在途原结果，不能把原收据当成该公共 initial 已执行，也不能在已有 AI 表上再次执行 initial。安装、更新和实测由宿主的部署入口办理。选择数据贡献本身不会注册 HTTP、发布工具或启用作业。

- `@rental-os/ai-native-data/public-data-admission` 的 `createZeroCorePublicAiDataAvailability` 核同一所选锁、公共归档、原迁移收据及物理结构。调用者可传原 Client 或同一 Native 事务，等待后继续由服务端复核当前权限。客户宿主显式传 `clientAccounts: true`，装配时先拒绝旧客户数据材料，再沿同一账及结构核定可用。

[package.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/package.json) 与 [package.public.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/package.public.json) 使用同一 SDK 身份和显式公共出口，根入口也是 `public-data`。[tsconfig.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/tsconfig.json) 和 [tsconfig.public.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/tsconfig.public.json) 从相同4个源码根编译。[公共保留清单](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/public-source-files.json) 保留 schema、initial及四份前进 SQL、provenance七份固定资产，摘要与迁移字节沿 [public-data.ts](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/src/public-data.ts) 核定。

直接消费者是 [公共 API 数据准入](https://github.com/JinPen-G/Zelo/blob/main/apps/platform-api/src/ai-data.ts)及固定独立 Rental 的公共数据组合。正式打包沿服务端 [public-package.cjs](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-server/public-package.cjs)，默认导出只含公共贡献。原86模型、58份迁移和旧混合包完整性检查由[独立 Rental 仓库](https://github.com/JinPen-G/Zelo-rental-core)的固定兼容包保存；现有安装按原迁移账和所选包前进。
