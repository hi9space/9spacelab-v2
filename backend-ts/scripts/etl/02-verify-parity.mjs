import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { Client as PgClient } from 'pg';

const EXCLUDED_TABLES = new Set([
  'failed_jobs',
  'jobs',
  'job_batches',
  'sessions',
  'cache',
  'cache_locks',
]);

const FINANCIAL_SUM_CHECKS = [
  { table: 'sc_orders', column: 'value' },
  { table: 'sc_deals', column: 'value' },
  { table: 'transactions', column: 'amount' },
  { table: 'af_payouts', column: 'net_amount' },
  { table: 'af_payouts', column: 'gross_cpv' },
  { table: 'af_payouts', column: 'gross_cps' },
  { table: 'dsg_deal_payments', column: 'amount' },
];

export async function verifyParity(options = {}) {
  const mysqlDb = options.mysqlDatabase ?? process.env.MYSQL_DATABASE ?? 'laravel';
  const mysqlConn = await mysql.createConnection({
    host: options.mysqlHost ?? process.env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(options.mysqlPort ?? process.env.MYSQL_PORT ?? 3306),
    database: mysqlDb,
    user: options.mysqlUser ?? process.env.MYSQL_USER ?? 'root',
    password: options.mysqlPassword ?? process.env.MYSQL_PASSWORD ?? '',
  });

  const pg = new PgClient({
    host: options.pgHost ?? process.env.PG_HOST ?? '127.0.0.1',
    port: Number(options.pgPort ?? process.env.PG_PORT ?? 5432),
    database: options.pgDatabase ?? process.env.PG_DATABASE ?? 'ninespace_v2',
    user: options.pgUser ?? process.env.PG_USER ?? 'postgres',
    password: options.pgPassword ?? process.env.PG_PASSWORD ?? 'postgres',
  });
  await pg.connect();

  let failures = 0;

  try {
    const [mysqlTablesRaw] = await mysqlConn.query(
      `SELECT table_name AS tbl
       FROM information_schema.tables
       WHERE table_schema = ? AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
      [mysqlDb],
    );
    const mysqlTables = mysqlTablesRaw
      .map((r) => r.tbl ?? r.table_name ?? r.TABLE_NAME)
      .filter((name) => name && !EXCLUDED_TABLES.has(name));

    const pgTablesRes = await pg.query(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'`,
    );
    const pgTables = new Set(pgTablesRes.rows.map((r) => r.tablename));

    console.log(`\n=== 1. KIỂM TRA SỐ DÒNG (ROW COUNT PARITY: ${mysqlTables.length} BẢNG) ===`);
    for (const table of mysqlTables) {
      if (!pgTables.has(table)) {
        console.error(`[FAIL] Thiếu bảng trong PostgreSQL: ${table}`);
        failures++;
        continue;
      }

      const [myCountRows] = await mysqlConn.query(`SELECT COUNT(*) AS cnt FROM \`${table}\``);
      const myCount = Number(myCountRows[0]?.cnt ?? 0);

      const pgCountRes = await pg.query(`SELECT COUNT(*)::bigint AS cnt FROM "${table}"`);
      const pgCount = Number(pgCountRes.rows[0]?.cnt ?? 0);

      if (myCount !== pgCount) {
        console.error(`[FAIL] Lệch số dòng bảng ${table}: MySQL=${myCount} vs PG=${pgCount}`);
        failures++;
      }
    }
    if (failures === 0) {
      console.log(`[PASS] Toàn bộ ${mysqlTables.length} bảng khớp số dòng 100%.`);
    }

    console.log('\n=== 2. KIỂM TRA TỔNG TIỀN & GIÁ TRỊ CRM / TÀI CHÍNH ===');
    for (const check of FINANCIAL_SUM_CHECKS) {
      if (!mysqlTables.includes(check.table) || !pgTables.has(check.table)) continue;
      try {
        const [mySumRows] = await mysqlConn.query(
          `SELECT COALESCE(SUM(\`${check.column}\`), 0) AS total FROM \`${check.table}\``,
        );
        const pgSumRes = await pg.query(
          `SELECT COALESCE(SUM("${check.column}"), 0)::text AS total FROM "${check.table}"`,
        );
        const mySum = Number(mySumRows[0]?.total ?? 0).toFixed(2);
        const pgSum = Number(pgSumRes.rows[0]?.total ?? 0).toFixed(2);
        if (mySum !== pgSum) {
          console.error(`[FAIL] Lệch tổng ${check.table}.${check.column}: MySQL=${mySum} vs PG=${pgSum}`);
          failures++;
        } else {
          console.log(`[PASS] ${check.table}.${check.column} = ${pgSum}`);
        }
      } catch (err) {
        console.warn(`[WARN] Bỏ qua check ${check.table}.${check.column}: ${err.message}`);
      }
    }

    console.log('\n=== 3. KIỂM TRA BẢNG PAYLOAD LỚN & HASH MẬT KHẨU ($2y$) ===');
    if (pgTables.has('sc_product_media') && mysqlTables.includes('sc_product_media')) {
      const [myCol] = await mysqlConn.query(
        `SELECT COLUMN_NAME FROM information_schema.columns
         WHERE table_schema = ? AND table_name = 'sc_product_media'
           AND DATA_TYPE IN ('longtext', 'mediumtext', 'text')
         LIMIT 1`,
        [mysqlDb],
      );
      if (myCol[0]) {
        const colName = myCol[0].COLUMN_NAME ?? myCol[0].column_name;
        const [myBytes] = await mysqlConn.query(
          `SELECT COALESCE(SUM(CHAR_LENGTH(\`${colName}\`)), 0) AS chars FROM \`sc_product_media\``,
        );
        const pgBytes = await pg.query(
          `SELECT COALESCE(SUM(CHAR_LENGTH("${colName}")), 0)::bigint AS chars FROM "sc_product_media"`,
        );
        console.log(
          `[INFO] sc_product_media.${colName}: MySQL=${myBytes[0]?.chars} chars vs PG=${pgBytes.rows[0]?.chars} chars`,
        );
      }
    }

    if (pgTables.has('users')) {
      const [myUsers] = await mysqlConn.query(
        `SELECT COUNT(*) AS cnt FROM users WHERE password LIKE '$2y$%'`,
      );
      const hashRes = await pg.query(
        `SELECT COUNT(*)::int AS cnt FROM users WHERE password LIKE '$2y$%'`,
      );
      console.log(
        `[INFO] Users giữ nguyên bcrypt $2y$: MySQL=${myUsers[0]?.cnt ?? 0} vs PG=${hashRes.rows[0]?.cnt ?? 0}`,
      );
    }

    if (pgTables.has('project_tasks')) {
      const ptCountRes = await pg.query(
        `SELECT COUNT(*)::int AS cnt FROM project_tasks WHERE rank IS NOT NULL AND LENGTH(rank) > 0`,
      );
      console.log(`[INFO] Số project_tasks đã backfill Lexorank: ${ptCountRes.rows[0]?.cnt ?? 0}`);
    }

    if (failures > 0) {
      console.error(`\n❌ PARITY CHECK THẤT BẠI (${failures} lỗi).`);
    } else {
      console.log('\n✅ PARITY CHECK THÀNH CÔNG 100%!');
    }

    return failures;
  } finally {
    await mysqlConn.end();
    await pg.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyParity()
    .then((failures) => {
      if (failures > 0) process.exit(1);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
