#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-../../quillion-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"
ABS_DIR="$(cd "$BACKUP_DIR" && pwd)"

echo "Backing up PostgreSQL to ${ABS_DIR}/quillion-db-${STAMP}.dump..."
docker exec quillion-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  > "${ABS_DIR}/quillion-db-${STAMP}.dump"

echo "Backing up uploads volume to ${ABS_DIR}/quillion-uploads-${STAMP}.tar.gz..."
docker run --rm \
  -v quillion_uploads_data:/data/uploads:ro \
  -v "${ABS_DIR}:/backup" \
  alpine:3.20 tar -czf "/backup/quillion-uploads-${STAMP}.tar.gz" -C /data/uploads .

find "$ABS_DIR" -maxdepth 1 -type f -name 'quillion-*' -mtime +"$RETENTION_DAYS" -delete
echo "Backup complete (${STAMP})."
