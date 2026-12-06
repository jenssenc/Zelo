# 公共 AI Native 数据

本数据 SDK 候选版本为 `0.2.21`，新数据能力发行候选为 `0.2.20`，数据版本为 `0.2.1`。新发行支持底座 `[0.1.0, 0.4.0)`、Core 合同 `[0.1.1, 0.2.0)`、Node `[22.0.0, 25.0.0)`，公共数据前置为 `[0.1.8, 0.1.17)`，包含平台外部客户追加数据 `0.1.16`。AI 模型、枚举、schema 和原 initial／provenance 字节保持；客户账号追加迁移允许 tenant 范围的 `User + client` Task，并保留所有原主体组合。客户原请求、人工批准仍走原账；管理、自动化及配置权限不随兼容范围扩展开放。

`assertPublicAiClientAccountData(contribution)` 拒绝缺客户迁移的旧贡献；宿主还须核固定部署锁、原迁移账和物理结构。新迁移不创建账号、授予角色或调用外部服务。既有公共安装只追加该迁移，不重跑 initial。已产生客户账号任务后不能仅换回旧运行包恢复；须保持可读该数据的候选，恢复须连同原账在已批准的窗口处理，不能删除新任务或回写迁移记录。

数据发行号与 SDK 版本分别固定其文件和摘要，候选不是已发布或已安装结果。历史版本及前置范围保持如下，新读取器按对应历史材料回读：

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

新读取器按原字节和以上元数据读取历史发行，未知版本与旧包扩大前置均拒绝。原资产、Tag、数据账和来源摘要不改。正式宿主发行核收使用同一映射；Rental现有后置扩展仍选择原 `[0.2.14, 0.2.15)` 与SDK `0.2.15`，本片不将其自动迁往新客户数据。选择 `0.2.20` 的新宿主须固定SDK `0.2.21` 及相容的Core扩展；历史客户发行 `0.2.16`、`0.2.18` 仍使用表中原SDK及上界。旧宿主不自动升级，SDK版本不能代替数据发行版本。

既有AI部署由所属宿主核定并验证匹配SDK、底座及数据包的前进顺序，按原更新预检与部署窗口执行。选择或准备候选不表示可切换，零Core维护bridge不适用于带AI组合；原schema、SQL与收据保持。正式发行仍要求原Tag、同源归档、完整构建和配对证据。

- `@rental-os/ai-native-data/public-data` 从 `prisma-public/` 的固定字节读取贡献，给公共 `Tenant` 添加四条关系。`createPublicAiDataPreparation` 返回 `prepared / pending` 的 schema 和迁移材料，使用宿主自己的 Prisma Client。
- `@rental-os/ai-native-data/public-data-package` 的 `createPublicAiDataRelease` 从同一固定源码构建取得三个公共 JS 和类型入口、四份数据材料、`README.public.md` 与 `LICENSE`，返回完整文件集合、确定性归档和部署锁发行资料。`source` 指向实际构建提交。`readPublicAiDataPackage` 和 `requirePublicAiDataPackage` 分别核固定字节快照和已安装目录。
- `@rental-os/ai-native-data/public-mysql-data` 只从固定迁移解析表、列、索引及约束，使用宿主 SQL 连接读取 `information_schema`。宿主须核 `platform-capability.ai-native.20261126000000-public-initial` 及新包的 `platform-capability.ai-native.20261205000000-client-accounts` 两份原 Prisma 收据；历史发行仍只核原 initial。迁移中的原额度回填不在结构观察时执行。

公共数据 `0.1.11` 的自动化表和游标属于平台，不进入 AI schema 或 AI 任务账。备份恢复须同时保留原 `AsyncJob`、事件、规则版本、实例/领取、计划游标与去重记录；目标默认关闭自动化 worker 和外部派发，重新启用前核原动作收据、当前委托身份与批准。`unknown`/在途实例只读原结果，不因租约过期或恢复而换键重发。原账与停派发步骤见[自动化运维说明](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/automation/README.md)。

公共数据 `0.1.14` 新增的服务身份、联邦登录及 Webhook 账同属平台。恢复时默认关闭外发和协议登录，保留原服务/连接版本、事件、回执、派发标记及 SecretBox 密钥版本；联邦旧流程和会话须撤销后重新认证，Webhook unknown 只核原键结果。具体边界见[服务身份](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/service-identities/README.md)、[联邦恢复](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/federation/README.md#运输数据与恢复)与[Webhook](https://github.com/JinPen-G/Zelo/blob/main/packages/platform-server/src/modules/integrations/README.md#可选连接器与-webhook)，不能只恢复 AI 表后启用这些入口。

公共迁移名称用于新安装。已存在的混合 AI 安装保留原锁、原执行账和在途原结果，不能把原收据当成该公共 initial 已执行，也不能在已有 AI 表上再次执行 initial。安装、更新和实测由宿主的部署入口办理。选择数据贡献本身不会注册 HTTP、发布工具或启用作业。

- `@rental-os/ai-native-data/public-data-admission` 的 `createZeroCorePublicAiDataAvailability` 核同一所选锁、公共归档、原迁移收据及物理结构。调用者可传原 Client 或同一 Native 事务，等待后继续由服务端复核当前权限。客户宿主显式传 `clientAccounts: true`，装配时先拒绝旧客户数据材料，再沿同一账及结构核定可用。

[package.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/package.json) 与 [package.public.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/package.public.json) 使用同一 SDK 身份和显式公共出口，根入口也是 `public-data`。[tsconfig.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/tsconfig.json) 和 [tsconfig.public.json](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/tsconfig.public.json) 从相同4个源码根编译。[公共保留清单](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/public-source-files.json) 同时保留 schema、initial SQL、provenance 及客户账号追加SQL四份固定资产，摘要与迁移字节沿 [public-data.ts](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-data/src/public-data.ts) 核定。

直接消费者是 [公共 API 数据准入](https://github.com/JinPen-G/Zelo/blob/main/apps/platform-api/src/ai-data.ts)及固定独立 Rental 的公共数据组合。正式打包沿服务端 [public-package.cjs](https://github.com/JinPen-G/Zelo/blob/main/packages/ai-native-server/public-package.cjs)，默认导出只含公共贡献。原86模型、58份迁移和旧混合包完整性检查由[独立 Rental 仓库](https://github.com/JinPen-G/Zelo-rental-core)的固定兼容包保存；现有安装按原迁移账和所选包前进。
