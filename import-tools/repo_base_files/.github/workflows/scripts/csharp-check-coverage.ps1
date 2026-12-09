# PowerShell Script for Checking Coverage Threshold
#
# REQUIREMENTS / METRIC DEFINITION:
# - Pass iff lines-covered == lines-valid (exactly 100%) over the submitted
#   library classes. Scope is the SourceProject package (by package name,
#   never by filename substring); driver and test files are excluded upstream
#   in csharp-setup-project.ps1. The CI step is continue-on-error, so this
#   exit code reports in the PR comment without blocking the PR.
# - Percentages are computed from the Cobertura XML covered/valid integers
#   (scoped, de-duplicated by file+line with covered-wins), never from
#   Coverlet's floating-point line-rate attribute, whose rounding produced
#   off-by-0.01 percentages. coverage-output/coverage-summary.txt is the
#   machine-readable contract consumed by P4.yml; this script's human
#   summary is named coverage-summary.txt so it cannot collide with
#   ReportGenerator's Summary.txt on case-insensitive filesystems.
# - Compiler-generated methods (.ctor, accessors, lambdas, state machines)
#   and methods with no coverable lines are reported separately and excluded
#   from the uncovered-method headline; their lines still count in the line
#   denominator, matching a Rider snapshot filtered to library classes.
# - Branch pinpoints are listed only for branches inside a function that
#   already has uncovered lines. Rider/dotCover coverage is statement-based
#   with no branch markers, so pure branch-outcome misses on covered lines
#   (ternary, ??, short-circuit conditions) have no Rider counterpart and
#   are deliberately not pinpointed; aggregate branch counts stay as
#   informational Coverlet totals. Together with csharp-run-coverage.ps1
#   this enforces: misses pinpointed here are also misses in Rider, while
#   Rider-only statement misses on covered lines are accepted leniency.
#
# The Cobertura XML produced by Coverlet is the single source of truth.
# Percentages here are computed from the exact covered/valid line integers,
# never from Coverlet's floating-point line-rate attribute (which in practice
# carries values such as 0.5146999... and produced off-by-0.01 percentages).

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

# Root totals reported by Coverlet (all assemblies in the file)
$rootLinesCovered = [int]$coverageXml.coverage.'lines-covered'
$rootLinesValid = [int]$coverageXml.coverage.'lines-valid'
$rootBranchesCovered = [int]$coverageXml.coverage.'branches-covered'
$rootBranchesValid = [int]$coverageXml.coverage.'branches-valid'

# Scope the report to the submitted code only. The generated test project is a
# separate assembly (package), and the package name is a far more reliable
# discriminator than matching "Test" in a filename.
$allPackages = @($coverageXml.coverage.packages.package | Where-Object { $null -ne $_ })
$sourcePackages = @($allPackages | Where-Object { $_.name -eq 'SourceProject' })
$selectedPackages = if ($sourcePackages.Count -gt 0) { $sourcePackages } else { $allPackages }

# Scoped line totals: a source line counts once, and counts as covered if any
# class entry for that file+line was hit. This keeps the percentage, the
# uncovered-line list and the threshold decision describing the same lines.
$scopedLineHits = @{}
foreach ($package in $selectedPackages) {
    if ($null -eq $package.classes) { continue }
    foreach ($class in @($package.classes.class | Where-Object { $null -ne $_ })) {
        if ($null -eq $class.lines -or $null -eq $class.lines.line) { continue }
        $filename = $class.filename
        foreach ($line in @($class.lines.line | Where-Object { $null -ne $_ })) {
            $key = "$filename|$([int]$line.number)"
            $covered = [int]$line.hits -gt 0
            if ($covered) {
                $scopedLineHits[$key] = $true
            }
            elseif (-not $scopedLineHits.ContainsKey($key)) {
                $scopedLineHits[$key] = $false
            }
        }
    }
}

$linesValid = $scopedLineHits.Count
$linesCovered = @($scopedLineHits.Values | Where-Object { $_ }).Count
$branchesCovered = $rootBranchesCovered
$branchesValid = $rootBranchesValid

if ($linesValid -ne $rootLinesValid -or $linesCovered -ne $rootLinesCovered) {
    Write-Host "⚠️  Scoped SourceProject line totals ($linesCovered/$linesValid) differ from the XML root totals ($rootLinesCovered/$rootLinesValid); reporting the scoped totals." -ForegroundColor Yellow
}

$lineCoverageExact = if ($linesValid -gt 0) { ($linesCovered * 100.0) / $linesValid } else { 0.0 }
$branchCoverageExact = if ($branchesValid -gt 0) { ($branchesCovered * 100.0) / $branchesValid } else { 0.0 }
$invariant = [System.Globalization.CultureInfo]::InvariantCulture
$lineCoverage = [math]::Round($lineCoverageExact, 2)
$branchCoverage = [math]::Round($branchCoverageExact, 2)
$lineCoverageDisplay = $lineCoverage.ToString($invariant)
$branchCoverageDisplay = $branchCoverage.ToString($invariant)

# Cross-check Coverlet's own line-rate attribute so a collection problem is visible
try {
    $reportedRate = [double]::Parse([string]$coverageXml.coverage.'line-rate', $invariant)
    $rootExact = if ($rootLinesValid -gt 0) { ($rootLinesCovered * 100.0) / $rootLinesValid } else { 0.0 }
    if ([math]::Abs(($reportedRate * 100.0) - $rootExact) -gt 0.05) {
        Write-Host "⚠️  Coverlet line-rate attribute ($([math]::Round($reportedRate * 100, 2))%) disagrees with the exact covered/valid ratio ($([math]::Round($rootExact, 2))%)." -ForegroundColor Yellow
    }
}
catch {
    Write-Host "⚠️  Could not cross-check Coverlet line-rate attribute: $_" -ForegroundColor Yellow
}

Write-Host "Line Coverage: $lineCoverageDisplay%" -ForegroundColor Yellow
Write-Host "Branch Coverage: $branchCoverageDisplay%" -ForegroundColor Yellow
Write-Host ""
Write-Host "Statistics:" -ForegroundColor Cyan
Write-Host "  Lines Covered: $linesCovered / $linesValid"
Write-Host "  Branches Covered: $branchesCovered / $branchesValid"
Write-Host ""

function Test-IsGeneratedMethod {
    param(
        [string]$ClassName,
        [string]$MethodName
    )
    if ($ClassName -match '<') { return $true }
    if ($MethodName -in @('.ctor', '.cctor')) { return $true }
    if ($MethodName -match '^<' -or $MethodName -match 'b__' -or $MethodName -match '^(get|set)_') { return $true }
    return $false
}

# Find uncovered methods and collect method-level coverage
Write-Host "Analyzing coverage by method..." -ForegroundColor Yellow

$uncoveredMethods = @()
$partiallyCoveredMethods = @{}
$allMethods = @()
$generatedMethods = @()
$noLineMethods = @()
# Index from "file|line" to the methods covering that line, used below to
# attribute partially covered branches to a function.
$lineToMethodKeys = @{}
$methodInfoByKey = @{}

foreach ($package in $selectedPackages) {
    if ($null -eq $package.classes) { continue }
    foreach ($class in @($package.classes.class | Where-Object { $null -ne $_ })) {
        $className = $class.name
        $filename = $class.filename
        $displayClass = $className.Split('/')[-1]

        if ($null -eq $class.methods) { continue }

        foreach ($method in @($class.methods.method | Where-Object { $null -ne $_ })) {
            $methodName = $method.name
            $signature = $method.signature
            if ($null -eq $signature) { $signature = "" }
            $displayName = if ($signature -ne "") { "$displayClass.$methodName$signature" } else { "$displayClass.$methodName" }

            # Methods without coverable lines (abstract/interface members) are
            # reported separately instead of being silently dropped or counted
            # as uncovered.
            if ($null -eq $method.lines -or $null -eq $method.lines.line) {
                $noLineMethods += $displayName
                continue
            }

            # De-duplicate line numbers within the method; a line is covered if
            # any entry for it was hit.
            $methodLineHits = @{}
            foreach ($line in @($method.lines.line | Where-Object { $null -ne $_ })) {
                $number = [int]$line.number
                $covered = [int]$line.hits -gt 0
                if ($covered) {
                    $methodLineHits[$number] = $true
                }
                elseif (-not $methodLineHits.ContainsKey($number)) {
                    $methodLineHits[$number] = $false
                }
            }

            $totalLines = $methodLineHits.Count
            if ($totalLines -eq 0) {
                $noLineMethods += $displayName
                continue
            }
            $coveredLines = @($methodLineHits.Values | Where-Object { $_ }).Count
            $methodCoverage = [math]::Round(($coveredLines * 100.0) / $totalLines, 1)
            $isGenerated = Test-IsGeneratedMethod -ClassName $className -MethodName $methodName

            # Register this method in the line index for branch attribution,
            # including generated methods (their branches follow the same rule).
            $methodKey = "$className::$methodName::$signature"
            $methodInfoByKey[$methodKey] = @{
                Display = $displayName
                HasUncoveredLines = ($coveredLines -lt $totalLines)
            }
            foreach ($number in $methodLineHits.Keys) {
                $indexKey = "$filename|$number"
                if (-not $lineToMethodKeys.ContainsKey($indexKey)) {
                    $lineToMethodKeys[$indexKey] = @()
                }
                $lineToMethodKeys[$indexKey] += $methodKey
            }

            $entry = [PSCustomObject]@{
                Class = $displayClass
                Method = $methodName
                Signature = $signature
                DisplayName = $displayName
                File = $filename
                Coverage = $methodCoverage
                CoveredLines = $coveredLines
                TotalLines = $totalLines
                IsGenerated = $isGenerated
                Status = if ($methodCoverage -eq 100) { "[OK]" } elseif ($methodCoverage -eq 0) { "[!!]" } else { "[~~]" }
            }

            if ($isGenerated) {
                $generatedMethods += $entry
                continue
            }

            $allMethods += $entry

            if ($coveredLines -eq 0) {
                $uncoveredMethods += @{
                    Class = $displayClass
                    Method = $methodName
                    Signature = $signature
                    Display = $displayName
                }
            }
            elseif ($coveredLines -lt $totalLines) {
                $uncoveredLineNumbers = @($methodLineHits.Keys | Where-Object { -not $methodLineHits[$_] } | Sort-Object)
                $key = "$className::$methodName::$signature"
                if (-not $partiallyCoveredMethods.ContainsKey($key)) {
                    $partiallyCoveredMethods[$key] = @{}
                }
                foreach ($number in $uncoveredLineNumbers) {
                    $partiallyCoveredMethods[$key][$number] = $true
                }
                # Keep a display name alongside the line set for the summary
                $partiallyCoveredMethods["$key|Display"] = $displayName
            }
        }
    }
}

# Partially covered branches, pinpointed only when the containing function
# already has uncovered lines. Rider/dotCover coverage is statement-based
# (a line is flagged when at least one statement in it is uncovered) and has
# no branch-outcome markers, so pure branch-outcome misses on otherwise
# covered lines (ternary, ??, short-circuit conditions) have no Rider
# counterpart and are not pinpointed here; the aggregate branch counts
# above remain informational Coverlet totals.
$reportedBranches = @()
$seenBranches = @{}
foreach ($package in $selectedPackages) {
    if ($null -eq $package.classes) { continue }
    foreach ($class in @($package.classes.class | Where-Object { $null -ne $_ })) {
        if ($null -eq $class.lines -or $null -eq $class.lines.line) { continue }
        $branchFilename = $class.filename
        $branchBaseName = (($branchFilename -replace '\\', '/') -split '/')[-1]
        foreach ($line in @($class.lines.line | Where-Object { $null -ne $_ })) {
            if ([string]$line.branch -ne 'true') { continue }
            $condCovText = [string]$line.'condition-coverage'
            if ($condCovText -notmatch '^([\d.]+)%') { continue }
            $condCovDisplay = $Matches[1]
            $condCov = [double]::Parse($condCovDisplay, $invariant)
            if ($condCov -ge 100.0) { continue }

            $indexKey = "$branchFilename|$([int]$line.number)"
            $candidateKeys = $lineToMethodKeys[$indexKey]
            if ($null -eq $candidateKeys) { continue }
            $chosenKey = $null
            foreach ($candidateKey in @($candidateKeys)) {
                if ($methodInfoByKey[$candidateKey].HasUncoveredLines) {
                    $chosenKey = $candidateKey
                    break
                }
            }
            if ($null -eq $chosenKey) { continue }

            $branchKey = "$indexKey|$condCovDisplay|$chosenKey"
            if ($seenBranches.ContainsKey($branchKey)) { continue }
            $seenBranches[$branchKey] = $true
            $reportedBranches += [PSCustomObject]@{
                File = $branchBaseName
                Line = [int]$line.number
                ConditionCoverage = $condCovDisplay
                Method = $methodInfoByKey[$chosenKey].Display
            }
        }
    }
}
$reportedBranches = @($reportedBranches | Sort-Object File, Line, Method)

function Format-BranchList {
    param([object[]]$Branches)
    $lines = @()
    foreach ($branch in $Branches) {
        $lines += "- ``$($branch.File):L$($branch.Line)`` in ``$($branch.Method)`` - condition coverage $($branch.ConditionCoverage)%"
    }
    return $lines
}

function Format-MethodTable {
    param([object[]]$Methods)
    $lines = @()
    foreach ($method in $Methods) {
        $coverageStr = "$($method.Coverage)%".PadRight(8)
        $linesStr = "$($method.CoveredLines)/$($method.TotalLines)".PadRight(9)
        $lines += "$($method.Status)      $coverageStr  $linesStr  $($method.DisplayName)"
    }
    return $lines
}

# Display method-level coverage table
Write-Host ""
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "METHOD-LEVEL COVERAGE" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

$sortedMethods = @($allMethods | Sort-Object Coverage, Class, Method, Signature)
$sortedGenerated = @($generatedMethods | Sort-Object Coverage, Class, Method, Signature)
$fullyCovered = @($allMethods | Where-Object { $_.Coverage -eq 100 }).Count
$partiallyCovered = @($allMethods | Where-Object { $_.Coverage -gt 0 -and $_.Coverage -lt 100 }).Count
$notCovered = @($allMethods | Where-Object { $_.Coverage -eq 0 }).Count
$avgCoverage = if ($allMethods.Count -gt 0) { [math]::Round(($allMethods | Measure-Object -Property Coverage -Average).Average, 1) } else { 0 }

if ($allMethods.Count -eq 0) {
    Write-Host "WARNING: No hand-written methods found to analyze" -ForegroundColor Yellow
} else {
    Write-Host "Status  Coverage  Lines      Method" -ForegroundColor White
    Write-Host "------  --------  ---------  ----------------------------------------" -ForegroundColor Gray

    foreach ($buildLine in (Format-MethodTable $sortedMethods)) {
        Write-Host $buildLine
    }

    Write-Host ""
    Write-Host "Summary:" -ForegroundColor Cyan
    Write-Host "  [OK] Fully covered:     $fullyCovered / $($allMethods.Count)" -ForegroundColor Green
    Write-Host "  [~~] Partially covered: $partiallyCovered / $($allMethods.Count)" -ForegroundColor Yellow
    Write-Host "  [!!] Not covered:       $notCovered / $($allMethods.Count)" -ForegroundColor Red
    Write-Host "  [>>] Avg per-method:    $avgCoverage% (each method weighted equally)" -ForegroundColor White
    Write-Host ""
    Write-Host "Note: Overall line coverage is $lineCoverageDisplay% ($linesCovered/$linesValid lines executed)" -ForegroundColor Cyan
    Write-Host "      Method average treats each method equally regardless of size" -ForegroundColor Gray
    Write-Host ""
}

if ($generatedMethods.Count -gt 0) {
    Write-Host "GENERATED METHODS (constructors, accessors, lambdas - not counted above): $($generatedMethods.Count)" -ForegroundColor DarkGray
    foreach ($buildLine in (Format-MethodTable $sortedGenerated)) {
        Write-Host $buildLine -ForegroundColor DarkGray
    }
    Write-Host ""
}

if ($noLineMethods.Count -gt 0) {
    Write-Host "Methods with no coverable lines (not counted): $($noLineMethods.Count)" -ForegroundColor DarkGray
    foreach ($name in $noLineMethods) {
        Write-Host "  - $name" -ForegroundColor DarkGray
    }
    Write-Host ""
}

if ($reportedBranches.Count -gt 0) {
    Write-Host "PARTIALLY COVERED BRANCHES (in functions with uncovered lines): $($reportedBranches.Count)" -ForegroundColor Yellow
    foreach ($branchLine in (Format-BranchList @($reportedBranches | Select-Object -First 20))) {
        Write-Host $branchLine -ForegroundColor Yellow
    }
    if ($reportedBranches.Count -gt 20) {
        Write-Host "- ... and $($reportedBranches.Count - 20) more (see coverage-report/coverage-summary.txt)" -ForegroundColor Yellow
    }
    Write-Host ""
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

# Create summary report with method-level details
$reportDir = "coverage-report"
if (-not (Test-Path $reportDir)) {
    New-Item -ItemType Directory -Path $reportDir | Out-Null
}

$threshold = 100.0
$coveragePass = ($linesValid -gt 0 -and $linesCovered -eq $linesValid)

# Save method-level coverage to file
$methodCoverageFile = Join-Path $reportDir "method-coverage.txt"
$methodContent = "METHOD-LEVEL COVERAGE REPORT`n"
$methodContent += "Generated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`n"
$methodContent += "=" * 80 + "`n`n"

if ($allMethods.Count -gt 0) {
    $methodContent += "Status  Coverage  Lines      Method`n"
    $methodContent += "------  --------  ---------  ----------------------------------------`n"

    foreach ($buildLine in (Format-MethodTable $sortedMethods)) {
        $methodContent += "$buildLine`n"
    }

    $methodContent += "`n"
    $methodContent += "Summary:`n"
    $methodContent += "  [OK] Fully covered:     $fullyCovered / $($allMethods.Count)`n"
    $methodContent += "  [~~] Partially covered: $partiallyCovered / $($allMethods.Count)`n"
    $methodContent += "  [!!] Not covered:       $notCovered / $($allMethods.Count)`n"
    $methodContent += "  [>>] Avg per-method:    $avgCoverage% (each method weighted equally)`n"
    $methodContent += "`n"
    $methodContent += "Note: Overall line coverage is $lineCoverageDisplay% ($linesCovered/$linesValid lines executed)`n"
    $methodContent += "      Method average treats each method equally regardless of size`n"
} else {
    $methodContent += "No hand-written methods found.`n"
}

if ($generatedMethods.Count -gt 0) {
    $methodContent += "`nGenerated methods (constructors, accessors, lambdas, state machines - not counted above): $($generatedMethods.Count)`n"
    $methodContent += "------  --------  ---------  ----------------------------------------`n"
    foreach ($buildLine in (Format-MethodTable $sortedGenerated)) {
        $methodContent += "$buildLine`n"
    }
}

if ($noLineMethods.Count -gt 0) {
    $methodContent += "`nMethods with no coverable lines (not counted): $($noLineMethods.Count)`n"
    foreach ($name in $noLineMethods) {
        $methodContent += "  - $name`n"
    }
}

if ($reportedBranches.Count -gt 0) {
    $methodContent += "`nPartially covered branches (only in functions with uncovered lines): $($reportedBranches.Count)`n"
    foreach ($branchLine in (Format-BranchList $reportedBranches)) {
        $methodContent += "$branchLine`n"
    }
}

$methodContent | Out-File -FilePath $methodCoverageFile -Encoding UTF8
Write-Host "Method-level coverage saved to: $methodCoverageFile" -ForegroundColor Cyan
Write-Host ""

# Human-readable summary. Named coverage-summary.txt so it can never collide
# with ReportGenerator's Summary.txt on case-insensitive filesystems.
$summaryFile = Join-Path $reportDir "coverage-summary.txt"
$summaryContent = "### 📊 Coverage: $lineCoverageDisplay%`n`n"

if ($coveragePass) {
    $summaryContent += "✅ **EXCELLENT!** 100% code coverage achieved!`n`n"
}
else {
    $summaryContent += "⚠️ **NEEDS IMPROVEMENT** - Coverage below 100%`n`n"
}

$summaryContent += "**Statistics:**`n"
$summaryContent += "- Lines: $linesCovered / $linesValid`n"
$summaryContent += "- Branches: $branchesCovered / $branchesValid`n`n"

if ($uncoveredMethods.Count -gt 0) {
    $summaryContent += "**⚠️ Uncovered Methods ($($uncoveredMethods.Count)):**`n"
    $displayCount = [Math]::Min(20, $uncoveredMethods.Count)
    for ($i = 0; $i -lt $displayCount; $i++) {
        $method = $uncoveredMethods[$i]
        $summaryContent += "- ``$($method.Display)```n"
    }
    if ($uncoveredMethods.Count -gt 20) {
        $summaryContent += "- ... and $($uncoveredMethods.Count - 20) more`n"
    }
    $summaryContent += "`n"
}

if ($generatedMethods.Count -gt 0) {
    $summaryContent += "**Generated methods excluded from the count above:** $($generatedMethods.Count) (constructors, accessors, lambdas - see method-coverage.txt)`n`n"
}

if ($noLineMethods.Count -gt 0) {
    $summaryContent += "**Methods with no coverable lines excluded from the count above:** $($noLineMethods.Count)`n`n"
}

$partialEntries = @($partiallyCoveredMethods.Keys | Where-Object { $_ -notmatch '\|Display$' })
if ($partialEntries.Count -gt 0) {
    $summaryContent += "**Partially Covered Methods ($($partialEntries.Count)):**`n"
    $shown = 0
    foreach ($methodKey in ($partialEntries | Sort-Object | Select-Object -First 10)) {
        $display = $partiallyCoveredMethods["$methodKey|Display"]
        $lines = @($partiallyCoveredMethods[$methodKey].Keys | Sort-Object)
        $summaryContent += "- ``$display`` - Lines: $($lines[0..4] -join ', ')"
        if ($lines.Count -gt 5) {
            $summaryContent += " ... (+$($lines.Count - 5) more)"
        }
        $summaryContent += "`n"
        $shown++
    }
    if ($partialEntries.Count -gt 10) {
        $summaryContent += "- ... and $($partialEntries.Count - 10) more methods`n"
    }
}

if ($reportedBranches.Count -gt 0) {
    $summaryContent += "**Partially Covered Branches ($($reportedBranches.Count)):**`n"
    foreach ($branchLine in (Format-BranchList @($reportedBranches | Select-Object -First 20))) {
        $summaryContent += "$branchLine`n"
    }
    if ($reportedBranches.Count -gt 20) {
        $summaryContent += "- ... and $($reportedBranches.Count - 20) more`n"
    }
    $summaryContent += "`n"
}

$summaryContent | Out-File -FilePath $summaryFile -Encoding UTF8

# Machine-readable summary consumed by the workflow's PR-comment step, so the
# percentage in the comment is never re-parsed from a human-readable report.
$machineSummary = @"
LinesCovered=$linesCovered
LinesValid=$linesValid
LineCoveragePercent=$($lineCoverageExact.ToString("0.00", $invariant))
BranchesCovered=$branchesCovered
BranchesValid=$branchesValid
BranchCoveragePercent=$($branchCoverageExact.ToString("0.00", $invariant))
ReportedPartialBranches=$($reportedBranches.Count)
ThresholdPercent=100
CoveragePass=$(if ($coveragePass) { "true" } else { "false" })
"@
$machineSummary | Out-File "coverage-output/coverage-summary.txt" -Encoding UTF8

Write-Host ""
Get-Content $summaryFile | Write-Host
Write-Host ""

# Check threshold: 100% of coverable lines must be executed
if ($coveragePass) {
    Write-Host "✅ SUCCESS: 100% coverage achieved!" -ForegroundColor Green
}
else {
    $missingLines = $linesValid - $linesCovered
    Write-Host "⚠️  Coverage is $lineCoverageDisplay% (below 100%: $missingLines of $linesValid lines not executed)" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Consider adding more tests to improve coverage!" -ForegroundColor Yellow
}

Write-Host "=========================================" -ForegroundColor Cyan

# Report the real status. The caller keeps generating the report and the CI
# step remains non-blocking (continue-on-error), but the summary and comment
# must not claim success when coverage is below 100%.
if ($coveragePass) {
    exit 0
}
exit 1
