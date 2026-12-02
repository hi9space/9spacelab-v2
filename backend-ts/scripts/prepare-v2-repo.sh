#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Chuẩn bị thư mục Git độc lập cho codebase V2 (`backend-ts` + `frontend`)
# Tuyệt đối KHÔNG đụng tới repo Laravel cũ (`backend/.git` hay `.github/workflows/deploy.yml`).
# ==============================================================================

SOURCE_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TARGET_DIR="${1:-$HOME/9spacelab-v2-repo}"

echo "[Git V2] Nguồn workspace : $SOURCE_ROOT"
echo "[Git V2] Thư mục V2 đích : $TARGET_DIR"

mkdir -p "$TARGET_DIR/backend-ts" "$TARGET_DIR/frontend" "$TARGET_DIR/.github/workflows"

rsync -a --delete \
  --include '.env.example' \
  --exclude 'node_modules/' \
  --exclude 'dist/' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '*.log' \
  --exclude '*.tsbuildinfo' \
  --exclude '.DS_Store' \
  "$SOURCE_ROOT/backend-ts/" "$TARGET_DIR/backend-ts/"

rsync -a --delete \
  --include '.env.example' \
  --exclude 'node_modules/' \
  --exclude '.next/' \
  --exclude 'out/' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '*.log' \
  --exclude '*.tsbuildinfo' \
  --exclude 'next-env.d.ts' \
  --exclude '.DS_Store' \
  "$SOURCE_ROOT/frontend/" "$TARGET_DIR/frontend/"

cp "$SOURCE_ROOT/ecosystem.config.cjs" "$TARGET_DIR/ecosystem.config.cjs"
cp "$SOURCE_ROOT/V2_GITHUB_AND_E2E_GUIDE.md" "$TARGET_DIR/README.md"

cat > "$TARGET_DIR/.gitignore" << 'EOF'
node_modules/
dist/
.next/
out/
.env
.env.*
!.env.example
*.log
*.tsbuildinfo
.DS_Store
next-env.d.ts
EOF

cat > "$TARGET_DIR/.gitattributes" << 'EOF'
* text=auto eol=lf
*.sh text eol=lf
*.sql text eol=lf
EOF

cat > "$TARGET_DIR/.github/workflows/ci-v2.yml" << 'EOF'
name: V2 Typecheck & Build CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - name: Install backend-ts & verify
        working-directory: backend-ts
        run: |
          npm ci
          npm run typecheck
          npm run build
          npm run test:unit
      - name: Install frontend & verify
        working-directory: frontend
        run: |
          npm ci
          npm run typecheck
          npm run build
EOF

if [ ! -d "$TARGET_DIR/.git" ]; then
  git -C "$TARGET_DIR" init -b main
fi

echo ""
echo "✅ Đã đóng gói sạch codebase V2 tại: $TARGET_DIR"
echo "Bước tiếp theo (kiểm tra trước khi push lên repo GitHub MỚI):"
echo "  cd $TARGET_DIR"
echo "  git status"
echo "  git add ."
echo "  git commit -m \"feat: 9spacelab Work Graph V2 (Fastify + PG + Next.js)\""
echo "  git remote add origin <URL_REPO_GITHUB_V2_MOI>"
echo "  git push -u origin main"
