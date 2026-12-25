param(
  [string]$ServerDir = $PSScriptRoot,
  [switch]$PullModels
)

$ErrorActionPreference = 'Stop'

$logDir = Join-Path $env:LOCALAPPDATA 'Quillion'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'server-setup.log'

function Write-Log([string]$Message) {
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  $line = "[$ts] $Message"
  Add-Content -Path $logFile -Value $line -Encoding utf8
  Write-Host $line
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

# Read credentials from process env and immediately wipe them from env scope
$adminName = [string]$env:QUILLION_ADMIN_NAME
$adminEmail = [string]$env:QUILLION_ADMIN_EMAIL
$adminPassword = [string]$env:QUILLION_ADMIN_PASSWORD
Remove-Item Env:QUILLION_ADMIN_NAME -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_EMAIL -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_PASSWORD -ErrorAction SilentlyContinue

try {
  Write-Log "=== Quillion Server Bootstrap started in '$ServerDir' ==="

  if (-not (Test-Path (Join-Path $ServerDir 'infra\docker-compose.yml'))) {
    throw "Missing infra\docker-compose.yml inside '$ServerDir'."
  }

  # 1. Verify Docker Desktop / Engine is installed and running
  Write-Log 'Checking Docker Engine...'
  & docker version | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'Docker is not running or not installed. Start Docker Desktop and re-run Quillion Setup.'
  }
  & docker compose version | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw 'Docker Compose v2 is unavailable. Update Docker Desktop and try again.'
  }

  # 2. Ensure .env exists (never overwrite existing .env or collide with an existing pgdata volume!)
  $envPath = Join-Path $ServerDir '.env'
  $envExamplePath = Join-Path $ServerDir '.env.example'
  if (-not (Test-Path $envPath)) {
    $existingVol = & docker volume ls --filter "name=^quillion_pgdata$" --format "{{.Name}}" 2>$null
    $existingPg = & docker ps -a --filter "name=^/quillion-postgres$" --format "{{.Names}}" 2>$null
    if ($existingVol -or $existingPg) {
      throw "An existing Quillion database (quillion_pgdata / quillion-postgres) was detected from another installation. To avoid password conflicts, Server Setup was skipped. Uncheck 'Set up Quillion Server on this PC' to connect to the existing server, or remove the old Docker stack/volume first."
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

  # 3. Ensure JWT Ed25519 keys & AES master key exist (using Docker node image — no host Node required!)
  $secretsDir = Join-Path $ServerDir 'secrets'
  $privKeyPath = Join-Path $secretsDir 'jwt-ed25519-private.pem'
  $masterKeyPath = Join-Path $secretsDir 'master.key'
  if (-not (Test-Path $privKeyPath) -or -not (Test-Path $masterKeyPath)) {
    Write-Log 'Generating cryptographic secrets via Docker...'
    New-Item -ItemType Directory -Force -Path $secretsDir | Out-Null
    & docker run --rm -v "${ServerDir}:/work" -w /work node:22-bookworm-slim node infra/scripts/generate-keys.mjs | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw 'Failed to generate JWT/master keys via Docker.'
    }
  } else {
    Write-Log 'Existing secrets found — preserving current keys.'
  }

  # 4. Build & start Docker Compose stack
  Write-Log 'Starting Quillion Docker Compose stack (this may take a few minutes on first run)...'
  Push-Location $ServerDir
  try {
    & docker compose --env-file .env -f infra/docker-compose.yml up -d --build
    if ($LASTEXITCODE -ne 0) {
      throw 'docker compose up -d --build failed. Check Docker Desktop logs and server-setup.log.'
    }
  } finally {
    Pop-Location
  }

  # 5. Wait for API /api/health to report ready (up to 120s)
  Write-Log 'Waiting for Quillion API to become healthy...'
  $apiReady = $false
  for ($i = 0; $i -lt 40; $i++) {
    try {
      $healthOut = & docker exec quillion-api node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))" 2>$null
      if ($LASTEXITCODE -eq 0) {
        $apiReady = $true
        break
      }
    } catch {
      # keep polling until timeout
    }
    Start-Sleep -Seconds 3
  }
  if (-not $apiReady) {
    throw 'Timed out waiting for quillion-api /api/health to become ready.'
  }
  Write-Log 'Quillion API is healthy.'

  # 6. Seed single Admin account if credentials were supplied and no conflicting admin exists
  if ($adminEmail -and $adminPassword) {
    $displayName = if ($adminName) { $adminName.Trim() } else { 'Workspace Admin' }
    $emailClean = $adminEmail.Trim().ToLowerInvariant()
    Write-Log "Configuring single Admin account ($emailClean)..."
    $env:ADMIN_EMAIL = $emailClean
    $env:ADMIN_PASSWORD = $adminPassword
    $env:ADMIN_DISPLAY_NAME = $displayName
    try {
      & docker exec -e ADMIN_EMAIL -e ADMIN_PASSWORD -e ADMIN_DISPLAY_NAME quillion-api node dist/scripts/seed-admin.js
      if ($LASTEXITCODE -ne 0) {
        Write-Log 'Note: Admin account may already exist with a different email. Existing admin was preserved.'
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

  # 7. Pull recommended local AI models ONLY if explicitly opted in
  if ($PullModels) {
    Write-Log 'Pulling nomic-embed-text and qwen2.5:3b in quillion-ollama...'
    & docker exec quillion-ollama ollama pull nomic-embed-text
    if ($LASTEXITCODE -ne 0) { Write-Log 'Warning: failed to pull nomic-embed-text.' }
    & docker exec quillion-ollama ollama pull qwen2.5:3b
    if ($LASTEXITCODE -ne 0) { Write-Log 'Warning: failed to pull qwen2.5:3b.' }
  } else {
    Write-Log 'Skipping Ollama model download (pull manually anytime via docker exec).'
  }

  Write-Log '=== Quillion Server Bootstrap completed successfully ==='
  exit 0
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  Write-Error $_.Exception.Message
  exit 1
} finally {
  $adminPassword = $null
  $env:QUILLION_ADMIN_PASSWORD = $null
}
