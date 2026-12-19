# T02与T48原身份来源

本组落实MM21/25的两个R0来源：T02当前client主体候选、T48公共身份/权限查看与Core关系交集。只在原事务读取既有表，不创建主体、权限申请、Task、操作账或Runtime，不修改工具定义、发布器和原权限写入口。

## 原入口与直接消费者

| 本组文件 | 生产者 → 当前消费者 |
| --- | --- |
| [index.ts](index.ts)、[boundary.ts](boundary.ts) | 原Guard/ALS及Core `authorizeIn` → [withMultimodalNative](../../src/postgres.ts)核原仓储/Native → 有生命周期的普通读取与工具参加者；不打开事务 |
| [client-parties.ts](client-parties.ts) `withClientPartySourceIn` | 原client当前 `orders:self` → MM02本人客户成员/岗位 → `resolve`普通读取及冻结[common/ports.ts](../common/ports.ts)的`clientParties.resolveIn` → 原[resolveParty](../common/parties.ts)/T02 |
| [client-postgres.ts](client-postgres.ts) | 原`multimodal_customer_members`、`multimodal_parties`、`multimodal_enterprises` → 同次SQL里的有限页和COUNT；仅返回原[PartyCandidate](../common/contracts.ts)字段 |
| [permission-identity.ts](permission-identity.ts) `withPermissionIdentitySourceIn` | 正式`@rental-os/platform-server/principal`的`lockRead`及`/identity`的`assertTenantManagementPermission/findUserByIdInPostgresTransaction` → 单目标当前身份/原Core分配 → `read`及`identity.readIn` → 原[T48差异准备](../common/permissions.ts) |
| [permission-relations.ts](permission-relations.ts) | 原[withCommonCoreSourcesIn](../common/core-sources.ts)/[boundedMemberReadsIn](../common/bounded-members.ts) → 原[MultimodalService.members](../../src/service.ts)、[customerMembers](../../src/directory.ts) → 本次目标关系及修订；不复制MM02岗位规则 |

本组共7文件。唯一写区为本目录；既有common/operator/customer-assistant、后台和中心源码均未改。规则采用当前51工具清单，T02/T48保持原编号与R0身份。

现场基线HEAD及本阶段回读远端为`7feb1bb359201fe4640a53518d84e7b55bd67fa6`，本组为其上的未暂存新文件，不在该提交中。6个源码固定组合SHA-256为`7dccecb8d1aa98805433b907a03e3508614bb543bc819a15185daa39487c6b6d`：按仓库相对路径排序，以`路径 + NUL + 文件SHA-256`逐行LF连接后再计算摘要，不含本说明。

## T02当前客户主线

`withClientPartySourceIn({native,store,principal,authorizeIn}, work)`提供两个同源方法：普通调用`source.resolve(PartyResolveInput)`，工具调用`source.clientParties.resolveIn(call,input)`。`principal`必须是当前client本人；后者还核原AiExecutionContext的tenant/user/client、原Native、取消信号和原Task复权。两者都申请原`orders:self`业务读取权，不能由模型输入用户、企业列表或旧任务上下文授权。

查询仅覆盖本人当前有效MM02客户成员关系：`customer`限定请求企业和客户本人关系；`enterprise`只列该本人客户关系关联的已开通/暂停企业。原岗位为administrator/business/finance/viewer时可读取这些最小主体字段，不因此取得报价、委托、计划或资金办理权；写入仍回原领域服务。组织客户和个人客户都必须有正式当前成员关系，联系人、同名、地址簿、公共企业展示或曾下单均不补关系。

请求支持原ID、名称、精确信用代码；每页最多20条，稳定按原ID排序。名称候选须人工明确选择，不自动关联。SQL先带tenant/user/成员状态/岗位及JSON与原索引一致性筛选，再在同一CTE计算COUNT和分页，`total/hasMore`仅代表该受权集合；信用代码也在SQL内精确筛选，不先截页再伪报总数。多条本人客户关系关联同一企业时使用EXISTS，企业不重复计数。ID读取只允许offset=0。

查询只投影法律主体最小字段，无联系人、电话、地址、账户或材料证据。返回前复读相同有限页和COUNT；关系撤销、删除、主体版本或集合变化时拒绝原候选。原Core当前身份/权限另在读取前后及参加者退出前复验。

`kind=carrier`明确拒绝：MM02客户成员不授权本企业私有合作承运商名录，现有冻结合同也没有可复权的client承运关系引用。T02的customer/enterprise主线可独立接通；需查实际订单承运方时继续原订单/报价工具。若中心扩client承运候选，应由原订单/合同对象提供当前客户可见关系和字段投影，不能把全部operator目录接入本口，也不能以空页宣称已接通。

## T48只读准备

`withPermissionIdentitySourceIn`在上述绑定上另接原公共`identities`、`principals`实例和1～50的`maxMemberRows`，提供普通`read(PermissionChangeInput)`及原`CommonIdentityPermissionSources.readIn`。当前来源只接受operator本人：

1. 原公共`PlatformPrincipalAuthority.current/lockRead/revalidate`核会话、tenant和账号。原`assertTenantManagementPermission(...,"system:user:manage",native)`核公共基础账号查看权，企业管理员、政府读权和AI工具发布本身不产生该权限。
2. 原MM02成员服务核当前人对本次企业/客户组织的读取范围和岗位，并核目标关系修订。已有关系限定其当前版本；新成员准备仅接受明确目标ID及expectedRelationRevision=0，仍须公共目标可见。原有界成员参加者超限整体拒绝，不截断后推断最后一名管理员。
3. [平台事实端口](../../src/platform-facts.ts)按租户和单个目标 ID 读取 `identity.permission_target`。宿主限定本租户普通用户并投影其 MM 成员分配。核对目标后调用正式单账号 PostgreSQL 身份出口。原身份仓储负责角色合并、停用角色和继承，匹配仅用正式[hasEffectivePermission](../../../platform-server/src/permission-match.ts)。返回的权限严格限定本次 add/remove 中至多 20 项，保留原 roleIds。
4. 用公共 `MemberCoreAssignmentSchema` 核对租户、Core、用户及修订。`coreAssigned` 只表示原成员分配状态。当前目标资料和业务关系再次读取并比较，公共查看权同时复验。
5. `sourceRevision`是本次原身份最小投影、原分配修订和业务关系的确定性摘要，无新持久版本。snapshot的audience是本次已核成员关系的用途投影，不创建目标登录身份；普通client不能调用此管理来源。

原[公共管理规则](../../../platform-server/src/modules/platform/platform-identity.repository.ts)的`assertTenantManagementPermission`只支持全租户范围的已获权账号管理者或原平台管理员；本参加者没有扩展到组织子树的单目标身份查看。已有[账号管理列表](../../../platform-server/src/modules/platform/platform-management.repository.ts)具备组织树过滤，但不能作为工具全量读后筛选的替代。若要支持该有限岗位，最小公共接点为同Native的单目标`tenant/actor/target/permission`当前可见性证明，复用原组织范围算法；中心统一协调公开该口。

原`findUserByIdInPostgresTransaction`仅返回活跃账号；停用/不可读目标返回null，由原T48显示unavailable，不能假定其权限为空或恢复成功。原Task/委托受影响列表没有当前有界公开来源，`taskImpactsIn`仍缺省，原消费者明确显示not_connected；不返回虚假空列表。差异结果仍为`persisted=false/executable=false`，所有角色/成员写入和批准留原人工页面。

## 中心装配

中心在原`CommonToolAuthority.withCall`同Native回调内，将当前原仓储、principal与原Core授权参加者交本组。回调内使用来源，返回后不能保存来源实例继续调用：

```ts
await withClientPartySourceIn(binding, async ({ clientParties }) => {
  return consumeOriginalCommonCall({ ...originalCall, clientParties });
});
await withPermissionIdentitySourceIn({ ...binding, identities, principals, maxMemberRows }, async ({ identity }) => {
  return consumeOriginalCommonCall({ ...originalCall, identity });
});
```

示例中的`consumeOriginalCommonCall`指原withCall已经持有的回调，不是新增API。普通业务在同一原事务内改用`resolve/read`。工具发布、资源、Gateway字段外发、Core源装配仍由原common参加者负责；本组只补真实源。无需修改common签名，中心只需给其现有`clientParties/identity`赋值；包出口、注册和宿主由中心维护。输入/续办缺口属于前一后台任务阶段，不阻断本组普通来源。

## 必要验证与边界

2026-12-05，原[check-selected-prisma-types.cjs](../../../../scripts/check-selected-prisma-types.cjs)内存入口，根`ai/identity-sources/index.ts`，只读主仓node_modules，原公开AI schema贡献组合：TypeScript5.9.3/Prisma5.22.0，roots=1、sources=1478、diagnostics=0、diskOutputs=0。schema SHA-256为`c41fa2ace0a829eb729452caecda9935647b18950c0c2490cd3d1b757cc4436a`。首轮发现并修复本组targetAudience未显式收窄问题。

短stdin内存冒烟经原离线preload，实际加载本组、原MM02仓储/服务、原common工具/权限准备、`PlatformIdentityRepository`及权限匹配。验证T02本人候选/可信分页、跨audience与未授权carrier拒绝、结束后不可复用，以及T48被询权限/原角色投影、原差异准备不写、公共权或Core关系撤销拒绝；writes=0、SQL读取调用33次、外部调用0、落盘输出0。首次冒烟修正了fixture缺client access和多余成员字段，未放宽正式schema。Native查询和当前会话围栏使用有界内存fixture，未执行SQL引擎或真实Auth/数据库。

补齐T02信用代码索引与JSON一致性后，仅复验受影响T02；客户及企业两种查询投影通过，SQL读取调用6次，写入/外部调用/落盘输出均为0。19个模块相对链接和本组格式核对通过；本任务临时定位不存在，无需清理他人文件。

本组提供可接普通业务及原工具的实际来源；未证明真实宿主、实际SQL分页/隔离、正式工具发布、Task/Gateway或MM21/MM25全量验收。无新表/迁移、测试脚本/框架、服务、浏览器、真实HTTP/模型操作，未stage/commit/push；临时目录仅作为离线守卫的禁止落盘定位，没有创建。
