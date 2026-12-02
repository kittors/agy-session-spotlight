param(
  [switch]$KeepSettings
)

$ErrorActionPreference = "Stop"

$PluginName = "agy-session-spotlight"
$TargetDir = Join-Path (Join-Path (Join-Path (Join-Path $env:USERPROFILE ".gemini") "config") "plugins") $PluginName
$DataDir = Join-Path (Join-Path (Join-Path (Join-Path $env:USERPROFILE ".gemini") "antigravity") "plugin_data") $PluginName

if (Test-Path $TargetDir) {
  Remove-Item -Path $TargetDir -Recurse -Force
  Write-Host "Removed plugin directory: $TargetDir"
} else {
  Write-Host "Plugin directory not found: $TargetDir"
}

if (-not $KeepSettings -and (Test-Path $DataDir)) {
  Remove-Item -Path $DataDir -Recurse -Force
  Write-Host "Removed plugin data: $DataDir"
} elseif ($KeepSettings) {
  Write-Host "Kept user settings: $DataDir"
}
