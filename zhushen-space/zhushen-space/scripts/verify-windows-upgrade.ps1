<#
.SYNOPSIS
  Read-only MSI upgrade and payload checks for the Windows release.
.DESCRIPTION
  Opens both MSI databases read-only. Expands the cabinets in memory using
  Tauri's WiX libraries. No install, custom action, system change or launch.
  The release command verifies cryptographic signatures separately.
.EXAMPLE
  ./scripts/verify-windows-upgrade.ps1 | ConvertTo-Json -Depth 5
#>
[CmdletBinding()]
param(
  [ValidatePattern('^\d+\.\d+\.\d+$')][string]$PreviousVersion,
  [string]$InstallerDirectory,
  [string]$PortableDirectory,
  [string]$WixDirectory
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$project = Split-Path -Parent $PSScriptRoot
if (!$InstallerDirectory) { $InstallerDirectory = Join-Path $project 'dist-installer' }
if (!$PortableDirectory) { $PortableDirectory = Join-Path $project 'dist-windows' }
if (!$WixDirectory) { $WixDirectory = Join-Path $env:LOCALAPPDATA 'tauri\WixTools-3.14.1' }
foreach ($assembly in 'WindowsInstaller', 'Compression', 'Compression.Cab') {
  $path = Join-Path $WixDirectory "Microsoft.Deployment.$assembly.dll"
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing WiX DTF library. Set -WixDirectory. $path" }
  [void][Reflection.Assembly]::LoadFrom((Get-Item -LiteralPath $path).FullName)
}
$config = Get-Content -Raw -LiteralPath (Join-Path $project 'src-tauri\tauri.conf.json') -Encoding UTF8 | ConvertFrom-Json
$archive = Join-Path $project 'dist-installer-archive'

function Read-LunhuiRelease([string]$Directory) {
  $manifest = Get-Content -LiteralPath (Join-Path $Directory 'latest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw "Invalid release version in $Directory" }
  $name = "Lunhui-$($manifest.version)-x64.msi"
  $msi = Get-Item -LiteralPath (Join-Path $Directory $name)
  $platform = $manifest.platforms.'windows-x86_64'
  if ($msi.Length -ne $platform.size -or (Get-FileHash -LiteralPath $msi.FullName).Hash -ne $platform.sha256 -or
      !$platform.url.EndsWith("/desktop-v$($manifest.version)/$name") -or
      !$platform.signature -or $platform.signature -cne (Get-Content -LiteralPath ($msi.FullName + '.sig') -Raw -Encoding UTF8).Trim()) {
    throw "Release manifest does not match $name"
  }
  return [pscustomobject]@{ Path=$msi.FullName; Version=[version]$manifest.version }
}

function Read-LunhuiTable($Db, [string]$Table) {
  $view = $Db.OpenView("SELECT * FROM " + [char]96 + $Table + [char]96)
  try {
    $view.Execute()
    $columns = @($view.Columns | ForEach-Object { $_.Name })
    while ($null -ne ($record = $view.Fetch())) {
      try {
        $row = @{}
        foreach ($key in $columns) { $row[$key] = $record[$key] }
        [pscustomobject]$row
      } finally { $record.Dispose() }
    }
  } finally { $view.Dispose() }
}

function Test-LunhuiUpgradeRows($Db, [string]$Code, [string]$Version) {
  $rules = @(Read-LunhuiTable $Db Upgrade)
  # 513 migrates features and includes the upper bound. 2 only detects newer versions.
  $replace = @($rules | Where-Object {
    $_.ActionProperty -eq 'WIX_UPGRADE_DETECTED' -and $_.Attributes -eq 513 -and !$_.VersionMin -and
    $_.VersionMax -eq $Version -and !$_.Language -and !$_.Remove -and $_.UpgradeCode -eq $Code
  })
  $block = @($rules | Where-Object {
    $_.ActionProperty -eq 'WIX_DOWNGRADE_DETECTED' -and $_.Attributes -eq 2 -and $_.VersionMin -eq $Version -and
    !$_.VersionMax -and !$_.Language -and $_.UpgradeCode -eq $Code
  })
  $guard = @(Read-LunhuiTable $Db LaunchCondition | Where-Object { $_.Condition -eq 'NOT WIX_DOWNGRADE_DETECTED' })
  if ($rules.Count -ne 2 -or $replace.Count -ne 1 -or $block.Count -ne 1 -or $guard.Count -ne 1) {
    throw "Unexpected upgrade or downgrade policy in $Version"
  }
  $sequence = @{}
  foreach ($row in Read-LunhuiTable $Db InstallExecuteSequence) { $sequence[$row.Action] = $row }
  $position = 0
  foreach ($action in 'FindRelatedProducts','AppSearch','LaunchConditions','InstallValidate','InstallInitialize',
           'RemoveExistingProducts','RemoveFiles','InstallFiles','RegisterProduct','InstallFinalize') {
    $entry = $sequence[$action]
    if (!$entry -or $entry.Condition -or [int]$entry.Sequence -le $position) { throw "Unexpected sequence for $action in $Version" }
    $position = [int]$entry.Sequence
  }
  $uninstall = @(Read-LunhuiTable $Db Shortcut | Where-Object {
    $_.Target -eq '[System64Folder]msiexec.exe' -and $_.Arguments -eq '/x [ProductCode]' -and $_.Directory_ -eq 'INSTALLDIR'
  })
  $unsafe = @(Read-LunhuiTable $Db RemoveFile | Where-Object {
    $_.FileName -or $_.DirProperty -notin @('INSTALLDIR','ApplicationProgramsFolder') -or $_.InstallMode -ne 2
  })
  if ($uninstall.Count -ne 1 -or $unsafe.Count -ne 0) { throw "Unexpected uninstall rules in $Version" }
  # The old install path must be written and readable across the major upgrade.
  # These queries inspect MSI tables only. They do not read or edit the registry.
  $key = "Software\$($config.bundle.publisher)\$($config.productName)"
  $pathWrites = @(Read-LunhuiTable $Db Registry | Where-Object {
    $_.Root -in @(-1,2) -and $_.Key -eq $key -and $_.Name -eq 'InstallDir' -and $_.Value -eq '[INSTALLDIR]'
  })
  $search = @(Read-LunhuiTable $Db AppSearch | Where-Object { $_.Property -eq 'INSTALLDIR' })
  $pathReads = @(Read-LunhuiTable $Db RegLocator | Where-Object {
    $_.Root -eq 2 -and $_.Type -eq 18 -and $_.Key -eq $key -and $_.Name -eq 'InstallDir' -and $_.Signature_ -in $search.Signature_
  })
  if ($pathWrites.Count -ne 1 -or !$pathReads.Count) { throw "Missing install path persistence in $Version" }
  return [int]$sequence.RemoveExistingProducts.Sequence
}

function Get-LunhuiPayloadHash([IO.MemoryStream]$Data, [bool]$Executable) {
  $Data.Position = 0
  $sha = (Get-FileHash -InputStream $Data).Hash
  $normalized = $sha
  if ($Executable) {
    # Change only the three-byte Tauri bundle tag in a private copy. The
    # complete hash must then equal the portable EXE's unmodified hash.
    $bytes = $Data.ToArray()
    $text = [Text.Encoding]::ASCII.GetString($bytes)
    $tag = '__TAURI_BUNDLE_TYPE_VAR_MSI'
    $index = $text.IndexOf($tag, [StringComparison]::Ordinal)
    if ($index -lt 0 -or $index -ne $text.LastIndexOf($tag, [StringComparison]::Ordinal)) { throw 'Missing or ambiguous MSI marker' }
    [Text.Encoding]::ASCII.GetBytes('UNK').CopyTo($bytes, $index + $tag.Length - 3)
    $copy = [IO.MemoryStream]::new($bytes)
    try { $normalized = (Get-FileHash -InputStream $copy).Hash } finally { $copy.Dispose() }
  }
  return [pscustomobject]@{ Original=$sha; Portable=$normalized }
}

function Test-LunhuiCabinet($Db, $Files, [bool]$ComparePortable) {
  $media = @(Read-LunhuiTable $Db Media)
  if ($media.Count -ne 1 -or $media[0].Cabinet -ne '#app.cab' -or $media[0].LastSequence -ne $Files.Count) {
    throw 'Expected a single embedded app.cab'
  }
  $view = $Db.OpenView("SELECT ``Data`` FROM ``_Streams`` WHERE ``Name``='app.cab'")
  $cab = [Microsoft.Deployment.Compression.Cab.CabEngine]::new()
  $cab.UseTempFiles = $false
  $buffer = [IO.MemoryStream]::new()
  try {
    $view.Execute()
    $record = $view.Fetch()
    try {
      $source = $record.GetStream(1)
      try { $source.CopyTo($buffer) } finally { $source.Dispose() }
    } finally { $record.Dispose() }
    $buffer.Position = 0
    $entries = $cab.GetFileInfo($buffer)
    $seen = @{}
    if ($entries.Count -ne $Files.Count) { throw 'Cabinet and MSI file counts differ' }
    foreach ($entry in $entries) {
      $item = $Files[$entry.Name]
      if (!$item -or $entry.Path -or $seen.ContainsKey($entry.Name) -or $entry.Length -ne $item.Size) {
        throw "Unexpected cabinet entry $($entry.Name)"
      }
      $seen[$entry.Name] = $true
      $buffer.Position = 0
      $data = $cab.Unpack($buffer, [string]$entry.Name)
      try {
        if ($data.Length -ne $item.Size) { throw "Extracted size mismatch for $($item.Path)" }
        $hash = Get-LunhuiPayloadHash $data ($item.Path -eq 'lunhui.exe')
      } finally { $data.Dispose() }
      if ($ComparePortable) {
        $portable = Join-Path $PortableDirectory $item.Portable
        if ((Get-FileHash -LiteralPath $portable).Hash -ne $hash.Portable) { throw "Portable hash mismatch for $($item.Portable)" }
      }
      [pscustomobject]@{ File=$item.Path; Size=$item.Size; Sha256=$hash.Original; NormalizedSha256=$hash.Portable }
    }
  } finally {
    $view.Dispose()
    $buffer.Dispose()
    $cab.Dispose()
  }
}

function Test-LunhuiMsi($Release, [bool]$ComparePortable) {
  $db = [Microsoft.Deployment.WindowsInstaller.Database]::new($Release.Path, [Microsoft.Deployment.WindowsInstaller.DatabaseOpenMode]::ReadOnly)
  try {
    $properties = @{}
    foreach ($row in Read-LunhuiTable $db Property) { $properties[$row.Property] = $row.Value }
    $version = $Release.Version.ToString()
    $package = [guid]$db.SummaryInfo.RevisionNumber
    $secured = $properties.SecureCustomProperties.Split(';')
    if ($properties.ProductVersion -ne $version -or $properties.ProductName -cne $config.productName -or
        'WIX_UPGRADE_DETECTED' -notin $secured -or 'WIX_DOWNGRADE_DETECTED' -notin $secured -or
        $package -eq [guid]::Empty -or [guid]$properties.ProductCode -eq [guid]::Empty -or
        $properties.Manufacturer -cne $config.bundle.publisher -or $properties.ALLUSERS -ne '1' -or
        $properties.ProductLanguage -ne '2052' -or $db.SummaryInfo.Template -notlike 'x64;*' -or
        [guid]$properties.UpgradeCode -ne [guid]$config.bundle.windows.wix.upgradeCode) {
      throw "Product, platform, scope or UpgradeCode mismatch in $version"
    }
    $removeAt = Test-LunhuiUpgradeRows $db $properties.UpgradeCode $version
    $dirs = @{}
    foreach ($dir in Read-LunhuiTable $db Directory) { $dirs[$dir.Directory] = $dir }
    if ($dirs.INSTALLDIR.Directory_Parent -ne 'ProgramFiles64Folder' -or $dirs.INSTALLDIR.DefaultDir -cne $config.productName) {
      throw "Unexpected install directory in $version"
    }
    $components = @{}
    foreach ($component in Read-LunhuiTable $db Component) { $components[$component.Component] = $component }
    $features = @(Read-LunhuiTable $db Feature | Where-Object { $_.Level -eq 1 })
    $enabled = @(Read-LunhuiTable $db FeatureComponents | Where-Object { $_.Feature_ -in $features.Feature })
    $mapping = @{ 'lunhui.exe'=($config.productName + '.exe'); 'WebView2Loader.dll'='WebView2Loader.dll'; 'static\packs.txt'='static\packs.txt' }
    # The signed 0.19.0 release introduced both built-in plugins. Require
    # both for every newer version, independently of the files in the MSI.
    if ($Release.Version -ge [version]'0.19.0') {
      foreach ($plugin in 'JS-Slash-Runner.zip','ST-Prompt-Template.zip') {
        $mapping["static\plugins\$plugin"] = "static\plugins\$plugin"
      }
    }
    $files = @{}
    foreach ($file in Read-LunhuiTable $db File) {
      $owner = $components[$file.Component_]
      $name = $file.FileName.Split('|')[-1]
      if ($name -match '[\\/]') { throw "Invalid file name in $version" }
      if ($owner.Directory_ -cne 'INSTALLDIR') {
        $dir = $dirs[$owner.Directory_]
        if ($dir.DefaultDir -ceq 'plugins') {
          $dir = $dirs[$dir.Directory_Parent]
          $name = 'plugins\' + $name
        }
        if ($dir.Directory_Parent -cne 'INSTALLDIR' -or $dir.DefaultDir -cne 'static') { throw "Unexpected resource directory in $version" }
        $name = 'static\' + $name
      }
      if ($name -cnotin $mapping.Keys -or $name -in @($files.Values | ForEach-Object Path) -or
          $owner.Condition -or !($owner.Attributes -band 256) -or ($owner.Attributes -band 16) -or
          $file.Component_ -notin $enabled.Component_ -or ($name -eq 'lunhui.exe' -and $file.Version -ne "$version.0")) {
        throw "Invalid file or component $name in $version"
      }
      $files[$file.File] = [pscustomobject]@{ Path=$name; Size=[long]$file.FileSize; Portable=$mapping[$name] }
    }
    if ($files.Count -ne $mapping.Count) { throw "Unexpected installed file count in $version" }
    if ($ComparePortable) {
      $root = (Get-Item -LiteralPath $PortableDirectory).FullName.TrimEnd('\') + '\'
      $portableFiles = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force)
      if ($portableFiles.Count -ne $mapping.Count) { throw 'Unexpected portable file count' }
      foreach ($entry in $portableFiles) {
        if ($entry.FullName.Substring($root.Length) -cnotin $mapping.Values) { throw 'Unexpected portable file path' }
      }
    }
    $payload = @(Test-LunhuiCabinet $db $files $ComparePortable)
    return [pscustomobject]@{ Version=$version; ProductCode=[guid]$properties.ProductCode; PackageCode=$package
      UpgradeCode=[guid]$properties.UpgradeCode; RemoveExistingProducts=$removeAt; Files=$payload }
  } finally { $db.Dispose() }
}

$current = Read-LunhuiRelease $InstallerDirectory
if (!$PreviousVersion) {
  $available = @(Get-ChildItem -LiteralPath $archive -Directory | Where-Object {
    $_.Name -match '^\d+\.\d+\.\d+$' -and [version]$_.Name -lt $current.Version
  } | Sort-Object { [version]$_.Name } -Descending)
  if (!$available.Count) { throw 'No earlier archived release' }
  $PreviousVersion = $available[0].Name
}
$previous = Read-LunhuiRelease (Join-Path $archive $PreviousVersion)
if ($previous.Version.ToString() -ne $PreviousVersion -or $previous.Version -ge $current.Version) { throw 'Expected an earlier archived version' }
$before = Test-LunhuiMsi $previous $false
$after = Test-LunhuiMsi $current $true
if ($before.UpgradeCode -ne $after.UpgradeCode -or $before.ProductCode -eq $after.ProductCode -or $before.PackageCode -eq $after.PackageCode) {
  throw 'Expected a common UpgradeCode and distinct ProductCode and PackageCode'
}
[pscustomobject]@{ From=$before; To=$after; Scope='perMachine x64'; DowngradeBlocked=$true; PortableMatches=$true; InstallExecuted=$false }
