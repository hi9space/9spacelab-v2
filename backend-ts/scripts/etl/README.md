# Hướng dẫn Dry-Run ETL tại Local (từ Snapshot MySQL trên VPS)

## 1. Lấy Snapshot lõi từ VPS (`14.225.224.242`) về Local
Trên VPS chạy lệnh Bước 1.1 trong `vps-big-bang-deployment-runbook.md` (bỏ qua `738 MB` bảng `failed_jobs` nên chỉ còn ~15–20 MB nén), rồi kéo về Local:

```bash
mkdir -p ~/9space-migration-dryrun
scp root@14.225.224.242:/root/db_backups/snapshot_*.sql.gz ~/9space-migration-dryrun/
```

## 2. Nạp Snapshot vào MySQL Local & chạy `pgloader` sang PostgreSQL Local
```bash
# Nạp vào MySQL local (tạo DB rỗng trước)
mysql -u root -e "CREATE DATABASE IF NOT EXISTS laravel_dryrun CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
gunzip -c ~/9space-migration-dryrun/snapshot_core_*.sql.gz | mysql -u root laravel_dryrun

# Tạo PostgreSQL DB & chạy pgloader từ template
createdb -U postgres ninespace_v2
cp scripts/etl/pgloader.load.template /tmp/pgloader.load
# (Điền credentials MySQL/PG vào /tmp/pgloader.load)
pgloader /tmp/pgloader.load

# Chạy SQL reset sequences + backfill Work Graph (sections, project_tasks, Lexorank)
psql -U postgres -d ninespace_v2 -f scripts/etl/01-post-etl-workgraph.sql
```

## 3. Chạy Đối soát Parity Check
```bash
MYSQL_DATABASE=laravel_dryrun PG_DATABASE=ninespace_v2 npm run etl:verify
```
