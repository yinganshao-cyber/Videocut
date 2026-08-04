$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Windows.Forms | Out-Null
    Add-Type -AssemblyName Microsoft.VisualBasic | Out-Null

    $in = New-Object System.Windows.Forms.FolderBrowserDialog
    $in.Description = 'Select the folder of images to crop'
    if ($in.ShowDialog() -ne 'OK') { Write-Host 'Cancelled by user.'; exit 0 }

    $out = New-Object System.Windows.Forms.FolderBrowserDialog
    $out.Description = 'Select OUTPUT folder (Cancel = input\cropped)'
    $outPath = if ($out.ShowDialog() -eq 'OK') { $out.SelectedPath } else { Join-Path $in.SelectedPath 'cropped' }

    $factor = [Microsoft.VisualBasic.Interaction]::InputBox('Crop factor 0-1 (default 0.95):', 'Factor', '0.95')
    $f = 0.0
    $argList = @($env:PYTHON, $env:SCRIPT, $in.SelectedPath, '--out', $outPath)
    if ([double]::TryParse($factor, [ref]$f) -and $f -gt 0 -and $f -le 1) {
        $argList += '--factor'
        $argList += $f.ToString()
    }

    Write-Host "Running crop on: $($in.SelectedPath)"
    & $env:PYTHON $env:SCRIPT @argList
    Write-Host "Crop finished."
} catch {
    Write-Host "ERROR: $_"
    Write-Host $_.ScriptStackTrace
}
