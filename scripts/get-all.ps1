param()

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public class WinAPI {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern long GetWindowLongPtr(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

    public const int GWL_EXSTYLE = -20;
    public const long WS_EX_TOOLWINDOW = 0x00000080;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct WINDOWPLACEMENT {
        public int length; public int flags; public int showCmd;
        public POINT ptMinPosition; public POINT ptMaxPosition;
        public RECT rcNormalPosition;
    }
}
'@

$excludeClasses = @('Progman','WorkerW','Shell_TrayWnd',
    'Windows.UI.Core.CoreWindow','ApplicationFrameWindow','ApplicationManagerWindow',
    'ConsoleWindowClass','WindowGhostClass')
$excludeProcs = @('electron')
$browsers = @('firefox','chrome','msedge','edge','brave','opera','vivaldi','safari','maxthon','seamonkey',
    '360chrome','360chromex','360se','360browser','360explore','qqbrowser','liebao','sogouexplorer')

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

# Cache CDP ports for reuse (read from shared temp path, zero args needed)
$script:cdpUrlCache = @{}
$cdpCacheFile = [System.IO.Path]::GetTempPath() + 'wp-cdpcache.json'
if (Test-Path $cdpCacheFile) {
    try { $script:cdpUrlCache = Get-Content $cdpCacheFile -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable } catch {}
}

function GetBrowserPid($hwnd) {
    try { return (Get-Process | Where-Object { $_.MainWindowHandle -eq $hwnd } | Select-Object -First 1).Id } catch { return 0 }
}

function TestPort($port, $msTimeout) {
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $ar = $tcp.BeginConnect('127.0.0.1', $port, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne($msTimeout, $false)) {
            $tcp.EndConnect($ar) | Out-Null
            $tcp.Close()
            return $true
        }
        $tcp.Close()
    } catch {}
    return $false
}

function GetPortPidMap {
    $map = @{}
    try {
        netstat -ano -p tcp 2>$null | ForEach-Object {
            if ($_ -match '^\s*TCP\s+.+:(\d+)\s+.+\s+(\d+)\s*$') {
                $port = [int]$Matches[1]
                $pid = [int]$Matches[2]
                if ($port -ge 9222 -and $port -le 9226) { $map[$port] = $pid }
            }
        }
    } catch {}
    return $map
}

function GetTabsForHwnd($hwnd, $browserPid) {
    $uiaTabs = @()
    $el = $null
    # Fast path: FromHandle (O(1), but may throw for some windows)
    try { $el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd) } catch {}
    # Slow fallback: search UIA tree if FromHandle failed (e.g. XAML islands)
    if (-not $el) {
        try {
            $cond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::NativeWindowHandleProperty, $hwnd)
            $el = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
                [System.Windows.Automation.TreeScope]::Descendants, $cond)
        } catch {}
    }
    if ($el) {
        # Tab container approach (Chrome/Edge)
        try {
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
        } catch {}
    }

    # Fallback: browsers without Tab container (Firefox) — search TabItem descendants,
    # filter out web page ARIA tabs by checking BoundingRectangle Y position.
    # Real browser tabs are in the tab strip near the top (Y < 80px typically).
    if ($uiaTabs.Count -lt 2 -and $el) {
        try {
            $tabItemCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::TabItem)
            $allTabItems = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabItemCond)
            # Estimate tab strip area: top 80px of the window
            $rect = $el.Current.BoundingRectangle
            $topThreshold = $rect.Top + 80
            $i = 0
            foreach ($item in $allTabItems) {
                $name = $item.Current.Name
                if ([string]::IsNullOrWhiteSpace($name) -or $name -eq 'New Tab' -or $name -eq '*') { continue }
                $itemRect = $item.Current.BoundingRectangle
                # Skip items clearly below the tab strip area
                if ($itemRect.Top -gt $topThreshold) { continue }
                $uiaTabs += @{ tab_id = $i; title = $name }; $i++
            }
        } catch {}
    }

    if ($uiaTabs.Count -ge 2) { return @{ tabs = $uiaTabs; cdpUrl = $null } }

    # CDP fallback
    if ($script:cdpUrlCache.ContainsKey($browserPid)) {
        $cachedUrl = $script:cdpUrlCache[$browserPid]
        try {
            $cdpTabs = Invoke-RestMethod -Uri "$cachedUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
            $tabs = @()
            $i = 0
            foreach ($tab in $cdpTabs) {
                if ($tab.type -ne 'page') { continue }
                $title = $tab.title
                if ([string]::IsNullOrWhiteSpace($title) -or $title -eq 'new tab' -or $title -eq 'about:blank') { continue }
                $tabs += @{ tab_id = $i; title = $title }
                $i++
            }
            return @{ tabs = $tabs; cdpUrl = $cachedUrl }
        } catch { $script:cdpUrlCache.Remove($browserPid) }
    }

    $portPidMap = GetPortPidMap
    # Quick TCP port check first (100ms per port) before HTTP
    $candidates = @()
    foreach ($port in 9222..9226) {
        if ($portPidMap.ContainsKey($port) -and $portPidMap[$port] -ne $browserPid) { continue }
        if (TestPort $port 100) { $candidates += $port }
    }
    foreach ($port in $candidates) {
        try {
            $candUrl = "http://localhost:$port"
            $cdpTabs = Invoke-RestMethod -Uri "$candUrl/json" -Method Get -TimeoutSec 1 -ErrorAction Stop
            $tabs = @()
            $i = 0
            foreach ($tab in $cdpTabs) {
                if ($tab.type -ne 'page') { continue }
                $title = $tab.title
                if ([string]::IsNullOrWhiteSpace($title) -or $title -eq 'new tab' -or $title -eq 'about:blank') { continue }
                $tabs += @{ tab_id = $i; title = $title }
                $i++
            }
            $script:cdpUrlCache[$browserPid] = $candUrl
            return @{ tabs = $tabs; cdpUrl = $candUrl }
        } catch { continue }
    }

    return @{ tabs = $uiaTabs; cdpUrl = $null }
}

# --- Main enumeration ---
$list = New-Object System.Collections.ArrayList

$callback = {
    param($hWnd, $lParam)

    if (-not [WinAPI]::IsWindowVisible($hWnd)) { return $true }

    $sbTitle = New-Object System.Text.StringBuilder 512
    [WinAPI]::GetWindowText($hWnd, $sbTitle, 512)
    $title = $sbTitle.ToString().Trim()
    if ($title -eq '') { return $true }

    $exStyle = [WinAPI]::GetWindowLongPtr($hWnd, [WinAPI]::GWL_EXSTYLE)
    if ($exStyle -band [WinAPI]::WS_EX_TOOLWINDOW) { return $true }

    $sbClass = New-Object System.Text.StringBuilder 256
    [WinAPI]::GetClassName($hWnd, $sbClass, 256)
    $className = $sbClass.ToString()
    if ($excludeClasses -contains $className) { return $true }

    $procId = 0
    [WinAPI]::GetWindowThreadProcessId($hWnd, [ref]$procId)
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    $pname = if ($proc) { $proc.ProcessName.ToLower() } else { 'unknown' }
    if ($excludeProcs -contains $pname) { return $true }

    $ppath = if ($proc -and $proc.MainModule) { $proc.MainModule.FileName } else { '' }
    $rect = New-Object WinAPI+RECT
    [WinAPI]::GetWindowRect($hWnd, [ref]$rect)
    $isMin = [WinAPI]::IsIconic($hWnd)

    if ($isMin) {
        $wp = New-Object WinAPI+WINDOWPLACEMENT
        $wp.length = [System.Runtime.InteropServices.Marshal]::SizeOf($wp)
        [WinAPI]::GetWindowPlacement($hWnd, [ref]$wp)
        $rect = $wp.rcNormalPosition
    }

    $ww = $rect.Right - $rect.Left
    $wh = $rect.Bottom - $rect.Top
    if ($ww -lt 200 -or $wh -lt 200) { return $true }
    if ($rect.Left -lt -5000 -or $rect.Top -lt -5000) { return $true }

    $wtype = if ($browsers -contains $pname) { 'browser' } else { 'app' }
    $fg = [WinAPI]::GetForegroundWindow()

    $w = @{
        hwnd = [int]$hWnd
        title = $title
        process_name = $pname
        process_path = $ppath
        type = $wtype
        rect = @{
            left=$rect.Left; top=$rect.Top
            right=$rect.Right; bottom=$rect.Bottom
            width=$rect.Right-$rect.Left; height=$rect.Bottom-$rect.Top
        }
        is_active = ($fg -eq $hWnd)
        is_minimized = $isMin
    }

    if ($wtype -eq 'browser') {
        $bpid = GetBrowserPid $hWnd
        $intHwnd = [int]$hWnd
        $tabResult = GetTabsForHwnd $intHwnd $bpid
        $w.tabs = $tabResult.tabs
        if ($tabResult.cdpUrl) {
            if (-not $w.cdpData) { $w.cdpData = @{} }
            $w.cdpData.pid = $bpid
            $w.cdpData.url = $tabResult.cdpUrl
        }
    }

    [void]$list.Add($w)
    return $true
}

$null = [WinAPI]::EnumWindows($callback, [IntPtr]::Zero)

$result = @{
    windows = $list
    active_hwnd = [int][WinAPI]::GetForegroundWindow()
    screen = @{width=[WinAPI]::GetSystemMetrics(0);height=[WinAPI]::GetSystemMetrics(1)}
    cdpCache = $script:cdpUrlCache
}

$outFile = [System.IO.Path]::GetTempFileName() + ".json"
$result | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $outFile -Encoding UTF8 -Force
Write-Output $outFile
