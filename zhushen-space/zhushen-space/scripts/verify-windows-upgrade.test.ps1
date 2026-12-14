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
if (!$pass.DowngradeBlocked -or !$pass.PortableMatches -or $pass.InstallExecuted -or
    $pass.From.Files.Count -ne 3 -or $pass.To.Files.Count -ne 3) { throw 'Incomplete validation' }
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
  foreach ($path in $manifest,$badMsi,$exe,$dll,$packs) {
    if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path }
  }
  if ([IO.Directory]::Exists($static)) { [IO.Directory]::Delete($static) }
  [IO.Directory]::Delete($temp)
}
