# Hướng dẫn Chạy thử Local E2E, Đóng gói GitHub V2 & PM2

> **Nguyên tắc an toàn:** Không push trực tiếp vào nhánh `main` của repo Laravel cũ (`backend/` vì `.github/workflows/deploy.yml` tự động deploy lên VPS). Luôn đẩy codebase V2 (`backend-ts/` + `frontend/` + `ecosystem.config.cjs`) lên một **repository GitHub mới/riêng biệt** trước khi thực hiện Phase 2 trên VPS.

---

## 1. Chạy thử toàn hệ thống tại Local (Không đụng DB Production hay MySQL `3306`)

### 1.1. Chạy kiểm tra tự động End-to-End (`Next.js :3000` ➔ `Fastify :4000` ➔ `Embedded PostgreSQL`)
```bash
npm --prefix backend-ts run build
npm --prefix frontend run build
npm --prefix backend-ts run e2e:smoke
```

### 1.2. Mở server tương tác trên trình duyệt (`http://127.0.0.1:3000/login`)
- Dùng dữ liệu mẫu Work Graph (nhanh, có sẵn Diamond DAG + user `owner@9space.test` / `password`):
  ```bash
  npm --prefix backend-ts run e2e:serve
  ```
- Hoặc nạp từ bản **VPS snapshot thật** (`~/9space-migration-dryrun/snapshot_core_*.sql.gz`) rồi mở giao diện:
  ```bash
  node backend-ts/scripts/local-v2-e2e.mjs --serve --snapshot
  ```

---

## 2. Đóng gói & Đưa Code V2 lên GitHub (An toàn, tách biệt repo Laravel cũ)

Chạy script đóng gói ra thư mục Git sạch (đã loại trừ `node_modules`, `.next`, `dist`, `.env`, `backend/`, kèm sẵn `.github/workflows/ci-v2.yml`):

```bash
bash backend-ts/scripts/prepare-v2-repo.sh ~/9spacelab-v2-repo
cd ~/9spacelab-v2-repo
git status
git add .
git commit -m "feat: 9spacelab Work Graph V2 (Fastify + Postgres + Next.js)"
git remote add origin https://github.com/<ORG_OR_USER>/9spacelab-v2.git
git push -u origin main
```

### Cách 2 — Đóng gói sang nhánh `v2-workgraph` của `hi9space/project` (đang sử dụng)
```zsh
bash backend-ts/scripts/prepare-v2-repo.sh ~/9spacelab-v2-repo
cd ~/9spacelab-v2-repo
git add .
git commit -m "feat: sync V2 updates"
git push -u origin main:v2-workgraph
```

---

## 3. Triển khai Phase 2 (Staging Green song song trên VPS `14.225.224.242` — KHÔNG cắt traffic Nginx)

Trên VPS `root@14.225.224.242`, script [phase2-staging-setup.sh](backend-ts/scripts/vps/phase2-staging-setup.sh) tự động tạo Swap 2GB, tạo DB mới `ninespace_v2`, clone nhánh `v2-workgraph` vào `/var/www/9spacelab-v2`, chạy ETL Read-Only từ MySQL sang PostgreSQL, build và bật PM2 trên `127.0.0.1:4000` & `127.0.0.1:3000`:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/hi9space/project/v2-workgraph/backend-ts/scripts/vps/phase2-staging-setup.sh)
```
*(Hoặc nếu repo là Private: clone trước nhánh `v2-workgraph` vào `/var/www/9spacelab-v2` rồi chạy `bash /var/www/9spacelab-v2/backend-ts/scripts/vps/phase2-staging-setup.sh`).*

Sau khi hoàn tất, mở SSH Tunnel tại máy Mac để test trực tiếp Staging trên trình duyệt (`http://127.0.0.1:3000/login`):
```zsh
ssh -N -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 root@14.225.224.242
```

---

## 4. Khởi chạy Production bằng PM2 (Phase 3 Cutover)

```bash
# Kiểm tra/Build
npm --prefix backend-ts ci && npm --prefix backend-ts run build
npm --prefix frontend ci && npm --prefix frontend run build

# Khởi chạy bằng PM2
pm2 start ecosystem.config.cjs --env production
pm2 save
```
