export interface ReplayedPacket {
  id: number;
  src_ip: string;
  dst_ip: string;
  dst_port: number;
  protocol: string;
  flags: string;
  stage_source: number;
  is_attack: number;
  payload: string;
  label: string;
}

export interface RuleEvalResult {
  valid: boolean;
  error?: string;
  engine: 'suricata' | 'snort';
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  matchedIds: number[];
  falsePositiveLabels: string[];
  missedAttackLabels: string[];
  passed: boolean;
}

export function evaluateIdsRule(
  ruleText: string,
  packets: ReplayedPacket[],
  engine: 'suricata' | 'snort' = 'suricata'
): RuleEvalResult {
  const trimmed = ruleText.trim();
  const re = /^(alert|drop|reject|pass)\s+(tcp|udp|http|icmp|ip|any)\s+\S+\s+\S+\s*->\s*\S+\s+(\S+)\s*\((.+)\)\s*$/i;
  const match = trimmed.match(re);
  if (!match) {
    return {
      valid: false,
      error: 'Invalid rule syntax. Expected: alert <proto> <src> <sport> -> <dst> <dport> (msg:"..."; content:"..."; sid:1000001;)',
      engine,
      tp: 0,
      fp: 0,
      fn: 0,
      tn: 0,
      matchedIds: [],
      falsePositiveLabels: [],
      missedAttackLabels: [],
      passed: false,
    };
  }

  const ruleProto = match[2].toLowerCase();
  const ruleDstPort = match[3].toLowerCase();
  const optionsRaw = match[4];

  // Extract content clauses
  const contents: string[] = [];
  const contentRe = /content\s*:\s*"([^"]+)"/gi;
  let cm: RegExpExecArray | null;
  while ((cm = contentRe.exec(optionsRaw)) !== null) {
    contents.push(cm[1]);
  }

  // Extract optional flags clause (e.g. flags:S;)
  const flagsMatch = optionsRaw.match(/flags\s*:\s*([A-Za-z]+)/i);
  const reqFlags = flagsMatch ? flagsMatch[1].toUpperCase() : null;

  // Optional nocase flag
  const nocase = /\bnocase\b/i.test(optionsRaw);

  if (contents.length === 0 && !reqFlags && ruleDstPort === 'any') {
    return {
      valid: false,
      error: 'Rule is too broad: add a content:"..." pattern, flags:S, or a specific destination port.',
      engine,
      tp: 0,
      fp: 0,
      fn: 0,
      tn: 0,
      matchedIds: [],
      falsePositiveLabels: [],
      missedAttackLabels: [],
      passed: false,
    };
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const matchedIds: number[] = [];
  const falsePositiveLabels: string[] = [];
  const missedAttackLabels: string[] = [];

  for (const pkt of packets) {
    const protoOk =
      ruleProto === 'any' ||
      ruleProto === 'ip' ||
      pkt.protocol.toLowerCase() === ruleProto ||
      (ruleProto === 'http' && pkt.protocol.toLowerCase() === 'http');

    const portOk =
      ruleDstPort === 'any' ||
      ruleDstPort.split(',').map((s) => s.trim()).includes(String(pkt.dst_port));

    const flagsOk = !reqFlags || pkt.flags.toUpperCase().includes(reqFlags);

    const payloadHay = nocase ? pkt.payload.toLowerCase() : pkt.payload;
    const contentOk = contents.every((needle) =>
      payloadHay.includes(nocase ? needle.toLowerCase() : needle)
    );

    const hit = protoOk && portOk && flagsOk && contentOk;
    if (hit) matchedIds.push(pkt.id);

    if (hit && pkt.is_attack) tp++;
    else if (hit && !pkt.is_attack) {
      fp++;
      falsePositiveLabels.push(pkt.label);
    } else if (!hit && pkt.is_attack) {
      fn++;
      missedAttackLabels.push(pkt.label);
    } else {
      tn++;
    }
  }

  const passed = tp >= 2 && fp === 0;
  return {
    valid: true,
    engine,
    tp,
    fp,
    fn,
    tn,
    matchedIds,
    falsePositiveLabels,
    missedAttackLabels,
    passed,
  };
}

export function evaluateYaraRule(
  ruleText: string,
  samples: Array<{ id: number; sample_name: string; strings_json: string; macro_text: string; verdict: string }>
): { valid: boolean; error?: string; matchedSamples: string[]; falsePositives: string[]; passed: boolean } {
  const stringMatches: string[] = [];
  const re = /\$[a-zA-Z0-9_]+\s*=\s*"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ruleText)) !== null) {
    stringMatches.push(m[1].toLowerCase());
  }
  if (!/rule\s+[a-zA-Z0-9_]+/i.test(ruleText) || stringMatches.length === 0) {
    return {
      valid: false,
      error: 'Expected YARA syntax: rule Name { strings: $a = "indicator" condition: $a }',
      matchedSamples: [],
      falsePositives: [],
      passed: false,
    };
  }
  const requireAll = /condition\s*:\s*all\s+of\s+them/i.test(ruleText);
  const matchedSamples: string[] = [];
  const falsePositives: string[] = [];

  for (const s of samples) {
    const hay = `${s.strings_json} ${s.macro_text}`.toLowerCase();
    const hit = requireAll
      ? stringMatches.every((tok) => hay.includes(tok))
      : stringMatches.some((tok) => hay.includes(tok));
    if (hit) {
      matchedSamples.push(s.sample_name);
      if (s.verdict === 'benign') falsePositives.push(s.sample_name);
    }
  }
  const maliciousMatches = matchedSamples.filter((name) => !falsePositives.includes(name));
  return {
    valid: true,
    matchedSamples,
    falsePositives,
    passed: maliciousMatches.length > 0 && falsePositives.length === 0,
  };
}

export interface ServerLogRow {
  id: number;
  node_id: number | null;
  source_ip: string;
  log_source: string;
  severity: string;
  event_text: string;
  mitre_ttp: string | null;
  created_at: string;
}

export function queryLogsKql(logs: ServerLogRow[], query: string): {
  rows: ServerLogRow[];
  summary?: Array<{ key: string; count: number }>;
  error?: string;
} {
  const parts = query.split('|').map((p) => p.trim()).filter(Boolean);
  let filtered = [...logs];
  let summary: Array<{ key: string; count: number }> | undefined;

  for (const part of parts) {
    if (/^securityevent$/i.test(part) || /^logs$/i.test(part)) continue;
    if (/^where\s+/i.test(part)) {
      const cond = part.replace(/^where\s+/i, '').trim();
      const clauses = cond.split(/\s+and\s+/i);
      for (const clause of clauses) {
        const m = clause.match(/^([a-zA-Z_]+)\s*(==|!=|contains)\s*"?([^"]+)"?$/i);
        if (!m) {
          return { rows: [], error: `Unsupported KQL where clause: "${clause}". Try: severity == "HIGH" or mitre_ttp == "T1046"` };
        }
        const field = m[1].toLowerCase();
        const op = m[2].toLowerCase();
        const val = m[3].trim().toLowerCase();
        filtered = filtered.filter((row) => {
          const map: Record<string, string> = {
            severity: row.severity,
            source_ip: row.source_ip,
            log_source: row.log_source,
            event_text: row.event_text,
            mitre_ttp: row.mitre_ttp || '',
            created_at: row.created_at,
          };
          const actual = (map[field] ?? '').toLowerCase();
          if (op === '==') return actual === val;
          if (op === '!=') return actual !== val;
          return actual.includes(val);
        });
      }
    } else if (/^summarize\s+count\(\)\s+by\s+([a-zA-Z_]+)$/i.test(part)) {
      const field = part.match(/by\s+([a-zA-Z_]+)$/i)![1].toLowerCase();
      const counts = new Map<string, number>();
      for (const row of filtered) {
        const map: Record<string, string> = {
          severity: row.severity,
          source_ip: row.source_ip,
          log_source: row.log_source,
          mitre_ttp: row.mitre_ttp || 'NONE',
        };
        const key = map[field] ?? 'unknown';
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      summary = Array.from(counts.entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count);
    } else {
      return { rows: [], error: `Unsupported KQL operator: "${part}".` };
    }
  }
  return { rows: filtered, summary };
}

export function queryLogsSpl(logs: ServerLogRow[], query: string): {
  rows: ServerLogRow[];
  summary?: Array<{ key: string; count: number }>;
  error?: string;
} {
  const parts = query.split('|').map((p) => p.trim()).filter(Boolean);
  let filtered = [...logs];
  let summary: Array<{ key: string; count: number }> | undefined;

  if (parts.length > 0 && !/^stats\s+/i.test(parts[0])) {
    const terms = parts[0].split(/\s+/);
    for (const term of terms) {
      if (term.startsWith('index=')) continue;
      const kv = term.match(/^([a-zA-Z_]+)="?([^"]+)"?$/);
      if (kv) {
        const k = kv[1].toLowerCase();
        const v = kv[2].toLowerCase();
        filtered = filtered.filter((r) => {
          const map: Record<string, string> = {
            severity: r.severity,
            source_ip: r.source_ip,
            log_source: r.log_source,
            mitre_ttp: r.mitre_ttp || '',
            event_text: r.event_text,
          };
          return (map[k] ?? '').toLowerCase().includes(v);
        });
      } else {
        const needle = term.replace(/"/g, '').toLowerCase();
        filtered = filtered.filter((r) =>
          `${r.event_text} ${r.source_ip} ${r.mitre_ttp || ''} ${r.severity}`.toLowerCase().includes(needle)
        );
      }
    }
    parts.shift();
  }

  for (const part of parts) {
    const statsMatch = part.match(/^stats\s+count\s+by\s+([a-zA-Z_]+)$/i);
    if (statsMatch) {
      const field = statsMatch[1].toLowerCase();
      const counts = new Map<string, number>();
      for (const r of filtered) {
        const map: Record<string, string> = {
          severity: r.severity,
          source_ip: r.source_ip,
          log_source: r.log_source,
          mitre_ttp: r.mitre_ttp || 'NONE',
        };
        const k = map[field] ?? 'unknown';
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      summary = Array.from(counts.entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count);
    }
  }
  return { rows: filtered, summary };
}

export function validateParameterizedFix(code: string): { ok: boolean; feedback: string } {
  const clean = code.trim();
  if (!clean) return { ok: false, feedback: 'Paste a parameterized SQL query example.' };
  const hasPlaceholder = /\?|\$[0-9]+|:[a-zA-Z_]+/.test(clean);
  const hasConcat = /\+\s*[a-zA-Z_]|\$\{/.test(clean);
  const isSelect = /\bselect\b/i.test(clean);
  if (!isSelect) return { ok: false, feedback: 'Include a SELECT statement.' };
  if (hasConcat) return { ok: false, feedback: 'Detected string concatenation/template interpolation. Bind user values as parameters instead.' };
  if (!hasPlaceholder) return { ok: false, feedback: 'Use a placeholder (?, $1, or :username) for untrusted values.' };
  return { ok: true, feedback: 'Parameterized query verified: user input is bound separately from SQL structure.' };
}

export function validatePasswordHashChoice(choice: string): { ok: boolean; feedback: string } {
  const lower = choice.trim().toLowerCase();
  if (lower.includes('argon2') || lower.includes('bcrypt') || lower.includes('scrypt')) {
    return { ok: true, feedback: `Strong choice (${choice.trim()}): salted, slow, memory/CPU-hard password hashing resists brute force.` };
  }
  return { ok: false, feedback: 'Weak choice. Fast digests like MD5/SHA-256 can be cracked at billions/sec. Choose Argon2id, bcrypt, or scrypt.' };
}

export function validateLfiDefense(code: string): { ok: boolean; feedback: string } {
  const lower = code.toLowerCase();
  const hasCanon = lower.includes('resolve') || lower.includes('realpath') || lower.includes('normalize') || lower.includes('canonical');
  const hasBoundary = lower.includes('startswith') || lower.includes('allowlist') || lower.includes('includes(') || lower.includes('allowed');
  if (hasCanon && hasBoundary) {
    return { ok: true, feedback: 'LFI fix verified: canonicalizes the resolved path and verifies it against a base boundary/allowlist.' };
  }
  return { ok: false, feedback: 'Include BOTH path canonicalization (path.resolve / realpath) AND an allowlist/startsWith boundary check.' };
}

export function decodeJwtInsecure(token: string): {
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  issues: string[];
} {
  const parts = token.trim().split('.');
  if (parts.length < 2) return { issues: ['Not a valid JWT structure (expected header.payload.signature).'] };
  const decodePart = (b64u: string) => {
    const padded = b64u.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64u.length / 4) * 4, '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
  };
  try {
    const header = decodePart(parts[0]);
    const payload = decodePart(parts[1]);
    const issues: string[] = [];
    const alg = String(header.alg ?? '').toLowerCase();
    if (!alg || alg === 'none') issues.push('CRITICAL: JWT uses alg: "none" — unsigned tokens can be forged!');
    if (parts.length < 3 || !parts[2]) issues.push('CRITICAL: Missing JWT signature segment.');
    if (alg === 'hs256') issues.push('WARN: HS256 symmetric signing requires a high-entropy secret (weak secrets like "secret" are crackable).');
    if (String(payload.role ?? '').toLowerCase() === 'admin' && alg === 'none') {
      issues.push('EXPLOIT CONFIRMED: Unsigned admin token forged!');
    }
    if (!payload.exp) issues.push('WARN: Token has no exp (expiration) claim.');
    return { header, payload, issues };
  } catch {
    return { issues: ['Failed to decode Base64URL JSON segments.'] };
  }
}
