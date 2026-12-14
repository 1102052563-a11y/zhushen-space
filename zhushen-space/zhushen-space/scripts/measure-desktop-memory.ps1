<#
.SYNOPSIS
  Sample one local test client and its descendants (including WebView2) on Windows.
.DESCRIPTION
  Run under 64-bit PowerShell. The script never starts or stops the client. Use
  an isolated client with its own WebView2 data folder. A shared browser process
  outside that process tree cannot be attributed to this client.

  All sizes are bytes. Private bytes measure private committed memory. Summing
  working sets may count shared pages more than once. Tree peaks use the sum at
  each sampling pass. Reads within a pass are sequential and short spikes between
  samples can be missed. Check maxGapMs and incompleteSamples for coverage.
  Optional -IncludeSamples stores per-pass counters in the JSON for comparison
  across startup, the menu and repeated visits. No window text is collected.
  -IncludeRoles adds private bytes by WebView2 process role. Only the type
  switch of a newly observed WebView2 child is used. No command line is saved.
  The first observation can take longer because of the CIM lookup.
.EXAMPLE
  .\scripts\measure-desktop-memory.ps1 -ExecutablePath C:\test\client.exe -WaitSeconds 60 -DurationSeconds 120 -IntervalMs 100 -OutputPath .\run.json
.EXAMPLE
  .\scripts\measure-desktop-memory.ps1 -ProcessId 1234 -StopFile .\measure.stop
#>
[CmdletBinding(DefaultParameterSetName='ByPath')]
param(
  [Parameter(Mandatory, ParameterSetName='ByPid')][ValidateRange(1,2147483647)][int]$ProcessId,
  [Parameter(Mandatory, ParameterSetName='ByPath')][ValidateNotNullOrEmpty()][string]$ExecutablePath,
  [Parameter(ParameterSetName='ByPath')][ValidateRange(0,3600)][int]$WaitSeconds = 60,
  [ValidateRange(1,86400)][int]$DurationSeconds = 120,
  [ValidateRange(20,60000)][int]$IntervalMs = 100,
  [switch]$IncludeSamples,
  [switch]$IncludeRoles,
  [string]$StopFile,
  [string]$OutputPath
)
$ErrorActionPreference = 'Stop'
if (![Environment]::Is64BitProcess -or [Environment]::OSVersion.Platform -ne 'Win32NT') {
  throw 'Use 64-bit PowerShell on Windows.'
}
if ($OutputPath) {
  $OutputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
  if (Test-Path -LiteralPath $OutputPath) { throw 'Use a new output file for each measurement.' }
}
if ($StopFile -and (Test-Path -LiteralPath $StopFile)) { throw 'Stop file already exists.' }

# A lightweight PID/parent snapshot avoids querying WMI or command lines on every
# tick. Only members of the selected tree are opened for limited query access.
if (!('Lunhui.TreeMeterV2' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Lunhui {
    public sealed class TreeMeterV2 {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct Entry {
            public int size, usage, id;
            public IntPtr heap;
            public int module, threads, parent, priority, flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct Counters {
            public int size, faults;
            public long peakWs, ws, peakPaged, paged, peakNonPaged, nonPaged, pagefile, peakPagefile, privateBytes;
        }
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern SafeFileHandle CreateToolhelp32Snapshot(int flags, int unused);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool Process32FirstW(SafeFileHandle snapshot, ref Entry entry);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool Process32NextW(SafeFileHandle snapshot, ref Entry entry);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern SafeFileHandle OpenProcess(int access, bool inherit, int id);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool GetProcessTimes(SafeFileHandle h, out long birth, out long exit, out long kernel, out long user);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool K32GetProcessMemoryInfo(SafeFileHandle h, ref Counters counters, int size);

        public class Sample {
            public long elapsedMs, rootPrivateBytes, rootWorkingSetBytes, treePrivateBytes, treeWorkingSetBytes;
            public int processCount, skipped;
        }
        public sealed class RoleSample : Sample {
            public long browserPrivateBytes, rendererPrivateBytes, gpuPrivateBytes, otherPrivateBytes;
        }
        public struct Child {
            public int id;
            public long birth, bytes;
        }
        public readonly List<Child> childrenInSample = new List<Child>();
        readonly bool roles;
        readonly int root;
        readonly long start;
        Dictionary<int,long> previous = new Dictionary<int,long>();
        public TreeMeterV2(int id, long birth, bool withRoles) { root = id; start = birth; roles = withRoles; }

        public Sample Read(long elapsed) {
            childrenInSample.Clear();
            Sample sample = roles ? new RoleSample() : new Sample();
            sample.elapsedMs = elapsed;
            var children = new Dictionary<int,List<int>>();
            var included = new Dictionary<int,long>();
            var queue = new Queue<int>();
            long cutoff = DateTime.UtcNow.ToFileTimeUtc();
            using (var snapshot = CreateToolhelp32Snapshot(2, 0)) { // TH32CS_SNAPPROCESS
                if (snapshot.IsInvalid) throw new Win32Exception();
                var entry = new Entry { size = Marshal.SizeOf(typeof(Entry)) };
                if (!Process32FirstW(snapshot, ref entry)) throw new Win32Exception();
                do {
                    if (!children.ContainsKey(entry.parent)) children[entry.parent] = new List<int>();
                    children[entry.parent].Add(entry.id);
                } while (Process32NextW(snapshot, ref entry));
                if (Marshal.GetLastWin32Error() != 18) throw new Win32Exception(); // ERROR_NO_MORE_FILES
            }
            Action<int,long,long> visit = (id, expected, parentBirth) => {
                if (included.ContainsKey(id)) return;
                using (var h = OpenProcess(0x1000, false, id)) { // PROCESS_QUERY_LIMITED_INFORMATION
                    long birth, exit, kernel, user;
                    if (h.IsInvalid || !GetProcessTimes(h, out birth, out exit, out kernel, out user)) {
                        if (id == root && Marshal.GetLastWin32Error() != 87) throw new Win32Exception();
                        if (expected == 0) sample.skipped++;
                        return;
                    }
                    // A reused PID must pass the new parent chain. Ignore processes
                    // born after this snapshot until the next pass.
                    if (exit != 0 || birth > cutoff || birth < parentBirth || (expected != 0 && expected != birth)) return;
                    included[id] = birth;
                    queue.Enqueue(id);
                    var c = new Counters { size = Marshal.SizeOf(typeof(Counters)) };
                    if (!K32GetProcessMemoryInfo(h, ref c, c.size)) {
                        if (id == root) throw new Win32Exception();
                        sample.skipped++;
                        return;
                    }
                    if (id == root) {
                        sample.rootPrivateBytes = c.privateBytes;
                        sample.rootWorkingSetBytes = c.ws;
                    } else if (roles) {
                        childrenInSample.Add(new Child { id = id, birth = birth, bytes = c.privateBytes });
                    }
                    sample.treePrivateBytes += c.privateBytes;
                    sample.treeWorkingSetBytes += c.ws;
                    sample.processCount++;
                }
            };
            visit(root, start, 0);
            if (!included.ContainsKey(root)) return null;
            // Retain observed descendants if an intermediate process has exited.
            foreach (var pair in previous) visit(pair.Key, pair.Value, 0);
            while (queue.Count != 0) {
                int id = queue.Dequeue();
                if (children.ContainsKey(id)) foreach (int child in children[id]) visit(child, 0, included[id]);
            }
            previous = included;
            return sample;
        }
    }
}
'@
}

if ($PSCmdlet.ParameterSetName -eq 'ByPath') {
  if ($ExecutablePath -notmatch '^[A-Za-z]:[\\/]') { throw 'Pass an absolute local executable path.' }
  $target = [IO.Path]::GetFullPath($ExecutablePath)
  $name = [IO.Path]::GetFileNameWithoutExtension($target)
  $wait = [Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    $found = @([Diagnostics.Process]::GetProcessesByName($name) | Where-Object {
      $candidate = $_.Path
      $candidate -and [IO.Path]::GetFullPath($candidate) -eq $target
    })
    if ($found.Count -gt 1) { throw 'Multiple clients match this path. Specify -ProcessId instead.' }
    if ($found.Count -eq 1) { $client = $found[0]; break }
    if ($wait.Elapsed.TotalSeconds -ge $WaitSeconds) { throw 'Timed out waiting for the test client.' }
    if ($StopFile -and (Test-Path -LiteralPath $StopFile)) { throw 'Stopped before the client started.' }
    Start-Sleep -Milliseconds ([Math]::Min($IntervalMs, 200))
  }
} else {
  $client = [Diagnostics.Process]::GetProcessById($ProcessId)
}
$started = $client.StartTime.ToUniversalTime()
$meter = [Lunhui.TreeMeterV2]::new($client.Id, $started.ToFileTimeUtc(), $IncludeRoles.IsPresent)
$roles = @{}
function Get-LunhuiWebViewCounter([int]$ChildId, [long]$Birth) {
  try {
    $child = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$ChildId AND Name='msedgewebview2.exe'" -Property CreationDate,CommandLine -ErrorAction Stop
    # CIM creation times may have lower resolution than the native process times.
    if ($child.CommandLine -and [Math]::Abs($child.CreationDate.ToUniversalTime().ToFileTimeUtc() - $Birth) -lt 100000) {
      if ($child.CommandLine -notmatch '(?:^|\s)--type=([^\s"]+)') { return 'browserPrivateBytes' }
      if ($Matches[1] -eq 'renderer') { return 'rendererPrivateBytes' }
      if ($Matches[1] -eq 'gpu-process') { return 'gpuPrivateBytes' }
    }
  } catch { } # Access denial or a process that already exited must not stop sampling.
  return 'otherPrivateBytes'
}
$peak = [ordered]@{ rootPrivateBytes=0; rootWorkingSetBytes=0; treePrivateBytes=0; treeWorkingSetBytes=0; processCount=0 }
$fields = @($peak.Keys)
$peakAtMs = [ordered]@{}
$report = [ordered]@{
  processId=$client.Id; processStartedUtc=$started.ToString('o'); startedUtc=[DateTime]::UtcNow.ToString('o')
  intervalMs=$IntervalMs; samples=0; maxGapMs=0; incompleteSamples=0; peak=$peak; peakAtMs=$peakAtMs
}
$client.Dispose()
if ($IncludeSamples) { $report.trace = [Collections.Generic.List[object]]::new() }
$clock = [Diagnostics.Stopwatch]::StartNew()
while ($true) {
  if ($StopFile -and (Test-Path -LiteralPath $StopFile)) { $report.reason='stopFile'; break }
  if ($clock.Elapsed.TotalSeconds -ge $DurationSeconds) { $report.reason='duration'; break }
  $sample = $meter.Read($clock.ElapsedMilliseconds)
  if (!$sample) { $report.reason='exited'; break }
  if ($IncludeRoles) {
    $nextRoles = @{}
    foreach ($child in $meter.childrenInSample) {
      $key = "$($child.id)-$($child.birth)"
      $counter = $roles[$key]
      if (!$counter) { $counter = Get-LunhuiWebViewCounter $child.id $child.birth }
      $nextRoles[$key] = $counter
      $sample.$counter += $child.bytes
    }
    $roles = $nextRoles
  }
  if ($IncludeSamples) { $report.trace.Add($sample) }
  if ($report.samples -eq 0) { $report.first = $sample }
  else { $report.maxGapMs = [Math]::Max([long]$report.maxGapMs, ($sample.elapsedMs - $report.final.elapsedMs)) }
  $report.samples++
  if ($sample.skipped) { $report.incompleteSamples++ }
  foreach ($field in $fields) {
    if ($sample.$field -gt $peak[$field]) { $peak[$field]=$sample.$field; $peakAtMs[$field]=$sample.elapsedMs }
  }
  $report.final = $sample
  $delay = [Math]::Min($sample.elapsedMs + $IntervalMs, [long]$DurationSeconds * 1000) - $clock.ElapsedMilliseconds
  if ($delay -gt 0) { Start-Sleep -Milliseconds $delay }
}
if (!$report.samples) { throw 'No samples collected. Check the target process and duration.' }
$report.durationMs = $clock.ElapsedMilliseconds
$json = $report | ConvertTo-Json -Depth 4
if ($OutputPath) {
  $stream = [IO.File]::Open($OutputPath, 'CreateNew', 'Write', 'None')
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    $stream.Write($bytes, 0, $bytes.Length)
  } finally { $stream.Dispose() }
}
Write-Output $json
