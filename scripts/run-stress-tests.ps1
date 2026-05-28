# scripts/run-stress-tests.ps1

$ErrorActionPreference = "Stop"

$SummaryDir = "results/summary"
$RawDir = "results/raw"

New-Item -ItemType Directory -Force -Path $SummaryDir | Out-Null
New-Item -ItemType Directory -Force -Path $RawDir | Out-Null

Write-Host "========================================"
Write-Host "EvoTicket k6 Stress Test Run"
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

        # Stress test có thể fail ở mức tải cao.
        # Không exit ngay để vẫn chạy được các mức sau nếu cần.
        # Nếu muốn dừng ngay khi fail, đổi dòng dưới thành: exit $K6ExitCode
        return
    }

    Write-Host "PASSED: $Name"
    Start-Sleep -Seconds 30
}

$CommonArgs = @(
    "-e", "ENV=local",
    "-e", "DEBUG_ERRORS=false",
    "-e", "PREFLIGHT=true",
    "-e", "ABORT_ON_TOO_MANY_ERRORS=true",
    "-e", "ABORT_DELAY=45s",
    "-e", "ABORT_MAX_HTTP_ERROR_RATE=0.5",
    "-e", "ABORT_MIN_CHECK_RATE=0.3"
)

# ============================================================
# PLT-ST-01 Browse/Search Stress
# Mục tiêu: tăng tải đọc cao hơn load test để quan sát p95/error.
# ============================================================

#Run-K6Test `
#    -Name "PLT-ST-01-browse-search-200vus" `
#    -Script "scripts/stress/browse-search.stress.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=200",
#    "-e", "DURATION=4m",
#    "-e", "PASS_MAX_P95_MS=2500",
#    "-e", "PASS_MAX_HTTP_ERROR_RATE=0.10",
#    "-e", "PASS_MIN_CHECK_RATE=0.80",
#    "-e", "PASS_MIN_BUSINESS_RATE=0.80",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.3"
#))
#
#Run-K6Test `
#    -Name "PLT-ST-01-browse-search-300vus" `
#    -Script "scripts/stress/browse-search.stress.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=300",
#    "-e", "DURATION=4m",
#    "-e", "PASS_MAX_P95_MS=3000",
#    "-e", "PASS_MAX_HTTP_ERROR_RATE=0.15",
#    "-e", "PASS_MIN_CHECK_RATE=0.70",
#    "-e", "PASS_MIN_BUSINESS_RATE=0.70",
#    "-e", "ABORT_MIN_BUSINESS_RATE=0.3"
#))

# ============================================================
# PLT-ST-02 Ticket Hold Stress
# Mục tiêu: gây áp lực lên Redis hold / inventory lock.
# ============================================================

#Run-K6Test `
#    -Name "PLT-ST-02-ticket-hold-100vus" `
#    -Script "scripts/stress/ticket-hold.stress.js" `
#    -K6Args ($CommonArgs + @(
#    "-e", "VUS=100",
#    "-e", "DURATION=4m",
#    "-e", "PASS_MAX_P95_MS=3000",
#    "-e", "PASS_MAX_HTTP_ERROR_RATE=0.15",
#    "-e", "PASS_MIN_CHECK_RATE=0.75",
#    "-e", "PASS_MIN_HOLD_RATE=0.60",
#    "-e", "ABORT_MIN_HOLD_RATE=0.2"
#))

Run-K6Test `
    -Name "PLT-ST-02-ticket-hold-200vus" `
    -Script "scripts/stress/ticket-hold.stress.js" `
    -K6Args ($CommonArgs + @(
    "-e", "VUS=200",
    "-e", "DURATION=4m",
    "-e", "PASS_MAX_P95_MS=3500",
    "-e", "PASS_MAX_HTTP_ERROR_RATE=0.20",
    "-e", "PASS_MIN_CHECK_RATE=0.65",
    "-e", "PASS_MIN_HOLD_RATE=0.45",
    "-e", "ABORT_MIN_HOLD_RATE=0.2"
))

Write-Host ""
Write-Host "========================================"
Write-Host "STRESS TESTS COMPLETED"
Write-Host "Summary saved to: $SummaryDir"
Write-Host "Raw logs saved to: $RawDir"
Write-Host "========================================"