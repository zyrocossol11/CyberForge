import type { AppState, CommandApiResponse } from './types';

async function parseJsonResponse<T>(res: Response, fallbackMessage: string): Promise<T> {
  const raw = await res.text();
  let data: Record<string, unknown> | null = null;
  if (raw) {
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const serverError = data && typeof data.error === 'string' ? data.error : null;
    throw new Error(serverError || `${fallbackMessage} (${res.status})`);
  }
  if (data === null) {
    throw new Error('Server returned an unexpected non-JSON response.');
  }
  return data as T;
}

async function postJson<T>(url: string, body: unknown = {}): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJsonResponse<T>(res, 'Request failed');
}

export async function fetchState(): Promise<AppState> {
  const res = await fetch('/api/state');
  return parseJsonResponse<AppState>(res, 'Failed to load CyberForge state');
}

export async function runCommand(command: string): Promise<CommandApiResponse> {
  return postJson<CommandApiResponse>('/api/command', { command });
}

export async function fetchAutocomplete(prefix: string): Promise<string[]> {
  const res = await postJson<{ suggestions: string[] }>('/api/autocomplete', { prefix });
  return res.suggestions;
}

export async function revealHint(missionId: number): Promise<AppState> {
  const res = await postJson<{ state: AppState }>('/api/hint', { missionId });
  return res.state;
}

export async function toggleSandbox(enabled: boolean): Promise<AppState> {
  const res = await postJson<{ state: AppState }>('/api/sandbox/toggle', { enabled });
  return res.state;
}

export async function createProceduralWorld(): Promise<{
  generated: { world: { company_name: string; summary: string; email_clue: string }; source: string; addedIps: string[] };
  state: AppState;
}> {
  return postJson('/api/sandbox/new');
}

export async function upgradeStat(target: 'cpu' | 'ram'): Promise<AppState> {
  const res = await postJson<{ state: AppState }>('/api/upgrade', { target });
  return res.state;
}

export async function resetProgress(): Promise<AppState> {
  const res = await postJson<{ state: AppState }>('/api/reset');
  return res.state;
}

export async function dismissTutorial(): Promise<AppState> {
  const res = await postJson<{ state: AppState }>('/api/tutorial/dismiss');
  return res.state;
}

export async function runSqliQuery(sql: string) {
  return postJson<{
    result: { ok: boolean; error?: string; columns: string[]; rows: Record<string, unknown>[]; truncated?: boolean; elapsedMs: number };
    state: AppState;
  }>('/api/sqli/query', { sql });
}

export async function runSqliLogin(username: string, password: string) {
  return postJson<{
    result: {
      ok: boolean;
      error?: string;
      rows: Record<string, unknown>[];
      executedSql: string;
      bypassedAuth: boolean;
      elapsedMs: number;
    };
    state: AppState;
  }>('/api/sqli/login', { username, password });
}

export async function submitSqliFix(code: string) {
  return postJson<{ verdict: { ok: boolean; feedback: string }; state: AppState }>('/api/sqli/submit-fix', { code });
}

export async function recordXssTest(payload: string) {
  return postJson<{ triggered: boolean; state: AppState }>('/api/xss/test', { payload });
}

export async function testIdsRule(rule: string, engine: 'suricata' | 'snort') {
  return postJson<{
    evaluation: {
      valid: boolean;
      error?: string;
      tp: number;
      fp: number;
      fn: number;
      tn: number;
      falsePositiveLabels: string[];
      missedAttackLabels: string[];
      passed: boolean;
    };
    state: AppState;
  }>('/api/rules/test', { rule, engine });
}

export async function containSample(sampleId: number) {
  return postJson<{ state: AppState }>('/api/malware/contain', { sampleId });
}

export async function remediateCloudAsset(name: string) {
  return postJson<{ state: AppState }>('/api/cloud/remediate', { name });
}
