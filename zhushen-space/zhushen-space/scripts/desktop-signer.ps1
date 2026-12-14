# Tauri's private key is never written in clear text. Only the public key belongs in git.
param(
  [switch]$Initialize,
  [string]$Artifact,
  [string]$Version
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$base = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $base 'node_modules\@tauri-apps\cli\tauri.js'
$pub = Join-Path $base 'src-tauri\updater.pub'
$folder = Join-Path $env:LOCALAPPDATA 'LunhuiSigning'
$key = Join-Path $folder 'app.zhushen.lunhui.key.dpapi'
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
function Write-NewFile([string]$Path, [byte[]]$Bytes) {
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($Bytes, 0, $Bytes.Length) } finally { $stream.Dispose() }
}
if ($Initialize) {
  if ((Test-Path -LiteralPath $pub) -or (Test-Path -LiteralPath $key)) { throw 'Refusing to replace the existing signing identity.' }
  $lines = @(& node $cli signer generate --ci)
  if ($LASTEXITCODE -ne 0) { throw 'Cannot initialize signing identity.' }
  $private = $lines[[Array]::IndexOf($lines, ($lines | Where-Object { $_ -like 'Private:*' } | Select-Object -First 1)) + 1]
  $public = $lines[[Array]::IndexOf($lines, 'Public:') + 1]
  if (!$private -or !$public -or $private.Length -lt 200 -or $public.Length -gt 200 -or $public.Length -lt 80) { throw 'Unexpected signer output.' }
  [void][IO.Directory]::CreateDirectory($folder)
  $protected = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::ASCII.GetBytes($private), $null, $scope)
  Write-NewFile $key $protected
  Write-NewFile $pub ([Text.Encoding]::ASCII.GetBytes($public))
  Write-Output 'Created Windows account-protected update signing identity.'
  exit 0
}
if (!$Artifact -or !$Version -or !(Test-Path -LiteralPath $Artifact -PathType Leaf)) { throw 'Missing release artifact or version.' }
if (!$env:TAURI_SIGNING_PRIVATE_KEY -and !$env:TAURI_SIGNING_PRIVATE_KEY_PATH) {
  $plain = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($key), $null, $scope)
  $env:TAURI_SIGNING_PRIVATE_KEY = [Text.Encoding]::ASCII.GetString($plain)
}
try {
  & node $cli signer sign --app-version $Version $Artifact | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Update signing failed.' }
} finally {
  Remove-Item Env:\TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
}
