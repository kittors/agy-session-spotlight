param(
  [switch]$Link
)

$ErrorActionPreference = "Stop"

$SrcDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginName = "agy-session-spotlight"
$PluginsRoot = Join-Path (Join-Path (Join-Path $env:USERPROFILE ".gemini") "config") "plugins"
$TargetDir = Join-Path $PluginsRoot $PluginName

if (-not (Test-Path $PluginsRoot)) {
  New-Item -ItemType Directory -Path $PluginsRoot -Force | Out-Null
}

if (Test-Path $TargetDir) {
  Remove-Item -Path $TargetDir -Recurse -Force
}

if ($Link) {
  New-Item -ItemType SymbolicLink -Path $TargetDir -Target $SrcDir | Out-Null
  Write-Host "Installed (symlink mode): $TargetDir -> $SrcDir"
} else {
  New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
  $Entries = @("plugin.json", "package.json", "LICENSE", "README.md", "README_ZH.md", "assets", "lib", "sidecars", "styles")
  foreach ($Entry in $Entries) {
    $SourcePath = Join-Path $SrcDir $Entry
    if (Test-Path $SourcePath) {
      Copy-Item -Path $SourcePath -Destination $TargetDir -Recurse -Force
    }
  }
  Get-ChildItem -Path $TargetDir -Recurse -Force -Filter ".DS_Store" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  Write-Host "Installed to: $TargetDir"
}

Write-Host ""
Write-Host "Next steps:"
Write-Host "1. Antigravity discovers $TargetDir automatically without editing config.json."
Write-Host "2. Toggle Session Spotlight anytime in Antigravity -> Customizations."
Write-Host "3. For CSS-only highlighting with agy-powertools, see styles/powertools-custom.css."
