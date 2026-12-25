# End-to-end checks using two local releases and disposable copies.
# Run after desktop:release. Does not install or launch either release.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$project = Split-Path -Parent $PSScriptRoot
$verify = Join-Path $PSScriptRoot 'verify-windows-upgrade.ps1'
$release = Join-Path $project 'dist-installer'
$portable = Join-Path $project 'dist-windows'

function Assert-LunhuiRejected([hashtable]$Options, [string]$Expected) {
  try { $null = & $verify @Options }
  catch {
    if ($_.Exception.Message -notlike "*$Expected*") { throw }
    Write-Output "Rejected as expected - $Expected"
    return
  }
  throw "Should have rejected - $Expected"
}

$pass = & $verify
if (!$pass.DowngradeBlocked -or !$pass.PortableMatches -or $pass.InstallExecuted) { throw 'Incomplete validation' }
$pluginNames = @('JS-Slash-Runner.zip','ST-Prompt-Template.zip')
foreach ($build in $pass.From,$pass.To) {
  $expected = @('lunhui.exe','WebView2Loader.dll','static\packs.txt')
  if ([version]$build.Version -ge [version]'0.19.0') {
    $expected += @($pluginNames | ForEach-Object { "static\plugins\$_" })
  }
  if (Compare-Object $expected $build.Files.File -CaseSensitive) { throw "Unexpected files in $($build.Version)" }
}
Write-Output "Verified $($pass.From.Version) -> $($pass.To.Version)"
$old = Join-Path $project "dist-installer-archive\$($pass.From.Version)"
Assert-LunhuiRejected @{ InstallerDirectory=$old; PreviousVersion=$pass.From.Version } 'Expected an earlier archived version'

# No recursive deletion. Remove only test files created by this run.
$temp = Join-Path ([IO.Path]::GetTempPath()) ('lunhui-verify-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $temp
$static = Join-Path $temp 'static'
$manifest = Join-Path $temp 'latest.json'
$badMsi = Join-Path $temp "Lunhui-$($pass.To.Version)-x64.msi"
$exe = Join-Path $temp (Get-ChildItem -LiteralPath $portable -File -Filter '*.exe').Name
$dll = Join-Path $temp 'WebView2Loader.dll'
$packs = Join-Path $static 'packs.txt'
$plugins = Join-Path $static 'plugins'
$misplaced = Join-Path $static $pluginNames[0]
$pluginFiles = @($pluginNames | ForEach-Object { Join-Path $plugins $_ })
try {
  Copy-Item -LiteralPath (Join-Path $release 'latest.json') -Destination $manifest
  [IO.File]::WriteAllBytes($badMsi, [byte[]]@(0))
  Assert-LunhuiRejected @{ InstallerDirectory=$temp } 'Release manifest does not match'
  Remove-Item -LiteralPath $manifest,$badMsi

  $null = New-Item -ItemType Directory -Path $static
  Copy-Item -LiteralPath (Join-Path $portable 'WebView2Loader.dll') -Destination $dll
  Copy-Item -LiteralPath (Join-Path $portable 'static\packs.txt') -Destination $packs
  $original = Join-Path $portable (Split-Path -Leaf $exe)
  Copy-Item -LiteralPath $original -Destination $exe
  if ([version]$pass.To.Version -ge [version]'0.19.0') {
    $null = New-Item -ItemType Directory -Path $plugins
    Copy-Item -LiteralPath (Join-Path $portable "static\plugins\$($pluginNames[1])") -Destination $pluginFiles[1]
    Assert-LunhuiRejected @{ PortableDirectory=$temp } 'Unexpected portable file count'
    Copy-Item -LiteralPath (Join-Path $portable "static\plugins\$($pluginNames[0])") -Destination $misplaced
    Assert-LunhuiRejected @{ PortableDirectory=$temp } 'Unexpected portable file path'
    Copy-Item -LiteralPath $misplaced -Destination $pluginFiles[0]
    Remove-Item -LiteralPath $misplaced
    foreach ($name in $pluginNames) {
      $plugin = Join-Path $plugins $name
      [IO.File]::AppendAllText($plugin, 'changed')
      Assert-LunhuiRejected @{ PortableDirectory=$temp } "Portable hash mismatch for static\plugins\$name"
      Copy-Item -LiteralPath (Join-Path $portable "static\plugins\$name") -Destination $plugin -Force
    }
  }
  $stream = [IO.File]::Open($exe, 'Open', 'ReadWrite')
  try {
    $changed = $stream.ReadByte() -bxor 1
    $stream.Position = 0
    $stream.WriteByte($changed)
  } finally { $stream.Dispose() }
  Assert-LunhuiRejected @{ PortableDirectory=$temp } 'Portable hash mismatch'
  Copy-Item -LiteralPath $original -Destination $exe -Force
  [IO.File]::AppendAllText($packs, 'changed')
  Assert-LunhuiRejected @{ PortableDirectory=$temp } 'Portable hash mismatch for static\packs.txt'
} finally {
  foreach ($path in @($manifest,$badMsi,$exe,$dll,$packs,$misplaced) + $pluginFiles) {
    if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path }
  }
  if ([IO.Directory]::Exists($plugins)) { [IO.Directory]::Delete($plugins) }
  if ([IO.Directory]::Exists($static)) { [IO.Directory]::Delete($static) }
  [IO.Directory]::Delete($temp)
}
