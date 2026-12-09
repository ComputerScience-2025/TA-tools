# PowerShell Script for Checking Coverage Threshold

$ErrorActionPreference = "Stop"

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "Checking coverage threshold..." -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan

# Parse coverage from cobertura XML
$coverageFile = "coverage-output/coverage.cobertura.xml"
if (-not (Test-Path $coverageFile)) {
    Write-Host "❌ Error: Coverage file not found" -ForegroundColor Red
    exit 1
}

[xml]$coverageXml = Get-Content $coverageFile

# Extract coverage rates
$lineRate = [double]$coverageXml.coverage.'line-rate'
$branchRate = [double]$coverageXml.coverage.'branch-rate'

# Convert to percentage
$lineCoverage = [math]::Round($lineRate * 100, 2)
$branchCoverage = [math]::Round($branchRate * 100, 2)

Write-Host "Line Coverage: $lineCoverage%" -ForegroundColor Yellow
Write-Host "Branch Coverage: $branchCoverage%" -ForegroundColor Yellow
Write-Host ""

# Parse detailed statistics
$linesCovered = $coverageXml.coverage.'lines-covered'
$linesValid = $coverageXml.coverage.'lines-valid'
$branchesCovered = $coverageXml.coverage.'branches-covered'
$branchesValid = $coverageXml.coverage.'branches-valid'

Write-Host "Statistics:" -ForegroundColor Cyan
Write-Host "  Lines Covered: $linesCovered / $linesValid"
Write-Host "  Branches Covered: $branchesCovered / $branchesValid"
Write-Host ""

# Find uncovered methods and collect method-level coverage
Write-Host "Analyzing coverage by method..." -ForegroundColor Yellow

$uncoveredMethods = @()
$partiallyCoveredMethods = @{}
$allMethods = @()

foreach ($package in $coverageXml.coverage.packages.package) {
    foreach ($class in $package.classes.class) {
        $className = $class.name
        $filename = $class.filename
        
        # Skip test files
        if ($filename -match 'Test' -or $filename -match 'test') {
            continue
        }
        
        foreach ($method in $class.methods.method) {
            $methodName = $method.name
            
            $lines = $method.lines.line
            if ($null -eq $lines) { continue }
            
            # Normalize to array (single line methods return XmlElement, not array)
            if ($lines -isnot [System.Array]) {
                $lines = @($lines)
            }
            
            # Count lines properly
            $totalLines = $lines.Count
            if ($totalLines -eq 0) { $totalLines = 1 }  # Handle edge case
            
            # Count covered lines - more robust for single-element arrays
            $coveredLines = 0
            foreach ($line in $lines) {
                if ([int]$line.hits -gt 0) {
                    $coveredLines++
                }
            }
            
            $methodCoverage = if ($totalLines -gt 0) { [math]::Round(($coveredLines / $totalLines) * 100, 1) } else { 0 }
            
            # Store all methods with coverage info
            $allMethods += [PSCustomObject]@{
                Class = $className.Split('/')[-1]
                Method = $methodName
                File = $filename
                Coverage = $methodCoverage
                CoveredLines = $coveredLines
                TotalLines = $totalLines
                Status = if ($methodCoverage -eq 100) { "[OK]" } elseif ($methodCoverage -eq 0) { "[!!]" } else { "[~~]" }
            }
            
            if ($totalLines -gt 0 -and $coveredLines -eq 0) {
                # Completely uncovered
                $uncoveredMethods += @{
                    Class = $className.Split('/')[-1]
                    Method = $methodName
                    File = $filename
                }
            }
            elseif ($coveredLines -lt $totalLines) {
                # Partially covered
                $uncoveredLineNumbers = $lines | Where-Object { [int]$_.hits -eq 0 } | ForEach-Object { $_.number }
                $key = "$($className.Split('/')[-1])::$methodName"
                if (-not $partiallyCoveredMethods.ContainsKey($key)) {
                    $partiallyCoveredMethods[$key] = @()
                }
                $partiallyCoveredMethods[$key] += $uncoveredLineNumbers
            }
        }
    }
}

# Display method-level coverage table
Write-Host ""
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "METHOD-LEVEL COVERAGE" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

if ($allMethods.Count -eq 0) {
    Write-Host "WARNING: No methods found to analyze" -ForegroundColor Yellow
} else {
    # Sort by coverage ascending (show lowest coverage first)
    $sortedMethods = $allMethods | Sort-Object Coverage, Class, Method
    
    Write-Host "Status  Coverage  Lines      Method" -ForegroundColor White
    Write-Host "------  --------  ---------  ----------------------------------------" -ForegroundColor Gray
    
    foreach ($method in $sortedMethods) {
        $coverageStr = "$($method.Coverage)%".PadRight(8)
        $linesStr = "$($method.CoveredLines)/$($method.TotalLines)".PadRight(9)
        $methodFullName = "$($method.Class)::$($method.Method)"
        
        $color = if ($method.Coverage -eq 100) { "Green" }
                 elseif ($method.Coverage -eq 0) { "Red" }
                 elseif ($method.Coverage -lt 80) { "Yellow" }
                 else { "White" }
        
        Write-Host "$($method.Status)      $coverageStr  $linesStr  $methodFullName" -ForegroundColor $color
    }
    
    Write-Host ""
    
    # Summary statistics
    $fullyCovered = ($allMethods | Where-Object { $_.Coverage -eq 100 }).Count
    $partiallyCovered = ($allMethods | Where-Object { $_.Coverage -gt 0 -and $_.Coverage -lt 100 }).Count
    $notCovered = ($allMethods | Where-Object { $_.Coverage -eq 0 }).Count
    $avgCoverage = [math]::Round(($allMethods | Measure-Object -Property Coverage -Average).Average, 1)
    
    Write-Host "Summary:" -ForegroundColor Cyan
    Write-Host "  [OK] Fully covered:     $fullyCovered / $($allMethods.Count)" -ForegroundColor Green
    Write-Host "  [~~] Partially covered: $partiallyCovered / $($allMethods.Count)" -ForegroundColor Yellow
    Write-Host "  [!!] Not covered:       $notCovered / $($allMethods.Count)" -ForegroundColor Red
    Write-Host "  [>>] Avg per-method:    $avgCoverage% (each method weighted equally)" -ForegroundColor White
    Write-Host ""
    Write-Host "Note: Overall line coverage is $lineCoverage% ($linesCovered/$linesValid lines executed)" -ForegroundColor Cyan
    Write-Host "      Method average treats each method equally regardless of size" -ForegroundColor Gray
    Write-Host ""
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

# Create summary report with method-level details
$reportDir = "coverage-report"
if (-not (Test-Path $reportDir)) {
    New-Item -ItemType Directory -Path $reportDir | Out-Null
}

# Save method-level coverage to file
$methodCoverageFile = Join-Path $reportDir "method-coverage.txt"
$methodContent = "METHOD-LEVEL COVERAGE REPORT`n"
$methodContent += "Generated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`n"
$methodContent += "=" * 80 + "`n`n"

if ($allMethods.Count -gt 0) {
    $methodContent += "Status  Coverage  Lines      Method`n"
    $methodContent += "------  --------  ---------  ----------------------------------------`n"
    
    foreach ($method in $sortedMethods) {
        $coverageStr = "$($method.Coverage)%".PadRight(8)
        $linesStr = "$($method.CoveredLines)/$($method.TotalLines)".PadRight(9)
        $methodFullName = "$($method.Class)::$($method.Method)"
        $methodContent += "$($method.Status)      $coverageStr  $linesStr  $methodFullName`n"
    }
    
    $methodContent += "`n"
    $methodContent += "Summary:`n"
    $methodContent += "  [OK] Fully covered:     $fullyCovered / $($allMethods.Count)`n"
    $methodContent += "  [~~] Partially covered: $partiallyCovered / $($allMethods.Count)`n"
    $methodContent += "  [!!] Not covered:       $notCovered / $($allMethods.Count)`n"
    $methodContent += "  [>>] Avg per-method:    $avgCoverage% (each method weighted equally)`n"
    $methodContent += "`n"
    $methodContent += "Note: Overall line coverage is $lineCoverage% ($linesCovered/$linesValid lines executed)`n"
    $methodContent += "      Method average treats each method equally regardless of size`n"
}

$methodContent | Out-File -FilePath $methodCoverageFile -Encoding UTF8
Write-Host "Method-level coverage saved to: $methodCoverageFile" -ForegroundColor Cyan
Write-Host ""

$summaryFile = Join-Path $reportDir "summary.txt"
$summaryContent = "### 📊 Coverage: $lineCoverage%`n`n"

if ($lineCoverage -ge 100) {
    $summaryContent += "✅ **EXCELLENT!** 100% code coverage achieved!`n`n"
}
elseif ($lineCoverage -ge 99) {
    $summaryContent += "✅ **GOOD!** 99%+ code coverage (acceptable)`n`n"
}
else {
    $summaryContent += "⚠️ **NEEDS IMPROVEMENT** - Coverage below 99%`n`n"
}

$summaryContent += "**Statistics:**`n"
$summaryContent += "- Lines: $linesCovered / $linesValid`n"
$summaryContent += "- Branches: $branchesCovered / $branchesValid`n`n"

if ($uncoveredMethods.Count -gt 0) {
    $summaryContent += "**⚠️ Uncovered Methods ($($uncoveredMethods.Count)):**`n"
    $displayCount = [Math]::Min(20, $uncoveredMethods.Count)
    for ($i = 0; $i -lt $displayCount; $i++) {
        $method = $uncoveredMethods[$i]
        $summaryContent += "- ``$($method.Class).$($method.Method)```n"
    }
    if ($uncoveredMethods.Count -gt 20) {
        $summaryContent += "- ... and $($uncoveredMethods.Count - 20) more`n"
    }
    $summaryContent += "`n"
}

if ($partiallyCoveredMethods.Count -gt 0) {
    $summaryContent += "**Partially Covered Methods ($($partiallyCoveredMethods.Count)):**`n"
    $count = 0
    foreach ($methodKey in $partiallyCoveredMethods.Keys | Select-Object -First 10) {
        $lines = $partiallyCoveredMethods[$methodKey]
        $summaryContent += "- ``$methodKey`` - Lines: $($lines[0..4] -join ', ')"
        if ($lines.Count -gt 5) {
            $summaryContent += " ... (+$($lines.Count - 5) more)"
        }
        $summaryContent += "`n"
        $count++
    }
    if ($partiallyCoveredMethods.Count -gt 10) {
        $summaryContent += "- ... and $($partiallyCoveredMethods.Count - 10) more methods`n"
    }
}

$summaryContent | Out-File -FilePath $summaryFile -Encoding UTF8

Write-Host ""
Get-Content $summaryFile | Write-Host
Write-Host ""

# Check threshold
$threshold = 99.0

if ($lineCoverage -ge 100.0) {
    Write-Host "✅ SUCCESS: 100% coverage achieved!" -ForegroundColor Green
}
elseif ($lineCoverage -ge $threshold) {
    Write-Host "✅ PASS: Coverage is $lineCoverage% (>= $threshold%)" -ForegroundColor Green
}
else {
    Write-Host "⚠️  Coverage is $lineCoverage% (below $threshold%)" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Consider adding more tests to improve coverage!" -ForegroundColor Yellow
}

Write-Host "=========================================" -ForegroundColor Cyan

# Report the real status. The caller keeps generating the report and the CI
# step remains non-blocking (continue-on-error), but the summary and comment
# must not claim success when coverage is below the threshold.
if ($lineCoverage -ge $threshold) {
    exit 0
}
exit 1