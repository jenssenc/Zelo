#!/bin/bash
# macOS/Linux 开发入口：复用原 npm 启动与关闭流程，不执行数据库迁移或初始化。
# 只读取源码与工具元数据；配置加载和业务检查仍由原宿主负责。
set -euo pipefail

usage() {
  cat <<'HELP'
用法：./start-dev.sh [选项]

默认启动同仓 Rental、CRM 与已选入的多式联运 Core。
  --platform       启动零 Core 公共底座
  --api            只启动 API
  --admin          只启动管理前端
  --root 目录      显式指定 PostgreSQL 项目目录（相对当前终端目录）
  --install        先按 package-lock.json 执行 npm ci
  --prepare        先执行原开发准备命令，生成本机 Client 和构建产物
  --check          只检查锁定依赖，不加载环境文件或启动服务
  --dry-run        只显示源码目录和命令，不安装、构建或启动
  -h, --help       显示帮助

示例：
  ./start-dev.sh
  ./start-dev.sh --install --prepare
  ./start-dev.sh --platform
  ./start-dev.sh --root .worktrees/zelo-uxd-wave-one --check

macOS 可双击同目录的 start-dev.command。保持终端打开，按 Ctrl+C 停止。
默认使用脚本所在目录；旧源码快照优先选择 Git 登记的
codex/uxd-wave-one 集成工作树，其次选择 PG 专项树。可用 --root 指定其他 PG 检出。
HELP
}

fail() { printf '[Zelo] %s\n' "$*" >&2; exit 1; }

profile=workspace
service=all
requested_root=
install=0
prepare=0
check_only=0
dry_run=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --platform) profile=platform ;;
    --api)
      [[ "$service" != admin ]] || fail '--api 与 --admin 不能同时使用。'
      service=api ;;
    --admin)
      [[ "$service" != api ]] || fail '--api 与 --admin 不能同时使用。'
      service=admin ;;
    --root)
      [[ $# -ge 2 && -n "$2" ]] || fail '--root 后须指定项目目录。'
      requested_root=$2
      shift ;;
    --install) install=1 ;;
    --prepare) prepare=1 ;;
    --check) check_only=1 ;;
    --dry-run) dry_run=1 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "未知选项：$1。请运行 ./start-dev.sh --help。" ;;
  esac
  shift
done
[[ "$check_only" == 0 || ( "$install" == 0 && "$prepare" == 0 ) ]] ||
  fail '--check 不能与 --install 或 --prepare 同时使用。'

# Finder 启动的终端未必载入用户 PATH；保留已有工具选择，仅补常见安装目录。
for bin in "${HOME}/.local/node/current/bin" "${HOME}/.volta/bin" \
  /opt/homebrew/opt/node@22/bin /opt/homebrew/bin \
  /usr/local/opt/node@22/bin /usr/local/bin; do
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    if [[ -x "$bin/node" && -x "$bin/npm" ]]; then export PATH="$bin:$PATH"; fi
  fi
done
command -v node >/dev/null 2>&1 || fail '未找到 Node.js，请先安装 Node.js 22.12 或更高版本。'
command -v npm >/dev/null 2>&1 || fail '未找到 npm，请修复 Node.js 安装。'
node -e 'const [a,b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || a === 22 && b >= 12 ? 0 : 1);' ||
  fail '本项目要求 Node.js 22.12 或更高版本。'

postgres_bin=/Applications/Postgres.app/Contents/Versions/17/bin
if [[ -d "$postgres_bin" ]]; then export PATH="$postgres_bin:$PATH"; fi
script_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

# 旧根目录按固定分支顺序选择已登记的 PG 检出，配置仍由所选宿主管理。
project_dir="$(node - "$script_dir" "$requested_root" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [base, explicit] = process.argv.slice(2);
function postgresSource(directory) {
  try {
    const metadata = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const schema = fs.readFileSync(path.join(directory, 'apps/platform-api/prisma/schema.prisma'), 'utf8');
    return /datasource\s+\w+\s*\{[^}]*\bprovider\s*=\s*"postgresql"/u.test(schema)
      && ['dev', 'dev:check', 'dev:prepare', 'dev:platform'].every(name => typeof metadata.scripts?.[name] === 'string')
      && fs.statSync(path.join(directory, 'scripts/dev-workspace.cjs')).isFile()
      && fs.statSync(path.join(directory, 'scripts/ops/local-dev-preflight.cjs')).isFile();
  } catch { return false; }
}
try {
  let directory;
  if (explicit) {
    directory = fs.realpathSync(path.resolve(explicit));
    if (!postgresSource(directory)) throw Error('--root 须指向具备原开发入口的 PostgreSQL 项目。');
  } else if (postgresSource(base)) directory = fs.realpathSync(base);
  else {
    const records = execFileSync('git', ['-C', base, 'worktree', 'list', '--porcelain', '-z'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0\0');
    for (const branch of ['codex/uxd-wave-one', 'codex/postgresql-migration-032']) {
      const record = records.find(value => value.split('\0').includes('branch refs/heads/' + branch));
      const field = record?.split('\0').find(value => value.startsWith('worktree '));
      const candidate = field?.slice(9);
      if (!candidate || !postgresSource(candidate)) continue;
      directory = fs.realpathSync(candidate);
      break;
    }
    if (!directory) throw Error('当前目录是旧源码，未找到登记的 PG 集成树；请用 --root 指定完整 PostgreSQL 检出。');
  }
  process.stdout.write(directory);
} catch (error) {
  const message = error.code === 'ENOENT' ? '项目目录或 Git 未找到，请核对 --root。'
    : error.status !== undefined ? '无法读取 Git 工作树登记，请用 --root 指定 PostgreSQL 项目目录。' : error.message;
  process.stderr.write('[Zelo] ' + message + '\n');
  process.exitCode = 1;
}
NODE
)"
cd -- "$project_dir"
printf '[Zelo] 源码目录：%s\n' "$project_dir"
if [[ "$project_dir" != "$script_dir" ]]; then
  if [[ -n "$requested_root" ]]; then
    printf '[Zelo] 使用 --root 指定的 PostgreSQL 源码。\n'
  else printf '[Zelo] 脚本所在目录为旧源码快照，使用已登记的 PostgreSQL 工作树。\n'; fi
fi

start_script=dev
if [[ "$profile" == platform ]]; then start_script=dev:platform; fi
if [[ "$service" != all ]]; then start_script="$start_script:$service"; fi

show_plan() {
  if [[ "$install" == 1 ]]; then printf '[Zelo] npm ci\n'; fi
  if [[ "$profile" == platform ]]; then
    printf '[Zelo] node scripts/ops/local-dev-preflight.cjs platform %s\n' \
      "$(if [[ "$check_only" == 1 ]]; then printf check; else printf repair-links; fi)"
  else printf '[Zelo] npm run dev:check\n'; fi
  if [[ "$prepare" == 1 ]]; then
    if [[ "$profile" == platform ]]; then printf '[Zelo] npm run db:generate\n';
    else printf '[Zelo] npm run dev:prepare\n'; fi
  fi
  if [[ "$check_only" == 0 ]]; then printf '[Zelo] npm run %s\n' "$start_script"; fi
}
if [[ "$dry_run" == 1 ]]; then show_plan; exit 0; fi

if [[ "$install" == 1 ]]; then npm ci; fi
[[ -d node_modules ]] || fail '当前源码目录缺少依赖，请先用 --install --prepare，或在该目录按 README 执行 npm ci。'
if [[ "$profile" == platform ]]; then
  if [[ "$check_only" == 1 ]]; then
    node - <<'NODE'
try {
  const result = require('./scripts/ops/local-dev-preflight.cjs').dependencyCheck('platform');
  console.log(JSON.stringify(result));
  if (result.missingLinks.length) throw Error('缺少本树 workspace 链接；正常启动会沿原预检补齐，或按根锁重装依赖。');
} catch (error) { console.error(error.message); process.exitCode = 1; }
NODE
  else node scripts/ops/local-dev-preflight.cjs platform repair-links; fi
else npm run dev:check; fi
if [[ "$check_only" == 1 ]]; then exit 0; fi
if [[ "$prepare" == 1 ]]; then
  if [[ "$profile" == platform ]]; then npm run db:generate;
  else npm run dev:prepare; fi
fi

printf '[Zelo] 运行 %s，保持终端打开；按 Ctrl+C 正常停止。\n' "$start_script"
if [[ "$profile" == platform ]]; then
  printf '[Zelo] 默认管理端 http://127.0.0.1:5176/login，API :3091；以宿主配置和就绪日志为准。\n'
else printf '[Zelo] 默认管理端 http://127.0.0.1:5175/login，API :3000；以宿主配置和就绪日志为准。\n'; fi
# exec 保留原 npm/宿主的终端信号与退出码，不另建后台进程或终止其他工作树。
exec npm run "$start_script"
