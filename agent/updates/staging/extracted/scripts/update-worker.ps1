# ==============================================================================
# Voron ERP Agent - Worker Desacoplado de Atualização (Atomic Swap & Rollback)
# ==============================================================================

[CmdletBinding()]
param(
    [string]$BaseDir = ""
)

# Se BaseDir não for passado, calcula a raiz do agente a partir do script
if ([string]::IsNullOrWhiteSpace($BaseDir)) {
    $BaseDir = (Get-Item $PSScriptRoot).Parent.FullName
}

$LogsDir = Join-Path $BaseDir "logs"
if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

$LogFile = Join-Path $LogsDir "update.log"
$StatusFile = Join-Path $LogsDir "update-status.json"

function Log-Update($msg) {
    $timestamp = (Get-Date).ToString("dd/MM/yyyy HH:mm:ss")
    $line = "[$timestamp] $msg"
    Write-Output $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
}

function Write-UpdateStatusJson($result, $agentVer, $prevVer, $trayVer, $traySha, $source) {
    $existing = @{}
    if (Test-Path $StatusFile) {
        try {
            $raw = Get-Content -Path $StatusFile -Raw -Encoding UTF8
            if (-not [string]::IsNullOrWhiteSpace($raw)) {
                $obj = $raw | ConvertFrom-Json
                foreach ($prop in $obj.PSObject.Properties) {
                    $existing[$prop.Name] = $prop.Value
                }
            }
        } catch {
            $existing = @{}
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($agentVer)) { $existing["agentVersion"] = $agentVer }
    if (-not [string]::IsNullOrWhiteSpace($prevVer)) { $existing["previousVersion"] = $prevVer }
    if (-not [string]::IsNullOrWhiteSpace($trayVer)) { $existing["trayVersion"] = $trayVer }
    if (-not [string]::IsNullOrWhiteSpace($traySha)) { $existing["traySha256"] = $traySha }
    if (-not [string]::IsNullOrWhiteSpace($source)) { $existing["lastUpdateSource"] = $source }

    $existing["lastUpdateResult"] = $result
    $existing["lastUpdatedAt"] = (Get-Date).ToUniversalTime().ToString("o")

    try {
        $json = $existing | ConvertTo-Json -Depth 5
        $tmpFile = "$StatusFile.tmp"
        [System.IO.File]::WriteAllText($tmpFile, $json, [System.Text.UTF8Encoding]::new($false))
        Move-Item -Path $tmpFile -Destination $StatusFile -Force
    } catch {
        Log-Update "Aviso ao gravar update-status.json: $($_.Exception.Message)"
    }
}

function Send-TrayIpcMessage($message) {
    $client = $null
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect("127.0.0.1", 3058, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(2000, $false)) {
            $client.Close()
            return ""
        }
        $client.EndConnect($async)
        $client.ReceiveTimeout = 2000
        $client.SendTimeout = 2000
        $stream = $client.GetStream()
        $bytes = [System.Text.Encoding]::UTF8.GetBytes("$message`n")
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()

        $buf = New-Object byte[] 128
        $read = $stream.Read($buf, 0, $buf.Length)
        if ($read -gt 0) {
            return ([System.Text.Encoding]::UTF8.GetString($buf, 0, $read)).Trim()
        }
        return ""
    } catch {
        return ""
    } finally {
        if ($client) {
            try { $client.Close() } catch {}
        }
    }
}

Log-Update "=========================================================="
Log-Update "INICIANDO PROCESSO DE ATUALIZACAO ATOMICA DO VORON - AGENTE LOCAL"
Log-Update "Diretorio base: $BaseDir"

# Lê versão anterior antes do swap e metadados gravados pelo updater.ts
$PkgPath = Join-Path $BaseDir "package.json"
$PreviousVersion = ""
if (Test-Path $PkgPath) {
    try {
        $oldPkg = Get-Content -Path $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($oldPkg.version) { $PreviousVersion = [string]$oldPkg.version }
    } catch {}
}

$StagingRoot = Join-Path $BaseDir "updates\staging"
$MetaPath = Join-Path $StagingRoot "update-meta.json"
$TargetVersion = ""
$MetaTrayVersion = ""
$MetaTraySha = ""
$UpdateSource = "auto-update"

if (Test-Path $MetaPath) {
    try {
        $meta = Get-Content -Path $MetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($meta.targetVersion) { $TargetVersion = [string]$meta.targetVersion }
        if ($meta.previousVersion -and [string]::IsNullOrWhiteSpace($PreviousVersion)) { $PreviousVersion = [string]$meta.previousVersion }
        if ($meta.trayVersion) { $MetaTrayVersion = [string]$meta.trayVersion }
        if ($meta.traySha256) { $MetaTraySha = [string]$meta.traySha256 }
        if ($meta.source) { $UpdateSource = [string]$meta.source }
    } catch {}
}

# 1. Aguarda processo Node.js anterior liberar portas e arquivos
Log-Update "[1/6] Aguardando 3 segundos para liberacao de sockets e arquivos..."
Start-Sleep -Seconds 3

# 2. Identificação e parada do Serviço do Windows
$serviceNames = @("VoronAgentService", "Voron-Agent-Service", "AIDBAgentService")
$activeService = $null

foreach ($sName in $serviceNames) {
    $svc = Get-Service -Name $sName -ErrorAction SilentlyContinue
    if ($svc) {
        $activeService = $sName
        break
    }
}

if ($activeService) {
    Log-Update "[2/6] Parando servico do Windows '$activeService'..."
    try {
        Stop-Service -Name $activeService -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    } catch {
        Log-Update "Aviso ao parar servico: $($_.Exception.Message)"
    }
} else {
    Log-Update "[2/6] Nenhum servico Windows registrado encontrado (execucao em modo processo)."
}

# 3. Verificação da pasta de staging e presença opcional de VoronTray.exe
$DistDir = Join-Path $BaseDir "dist"
$BackupDir = Join-Path $BaseDir "dist.backup"
$StagingDist = Join-Path $StagingRoot "extracted\dist"
if (-not (Test-Path $StagingDist)) {
    $StagingDist = Join-Path $StagingRoot "dist"
}
$newTray = Join-Path $StagingRoot "extracted\VoronTray.exe"
$hasNewTray = Test-Path $newTray

if (-not (Test-Path $StagingDist)) {
    Log-Update "[ERRO CRITICO] Pasta compilada de atualizacao nao encontrada em: $StagingDist"
    Log-Update "Abortando atualizacao sem modificar o ambiente atual."
    Write-UpdateStatusJson "failed" $PreviousVersion $PreviousVersion "" "" $UpdateSource
    if ($activeService) { Start-Service -Name $activeService -ErrorAction SilentlyContinue }
    exit 1
}

# 4. Manobra de Pastas: Backup e Substituição do Agente Node
Log-Update "[3/6] Executando Swap de Pastas do Agente Node..."

# Remove backup antigo se houver
if (Test-Path $BackupDir) {
    Remove-Item -Path $BackupDir -Recurse -Force -ErrorAction SilentlyContinue
}

# Move pasta atual para dist.backup
if (Test-Path $DistDir) {
    Move-Item -Path $DistDir -Destination $BackupDir -Force
    Log-Update "Pasta dist atual movida para backup: $BackupDir"
}

# Move pasta nova para dist
Move-Item -Path $StagingDist -Destination $DistDir -Force
Log-Update "Nova versao instalada em: $DistDir"

# Atualiza package.json se presente
$newPkg = Join-Path $StagingRoot "extracted\package.json"
if (Test-Path $newPkg) {
    Copy-Item -Path $newPkg -Destination $PkgPath -Force
    try {
        $pkgObj = Get-Content -Path $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($pkgObj.version) { $TargetVersion = [string]$pkgObj.version }
    } catch {}
}

# Atualiza scripts/update-worker.ps1 se presente (para futuras atualizações)
$newWorker = Join-Path $StagingRoot "extracted\scripts\update-worker.ps1"
if (Test-Path $newWorker) {
    $scriptsDir = Join-Path $BaseDir "scripts"
    if (-not (Test-Path $scriptsDir)) {
        New-Item -ItemType Directory -Path $scriptsDir -Force | Out-Null
    }
    $destWorker = Join-Path $scriptsDir "update-worker.ps1"
    if ($newWorker -ne $destWorker) {
        Copy-Item -Path $newWorker -Destination $destWorker -Force -ErrorAction SilentlyContinue
        Log-Update "Script update-worker.ps1 atualizado."
    }
}

# 5. Tratamento seguro do VoronTray.exe (somente se vier no pacote; evita Sessão 0)
$trayUpdatedDirectly = $false
$trayHandoffPending = $false
$trayShouldFallbackLaunch = $false

if ($hasNewTray) {
    Log-Update "[4/6] Novo VoronTray.exe detectado no pacote. Verificando execucao..."
    $trayProcs = Get-Process -Name "VoronTray", "AgentTray" -ErrorAction SilentlyContinue
    $targetTrayExe = Join-Path $BaseDir "VoronTray.exe"

    if (-not $trayProcs) {
        if (Test-Path $targetTrayExe) {
            Copy-Item -Path $targetTrayExe -Destination "$targetTrayExe.bak" -Force -ErrorAction SilentlyContinue
        }
        Copy-Item -Path $newTray -Destination $targetTrayExe -Force
        $trayUpdatedDirectly = $true
        Log-Update "VoronTray.exe nao estava aberto; binario substituido diretamente com sucesso."
    } else {
        # Prepara pasta pending para handoff seguro na sessão interativa do usuário
        $pendingDir = Join-Path $BaseDir "updates\pending"
        if (-not (Test-Path $pendingDir)) {
            New-Item -ItemType Directory -Path $pendingDir -Force | Out-Null
        }
        $pendingTray = Join-Path $pendingDir "VoronTray.exe"
        Copy-Item -Path $newTray -Destination $pendingTray -Force

        $trayMeta = @{
            trayVersion = $MetaTrayVersion
            traySha256 = $MetaTraySha
            updatedAt = (Get-Date).ToUniversalTime().ToString("o")
        } | ConvertTo-Json
        [System.IO.File]::WriteAllText((Join-Path $pendingDir "tray-meta.json"), $trayMeta, [System.Text.UTF8Encoding]::new($false))

        Log-Update "Enviando sinal APPLY_TRAY_UPDATE via IPC (127.0.0.1:3058) para handoff na sessao do usuario..."
        $ipcResp = Send-TrayIpcMessage "APPLY_TRAY_UPDATE"

        if ($ipcResp -like "*OK*") {
            $trayHandoffPending = $true
            Log-Update "VoronTray aceitou o handoff IPC e aplicara o auto-update na sessao interativa do usuario."
        } else {
            Log-Update "VoronTray antigo nao respondeu OK ao IPC ('$ipcResp'). Executando substituicao por fallback..."
            $trayProcs | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 2
            if (Test-Path $targetTrayExe) {
                Copy-Item -Path $targetTrayExe -Destination "$targetTrayExe.bak" -Force -ErrorAction SilentlyContinue
            }
            Copy-Item -Path $pendingTray -Destination $targetTrayExe -Force
            Remove-Item -Path $pendingDir -Recurse -Force -ErrorAction SilentlyContinue
            $trayUpdatedDirectly = $true
            $trayShouldFallbackLaunch = $true
            Log-Update "VoronTray.exe substituido via fallback."
        }
    }
} else {
    Log-Update "[4/6] Atualizacao somente do Agente Node (VoronTray mantido aberto sem interrupcao)."
}

# 6. Reinicialização do Serviço e Healthcheck
Log-Update "[5/6] Reiniciando Voron Agent..."
if ($activeService) {
    Start-Service -Name $activeService -ErrorAction SilentlyContinue
}

Log-Update "[6/6] Executando Healthcheck de estabilidade pos-boot..."
$healthy = $false
$attempts = 0
$maxAttempts = 10

while ($attempts -lt $maxAttempts) {
    Start-Sleep -Seconds 2
    $attempts++

    if ($activeService) {
        $svc = Get-Service -Name $activeService -ErrorAction SilentlyContinue
        if ($svc -and $svc.Status -eq "Running") {
            $healthy = $true
            break
        }
    } else {
        $healthy = $true
        break
    }
}

if ($healthy) {
    $finalTrayVer = if ($trayUpdatedDirectly) { $MetaTrayVersion } else { "" }
    $finalTraySha = if ($trayUpdatedDirectly) { $MetaTraySha } else { "" }
    Write-UpdateStatusJson "success" $TargetVersion $PreviousVersion $finalTrayVer $finalTraySha $UpdateSource

    Log-Update "=========================================================="
    Log-Update "[SUCESSO] ATUALIZACAO CONCLUIDA COM SUCESSO! (v$TargetVersion)"
    Log-Update "O Voron - Agente Local esta operacional na nova versao."
    Log-Update "=========================================================="

    # Remove backup e staging (preserva updates\pending quando houver handoff do Tray)
    Remove-Item -Path $BackupDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $StagingRoot -Recurse -Force -ErrorAction SilentlyContinue

    # Se foi fallback em Tray antigo, relança evitando Sessão 0 sempre que possível
    if ($trayShouldFallbackLaunch) {
        $trayExe = Join-Path $BaseDir "VoronTray.exe"
        if (Test-Path $trayExe) {
            $mySessionId = (Get-Process -Id $PID).SessionId
            if ($mySessionId -gt 0) {
                Start-Process -FilePath $trayExe -ArgumentList "--tray" -WorkingDirectory $BaseDir
                Log-Update "VoronTray reaberto diretamente na sessao $mySessionId."
            } else {
                try {
                    $taskName = "VoronTrayRelauchTemp"
                    $action = New-ScheduledTaskAction -Execute $trayExe -Argument "--tray" -WorkingDirectory $BaseDir
                    $principal = New-ScheduledTaskPrincipal -GroupId "BUILTIN\Users" -RunLevel Limited
                    Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Force | Out-Null
                    Start-ScheduledTask -TaskName $taskName
                    Start-Sleep -Seconds 2
                    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
                    Log-Update "VoronTray relancado via Scheduled Task na sessao interativa do usuario."
                } catch {
                    Log-Update "Aviso: nao foi possivel relancar VoronTray fora da Sessao 0: $($_.Exception.Message)"
                }
            }
        }
    }
    exit 0
} else {
    Log-Update "=========================================================="
    Log-Update "[ERRO] FALHA NO HEALTHCHECK POS-ATUALIZACAO!"
    Log-Update "Disparando Rollback automatico para preservar o cliente..."
    Log-Update "=========================================================="

    if ($activeService) {
        Stop-Service -Name $activeService -Force -ErrorAction SilentlyContinue
    }

    # Restaura backup
    if (Test-Path $BackupDir) {
        Remove-Item -Path $DistDir -Recurse -Force -ErrorAction SilentlyContinue
        Move-Item -Path $BackupDir -Destination $DistDir -Force
        Log-Update "Versao anterior restaurada de $BackupDir para $DistDir."
    }

    Write-UpdateStatusJson "rollback" $PreviousVersion $PreviousVersion "" "" $UpdateSource

    if ($activeService) {
        Start-Service -Name $activeService -ErrorAction SilentlyContinue
        Log-Update "Servico reiniciado na versao anterior estavel."
    }

    exit 1
}
