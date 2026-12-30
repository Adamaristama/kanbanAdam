#!/usr/bin/env bash
set -euo pipefail

# Build single-binary Kanban Board secara serial (VPS 2 GB RAM).
# Jalankan dari direktori mana pun: bash deploy/build-local.sh
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p tmp backend/internal/webui/assets

(cd frontend && NODE_OPTIONS=--max-old-space-size=1024 npm run build)

# Sinkronkan dist/ ke paket embed tanpa menghapus placeholder .gitkeep.
find backend/internal/webui/assets -mindepth 1 ! -name .gitkeep -delete
cp -a frontend/dist/. backend/internal/webui/assets/

(cd backend && go build -o "$ROOT_DIR/tmp/kanbanboard" ./cmd/server)

sha256sum "$ROOT_DIR/tmp/kanbanboard"
