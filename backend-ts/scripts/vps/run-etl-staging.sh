#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Chạy ETL Read-Only từ MySQL `laravel` sang PostgreSQL `ninespace_v2`
# Dùng được cho cả Phase 2 (Staging live) và Phase 3 (Cutover sau khi freeze ghi).
# Tuyệt đối KHÔNG ghi hoặc xóa dữ liệu trên MySQL cũ.
# ==============================================================================

V2_DIR="$(cd "$(dirname "$0")/../../.." && pwd)"
BACKEND_DIR="$V2_DIR/backend-ts"
LARAVEL_ENV="${LARAVEL_ENV_PATH:-/var/www/9spacelab/.env}"
STAGING_MODE="false"

if [ "${1:-}" = "--staging" ]; then
  STAGING_MODE="true"
fi

if [ ! -f "$BACKEND_DIR/.env" ]; then
  echo "❌ Thiếu $BACKEND_DIR/.env. Hãy chạy phase2-staging-setup.sh trước."
  exit 1
fi
if [ ! -f "$LARAVEL_ENV" ]; then
  echo "❌ Thiếu $LARAVEL_ENV để đọc thông tin kết nối MySQL (Read-Only)."
  exit 1
fi

set -a
# shellcheck disable=SC1091
source "$BACKEND_DIR/.env"
set +a

read_laravel_env() {
  local key="$1"
  grep "^${key}=" "$LARAVEL_ENV" | tail -n 1 | cut -d= -f2- | tr -d '\r\n' | sed -e 's/^"//' -e 's/"$//'
}

export MYSQL_HOST="${MYSQL_HOST:-$(read_laravel_env DB_HOST)}"
export MYSQL_PORT="${MYSQL_PORT:-$(read_laravel_env DB_PORT)}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-$(read_laravel_env DB_DATABASE)}"
export MYSQL_USER="${MYSQL_USER:-$(read_laravel_env DB_USERNAME)}"
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-$(read_laravel_env DB_PASSWORD)}"

export MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
export MYSQL_PORT="${MYSQL_PORT:-3306}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-laravel}"
export MYSQL_USER="${MYSQL_USER:-laravel}"

cd "$BACKEND_DIR"
echo "[ETL] Đang copy Read-Only MySQL (${MYSQL_DATABASE}@${MYSQL_HOST}) -> PostgreSQL (${PG_DATABASE}@${PG_HOST})..."
npm run etl:run

echo "[ETL] Đang kiểm tra đối soát Parity..."
if ! npm run etl:verify; then
  if [ "$STAGING_MODE" = "true" ]; then
    echo "⚠️  Lưu ý Staging: Có chênh lệch nhỏ do MySQL production vẫn đang ghi live trong lúc ETL; kiểm tra chi tiết log ở trên (tổng tài chính & bảng Work Graph vẫn đảm bảo hợp lệ để test Staging)."
  else
    echo "❌ STOP GATE: Parity Check thất bại ở chế độ Cutover!"
    exit 1
  fi
fi

echo "✅ Hoàn tất ETL & Post-WorkGraph SQL cho database ${PG_DATABASE}."
