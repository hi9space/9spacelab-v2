#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PHASE 2 VPS STAGING SETUP (An toàn tuyệt đối: KHÔNG đụng Nginx & Laravel đang chạy)
# Chạy trên VPS 14.225.224.242 với quyền root:
#   curl/clone nhánh v2-workgraph -> bash /var/www/9spacelab-v2/backend-ts/scripts/vps/phase2-staging-setup.sh
# Hoặc chạy trực tiếp từ local nếu đã cài SSH key.
# ==============================================================================

REPO_URL="${REPO_URL:-https://github.com/hi9space/project.git}"
REPO_BRANCH="${REPO_BRANCH:-v2-workgraph}"
V2_DIR="${V2_DIR:-/var/www/9spacelab-v2}"
PG_DB="${PG_DB:-ninespace_v2}"
PG_USER="${PG_USER:-ninespace_app}"
LARAVEL_ENV="${LARAVEL_ENV_PATH:-/var/www/9spacelab/.env}"

if [ "$(id -u)" -ne 0 ]; then
  echo "❌ Script này cần chạy với quyền root trên VPS."
  exit 1
fi

if [ ! -f "$LARAVEL_ENV" ]; then
  echo "❌ Không tìm thấy $LARAVEL_ENV. Kiểm tra lại đường dẫn hệ thống Laravel hiện hữu."
  exit 1
fi

echo "=== [1/7] Kiểm tra & tạo Swap 2GB (chống OOM trên VPS 5.8GB RAM) ==="
if ! swapon --show | grep -q '/swapfile'; then
  if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi
free -h

echo "=== [2/7] Cài đặt công cụ tối thiểu (rsync, git, openssl, pm2 nếu thiếu) ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq rsync git openssl curl
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

echo "=== [3/7] Tạo user '$PG_USER' & database '$PG_DB' mới trên PostgreSQL 14 (giữ nguyên mọi DB cũ) ==="
ENV_FILE="$V2_DIR/backend-ts/.env"
EXISTING_PG_PASS=""
if [ -f "$ENV_FILE" ]; then
  EXISTING_PG_PASS="$(grep '^PG_PASSWORD=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r\n')"
fi
PG_PASS="${PG_PASS:-${EXISTING_PG_PASS:-$(openssl rand -hex 20)}}"

ROLE_EXISTS="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${PG_USER}'" | tr -d '[:space:]')"
if [ "$ROLE_EXISTS" != "1" ]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE USER ${PG_USER} WITH PASSWORD '${PG_PASS}';"
elif [ -n "${PG_PASS:-}" ] && [ -z "$EXISTING_PG_PASS" ]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER USER ${PG_USER} WITH PASSWORD '${PG_PASS}';"
fi

DB_EXISTS="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${PG_DB}'" | tr -d '[:space:]')"
if [ "$DB_EXISTS" != "1" ]; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${PG_DB} OWNER ${PG_USER} ENCODING 'UTF8' LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8' TEMPLATE template0;"
fi

sudo -u postgres psql -v ON_ERROR_STOP=1 -d "${PG_DB}" -c "
  CREATE EXTENSION IF NOT EXISTS unaccent;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE EXTENSION IF NOT EXISTS citext;
  CREATE EXTENSION IF NOT EXISTS pgcrypto;
"

echo "=== [4/7] Clone / cập nhật code V2 từ GitHub ($REPO_URL @ $REPO_BRANCH) ==="
if [ -d "$V2_DIR/.git" ]; then
  git -C "$V2_DIR" fetch origin "$REPO_BRANCH"
  git -C "$V2_DIR" checkout "$REPO_BRANCH"
  git -C "$V2_DIR" pull --ff-only origin "$REPO_BRANCH"
else
  rm -rf "$V2_DIR"
  git clone --branch "$REPO_BRANCH" --single-branch "$REPO_URL" "$V2_DIR"
fi

echo "=== [5/7] Thiết lập .env tách biệt hoàn toàn (chỉ trỏ vào PostgreSQL $PG_DB) ==="
if [ ! -f "$ENV_FILE" ]; then
  JWT_SECRET_GEN="$(openssl rand -hex 32)"
  BRIDGE_SECRET_GEN="$(openssl rand -hex 32)"
  cat > "$ENV_FILE" << EOF
HOST=127.0.0.1
PORT=4000
JWT_SECRET=${JWT_SECRET_GEN}
AUTH_BRIDGE_SECRET=${BRIDGE_SECRET_GEN}
AUTH_COOKIE_NAME=ninespace_v2_token
SESSION_TTL_SECONDS=604800
ENABLE_OUTBOX_WORKER=true

PG_HOST=127.0.0.1
PG_PORT=5432
PG_DATABASE=${PG_DB}
PG_USER=${PG_USER}
PG_PASSWORD=${PG_PASS}
EOF
  chmod 600 "$ENV_FILE"
fi

if [ ! -f "$V2_DIR/frontend/.env.local" ]; then
  cat > "$V2_DIR/frontend/.env.local" << 'EOF'
BACKEND_TS_URL=http://127.0.0.1:4000
NEXT_PUBLIC_WS_URL=
EOF
  chmod 600 "$V2_DIR/frontend/.env.local"
fi

echo "=== [6/7] Cài dependencies, build TS/Next.js & chạy ETL Staging ==="
npm --prefix "$V2_DIR/backend-ts" ci
npm --prefix "$V2_DIR/backend-ts" run build
npm --prefix "$V2_DIR/frontend" ci
npm --prefix "$V2_DIR/frontend" run build

chmod +x "$V2_DIR/backend-ts/scripts/vps/run-etl-staging.sh"
bash "$V2_DIR/backend-ts/scripts/vps/run-etl-staging.sh" --staging

echo "=== [7/7] Khởi chạy PM2 Staging trên 127.0.0.1:4000 & 127.0.0.1:3000 ==="
cd "$V2_DIR"
pm2 startOrReload ecosystem.config.cjs --env production
pm2 save

sleep 3
echo "--- Smoke check nội bộ trên VPS ---"
curl -sf http://127.0.0.1:4000/health && echo ""
curl -sfI http://127.0.0.1:3000/login | head -n 5

echo ""
echo "✅ HOÀN TẤT PHASE 2 STAGING GREEN (Nginx & Laravel Production vẫn nguyên vẹn 100%)!"
echo "Mở SSH Tunnel tại máy Mac của bạn để test trực tiếp giao diện V2:"
echo "  ssh -N -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 root@14.225.224.242"
echo "Sau đó mở trình duyệt: http://127.0.0.1:3000/login"
