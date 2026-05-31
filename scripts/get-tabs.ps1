param([int]$hwnd, [string]$cdpUrl = '')

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$uiaTabs = @()
try {
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty, $hwnd)
    $el = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
        [System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el) {
        # Find the Tab strip container first — only its direct TabItem children are real browser tabs
        $tabContainerCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Tab)
        $tabContainer = $el.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $tabContainerCond)
        if ($tabContainer) {
            $tabItemCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::TabItem)
            $tabItems = $tabContainer.FindAll([System.Windows.Automation.TreeScope]::Children, $tabItemCond)
            for ($i = 0; $i -lt $tabItems.Count; $i++) {
                $name = $tabItems[$i].Current.Name
                if ([string]::IsNullOrWhiteSpace($name) -or $name -eq 'New Tab' -or $name -eq '*') { continue }
                $uiaTabs += @{ tab_id = $i; title = $name }
            }
        }
    }
} catch {}

if ($uiaTabs.Count -ge 2) {
    $outFile = [System.IO.Path]::GetTempFileName() + ".json"
    @{ tabs = $uiaTabs; cdpUrl = $null } | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $outFile -Encoding UTF8 -Force
    Write-Output $outFile
    exit
}

# UIA returned <2 tabs — try CDP fallback (for Chromium browsers with custom tab strips)
$browserPid = 0
try { $browserPid = (Get-Process | Where-Object { $_.MainWindowHandle -eq $hwnd } | Select-Object -First 1).Id } catch {}

$foundUrl = ''
if ($cdpUrl) {
    # Use cached URL first
    try {
        $cdpTabs = Invoke-RestMethod -Uri "$cdpUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
        $foundUrl = $cdpUrl
        $tabsFromCdp = @()
        $i = 0
        foreach ($t in $cdpTabs) {
            if ($t.type -ne 'page') { continue }
            $title = $t.title
            if ([string]::IsNullOrWhiteSpace($title) -or $title -eq 'new tab' -or $title -eq 'about:blank') { continue }
            $tabsFromCdp += @{ tab_id = $i; title = $title }
            $i++
        }
    } catch { $foundUrl = '' }
}

if (-not $foundUrl) {
    # Build port→PID map to match CDP endpoint to this browser window
    $portPidMap = @{}
    try {
        (netstat -ano -p tcp 2>$null) | Select-String "LISTENING" | ForEach-Object {
            $parts = $_ -split '\s+'
            $addr = $parts[1]
            if ($addr -match ':(\d+)$') {
                $port = [int]$Matches[1]; $pid = $parts[-1] -as [int]
                if ($pid) { $portPidMap[$port] = $pid }
            }
        }
    } catch {}

    $tabsFromCdp = @()
    foreach ($port in 9222..9226) {
        if ($portPidMap[$port] -and $portPidMap[$port] -ne $browserPid) { continue }
        try {
            $candUrl = "http://localhost:$port"
            $cdpTabs = Invoke-RestMethod -Uri "$candUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
            $foundUrl = $candUrl
            $i = 0
            foreach ($t in $cdpTabs) {
                if ($t.type -ne 'page') { continue }
                $title = $t.title
                if ([string]::IsNullOrWhiteSpace($title) -or $title -eq 'new tab' -or $title -eq 'about:blank') { continue }
                $tabsFromCdp += @{ tab_id = $i; title = $title }
                $i++
            }
            break
        } catch { continue }
    }
}

if ($tabsFromCdp.Count -eq 0 -and $uiaTabs.Count -eq 0) {
    Write-Output '[]'
    exit
}

$finalTabs = if ($tabsFromCdp.Count -gt 0) { $tabsFromCdp } else { $uiaTabs }

$outFile = [System.IO.Path]::GetTempFileName() + ".json"
@{ tabs = $finalTabs; cdpUrl = if ($foundUrl) { $foundUrl } else { $null } } | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $outFile -Encoding UTF8 -Force
Write-Output $outFile
