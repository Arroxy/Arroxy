# Asks Microsoft Defender, with the definitions a user's Windows has today,
# whether it flags any of the files or folders given, since a file it takes
# away breaks every install that has it.  Whatever else it took since this
# Windows started counts as flagged too; with nothing given, that alone is
# asked.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File defender.ps1 [<file or folder>...]
#
# Exit codes: 0 clean; 3 it flags a file, named with the threat; any other, it
# couldn't be asked, which says nothing of the files: its definitions are
# missing or over a day old, or it finds nothing in a test file every antivirus
# flags.
#
# That test file is why a clean answer can be believed: on a machine where the
# folder is excluded, as every folder is on GitHub's Windows, a plain scan ends
# in a moment with "found no threats".  -DisableRemediation scans what is
# excluded, looks into archives and takes no file away.
#
# Changes the machine's Defender settings and definitions: only for a machine
# that is thrown away or rolled back after.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# Whatever goes wrong may be Defender's own doing, by taking a file meanwhile.
trap {
  $why = $_
  $taken = @(TakenSoon)
  if ($taken.Count -gt 0) { $taken; exit 3 }
  "Defender couldn't be asked: $why"
  exit 1
}

# The newest one: an update of Defender leaves its own beside Windows' first,
# and `Platform\Temp` for a moment.
function Defender {
  $found = @(Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform" -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d' } | Sort-Object { [version]($_.Name -replace '-.*$') } -Descending |
    ForEach-Object { Join-Path $_.FullName 'MpCmdRun.exe' }) + "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $found) { throw 'this Windows has no MpCmdRun.exe' }
  $found
}

function AgeHours {
  $at = (Get-MpComputerStatus).AntivirusSignatureLastUpdated
  $hours = if ($null -eq $at) { -1 } else { ((Get-Date) - $at).TotalHours }
  # Older than any where there are none, or where this clock is behind them.
  if ($hours -lt 0) { [double]::PositiveInfinity } else { $hours }
}

# What Defender says of one file or folder: `clean`, or the threats and where.
function Ask([string]$at) {
  # Windows PowerShell makes an error of a program's stderr line.
  $ErrorActionPreference = 'Continue'
  $said = (& (Defender) -Scan -ScanType 3 -File $at -DisableRemediation 2>&1 | Out-String)
  $code = $LASTEXITCODE
  if ($code -eq 0 -and $said -match 'found no threats') { return 'clean' }
  $threats = @($said -split "`r?`n" | Where-Object { $_ -match '^\s*(Threat|file|containerfile)\s*:' } | ForEach-Object { $_.Trim() })
  if ($threats.Count -eq 0) { throw "the scan of $at ended with $code`: $($said.Trim())" }
  $threats -join "`n"
}

# What real-time protection took since this Windows started, less the test
# file below: a scan can't find a file that is gone.
$started = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
$testName = 'arroxy-defender-'
function Taken {
  foreach ($d in @(Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -ge $started })) {
    foreach ($r in $d.Resources) {
      if ($r.Contains($testName)) { continue }
      "taken as it was written: $((Get-MpThreat -ThreatID $d.ThreatID).ThreatName) in $r"
    }
  }
}
# The same once Defender has said it, which it does a moment after it took a file.
function TakenSoon {
  for ($i = 0; $i -lt 10; $i++) {
    $taken = @(Taken)
    if ($taken.Count -gt 0) { return $taken }
    Start-Sleep -Seconds 1
  }
}

$paths = @($args | ForEach-Object { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($_).Replace('/', '\') })
foreach ($p in $paths) {
  if (@(Get-ChildItem -LiteralPath $p -Recurse -Force -File -ErrorAction SilentlyContinue).Count -eq 0) { throw "$p holds no file" }
}

# As Windows comes: with Microsoft's cloud asked about each file, and no file sent.
Set-MpPreference -MAPSReporting Advanced -SubmitSamplesConsent NeverSend -DisableArchiveScanning $false

if ((AgeHours) -gt 12) {
  $ErrorActionPreference = 'Continue'
  & (Defender) -SignatureUpdate 2>&1 | Out-Null
  $ErrorActionPreference = 'Stop'
}
# Where Windows' own update fails, as on one that was never updated, the same
# definitions from Microsoft as a program.
if ((AgeHours) -gt 24) {
  $package = Join-Path ([IO.Path]::GetTempPath()) 'mpam-fe.exe'
  $ProgressPreference = 'SilentlyContinue'
  try { Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/?LinkID=121721&arch=x64' -OutFile $package }
  catch { throw "its definitions didn't download: $($_.Exception.Message)" }
  $signed = Get-AuthenticodeSignature -LiteralPath $package
  if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw "the definitions aren't signed by Microsoft: $($signed.Status)"
  }
  Start-Process $package -ArgumentList '-q' -Wait
  Remove-Item -LiteralPath $package
}
$status = Get-MpComputerStatus
"definitions $($status.AntivirusSignatureVersion) of $($status.AntivirusSignatureLastUpdated), engine $($status.AMEngineVersion)"
if ((AgeHours) -gt 24) { throw 'its definitions are over a day old' }

# EICAR's test file, put together here so that no antivirus flags this script,
# and zipped in memory, since real-time protection takes the plain file as it is
# written: it is the scan that must find it.
$test = Join-Path ([IO.Path]::GetTempPath()) "$testName$PID"
New-Item -ItemType Directory $test | Out-Null
$zip = Join-Path $test 'eicar.zip'
Add-Type -AssemblyName System.IO.Compression
$bytes = New-Object IO.MemoryStream
$archive = New-Object IO.Compression.ZipArchive($bytes, [IO.Compression.ZipArchiveMode]::Create, $true)
$entry = $archive.CreateEntry('eicar.com').Open()
$eicar = [Text.Encoding]::ASCII.GetBytes('X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-' + 'TEST-FILE!$H+H*')
$entry.Write($eicar, 0, $eicar.Length)
$entry.Dispose()
$archive.Dispose()
[IO.File]::WriteAllBytes($zip, $bytes.ToArray())
if ((Ask $zip) -eq 'clean') { throw 'it finds nothing in a test file every antivirus flags' }
Remove-Item -LiteralPath $test -Recurse -Force -ErrorAction SilentlyContinue
'the test file: flagged, as it must be'

$flagged = $false
foreach ($p in $paths) {
  $count = @(Get-ChildItem -LiteralPath $p -Recurse -Force -File).Count
  $said = Ask $p
  if ($said -ne 'clean') { $flagged = $true }
  "$p, $count files: $said"
}
$taken = @(TakenSoon)
$taken
if ($flagged -or $taken.Count -gt 0) { exit 3 }
exit 0
