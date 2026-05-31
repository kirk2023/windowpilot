param([int]$hwnd, [int]$tabIndex, [string]$cdpUrl = '')

$dll = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "WinAPI.dll"
Add-Type -Path $dll -ErrorAction Stop

# Bring window to front
$h = [IntPtr]::new($hwnd)
[WinAPI]::ShowWindow($h, 9) | Out-Null
[WinAPI]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 200

# If we have a cached CDP URL, use it directly (skip UIA)
if ($cdpUrl) {
    try {
        $cdpTabs = Invoke-RestMethod -Uri "$cdpUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
        $pageIdx = 0
        foreach ($t in $cdpTabs) {
            if ($t.type -ne 'page') { continue }
            if ($pageIdx -eq $tabIndex) {
                Invoke-RestMethod -Uri "$cdpUrl/json/activate/$($t.id)" -Method Get -TimeoutSec 2 -ErrorAction Stop | Out-Null
                exit 0
            }
            $pageIdx++
        }
    } catch {}
}

# Try UIA tab activation
try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes

    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty, $hwnd)
    $el = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
        [System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($el) {
        # Find Tab container first
        $tabContainerCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Tab)
        $tabContainer = $el.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $tabContainerCond)
        $tabs = @()
        if ($tabContainer) {
            $tabItemCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::TabItem)
            $tabItems = $tabContainer.FindAll([System.Windows.Automation.TreeScope]::Children, $tabItemCond)
            for ($i = 0; $i -lt $tabItems.Count; $i++) { $tabs += $tabItems[$i] }
        }
        # Fallback: search all descendants (for browsers without proper Tab container)
        if ($tabs.Count -eq 0) {
            $tabItemCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::TabItem)
            $allItems = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabItemCond)
            for ($i = 0; $i -lt $allItems.Count; $i++) { $tabs += $allItems[$i] }
        }
        if ($tabs.Count -gt $tabIndex) {
            $target = $tabs[$tabIndex]
            $sp = $target.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
            if ($sp) { $sp.Select(); exit 0 }
            $inv = $target.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            if ($inv) { $inv.Invoke(); exit 0 }
        }
    }
} catch {}

# Fallback: scan CDP ports
$browserPid = 0
try { $browserPid = (Get-Process | Where-Object { $_.MainWindowHandle -eq $hwnd } | Select-Object -First 1).Id } catch {}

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

foreach ($port in 9222..9226) {
    if ($portPidMap[$port] -and $portPidMap[$port] -ne $browserPid) { continue }
    try {
        $baseUrl = "http://localhost:$port"
        $cdpTabs = Invoke-RestMethod -Uri "$baseUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
        $pageIdx = 0
        foreach ($t in $cdpTabs) {
            if ($t.type -ne 'page') { continue }
            if ($pageIdx -eq $tabIndex) {
                Invoke-RestMethod -Uri "$baseUrl/json/activate/$($t.id)" -Method Get -TimeoutSec 2 -ErrorAction Stop | Out-Null
                exit 0
            }
            $pageIdx++
        }
        break
    } catch { continue }
}

exit 1
