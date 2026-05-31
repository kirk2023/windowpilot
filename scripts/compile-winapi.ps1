$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$dllPath = Join-Path $dir "WinAPI.dll"

# Compile WinAPI.dll if not present
if (-not (Test-Path $dllPath)) {
    $cs = @'
using System;
using System.Runtime.InteropServices;
public class WinAPI {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
'@
    Add-Type -TypeDefinition $cs -OutputAssembly $dllPath -OutputType Library -ErrorAction Stop
}

# Compile WinActivate.exe if .cs source is newer
$exePath = Join-Path $dir "WinActivate.exe"
$csPath = Join-Path $dir "WinActivate.cs"
$recompile = -not (Test-Path $exePath)
if ((-not $recompile) -and (Test-Path $csPath)) {
    $csTime = (Get-ChildItem $csPath).LastWriteTime
    $exeTime = (Get-ChildItem $exePath).LastWriteTime
    if ($csTime -gt $exeTime) { $recompile = $true }
}
if ($recompile -and (Test-Path $csPath)) {
    Add-Type -TypeDefinition (Get-Content $csPath -Raw) -OutputAssembly $exePath -OutputType ConsoleApplication -ErrorAction SilentlyContinue
}
# Compile TabActivate.exe if not present
$taExe = Join-Path $dir "TabActivate.exe"
$taCs = Join-Path $dir "TabActivate.cs"
if ((Test-Path $taCs) -and -not (Test-Path $taExe)) {
    Add-Type -TypeDefinition (Get-Content $taCs -Raw) -OutputAssembly $taExe -OutputType ConsoleApplication -ReferencedAssemblies 'UIAutomationClient','UIAutomationTypes' -ErrorAction SilentlyContinue
}

Write-Output "Compile check done"
