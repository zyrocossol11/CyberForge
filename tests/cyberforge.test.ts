import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetAllDatabases } from '../server/db.ts';
import { executeCommand, getPlayerState, recordProgressAndCheck } from '../server/engine/commands.ts';
import { runIsolatedSqliQuery } from '../server/sqliDb.ts';
import { HASH_STAGE3_MD5, HASH_STAGE3_RULE } from '../server/seedData.ts';
import { askMentor, generateSandboxWorld } from '../server/gemini.ts';
import { evaluateIdsRule } from '../server/engine/evaluators.ts';
import { resolveDataDir } from '../server/paths.ts';

function makeTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberforge-test-'));
  return {
    dir,
    mainDb: path.join(dir, 'main.sqlite'),
    sqliDb: path.join(dir, 'sqli.sqlite'),
  };
}

test('completes all 5 steps of all 12 stages from a clean database', async () => {
  const tmp = makeTempPaths();
  const db = resetAllDatabases(tmp.mainDb, tmp.sqliDb);
  const exec = (cmd: string) => executeCommand(db, cmd, { sqliDbPath: tmp.sqliDb });

  try {
    // Stage 1: Linux
    await exec('ls -la');
    await exec('cat .hidden_note');
    await exec('find / -perm 0777');
    await exec('cat /var/log/boot_audit.log | grep CF{');
    await exec('chmod 600 /home/operator/secrets.env');
    assert.equal(getPlayerState(db).current_stage, 2);

    // Stage 2: Recon
    await exec('nmap -sn 10.13.37.0/24');
    await exec('nmap -T2 -sV 10.13.37.20');
    await exec('nbtscan 10.13.37.0/24');
    await exec('nmap -T2 -sV --script=vuln 10.13.37.20');
    await exec('firewall deny 10.13.37.20 23');
    assert.equal(getPlayerState(db).current_stage, 3);

    // Stage 3: Crypto & Passwords
    await exec('crypto b64dec Q0Z7QjY0X04wVF8zTkNSWVBUfQ==');
    await exec('crypto ecb-vs-cbc');
    await exec(`hashcat-sim -m 0 ${HASH_STAGE3_MD5}`);
    await exec(`hashcat-sim -m 0 -r ${HASH_STAGE3_RULE}`);
    await exec('submit hash argon2id');
    assert.equal(getPlayerState(db).current_stage, 4);

    // Stage 4: Web & Auth (Boss Lab simulated via direct xss_sandbox_tested flag matching /api/xss/test)
    await exec('curl -i http://10.13.37.30/');
    await exec('burp-sim jwt eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJ1c2VyIjoiZ3Vlc3QiLCJyb2xlIjoiYWRtaW4ifQ.');
    await exec('burp-sim intruder /api/v1');
    recordProgressAndCheck(db, 'xss_sandbox_tested');
    await exec('patch web-auth');
    assert.equal(getPlayerState(db).current_stage, 5);

    // Stage 5: SQL Injection (isolated real SQLite!)
    await exec(`sqli-console --login "admin' OR '1'='1' --" "x"`);
    await exec('sqlmap-sim -u "http://10.13.37.30/users?id=1" --tables');
    await exec('sqli-console "SELECT id, username, role, secret_note FROM sandbox_vuln_app_users"');
    await exec('sqli-console "SELECT id, sku, name, category FROM sandbox_products UNION SELECT id, username, role, secret_note FROM sandbox_vuln_app_users"');
    await exec('submit sqli-fix "SELECT id, username FROM sandbox_vuln_app_users WHERE username = ?"');
    assert.equal(getPlayerState(db).current_stage, 6);

    // Stage 6: Fuzzing & LFI
    await exec('ffuf-sim -u http://10.13.37.40/FUZZ');
    await exec('lfi-probe --path ../../etc/passwd');
    await exec('lfi-probe --path ....//....//etc/passwd');
    await exec('lfi-probe --path ....//....//var/log/access.log');
    await exec('submit lfi-fix "const p = path.resolve(base, name); if (!p.startsWith(allowlist)) throw Error()"');
    assert.equal(getPlayerState(db).current_stage, 7);

    // Stage 7: Exploitation & Shells
    await exec('msfconsole-sim search vsftpd');
    await exec('msfconsole-sim use exploit/unix/ftp/vsftpd_234_backdoor');
    await exec('msfconsole-sim set RHOSTS 10.13.37.50');
    await exec('nc -lvnp 4444');
    await exec('msfconsole-sim exploit');
    await exec('firewall deny egress 4444');
    assert.equal(getPlayerState(db).current_stage, 8);

    // Stage 8: Linux PrivEsc
    await exec('sudo -l');
    await exec('linpeas-sim --suid');
    await exec('linpeas-sim --cron');
    await exec('linpeas-sim --secrets');
    await exec('patch sudo');
    assert.equal(getPlayerState(db).current_stage, 9);

    // Stage 9: Cloud
    await exec('aws-sim s3 ls');
    await exec('aws-sim s3 read northstar-backups-public/deploy-notes.txt');
    await exec('aws-sim iam list');
    await exec('aws-sim imds');
    await exec('patch imds');
    assert.equal(getPlayerState(db).current_stage, 10);

    // Stage 10: Packet Analysis & IDS
    await exec('tcpdump-sim --filter all');
    await exec('tcpdump-sim --filter sqli');
    await exec('tcpdump-sim --filter shell');
    await exec('suricata --test "alert http any any -> any any (msg:\\"SQLi\\"; content:\\"UNION SELECT\\"; sid:1000001;)"');
    assert.equal(getPlayerState(db).current_stage, 11);

    // Stage 11: SIEM & MITRE
    await exec('siem "SecurityEvent | where severity == HIGH"');
    await exec('siem "SecurityEvent | summarize count() by mitre_ttp"');
    await exec('mitre T1190');
    await exec('siem "SecurityEvent | where source_ip == 10.13.37.99"');
    await exec('mitre timeline T1046,T1190,T1059,T1068');
    assert.equal(getPlayerState(db).current_stage, 12);

    // Stage 12: Malware Triage
    await exec('triage list');
    await exec('oledump-sim 1');
    await exec('virustotal-sim 1');
    await exec('triage iocs 1');
    await exec('triage contain 1 isolate');

    const doneCount = (db.prepare("SELECT COUNT(*) AS cnt FROM mission_progress WHERE status = 'completed'").get() as { cnt: number }).cnt;
    assert.equal(doneCount, 60, `Expected all 60 missions completed, got ${doneCount}`);
    assert.ok(getPlayerState(db).xp > 4000);
  } finally {
    db.close();
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('neutralizes shell injection and rejects unsupported flags', async () => {
  const tmp = makeTempPaths();
  const db = resetAllDatabases(tmp.mainDb, tmp.sqliDb);
  try {
    const markerFile = path.join(tmp.dir, 'should_not_exist');
    const r1 = await executeCommand(db, `ls $(touch ${markerFile})`, { sqliDbPath: tmp.sqliDb });
    assert.equal(fs.existsSync(markerFile), false);
    assert.match(r1.lines[0].text, /Blocked shell substitution/i);

    const r2 = await executeCommand(db, 'nmap --not-a-real-flag 10.13.37.20', { sqliDbPath: tmp.sqliDb });
    assert.match(r2.lines[0].text, /unsupported option/i);

    const r3 = await executeCommand(db, 'ls -Z', { sqliDbPath: tmp.sqliDb });
    assert.match(r3.lines[0].text, /unsupported option/i);
  } finally {
    db.close();
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('isolates Stage 5 SQLi sandbox against ATTACH, PRAGMA, writes, engine tables, and runaway CTE', async () => {
  const tmp = makeTempPaths();
  const db = resetAllDatabases(tmp.mainDb, tmp.sqliDb);
  try {
    const rAttach = await runIsolatedSqliQuery(`ATTACH DATABASE '${tmp.mainDb}' AS eng`, tmp.sqliDb);
    assert.equal(rAttach.ok, false);
    assert.match(rAttach.error || '', /ATTACH/i);

    const rPragma = await runIsolatedSqliQuery('PRAGMA table_info(sandbox_vuln_app_users)', tmp.sqliDb);
    assert.equal(rPragma.ok, false);
    assert.match(rPragma.error || '', /PRAGMA/i);

    const rMulti = await runIsolatedSqliQuery('SELECT 1; DROP TABLE sandbox_vuln_app_users', tmp.sqliDb);
    assert.equal(rMulti.ok, false);

    const rWrite = await runIsolatedSqliQuery("DELETE FROM sandbox_vuln_app_users WHERE id = 1", tmp.sqliDb);
    assert.equal(rWrite.ok, false);

    const rEngine = await runIsolatedSqliQuery('SELECT * FROM player_state', tmp.sqliDb);
    assert.equal(rEngine.ok, false);

    const rSchema = await runIsolatedSqliQuery('SELECT name FROM sqlite_master', tmp.sqliDb);
    assert.equal(rSchema.ok, false);

    // Runaway recursive CTE must terminate cleanly within timeout
    const rDos = await runIsolatedSqliQuery(
      'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT COUNT(*) FROM c',
      tmp.sqliDb,
      300
    );
    assert.equal(rDos.ok, false);
    assert.match(rDos.error || '', /timeout/i);
  } finally {
    db.close();
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('tracks trace > 75 crossing, trace 100 reset (XP kept), bonus tools, wireless track, and offline Gemini fallbacks', async () => {
  const tmp = makeTempPaths();
  const db = resetAllDatabases(tmp.mainDb, tmp.sqliDb);
  const exec = (cmd: string) => executeCommand(db, cmd, { sqliDbPath: tmp.sqliDb });
  try {
    // Award XP first
    await exec('ls -la');
    const xpBefore = getPlayerState(db).xp;
    assert.ok(xpBefore > 0);

    // Aggressive -T5 scans push trace past 75 then to 100
    await exec('nmap -T5 -sT 10.13.37.20'); // +38
    const rCross = await exec('nmap -T5 -sT 10.13.37.20'); // +38 => 76 (>75)
    assert.equal(rCross.traceCrossed75, true);
    const rCap = await exec('nmap -T5 -sT 10.13.37.20'); // hits 100 -> drops to 50
    assert.equal(rCap.traceHit100, true);
    assert.equal(getPlayerState(db).trace_level, 50);
    assert.equal(getPlayerState(db).xp, xpBefore);

    // Bonus & Wireless Track
    await exec('airmon-ng start wlan0sim');
    await exec('airodump-ng wlan0mon');
    await exec('aireplay-ng --deauth 4 -a AA:BB:CC:11:22:33 wlan0mon');
    const rCrack = await exec('aircrack-ng -w rockyou_mini.txt -b AA:BB:CC:11:22:33');
    assert.match(rCrack.lines.map((l) => l.text).join('\n'), /KEY FOUND/i);
    assert.ok(getPlayerState(db).xp > xpBefore);

    // Offline fallbacks (no API key needed)
    const savedKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const m = await askMentor({
        question: 'stuck',
        stageNumber: 1,
        stageTitle: 'Linux',
        missionTitle: 'Dotfiles',
        missionBriefing: 'List hidden files',
        recentCommands: ['ls'],
        fallbackHints: ['h1', 'h2', 'h3'],
      });
      assert.equal(m.source, 'offline');
      const w = await generateSandboxWorld(0);
      assert.equal(w.source, 'offline');
      assert.ok(w.world.hosts.every((h) => h.ip_address.startsWith('10.13.37.')));
    } finally {
      if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey;
    }
  } finally {
    db.close();
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('respects case sensitivity unless nocase is set and resolves Vercel tmp data dir', () => {
  const packets = [
    {
      id: 1,
      src_ip: '10.13.37.99',
      dst_ip: '10.13.37.30',
      dst_port: 80,
      protocol: 'HTTP',
      flags: 'PA',
      stage_source: 5,
      is_attack: 1,
      payload: 'GET /users?id=1 UNION SELECT password FROM users',
      label: 'SQLi upper',
    },
    {
      id: 2,
      src_ip: '10.13.37.99',
      dst_ip: '10.13.37.30',
      dst_port: 80,
      protocol: 'HTTP',
      flags: 'PA',
      stage_source: 5,
      is_attack: 1,
      payload: 'GET /users?id=1 union select password from users',
      label: 'SQLi lower',
    },
  ];

  const caseSensitive = evaluateIdsRule(
    'alert http any any -> any any (msg:"SQLi"; content:"UNION SELECT"; sid:1000001;)',
    packets,
    'suricata'
  );
  assert.equal(caseSensitive.valid, true);
  assert.equal(caseSensitive.tp, 1);

  const caseInsensitive = evaluateIdsRule(
    'alert http any any -> any any (msg:"SQLi"; content:"UNION SELECT"; nocase; sid:1000002;)',
    packets,
    'suricata'
  );
  assert.equal(caseInsensitive.valid, true);
  assert.equal(caseInsensitive.tp, 2);

  const prevVercel = process.env.VERCEL;
  const prevDir = process.env.CYBERFORGE_DATA_DIR;
  try {
    delete process.env.CYBERFORGE_DATA_DIR;
    process.env.VERCEL = '1';
    assert.equal(resolveDataDir(), path.join(os.tmpdir(), 'cyberforge'));

    const custom = path.join(os.tmpdir(), 'cyberforge-custom');
    process.env.CYBERFORGE_DATA_DIR = custom;
    assert.equal(resolveDataDir(), path.resolve(custom));
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevDir === undefined) delete process.env.CYBERFORGE_DATA_DIR;
    else process.env.CYBERFORGE_DATA_DIR = prevDir;
  }
});

