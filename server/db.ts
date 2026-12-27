import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BONUS_DRILLS_SEED,
  FLAG_STAGE1,
  FLAG_STAGE2,
  FLAG_STAGE3_XOR,
  FLAG_STAGE9_CLOUD,
  HASH_STAGE3_MD5,
  HASH_STAGE3_RULE,
  HASH_STAGE3_SHA256,
  MISSIONS_SEED,
  REPLAYED_PACKETS_SEED,
  RESOURCES_SEED,
  STAGES_SEED,
} from './seedData.ts';
import { MANUALS } from './engine/manuals.ts';
import { initSqliSandboxDb } from './sqliDb.ts';
import { DEFAULT_MAIN_DB_PATH } from './paths.ts';

export const DEFAULT_DB_PATH = DEFAULT_MAIN_DB_PATH;

export function openDatabase(dbPath: string = DEFAULT_DB_PATH): DatabaseSync {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS worlds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_type TEXT NOT NULL CHECK (world_type IN ('campaign','procedural')),
      company_name TEXT NOT NULL,
      seed TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS player_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      handle TEXT NOT NULL DEFAULT 'operator',
      current_stage INTEGER NOT NULL DEFAULT 1 CHECK (current_stage BETWEEN 1 AND 12),
      xp INTEGER NOT NULL DEFAULT 0,
      credits INTEGER NOT NULL DEFAULT 100,
      cpu_level INTEGER NOT NULL DEFAULT 1 CHECK (cpu_level BETWEEN 1 AND 5),
      ram_level INTEGER NOT NULL DEFAULT 1 CHECK (ram_level BETWEEN 1 AND 5),
      trace_level INTEGER NOT NULL DEFAULT 0 CHECK (trace_level BETWEEN 0 AND 100),
      sandbox_mode INTEGER NOT NULL DEFAULT 0,
      active_world_id INTEGER NOT NULL DEFAULT 1,
      cwd TEXT NOT NULL DEFAULT '/home/operator',
      active_node_ip TEXT,
      last_alert_crossed INTEGER NOT NULL DEFAULT 0,
      tutorial_seen INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (active_world_id) REFERENCES worlds(id)
    );

    CREATE TABLE IF NOT EXISTS stages (
      stage_number INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      category TEXT NOT NULL,
      defensive_summary TEXT NOT NULL,
      extra_tools TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      verified INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tool_manuals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_number INTEGER NOT NULL DEFAULT 0,
      command_pattern TEXT NOT NULL,
      flag TEXT NOT NULL,
      description TEXT NOT NULL,
      example_usage TEXT NOT NULL,
      pro_tip TEXT NOT NULL,
      reference_only INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS stage_missions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_number INTEGER NOT NULL,
      step_order INTEGER NOT NULL CHECK (step_order BETWEEN 1 AND 5),
      mission_type TEXT NOT NULL,
      title TEXT NOT NULL,
      briefing TEXT NOT NULL,
      check_type TEXT NOT NULL,
      check_target TEXT NOT NULL,
      xp_reward INTEGER NOT NULL,
      credit_reward INTEGER NOT NULL,
      hint_1 TEXT NOT NULL,
      hint_2 TEXT NOT NULL,
      hint_3 TEXT NOT NULL,
      UNIQUE(stage_number, step_order),
      FOREIGN KEY (stage_number) REFERENCES stages(stage_number)
    );

    CREATE TABLE IF NOT EXISTS mission_progress (
      mission_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('locked','active','completed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      hints_used INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT,
      FOREIGN KEY (mission_id) REFERENCES stage_missions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bonus_drills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_number INTEGER NOT NULL,
      tool_name TEXT NOT NULL,
      track TEXT NOT NULL DEFAULT 'core',
      title TEXT NOT NULL,
      briefing TEXT NOT NULL,
      check_target TEXT NOT NULL UNIQUE,
      xp_reward INTEGER NOT NULL,
      credit_reward INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (stage_number) REFERENCES stages(stage_number)
    );

    CREATE TABLE IF NOT EXISTS command_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command TEXT NOT NULL,
      output_summary TEXT NOT NULL,
      stage_number INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS unlocked_tools (
      tool_name TEXT PRIMARY KEY,
      unlocked_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_id INTEGER NOT NULL,
      ip_address TEXT NOT NULL,
      hostname TEXT NOT NULL,
      os_type TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'server',
      stage_unlock INTEGER NOT NULL DEFAULT 1,
      is_discovered INTEGER NOT NULL DEFAULT 0,
      is_compromised INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (world_id) REFERENCES worlds(id) ON DELETE CASCADE,
      UNIQUE(world_id, ip_address)
    );

    CREATE TABLE IF NOT EXISTS ports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER NOT NULL,
      port_number INTEGER NOT NULL,
      protocol TEXT NOT NULL,
      state TEXT NOT NULL,
      service_name TEXT NOT NULL,
      banner_version TEXT NOT NULL,
      vuln_type TEXT,
      is_patched INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS virtual_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER,
      file_path TEXT NOT NULL UNIQUE,
      permissions TEXT NOT NULL,
      owner TEXT NOT NULL,
      content TEXT NOT NULL,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS server_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER,
      source_ip TEXT NOT NULL,
      log_source TEXT NOT NULL,
      severity TEXT NOT NULL,
      event_text TEXT NOT NULL,
      mitre_ttp TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS player_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      engine TEXT NOT NULL DEFAULT 'suricata',
      rule_text TEXT NOT NULL,
      last_tp INTEGER NOT NULL DEFAULT 0,
      last_fp INTEGER NOT NULL DEFAULT 0,
      last_fn INTEGER NOT NULL DEFAULT 0,
      last_status TEXT NOT NULL DEFAULT 'untested',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cloud_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_type TEXT NOT NULL,
      name TEXT NOT NULL UNIQUE,
      region TEXT NOT NULL,
      is_public INTEGER NOT NULL DEFAULT 0,
      policy_json TEXT NOT NULL,
      findings TEXT NOT NULL,
      is_remediated INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS malware_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sample_name TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      md5 TEXT NOT NULL,
      file_type TEXT NOT NULL,
      verdict TEXT NOT NULL,
      strings_json TEXT NOT NULL,
      macro_text TEXT NOT NULL,
      behavior_tree_json TEXT NOT NULL,
      iocs_json TEXT NOT NULL,
      disasm_text TEXT NOT NULL,
      memory_dump_text TEXT NOT NULL,
      timeline_json TEXT NOT NULL,
      is_contained INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS wireless_aps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bssid TEXT NOT NULL UNIQUE,
      essid TEXT NOT NULL,
      channel INTEGER NOT NULL,
      encryption TEXT NOT NULL,
      wps_enabled INTEGER NOT NULL DEFAULT 0,
      signal_dbm INTEGER NOT NULL,
      is_rogue INTEGER NOT NULL DEFAULT 0,
      handshake_captured INTEGER NOT NULL DEFAULT 0,
      cracked_key TEXT,
      notes TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wireless_clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ap_id INTEGER NOT NULL,
      station_mac TEXT NOT NULL,
      vendor TEXT NOT NULL,
      signal_dbm INTEGER NOT NULL,
      FOREIGN KEY (ap_id) REFERENCES wireless_aps(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS replayed_packets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      src_ip TEXT NOT NULL,
      dst_ip TEXT NOT NULL,
      dst_port INTEGER NOT NULL,
      protocol TEXT NOT NULL,
      flags TEXT NOT NULL,
      stage_source INTEGER NOT NULL,
      is_attack INTEGER NOT NULL,
      payload TEXT NOT NULL,
      label TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS soc_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      source TEXT NOT NULL,
      trace_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS session_flags (
      flag_key TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function seedDatabase(db: DatabaseSync): void {
  const existingStageCount = (db.prepare('SELECT COUNT(*) AS cnt FROM stages').get() as { cnt: number }).cnt;
  if (existingStageCount > 0) return; // Idempotent guard

  // Seed default campaign world
  const worldRes = db
    .prepare('INSERT INTO worlds (world_type, company_name, seed, summary) VALUES (?, ?, ?, ?)')
    .run('campaign', 'Northstar Corp', 'northstar-2026-core', 'Fictional enterprise lab subnet 10.13.37.0/24 with web portal, file server, legacy FTP host, and simulated cloud metadata.');
  const worldId = Number(worldRes.lastInsertRowid);

  // Seed player_state
  db.prepare(
    'INSERT INTO player_state (id, handle, current_stage, xp, credits, cpu_level, ram_level, trace_level, active_world_id, cwd) VALUES (1, ?, 1, 0, 140, 1, 1, 0, ?, ?)'
  ).run('operator', worldId, '/home/operator');

  // Seed stages
  const insStage = db.prepare(
    'INSERT INTO stages (stage_number, title, tool_name, category, defensive_summary, extra_tools) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const s of STAGES_SEED) {
    insStage.run(s.stage_number, s.title, s.tool_name, s.category, s.defensive_summary, s.extra_tools);
  }

  // Seed resources
  const insRes = db.prepare(
    'INSERT INTO resources (stage_number, title, url, verified, summary) VALUES (?, ?, ?, ?, ?)'
  );
  for (const r of RESOURCES_SEED) {
    insRes.run(r.stage, r.title, r.url, r.verified, r.summary);
  }

  // Seed tool_manuals
  const insMan = db.prepare(
    'INSERT INTO tool_manuals (stage_number, command_pattern, flag, description, example_usage, pro_tip, reference_only) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const [tool, man] of Object.entries(MANUALS)) {
    for (const sec of man.sections) {
      insMan.run(0, tool, sec.flag, sec.description, sec.example, man.proTip, sec.referenceOnly ? 1 : 0);
    }
  }

  // Seed missions & progress
  const insMission = db.prepare(`
    INSERT INTO stage_missions
    (stage_number, step_order, mission_type, title, briefing, check_type, check_target, xp_reward, credit_reward, hint_1, hint_2, hint_3)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insProg = db.prepare(
    'INSERT INTO mission_progress (mission_id, status, attempts, hints_used) VALUES (?, ?, 0, 0)'
  );
  for (const m of MISSIONS_SEED) {
    const res = insMission.run(
      m.stage, m.order, m.type, m.title, m.briefing, m.check_type, m.check_target, m.xp, m.credits, m.h1, m.h2, m.h3
    );
    const status = m.stage === 1 && m.order === 1 ? 'active' : 'locked';
    insProg.run(Number(res.lastInsertRowid), status);
  }

  // Seed bonus drills & wireless track
  const insBonus = db.prepare(`
    INSERT INTO bonus_drills (stage_number, tool_name, track, title, briefing, check_target, xp_reward, credit_reward)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const b of BONUS_DRILLS_SEED) {
    insBonus.run(b.stage, b.tool, b.track, b.title, b.briefing, b.target, b.xp, b.credits);
  }

  // Seed unlocked starter tools
  const insUnlock = db.prepare('INSERT OR IGNORE INTO unlocked_tools (tool_name) VALUES (?)');
  for (const t of ['ls', 'cd', 'cat', 'grep', 'find', 'chmod', 'ss', 'ps', 'ssh', 'man', 'cheatsheet', 'help', 'mentor']) {
    insUnlock.run(t);
  }

  // Seed nodes in 10.13.37.0/24 + simulated IMDS metadata node
  const insNode = db.prepare(
    'INSERT INTO nodes (world_id, ip_address, hostname, os_type, role, stage_unlock, is_discovered, is_compromised) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const n1 = Number(insNode.run(worldId, '10.13.37.10', 'cf-workstation', 'Linux 6.6 LTS', 'workstation', 1, 1, 1).lastInsertRowid);
  const n2 = Number(insNode.run(worldId, '10.13.37.20', 'ns-legacy-01', 'Linux 5.15', 'legacy', 2, 1, 0).lastInsertRowid);
  const n3 = Number(insNode.run(worldId, '10.13.37.25', 'ns-smb-fs01', 'Windows Server 2019 (sim)', 'fileserver', 2, 0, 0).lastInsertRowid);
  const n4 = Number(insNode.run(worldId, '10.13.37.30', 'ns-portal-web', 'Ubuntu 22.04 LTS', 'webapp', 4, 1, 0).lastInsertRowid);
  const n5 = Number(insNode.run(worldId, '10.13.37.40', 'ns-docs-app', 'Debian 12', 'webapp', 6, 0, 0).lastInsertRowid);
  const n6 = Number(insNode.run(worldId, '10.13.37.50', 'ns-ftp-edge', 'Linux 4.19', 'edge', 7, 0, 0).lastInsertRowid);
  const n7 = Number(insNode.run(worldId, '10.13.37.60', 'ns-cron-host', 'Ubuntu 22.04 LTS', 'internal', 8, 0, 0).lastInsertRowid);
  const n8 = Number(insNode.run(worldId, '169.254.169.254', 'imds-metadata-sim', 'Cloud Metadata (text only)', 'cloud', 9, 1, 0).lastInsertRowid);

  // Seed ports
  const insPort = db.prepare(
    'INSERT INTO ports (node_id, port_number, protocol, state, service_name, banner_version, vuln_type, is_patched) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
  );
  insPort.run(n1, 22, 'tcp', 'open', 'ssh', 'OpenSSH 9.6p1', null);
  insPort.run(n2, 21, 'tcp', 'open', 'ftp', 'vsftpd 2.3.4', 'CVE-2011-2523 backdoor (sim)');
  insPort.run(n2, 22, 'tcp', 'open', 'ssh', 'OpenSSH 8.9p1', null);
  insPort.run(n2, 23, 'tcp', 'open', 'telnet', 'Linux telnetd', 'Cleartext legacy admin service');
  insPort.run(n2, 80, 'tcp', 'open', 'http', 'nginx 1.18.0', 'Outdated banner leak');
  insPort.run(n3, 139, 'tcp', 'open', 'netbios-ssn', 'Samba 4.13', 'NetBIOS exposure');
  insPort.run(n3, 445, 'tcp', 'open', 'microsoft-ds', 'SMBv2 (signing disabled)', 'SMB relay risk');
  insPort.run(n4, 80, 'tcp', 'open', 'http', 'Northstar Portal 1.4', 'JWT alg:none & SQLi lab');
  insPort.run(n4, 443, 'tcp', 'open', 'https', 'nginx TLS 1.3', 'Missing CSP header');
  insPort.run(n5, 80, 'tcp', 'open', 'http', 'Apache 2.4.52', 'Path traversal / LFI');
  insPort.run(n6, 21, 'tcp', 'open', 'ftp', 'vsftpd 2.3.4', 'Simulated remote shell lab');
  insPort.run(n6, 4444, 'tcp', 'filtered', 'shell', 'Egress demo port', 'Outbound reverse shell channel');
  insPort.run(n7, 22, 'tcp', 'open', 'ssh', 'OpenSSH 8.9p1', 'Weak sudoers / writable cron');
  insPort.run(n8, 80, 'tcp', 'open', 'http', 'IMDSv1 (simulated text)', 'Session token not enforced');

  // Seed virtual filesystem
  const insFile = db.prepare(
    'INSERT INTO virtual_files (node_id, file_path, permissions, owner, content, is_hidden) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insFile.run(n1, '/home/operator/README.txt', '0644', 'operator', 'Welcome to CyberForge: Zero-to-Root.\nAll targets live strictly in 10.13.37.0/24.\nType `help` or `stages` to get started.\nCheck hidden files in this folder with ls -la.', 0);
  insFile.run(n1, '/home/operator/.hidden_note', '0600', 'operator', `BRIEFING TOKEN: ${FLAG_STAGE1}\nReminder: Audit /home/operator/secrets.env — its octal mode looks dangerously wide (0777).\nRecon target IP: 10.13.37.20`, 1);
  insFile.run(n1, '/home/operator/secrets.env', '0777', 'operator', 'PORTAL_DEMO_KEY=demo_not_real\nCRYPTO_XOR_HINT=try crypto ecb-vs-cbc\n# Tighten permissions with: chmod 600 /home/operator/secrets.env', 0);
  insFile.run(n1, '/home/operator/leaked.hashes', '0600', 'operator', `${HASH_STAGE3_MD5}\n${HASH_STAGE3_RULE}\n${HASH_STAGE3_SHA256}`, 0);
  insFile.run(n1, '/home/operator/.ssh/lab_key', '0600', 'operator', '-----BEGIN SIMULATED OPENSSH KEY-----\nNOT_A_REAL_KEY_CYBERFORGE_LAB_ONLY\n-----END SIMULATED OPENSSH KEY-----', 1);
  insFile.run(n1, '/home/operator/crypto_notes.txt', '0644', 'operator', `Encoded flag: Q0Z7QjY0X04wVF8zTkNSWVBUfQ==\nMD5 sample: ${HASH_STAGE3_MD5}\nMutated MD5: ${HASH_STAGE3_RULE}\nSHA-256 sample: ${HASH_STAGE3_SHA256}\nXOR ref: ${FLAG_STAGE3_XOR}`, 0);
  insFile.run(n1, '/var/log/boot_audit.log', '0644', 'root', `[INFO] sshd listening on 10.13.37.10:22\n[WARN] world-writable file detected: /home/operator/secrets.env\n[AUDIT] operator_token=${FLAG_STAGE2}\n[INFO] firewall baseline active`, 0);
  insFile.run(n1, '/etc/cron.d/backup_job', '0777', 'root', '*/5 * * * * root /opt/scripts/backup.sh  # WRITABLE CRON FINDING (Stage 8)', 0);
  insFile.run(n1, '/opt/scripts/backup.sh', '0777', 'operator', '#!/bin/sh\n# Simulated writable script executed by root cron\necho "running backup"', 0);
  insFile.run(n1, '/usr/local/bin/legacy_ping', '4755', 'root', 'SIMULATED_SUID_BINARY: owned by root with SUID bit set (4755)', 0);

  // Seed server_logs for Stage 11 SIEM & MITRE
  const insLog = db.prepare(
    'INSERT INTO server_logs (node_id, source_ip, log_source, severity, event_text, mitre_ttp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const logs = [
    [n2, '10.13.37.99', 'firewall', 'HIGH', 'Aggressive SYN port scan detected targeting 10.13.37.20 ports 1-1024', 'T1046', '2026-12-26 21:02:11'],
    [n2, '10.13.37.14', 'sshd', 'LOW', 'Accepted publickey for j.rivera from 10.13.37.14 port 51204', null, '2026-12-26 21:04:00'],
    [n4, '10.13.37.99', 'nginx', 'HIGH', 'SQLi UNION SELECT attempt on /users?id=1 against portal app', 'T1190', '2026-12-26 21:08:42'],
    [n4, '10.13.37.18', 'nginx', 'LOW', 'GET /dashboard 200 OK', null, '2026-12-26 21:09:10'],
    [n5, '10.13.37.99', 'apache', 'MEDIUM', 'Path traversal probe ....//etc/passwd blocked or logged', 'T1190', '2026-12-26 21:11:05'],
    [n6, '10.13.37.99', 'edr', 'CRITICAL', 'Outbound reverse shell beacon from vsftpd child to 10.13.37.99:4444', 'T1059', '2026-12-26 21:14:29'],
    [n7, '10.13.37.99', 'sudo', 'CRITICAL', 'Unauthorized privilege escalation attempt via writable cron /opt/scripts/backup.sh', 'T1068', '2026-12-26 21:19:53'],
    [n4, '10.13.37.12', 'app', 'LOW', 'Scheduled healthcheck OK', null, '2026-12-26 21:20:00'],
    [n3, '10.13.37.99', 'smb', 'MEDIUM', 'Anonymous SMB share enumeration from 10.13.37.99', 'T1046', '2026-12-26 21:03:45'],
    [n7, '10.13.37.15', 'cron', 'LOW', 'Routine logrotate completed', null, '2026-12-26 21:22:10'],
  ];
  for (const [nodeId, src, source, sev, text, ttp, ts] of logs) {
    insLog.run(nodeId, src, source, sev, text, ttp, ts);
  }

  // Seed replayed packets for Stage 10
  const insPkt = db.prepare(
    'INSERT INTO replayed_packets (src_ip, dst_ip, dst_port, protocol, flags, stage_source, is_attack, payload, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const p of REPLAYED_PACKETS_SEED) {
    insPkt.run(p.src, p.dst, p.port, p.proto, p.flags, p.stage, p.attack, p.payload, p.label);
  }

  // Seed cloud assets for Stage 9
  const insCloud = db.prepare(
    'INSERT INTO cloud_assets (asset_type, name, region, is_public, policy_json, findings, is_remediated) VALUES (?, ?, ?, ?, ?, ?, 0)'
  );
  insCloud.run(
    's3_bucket',
    'northstar-backups-public',
    'us-east-1',
    1,
    JSON.stringify({ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'arn:aws:s3:::northstar-backups-public/*' }, null, 2),
    `Public read enabled; contains deploy-notes.txt (${FLAG_STAGE9_CLOUD})`
  );
  insCloud.run(
    's3_bucket',
    'northstar-audit-logs-private',
    'us-east-1',
    0,
    JSON.stringify({ Effect: 'Deny', Principal: '*', Action: 's3:*', Condition: { Bool: { 'aws:SecureTransport': false } } }, null, 2),
    'Properly restricted with Block Public Access enabled.'
  );
  insCloud.run(
    'iam_policy',
    'PortalDevFullAdmin',
    'global',
    0,
    JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }] }, null, 2),
    'CRITICAL: Wildcard AdministratorAccess attached to web portal dev role.'
  );
  insCloud.run(
    'ec2_metadata',
    'imds-169-254-169-254',
    'us-east-1',
    1,
    JSON.stringify({ HttpTokens: 'optional', HttpEndpoint: 'enabled', Note: 'Simulated IMDSv1 text only' }, null, 2),
    'HIGH: IMDSv1 allows unauthenticated metadata credential queries via SSRF.'
  );

  // Seed inert malware samples for Stage 12
  const insMal = db.prepare(`
    INSERT INTO malware_samples
    (sample_name, sha256, md5, file_type, verdict, strings_json, macro_text, behavior_tree_json, iocs_json, disasm_text, memory_dump_text, timeline_json, is_contained)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);
  insMal.run(
    'Invoice_Q4_Northstar.docm (inert)',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'd41d8cd98f00b204e9800998ecf8427e',
    'OOXML Macro Document (Simulated Metadata)',
    'malicious',
    JSON.stringify(['AutoOpen', 'WScript.Shell', 'powershell -enc SQBFAFgA', 'http://c2.northstar-bad.invalid/beacon', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\Updater']),
    `Sub AutoOpen()\n  ' INERT EDUCATIONAL SAMPLE - NEVER EXECUTABLE\n  Dim sh As Object\n  Set sh = CreateObject("WScript.Shell")\n  sh.Run "powershell -NoP -W Hidden -enc <SIMULATED_BASE64>"\nEnd Sub`,
    JSON.stringify([
      { step: 1, process: 'winword.exe', action: 'Opens Invoice_Q4_Northstar.docm with macro trigger' },
      { step: 2, process: 'cmd.exe', action: 'Spawns scripted child from Office process' },
      { step: 3, process: 'powershell.exe', action: 'Attempts simulated HTTP beacon to c2.northstar-bad.invalid' },
      { step: 4, process: 'reg.exe', action: 'Writes Run key persistence entry "Updater"' },
    ]),
    JSON.stringify({
      domains: ['c2.northstar-bad.invalid'],
      ips: ['198.51.100.77'],
      registry: ['HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\Updater'],
      hash_tag: 'MockDocDropper.A',
    }),
    `00401000: push ebp\n00401001: mov ebp, esp\n00401003: call xor_decode_config  ; key = 0x4B (simulated)\n00401008: push "c2.northstar-bad.invalid"\n0040100D: call http_beacon_stub     ; inert mock reference`,
    `PID   PPID  ImageName        CommandLine\n1204  412   explorer.exe     C:\\Windows\\explorer.exe\n2840  1204  winword.exe      "Invoice_Q4_Northstar.docm"\n3112  2840  powershell.exe   powershell -NoP -enc <MOCK>`,
    JSON.stringify([
      { ts: '2026-12-26 19:10:02', artifact: 'Downloads\\Invoice_Q4_Northstar.docm written' },
      { ts: '2026-12-26 19:11:18', artifact: 'Office macro AutoOpen invoked (inert trace)' },
      { ts: '2026-12-26 19:11:24', artifact: 'DNS query c2.northstar-bad.invalid' },
      { ts: '2026-12-26 19:11:31', artifact: 'Run key Updater added for persistence' },
    ])
  );
  insMal.run(
    'Northstar_HealthCheck.exe (inert)',
    '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
    '4e4d6c332b6fe62a63afe56171fd3725',
    'PE32 Utility (Simulated Benign Baseline)',
    'benign',
    JSON.stringify(['Northstar Health Check', 'https://status.northstar-corp.sim', 'OK']),
    '(no macros present)',
    JSON.stringify([{ step: 1, process: 'Northstar_HealthCheck.exe', action: 'Logs local health OK and exits' }]),
    JSON.stringify({ domains: ['status.northstar-corp.sim'], ips: [], registry: [], hash_tag: 'CleanBaseline' }),
    '00401000: call check_service_status\n00401005: ret 0',
    'PID 900 Northstar_HealthCheck.exe (exited cleanly)',
    JSON.stringify([{ ts: '2026-12-26 08:00:00', artifact: 'Signed scheduled check completed' }])
  );

  // Seed wireless APs & clients for optional Wireless Track
  const insAp = db.prepare(
    'INSERT INTO wireless_aps (bssid, essid, channel, encryption, wps_enabled, signal_dbm, is_rogue, handshake_captured, cracked_key, notes) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)'
  );
  const ap1 = Number(insAp.run('AA:BB:CC:11:22:33', 'Northstar-Corp-WiFi', 6, 'WPA2-PSK', 0, -48, 0, 'Target lab AP for simulated handshake capture. Weak passphrase found in rockyou_mini.txt.').lastInsertRowid);
  const ap2 = Number(insAp.run('AA:BB:CC:44:55:66', 'Northstar-Guest', 11, 'WPA2-PSK', 1, -61, 0, 'WPS PIN enabled — vulnerable to brute-force rate weakness.').lastInsertRowid);
  insAp.run('DE:AD:BE:EF:00:09', 'Northstar-Corp-WiFi', 1, 'OPEN', 0, -39, 1, 'ALERT: Rogue evil-twin AP cloning corporate ESSID on channel 1!');

  const insClient = db.prepare('INSERT INTO wireless_clients (ap_id, station_mac, vendor, signal_dbm) VALUES (?, ?, ?, ?)');
  insClient.run(ap1, '52:54:00:12:34:01', 'SimCorp Laptop', -52);
  insClient.run(ap1, '52:54:00:12:34:02', 'SimPhone Device', -59);
  insClient.run(ap2, '52:54:00:99:88:11', 'Visitor Tablet', -67);
}

export function resetAllDatabases(
  mainDbPath: string = DEFAULT_DB_PATH,
  sqliDbPath?: string
): DatabaseSync {
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${mainDbPath}${suffix}`;
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  initSqliSandboxDb(sqliDbPath, true);
  const db = openDatabase(mainDbPath);
  initSchema(db);
  seedDatabase(db);
  return db;
}

export function ensureInitialized(
  mainDbPath: string = DEFAULT_DB_PATH,
  sqliDbPath?: string
): DatabaseSync {
  initSqliSandboxDb(sqliDbPath, false);
  const db = openDatabase(mainDbPath);
  initSchema(db);
  seedDatabase(db);
  return db;
}
