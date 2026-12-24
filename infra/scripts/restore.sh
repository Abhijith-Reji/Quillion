#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <path-to-db.dump> <path-to-uploads.tar.gz>"
  exit 1
fi

DB_DUMP="$1"
UPLOADS_TAR="$2"
ABS_TAR_DIR="$(cd "$(dirname "$UPLOADS_TAR")" && pwd)"
TAR_NAME="$(basename "$UPLOADS_TAR")"

echo "Restoring PostgreSQL from ${DB_DUMP}..."
docker exec -i quillion-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$DB_DUMP"

echo "Restoring uploads volume from ${UPLOADS_TAR}..."
docker run --rm \
  -v quillion_uploads_data:/data/uploads \
  -v "${ABS_TAR_DIR}:/backup:ro" \
  alpine:3.20 sh -c "rm -rf /data/uploads/* && tar -xzf /backup/${TAR_NAME} -C /data/uploads"

echo "Restore complete. Verify table counts and restart quillion-api:"
docker exec quillion-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) AS users FROM users; SELECT count(*) AS docs FROM documents;"'
