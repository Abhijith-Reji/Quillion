param(
  [string]$ServerDir = $PSScriptRoot,
  [switch]$PullModels,
  [switch]$ResetExisting,
  [switch]$MigrateOnly,
  [switch]$Uninstall
)

# Keep 'Stop' for PowerShell cmdlet bugs, while guarding all native docker calls
# inside Invoke-Native so Docker's normal stderr progress text never throws NativeCommandError
# in Windows PowerShell 5.1!
$ErrorActionPreference = 'Stop'
$ServerDir = $ServerDir.Trim().TrimEnd('\', '/')

$logDir = Join-Path $env:LOCALAPPDATA 'Quillion'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$stateDir = Join-Path $logDir 'server-data'
$envPath = Join-Path $stateDir '.env'
$secretsDir = Join-Path $stateDir 'secrets'
$composePath = Join-Path $ServerDir 'infra\docker-compose.yml'
# Process overrides avoid quoting Windows drive letters and spaces in dotenv.
$caddyPath = Join-Path $stateDir 'Caddyfile'
$env:QUILLION_CADDYFILE = $caddyPath.Replace('\', '/')
$env:SECRETS_DIR = $secretsDir.Replace('\', '/')
$env:OLLAMA_MODELS_DIR = (Join-Path $stateDir 'ollama-models').Replace('\', '/')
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

function Assert-ServerKeys([string]$Dir) {
  foreach ($key in 'jwt-ed25519-private.pem','jwt-ed25519-public.pem','master.key') {
    if (-not (Test-Path -LiteralPath (Join-Path $Dir $key) -PathType Leaf)) {
      throw "Missing $key in $Dir. Restore the matching server backup before continuing."
    }
  }
}

# Called by the new installer BEFORE electron-builder runs the old uninstaller.
# Copy only a complete legacy state, never silently overwrite a different one.
function Copy-LegacyState {
  $oldEnv = Join-Path $ServerDir '.env'
  $oldKeys = Join-Path $ServerDir 'secrets'
  if (-not (Test-Path -LiteralPath $oldEnv) -and -not (Test-Path -LiteralPath $oldKeys)) { return }
  Assert-ServerKeys $oldKeys
  $files = @(Get-ChildItem -LiteralPath $oldKeys -File) + @((Get-Item -LiteralPath $oldEnv -Force))
  New-Item -ItemType Directory -Force -Path $secretsDir | Out-Null
  foreach ($file in $files) {
    $dest = if ($file.FullName -eq $oldEnv) { $envPath } else { Join-Path $secretsDir $file.Name }
    if (Test-Path -LiteralPath $dest) {
      if ((Get-FileHash -LiteralPath $dest).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
        throw "Conflicting server settings in $stateDir. Back up both installations before upgrading."
      }
    } else {
      [IO.File]::Copy($file.FullName, $dest)
    }
  }
  $oldModels = Join-Path (Split-Path -Parent $ServerDir) 'ollama-models'
  if (Test-Path -LiteralPath $oldModels -PathType Container) {
    $models = Join-Path $stateDir 'ollama-models'
    New-Item -ItemType Directory -Force -Path $models | Out-Null
    Get-ChildItem -LiteralPath $oldModels -Force | Copy-Item -Destination $models -Recurse -Force
  }
  Write-Log 'Preserved legacy server credentials before upgrade.'
}

function Remove-ExistingQuillionStack {
  # Only remove resources owned by this Compose project. Never run down in
  # the caller's directory, and retain credentials if any removal fails.
  $label = 'label=com.docker.compose.project=quillion'
  $containers = Invoke-Native -Command { & docker ps -aq --filter $label }
  if ($containers.ExitCode -ne 0) { throw "Container lookup failed: $($containers.Output)" }
  foreach ($id in $containers.Lines) {
    $result = Invoke-Native -LogOutput -Command { & docker rm -f $id }
    if ($result.ExitCode -ne 0) { throw "Container removal failed: $($result.Output)" }
  }
  $volumes = Invoke-Native -Command { & docker volume ls -q --filter $label }
  if ($volumes.ExitCode -ne 0) { throw "Volume lookup failed: $($volumes.Output)" }
  foreach ($volume in $volumes.Lines) {
    $result = Invoke-Native -LogOutput -Command { & docker volume rm $volume }
    if ($result.ExitCode -ne 0) { throw "Volume removal failed: $($result.Output)" }
  }
  $networks = Invoke-Native -Command { & docker network ls -q --filter $label }
  if ($networks.ExitCode -ne 0) { throw "Network lookup failed: $($networks.Output)" }
  foreach ($network in $networks.Lines) {
    $result = Invoke-Native -LogOutput -Command { & docker network rm $network }
    if ($result.ExitCode -ne 0) { throw "Network removal failed: $($result.Output)" }
  }
  if (Test-Path -LiteralPath $stateDir) {
    if ((Get-Item -LiteralPath $stateDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
      throw 'Refusing to remove a linked server-data folder.'
    }
    Remove-Item -LiteralPath $stateDir -Recurse -Force
  }
  Write-Log 'Quillion server cleanup completed.'
}

# Read credentials from process env and immediately wipe them from env scope
$adminName = [string]$env:QUILLION_ADMIN_NAME
$adminEmail = [string]$env:QUILLION_ADMIN_EMAIL
$adminPassword = [string]$env:QUILLION_ADMIN_PASSWORD
Remove-Item Env:QUILLION_ADMIN_NAME -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_EMAIL -ErrorAction SilentlyContinue
Remove-Item Env:QUILLION_ADMIN_PASSWORD -ErrorAction SilentlyContinue

try {
  if ($MigrateOnly) {
    Copy-LegacyState
    exit 0
  }
  if ($Uninstall) {
    Write-Log "=== Quillion Server Uninstall started in '$ServerDir' ==="
    $dv = Invoke-Native -Command { & docker version }
    if ($dv.ExitCode -ne 0) {
      throw 'Docker Desktop is not running, so Quillion containers and volumes could not be removed automatically.'
    }
    Remove-ExistingQuillionStack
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
  $envExamplePath = Join-Path $ServerDir '.env.example'
  if ($ResetExisting) {
    Remove-ExistingQuillionStack
  }

  # 3. Ensure .env exists (never overwrite existing .env or collide with an existing pgdata volume!)
  New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
  if (-not (Test-Path -LiteralPath $envPath) -or -not (Test-Path -LiteralPath $secretsDir)) {
    $existingVol = Invoke-Native -Command { & docker volume ls --filter 'name=^quillion_pgdata$' --format '{{.Name}}' }
    $existingPg = Invoke-Native -Command { & docker ps -a --filter 'name=^/quillion-postgres$' --format '{{.Names}}' }
    if ($existingVol.ExitCode -ne 0 -or $existingPg.ExitCode -ne 0) {
      throw 'Could not check for an existing Quillion database. Check Docker Desktop.'
    }
    if ($existingVol.Output -or $existingPg.Output) {
      throw 'An existing Quillion database (quillion_pgdata / quillion-postgres) already exists on this PC. Re-run Setup and choose Yes to reset it for a fresh install, or uncheck Server Setup to connect to the existing server.'
    }

    if (Test-Path -LiteralPath $secretsDir) {
      throw 'Existing server keys found without their .env. Restore the matching backup before continuing.'
    }
  }

  if (-not (Test-Path -LiteralPath $envPath)) {
    Write-Log 'Generating initial .env with random database passwords...'
    $ownerPw = New-RandomSecret 24
    $appPw = New-RandomSecret 24
    $rawEnv = (Get-Content -LiteralPath $envExamplePath -Raw) -replace '(?m)^ADMIN_.*$', ''
    $rawEnv = $rawEnv -replace '(?m)^POSTGRES_PASSWORD=.*$', "POSTGRES_PASSWORD=$ownerPw"
    $rawEnv = $rawEnv -replace '(?m)^APP_DB_PASSWORD=.*$', "APP_DB_PASSWORD=$appPw"
    $rawEnv = $rawEnv -replace '(?m)^APP_ORIGIN=.*$', 'APP_ORIGIN=https://quillion.lan:8443'
    $rawEnv = $rawEnv -replace '(?m)^CORS_ORIGINS=.*$', 'CORS_ORIGINS=https://quillion.lan:8443,https://localhost:8443,https://quillion.lan,https://localhost'
    Write-Utf8NoBom -Path $envPath -Text $rawEnv
  } else {
    Write-Log 'Existing .env found — preserving current configuration.'
  }

  # 4. Ensure JWT Ed25519 keys & AES master key exist (owned by UID 1000 so quillion-api can read them!)
  if (-not (Test-Path -LiteralPath $secretsDir)) {
    Write-Log 'Generating cryptographic secrets via Docker...'
    $keyRes = Invoke-Native -LogOutput -Command {
      & docker run --rm -v "${ServerDir}:/work:ro" -v "${stateDir}:/state" -w /state node:22-bookworm-slim sh -c "node /work/infra/scripts/generate-keys.mjs && chown 1000:1000 secrets/* && chmod 600 secrets/jwt-ed25519-private.pem secrets/master.key && chmod 644 secrets/jwt-ed25519-public.pem"
    }
    if ($keyRes.ExitCode -ne 0) {
      throw 'Failed to generate JWT/master keys via Docker.'
    }
  } else {
    Write-Log 'Existing secrets found — preserving current keys.'
  }

  Assert-ServerKeys $secretsDir

  # Docker needs this bind mount even after the desktop client is removed.
  Copy-Item -LiteralPath (Join-Path $ServerDir 'infra\Caddyfile') -Destination $caddyPath -Force

  # 5. Build & start Docker Compose stack
  Write-Log 'Starting Quillion Docker Compose stack (this may take a few minutes on first run)...'
  Push-Location $ServerDir
  try {
    $upRes = Invoke-Native -LogOutput -Command { & docker compose --env-file $envPath -f $composePath up -d --build }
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
    $adminPassword = $null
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
