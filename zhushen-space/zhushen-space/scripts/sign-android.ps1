# Run with PowerShell 7 on the Windows signing machine. Keep both key files private.
# -Initialize creates the identity once, without signing a build.
param([switch]$Initialize, [string]$SdkRoot = $env:ANDROID_HOME)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Signing requires Windows PowerShell 7 and DPAPI.' }
$store = Join-Path $env:LOCALAPPDATA 'LunhuiSigning'
$key = Join-Path $store 'app.zhushen.lunhui.android.p12'
$protected = "$key.dpapi"
$secret = 'LUNHUI_ANDROID_STOREPASS'
$root = Split-Path $PSScriptRoot
Push-Location $root
try {
    if ($Initialize) {
        if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $protected)) {
            throw 'An Android identity already exists. Never overwrite the signing identity.'
        }
        New-Item -ItemType Directory -Path $store -Force | Out-Null
        $bytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(36)
        $cipher = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
        [IO.File]::WriteAllBytes($protected, $cipher)
        [Environment]::SetEnvironmentVariable($secret, [Convert]::ToBase64String($bytes), 'Process')
        & keytool -genkeypair -storetype PKCS12 -keystore $key -alias lunhui -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Lunhui Android' -storepass:env $secret -keypass:env $secret -noprompt
        if ($LASTEXITCODE) { throw 'Failed to create the Android identity.' }
        Write-Host 'Created local Android identity. Back up the key and password securely.'
        return
    }
    if (!(Test-Path -LiteralPath $key) -or !(Test-Path -LiteralPath $protected)) {
        throw 'Missing signing identity. Restore it from backup. Use -Initialize only before the FIRST release.'
    }
    if (!$SdkRoot) { throw 'Specify -SdkRoot or ANDROID_HOME.' }
    $tools = Join-Path $SdkRoot 'build-tools/36.0.0'
    $signer = Join-Path $tools 'lib/apksigner.jar'
    $version = node --input-type=module -e "import { appVersion } from './scripts/app-version.mjs'; console.log(appVersion(process.cwd()))"
    if ($LASTEXITCODE -or ($version -notmatch '^\d+\.\d+\.\d+$')) { throw 'Invalid release version.' }
    $output = "dist-mobile-release/Lunhui-$version-android.apk"
    $source = "dist-mobile-release/Lunhui-$version-android-unsigned.apk"
    $info = & "$tools/aapt.exe" dump badging $source
    if ($LASTEXITCODE -or !$info[0].Contains("package: name='app.zhushen.lunhui' ") -or !$info[0].Contains("versionName='$version' ")) {
        throw 'Unexpected package name or version.'
    }
    & "$tools/zipalign.exe" -c -P 16 4 $source
    if ($LASTEXITCODE) { throw 'Unaligned Android package.' }
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($protected), $null, 'CurrentUser')
    [Environment]::SetEnvironmentVariable($secret, [Convert]::ToBase64String($bytes), 'Process')
    & java -jar $signer sign --ks $key --ks-key-alias lunhui --ks-pass "env:$secret" --v4-signing-enabled false --out $output $source
    if ($LASTEXITCODE) { throw 'Signing failed.' }
    & java -jar $signer verify --verbose --print-certs $output
    if ($LASTEXITCODE) { throw 'Signature verification failed.' }
    Get-FileHash $output -Algorithm SHA256
} finally {
    [Environment]::SetEnvironmentVariable($secret, $null, 'Process')
    if ($bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }
    Pop-Location
}
