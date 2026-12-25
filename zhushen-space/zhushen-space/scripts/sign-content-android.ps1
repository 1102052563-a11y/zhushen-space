# Dedicated Android content key. The APK identity is never used to sign payloads.
param([switch]$Initialize, [string]$Payload)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Use PowerShell 7 on the Windows signing machine.' }
$store = Join-Path $env:LOCALAPPDATA 'LunhuiSigning'
$key = Join-Path $store 'app.zhushen.lunhui.content.android.key.dpapi'
$public = Join-Path (Split-Path $PSScriptRoot) 'android/app/src/main/res/raw/content_key.txt'
$rsa = [Security.Cryptography.RSA]::Create()
function Save-NewFile([string]$name, [byte[]]$data) {
    $stream = [IO.File]::Open($name, 'CreateNew', 'Write', 'None')
    try { $stream.Write($data, 0, $data.Length) } finally { $stream.Dispose() }
}
try {
    if ($Initialize) {
        if ((Test-Path $key) -or (Test-Path $public)) { throw 'Refusing to replace a content key.' }
        [void][IO.Directory]::CreateDirectory($store)
        [void][IO.Directory]::CreateDirectory((Split-Path $public))
        $rsa.KeySize = 3072
        $plain = $rsa.ExportPkcs8PrivateKey()
        Save-NewFile $key ([Security.Cryptography.ProtectedData]::Protect($plain, $null, 'CurrentUser'))
        Save-NewFile $public ([Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo())))
        Write-Host 'Created local Android content signing identity.'
        return
    }
    if (!$Payload -or !(Test-Path -LiteralPath $Payload -PathType Leaf)) { throw 'Missing content metadata.' }
    $plain = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($key), $null, 'CurrentUser')
    $read = 0
    $rsa.ImportPkcs8PrivateKey($plain, [ref]$read)
    if ($read -ne $plain.Length -or [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo()) -cne [IO.File]::ReadAllText($public).Trim()) {
        throw 'Content signing identity does not match the app.'
    }
    $data = [IO.File]::ReadAllBytes($Payload)
    $algo = [Security.Cryptography.HashAlgorithmName]::SHA256
    $padding = [Security.Cryptography.RSASignaturePadding]::Pkcs1
    $sig = $rsa.SignData($data, $algo, $padding)
    if (!$rsa.VerifyData($data, $sig, $algo, $padding)) { throw 'Signature verification failed.' }
    Save-NewFile "$Payload.sig" ([Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String($sig)))
} finally {
    if ($plain) { [Array]::Clear($plain, 0, $plain.Length) }
    $rsa.Dispose()
}
