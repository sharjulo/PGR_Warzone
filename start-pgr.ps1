$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverPath = Join-Path $projectRoot 'server.py'
$address = 'http://127.0.0.1:4174/'
$healthAddress = 'http://127.0.0.1:4174/api/data'

function Find-Python {
    $systemPath = [Environment]::GetEnvironmentVariable('Path', 'Machine')

    if ([string]::IsNullOrWhiteSpace($systemPath)) {
        return $null
    }

    $seen = @{}

    foreach ($entry in ($systemPath -split ';')) {
        if ([string]::IsNullOrWhiteSpace($entry)) {
            continue
        }

        $directory = [Environment]::ExpandEnvironmentVariables(
            $entry.Trim().Trim('"')
        )

        if ([string]::IsNullOrWhiteSpace($directory)) {
            continue
        }

        $candidatePath = Join-Path $directory 'python.exe'
        $key = $candidatePath.ToLowerInvariant()

        if ($seen.ContainsKey($key)) {
            continue
        }
        $seen[$key] = $true

        if (-not (Test-Path -LiteralPath $candidatePath -PathType Leaf)) {
            continue
        }

        try {
            $result = @(
                & $candidatePath -c @'
import sys
print(sys.version_info.major)
print(sys.executable)
raise SystemExit(0 if sys.version_info.major == 3 else 1)
'@ 2>$null
            )

            if (
                $LASTEXITCODE -eq 0 -and
                $result.Count -ge 1 -and
                "$($result[0])".Trim() -eq '3'
            ) {
                return [PSCustomObject]@{
                    Path       = $candidatePath
                    Arguments  = @()
                    Source     = 'System PATH'
                    Executable = if ($result.Count -ge 2) {
                        "$($result[1])".Trim()
                    } else {
                        $candidatePath
                    }
                }
            }
        } catch {
            # 当前 PATH 条目中的 python.exe 无效，继续检查后续条目。
        }
    }

    return $null
}

$python = Find-Python
if (-not $python) {
    throw '未在系统环境变量 PATH 中找到可用的 Python 3（python.exe）。请将 Python 安装目录加入系统 PATH。'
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
$serverArguments = $python.Arguments + @('-B', $serverArgument, '--host', '127.0.0.1', '--port', '4174')
Start-Process -FilePath $python.Path `
    -ArgumentList $serverArguments `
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