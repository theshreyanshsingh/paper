#!/usr/bin/env sh
# Idempotent: create `paper-audio` bucket for local S3/R2 stand-in (optional `minio` compose profile).
set -eu
mc alias set local "${MINIO_ENDPOINT:-http://127.0.0.1:9000}" "${MINIO_ROOT_USER:-paper}" "${MINIO_ROOT_PASSWORD:-paperpaper}" 2>/dev/null || true
mc mb -p local/paper-audio 2>/dev/null || true
echo "init-minio: bucket paper-audio ready"
