# 云雀SaaS（Skylark SaaS）

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="packages/platform-admin/public/brand/skylark-bilingual-white.svg">
  <img src="packages/platform-admin/public/brand/skylark-bilingual-black.svg" alt="云雀SaaS Skylark" width="216">
</picture>

**面向自主业务 Core 协同、以 Agent 为主入口的开源多租户企业业务操作系统底座。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/jenssenc/skylark-saas?label=Base&color=0F766E)](https://github.com/jenssenc/skylark-saas/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-339933.svg)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6.svg)](package-lock.json)
[![NestJS](https://img.shields.io/badge/NestJS-10-E0234E.svg)](apps/platform-api/README.md)
[![React](https://img.shields.io/badge/React-19-61DAFB.svg)](apps/platform-admin/README.md)

[English](README.md) | **简体中文**

---

基础模型解决通用推理问题；**云雀SaaS（Skylark SaaS）** 解决智能如何安全、受控、可核验地进入企业真实业务。

云雀SaaS 提供零行业耦合的多租户内核（身份认证、组织 RBAC、跨 Core 对象引用、同事务可靠事件、Model Gateway 与统一前端外壳），让租赁（Rental）、CRM、多式联运／TMS、工单等垂直业务以独立 **Business Core（业务包）** 插装运行。每个安装到云雀SaaS 的 Core 同时承担两重职责：

1. **面向 Agent 的结构化能力扩展包** — 在企业受控配置与标准模板约束下，暴露强类型的 `read / simulate / draft / commit` 能力、领域刚性检查点与版本化审批目标。
2. **面向人的完整业务管理 GUI** — 在同一外壳下与 Agent 主工作台并存（上方 Agent 导航、下方业务管理折叠菜单组、左上角切换 Core 与经营空间、右侧按需展开独立成果侧窗），随时支持审批、监督、手工接管或无 AI 独立运行。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/media/skylark-agent-workbench-dark.png">
    <img src=".github/media/skylark-agent-workbench-light.png" alt="云雀SaaS 工作台" width="100%">
  </picture>
</p>

## 架构设计

```mermaid
flowchart TD
  Actor[人与组织政策 · 目标设定、约束、审批监督与人工接管] --> Workbench[Agent 主工作台 · 目标对话与独立成果工作区]
  Actor --> GUI[业务管理 GUI · 完整传统业务操作]
  Workbench --> Runtime[AI Native Runtime · GoalSpec、有界 PlanGraph、恢复与交付核验]
  Runtime --> Cap[受控能力层 · 能力发现、实时 ACL、版本化审批与 OAuth MCP]
  GUI --> Cap
  Cap --> Cores[自主业务 Core · Rental / CRM / 工单 / 行业扩展包]
  Kernel[云雀SaaS 内核 · 多租户身份、组织 RBAC、CoreObjectReference、可靠事件、Model Gateway、审计]
  Kernel -.统一底座权威.-> Runtime
  Kernel -.统一底座权威.-> Cap
  Kernel -.统一底座权威.-> Cores
```

### 核心工程边界

- **零行业入侵与数据主权**：`platform-*` 与 `core-*` 不包含任何行业表（见[公共 schema](apps/platform-api/prisma/schema.prisma)），零 Core 即可独立编译、运行与源码导出。各 Core 独占自身 PostgreSQL 表、SQL 迁移、计价／状态规则与写库事务。
- **引用 ≠ 权限（`CoreObjectReference`）**：[`CoreObjectReference`](packages/core-contracts/src/reference.ts) 统一跨 Core 对象寻址，但不隐式放行权限。分析态跨 Core 候选线索只读隔离，确认后才沉淀为正式 `CollaborationMapping`；每次跨 Core 读取或事件交接均实时复核源与目标双侧的成员、对象及字段 ACL。
- **刚性护栏内的两级规划**：Core 声明关键业务的刚性检查点（如拆单／建单前必经校验与人工审批），Runtime 在企业收紧后的模板策略内生成有界 DAG（`GoalSpec` → `PlanGraph`），异常变更时仅对未执行子图做局部重规划，原位冻结已提交收据。
- **读写冷热分层与原收据对账**：`read / simulate / draft` 走只读快照与请求级 ACL 投影，保障连续查询与右侧成果区低延迟响应；`Proposal`、Model Gateway 预算单账与 Core `commit` 严格进入 Fencing 租约、CAS、载荷哈希审批绑定与幂等原收据核对（`unknown` 只查原收据，绝不盲目重发）。
- **独立版本锁与可选 AI**：底座与各 Core 通过 `CORE_DEPLOYMENT_LOCK` 独立升级和回退；AI Native 与 OAuth MCP 完全可选，不接通模型时传统 GUI 仍完整可用。

## 仓库目录结构

技术栈：**TypeScript 5.9 · NestJS 10 · React 19 · Vite 8 · Tailwind CSS 4 · UIArc · Prisma 5.22 · PostgreSQL 17**（npm workspaces）。

```text
apps/
  platform-api / platform-admin      # 零 Core 纯净底座 API 与后台宿主
  rental-api   / rental-admin        # Rental 单 Core 宿主
  crm-api      / crm-admin           # CRM 及 Rental+CRM 显式多 Core 组合宿主
  example-tickets-*                  # 最小非租赁 Core 参考宿主（3 表 / 4 页）
packages/
  core-contracts / core-host         # Core 清单、能力/UI/数据接入契约、包校验器与宿主内核
  platform-contracts / platform-*    # 多租户认证、RBAC、可靠事件/自动化、商业配额与 React 公共外壳
  ai-native-* / mcp-server           # 可选 Runtime、Model Gateway、预算单账与 OAuth MCP 服务
  ui-arc / ui-motiq / ui-tablecn     # 设计系统、动效原语与数据表格源码包
  rental-core / crm-core             # 同仓维护的官方业务 Core
  example-tickets-core / example-records-core
clients/
  harness-plugin                     # 客户端 MCP / Harness 接入插件
```

当前 PostgreSQL 交付采用 L1：公共服务、所选 Core 和可选 AI/MCP 共用宿主数据库及原事务。适用宿主可通过 PostgreSQL URL 选择独立空 schema。L2/L3 的分池与跨机能力归 UB-DND 另行交付；仅修改 URL 不能视为已实现这些隔离。

模块入口：[Core 接入手册](packages/core-contracts/README.md) · [公共服务端](packages/platform-server/README.md) · [公共后台外壳](packages/platform-admin/README.md) · [可靠事件与自动化](packages/platform-server/src/modules/automation/README.md) · [通用业务构件](packages/platform-server/src/modules/business-components/README.md) · [AI Native 服务端](packages/ai-native-server/README.md) · [MCP 服务](packages/mcp-server/README.md)。

## 快速启动

前置依赖：**Node.js >= 22.12** · **npm** · **PostgreSQL 17**。

### 1. 启动零 Core 纯净底座

准备 PostgreSQL 17 独立空库（库名匹配 `zelo_platform_*`），在终端设置 `ZELO_PLATFORM_DATABASE_URL`、`AUTH_TOKEN_SECRET`（≥32 字节）与 `SEED_PLATFORM_PASSWORD`（≥8 位字母加数字）。数据库 URL 使用 `postgresql://`；显式选择的 schema 也须为空：

```bash
npm ci
npm run db:generate && npm run build
npm run db:migrate:deploy && npm run db:initialize
npm run dev:platform
```

访问 `http://127.0.0.1:5176`（API `:3091`，默认账号 `platform / admin`），管理租户、RBAC、加密集成与 `/platform/core-packages`。

### 同仓开发 Rental 与 CRM

在根目录 `.env.development.local` 配置本机 `DATABASE_URL`、`AUTH_TOKEN_SECRET` 与 `INTEGRATION_SECRET_KEY`。开发启动绝不自动迁移、初始化或重置存量库：

```bash
npm ci
npm run dev:prepare
npm run dev:migration-status   # 仅在核实备份且明确授权推进数据库时执行 npm run dev:migrate
npm run dev                    # Web: http://127.0.0.1:5175 | API: http://127.0.0.1:3000
```

前端页面经 Vite HMR 热更新；契约、后端源码或迁移变更经编译与包边界校验后自动重启。从 GitHub（`zelo-core` 标签）安装的第三方 Core 按 `<Core ID>-<版本>-<SHA256>` 隔离落盘并通过部署锁装配，不覆盖 `packages/` 源码。完整环境变量与宿主说明见 [apps/platform-api](apps/platform-api/README.md)。

完成同仓 `npm run dev:prepare` 后，`npm run test:payment-provider-currency`、`npm run test:tenant-integration-default`、`npm run test:integration-connectivity` 和 `npm run test:saas-subscription` 分别核对收单币种、原商户与文件依赖、离线探针和订阅。`node --test tests/rental-coupling.test.cjs` 需要首父提交，用来核对 Rental 公共表静态访问和旧 AI 兼容导入的增量。

具备本机 PG17 工具时，`npm run test:saas-foundation` 运行[同仓恢复与租户回归](tests/pg17-workspace-restore.test.cjs)。它自行新建和清理独占集群，核对零 Core、Rental、三 Core 的迁移、恢复和合成在途样本。单 Rental 还原后通过[真实宿主](tests/fixtures/rental-access.cjs)检查开户、首次改密、撤销空间授权、重置管理员密码和冻结租户。Rental 与三 Core 副本还会检查[库存争抢、退款并发及迟到收款](tests/helpers/rental-pg17-contention.cjs)。报文、商户和订单是测试样本，不读取业务库，不验证真实支付和旧发行版迁入。

[退役宿主用例](tests/legacy-checkout)按原相对目录保留为只读文本。旧整库流程、内存租户、原宿主打包和旧本地 Prisma 生成器依赖各自版本的宿主与工具，不能在当前树执行。旧版断言可追溯到[归档前的文件](https://github.com/jenssenc/skylark-saas/tree/55b679071c8b4c4d813f681597071bac0af70377/tests)。恢复单项验证时应先核当前消费者与数据来源，历史结果不计入现行覆盖。AI 历史索引只读原提交的本地 Git 对象，浅检出缺少对象会报错。独立 Rental 的 MCP 身份检查仍需显式指定[配套源码](tests/fixtures/mcp/original-identity.cjs)。

`node --test tests/core-split-db-fault-isolation.test.cjs` 依赖 PATH 中的 PG17 工具和同仓构建。它在单个临时集群中分库应用平台、CRM 和多式联运的迁移，验证 CRM 故障期间的隔离、恢复后附件撤权及平台不可用时的拒绝行为。缺少工具会报错，演练不使用外部数据库连接。

同仓准备完成后，`node --test tests/rental-workspace-clients.test.cjs` 构建 [独立 Rental 后台](apps/rental-admin)、[商户官网](apps/tenant-website)、[企业门户](apps/enterprise-portal)、[客户小程序](apps/miniprogram) 和 [员工小程序](apps/staff-miniprogram)。后台与 PG17 恢复演练复用[同一归档生成的单 Rental 部署锁](tests/helpers/rental-workspace-deployment.cjs)。两个小程序仅供本地预览。五端离线构建不覆盖实页、微信审核、真实交易或正式发布。

[同仓 CI](.github/workflows/rental-development-ci.yml) 设置 `RENTAL_WORKSPACE_VERIFY_IMAGES=1`，用本次提交和同一部署锁构建临时 API、Web 镜像，核对镜像 ID、标签和文件摘要。它在[三组 PG17 恢复](tests/helpers/pg17-workspace-restore.cjs)中的单 Rental 副本上启动这对镜像，经 HTTPS 核对首页和平台首次登录，再用镜像内的 Rental 仓储[回读原收据](tests/fixtures/rental-image-readback.cjs)。订单读取不经过商户界面。测试使用隔离网络、一次性证书和本地套接字，结束后移除临时资源，不推送镜像。

### macOS 启动

在项目目录运行 [start-dev.sh](start-dev.sh)，或在 Finder 双击 [start-dev.command](start-dev.command)：

```bash
./start-dev.sh                       # 同仓组合；保持终端打开，Ctrl+C 停止
./start-dev.sh --check               # 只检查依赖，不读取环境文件
./start-dev.sh --install --prepare   # 首次按根锁安装并准备，然后启动
./start-dev.sh --platform            # 零 Core 公共底座
```

可用 `--api`、`--admin` 单独启动一端，`--root <目录>` 指定另一份完整 PG 检出，`--dry-run` 查看实际目录和命令。脚本补充常见 Node.js 与 Postgres.app 17 工具路径，复用上述宿主配置和原开发检查。安装、准备由对应参数开启，数据库操作沿用原宿主配置与授权。若本地根目录保留旧源码快照，优先使用 Git 登记的 `codex/uxd-wave-one` 集成树，其次选择仍在登记的 `codex/postgresql-migration-032` 工作树。

## 开发与接入新 Core

无需修改 `platform-*` / `core-*` 底座源码，完整步骤见 [五步快速接入手册](packages/core-contracts/README.md#五步快速接入)：

1. **清单与独立迁移**：用 `create.js` 生成脚手架或参照 [example-tickets-core](packages/example-tickets-core/README.md) 声明 `core.manifest.json`、权限点与独立 SQL 迁移。
2. **领域服务与同源 OpenAPI**：复用宿主身份／ALS 与同事务事件交接，由单一 Schema 生成输入校验与 `openapi.json`。
3. **页面与可选 AI 能力**：通过 `@rental-os/platform-admin/core` 的 `CorePage` / `CoreList` / `useCoreForm` 接入外壳（遵循 [UI 与 token 规范](packages/platform-admin/src/core/README.md#ui-与-token-接入)），按需声明受控 AI 能力与标准模板。
4. **包校验与两级授权**：使用 `check.js` 校验 `.tgz` 产物零违规，写入 `CORE_DEPLOYMENT_LOCK` 并完成“SaaS 租户开通 → 租户成员分配”两级授权。

```bash
npm run build -w @rental-os/core-contracts
node packages/core-contracts/dist/capabilities.js --query SaveButton --json
node packages/core-contracts/dist/check.js <Core目录> --host <宿主版本JSON> --json
npm run export:platform -- --repo . --repository https://github.com/jenssenc/skylark-saas --commit <完整SHA> --out skylark-saas-platform.tgz
```

## 验证与兼容约定

日常主线 CI 使用触发提交的完整 SHA，覆盖零 Core、公共 AI、工单 AI/MCP、同仓三 Core 的 PG17 宿主和五个 Rental 客户端入口。固定独立 Rental 组合与跨正式 PG17 Release 升级通过手动工作流参数选择，继续核验完整 SHA、版本、Tag、真实 Release 和原迁移。[底座与发行升级](.github/workflows/zelo-platform-ci.yml) · [同仓与固定双仓宿主](.github/workflows/rental-development-ci.yml) · [客户端入口](.github/workflows/zelo-client-ci.yml)

- **静态与构建校验**：`npm run lint` · `npm run build` · `npm run contract:validate` · `npm run dto:validate` · `node scripts/check-selected-prisma-types.cjs --mode <platform|rental|rental-ai>` · 独立打包与部署规程见 [scripts/ops/deployment](scripts/ops/deployment/README.md)。
- **发行与包名兼容**：内部 workspace 包作用域与部署锁元数据保持既有兼容约定，保障存量安装与独立升级（详见[稳定发行来源](packages/core-contracts/README.md#stable-release-source)）。

## 贡献、安全与许可

- **开发协作**：请保持底座零行业耦合（`platform-*` 与 `core-*` 不得反向依赖具体业务 Core）；使用 AI 编码工具前须先阅读 [AGENTS.md](AGENTS.md)（[CLAUDE.md](CLAUDE.md)）。
- **安全报告**：鉴权、跨租户隔离、凭据或 Core 越权问题请通过 **GitHub Private Vulnerability Reporting** 私密提交，切勿开启公开 Issue。
- **开源许可**：自有公开源码与文档采用 **[MIT License](LICENSE)**。第三方组件保留原许可：[UIArc](packages/ui-arc/LICENSE) · [Motiq](packages/ui-motiq/LICENSE) · [Tablecn](packages/ui-tablecn/README.md) · [Animate UI](packages/platform-admin/src/components/animate-sidebar/LICENSE.md)。
