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
        public int length;
        public int flags;
        public int showCmd;
        public POINT ptMinPosition;
        public POINT ptMaxPosition;
        public RECT rcNormalPosition;
    }
}
'@

$excludeClasses = @('Progman','WorkerW','Shell_TrayWnd',
    'Windows.UI.Core.CoreWindow','ApplicationFrameWindow','ApplicationManagerWindow')

$excludeProcs = @('electron') # WindowPilot itself

$browsers = @('firefox','chrome','msedge','edge','brave','opera','vivaldi','safari','maxthon','seamonkey',
    '360chrome','360chromex','360se','360browser','360explore','qqbrowser','liebao','sogouexplorer')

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

    $wtype = if ($browsers -contains $pname) { 'browser' } else { 'app' }
    $fg = [WinAPI]::GetForegroundWindow()

    [void]$list.Add(@{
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
    })
    return $true
}

$null = [WinAPI]::EnumWindows($callback, [IntPtr]::Zero)

$result = @{
    windows = $list
    active_hwnd = [int][WinAPI]::GetForegroundWindow()
    screen = @{width=[WinAPI]::GetSystemMetrics(0);height=[WinAPI]::GetSystemMetrics(1)}
}

$outFile = [System.IO.Path]::GetTempFileName() + ".json"
$result | ConvertTo-Json -Depth 10 -Compress | Set-Content -Path $outFile -Encoding UTF8 -Force
Write-Output $outFile
