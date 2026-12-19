param(
  [string]$Root,
  [string]$Files,
  [string]$BackupFile,
  [string]$Sha256,
  [string]$Maintenance,
  [switch]$Isolated,
  [switch]$Help
)

# 恢复使用相同固定归档、原摘要和专用空目标；unknown 不覆盖目标或自动重试。
$ErrorActionPreference = 'Stop'
$node = (Get-Command 'node' -CommandType Application -ErrorAction Stop).Source
$entry = Join-Path $PSScriptRoot 'ops/platform-backup.cjs'
if ($Help -or (-not $Root -and -not $Files -and -not $BackupFile -and -not $Sha256 -and -not $Maintenance)) {
  & $node $entry '--help'
  exit $LASTEXITCODE
}
if (-not $Root -or -not $Files -or -not $BackupFile -or -not $Sha256 -or -not $Maintenance -or -not $Isolated) {
  [Console]::Error.WriteLine('恢复需同版 Root、独占空 Files、Input、固定 Sha256、Maintenance 引用及显式 Isolated。源/目标连接和密钥分别取原进程配置。')
  exit 2
}
& $node $entry 'restore' '--root' $Root '--files' $Files '--input' $BackupFile '--sha256' $Sha256 '--maintenance' $Maintenance '--isolated'
exit $LASTEXITCODE
