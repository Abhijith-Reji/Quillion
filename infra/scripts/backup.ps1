# Quillion — Nightly Backup Script (Windows PowerShell)
param(
  [string]$BackupDir = "..\..\quillion-backups",
  [int]$RetentionDays = 14
)

$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
if ([System.IO.Path]::IsPathRooted($BackupDir)) {
  $resolvedDir = [System.IO.Path]::GetFullPath($BackupDir)
} else {
  $resolvedDir = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $BackupDir))
}
New-Item -ItemType Directory -Force -Path $resolvedDir | Out-Null

$dumpPath = Join-Path $resolvedDir "quillion-db-$stamp.dump"
$uploadsTar = "quillion-uploads-$stamp.tar.gz"
$containerDump = "/tmp/quillion-$stamp.dump"

Write-Host "Backing up PostgreSQL to $dumpPath..."
docker exec quillion-postgres sh -c "pg_dump -U `"`$POSTGRES_USER`" -d `"`$POSTGRES_DB`" --format=custom -f $containerDump"
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

try {
  # Use docker cp instead of PowerShell '>' redirection (which corrupts binary dumps as UTF-16LE)
  docker cp "quillion-postgres:$containerDump" "$dumpPath"
  if ($LASTEXITCODE -ne 0) { throw "docker cp dump failed" }
} finally {
  docker exec quillion-postgres rm -f "$containerDump" | Out-Null
}

Write-Host "Backing up /data/uploads volume to $resolvedDir\$uploadsTar..."
docker run --rm `
  -v quillion_uploads_data:/data/uploads:ro `
  -v "${resolvedDir}:/backup" `
  alpine:3.20 tar -czf "/backup/$uploadsTar" -C /data/uploads .
if ($LASTEXITCODE -ne 0) { throw "uploads archive failed" }

# Prune old backups
$cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem $resolvedDir -File | Where-Object { $_.LastWriteTime -lt $cutoff } | Remove-Item -Force

Write-Host "Backup complete:"
Get-ChildItem $resolvedDir -Filter "*$stamp*" | Select-Object Name, @{N='SizeKB';E={[math]::Round($_.Length/1KB,1)}}
