import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';

const FORBIDDEN_KEYWORDS = [
  'attach',
  'detach',
  'pragma',
  'vacuum',
  'load_extension',
  'sqlite_master',
  'sqlite_temp_master',
  'sqlite_schema',
];

function stripSqlCommentsAndStrings(sql) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        while (i < sql.length && sql[i] !== '\n') i++;
        out += ' ';
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
        i += 2;
        out += ' ';
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        out += "''";
        i++;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        out += ' ';
        i++;
        continue;
      }
      out += ch;
    } else if (inSingle) {
      if (ch === "'" && next === "'") {
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
    } else if (inDouble) {
      if (ch === '"') inDouble = false;
    }
    i++;
  }
  return out;
}

function validateReadOnlySql(rawSql) {
  if (typeof rawSql !== 'string' || rawSql.trim().length === 0) {
    return 'Empty SQL statement.';
  }
  if (rawSql.length > 2000) {
    return 'Query exceeds maximum length (2000 characters).';
  }
  const stripped = stripSqlCommentsAndStrings(rawSql).trim();
  const withoutTrailingSemi = stripped.replace(/;+\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    return 'Only a single SQL statement is allowed per request.';
  }
  const lower = withoutTrailingSemi.toLowerCase();
  for (const kw of FORBIDDEN_KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, 'i');
    if (re.test(lower)) {
      return `Forbidden keyword/table in sandbox: ${kw.toUpperCase()}`;
    }
  }
  if (/\brecursive\b/i.test(lower)) {
    return 'Query timeout guard: recursive CTEs are blocked inside the sandbox to prevent CPU exhaustion.';
  }
  if (/^\s*(insert|update|delete|drop|alter|create|replace|begin|commit|rollback)\b/i.test(lower)) {
    return 'SQLi sandbox is physically read-only. Only SELECT queries are permitted.';
  }
  return null;
}

try {
  const { dbPath, sql, maxRows = 100, timeoutMs = 450 } = workerData;
  const err = validateReadOnlySql(sql);
  if (err) {
    parentPort.postMessage({ ok: false, error: err, columns: [], rows: [], truncated: false });
    process.exit(0);
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  const deadline = Date.now() + timeoutMs;
  try {
    const cleaned = sql.trim().replace(/;+\s*$/, '');
    const stmt = db.prepare(cleaned);
    const rows = [];
    let truncated = false;
    let totalSeen = 0;

    for (const row of stmt.iterate()) {
      totalSeen++;
      if (Date.now() > deadline) {
        parentPort.postMessage({
          ok: false,
          error: `Query stopped after ${timeoutMs}ms timeout (sandbox CPU guard).`,
          columns: [],
          rows: [],
          truncated: false,
        });
        process.exit(0);
      }
      if (rows.length < maxRows) {
        rows.push(row);
      } else {
        truncated = true;
        break;
      }
    }

    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    const safeRows = rows.map((row) => {
      const copy = {};
      for (const key of columns) {
        const val = row[key];
        if (typeof val === 'string' && val.length > 500) {
          copy[key] = `${val.slice(0, 500)}…`;
        } else {
          copy[key] = val;
        }
      }
      return copy;
    });
    parentPort.postMessage({
      ok: true,
      columns,
      rows: safeRows,
      rowCount: totalSeen,
      truncated,
    });
  } finally {
    db.close();
  }
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : 'SQL execution failed.',
    columns: [],
    rows: [],
    truncated: false,
  });
}
