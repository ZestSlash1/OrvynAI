$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($env:UPSCAYL_TOKEN)) {
    throw 'UPSCAYL_TOKEN environment variable is required.'
}

$bind = if ([string]::IsNullOrWhiteSpace($env:UPSCAYL_BIND)) { '127.0.0.1' } else { $env:UPSCAYL_BIND }
$port = if ([string]::IsNullOrWhiteSpace($env:UPSCAYL_PORT)) { '8099' } else { $env:UPSCAYL_PORT }

Set-Location $PSScriptRoot
& '.\.venv\Scripts\python' -m uvicorn server:app --host $bind --port $port
