import type { DatabaseSync } from 'node:sqlite';
import {
  buildEcbVsCbcDemo,
  caesarTransform,
  computeMd5,
  computeSha256,
  crackHash,
  decodeBase64,
  decodeHex,
  encodeBase64,
  encodeHex,
  xorDecodeHex,
  xorHex,
} from './crypto.ts';
import {
  decodeJwtInsecure,
  evaluateIdsRule,
  evaluateYaraRule,
  queryLogsKql,
  queryLogsSpl,
  validateLfiDefense,
  validateParameterizedFix,
  validatePasswordHashChoice,
  type ReplayedPacket,
  type ServerLogRow,
} from './evaluators.ts';
import { getAllToolNames, getManual } from './manuals.ts';
import { DEFAULT_SQLI_DB_PATH, runIsolatedSqliQuery, runLoginFormSimulation } from '../sqliDb.ts';
import {
  FLAG_STAGE1,
  FLAG_STAGE2,
  FLAG_STAGE6_LFI,
  FLAG_STAGE7_SHELL,
  FLAG_STAGE8_ROOT,
  FLAG_STAGE9_CLOUD,
  HASH_STAGE3_MD5,
  HASH_STAGE3_RULE,
} from '../seedData.ts';
import type { AsciiBar, CommandResponse, PlayerState, TerminalLine } from './types.ts';

function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        cur += input[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function splitPipeline(input: string): string[] {
  const segments: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length) {
        cur += ch + input[++i];
        continue;
      }
      if (ch === quote) quote = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '|') {
      segments.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function resolveVPath(cwd: string, target: string): string {
  if (!target || target === '~') return '/home/operator';
  let combined = target;
  if (target.startsWith('~/')) combined = `/home/operator/${target.slice(2)}`;
  else if (!target.startsWith('/')) combined = `${cwd === '/' ? '' : cwd}/${target}`;
  const parts = combined.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return '/' + stack.join('/');
}

function formatOctalToRwx(octal: string): string {
  const clean = octal.slice(-3);
  const map = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
  const suid = octal.length === 4 && octal[0] === '4';
  const chars = clean.split('').map((d) => map[Number(d)] ?? '---');
  if (suid) chars[0] = chars[0].slice(0, 2) + 's';
  return '-' + chars.join('');
}

export function getPlayerState(db: DatabaseSync): PlayerState {
  return db.prepare('SELECT * FROM player_state WHERE id = 1').get() as unknown as PlayerState;
}

export function setFlag(db: DatabaseSync, key: string): void {
  db.prepare('INSERT OR IGNORE INTO session_flags (flag_key) VALUES (?)').run(key);
}

export function hasFlag(db: DatabaseSync, key: string): boolean {
  const row = db.prepare('SELECT 1 FROM session_flags WHERE flag_key = ?').get(key);
  return Boolean(row);
}

export function recordProgressAndCheck(
  db: DatabaseSync,
  flagKey: string
): {
  completedMissions: Array<{ title: string; xp: number; credits: number; stageAdvanced?: boolean }>;
  completedBonuses: Array<{ tool: string; title: string; xp: number; credits: number }>;
} {
  setFlag(db, flagKey);
  const state = getPlayerState(db);
  const completedMissions: Array<{ title: string; xp: number; credits: number; stageAdvanced?: boolean }> = [];
  const completedBonuses: Array<{ tool: string; title: string; xp: number; credits: number }> = [];

  // Check matching bonus drill
  const bonus = db
    .prepare('SELECT * FROM bonus_drills WHERE check_target = ? AND completed = 0')
    .get(flagKey) as { id: number; tool_name: string; title: string; xp_reward: number; credit_reward: number } | undefined;
  if (bonus) {
    db.prepare('UPDATE bonus_drills SET completed = 1 WHERE id = ?').run(bonus.id);
    db.prepare('UPDATE player_state SET xp = xp + ?, credits = credits + ? WHERE id = 1').run(
      bonus.xp_reward,
      bonus.credit_reward
    );
    completedBonuses.push({
      tool: bonus.tool_name,
      title: bonus.title,
      xp: bonus.xp_reward,
      credits: bonus.credit_reward,
    });
  }

  // Check matching stage missions (in order; unlock next step in stage or advance stage)
  const missions = db
    .prepare(`
      SELECT sm.*, mp.status
      FROM stage_missions sm
      JOIN mission_progress mp ON mp.mission_id = sm.id
      WHERE sm.check_target = ? AND mp.status != 'completed'
      ORDER BY sm.stage_number, sm.step_order
    `)
    .all(flagKey) as Array<{
    id: number;
    stage_number: number;
    step_order: number;
    title: string;
    xp_reward: number;
    credit_reward: number;
    status: string;
  }>;

  for (const m of missions) {
    // Allow completing active mission OR any stage when sandbox mode is on
    if (m.status !== 'active' && !state.sandbox_mode) continue;
    // Also permit completing an earlier/current stage mission out of order if player already passed it legitimately
    db.prepare(
      "UPDATE mission_progress SET status = 'completed', attempts = attempts + 1, completed_at = datetime('now') WHERE mission_id = ?"
    ).run(m.id);

    const awardXp = state.sandbox_mode && m.stage_number > state.current_stage ? 0 : m.xp_reward;
    const awardCredits = state.sandbox_mode && m.stage_number > state.current_stage ? 0 : m.credit_reward;
    db.prepare('UPDATE player_state SET xp = xp + ?, credits = credits + ? WHERE id = 1').run(awardXp, awardCredits);

    // Unlock next step in the same stage
    const nextStep = db
      .prepare('SELECT id FROM stage_missions WHERE stage_number = ? AND step_order = ?')
      .get(m.stage_number, m.step_order + 1) as { id: number } | undefined;
    let stageAdvanced = false;
    if (nextStep) {
      db.prepare("UPDATE mission_progress SET status = 'active' WHERE mission_id = ? AND status = 'locked'").run(
        nextStep.id
      );
    } else if (!state.sandbox_mode || m.stage_number === state.current_stage) {
      // Check if all 5 steps in this stage are completed
      const rem = (
        db
          .prepare(`
            SELECT COUNT(*) AS cnt
            FROM stage_missions sm
            JOIN mission_progress mp ON mp.mission_id = sm.id
            WHERE sm.stage_number = ? AND mp.status != 'completed'
          `)
          .get(m.stage_number) as { cnt: number }
      ).cnt;
      if (rem === 0 && m.stage_number < 12) {
        const nextStage = m.stage_number + 1;
        if (nextStage > state.current_stage) {
          db.prepare('UPDATE player_state SET current_stage = ? WHERE id = 1').run(nextStage);
          stageAdvanced = true;
        }
        const firstNext = db
          .prepare('SELECT id FROM stage_missions WHERE stage_number = ? AND step_order = 1')
          .get(nextStage) as { id: number } | undefined;
        if (firstNext) {
          db.prepare("UPDATE mission_progress SET status = 'active' WHERE mission_id = ? AND status = 'locked'").run(
            firstNext.id
          );
        }
      }
    }

    completedMissions.push({
      title: m.title,
      xp: awardXp,
      credits: awardCredits,
      stageAdvanced,
    });
  }

  return { completedMissions, completedBonuses };
}

export function adjustTrace(
  db: DatabaseSync,
  delta: number
): { newTrace: number; crossed75: boolean; hit100: boolean } {
  const before = getPlayerState(db);
  const raw = Math.max(0, Math.min(100, before.trace_level + delta));
  let hit100 = false;
  let newTrace = raw;
  let lastCrossed = before.last_alert_crossed;
  let crossed75 = false;

  if (raw >= 100) {
    hit100 = true;
    newTrace = 50;
    lastCrossed = 0;
    // Restart attempts counter on current active mission (XP is preserved!)
    const active = db
      .prepare("SELECT mission_id FROM mission_progress WHERE status = 'active' LIMIT 1")
      .get() as { mission_id: number } | undefined;
    if (active) {
      db.prepare('UPDATE mission_progress SET attempts = 0 WHERE mission_id = ?').run(active.mission_id);
    }
  } else if (raw > 75 && !lastCrossed) {
    crossed75 = true;
    lastCrossed = 1;
  } else if (raw <= 75) {
    lastCrossed = 0;
  }

  db.prepare('UPDATE player_state SET trace_level = ?, last_alert_crossed = ? WHERE id = 1').run(
    newTrace,
    lastCrossed
  );
  return { newTrace, crossed75, hit100 };
}

export function getAutocompleteSuggestions(db: DatabaseSync, prefix: string): string[] {
  const trimmed = prefix.trimStart();
  const parts = trimmed.split(/\s+/);
  const baseCommands = [
    ...getAllToolNames(),
    'help',
    'stages',
    'tutorial',
    'clear',
    'status',
    'pwd',
    'whoami',
    'id',
    'uname',
    'env',
    'echo',
    'history',
    'head',
    'tail',
    'submit',
    'cheatsheet',
  ];
  const uniqueCmds = Array.from(new Set(baseCommands)).sort();
  if (parts.length <= 1) {
    const p = (parts[0] ?? '').toLowerCase();
    return uniqueCmds.filter((c) => c.startsWith(p)).slice(0, 12);
  }
  const cmd = parts[0].toLowerCase();
  const last = parts[parts.length - 1] ?? '';
  if (cmd === 'man' || cmd === 'cheatsheet') {
    return getAllToolNames().filter((t) => t.startsWith(last.toLowerCase())).slice(0, 12);
  }
  if (['nmap', 'nbtscan', 'enum4linux', 'nikto-sim', 'nessus-sim', 'curl'].includes(cmd)) {
    const nodes = db.prepare('SELECT ip_address FROM nodes').all() as Array<{ ip_address: string }>;
    return nodes.map((n) => n.ip_address).filter((ip) => ip.startsWith(last));
  }
  const files = db.prepare('SELECT file_path FROM virtual_files').all() as Array<{ file_path: string }>;
  const relCandidates = files.map((f) => f.file_path.replace('/home/operator/', ''));
  return Array.from(new Set([...relCandidates, ...files.map((f) => f.file_path)]))
    .filter((p) => p.startsWith(last))
    .slice(0, 10);
}

export interface ExecuteOptions {
  sqliDbPath?: string;
}

export interface EngineExecutionResult extends CommandResponse {
  traceCrossed75: boolean;
  traceHit100: boolean;
}

function unknownFlagError(tool: string, flag: string): TerminalLine[] {
  return [
    { text: `${tool}: unsupported option '${flag}'`, tone: 'err' },
    { text: `Run \`man ${tool}\` to see supported simulator flags.`, tone: 'dim' },
  ];
}

export async function executeCommand(
  db: DatabaseSync,
  rawInput: string,
  options: ExecuteOptions = {}
): Promise<EngineExecutionResult> {
  const input = rawInput.trim();
  const lines: TerminalLine[] = [];
  const bars: AsciiBar[] = [];
  const completedMissions: CommandResponse['completedMissions'] = [];
  const completedBonuses: CommandResponse['completedBonuses'] = [];
  let manPage: CommandResponse['manPage'] = null;
  let openInspectorTab: CommandResponse['openInspectorTab'] = null;
  let shouldClear = false;
  let traceDelta = 0;

  const collect = (flagKey: string) => {
    const res = recordProgressAndCheck(db, flagKey);
    completedMissions.push(...res.completedMissions);
    completedBonuses.push(...res.completedBonuses);
  };

  if (!input) {
    return { lines, completedMissions, completedBonuses, stateChanged: false, traceCrossed75: false, traceHit100: false };
  }

  // Explicitly neutralize shell injection attempts and explain safety
  if (input.includes('$(') || input.includes('`')) {
    lines.push({ text: 'Blocked shell substitution syntax ($(...) or backticks). CyberForge uses a pure-JS virtual parser — host execution is disabled.', tone: 'warn' });
    return { lines, completedMissions, completedBonuses, stateChanged: false, traceCrossed75: false, traceHit100: false };
  }

  const state = getPlayerState(db);
  const sqliDbPath = options.sqliDbPath ?? DEFAULT_SQLI_DB_PATH;
  const pipeSegments = splitPipeline(input);
  let pipedText: string | null = null;
  let isPipeCommand = pipeSegments.length > 1;

  for (let segIdx = 0; segIdx < pipeSegments.length; segIdx++) {
    const seg = pipeSegments[segIdx];
    const tokens = tokenize(seg);
    if (tokens.length === 0) continue;
    const cmd = tokens[0].toLowerCase();
    const args = tokens.slice(1);
    const out: TerminalLine[] = [];
    const isLast = segIdx === pipeSegments.length - 1;

    switch (cmd) {
      case 'clear': {
        shouldClear = true;
        break;
      }
      case 'help': {
        out.push({ text: 'CyberForge: Zero-to-Root — Simulated Command Reference', tone: 'accent' });
        out.push({ text: 'Core       : help, stages, tutorial, status, clear, man <tool>, cheatsheet <tool>, mentor <q>', tone: 'default' });
        out.push({ text: 'Progression: upgrade cpu|ram, sandbox on|off|new, patch <target>, firewall deny ..., submit ...', tone: 'default' });
        out.push({ text: 'Stage 1    : pwd, whoami, ls, cd, cat, head, tail, grep, find, chmod, ss, ps, ssh', tone: 'default' });
        out.push({ text: 'Stage 2    : nmap, nbtscan, whois, dig, enum4linux, nessus-sim', tone: 'default' });
        out.push({ text: 'Stage 3    : crypto, hashcat-sim, john, aircrack-sim', tone: 'default' });
        out.push({ text: 'Wireless   : airmon-ng, airodump-ng, aireplay-ng, aircrack-ng, wifite, reaver, kismet, bettercap, ettercap, responder, netexec, impacket-sim, masscan, theharvester', tone: 'dim' });
        out.push({ text: 'Stage 4–6  : curl, burp-sim, zap-sim, hydra-sim, sqli-console, sqlmap-sim, ffuf-sim, lfi-probe, gobuster-sim, nikto-sim', tone: 'default' });
        out.push({ text: 'Stage 7–9  : msfconsole-sim, nc, linpeas-sim, sudo, bloodhound-sim, aws-sim, prowler-sim, trivy-sim', tone: 'default' });
        out.push({ text: 'Stage 10–12: tcpdump-sim, suricata, wireshark-sim, zeek-sim, snort-sim, siem, mitre, splunk-sim, triage, virustotal-sim, oledump-sim, yara-sim, volatility-sim, ghidra-sim, autopsy-sim', tone: 'default' });
        out.push({ text: 'Stealth    : clearlogs [node_ip]', tone: 'dim' });
        break;
      }
      case 'tutorial': {
        db.prepare('UPDATE player_state SET tutorial_seen = 1 WHERE id = 1').run();
        out.push({ text: 'Quick Start Tutorial (3 Steps)', tone: 'accent' });
        out.push({ text: '1. Read your active mission in the right HUD -> Missions tab. Each stage has 5 steps.', tone: 'default' });
        out.push({ text: '2. Use `ls -la`, `cat .hidden_note`, `man <tool>`, Tab autocomplete, and ↑/↓ history.', tone: 'default' });
        out.push({ text: '3. Stuck? Ask `mentor <question>` or reveal tiered hints in the Missions tab.', tone: 'default' });
        out.push({ text: 'All targets live safely inside fictional 10.13.37.0/24. No real commands run.', tone: 'info' });
        break;
      }
      case 'stages': {
        const stages = db.prepare('SELECT * FROM stages ORDER BY stage_number').all() as Array<{
          stage_number: number; title: string; tool_name: string; category: string;
        }>;
        out.push({ text: 'CyberForge 12-Stage Curriculum', tone: 'accent' });
        for (const s of stages) {
          const done = (
            db.prepare(`SELECT COUNT(*) AS cnt FROM stage_missions sm JOIN mission_progress mp ON mp.mission_id = sm.id WHERE sm.stage_number = ? AND mp.status = 'completed'`).get(s.stage_number) as { cnt: number }
          ).cnt;
          const marker = done === 5 ? '[DONE]' : s.stage_number <= state.current_stage || state.sandbox_mode ? '[OPEN]' : '[LOCK]';
          const tone = done === 5 ? 'ok' : marker === '[OPEN]' ? 'default' : 'dim';
          out.push({ text: `${marker} Stage ${String(s.stage_number).padStart(2, ' ')}: ${s.title.padEnd(28, ' ')} ${done}/5  (${s.tool_name})`, tone });
        }
        break;
      }
      case 'status': {
        const st = getPlayerState(db);
        out.push({ text: `Handle: ${st.handle}  |  Stage: ${st.current_stage}/12  |  XP: ${st.xp}  |  Credits: ${st.credits}`, tone: 'accent' });
        out.push({ text: `CPU Level: ${st.cpu_level}/5  |  RAM Level: ${st.ram_level}/5  |  Trace: ${st.trace_level}/100  |  Sandbox: ${st.sandbox_mode ? 'ON' : 'OFF'}`, tone: 'default' });
        out.push({ text: `Working Dir: ${st.cwd}`, tone: 'dim' });
        break;
      }
      case 'man':
      case 'cheatsheet': {
        const tool = args[0];
        if (!tool) {
          out.push({ text: `Usage: ${cmd} <tool>  (e.g. ${cmd} nmap)`, tone: 'warn' });
          break;
        }
        const m = getManual(tool);
        if (!m) {
          out.push({ text: `No manual entry for '${tool}'. Run \`help\` to list supported tools.`, tone: 'err' });
          break;
        }
        manPage = m;
        out.push({ text: `=== ${cmd === 'cheatsheet' ? 'CHEATSHEET' : 'MANUAL'}: ${m.tool} ===`, tone: 'accent' });
        out.push({ text: m.summary, tone: 'default' });
        out.push({ text: `Synopsis: ${m.synopsis}`, tone: 'info' });
        for (const sec of m.sections) {
          const refTag = sec.referenceOnly ? ' [REFERENCE ONLY]' : '';
          out.push({ text: `  ${sec.flag.padEnd(22, ' ')} ${sec.description}${refTag}`, tone: sec.referenceOnly ? 'dim' : 'default' });
          if (cmd === 'cheatsheet') {
            out.push({ text: `    ex: ${sec.example}`, tone: 'code' });
          }
        }
        out.push({ text: `Tip: ${m.proTip}`, tone: 'ok' });
        out.push({ text: `Defense: ${m.defenseNote}`, tone: 'warn' });
        break;
      }
      case 'pwd': {
        out.push({ text: getPlayerState(db).cwd, tone: 'default' });
        break;
      }
      case 'whoami': {
        out.push({ text: getPlayerState(db).handle, tone: 'default' });
        break;
      }
      case 'id': {
        out.push({ text: 'uid=1000(operator) gid=1000(operator) groups=1000(operator),27(lab-user)', tone: 'default' });
        break;
      }
      case 'uname': {
        if (args.includes('-a')) {
          out.push({ text: 'Linux cf-workstation 6.6.14-cyberforge #1 SMP x86_64 GNU/Linux (simulated)', tone: 'default' });
        } else {
          out.push({ text: 'Linux', tone: 'default' });
        }
        break;
      }
      case 'env': {
        out.push({ text: 'USER=operator\nHOME=/home/operator\nSUBNET=10.13.37.0/24\nSIM_MODE=isolated\nSHELL=/bin/cyberforge-sim', tone: 'default' });
        break;
      }
      case 'echo': {
        out.push({ text: args.join(' '), tone: 'default' });
        break;
      }
      case 'history': {
        const rows = db.prepare('SELECT id, command FROM command_history ORDER BY id DESC LIMIT 20').all() as Array<{ id: number; command: string }>;
        for (const r of rows.reverse()) {
          out.push({ text: `${String(r.id).padStart(4, ' ')}  ${r.command}`, tone: 'dim' });
        }
        break;
      }
      case 'ls': {
        let showAll = false;
        let longFmt = false;
        let targetArg = '';
        let badFlag: string | null = null;
        for (const a of args) {
          if (a.startsWith('-')) {
            if (!/^-[la]+$/.test(a)) {
              badFlag = a;
              break;
            }
            if (a.includes('a')) showAll = true;
            if (a.includes('l')) longFmt = true;
          } else {
            targetArg = a;
          }
        }
        if (badFlag) {
          out.push(...unknownFlagError('ls', badFlag));
          break;
        }
        const dir = resolveVPath(getPlayerState(db).cwd, targetArg || '.');
        const files = db.prepare('SELECT * FROM virtual_files ORDER BY file_path').all() as Array<{
          file_path: string; permissions: string; owner: string; content: string; is_hidden: number;
        }>;
        const prefix = dir === '/' ? '/' : `${dir}/`;
        const entries = new Map<string, { name: string; isDir: boolean; perms: string; owner: string; size: number; hidden: boolean }>();
        for (const f of files) {
          if (!f.file_path.startsWith(prefix)) continue;
          const rest = f.file_path.slice(prefix.length);
          const slashIdx = rest.indexOf('/');
          if (slashIdx === -1) {
            const hidden = rest.startsWith('.') || Boolean(f.is_hidden);
            if (!showAll && hidden) continue;
            entries.set(rest, { name: rest, isDir: false, perms: f.permissions, owner: f.owner, size: f.content.length, hidden });
          } else {
            const sub = rest.slice(0, slashIdx);
            const hidden = sub.startsWith('.');
            if (!showAll && hidden) continue;
            if (!entries.has(sub)) {
              entries.set(sub, { name: `${sub}/`, isDir: true, perms: '0755', owner: 'root', size: 4096, hidden });
            }
          }
        }
        if (showAll && dir === '/home/operator') collect('dotfile_listed');
        if (entries.size === 0) {
          out.push({ text: `(empty or unknown directory: ${dir})`, tone: 'dim' });
        } else {
          for (const e of entries.values()) {
            if (longFmt) {
              const rwx = e.isDir ? 'drwxr-xr-x' : formatOctalToRwx(e.perms);
              const warnTag = e.perms === '0777' ? '  [WORLD-WRITABLE]' : e.perms === '4755' ? '  [SUID]' : '';
              out.push({
                text: `${rwx} (${e.perms}) ${e.owner.padEnd(9, ' ')} ${String(e.size).padStart(5, ' ')} ${e.name}${warnTag}`,
                tone: e.perms === '0777' || e.perms === '4755' ? 'warn' : e.hidden ? 'info' : 'default',
              });
            } else {
              out.push({ text: e.name, tone: e.hidden ? 'info' : 'default' });
            }
          }
        }
        break;
      }
      case 'cd': {
        const dest = resolveVPath(getPlayerState(db).cwd, args[0] || '/home/operator');
        const exists =
          dest === '/' ||
          Boolean(
            db
              .prepare('SELECT 1 FROM virtual_files WHERE file_path LIKE ? LIMIT 1')
              .get(`${dest === '/' ? '' : dest}/%`)
          );
        if (!exists) {
          out.push({ text: `cd: ${args[0]}: No such directory in virtual filesystem`, tone: 'err' });
        } else {
          db.prepare('UPDATE player_state SET cwd = ? WHERE id = 1').run(dest);
        }
        break;
      }
      case 'cat':
      case 'head':
      case 'tail': {
        if (!args[0]) {
          out.push({ text: `${cmd}: missing file operand`, tone: 'err' });
          break;
        }
        const fpath = resolveVPath(getPlayerState(db).cwd, args[0]);
        const file = db.prepare('SELECT * FROM virtual_files WHERE file_path = ?').get(fpath) as
          | { file_path: string; content: string }
          | undefined;
        if (!file) {
          out.push({ text: `${cmd}: ${args[0]}: No such file in virtual filesystem`, tone: 'err' });
          break;
        }
        if (file.file_path === '/home/operator/.hidden_note') collect('read_hidden_note');
        let contentLines = file.content.split('\n');
        if (cmd === 'head') contentLines = contentLines.slice(0, 5);
        if (cmd === 'tail') contentLines = contentLines.slice(-5);
        for (const l of contentLines) out.push({ text: l, tone: 'default' });
        break;
      }
      case 'grep': {
        let insensitive = false;
        let recursive = false;
        let lineNum = false;
        const positional: string[] = [];
        let badFlag: string | null = null;
        for (const a of args) {
          if (a.startsWith('-')) {
            if (!/^-[irn]+$/.test(a)) {
              badFlag = a;
              break;
            }
            if (a.includes('i')) insensitive = true;
            if (a.includes('r')) recursive = true;
            if (a.includes('n')) lineNum = true;
          } else {
            positional.push(a);
          }
        }
        if (badFlag) {
          out.push(...unknownFlagError('grep', badFlag));
          break;
        }
        const pattern = positional[0];
        if (!pattern) {
          out.push({ text: 'Usage: grep [-i] [-r] [-n] <pattern> [path]', tone: 'warn' });
          break;
        }
        const matchFn = (line: string) =>
          insensitive ? line.toLowerCase().includes(pattern.toLowerCase()) : line.includes(pattern);

        if (pipedText !== null && !positional[1]) {
          const matched = pipedText.split('\n').filter(matchFn);
          if (isPipeCommand && matched.some((l) => l.includes('CF{'))) {
            collect('stage1_pipe_grep');
          }
          if (matched.length === 0) out.push({ text: '(no matches)', tone: 'dim' });
          else matched.forEach((l, idx) => out.push({ text: lineNum ? `${idx + 1}: ${l}` : l, tone: 'ok' }));
        } else {
          const targetPath = resolveVPath(getPlayerState(db).cwd, positional[1] || getPlayerState(db).cwd);
          const files = recursive
            ? (db.prepare('SELECT file_path, content FROM virtual_files WHERE file_path LIKE ?').all(`${targetPath === '/' ? '' : targetPath}%`) as Array<{ file_path: string; content: string }>)
            : (db.prepare('SELECT file_path, content FROM virtual_files WHERE file_path = ?').all(targetPath) as Array<{ file_path: string; content: string }>);
          let total = 0;
          for (const f of files) {
            f.content.split('\n').forEach((line, i) => {
              if (matchFn(line)) {
                total++;
                out.push({ text: `${recursive ? f.file_path + ':' : ''}${lineNum ? i + 1 + ':' : ''}${line}`, tone: 'ok' });
                if (f.file_path === '/home/operator/.hidden_note' && line.includes('CF{')) collect('read_hidden_note');
                if (f.file_path === '/var/log/boot_audit.log' && line.includes('CF{')) collect('stage1_pipe_grep');
              }
            });
          }
          if (total === 0) out.push({ text: '(no matches)', tone: 'dim' });
        }
        break;
      }
      case 'find': {
        const start = resolveVPath(getPlayerState(db).cwd, args[0] && !args[0].startsWith('-') ? args[0] : '/');
        let namePat: string | null = null;
        let permPat: string | null = null;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-name' && args[i + 1]) namePat = args[++i];
          else if (args[i] === '-perm' && args[i + 1]) permPat = args[++i];
          else if (args[i].startsWith('-') && args[i] !== '-name' && args[i] !== '-perm') {
            out.push(...unknownFlagError('find', args[i]));
            namePat = '__abort__';
            break;
          }
        }
        if (namePat === '__abort__') break;
        const files = db.prepare('SELECT file_path, permissions FROM virtual_files ORDER BY file_path').all() as Array<{ file_path: string; permissions: string }>;
        let count = 0;
        for (const f of files) {
          if (start !== '/' && !f.file_path.startsWith(start)) continue;
          const base = f.file_path.split('/').pop() ?? '';
          if (namePat) {
            const re = new RegExp('^' + namePat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
            if (!re.test(base)) continue;
          }
          if (permPat) {
            const norm = permPat.padStart(4, '0');
            if (f.permissions !== norm && f.permissions !== permPat) continue;
          }
          count++;
          out.push({ text: `${f.file_path}  (mode ${f.permissions})`, tone: f.permissions === '0777' || f.permissions === '4755' ? 'warn' : 'default' });
        }
        if (permPat && (permPat === '0777' || permPat === '777') && count > 0) collect('found_0777');
        if (count === 0) out.push({ text: '(no matching files)', tone: 'dim' });
        break;
      }
      case 'chmod': {
        const mode = args[0];
        const fileArg = args[1];
        if (!mode || !fileArg) {
          out.push({ text: 'Usage: chmod <octal-mode> <file>  (e.g. chmod 600 secrets.env)', tone: 'warn' });
          break;
        }
        if (!/^[0-7]{3,4}$/.test(mode)) {
          out.push({ text: `chmod: invalid octal mode '${mode}' (use 3 or 4 octal digits, e.g. 600)`, tone: 'err' });
          break;
        }
        const fpath = resolveVPath(getPlayerState(db).cwd, fileArg);
        const existing = db.prepare('SELECT file_path, permissions FROM virtual_files WHERE file_path = ?').get(fpath) as { file_path: string; permissions: string } | undefined;
        if (!existing) {
          out.push({ text: `chmod: cannot access '${fileArg}': No such file`, tone: 'err' });
          break;
        }
        const normalized = mode.padStart(4, '0');
        db.prepare('UPDATE virtual_files SET permissions = ? WHERE file_path = ?').run(normalized, fpath);
        out.push({ text: `Updated ${fpath}: ${existing.permissions} -> ${normalized} (${formatOctalToRwx(normalized)})`, tone: 'ok' });
        if (fpath === '/home/operator/secrets.env' && (normalized === '0600' || normalized === '0400')) {
          collect('chmod_secrets_600');
        }
        break;
      }
      case 'ss': {
        out.push({ text: 'Netid  State   Local Address:Port   Process', tone: 'info' });
        out.push({ text: 'tcp    LISTEN  127.0.0.1:3000       node (cyberforge-ui)', tone: 'default' });
        out.push({ text: 'tcp    LISTEN  10.13.37.10:22       sshd (OpenSSH 9.6)', tone: 'default' });
        out.push({ text: 'tcp    LISTEN  10.13.37.10:8080     python3 (lab-helper)', tone: 'warn' });
        collect('bonus_ss');
        break;
      }
      case 'ps': {
        out.push({ text: 'USER       PID  %CPU  COMMAND', tone: 'info' });
        out.push({ text: 'root         1   0.1  /sbin/init', tone: 'default' });
        out.push({ text: 'root       412   0.2  /usr/sbin/sshd -D', tone: 'default' });
        out.push({ text: 'operator   808   0.4  /bin/cyberforge-sim', tone: 'ok' });
        out.push({ text: 'root       919   0.0  /bin/sh /opt/scripts/backup.sh  [NOTE: writable script]', tone: 'warn' });
        collect('bonus_ps');
        break;
      }
      case 'ssh': {
        const target = args.find((a) => a.includes('@'));
        if (!target) {
          out.push({ text: 'Usage: ssh [-i ~/.ssh/lab_key] operator@10.13.37.10', tone: 'warn' });
          break;
        }
        out.push({ text: `Simulated key-based SSH session established to ${target} (no real network call).`, tone: 'ok' });
        collect('bonus_ssh');
        break;
      }
      case 'nmap': {
        const target = args.find((a) => !a.startsWith('-'));
        if (!target) {
          out.push({ text: 'Usage: nmap [-sn|-sT|-sS|-sU] [-sV] [-O] [--script=vuln] [-T1..T5] <target>', tone: 'warn' });
          break;
        }
        let timing = 3;
        let isSn = false;
        let isSv = false;
        let isOs = false;
        let isVuln = false;
        let scanMode = '-sS';
        let badFlag: string | null = null;
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (!a.startsWith('-')) continue;
          if (/^-T[1-5]$/.test(a)) timing = Number(a[2]);
          else if (a === '-sn') isSn = true;
          else if (a === '-sT' || a === '-sS' || a === '-sU') scanMode = a;
          else if (a === '-sV') isSv = true;
          else if (a === '-O') isOs = true;
          else if (a === '--script=vuln') isVuln = true;
          else if (a === '-p' && args[i + 1]) i++;
          else if (a.startsWith('-p')) continue;
          else {
            badFlag = a;
            break;
          }
        }
        if (badFlag) {
          out.push(...unknownFlagError('nmap', badFlag));
          break;
        }
        const traceCost = timing === 5 ? 32 : timing === 4 ? 18 : timing === 3 ? 10 : timing === 2 ? 5 : 2;
        traceDelta += scanMode === '-sT' ? traceCost + 6 : traceCost;
        bars.push({ label: `Nmap ${scanMode} -T${timing}`, percent: 100, detail: `trace +${traceDelta}` });

        const worldId = getPlayerState(db).active_world_id;
        const nodes = db
          .prepare('SELECT * FROM nodes WHERE world_id = ? ORDER BY ip_address')
          .all(worldId) as Array<{ id: number; ip_address: string; hostname: string; os_type: string }>;

        if (isSn || target.includes('/24')) {
          out.push({ text: `Starting CyberForge Nmap sweep (${scanMode} -T${timing}) on ${target}`, tone: 'info' });
          for (const n of nodes) {
            if (n.ip_address.startsWith('10.13.37.')) {
              db.prepare('UPDATE nodes SET is_discovered = 1 WHERE id = ?').run(n.id);
              out.push({ text: `Host is up: ${n.ip_address.padEnd(14, ' ')} (${n.hostname})`, tone: 'ok' });
            }
          }
          collect('nmap_sn');
          break;
        }

        const node = nodes.find((n) => n.ip_address === target || n.hostname === target);
        if (!node) {
          out.push({ text: `Host ${target} not found in fictional subnet 10.13.37.0/24.`, tone: 'err' });
          break;
        }
        db.prepare('UPDATE nodes SET is_discovered = 1 WHERE id = ?').run(node.id);
        const ports = db
          .prepare('SELECT * FROM ports WHERE node_id = ? ORDER BY port_number')
          .all(node.id) as Array<{ port_number: number; protocol: string; state: string; service_name: string; banner_version: string; vuln_type: string | null; is_patched: number }>;
        out.push({ text: `Nmap scan report for ${node.hostname} (${node.ip_address})  [Timing -T${timing}, ${scanMode}]`, tone: 'accent' });
        out.push({ text: 'PORT     STATE     SERVICE        VERSION', tone: 'info' });
        for (const p of ports) {
          const st = p.is_patched ? 'filtered' : p.state;
          out.push({
            text: `${String(p.port_number + '/' + p.protocol).padEnd(8, ' ')} ${st.padEnd(9, ' ')} ${p.service_name.padEnd(14, ' ')} ${isSv ? p.banner_version : ''}`,
            tone: st === 'filtered' ? 'ok' : p.vuln_type ? 'warn' : 'default',
          });
          if (isVuln && p.vuln_type && !p.is_patched) {
            out.push({ text: `  |_ vuln: ${p.vuln_type}`, tone: 'err' });
          }
        }
        if (isOs) out.push({ text: `OS guess: ${node.os_type}`, tone: 'info' });
        if (node.ip_address === '10.13.37.20' && isSv) collect('nmap_sv_20');
        if (node.ip_address === '10.13.37.20' && isVuln) collect('nmap_vuln_20');
        break;
      }
      case 'nbtscan': {
        traceDelta += 6;
        out.push({ text: 'IP address       NetBIOS Name     Role              User', tone: 'info' });
        out.push({ text: '10.13.37.25      NS-SMB-FS01      WORKGROUP\\FS      <server>', tone: 'warn' });
        out.push({ text: '10.13.37.20      NS-LEGACY-01     WORKGROUP\\LAB     <unknown>', tone: 'default' });
        db.prepare("UPDATE nodes SET is_discovered = 1 WHERE ip_address = '10.13.37.25'").run();
        collect('nbtscan_done');
        break;
      }
      case 'whois': {
        out.push({ text: `Domain: ${args[0] || 'northstar-corp.sim'} (fictional)`, tone: 'accent' });
        out.push({ text: 'Registrar: SimNIC Lab Registry\nName Servers: ns1.northstar-corp.sim, ns2.northstar-corp.sim\nTech Contact: security-ops@northstar-corp.sim', tone: 'default' });
        collect('bonus_whois');
        break;
      }
      case 'dig': {
        const recType = (args.find((a) => /^(A|MX|TXT|NS|AXFR)$/i.test(a)) || 'A').toUpperCase();
        out.push({ text: `;; QUESTION: ${args.find((a) => a.includes('.')) || 'northstar-corp.sim'}  IN  ${recType}`, tone: 'info' });
        if (recType === 'TXT') {
          out.push({ text: 'northstar-corp.sim. 300 IN TXT "v=spf1 include:_sim.northstar.local -all"\nnorthstar-corp.sim. 300 IN TXT "lab-portal=http://10.13.37.30"', tone: 'ok' });
        } else if (recType === 'AXFR') {
          out.push({ text: 'WARN: Zone transfer allowed (misconfiguration!)\nportal  10.13.37.30\ndocs    10.13.37.40\nftp     10.13.37.50\ncron    10.13.37.60', tone: 'warn' });
        } else {
          out.push({ text: 'northstar-corp.sim. 300 IN A 10.13.37.30', tone: 'default' });
        }
        collect('bonus_dig');
        break;
      }
      case 'enum4linux': {
        const ip = args.find((a) => !a.startsWith('-')) || '10.13.37.25';
        traceDelta += 8;
        out.push({ text: `Enumerating SMB on ${ip} (simulated)...`, tone: 'info' });
        out.push({ text: 'Shares: [IPC$] [public_backups - READ] [netlogon]', tone: 'warn' });
        out.push({ text: 'Users : j.rivera, m.chen, svc_portal, guest (anonymous enabled!)', tone: 'warn' });
        collect('bonus_enum4linux');
        break;
      }
      case 'nessus-sim': {
        out.push({ text: 'Simulated Vulnerability Summary (northstar-corp.sim)', tone: 'accent' });
        out.push({ text: '[CRIT 9.8] 10.13.37.20:21  vsftpd 2.3.4 simulated backdoor', tone: 'err' });
        out.push({ text: '[HIGH 8.2] 10.13.37.30:80  SQL injection & JWT alg:none', tone: 'err' });
        out.push({ text: '[HIGH 7.5] 10.13.37.20:23  Cleartext Telnet exposed', tone: 'warn' });
        out.push({ text: '[MED  5.4] 10.13.37.25:445 SMB signing disabled', tone: 'warn' });
        collect('bonus_nessus');
        break;
      }
      case 'crypto': {
        const sub = (args[0] || '').toLowerCase();
        try {
          if (sub === 'b64enc') out.push({ text: encodeBase64(args.slice(1).join(' ')), tone: 'ok' });
          else if (sub === 'b64dec') {
            const dec = decodeBase64(args.slice(1).join(' '));
            out.push({ text: dec, tone: 'ok' });
            if (dec.includes('CF{B64')) collect('crypto_b64');
          } else if (sub === 'hexenc') out.push({ text: encodeHex(args.slice(1).join(' ')), tone: 'ok' });
          else if (sub === 'hexdec') out.push({ text: decodeHex(args.slice(1).join(' ')), tone: 'ok' });
          else if (sub === 'caesar') {
            const shift = Number(args[1]);
            out.push({ text: caesarTransform(args.slice(2).join(' '), Number.isFinite(shift) ? shift : 13), tone: 'ok' });
          } else if (sub === 'xor') out.push({ text: xorHex(args.slice(2).join(' '), args[1] || ''), tone: 'ok' });
          else if (sub === 'xordec') out.push({ text: xorDecodeHex(args.slice(2).join(' '), args[1] || ''), tone: 'ok' });
          else if (sub === 'md5') out.push({ text: computeMd5(args.slice(1).join(' ')), tone: 'info' });
          else if (sub === 'sha256') out.push({ text: computeSha256(args.slice(1).join(' ')), tone: 'info' });
          else if (sub === 'ecb-vs-cbc') {
            const demo = buildEcbVsCbcDemo(args.slice(1).join(' '));
            out.push({ text: 'ECB vs CBC Block Comparison (identical 16-byte plaintext blocks):', tone: 'accent' });
            demo.blocks.forEach((b, idx) => {
              out.push({ text: `Block ${idx + 1}: "${b}"  |  ECB: ${demo.ecbCipherBlocks[idx]}  |  CBC: ${demo.cbcCipherBlocks[idx]}`, tone: 'code' });
            });
            out.push({
              text: demo.repeatedInEcb
                ? 'FINDING: Repeated ECB ciphertext blocks leak plaintext structure! Always use CBC/GCM with unique IV/nonce.'
                : 'Note: pass two identical 16-byte blocks to observe ECB block repetition.',
              tone: 'warn',
            });
            collect('crypto_ecb_demo');
          } else {
            out.push({ text: 'Usage: crypto <b64enc|b64dec|hexenc|hexdec|caesar|xor|xordec|md5|sha256|ecb-vs-cbc>', tone: 'warn' });
          }
        } catch (err) {
          out.push({ text: `crypto error: ${err instanceof Error ? err.message : 'invalid input'}`, tone: 'err' });
        }
        break;
      }
      case 'hashcat-sim': {
        let mode = '0';
        let useRules = false;
        let hash = '';
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-m' && args[i + 1]) mode = args[++i];
          else if (args[i] === '-r') useRules = true;
          else if (args[i].startsWith('-')) {
            out.push(...unknownFlagError('hashcat-sim', args[i]));
            hash = '__abort__';
            break;
          } else hash = args[i];
        }
        if (hash === '__abort__') break;
        if (!hash) {
          out.push({ text: `Usage: hashcat-sim -m <0|1400> [-r] <hash>`, tone: 'warn' });
          break;
        }
        const algo = mode === '1400' ? 'sha256' : mode === '0' ? 'md5' : null;
        if (!algo) {
          out.push({ text: `Unsupported mode -m ${mode}. Supported: 0 (MD5), 1400 (SHA-256).`, tone: 'err' });
          break;
        }
        const st = getPlayerState(db);
        const res = crackHash(hash, algo, { useRules, cpuLevel: st.cpu_level, ramLevel: st.ram_level });
        bars.push({
          label: `hashcat-sim (${algo.toUpperCase()}${useRules ? '+rules' : ''})`,
          percent: 100,
          detail: `${res.candidatesTested} tried · ${res.elapsedMs}ms · CPU Lv${st.cpu_level} · RAM Lv${st.ram_level}`,
        });
        if (res.found) {
          out.push({ text: `[CRACKED] ${hash} : ${res.plaintext}`, tone: 'ok' });
          out.push({ text: `Tested ${res.candidatesTested} candidates from ${res.wordlistSize}-word list in ~${res.elapsedMs}ms simulated time.`, tone: 'dim' });
          if (hash.toLowerCase() === HASH_STAGE3_MD5.toLowerCase()) collect('crack_md5_basic');
          if (hash.toLowerCase() === HASH_STAGE3_RULE.toLowerCase() && useRules) collect('crack_md5_rule');
        } else {
          out.push({ text: `[EXHAUSTED] Password not found in wordlist (${res.wordlistSize} base words). ${!useRules ? 'Try adding -r rules.' : 'Try upgrading RAM for a larger list.'}`, tone: 'warn' });
        }
        break;
      }
      case 'john': {
        const useRules = args.includes('--rules');
        const fmtArg = args.find((a) => a.startsWith('--format='));
        const algo = fmtArg?.endsWith('sha256') ? 'sha256' : 'md5';
        const st = getPlayerState(db);
        const file = db.prepare("SELECT content FROM virtual_files WHERE file_path = '/home/operator/leaked.hashes'").get() as { content: string } | undefined;
        const linesIn = (file?.content ?? HASH_STAGE3_MD5).split('\n').filter(Boolean);
        out.push({ text: `John the Ripper (sim) format=${algo} rules=${useRules}`, tone: 'info' });
        for (const h of linesIn) {
          const r = crackHash(h, h.length === 64 ? 'sha256' : 'md5', { useRules: useRules || true, cpuLevel: st.cpu_level, ramLevel: st.ram_level });
          out.push({ text: r.found ? `${r.plaintext}  (${h.slice(0, 12)}...)` : `(not cracked: ${h.slice(0, 12)}...)`, tone: r.found ? 'ok' : 'dim' });
        }
        collect('bonus_john');
        break;
      }
      case 'aircrack-sim': {
        out.push({ text: 'Analyzing simulated handshake capture: corp_wifi.cap (Northstar-Corp-WiFi)', tone: 'info' });
        bars.push({ label: 'WPA2 PMK audit (rockyou_mini.txt)', percent: 100, detail: 'KEY FOUND' });
        out.push({ text: 'KEY FOUND! [ northstar2026 ]  (Defense: switch to WPA3 + 16-char passphrase + 802.11w PMF)', tone: 'ok' });
        collect('bonus_aircrack_sim');
        break;
      }
      // Optional Wireless & Network Attack Track
      case 'airmon-ng': {
        out.push({ text: 'Simulated monitor mode enabled: wlan0sim -> wlan0mon (no real Wi-Fi NIC touched).', tone: 'ok' });
        collect('wt_airmon');
        break;
      }
      case 'airodump-ng': {
        const aps = db.prepare('SELECT * FROM wireless_aps ORDER BY is_rogue DESC, channel').all() as Array<{
          bssid: string; essid: string; channel: number; encryption: string; wps_enabled: number; signal_dbm: number; is_rogue: number; handshake_captured: number;
        }>;
        out.push({ text: 'BSSID              PWR  CH  ENC       WPS  FLAG      ESSID', tone: 'info' });
        for (const ap of aps) {
          out.push({
            text: `${ap.bssid}  ${String(ap.signal_dbm).padEnd(3, ' ')}  ${String(ap.channel).padEnd(2, ' ')}  ${ap.encryption.padEnd(9, ' ')} ${ap.wps_enabled ? 'YES' : 'NO '}  ${ap.is_rogue ? '[ROGUE] ' : ap.handshake_captured ? '[EAPOL] ' : '        '} ${ap.essid}`,
            tone: ap.is_rogue ? 'err' : ap.wps_enabled ? 'warn' : 'default',
          });
        }
        collect('wt_airodump');
        break;
      }
      case 'aireplay-ng': {
        const bssidIdx = args.indexOf('-a');
        const bssid = bssidIdx >= 0 ? args[bssidIdx + 1] : 'AA:BB:CC:11:22:33';
        db.prepare('UPDATE wireless_aps SET handshake_captured = 1 WHERE upper(bssid) = upper(?)').run(bssid);
        traceDelta += 14;
        out.push({ text: `[SIM] Sending simulated deauth frames to ${bssid} (zero packets leave this host).`, tone: 'warn' });
        out.push({ text: `[CAPTURED] 4-way WPA2 EAPOL handshake saved for ${bssid}.`, tone: 'ok' });
        collect('wt_aireplay');
        break;
      }
      case 'aircrack-ng': {
        const bIdx = args.indexOf('-b');
        const bssid = bIdx >= 0 ? args[bIdx + 1] : 'AA:BB:CC:11:22:33';
        const ap = db.prepare('SELECT * FROM wireless_aps WHERE upper(bssid) = upper(?)').get(bssid) as { handshake_captured: number; essid: string } | undefined;
        if (!ap) {
          out.push({ text: `Unknown simulated BSSID: ${bssid}`, tone: 'err' });
          break;
        }
        if (!ap.handshake_captured) {
          out.push({ text: `No handshake captured yet for ${bssid}. Run: aireplay-ng --deauth 4 -a ${bssid} wlan0mon`, tone: 'warn' });
          break;
        }
        db.prepare('UPDATE wireless_aps SET cracked_key = ? WHERE upper(bssid) = upper(?)').run('northstar2026', bssid);
        bars.push({ label: 'aircrack-ng (sim)', percent: 100, detail: 'KEY FOUND' });
        out.push({ text: `KEY FOUND! [ northstar2026 ] for ${ap.essid} (${bssid})`, tone: 'ok' });
        collect('wt_aircrack');
        break;
      }
      case 'wifite': {
        out.push({ text: 'wifite (sim): 2 weak findings — Northstar-Guest (WPS ON), Northstar-Corp-WiFi (weak WPA2 passphrase).', tone: 'warn' });
        collect('wt_wifite');
        break;
      }
      case 'reaver': {
        out.push({ text: 'reaver (sim): WPS PIN split-half weakness demonstrated on AA:BB:CC:44:55:66. Defense: disable WPS.', tone: 'warn' });
        collect('wt_reaver');
        break;
      }
      case 'kismet': {
        out.push({ text: 'kismet WIDS ALERT: Evil-twin AP detected — DE:AD:BE:EF:00:09 broadcasts "Northstar-Corp-WiFi" on CH 1 (OPEN)!', tone: 'err' });
        collect('wt_kismet');
        break;
      }
      case 'bettercap': {
        out.push({ text: 'bettercap (sim): LAN neighbors discovered (10.13.37.1, 10.13.37.20, 10.13.37.30). Defense: DAI + TLS/HSTS.', tone: 'info' });
        collect('wt_bettercap');
        break;
      }
      case 'ettercap': {
        out.push({ text: 'ettercap (sim): Duplicate ARP claim simulated for gateway 10.13.37.1. Defense: Dynamic ARP Inspection.', tone: 'warn' });
        collect('wt_ettercap');
        break;
      }
      case 'responder': {
        out.push({ text: 'responder (sim analyze): LLMNR/NBT-NS broadcast queries spotted on eth0sim. Defense: disable LLMNR via GPO.', tone: 'warn' });
        collect('wt_responder');
        break;
      }
      case 'netexec': {
        out.push({ text: 'SMB  10.13.37.25  445  NS-SMB-FS01  (signing:False) (SMBv2)  [RELAY RISK]', tone: 'err' });
        out.push({ text: 'Defense: require SMB signing across domain hosts.', tone: 'info' });
        collect('wt_netexec');
        break;
      }
      case 'impacket-sim': {
        out.push({ text: 'secretsdump (mock redacted): Administrator:500:<HASH_REDACTED>:::', tone: 'warn' });
        out.push({ text: 'Defense: protect Tier-0 assets and monitor anomalous DCSync events.', tone: 'info' });
        collect('bonus_impacket');
        break;
      }
      case 'masscan': {
        traceDelta += 25;
        out.push({ text: 'Discovered open port 22/tcp on 10.13.37.10\nDiscovered open port 80/tcp on 10.13.37.30\nDiscovered open port 445/tcp on 10.13.37.25', tone: 'warn' });
        out.push({ text: 'High packet rate spiked trace (+25). Real SOCs alert on rapid sweep bursts!', tone: 'err' });
        collect('wt_masscan');
        break;
      }
      case 'theharvester': {
        out.push({ text: 'OSINT (fictional northstar-corp.sim):', tone: 'accent' });
        out.push({ text: 'Subdomains: portal.northstar-corp.sim, docs.northstar-corp.sim, legacy-ftp.northstar-corp.sim\nEmails: j.rivera@northstar-corp.sim, m.chen@northstar-corp.sim', tone: 'default' });
        collect('wt_harvester');
        break;
      }
      case 'curl': {
        const includeHeaders = args.includes('-i');
        const url = args.find((a) => a.startsWith('http') || a.includes('10.13.37.')) || 'http://10.13.37.30/';
        if (includeHeaders) {
          out.push({ text: `HTTP/1.1 200 OK\nServer: Northstar-Portal/1.4\nX-Powered-By: Express-Demo\nSet-Cookie: session=demo123  [MISSING HttpOnly; Secure; SameSite]\nContent-Security-Policy: (missing)\nX-Content-Type-Options: (missing)\n\n<html>Northstar Portal (${url})</html>`, tone: 'info' });
          collect('curl_headers');
        } else {
          out.push({ text: `<html>Northstar Portal — try \`curl -i ${url}\` to inspect response headers.</html>`, tone: 'default' });
        }
        break;
      }
      case 'burp-sim': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'repeater') {
          openInspectorTab = 'http';
          out.push({ text: 'Opened Inspector -> HTTP Repeater & Sandboxed XSS Lab.', tone: 'ok' });
        } else if (sub === 'intruder') {
          traceDelta += 12;
          out.push({ text: `Intruder (sim) probing ${args[1] || '/api/v1'}...`, tone: 'info' });
          out.push({ text: '/api/v1/health   -> 200 OK\n/api/v1/users    -> 401 Unauthorized\n/api/v1/debug    -> 200 OK  [EXPOSED!] \n/api/v1/jwt-demo -> 200 OK', tone: 'warn' });
          collect('burp_intruder_done');
        } else if (sub === 'jwt') {
          const tok = args[1] || '';
          const res = decodeJwtInsecure(tok);
          if (res.header) out.push({ text: `Header : ${JSON.stringify(res.header)}`, tone: 'info' });
          if (res.payload) out.push({ text: `Payload: ${JSON.stringify(res.payload)}`, tone: 'info' });
          res.issues.forEach((iss) => out.push({ text: iss, tone: iss.startsWith('CRITICAL') || iss.startsWith('EXPLOIT') ? 'err' : 'warn' }));
          if (res.issues.some((i) => i.includes('alg: "none"'))) collect('jwt_none_found');
        } else {
          out.push({ text: 'Usage: burp-sim <repeater | intruder /api/v1 | jwt <token>>', tone: 'warn' });
        }
        break;
      }
      case 'zap-sim': {
        out.push({ text: 'ZAP-sim Report for http://10.13.37.30:', tone: 'accent' });
        out.push({ text: '[HIGH] Reflected XSS candidate on /search?q=\n[MED ] Missing Content-Security-Policy header\n[MED ] Cookie missing HttpOnly & SameSite attributes\n[LOW ] Server header leaks version', tone: 'warn' });
        collect('bonus_zap');
        break;
      }
      case 'hydra-sim': {
        traceDelta += 16;
        bars.push({ label: 'hydra-sim dictionary test', percent: 100, detail: 'trace +16' });
        out.push({ text: '[80][http-post-form] host: 10.13.37.30  login: portal_ops  password: change_me_now (sim)', tone: 'ok' });
        out.push({ text: 'Defense: enable MFA, rate-limit failed logins, and alert on burst attempts.', tone: 'info' });
        collect('bonus_hydra');
        break;
      }
      case 'sqli-console': {
        if (args[0] === '--open') {
          openInspectorTab = 'sqli';
          out.push({ text: 'Opened Inspector -> SQLi Sandbox Portal.', tone: 'ok' });
          break;
        }
        if (args[0] === '--login') {
          const user = args[1] ?? '';
          const pass = args[2] ?? '';
          const res = await runLoginFormSimulation(user, pass, sqliDbPath);
          out.push({ text: `Executed (isolated DB): ${res.executedSql}`, tone: 'dim' });
          if (!res.ok) {
            out.push({ text: `SQL error: ${res.error}`, tone: 'err' });
          } else {
            out.push({ text: `Returned ${res.rows.length} row(s) in ${res.elapsedMs}ms:`, tone: res.bypassedAuth ? 'ok' : 'info' });
            for (const row of res.rows) out.push({ text: JSON.stringify(row), tone: 'code' });
            if (res.bypassedAuth) {
              out.push({ text: 'AUTH BYPASS CONFIRMED — administrator row returned without valid password!', tone: 'ok' });
              collect('sqli_auth_bypass');
            }
          }
          break;
        }
        const sql = args.join(' ');
        if (!sql) {
          out.push({ text: 'Usage: sqli-console "<SELECT query>"  |  sqli-console --login "<user>" "<pass>"  |  --open', tone: 'warn' });
          break;
        }
        const res = await runIsolatedSqliQuery(sql, sqliDbPath);
        if (!res.ok) {
          out.push({ text: `Sandbox blocked/error: ${res.error}`, tone: 'err' });
        } else {
          out.push({ text: `Rows: ${res.rows.length}${res.truncated ? ' (capped at 100)' : ''}  (${res.elapsedMs}ms, read-only isolated DB)`, tone: 'info' });
          for (const row of res.rows.slice(0, 15)) {
            out.push({ text: JSON.stringify(row), tone: 'code' });
          }
          if (/sandbox_vuln_app_users/i.test(sql) && res.rows.length > 0) collect('sqli_dump_users');
          if (/union\s+select/i.test(sql) && res.rows.some((r) => JSON.stringify(r).includes('CF{SQLI_UN10N'))) {
            collect('sqli_union_secret');
          }
        }
        break;
      }
      case 'sqlmap-sim': {
        traceDelta += 14;
        if (args.includes('--dbs')) {
          out.push({ text: '[INFO] Isolated sandbox DB: sqli_sandbox.sqlite (physically separated from engine DB)', tone: 'ok' });
        } else if (args.includes('--tables')) {
          out.push({ text: 'Database: sqli_sandbox\n[3 tables]\n+-------------------------+\n| sandbox_vuln_app_users  |\n| sandbox_products        |\n| sandbox_orders          |\n+-------------------------+', tone: 'ok' });
          collect('sqlmap_tables');
        } else if (args.includes('--dump')) {
          const res = await runIsolatedSqliQuery('SELECT id, username, role, secret_note FROM sandbox_vuln_app_users', sqliDbPath);
          out.push({ text: 'Dumping sandbox_vuln_app_users (isolated read-only DB):', tone: 'info' });
          for (const r of res.rows) out.push({ text: JSON.stringify(r), tone: 'code' });
          collect('sqli_dump_users');
        } else {
          out.push({ text: 'Usage: sqlmap-sim -u "http://10.13.37.30/users?id=1" [--dbs|--tables|--dump]', tone: 'warn' });
        }
        break;
      }
      case 'ffuf-sim': {
        traceDelta += 10;
        bars.push({ label: 'ffuf-sim (common.txt)', percent: 100, detail: '4 hits' });
        out.push({ text: 'admin       [Status: 403]\nbackup      [Status: 200]  backup.zip (simulated)\ndownload    [Status: 200]  ?file=readme.txt\nstatus      [Status: 200]', tone: 'ok' });
        db.prepare("UPDATE nodes SET is_discovered = 1 WHERE ip_address = '10.13.37.40'").run();
        collect('ffuf_done');
        break;
      }
      case 'gobuster-sim': {
        traceDelta += 10;
        out.push({ text: '/download   (Status: 200)\n/backup     (Status: 200)\n/server-status (Status: 403)', tone: 'ok' });
        collect('bonus_gobuster');
        break;
      }
      case 'nikto-sim': {
        traceDelta += 8;
        out.push({ text: '+ Server leaks Apache/2.4.52\n+ /backup/ directory indexing enabled\n+ X-Frame-Options header missing', tone: 'warn' });
        collect('bonus_nikto');
        break;
      }
      case 'lfi-probe': {
        const pIdx = args.indexOf('--path');
        const payload = pIdx >= 0 ? args[pIdx + 1] ?? '' : args[0] ?? '';
        if (!payload) {
          out.push({ text: 'Usage: lfi-probe --path <payload>', tone: 'warn' });
          break;
        }
        if (payload.includes('....//')) {
          collect('lfi_bypass');
          if (payload.includes('access.log')) {
            out.push({ text: `Simulated naive strip bypassed -> /var/log/access.log\n10.13.37.99 "GET / HTTP/1.1" "User-Agent: <?php /* LOG POISONING CONCEPT */ ?>"\nTOKEN: ${FLAG_STAGE6_LFI}`, tone: 'ok' });
            collect('lfi_log_poison');
          } else {
            out.push({ text: 'Simulated naive replace("../","") turned "....//" into "../"!\nroot:x:0:0:root:/root:/bin/bash (mock file)', tone: 'ok' });
          }
        } else if (payload.includes('../') || payload.includes('%00')) {
          out.push({ text: 'Traversal detected (mock /etc/passwd):\nroot:x:0:0:root:/root:/bin/bash\noperator:x:1000:1000::/home/operator:/bin/sh', tone: 'warn' });
          collect('lfi_basic');
        } else {
          out.push({ text: `Safe allowlisted read: /srv/docs/${payload} (no traversal).`, tone: 'default' });
        }
        break;
      }
      case 'msfconsole-sim': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'search') {
          out.push({ text: '0  exploit/unix/ftp/vsftpd_234_backdoor   excellent   Simulated FTP shell lab\n1  auxiliary/scanner/smb/smb_version       normal      SMB version detector', tone: 'ok' });
          collect('msf_search');
        } else if (sub === 'use') {
          const mod = args[1] || '';
          setFlag(db, `msf_mod:${mod}`);
          out.push({ text: `Loaded simulated module: ${mod}`, tone: 'info' });
        } else if (sub === 'options') {
          out.push({ text: 'RHOSTS   => 10.13.37.50 (required)\nRPORT    => 21\nPAYLOAD  => cmd/unix/reverse_netcat (stageless)\nLPORT    => 4444', tone: 'default' });
        } else if (sub === 'set') {
          const k = (args[1] || '').toUpperCase();
          const v = args[2] || '';
          setFlag(db, `msf_${k}:${v}`);
          out.push({ text: `${k} => ${v}`, tone: 'ok' });
          if (k === 'RHOSTS' && v === '10.13.37.50') collect('msf_configured');
        } else if (sub === 'exploit') {
          if (!hasFlag(db, 'msf_configured')) {
            out.push({ text: 'Set RHOSTS 10.13.37.50 first with: msfconsole-sim set RHOSTS 10.13.37.50', tone: 'warn' });
            break;
          }
          traceDelta += 20;
          db.prepare("UPDATE nodes SET is_discovered = 1, is_compromised = 1 WHERE ip_address = '10.13.37.50'").run();
          out.push({ text: `[*] Triggering simulated exploit against 10.13.37.50:21 (no real traffic)...`, tone: 'info' });
          out.push({ text: `[+] Command shell session 1 opened (10.13.37.10:4444 <- 10.13.37.50)\nTOKEN: ${FLAG_STAGE7_SHELL}`, tone: 'ok' });
          collect('msf_exploited');
        } else {
          out.push({ text: 'Usage: msfconsole-sim <search|use|options|set|exploit>', tone: 'warn' });
        }
        break;
      }
      case 'nc': {
        if (args.some((a) => a.includes('l') && a.includes('p'))) {
          const port = args[args.length - 1] || '4444';
          out.push({ text: `Simulated listener bound on 0.0.0.0:${port} (ready for reverse shell lesson).`, tone: 'ok' });
          collect('nc_listener');
        } else {
          out.push({ text: `Simulated netcat probe to ${args.join(' ')} (no real socket opened).`, tone: 'info' });
        }
        break;
      }
      case 'sudo': {
        if (args[0] === '-l') {
          out.push({ text: 'Matching Defaults entries for operator on ns-cron-host:', tone: 'info' });
          out.push({ text: '    (ALL) NOPASSWD: /usr/bin/find  [RISKY: GTFOBins shell escape possible]', tone: 'warn' });
          collect('sudo_l_done');
        } else {
          out.push({ text: 'Usage: sudo -l', tone: 'warn' });
        }
        break;
      }
      case 'linpeas-sim': {
        const flag = args[0] || '--all';
        db.prepare("UPDATE nodes SET is_discovered = 1 WHERE ip_address = '10.13.37.60'").run();
        if (flag === '--suid' || flag === '--all') {
          out.push({ text: '[SUID] /usr/local/bin/legacy_ping (mode 4755, owner root)', tone: 'warn' });
          collect('linpeas_suid');
        }
        if (flag === '--cron' || flag === '--all') {
          out.push({ text: '[CRON] */5 * * * * root /opt/scripts/backup.sh  (WRITABLE BY operator!)', tone: 'err' });
          collect('linpeas_cron');
        }
        if (flag === '--secrets' || flag === '--all') {
          out.push({ text: `[SECRET] Found plaintext token in .env & history: ${FLAG_STAGE8_ROOT}`, tone: 'err' });
          collect('linpeas_secrets');
        }
        break;
      }
      case 'bloodhound-sim': {
        out.push({ text: 'Shortest Path to Domain Admin (Simulated AD Graph):', tone: 'accent' });
        out.push({ text: 'j.rivera -[MemberOf]-> Helpdesk -[GenericAll]-> svc_backup -[AdminTo]-> DC01.northstar.local', tone: 'warn' });
        collect('bonus_bloodhound');
        break;
      }
      case 'aws-sim': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 's3' && args[1] === 'ls') {
          const buckets = db.prepare("SELECT name, is_public, is_remediated, findings FROM cloud_assets WHERE asset_type = 's3_bucket'").all() as Array<{ name: string; is_public: number; is_remediated: number; findings: string }>;
          for (const b of buckets) {
            out.push({ text: `s3://${b.name}  [${b.is_public && !b.is_remediated ? 'PUBLIC' : 'PRIVATE'}]  ${b.findings}`, tone: b.is_public && !b.is_remediated ? 'warn' : 'ok' });
          }
          collect('aws_s3_ls');
        } else if (sub === 's3' && args[1] === 'read') {
          out.push({ text: `Simulated object northstar-backups-public/deploy-notes.txt:\nBackup bucket left public during migration.\nFLAG: ${FLAG_STAGE9_CLOUD}`, tone: 'ok' });
          collect('aws_s3_read');
        } else if (sub === 'iam' && args[1] === 'list') {
          const policies = db.prepare("SELECT name, policy_json, findings FROM cloud_assets WHERE asset_type = 'iam_policy'").all() as Array<{ name: string; policy_json: string; findings: string }>;
          for (const p of policies) {
            out.push({ text: `Policy: ${p.name} — ${p.findings}`, tone: 'warn' });
            out.push({ text: p.policy_json, tone: 'code' });
          }
          collect('aws_iam_list');
        } else if (sub === 'imds') {
          const v2 = args.includes('--v2');
          const imdsRow = db.prepare("SELECT is_remediated FROM cloud_assets WHERE asset_type = 'ec2_metadata' LIMIT 1").get() as { is_remediated: number } | undefined;
          if (imdsRow?.is_remediated && !v2) {
            out.push({ text: '401 Unauthorized — IMDSv2 session token required! (Simulated remediation active.)', tone: 'ok' });
          } else {
            out.push({ text: 'Simulated GET http://169.254.169.254/latest/meta-data/iam/security-credentials/PortalRole (TEXT ONLY):', tone: 'warn' });
            out.push({ text: `{"AccessKeyId":"ASIASIMULATED0001","SecretAccessKey":"NOT_A_REAL_KEY","Token":"SIM_IMDS_LEAK_${FLAG_STAGE9_CLOUD}"}`, tone: 'code' });
            collect('aws_imds_v1');
          }
        } else {
          out.push({ text: 'Usage: aws-sim <s3 ls | s3 read <bucket/obj> | iam list | imds [--v2]>', tone: 'warn' });
        }
        break;
      }
      case 'prowler-sim': {
        out.push({ text: '[FAIL] S3 Block Public Access disabled on northstar-backups-public\n[FAIL] IAM policy PortalDevFullAdmin allows Action:*\n[FAIL] IMDSv1 enabled on web tier', tone: 'err' });
        collect('bonus_prowler');
        break;
      }
      case 'trivy-sim': {
        out.push({ text: 'northstar/portal:1.4 (debian 12) — 1 Critical, 3 High (simulated CVE-2024-XXXX openssl upgrade available).', tone: 'warn' });
        collect('bonus_trivy');
        break;
      }
      case 'tcpdump-sim': {
        const fIdx = args.indexOf('--filter');
        const filter = (fIdx >= 0 ? args[fIdx + 1] : 'all')?.toLowerCase() ?? 'all';
        const pkts = db.prepare('SELECT * FROM replayed_packets ORDER BY id').all() as unknown as ReplayedPacket[];
        const shown = pkts.filter((p) => {
          if (filter === 'all') return true;
          if (filter === 'syn') return p.flags.includes('S');
          if (filter === 'http') return p.protocol.toLowerCase() === 'http';
          if (filter === 'sqli') return p.stage_source === 5;
          if (filter === 'shell') return p.stage_source === 7;
          return true;
        });
        for (const p of shown) {
          out.push({ text: `#${p.id} ${p.protocol.padEnd(4, ' ')} ${p.src_ip} -> ${p.dst_ip}:${p.dst_port} [${p.flags}] ${p.payload}`, tone: p.is_attack ? 'warn' : 'default' });
        }
        if (filter === 'all') collect('tcpdump_all');
        if (filter === 'sqli') collect('tcpdump_sqli');
        if (filter === 'shell') collect('tcpdump_shell');
        break;
      }
      case 'suricata':
      case 'snort-sim': {
        if (args[0] === '--open') {
          openInspectorTab = 'rules';
          out.push({ text: 'Opened Inspector -> IDS Rule Tester.', tone: 'ok' });
          break;
        }
        const tIdx = args.indexOf('--test');
        const rule = tIdx >= 0 ? args.slice(tIdx + 1).join(' ') : args.join(' ');
        if (!rule) {
          out.push({ text: `Usage: ${cmd} --test "<rule>"`, tone: 'warn' });
          break;
        }
        const pkts = db.prepare('SELECT * FROM replayed_packets ORDER BY id').all() as unknown as ReplayedPacket[];
        const engine = cmd === 'snort-sim' ? 'snort' : 'suricata';
        const res = evaluateIdsRule(rule, pkts, engine);
        if (!res.valid) {
          out.push({ text: res.error || 'Invalid rule', tone: 'err' });
        } else {
          db.prepare('INSERT INTO player_rules (engine, rule_text, last_tp, last_fp, last_fn, last_status) VALUES (?, ?, ?, ?, ?, ?)').run(
            engine, rule, res.tp, res.fp, res.fn, res.passed ? 'passed' : 'needs_tuning'
          );
          out.push({ text: `${engine.toUpperCase()} result: TP=${res.tp}  FP=${res.fp}  FN=${res.fn}  TN=${res.tn}`, tone: res.passed ? 'ok' : 'warn' });
          if (res.falsePositiveLabels.length > 0) out.push({ text: `False positives: ${res.falsePositiveLabels.join(', ')}`, tone: 'err' });
          if (cmd === 'snort-sim') collect('bonus_snort');
          if (res.tp >= 1) collect('suricata_tested');
          if (res.passed) collect('suricata_clean_pass');
        }
        break;
      }
      case 'wireshark-sim': {
        const yIdx = args.indexOf('-Y');
        const flt = (yIdx >= 0 ? args[yIdx + 1] : args.join(' ')).toLowerCase();
        const pkts = db.prepare('SELECT * FROM replayed_packets ORDER BY id').all() as unknown as ReplayedPacket[];
        const matched = pkts.filter((p) => {
          if (flt.includes('http')) return p.protocol.toLowerCase() === 'http';
          if (flt.includes('syn')) return p.flags.includes('S');
          if (flt.includes('4444')) return p.dst_port === 4444;
          if (flt.includes('10.13.37.20')) return p.dst_ip === '10.13.37.20';
          return true;
        });
        out.push({ text: `Wireshark display filter "${flt}" matched ${matched.length} frame(s):`, tone: 'info' });
        matched.slice(0, 8).forEach((p) => out.push({ text: `${p.src_ip} -> ${p.dst_ip}:${p.dst_port} [${p.protocol}] ${p.label}`, tone: p.is_attack ? 'warn' : 'default' }));
        collect('bonus_wireshark');
        break;
      }
      case 'zeek-sim': {
        out.push({ text: 'ts           orig_h       resp_h       resp_p  proto  note', tone: 'info' });
        out.push({ text: '1703624531   10.13.37.99  10.13.37.20  22      tcp    SYN_ONLY sweep\n1703624922   10.13.37.99  10.13.37.30  80      http   GET /users?id=1 UNION\n1703625269   10.13.37.50  10.13.37.99  4444    tcp    long-lived reverse shell', tone: 'warn' });
        collect('bonus_zeek');
        break;
      }
      case 'siem': {
        const q = args.join(' ');
        if (!q) {
          out.push({ text: 'Usage: siem "SecurityEvent | where severity == HIGH"', tone: 'warn' });
          break;
        }
        const logs = db.prepare('SELECT * FROM server_logs ORDER BY created_at').all() as unknown as ServerLogRow[];
        const res = queryLogsKql(logs, q);
        if (res.error) {
          out.push({ text: res.error, tone: 'err' });
        } else if (res.summary) {
          out.push({ text: 'Aggregation results:', tone: 'accent' });
          for (const s of res.summary) out.push({ text: `${s.key.padEnd(16, ' ')} ${s.count}`, tone: 'ok' });
          collect('siem_summarize');
        } else {
          out.push({ text: `Matched ${res.rows.length} log event(s):`, tone: 'info' });
          for (const r of res.rows) {
            out.push({ text: `${r.created_at} [${r.severity.padEnd(8, ' ')}] ${r.source_ip} ${r.mitre_ttp || '----'}  ${r.event_text}`, tone: r.severity === 'CRITICAL' ? 'err' : r.severity === 'HIGH' ? 'warn' : 'default' });
          }
          if (/severity\s*==\s*"?high"?/i.test(q)) collect('siem_high');
          if (/10\.13\.37\.99/.test(q)) collect('siem_attacker_ip');
        }
        break;
      }
      case 'splunk-sim': {
        const q = args.join(' ');
        const logs = db.prepare('SELECT * FROM server_logs ORDER BY created_at').all() as unknown as ServerLogRow[];
        const res = queryLogsSpl(logs, q);
        if (res.summary) {
          out.push({ text: 'SPL stats count:', tone: 'accent' });
          for (const s of res.summary) out.push({ text: `${s.key.padEnd(16, ' ')} ${s.count}`, tone: 'ok' });
        } else {
          res.rows.slice(0, 10).forEach((r) => out.push({ text: `${r.created_at} [${r.severity}] ${r.mitre_ttp || ''} ${r.event_text}`, tone: 'default' }));
        }
        collect('bonus_splunk');
        break;
      }
      case 'mitre': {
        const sub = (args[0] || '').toUpperCase();
        const catalog: Record<string, string> = {
          T1046: 'T1046 — Network Service Discovery: adversaries scan ports/hosts (nmap/nbtscan). Mitigation: network segmentation, IDS rate alerts.',
          T1190: 'T1190 — Exploit Public-Facing Application: SQLi, LFI, JWT bypass. Mitigation: parameterized queries, input validation, WAF.',
          T1059: 'T1059 — Command and Scripting Interpreter: reverse shells, malicious PowerShell/macros. Mitigation: egress filtering, script block logging.',
          T1068: 'T1068 — Exploitation for Privilege Escalation: SUID, writable cron, sudo escapes. Mitigation: least privilege, patch SLAs.',
        };
        if (sub === 'TIMELINE') {
          const seq = (args[1] || '').toUpperCase().replace(/\s+/g, '');
          if (seq.includes('T1046') && seq.includes('T1190') && seq.includes('T1059') && seq.includes('T1068')) {
            out.push({ text: `ATT&CK incident timeline verified: ${seq}`, tone: 'ok' });
            collect('mitre_timeline_done');
          } else {
            out.push({ text: 'Include all four techniques in order: T1046,T1190,T1059,T1068', tone: 'warn' });
          }
        } else if (catalog[sub]) {
          out.push({ text: catalog[sub], tone: 'info' });
          collect('mitre_lookup');
        } else {
          out.push({ text: 'Usage: mitre <T1046|T1190|T1059|T1068|timeline T1046,T1190,T1059,T1068>', tone: 'warn' });
        }
        break;
      }
      case 'triage': {
        const sub = (args[0] || '').toLowerCase();
        const id = Number(args[1] || '1');
        if (sub === 'list') {
          const rows = db.prepare('SELECT id, sample_name, verdict, file_type, is_contained FROM malware_samples ORDER BY id').all() as Array<{ id: number; sample_name: string; verdict: string; file_type: string; is_contained: number }>;
          for (const r of rows) out.push({ text: `#${r.id}  ${r.sample_name}  [${r.verdict.toUpperCase()}]${r.is_contained ? ' [CONTAINED]' : ''}  — ${r.file_type}`, tone: r.verdict === 'malicious' ? 'warn' : 'ok' });
          collect('triage_list');
        } else if (sub === 'strings' || sub === 'behavior' || sub === 'iocs') {
          const s = db.prepare('SELECT * FROM malware_samples WHERE id = ?').get(id) as Record<string, string | number> | undefined;
          if (!s) {
            out.push({ text: `Sample #${id} not found.`, tone: 'err' });
            break;
          }
          if (sub === 'strings') out.push({ text: JSON.parse(String(s.strings_json)).join('\n'), tone: 'code' });
          if (sub === 'behavior') {
            const bt = JSON.parse(String(s.behavior_tree_json)) as Array<{ step: number; process: string; action: string }>;
            bt.forEach((b) => out.push({ text: `${b.step}. ${b.process} -> ${b.action}`, tone: 'warn' }));
          }
          if (sub === 'iocs') {
            out.push({ text: JSON.stringify(JSON.parse(String(s.iocs_json)), null, 2), tone: 'info' });
            collect('triage_iocs');
          }
        } else if (sub === 'contain') {
          const action = args[2] || 'isolate';
          db.prepare('UPDATE malware_samples SET is_contained = 1 WHERE id = ?').run(id);
          out.push({ text: `Containment action '${action}' executed on sample #${id} (endpoint isolated, C2 blocked, creds scheduled for rotation).`, tone: 'ok' });
          collect('sample_contained');
        } else if (sub === 'open') {
          openInspectorTab = 'malware';
          out.push({ text: 'Opened Inspector -> Malware Triage.', tone: 'ok' });
        } else {
          out.push({ text: 'Usage: triage <list|strings <id>|behavior <id>|iocs <id>|contain <id> <action>|open>', tone: 'warn' });
        }
        break;
      }
      case 'virustotal-sim': {
        const key = args[0] || '1';
        const s = db.prepare('SELECT * FROM malware_samples WHERE id = ? OR md5 = ? OR sha256 = ?').get(Number(key) || -1, key, key) as { sample_name: string; verdict: string; sha256: string } | undefined;
        if (!s) {
          out.push({ text: 'No seeded mock hash matched. Try `virustotal-sim 1`.', tone: 'warn' });
          break;
        }
        out.push({ text: `VT-sim Report: ${s.sample_name}\nVerdict: ${s.verdict.toUpperCase()} (${s.verdict === 'malicious' ? '54/70 mock engines flagged' : '0/70 engines flagged'})\nSHA256: ${s.sha256}`, tone: s.verdict === 'malicious' ? 'err' : 'ok' });
        collect('vt_lookup');
        break;
      }
      case 'oledump-sim': {
        const id = Number(args[0] || '1');
        const s = db.prepare('SELECT sample_name, macro_text FROM malware_samples WHERE id = ?').get(id) as { sample_name: string; macro_text: string } | undefined;
        if (!s) {
          out.push({ text: `Sample #${id} not found.`, tone: 'err' });
          break;
        }
        out.push({ text: `OLE Streams for ${s.sample_name} (inert text metadata):`, tone: 'info' });
        out.push({ text: s.macro_text, tone: 'code' });
        collect('oledump_done');
        break;
      }
      case 'yara-sim': {
        const tIdx = args.indexOf('--test');
        const rule = tIdx >= 0 ? args.slice(tIdx + 1).join(' ') : args.join(' ');
        const samples = db.prepare('SELECT id, sample_name, strings_json, macro_text, verdict FROM malware_samples').all() as Array<{ id: number; sample_name: string; strings_json: string; macro_text: string; verdict: string }>;
        const res = evaluateYaraRule(rule, samples);
        if (!res.valid) out.push({ text: res.error || 'Invalid YARA rule', tone: 'err' });
        else {
          out.push({ text: `YARA matched: ${res.matchedSamples.join(', ') || '(none)'}  |  FP: ${res.falsePositives.length}`, tone: res.passed ? 'ok' : 'warn' });
          if (res.passed) collect('bonus_yara');
        }
        break;
      }
      case 'volatility-sim': {
        const s = db.prepare('SELECT memory_dump_text FROM malware_samples WHERE id = 1').get() as { memory_dump_text: string };
        out.push({ text: s.memory_dump_text, tone: 'code' });
        collect('bonus_volatility');
        break;
      }
      case 'ghidra-sim': {
        const id = Number(args[1] || '1');
        const s = db.prepare('SELECT disasm_text FROM malware_samples WHERE id = ?').get(id) as { disasm_text: string } | undefined;
        out.push({ text: s?.disasm_text || 'No disassembly for sample.', tone: 'code' });
        collect('bonus_ghidra');
        break;
      }
      case 'autopsy-sim': {
        const id = Number(args[1] || '1');
        const s = db.prepare('SELECT timeline_json FROM malware_samples WHERE id = ?').get(id) as { timeline_json: string } | undefined;
        const tl = JSON.parse(s?.timeline_json || '[]') as Array<{ ts: string; artifact: string }>;
        tl.forEach((t) => out.push({ text: `${t.ts}  ${t.artifact}`, tone: 'default' }));
        collect('bonus_autopsy');
        break;
      }
      case 'clearlogs': {
        const compCount = (db.prepare('SELECT COUNT(*) AS cnt FROM nodes WHERE is_compromised = 1').get() as { cnt: number }).cnt;
        if (compCount === 0) {
          out.push({ text: 'No compromised nodes available to clear logs on.', tone: 'warn' });
        } else {
          traceDelta -= 20;
          out.push({ text: 'Simulated local logs cleared (-20 trace).', tone: 'ok' });
          out.push({ text: 'Defender note: SIEM log-gap alerts and Event ID 1102 flag real-world log tampering immediately.', tone: 'info' });
        }
        break;
      }
      case 'upgrade': {
        const which = (args[0] || '').toLowerCase();
        const st = getPlayerState(db);
        if (which !== 'cpu' && which !== 'ram') {
          out.push({ text: 'Usage: upgrade <cpu|ram>', tone: 'warn' });
          break;
        }
        const cur = which === 'cpu' ? st.cpu_level : st.ram_level;
        if (cur >= 5) {
          out.push({ text: `${which.toUpperCase()} is already at maximum level 5.`, tone: 'info' });
          break;
        }
        const cost = 120 * cur;
        if (st.credits < cost) {
          out.push({ text: `Insufficient credits (${st.credits}/${cost} needed). Complete missions or bonus drills.`, tone: 'err' });
          break;
        }
        const col = which === 'cpu' ? 'cpu_level' : 'ram_level';
        db.prepare(`UPDATE player_state SET credits = credits - ?, ${col} = ${col} + 1 WHERE id = 1`).run(cost);
        out.push({ text: `Upgraded ${which.toUpperCase()} to Level ${cur + 1}/5 (-${cost} credits).`, tone: 'ok' });
        break;
      }
      case 'sandbox': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'on') {
          db.prepare('UPDATE player_state SET sandbox_mode = 1 WHERE id = 1').run();
          out.push({ text: 'Sandbox Unlock ON — all 12 stages open for practice (no campaign XP awarded for locked stages).', tone: 'ok' });
        } else if (sub === 'off') {
          db.prepare('UPDATE player_state SET sandbox_mode = 0 WHERE id = 1').run();
          out.push({ text: 'Sandbox Unlock OFF — standard progression restored.', tone: 'info' });
        } else {
          out.push({ text: 'Usage: sandbox <on|off|new>  (`sandbox new` generates a fictional company network)', tone: 'warn' });
        }
        break;
      }
      case 'patch':
      case 'firewall': {
        if (cmd === 'firewall' && args[0] === 'deny' && args[1] === 'egress') {
          const port = Number(args[2] || '4444');
          db.prepare('UPDATE ports SET is_patched = 1, state = ? WHERE port_number = ?').run('filtered', port);
          out.push({ text: `Egress rule applied: DENY outbound TCP/${port}. Reverse shells blocked.`, tone: 'ok' });
          if (port === 4444) collect('egress_4444_blocked');
          break;
        }
        const targetType = (args[0] || '').toLowerCase();
        if (targetType === 'port' || (cmd === 'firewall' && targetType === 'deny')) {
          const ip = cmd === 'firewall' ? args[1] : args[1];
          const port = Number(cmd === 'firewall' ? args[2] : args[2]);
          const node = db.prepare('SELECT id FROM nodes WHERE ip_address = ?').get(ip) as { id: number } | undefined;
          if (!node || !port) {
            out.push({ text: `Usage: ${cmd === 'firewall' ? 'firewall deny <ip> <port>' : 'patch port <ip> <port>'}`, tone: 'warn' });
            break;
          }
          db.prepare("UPDATE ports SET is_patched = 1, state = 'filtered' WHERE node_id = ? AND port_number = ?").run(node.id, port);
          out.push({ text: `Closed/filtered ${ip}:${port}.`, tone: 'ok' });
          if (ip === '10.13.37.20' && (port === 21 || port === 23)) collect('patch_stage2_port');
        } else if (targetType === 'web-auth') {
          out.push({ text: 'Applied JWT algorithm allowlist (HS256/RS256 only, rejects alg:none) and context-aware output encoding.', tone: 'ok' });
          collect('patch_web_auth');
        } else if (targetType === 'sudo' || targetType === 'cron' || targetType === 'secrets') {
          db.prepare("UPDATE virtual_files SET permissions = '0755', owner = 'root' WHERE file_path IN ('/etc/cron.d/backup_job', '/opt/scripts/backup.sh')").run();
          out.push({ text: 'Hardened sudoers (removed NOPASSWD wildcard), locked cron script to root:root 0755, and scrubbed leaked secrets.', tone: 'ok' });
          collect('patch_sudo');
        } else if (targetType === 'imds') {
          db.prepare("UPDATE cloud_assets SET is_remediated = 1, is_public = 0 WHERE asset_type = 'ec2_metadata'").run();
          out.push({ text: 'Enforced IMDSv2 (HttpTokens: required) on metadata service.', tone: 'ok' });
          collect('patch_imds');
        } else if (targetType === 'cloud') {
          const name = args[1] || 'northstar-backups-public';
          db.prepare('UPDATE cloud_assets SET is_remediated = 1, is_public = 0 WHERE name = ?').run(name);
          out.push({ text: `Remediated cloud asset '${name}': public access blocked.`, tone: 'ok' });
        } else {
          out.push({ text: 'Usage: patch <port <ip> <p> | web-auth | sudo | imds | cloud <name>>', tone: 'warn' });
        }
        break;
      }
      case 'submit': {
        const kind = (args[0] || '').toLowerCase();
        const value = args.slice(1).join(' ');
        if (kind === 'hash') {
          const res = validatePasswordHashChoice(value);
          out.push({ text: res.feedback, tone: res.ok ? 'ok' : 'err' });
          if (res.ok) collect('submit_slow_hash');
        } else if (kind === 'sqli-fix') {
          const res = validateParameterizedFix(value);
          out.push({ text: res.feedback, tone: res.ok ? 'ok' : 'err' });
          if (res.ok) collect('sqli_param_fix');
        } else if (kind === 'lfi-fix') {
          const res = validateLfiDefense(value);
          out.push({ text: res.feedback, tone: res.ok ? 'ok' : 'err' });
          if (res.ok) collect('lfi_fix');
        } else {
          out.push({ text: 'Usage: submit <hash <algo> | sqli-fix "<query>" | lfi-fix "<code>">', tone: 'warn' });
        }
        break;
      }
      default: {
        out.push({ text: `Command not found: ${cmd}. Type \`help\` for available simulated commands.`, tone: 'err' });
      }
    }

    pipedText = out.map((l) => l.text).join('\n');
    if (isLast) lines.push(...out);
  }

  // Update trace meter & detect crossings
  const traceOutcome = traceDelta !== 0 ? adjustTrace(db, traceDelta) : { newTrace: getPlayerState(db).trace_level, crossed75: false, hit100: false };
  if (traceOutcome.hit100) {
    lines.push({ text: '[TRACE 100] Defenders locked down your session! Current mission reset; trace dropped to 50 (XP preserved).', tone: 'err' });
  } else if (traceOutcome.crossed75) {
    lines.push({ text: `[TRACE ${traceOutcome.newTrace}] Alert threshold exceeded (>75)! SOC defenders are responding.`, tone: 'warn' });
  }

  // Save command history (skip clear)
  if (!shouldClear) {
    const summary = lines[0]?.text?.slice(0, 120) || '';
    db.prepare('INSERT INTO command_history (command, output_summary, stage_number) VALUES (?, ?, ?)').run(
      input, summary, getPlayerState(db).current_stage
    );
  }

  return {
    lines,
    manPage,
    bars: bars.length > 0 ? bars : undefined,
    clear: shouldClear,
    completedMissions,
    completedBonuses,
    openInspectorTab,
    stateChanged: true,
    traceCrossed75: traceOutcome.crossed75,
    traceHit100: traceOutcome.hit100,
  };
}
