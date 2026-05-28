# scripts/run-spike-tests.ps1

$ErrorActionPreference = "Stop"

$SummaryDir = "results/summary"
$RawDir = "results/raw"

New-Item -ItemType Directory -Force -Path $SummaryDir | Out-Null
New-Item -ItemType Directory -Force -Path $RawDir | Out-Null

Write-Host "========================================"
Write-Host "EvoTicket k6 Spike Test Run"
Write-Host "Summary directory: $SummaryDir"
Write-Host "Raw log directory: $RawDir"
Write-Host "========================================"

function Run-K6Test {
    param (
        [Parameter(Mandatory = $true)]
        [string]$Name,

        [Parameter(Mandatory = $true)]
        [string]$Script,

        [Parameter(Mandatory = $true)]
        [string[]]$K6Args
    )

    $SummaryPath = "$SummaryDir/$Name-summary.json"
    $LogPath = "$RawDir/$Name-terminal.log"

    Write-Host ""
    Write-Host "========================================"
    Write-Host "Running : $Name"
    Write-Host "Script  : $Script"
    Write-Host "Summary : $SummaryPath"
    Write-Host "Log     : $LogPath"
    Write-Host "========================================"

    $CommandArgs = @(
        "run",
        "--summary-export", $SummaryPath
    ) + $K6Args + @($Script)

    $K6CommandText = ($CommandArgs | ForEach-Object {
        if ($_ -match '\s') {
            '"' + ($_ -replace '"', '\"') + '"'
        } else {
            $_
        }
    }) -join " "

    cmd.exe /d /c "k6 $K6CommandText 2>&1" | Tee-Object -FilePath $LogPath

    $K6ExitCode = $LASTEXITCODE

    if ($K6ExitCode -ne 0) {
        Write-Host ""
        Write-Host "FAILED: $Name"
        Write-Host "Exit code: $K6ExitCode"
        Write-Host "See log: $LogPath"
        Write-Host "See summary: $SummaryPath"
        exit $K6ExitCode
    }

    Write-Host "PASSED: $Name"
    Start-Sleep -Seconds 30
}

$CommonArgs = @(
    "-e", "ENV=local",
    "-e", "DEBUG_ERRORS=false",
    "-e", "PREFLIGHT=true",
    "-e", "ABORT_ON_TOO_MANY_ERRORS=true",
    "-e", "ABORT_DELAY=30s"
)

#Run-K6Test `
#    -Name "PLT-SP-01-browse-search-spike" `
#    -Script "scripts/spike/browse-search.spike.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "BASELINE_VUS=20",
#    "-e", "PEAK_VUS=200",
#    "-e", "WARMUP_DURATION=30s",
#    "-e", "SPIKE_RAMP_DURATION=15s",
#    "-e", "SPIKE_HOLD_DURATION=2m",
#    "-e", "RECOVERY_DURATION=30s",
#    "-e", "COOLDOWN_DURATION=45s",
#    "-e", "ABORT_MAX_HTTP_ERROR_RATE=0.4",
#    "-e", "ABORT_MIN_CHECK_RATE=0.3",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.3"
#))

Run-K6Test `
    -Name "PLT-SP-03-checkin-gate-spike" `
    -Script "scripts/spike/checkin.spike.js" `
    -K6Args ($CommonArgs + @(
    "-e", "BASELINE_SCAN_RATE=60",
    "-e", "PEAK_SCAN_RATE=300",
    "-e", "PREALLOCATED_VUS=30",
    "-e", "MAX_VUS=100",
    "-e", "WARMUP_DURATION=30s",
    "-e", "SPIKE_RAMP_DURATION=15s",
    "-e", "SPIKE_HOLD_DURATION=2m",
    "-e", "RECOVERY_DURATION=30s",
    "-e", "COOLDOWN_DURATION=45s",
    "-e", "PREFLIGHT_SCAN=true",
    "-e", "ABORT_MAX_HTTP_ERROR_RATE=0.4",
    "-e", "ABORT_MIN_CHECK_RATE=0.3",
    "-e", "ABORT_MIN_QR_RATE=0.3",
    "-e", "ABORT_MIN_SCAN_RATE=0.3"
))

Write-Host ""
Write-Host "========================================"
Write-Host "ALL SPIKE TESTS COMPLETED"
Write-Host "Summary saved to: $SummaryDir"
Write-Host "Raw logs saved to: $RawDir"
Write-Host "========================================"