$cpu = Get-CimInstance Win32_Processor -Property LoadPercentage -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty LoadPercentage

$os = Get-CimInstance Win32_OperatingSystem -Property TotalVisibleMemorySize,FreePhysicalMemory -ErrorAction SilentlyContinue
$memTotal = if ($os) { $os.TotalVisibleMemorySize } else { 1 }
$memFree = if ($os) { $os.FreePhysicalMemory } else { 0 }
$memPct = [math]::Round(($memTotal - $memFree) / $memTotal * 100)

$result = @{
    cpu = if ($cpu -ne $null) { [int]$cpu } else { 0 }
    memory = [int]$memPct
}

$outFile = [System.IO.Path]::GetTempFileName() + ".json"
$result | ConvertTo-Json -Compress -Depth 5 | Set-Content -Path $outFile -Encoding UTF8 -Force
Write-Output $outFile
