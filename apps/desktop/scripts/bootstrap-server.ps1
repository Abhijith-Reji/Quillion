param(
  [string]$ServerDir = $PSScriptRoot,
  [switch]$PullModels,
  [switch]$ResetExisting,
  [switch]$Uninstall
)

# Keep 'Stop' for PowerShell cmdlet bugs, while guarding all native docker calls
# inside Invoke-Native so Docker's normal stderr progress text never throws NativeCommandError
# in Windows PowerShell 5.1!
$ErrorActionPreference = 'Stop'
$ServerDir = $ServerDir.Trim().TrimEnd('\', '/')

$logDir = Join-Path $env:LOCALAPPDATA 'Quillion'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'server-setup.log'
$errFile = Join-Path $logDir 'last-setup-error.txt'
Remove-Item -Path $errFile -Force -ErrorAction SilentlyContinue

function Write-Log([string]$Message) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  $line = "[$ts] $Message"
  Add-Content -Path $logFile -Value $line -Encoding utf8
  Write-Host $line
}

function Write-LastError([string]$Message) {
  try {
    $enc = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($errFile, $Message, $enc)
  } catch {
    # best-effort
  }
}

function Invoke-Native {
  param(
    [Parameter(Mandatory = $true)][scriptblock]$Command,
    [switch]$LogOutput
  )
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $raw = & $Command 2>&1
    $code = $LASTEXITCODE
    $lines = @()
    foreach ($item in $raw) {
      $text = if ($item -is [System.Management.Automation.ErrorRecord]) {
        $item.ToString()
      } else {
        "$item"
      }
      if ($null -ne $text -and $text.Trim() -ne '') {
        $lines += $text
        if ($LogOutput) { Write-Log $text }
      }
    }
    return [pscustomobject]@{ ExitCode = $code; Output = ($lines -join "`n"); Lines = $lines }
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

function New-RandomSecret([int]$ByteCount = 24) {
  $bytes = New-Object byte[] $ByteCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  return ([Convert]::ToBase64String($bytes) -replace '\+', '-' -replace '/', '_' -replace '=', '')
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Remove-ExistingQuillionStack {
  Write-Log 'Removing existing Quillion Docker containers and volumes...'
  $envPath = Join-Path $ServerDir '.env'
  $composePath = Join-Path $ServerDir 'infra\docker-compose.yml'

  if ((Test-Path $envPath) -and (Test-Path $composePath)) {
    $res = Invoke-Native -LogOutput -Command { & docker compose --env-file $envPath -f $composePath down -v --remove-orphans }
  } else {
    $res = Invoke-Native -LogOutput -Command { & docker compose -p quillion down -v --remove-orphans }
  }
  if ($res.ExitCode -ne 0) {
    Write-Log "Warning: docker compose down exited with code $($res.ExitCode); continuing cleanup..."
  }

  # Clean up any leftover containers/volumes created by an earlier install path
  $cRes = Invoke-Native -Command { & docker ps -a --filter 'name=^/quillion-' --format '{{.Names}}' }
  if ($cRes.ExitCode -eq 0 -and $cRes.Lines.Count -gt 0) {
    foreach ($c in $cRes.Lines) {
      $name = $c.Trim()
      if ($name) {
        Invoke-Native -LogOutput -Command { & docker rm -f $name } | Out-Null
      }
    }
  }

  $vRes = Invoke-Native -Command { & docker volume ls --filter 'name=^quillion_' --format '{{.Name}}' }
  if ($vRes.ExitCode -eq 0 -and $vRes.Lines.Count -gt 0) {
    foreach ($v in $vRes.Lines) {
      $vol = $v.Trim()
      if ($vol) {
        Invoke-Native -LogOutput -Command { & docker volume rm -f $vol } | Out-Null
      }
    }
  }

  Invoke-Native -Command { & docker network rm quillion_internal_net } | Out-Null
  Write-Log 'Existing Quillion Docker stack removed.'
}

# Read credentials from process env and immediately wipe them from env scope
$adminName = [string]$env:QUILLION_ADMIN_NAME
$adminEmail = [string]$env:QUILLION_ADMIN_EMAIL
$adminPassword = [string]$env:QUILLION_ADMIN_PASSWORD
Remove-Item Env:QUILLION_ADMIN_NAME -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_EMAIL -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_PASSWORD -ErrorAction SilentlyContinue

try {
  if ($Uninstall) {
    Write-Log "=== Quillion Server Uninstall started in '$ServerDir' ==="
    $dv = Invoke-Native -Command { & docker version }
    if ($dv.ExitCode -ne 0) {
      throw 'Docker Desktop is not running, so Quillion containers and volumes could not be removed automatically.'
    }
    Remove-ExistingQuillionStack
    Remove-Item -Path (Join-Path $ServerDir '.env') -Force -ErrorAction SilentlyContinue
    Remove-Item -Path (Join-Path $ServerDir 'secrets') -Recurse -Force -ErrorAction SilentlyContinue
    Write-Log '=== Quillion Server Uninstall completed ==='
    exit 0
  }

  Write-Log "=== Quillion Server Bootstrap started in '$ServerDir' ==="

  if (-not (Test-Path (Join-Path $ServerDir 'infra\docker-compose.yml'))) {
    throw "Missing infra\docker-compose.yml inside '$ServerDir'."
  }

  # 1. Verify Docker Desktop / Engine is installed and running
  Write-Log 'Checking Docker Engine...'
  $dv = Invoke-Native -Command { & docker version }
  if ($dv.ExitCode -ne 0) {
    throw 'Docker is not running or not installed. Start Docker Desktop and re-run Quillion Setup.'
  }
  $dcv = Invoke-Native -Command { & docker compose version }
  if ($dcv.ExitCode -ne 0) {
    throw 'Docker Compose v2 is unavailable. Update Docker Desktop and try again.'
  }

  # 2. If user explicitly approved resetting an existing stack, tear it down cleanly first
  $envPath = Join-Path $ServerDir '.env'
  $envExamplePath = Join-Path $ServerDir '.env.example'
  if ($ResetExisting) {
    Remove-ExistingQuillionStack
    Remove-Item -Path $envPath -Force -ErrorAction SilentlyContinue
    Remove-Item -Path (Join-Path $ServerDir 'secrets') -Recurse -Force -ErrorAction SilentlyContinue
  }

  # 3. Ensure .env exists (never overwrite existing .env or collide with an existing pgdata volume!)
  if (-not (Test-Path $envPath)) {
    $existingVol = Invoke-Native -Command { & docker volume ls --filter 'name=^quillion_pgdata$' --format '{{.Name}}' }
    $existingPg = Invoke-Native -Command { & docker ps -a --filter 'name=^/quillion-postgres$' --format '{{.Names}}' }
    if ($existingVol.Output -or $existingPg.Output) {
      throw 'An existing Quillion database (quillion_pgdata / quillion-postgres) already exists on this PC. Re-run Setup and choose Yes to reset it for a fresh install, or uncheck Server Setup to connect to the existing server.'
    }

    Write-Log 'Generating initial .env with random database passwords...'
    $ownerPw = New-RandomSecret 24
    $appPw = New-RandomSecret 24
    $rawEnv = Get-Content -Path $envExamplePath -Raw
    $rawEnv = $rawEnv -replace '(?m)^POSTGRES_PASSWORD=.*$', "POSTGRES_PASSWORD=$ownerPw"
    $rawEnv = $rawEnv -replace '(?m)^APP_DB_PASSWORD=.*$', "APP_DB_PASSWORD=$appPw"
    $rawEnv = $rawEnv -replace '(?m)^APP_ORIGIN=.*$', 'APP_ORIGIN=https://quillion.lan:8443'
    $rawEnv = $rawEnv -replace '(?m)^CORS_ORIGINS=.*$', 'CORS_ORIGINS=https://quillion.lan:8443,https://localhost:8443,https://quillion.lan,https://localhost'
    Write-Utf8NoBom -Path $envPath -Text $rawEnv
  } else {
    Write-Log 'Existing .env found — preserving current configuration.'
  }

  # 4. Ensure JWT Ed25519 keys & AES master key exist (owned by UID 1000 so quillion-api can read them!)
  $secretsDir = Join-Path $ServerDir 'secrets'
  $privKeyPath = Join-Path $secretsDir 'jwt-ed25519-private.pem'
  $masterKeyPath = Join-Path $secretsDir 'master.key'
  if (-not (Test-Path $privKeyPath) -or -not (Test-Path $masterKeyPath)) {
    Write-Log 'Generating cryptographic secrets via Docker...'
    New-Item -ItemType Directory -Force -Path $secretsDir | Out-Null
    $keyRes = Invoke-Native -LogOutput -Command {
      & docker run --rm -v "${ServerDir}:/work" -w /work node:22-bookworm-slim sh -c "node infra/scripts/generate-keys.mjs && chown 1000:1000 secrets/* && chmod 600 secrets/jwt-ed25519-private.pem secrets/master.key && chmod 644 secrets/jwt-ed25519-public.pem"
    }
    if ($keyRes.ExitCode -ne 0) {
      throw 'Failed to generate JWT/master keys via Docker.'
    }
  } else {
    Write-Log 'Existing secrets found — preserving current keys.'
  }

  # 5. Build & start Docker Compose stack
  Write-Log 'Starting Quillion Docker Compose stack (this may take a few minutes on first run)...'
  Push-Location $ServerDir
  try {
    $upRes = Invoke-Native -LogOutput -Command { & docker compose --env-file .env -f infra/docker-compose.yml up -d --build }
    if ($upRes.ExitCode -ne 0) {
      throw 'docker compose up -d --build failed. Check Docker Desktop logs and server-setup.log.'
    }
  } finally {
    Pop-Location
  }

  # 6. Wait for API /api/health to report ready (up to 120s)
  Write-Log 'Waiting for Quillion API to become healthy...'
  $apiReady = $false
  for ($i = 0; $i -lt 40; $i++) {
    $hRes = Invoke-Native -Command {
      & docker exec quillion-api node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"
    }
    if ($hRes.ExitCode -eq 0) {
      $apiReady = $true
      break
    }
    Start-Sleep -Seconds 3
  }
  if (-not $apiReady) {
    throw 'Timed out waiting for quillion-api /api/health to become ready. Check docker logs quillion-api.'
  }
  Write-Log 'Quillion API is healthy.'

  # 7. Seed single Admin account if credentials were supplied
  if ($adminEmail -and $adminPassword) {
    $displayName = if ($adminName) { $adminName.Trim() } else { 'Workspace Admin' }
    $emailClean = $adminEmail.Trim().ToLowerInvariant()
    Write-Log "Configuring single Admin account ($emailClean)..."
    $env:ADMIN_EMAIL = $emailClean
    $env:ADMIN_PASSWORD = $adminPassword
    $env:ADMIN_DISPLAY_NAME = $displayName
    try {
      $seedRes = Invoke-Native -Command {
        & docker exec -e ADMIN_EMAIL -e ADMIN_PASSWORD -e ADMIN_DISPLAY_NAME quillion-api node dist/scripts/seed-admin.js
      }
      if ($seedRes.ExitCode -ne 0) {
        if ($seedRes.Output -match 'already exists') {
          Write-Log 'Note: An admin account already exists with a different email. Existing admin was preserved.'
        } else {
          throw "Failed to create Admin account: $($seedRes.Output)"
        }
      } else {
        Write-Log 'Admin account configured successfully.'
      }
    } finally {
      Remove-Item Env:ADMIN_EMAIL -ErrorAction SilentlyContinue
      Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
      Remove-Item Env:ADMIN_DISPLAY_NAME -ErrorAction SilentlyContinue
    }
  } else {
    Write-Log 'No admin credentials supplied — skipping seed:admin.'
  }

  # 8. Pull recommended local AI models ONLY if explicitly opted in
  if ($PullModels) {
    Write-Log 'Pulling nomic-embed-text and qwen2.5:3b in quillion-ollama...'
    $p1 = Invoke-Native -LogOutput -Command { & docker exec quillion-ollama ollama pull nomic-embed-text }
    if ($p1.ExitCode -ne 0) { Write-Log 'Warning: failed to pull nomic-embed-text.' }
    $p2 = Invoke-Native -LogOutput -Command { & docker exec quillion-ollama ollama pull qwen2.5:3b }
    if ($p2.ExitCode -ne 0) { Write-Log 'Warning: failed to pull qwen2.5:3b.' }
  } else {
    Write-Log 'Skipping Ollama model download (pull manually anytime via docker exec).'
  }

  Write-Log '=== Quillion Server Bootstrap completed successfully ==='
  exit 0
} catch {
  $msg = $_.Exception.Message
  Write-Log "ERROR: $msg"
  Write-LastError $msg
  Write-Error $msg
  exit 1
} finally {
  $adminPassword = $null
  $env:QUILLION_ADMIN_PASSWORD = $null
}
