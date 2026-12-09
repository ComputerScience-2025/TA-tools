# PowerShell Script for Generating Coverage Report
#
# ReportGenerator output (HTML/TextSummary/badges in coverage-report/) is for
# humans and artifacts only. Pass/fail and every percentage in the PR comment
# come from csharp-check-coverage.ps1 and coverage-output/coverage-summary.txt
# (computed from the Cobertura XML integers) - never parse Summary.txt here:
# its percentage is rounded differently, and its file name differs from the
# check script's summary only by case, so the two collide on case-insensitive
# filesystems (Windows/macOS development machines).

$ErrorActionPreference = "Stop"

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "Generating coverage report..." -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan

# Check if coverage file exists
$coverageFile = "coverage-output/coverage.cobertura.xml"
if (-not (Test-Path $coverageFile)) {
    Write-Host "❌ Error: Coverage file not found at $coverageFile" -ForegroundColor Red
    exit 1
}

# Install ReportGenerator tool if not already installed
Write-Host "Checking ReportGenerator tool..." -ForegroundColor Yellow
$toolList = dotnet tool list --global 2>&1 | Select-String "dotnet-reportgenerator-globaltool"
if (-not $toolList) {
    Write-Host "Installing ReportGenerator tool..." -ForegroundColor Yellow
    dotnet tool install --global dotnet-reportgenerator-globaltool --version 5.3.11
    if ($LASTEXITCODE -ne 0) {
        Write-Host "❌ Error: Failed to install ReportGenerator tool" -ForegroundColor Red
        exit $LASTEXITCODE
    }
    Write-Host "✓ ReportGenerator tool installed successfully" -ForegroundColor Green
} else {
    Write-Host "✓ ReportGenerator tool already installed" -ForegroundColor Green
}

# Get the reportgenerator path
$reportGenPath = if ($env:USERPROFILE) { 
    Join-Path $env:USERPROFILE ".dotnet\tools\reportgenerator.exe" 
} else { 
    "reportgenerator" 
}

# Create report directory
$reportDir = "coverage-report"
if (Test-Path $reportDir) {
    Remove-Item $reportDir -Recurse -Force
}
New-Item -ItemType Directory -Path $reportDir | Out-Null

# Generate HTML report
Write-Host "Generating report..." -ForegroundColor Yellow
& $reportGenPath `
    "-reports:$coverageFile" `
    "-targetdir:$reportDir" `
    "-reporttypes:Html;TextSummary;Badges;MarkdownSummaryGithub" `
    "-verbosity:Info"

if ($LASTEXITCODE -ne 0) {
    Write-Host "❌ Error generating report" -ForegroundColor Red
    exit $LASTEXITCODE
}

Write-Host ""
Write-Host "✓ Coverage report generated at $reportDir/" -ForegroundColor Green
Write-Host ""

# Display summary if available
$summaryFile = Join-Path $reportDir "Summary.txt"
if (Test-Path $summaryFile) {
    Write-Host "Coverage Summary:" -ForegroundColor Cyan
    Get-Content $summaryFile | Write-Host
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "To view the full report, open: $reportDir\index.html" -ForegroundColor Green
