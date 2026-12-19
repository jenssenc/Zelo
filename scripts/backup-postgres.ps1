param(
  [string]$Root,
  [string]$Files,
  [string]$Output,
  [string]$Maintenance,
  [switch]$Quiesced,
  [switch]$Help
)

# 原生 PG 备份只经公共入口办理；密钥与连接只取显式进程配置，不接受口令参数。
$ErrorActionPreference = 'Stop'
$node = (Get-Command 'node' -CommandType Application -ErrorAction Stop).Source
$entry = Join-Path $PSScriptRoot 'ops/platform-backup.cjs'
if ($Help -or (-not $Root -and -not $Files -and -not $Output -and -not $Maintenance)) {
  & $node $entry '--help'
  exit $LASTEXITCODE
}
if (-not $Root -or -not $Files -or -not $Output -or -not $Maintenance -or -not $Quiesced) {
  [Console]::Error.WriteLine('备份需固定 Root、独占 Files、新 Output、Maintenance 引用及显式 Quiesced。先停止应用写入和外部派发。')
  exit 2
}
& $node $entry 'backup' '--root' $Root '--files' $Files '--output' $Output '--maintenance' $Maintenance '--quiesced'
exit $LASTEXITCODE
