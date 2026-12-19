# Zelo 重装系统后环境恢复与分支交接清单（2026-12-18）

本文件用于操作系统重装后，协助接手开发 AI 快速恢复 Zelo 本地仓库、各并行开发线工作树、依赖环境与私有本地资料。本文件不包含任何密钥、凭据或业务数据。

## 1. GitHub 仓库地址

- 正式地址：`https://github.com/jenssenc/Zelo.git`
- 说明：原 `JinPen-G/Zelo.git` 已重定向至此，重装后请直接克隆新地址。

## 2. 远端保留的 12 条分支清单（重装前全量核对并已同步）

GitHub 上 74 条已合并或过时的历史分支已清理完毕，当前远端仅保留以下 12 条分支（均已通过 `git ls-remote --heads origin` 验证）：

| 开发线 / 角色 | 远端分支名 | 基准提交 SHA | 建议本地工作树目录 | 说明与当前现场 |
| --- | --- | --- | --- | --- |
| 稳定主线 | `main` | `26187b6ff8644e973c5309569addb44add121d56` | `D:\工作文件\Zelo`（主仓） | 公开稳定基线，未改动 |
| 底座 PM 最新集成代码 | `codex/zelo-032-integration-20261215` | 本提交父节点 `9c72a232f0913bca982b6dadcf50861454752776`（含本文件为最新 HEAD） | `%USERPROFILE%\.codex\worktrees\zelo-pm\Zelo` | 主仓 0.3.2 岗位助手与多业务集成代码（含 Rental + CRM 0.1.26 + Shell 与激活脚本最新改动） |
| 底座 Dev2（UXD 第一轮） | `codex/uxd-wave-one` | `dd1acac334ce7027f4687b7e3006a1edfbb69479` | `%USERPROFILE%\.codex\worktrees\zelo-uxd-wave-one\Zelo` | UXD 第一轮六包页面焕新实现，已同步 12-17 首页工作台与样式在制代码 |
| 底座 Dev1（纯底座性能优化） | `codex/platform-only-performance-032` | `4cad7056527e52f2bf76ce722be2615ff1dce898` | `%USERPROFILE%\.codex\worktrees\zelo-platform-only\Zelo` | 纯底座热路径性能优化（含 12-17 全部 10 个最新提交） |
| 底座 Dev1（含 Rental 性能优化） | `codex/platform-performance-032` | `99516cdbd60fa39b2fb4b860a7b36f762811e812` | `%USERPROFILE%\.codex\worktrees\zelo-platform-performance\Zelo` | 含 Rental 报价与库存热路径性能优化，已同步 4 处在制改动 |
| 多式联运 Core | `codex/multimodal-core` | `ccc9d19364f93d82fe4247f8b81ce29e8b525d64` | `D:\工作文件\Zelo\.worktree\multimodal-core` | 多式联运 Core 与官网最新在制代码（含结单、费用、助手等 689 处改动，对应 PR #51） |
| CRM Core（AI 研究任务） | `codex/crm-lead-task-disposition` | `547da9070493ccab36e287fc57d536f01930b957` | `D:\工作文件\Zelo\.worktree\crm-lead-task-disposition` | CRM 研究 Step 与原生任务在制代码（已补交 11 处改动） |
| Rental Core（企业租金现金） | `codex/rental-corporate-rent-cash` | `3821b8759264b909fc3b10347db605cee4b7259e` | `D:\工作文件\Zelo\.worktree\rental-industry-templates` | 企业原核销资产租金现金归属（对应 PR #48） |
| 多 Agent 协作（MA） | `codex/multi-agent-collaboration` | `0bc4bd4fef7f0fb3459cc5e36385695bf1b6afe4` | `D:\工作文件\Zelo\.worktree\multi-agent-collaboration` | 协作网关与续租输入在制代码（已补交 7 处改动） |
| 外部客户注册（EC） | `codex/external-client-registration` | `9da7f6231f2fa1ab1d46c69cb49d16e75e2816a1` | `%USERPROFILE%\.codex\worktrees\external-client-registration\Zelo` | 外部客户注册与门户候选分支（暂停待恢复） |
| 车队进件 Core（FIC） | `codex/fleet-intake-core` | `f4e0b49d04402ba200bdf245951f087cdbb20f85` | `D:\工作文件\Zelo\.worktree\fleet-intake-core` | 车队进件 Core 分支 |
| 历史工作树在制备份 | `codex/agent-first-navigation-wip-20261218` | `add6f95cb7cce167f922bfd2efd25ed80c1e765f` | 按需只读查阅，不默认建树 | 备份原 `monorepo-core-development` 中 12-13 留存的 519 处 Rental 任务中心与 AI 助手在制改动 |

## 3. 重装后 AI 接手恢复步骤

1. **核实基础环境**：确认 Git、Node.js（建议 v24 LTS）、npm、MySQL 已安装并可用。
2. **确认主仓已克隆并对齐远端**：
   ```powershell
   git clone https://github.com/jenssenc/Zelo.git D:\工作文件\Zelo
   cd D:\工作文件\Zelo
   git fetch origin --prune
   ```
3. **核对本地备份已归位**（以下文件不在 GitHub 中，需由负责人从本地备份拷回）：
   - `D:\工作文件\Zelo\docs\`（私有四册专项文档与历史归档，`AGENTS.md` 要求永不提交到 GitHub）
   - `D:\工作文件\Zelo\.env` 与 `D:\工作文件\Zelo\.env.development.local`
   - `%USERPROFILE%\.codex\visualizations\`（UXD 17 批设计画册与 PNG 原图）
   - `%USERPROFILE%\.codex\memories\`、`memories_v2\`、`skills\`（Codex 跨会话记忆与技能）
   - 本地 MySQL 数据库导入（如负责人有导出的 `.sql` 备份）
4. **按当前要推进的开发线创建独立工作树**（先问清或按负责人指定的开发线建树，不要把未合并分支强行合到 `main`）：
   ```powershell
   git worktree add "$env:USERPROFILE\.codex\worktrees\zelo-pm\Zelo" codex/zelo-032-integration-20261215
   git worktree add "$env:USERPROFILE\.codex\worktrees\zelo-uxd-wave-one\Zelo" codex/uxd-wave-one
   git worktree add "$env:USERPROFILE\.codex\worktrees\zelo-platform-only\Zelo" codex/platform-only-performance-032
   git worktree add "$env:USERPROFILE\.codex\worktrees\zelo-platform-performance\Zelo" codex/platform-performance-032
   git worktree add "D:\工作文件\Zelo\.worktree\multimodal-core" codex/multimodal-core
   git worktree add "D:\工作文件\Zelo\.worktree\crm-lead-task-disposition" codex/crm-lead-task-disposition
   git worktree add "D:\工作文件\Zelo\.worktree\rental-industry-templates" codex/rental-corporate-rent-cash
   git worktree add "D:\工作文件\Zelo\.worktree\multi-agent-collaboration" codex/multi-agent-collaboration
   ```
5. **安装依赖与核对文档现场**：
   - 在需要运行或构建的工作树中按锁文件安装依赖（`npm ci`）。
   - 完整阅读根目录 `AGENTS.md`、`README.md` 及本地 `docs\文档导航.md`。
   - 逐条阅读各活跃专项最新的“协作接续”确认精确断点，再继续开发或按负责人指示进行分支整合：
     - 底座总专项：`docs\平台底座\PE-Zelo底座发展总专项\PE-Zelo底座发展总专项-协作接续.md`
     - UXD 焕新：`docs\平台底座\UXD-前端设计与工作体验升级\UXD-前端设计与工作体验升级-协作接续.md`
     - AGW（当前暂停等 Dev1 性能优化）：`docs\平台底座\AGW-Agent主导工作平台\AGW-Agent主导工作平台-协作接续.md`
     - 多式联运 Core：`docs\Core包\多式联运 Core\MM-多式联运公共信息服务\MM-多式联运公共信息服务-协作接续.md`
     - CRM Core：`docs\Core包\CRM Core\CRM-客户关系管理\CRM-客户关系管理-协作接续.md`
     - Rental Core：`docs\Core包\Rental Core\REX-租赁行业扩展\REX-租赁行业扩展-协作接续.md`

## 4. 恢复与后续开发纪律

- 严格遵守根目录 `AGENTS.md`：禁止强制添加或推送 `docs/` 私有文档；禁止擅自合并未验收分支到 `main`；禁止擅自恢复处于暂停状态的专项（如 AGW、EC、CAT-GOV、AGC）。
- 当前 5 条主要在制线彼此独立，后续何时整合、先推哪条线，以负责人恢复环境后的最新指令为准。
- 环境全部恢复且确认不再需要本文件后，可在后续集成时清理本临时交接文件。
