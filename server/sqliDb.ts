import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SQLI_DB_PATH } from './paths.ts';

export { DEFAULT_SQLI_DB_PATH };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKER_PATH = path.resolve(__dirname, 'sqliWorker.mjs');

export interface SqliResult {
  ok: boolean;
  error?: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount?: number;
  truncated?: boolean;
  elapsedMs: number;
}

export function initSqliSandboxDb(dbPath: string = DEFAULT_SQLI_DB_PATH, reset = false): void {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (reset && fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sandbox_vuln_app_users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        secret_note TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sandbox_products (
        id INTEGER PRIMARY KEY,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price_cents INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sandbox_orders (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        product_sku TEXT NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES sandbox_vuln_app_users(id)
      );
    `);

    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM sandbox_vuln_app_users').get() as { cnt: number };
    if (countRow.cnt === 0) {
      const insertUser = db.prepare(
        'INSERT INTO sandbox_vuln_app_users (id, username, password_hash, role, secret_note) VALUES (?, ?, ?, ?, ?)'
      );
      insertUser.run(1, 'admin', '5f4dcc3b5aa765d61d8327deb882cf99', 'administrator', 'CF{SQLI_UN10N_M4ST3R_2026}');
      insertUser.run(2, 'j.rivera', '098f6bcd4621d373cade4e832627b4f6', 'analyst', 'Rotated VPN key stored in vault #4');
      insertUser.run(3, 'm.chen', '21232f297a57a5a743894a0e4a801fc3', 'engineer', 'Staging DB read-only backup scheduled 03:00 UTC');
      insertUser.run(4, 'svc_portal', 'e99a18c428cb38d5f260853678922e03', 'service', 'INTERNAL_FLAG:CF{BL1ND_B00L_TRUTH}');
      insertUser.run(5, 'guest', '084e0343a0486ff05530df6c705c8bb4', 'viewer', 'Welcome to Northstar Portal demo account');

      const insertProd = db.prepare(
        'INSERT INTO sandbox_products (id, sku, name, category, price_cents) VALUES (?, ?, ?, ?, ?)'
      );
      insertProd.run(1, 'NS-101', 'Edge Gateway Sensor', 'Hardware', 45000);
      insertProd.run(2, 'NS-204', 'Log Collector License', 'Software', 12000);
      insertProd.run(3, 'NS-309', 'Hardware Security Token', 'Hardware', 6500);
      insertProd.run(4, 'NS-412', 'Telemetry Relay Node', 'Cloud', 28000);

      const insertOrder = db.prepare(
        'INSERT INTO sandbox_orders (id, user_id, product_sku, status) VALUES (?, ?, ?, ?)'
      );
      insertOrder.run(1, 2, 'NS-101', 'shipped');
      insertOrder.run(2, 3, 'NS-204', 'active');
      insertOrder.run(3, 5, 'NS-309', 'pending');
    }
  } finally {
    db.close();
  }
}

export function runIsolatedSqliQuery(
  sql: string,
  dbPath: string = DEFAULT_SQLI_DB_PATH,
  timeoutMs = 500,
  maxRows = 100
): Promise<SqliResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(WORKER_PATH, {
      workerData: { dbPath, sql, maxRows, timeoutMs },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.unref();
      worker.terminate().catch(() => {});
      resolve({
        ok: false,
        error: `Query terminated after ${timeoutMs}ms timeout (sandbox CPU guard).`,
        columns: [],
        rows: [],
        elapsedMs: Date.now() - started,
      });
    }, timeoutMs);

    worker.once('message', (msg: Omit<SqliResult, 'elapsedMs'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      resolve({ ...msg, elapsedMs: Date.now() - started });
    });

    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      resolve({
        ok: false,
        error: err.message,
        columns: [],
        rows: [],
        elapsedMs: Date.now() - started,
      });
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        error: code === 0 ? 'Worker exited without result.' : `Worker stopped (code ${code}).`,
        columns: [],
        rows: [],
        elapsedMs: Date.now() - started,
      });
    });
  });
}

export function runLoginFormSimulation(
  username: string,
  password: string,
  dbPath: string = DEFAULT_SQLI_DB_PATH
): Promise<SqliResult & { executedSql: string; bypassedAuth: boolean }> {
  const unsafeSql = `SELECT id, username, role, secret_note FROM sandbox_vuln_app_users WHERE username = '${username}' AND password_hash = '${password}'`;
  return runIsolatedSqliQuery(unsafeSql, dbPath, 500, 50).then((res) => ({
    ...res,
    executedSql: unsafeSql,
    bypassedAuth: res.ok && res.rows.length > 0 && res.rows.some((r) => r.role === 'administrator'),
  }));
}
