import os from 'node:os';
import path from 'node:path';

export function resolveDataDir(): string {
  if (process.env.CYBERFORGE_DATA_DIR?.trim()) {
    return path.resolve(process.env.CYBERFORGE_DATA_DIR.trim());
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'cyberforge');
  }
  return path.resolve(process.cwd(), 'data');
}

export const DEFAULT_MAIN_DB_PATH = path.join(resolveDataDir(), 'cyberforge.sqlite');
export const DEFAULT_SQLI_DB_PATH = path.join(resolveDataDir(), 'sqli_sandbox.sqlite');
