# scripts/run-load-tests.ps1

$ErrorActionPreference = "Stop"

$SummaryDir = "results/summary"
$RawDir = "results/raw"

New-Item -ItemType Directory -Force -Path $SummaryDir | Out-Null
New-Item -ItemType Directory -Force -Path $RawDir | Out-Null

Write-Host "========================================"
Write-Host "EvoTicket k6 Load Test Run"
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
    "-e", "ABORT_DELAY=30s",
    "-e", "ABORT_MAX_HTTP_ERROR_RATE=0.2",
    "-e", "ABORT_MIN_CHECK_RATE=0.5"
)

#Run-K6Test `
#    -Name "PLT-LD-01-browse-search" `
#    -Script "scripts/load/browse-search.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=50",
#    "-e", "DURATION=10m",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.5"
#))
#
#Run-K6Test `
#    -Name "PLT-LD-02-event-detail" `
#    -Script "scripts/load/event-detail.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=100",
#    "-e", "DURATION=10m",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.5"
#))

#Run-K6Test `
#    -Name "PLT-LD-03-booking-ticket-types" `
#    -Script "scripts/load/booking-ticket-types.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=50",
#    "-e", "DURATION=10m",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.5"
#))

#Run-K6Test `
#    -Name "PLT-LD-04-ticket-hold" `
#    -Script "scripts/load/ticket-hold.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=100",
#    "-e", "DURATION=10m",
#    "-e", "ABORT_MIN_HOLD_RATE=0.5"
#))
#
#Run-K6Test `
#    -Name "PLT-LD-05-primary-order" `
#    -Script "scripts/load/primary-order.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=100",
#    "-e", "DURATION=15m",
#    "-e", "ABORT_MIN_ORDER_RATE=0.5",
#    "-e", "ABORT_MIN_DUPLICATE_GUARD_RATE=0.5"
#))

#Run-K6Test `
#    -Name "PLT-LD-06-payment-callback" `
#    -Script "scripts/load/payment-callback.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "CALLBACK_ORDER_COUNT=20",
#    "-e", "CALLBACK_RATE=60",
#    "-e", "PREALLOCATED_VUS=20",
#    "-e", "MAX_VUS=100",
#    "-e", "DURATION=10m",
#    "-e", "SEPAY_SECRET_KEY=dev-sepay-secret",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.5"
#))

#Run-K6Test `
#    -Name "PLT-LD-07-checkin" `
#    -Script "scripts/load/checkin.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "SCAN_RATE=120",
#    "-e", "PREALLOCATED_VUS=20",
#    "-e", "MAX_VUS=100",
#    "-e", "DURATION=10m",
#    "-e", "PREFLIGHT_SCAN=true",
#    "-e", "ABORT_MIN_QR_RATE=0.5",
#    "-e", "ABORT_MIN_SCAN_RATE=0.5"
#))
#
#Run-K6Test `
#    -Name "PLT-LD-08-resale" `
#    -Script "scripts/load/resale.load.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=50",
#    "-e", "DURATION=10m",
#    "-e", "ABORT_MIN_SOLD_TWICE_GUARD_RATE=0.5"
#))

Write-Host ""
Write-Host "========================================"
Write-Host "ALL LOAD TESTS COMPLETED"
Write-Host "Summary saved to: $SummaryDir"
Write-Host "Raw logs saved to: $RawDir"
Write-Host "========================================"