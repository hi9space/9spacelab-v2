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

---

## 3. Khởi chạy Production bằng PM2 (Sau khi clone lên VPS ở Phase 2)

```bash
# Kiểm tra/Build
npm --prefix backend-ts ci && npm --prefix backend-ts run build
npm --prefix frontend ci && npm --prefix frontend run build

# Khởi chạy bằng PM2
pm2 start ecosystem.config.cjs --env production
pm2 save
```
