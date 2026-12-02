import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { Client as PgClient } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeSafePgIdentifier(table, name) {
  const full = `${table}__${name}`;
  if (full.length <= 60) return full;
  const hash = createHash('sha1').update(full).digest('hex').slice(0, 8);
  return `${table.slice(0, 24)}_${name.slice(0, 25)}_${hash}`;
}

const EXCLUDED_TABLES = new Set([
  'failed_jobs',
  'jobs',
  'job_batches',
  'sessions',
  'cache',
  'cache_locks',
]);

function quotePgIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function escapePgLiteral(val) {
  return `'${String(val).replaceAll("'", "''")}'`;
}

function mapMysqlColumnToPg(col, isAutoIncPk) {
  const dataType = String(col.DATA_TYPE).toLowerCase();
  const columnType = String(col.COLUMN_TYPE).toLowerCase();
  const nullable = col.IS_NULLABLE === 'YES' ? 'NULL' : 'NOT NULL';

  if (isAutoIncPk) {
    return dataType === 'bigint' ? 'BIGSERIAL' : 'SERIAL';
  }

  let pgType;
  if (columnType === 'tinyint(1)' || columnType === 'tinyint(1) unsigned') {
    pgType = 'BOOLEAN';
  } else if (dataType === 'tinyint' || dataType === 'smallint') {
    pgType = columnType.includes('unsigned') ? 'INTEGER' : 'SMALLINT';
  } else if (dataType === 'mediumint' || dataType === 'int' || dataType === 'integer') {
    pgType = columnType.includes('unsigned') ? 'BIGINT' : 'INTEGER';
  } else if (dataType === 'bigint') {
    pgType = 'BIGINT';
  } else if (dataType === 'decimal' || dataType === 'numeric') {
    const p = col.NUMERIC_PRECISION ?? 15;
    const s = col.NUMERIC_SCALE ?? 2;
    pgType = `NUMERIC(${p}, ${s})`;
  } else if (dataType === 'float') {
    pgType = 'REAL';
  } else if (dataType === 'double' || dataType === 'real') {
    pgType = 'DOUBLE PRECISION';
  } else if (dataType === 'bit') {
    pgType = columnType === 'bit(1)' ? 'BOOLEAN' : 'BYTEA';
  } else if (dataType === 'varchar') {
    pgType = `VARCHAR(${col.CHARACTER_MAXIMUM_LENGTH ?? 255})`;
  } else if (dataType === 'char') {
    pgType = `CHAR(${col.CHARACTER_MAXIMUM_LENGTH ?? 1})`;
  } else if (dataType === 'enum' || dataType === 'set') {
    pgType = 'VARCHAR(100)';
  } else if (dataType.includes('text')) {
    pgType = 'TEXT';
  } else if (dataType === 'json') {
    pgType = 'JSONB';
  } else if (dataType === 'date') {
    pgType = 'DATE';
  } else if (dataType === 'time') {
    pgType = 'TIME';
  } else if (dataType === 'datetime' || dataType === 'timestamp') {
    pgType = 'TIMESTAMPTZ';
  } else if (dataType.includes('blob') || dataType.includes('binary')) {
    pgType = 'BYTEA';
  } else {
    pgType = 'TEXT';
  }

  let defaultClause = '';
  const rawDefault = col.COLUMN_DEFAULT;
  if (rawDefault !== null && rawDefault !== undefined) {
    const defStr = String(rawDefault);
    const upper = defStr.toUpperCase();
    if (pgType === 'BOOLEAN') {
      if (defStr === '1' || upper === 'TRUE' || defStr === "b'1'") {
        defaultClause = ' DEFAULT TRUE';
      } else if (defStr === '0' || upper === 'FALSE' || defStr === "b'0'") {
        defaultClause = ' DEFAULT FALSE';
      }
    } else if (pgType === 'TIMESTAMPTZ') {
      if (upper.includes('CURRENT_TIMESTAMP') || upper === 'NOW()') {
        defaultClause = ' DEFAULT NOW()';
      } else if (!defStr.startsWith('0000-00-00')) {
        defaultClause = ` DEFAULT ${escapePgLiteral(defStr)}`;
      }
    } else if (pgType === 'DATE') {
      if (!defStr.startsWith('0000-00-00')) {
        defaultClause = ` DEFAULT ${escapePgLiteral(defStr)}`;
      }
    } else if (
      pgType === 'SMALLINT' ||
      pgType === 'INTEGER' ||
      pgType === 'BIGINT' ||
      pgType.startsWith('NUMERIC') ||
      pgType === 'REAL' ||
      pgType === 'DOUBLE PRECISION'
    ) {
      if (/^-?\d+(\.\d+)?$/.test(defStr.trim())) {
        defaultClause = ` DEFAULT ${defStr.trim()}`;
      }
    } else if (pgType === 'JSONB') {
      defaultClause = ` DEFAULT ${escapePgLiteral(defStr)}::jsonb`;
    } else if (!upper.includes('CURRENT_TIMESTAMP')) {
      defaultClause = ` DEFAULT ${escapePgLiteral(defStr)}`;
    }
  }

  return `${pgType} ${nullable}${defaultClause}`;
}

function normalizeCellValue(val, col) {
  if (val === null || val === undefined) return null;

  const dataType = String(col.DATA_TYPE).toLowerCase();
  const columnType = String(col.COLUMN_TYPE).toLowerCase();

  if (columnType === 'tinyint(1)' || columnType === 'tinyint(1) unsigned') {
    return Boolean(Number(val));
  }

  if (dataType === 'json') {
    if (typeof val === 'string') {
      const cleaned = val.replaceAll('\u0000', '');
      return cleaned;
    }
    return JSON.stringify(val).replaceAll('\u0000', '');
  }

  if (dataType === 'date' || dataType === 'datetime' || dataType === 'timestamp') {
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? null : val;
    }
    const str = String(val);
    if (str.startsWith('0000-00-00')) return null;
    return str;
  }

  if (typeof val === 'string') {
    return val.replaceAll('\u0000', '');
  }

  return val;
}

function mapFkAction(rule) {
  switch (String(rule ?? '').toUpperCase()) {
    case 'CASCADE':
      return 'CASCADE';
    case 'SET NULL':
      return 'SET NULL';
    case 'RESTRICT':
      return 'RESTRICT';
    default:
      return 'NO ACTION';
  }
}

export async function runMysqlToPgMigration(options = {}) {
  const mysqlDb = options.mysqlDatabase ?? process.env.MYSQL_DATABASE ?? 'laravel';
  const mysqlConn = await mysql.createConnection({
    host: options.mysqlHost ?? process.env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(options.mysqlPort ?? process.env.MYSQL_PORT ?? 3306),
    database: mysqlDb,
    user: options.mysqlUser ?? process.env.MYSQL_USER ?? 'root',
    password: options.mysqlPassword ?? process.env.MYSQL_PASSWORD ?? '',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    typeCast(field, next) {
      if (field.type === 'JSON') {
        return field.string('utf8');
      }
      return next();
    },
  });

  const pg = new PgClient({
    host: options.pgHost ?? process.env.PG_HOST ?? '127.0.0.1',
    port: Number(options.pgPort ?? process.env.PG_PORT ?? 5432),
    database: options.pgDatabase ?? process.env.PG_DATABASE ?? 'ninespace_v2',
    user: options.pgUser ?? process.env.PG_USER ?? 'postgres',
    password: options.pgPassword ?? process.env.PG_PASSWORD ?? 'postgres',
  });
  await pg.connect();

  const stats = {
    tablesCreated: 0,
    totalRowsCopied: 0,
    indexesCreated: 0,
    foreignKeysCreated: 0,
    warnings: [],
  };

  try {
    await pg.query(`CREATE EXTENSION IF NOT EXISTS unaccent;`);
    await pg.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
    await pg.query(`CREATE EXTENSION IF NOT EXISTS citext;`);
    await pg.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

    const [tableRows] = await mysqlConn.query(
      `SELECT table_name AS tbl
       FROM information_schema.tables
       WHERE table_schema = ? AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
      [mysqlDb],
    );
    const tables = tableRows
      .map((r) => r.tbl ?? r.TABLE_NAME ?? r.table_name)
      .filter((t) => t && !EXCLUDED_TABLES.has(t));

    console.log(`[ETL] Phát hiện ${tables.length} bảng cần chuyển đổi từ MySQL (${mysqlDb}) -> PostgreSQL.`);

    const tableColumnsMap = new Map();

    // 1. Tạo bảng + Primary Key
    for (const table of tables) {
      const [cols] = await mysqlConn.query(
        `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
                CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, EXTRA, COLUMN_KEY
         FROM information_schema.columns
         WHERE table_schema = ? AND table_name = ?
         ORDER BY ORDINAL_POSITION`,
        [mysqlDb, table],
      );
      tableColumnsMap.set(table, cols);

      const [pkRows] = await mysqlConn.query(
        `SELECT COLUMN_NAME
         FROM information_schema.key_column_usage
         WHERE table_schema = ? AND table_name = ? AND constraint_name = 'PRIMARY'
         ORDER BY ORDINAL_POSITION`,
        [mysqlDb, table],
      );
      const pkCols = pkRows.map((r) => r.COLUMN_NAME ?? r.column_name);

      const colDefs = cols.map((col) => {
        const colName = col.COLUMN_NAME ?? col.column_name;
        const isAutoIncPk =
          String(col.EXTRA ?? '').toLowerCase().includes('auto_increment') &&
          pkCols.length === 1 &&
          pkCols[0] === colName;
        return `  ${quotePgIdent(colName)} ${mapMysqlColumnToPg(col, isAutoIncPk)}`;
      });

      if (pkCols.length > 0) {
        colDefs.push(`  PRIMARY KEY (${pkCols.map(quotePgIdent).join(', ')})`);
      }

      await pg.query(`DROP TABLE IF EXISTS ${quotePgIdent(table)} CASCADE`);
      await pg.query(`CREATE TABLE ${quotePgIdent(table)} (\n${colDefs.join(',\n')}\n)`);
      stats.tablesCreated++;
    }

    // 2. Copy dữ liệu từng bảng theo chunk an toàn parameter/memory
    for (const table of tables) {
      const cols = tableColumnsMap.get(table);
      const colNames = cols.map((c) => c.COLUMN_NAME ?? c.column_name);
      const [countRows] = await mysqlConn.query(`SELECT COUNT(*) AS cnt FROM \`${table}\``);
      const total = Number(countRows[0]?.cnt ?? 0);
      if (total === 0) continue;

      const hasLargeText = cols.some((c) => {
        const dt = String(c.DATA_TYPE).toLowerCase();
        return dt === 'longtext' || dt === 'mediumtext' || dt === 'json';
      });

      const maxRowsByParams = Math.max(1, Math.floor(25000 / Math.max(1, colNames.length)));
      const fetchChunk = hasLargeText ? Math.min(5, maxRowsByParams) : Math.min(400, maxRowsByParams);

      // Xác định cột order deterministic cho LIMIT/OFFSET
      const pkColsForOrder = cols.filter((c) => c.COLUMN_KEY === 'PRI').map((c) => c.COLUMN_NAME ?? c.column_name);
      const orderBySql =
        pkColsForOrder.length > 0
          ? `ORDER BY ${pkColsForOrder.map((c) => `\`${c}\` ASC`).join(', ')}`
          : '';
      const pgColList = colNames.map(quotePgIdent).join(', ');

      for (let offset = 0; offset < total; offset += fetchChunk) {
        const [rows] = await mysqlConn.query(
          `SELECT * FROM \`${table}\` ${orderBySql} LIMIT ? OFFSET ?`,
          [fetchChunk, offset],
        );
        if (rows.length === 0) break;

        const values = [];
        const placeholders = [];
        let paramIdx = 1;

        for (const row of rows) {
          const rowPlaceholders = [];
          for (const col of cols) {
            const cName = col.COLUMN_NAME ?? col.column_name;
            const norm = normalizeCellValue(row[cName], col);
            values.push(norm);
            const dt = String(col.DATA_TYPE).toLowerCase();
            rowPlaceholders.push(dt === 'json' ? `$${paramIdx}::jsonb` : `$${paramIdx}`);
            paramIdx++;
          }
          placeholders.push(`(${rowPlaceholders.join(', ')})`);
        }

        await pg.query(
          `INSERT INTO ${quotePgIdent(table)} (${pgColList}) VALUES ${placeholders.join(', ')}`,
          values,
        );
        stats.totalRowsCopied += rows.length;
      }
    }

    // 3. Tạo Indexes & Unique Constraints (đổi tên unique toàn schema bằng prefix bảng)
    for (const table of tables) {
      const [idxRows] = await mysqlConn.query(
        `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SUB_PART
         FROM information_schema.statistics
         WHERE table_schema = ? AND table_name = ? AND INDEX_NAME <> 'PRIMARY'
         ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
        [mysqlDb, table],
      );

      const grouped = new Map();
      for (const r of idxRows) {
        const name = r.INDEX_NAME ?? r.index_name;
        if (!grouped.has(name)) {
          grouped.set(name, { unique: Number(r.NON_UNIQUE ?? r.non_unique) === 0, cols: [] });
        }
        grouped.get(name).cols.push(r.COLUMN_NAME ?? r.column_name);
      }

      for (const [idxName, info] of grouped.entries()) {
        const safePgIdxName = makeSafePgIdentifier(table, idxName);
        const colSql = info.cols.map(quotePgIdent).join(', ');
        const uniqueSql = info.unique ? 'UNIQUE ' : '';
        try {
          await pg.query(
            `CREATE ${uniqueSql}INDEX IF NOT EXISTS ${quotePgIdent(safePgIdxName)} ON ${quotePgIdent(table)} (${colSql})`,
          );
          stats.indexesCreated++;
        } catch (err) {
          stats.warnings.push(`Index ${table}.${idxName}: ${err.message}`);
        }
      }
    }

    // 4. Tạo Foreign Keys
    const [fkRows] = await mysqlConn.query(
      `SELECT rc.TABLE_NAME, rc.CONSTRAINT_NAME, rc.UPDATE_RULE, rc.DELETE_RULE,
              kcu.COLUMN_NAME, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME
       FROM information_schema.referential_constraints rc
       JOIN information_schema.key_column_usage kcu
         ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
        AND rc.TABLE_NAME = kcu.TABLE_NAME
        AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
       WHERE rc.CONSTRAINT_SCHEMA = ?
       ORDER BY rc.TABLE_NAME, rc.CONSTRAINT_NAME, kcu.ORDINAL_POSITION`,
      [mysqlDb],
    );

    const fkMap = new Map();
    for (const r of fkRows) {
      const tbl = r.TABLE_NAME ?? r.table_name;
      const refTbl = r.REFERENCED_TABLE_NAME ?? r.referenced_table_name;
      if (EXCLUDED_TABLES.has(tbl) || EXCLUDED_TABLES.has(refTbl)) continue;
      const key = `${tbl}::${r.CONSTRAINT_NAME ?? r.constraint_name}`;
      if (!fkMap.has(key)) {
        fkMap.set(key, {
          table: tbl,
          name: r.CONSTRAINT_NAME ?? r.constraint_name,
          refTable: refTbl,
          onUpdate: mapFkAction(r.UPDATE_RULE ?? r.update_rule),
          onDelete: mapFkAction(r.DELETE_RULE ?? r.delete_rule),
          cols: [],
          refCols: [],
        });
      }
      fkMap.get(key).cols.push(r.COLUMN_NAME ?? r.column_name);
      fkMap.get(key).refCols.push(r.REFERENCED_COLUMN_NAME ?? r.referenced_column_name);
    }

    for (const fk of fkMap.values()) {
      const safeName = makeSafePgIdentifier(fk.table, fk.name);
      try {
        await pg.query(
          `ALTER TABLE ${quotePgIdent(fk.table)}
           ADD CONSTRAINT ${quotePgIdent(safeName)}
           FOREIGN KEY (${fk.cols.map(quotePgIdent).join(', ')})
           REFERENCES ${quotePgIdent(fk.refTable)} (${fk.refCols.map(quotePgIdent).join(', ')})
           ON DELETE ${fk.onDelete} ON UPDATE ${fk.onUpdate}`,
        );
        stats.foreignKeysCreated++;
      } catch (err) {
        stats.warnings.push(`FK ${fk.table}.${fk.name}: ${err.message}`);
      }
    }

    // 5. Chạy 01-post-etl-workgraph.sql (reset all sequences + backfill Work Graph)
    const postSql = await readFile(path.resolve(__dirname, '01-post-etl-workgraph.sql'), 'utf8');
    await pg.query(postSql);

    return stats;
  } finally {
    await mysqlConn.end();
    await pg.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMysqlToPgMigration()
    .then((stats) => {
      console.log('[ETL] Hoàn tất:', stats);
    })
    .catch((err) => {
      console.error('[ETL] Lỗi:', err);
      process.exit(1);
    });
}
