param([int]$hwnd)

$dll = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "WinAPI.dll"
Add-Type -Path $dll -ErrorAction Stop

$h = [IntPtr]::new($hwnd)
[WinAPI]::ShowWindow($h, 9) | Out-Null
[WinAPI]::SetForegroundWindow($h) | Out-Null
