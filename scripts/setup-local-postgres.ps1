param(
  [string]$PostgresBinDir = $env:POSTGRES_BIN_DIR,
  [switch]$Help
)

# 核已安装的 PG 17 客户端；数据库创建、迁移与初始化沿正式入口显式执行。
$ErrorActionPreference = 'Stop'
if ($Help) {
  Write-Output 'ops:postgres:setup [-PostgresBinDir <PG17客户端绝对目录>]'
  Write-Output '只核 psql / pg_dump 主版本；不读取环境文件、安装服务器或执行数据库操作。'
  exit 0
}
try {
  foreach ($tool in @('psql', 'pg_dump')) {
    $program = if ($PostgresBinDir) {
      if (-not [IO.Path]::IsPathRooted($PostgresBinDir)) { throw 'client-directory' }
      Join-Path $PostgresBinDir $tool
    } else { (Get-Command $tool -CommandType Application -ErrorAction Stop).Source }
    $version = & $program '--version'
    if ($LASTEXITCODE -ne 0 -or ($version -join '') -notmatch ('^' + $tool + ' \(PostgreSQL\) 17(?:\.\d+)*(?:\s|$)')) { throw 'client-version' }
    Write-Output $version
  }
  Write-Output 'PostgreSQL 17 客户端已核定。请按 README 为独立空库显式配置 ZELO_PLATFORM_DATABASE_URL，并依次执行 db:generate、db:migrate:deploy、db:initialize。'
  exit 0
} catch {
  [Console]::Error.WriteLine('PG 17 客户端未核定。请安装相同主版本的 psql / pg_dump，并将 POSTGRES_BIN_DIR 设置为受管客户端的绝对目录。')
  exit 1
}
