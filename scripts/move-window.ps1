param($hwnd, $x, $y, $w, $h)

$dll = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "WinAPI.dll"
Add-Type -Path $dll -ErrorAction Stop

$hPtr = [IntPtr]::new([int]$hwnd)
[WinAPI]::ShowWindow($hPtr, 9) | Out-Null
[WinAPI]::SetWindowPos($hPtr, [IntPtr]::Zero, [int]$x, [int]$y, [int]$w, [int]$h, 0x0040) | Out-Null
