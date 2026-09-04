$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$pythonPath = 'D:\Anaconda\Install\envs\DL\python.exe'
$serverPath = Join-Path $projectRoot 'server.py'
$address = 'http://127.0.0.1:4174/'
$healthAddress = 'http://127.0.0.1:4174/api/data'

if (-not (Test-Path -LiteralPath $pythonPath)) {
    throw "Python was not found at: $pythonPath"
}

try {
    $existing = Invoke-WebRequest -UseBasicParsing -Uri $healthAddress -TimeoutSec 1
    if ($existing.StatusCode -eq 200) {
        Start-Process $address
        return
    }
} catch {
    # The local service is not running yet.
}

$serverArgument = '"' + $serverPath + '"'
Start-Process -FilePath $pythonPath `
    -ArgumentList @('-B', $serverArgument, '--host', '127.0.0.1', '--port', '4174') `
    -WorkingDirectory $projectRoot `
    -WindowStyle Hidden

$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 100
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $healthAddress -TimeoutSec 1
        if ($response.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {
        # Wait for the local service to become ready.
    }
}

if (-not $ready) {
    throw 'The local interface did not start. Port 4174 may already be in use.'
}

Start-Process $address
