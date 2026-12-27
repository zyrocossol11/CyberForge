import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { ensureInitialized, resetAllDatabases } from './db.ts';
import {
  executeCommand,
  getAutocompleteSuggestions,
  getPlayerState,
  recordProgressAndCheck,
} from './engine/commands.ts';
import {
  evaluateIdsRule,
  validateParameterizedFix,
  type ReplayedPacket,
} from './engine/evaluators.ts';
import { MANUALS } from './engine/manuals.ts';
import { askMentor, generateSandboxWorld, generateSocAlert } from './gemini.ts';
import { DEFAULT_SQLI_DB_PATH, runIsolatedSqliQuery, runLoginFormSimulation } from './sqliDb.ts';

let dbInstance: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = ensureInitialized();
  }
  return dbInstance;
}

function buildFullState(database: DatabaseSync) {
  const player = getPlayerState(database);
  const stages = database.prepare('SELECT * FROM stages ORDER BY stage_number').all();
  const missions = database
    .prepare(`
      SELECT sm.*, mp.status, mp.attempts, mp.hints_used, mp.completed_at
      FROM stage_missions sm
      JOIN mission_progress mp ON mp.mission_id = sm.id
      ORDER BY sm.stage_number, sm.step_order
    `)
    .all();
  const bonusDrills = database.prepare('SELECT * FROM bonus_drills ORDER BY track, stage_number, id').all();
  const rawNodes = database
    .prepare('SELECT * FROM nodes WHERE world_id = ? ORDER BY ip_address')
    .all(player.active_world_id) as Array<{ id: number } & Record<string, unknown>>;
  const allPorts = database.prepare('SELECT * FROM ports ORDER BY port_number').all() as Array<{ node_id: number } & Record<string, unknown>>;
  const nodes = rawNodes.map((n) => ({
    ...n,
    ports: allPorts.filter((p) => p.node_id === n.id),
  }));
  const resources = database.prepare('SELECT * FROM resources ORDER BY stage_number, id').all();
  const alerts = database.prepare('SELECT * FROM soc_alerts ORDER BY id DESC LIMIT 12').all();
  const cloudAssets = database.prepare('SELECT * FROM cloud_assets ORDER BY id').all();
  const malwareSamples = database.prepare('SELECT * FROM malware_samples ORDER BY id').all();
  const wirelessAps = database.prepare('SELECT * FROM wireless_aps ORDER BY is_rogue DESC, channel').all();
  const playerRules = database.prepare('SELECT * FROM player_rules ORDER BY id DESC LIMIT 10').all();
  const replayedPackets = database.prepare('SELECT * FROM replayed_packets ORDER BY id').all();
  const historyRows = database
    .prepare('SELECT command FROM command_history ORDER BY id DESC LIMIT 40')
    .all() as Array<{ command: string }>;
  const worlds = database.prepare('SELECT * FROM worlds ORDER BY id DESC LIMIT 5').all();

  return {
    player,
    stages,
    missions,
    bonusDrills,
    nodes,
    resources,
    alerts,
    cloudAssets,
    malwareSamples,
    wirelessAps,
    playerRules,
    replayedPackets,
    recentCommands: historyRows.map((r) => r.command).reverse(),
    manuals: Object.values(MANUALS),
    worlds,
    aiEnabled: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}

function getActiveMissionContext(database: DatabaseSync) {
  const player = getPlayerState(database);
  const stageRow = database
    .prepare('SELECT title FROM stages WHERE stage_number = ?')
    .get(player.current_stage) as { title: string } | undefined;
  const mission = database
    .prepare(`
      SELECT sm.*
      FROM stage_missions sm
      JOIN mission_progress mp ON mp.mission_id = sm.id
      WHERE mp.status = 'active'
      ORDER BY sm.stage_number, sm.step_order
      LIMIT 1
    `)
    .get() as
    | { title: string; briefing: string; hint_1: string; hint_2: string; hint_3: string; stage_number: number }
    | undefined;
  const recent = database
    .prepare('SELECT command FROM command_history ORDER BY id DESC LIMIT 5')
    .all() as Array<{ command: string }>;
  return {
    stageNumber: mission?.stage_number ?? player.current_stage,
    stageTitle: stageRow?.title ?? 'Linux Fundamentals',
    missionTitle: mission?.title ?? 'Free Practice',
    missionBriefing: mission?.briefing ?? 'Explore simulated tools safely.',
    fallbackHints: [
      mission?.hint_1 ?? 'Type `help` to see commands.',
      mission?.hint_2 ?? 'Use `man <tool>` to view supported flags.',
      mission?.hint_3 ?? 'Check the Missions tab for next step.',
    ] as [string, string, string],
    recentCommands: recent.map((r) => r.command).reverse(),
  };
}

async function insertGeneratedWorld(database: DatabaseSync, seedIndex: number) {
  const { world, source } = await generateSandboxWorld(seedIndex);
  const wRes = database
    .prepare('INSERT INTO worlds (world_type, company_name, seed, summary) VALUES (?, ?, ?, ?)')
    .run('procedural', world.company_name, `proc-${Date.now()}-${seedIndex}`, world.summary);
  const newWorldId = Number(wRes.lastInsertRowid);

  const activeWorldId = getPlayerState(database).active_world_id;
  const insNode = database.prepare(
    'INSERT OR IGNORE INTO nodes (world_id, ip_address, hostname, os_type, role, stage_unlock, is_discovered, is_compromised) VALUES (?, ?, ?, ?, ?, 1, 1, 0)'
  );
  const insPort = database.prepare(
    'INSERT INTO ports (node_id, port_number, protocol, state, service_name, banner_version, vuln_type, is_patched) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
  );
  const addedIps: string[] = [];
  for (const h of world.hosts) {
    const r = insNode.run(activeWorldId, h.ip_address, h.hostname, h.os_type, h.role);
    const nodeRow = database
      .prepare('SELECT id FROM nodes WHERE world_id = ? AND ip_address = ?')
      .get(activeWorldId, h.ip_address) as { id: number } | undefined;
    if (nodeRow && Number(r.changes) > 0) {
      addedIps.push(h.ip_address);
      for (const p of h.ports) {
        insPort.run(nodeRow.id, p.port_number, p.protocol, 'open', p.service_name, p.banner_version, p.vuln_type);
      }
    }
  }
  database
    .prepare("INSERT INTO server_logs (node_id, source_ip, log_source, severity, event_text, mitre_ttp, created_at) VALUES (NULL, '10.13.37.99', 'sandbox', 'MEDIUM', ?, 'T1046', datetime('now'))")
    .run(world.log_event);
  return { world, source, addedIps, worldId: newWorldId };
}

function asyncRoute(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: process.env.VERCEL ? 'vercel-serverless' : 'node-server' });
  });

  app.get('/api/state', (_req, res) => {
    res.json(buildFullState(getDb()));
  });

  app.post('/api/autocomplete', (req, res) => {
    const prefix = typeof req.body?.prefix === 'string' ? req.body.prefix.slice(0, 200) : '';
    res.json({ suggestions: getAutocompleteSuggestions(getDb(), prefix) });
  });

  app.post(
    '/api/command',
    asyncRoute(async (req, res) => {
      const db = getDb();
      const raw = typeof req.body?.command === 'string' ? req.body.command.slice(0, 1200) : '';
      const trimmed = raw.trim();

      if (/^mentor\b/i.test(trimmed)) {
        const question = trimmed.replace(/^mentor\s*/i, '').trim() || 'What should I try next?';
        const ctx = getActiveMissionContext(db);
        const { reply, source } = await askMentor({ ...ctx, question });
        db.prepare('INSERT INTO command_history (command, output_summary, stage_number) VALUES (?, ?, ?)').run(
          trimmed,
          `mentor (${source})`,
          ctx.stageNumber
        );
        res.json({
          lines: [
            { text: `Mentor (${source === 'gemini' ? 'AI' : 'Offline Hints'}):`, tone: 'accent' },
            ...reply.split('\n').map((text) => ({ text, tone: 'info' as const })),
          ],
          completedMissions: [],
          completedBonuses: [],
          stateChanged: false,
          state: buildFullState(db),
        });
        return;
      }

      if (/^sandbox\s+new\b/i.test(trimmed)) {
        const count = (db.prepare('SELECT COUNT(*) AS cnt FROM worlds').get() as { cnt: number }).cnt;
        const result = await insertGeneratedWorld(db, count);
        db.prepare('INSERT INTO command_history (command, output_summary, stage_number) VALUES (?, ?, ?)').run(
          trimmed,
          `Generated ${result.world.company_name}`,
          getPlayerState(db).current_stage
        );
        res.json({
          lines: [
            { text: `Generated Fictional World: ${result.world.company_name} (${result.source})`, tone: 'accent' },
            { text: result.world.summary, tone: 'default' },
            { text: `Hosts added to Network Map: ${result.addedIps.join(', ') || 'already present'}`, tone: 'ok' },
            { text: `Clue: ${result.world.email_clue}`, tone: 'info' },
          ],
          completedMissions: [],
          completedBonuses: [],
          stateChanged: true,
          state: buildFullState(db),
        });
        return;
      }

      const result = await executeCommand(db, trimmed, { sqliDbPath: DEFAULT_SQLI_DB_PATH });
      let createdAlert = null;
      if (result.traceCrossed75) {
        const st = getPlayerState(db);
        const alertData = await generateSocAlert(st.trace_level, trimmed);
        const ins = db
          .prepare('INSERT INTO soc_alerts (severity, title, message, source, trace_at) VALUES (?, ?, ?, ?, ?)')
          .run('HIGH', alertData.title, alertData.message, alertData.source, st.trace_level);
        createdAlert = db.prepare('SELECT * FROM soc_alerts WHERE id = ?').get(Number(ins.lastInsertRowid));
      }

      res.json({
        lines: result.lines,
        manPage: result.manPage ?? null,
        bars: result.bars ?? undefined,
        clear: Boolean(result.clear),
        completedMissions: result.completedMissions,
        completedBonuses: result.completedBonuses,
        alert: createdAlert,
        openInspectorTab: result.openInspectorTab ?? null,
        stateChanged: result.stateChanged,
        state: buildFullState(db),
      });
    })
  );

  app.post('/api/hint', (req, res) => {
    const db = getDb();
    const missionId = Number(req.body?.missionId);
    if (!Number.isInteger(missionId) || missionId <= 0) {
      res.status(400).json({ error: 'Invalid missionId' });
      return;
    }
    const row = db
      .prepare('SELECT hints_used FROM mission_progress WHERE mission_id = ?')
      .get(missionId) as { hints_used: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Mission not found' });
      return;
    }
    const nextHint = Math.min(3, row.hints_used + 1);
    db.prepare('UPDATE mission_progress SET hints_used = ? WHERE mission_id = ?').run(nextHint, missionId);
    res.json({ state: buildFullState(db) });
  });

  app.post('/api/sandbox/toggle', (req, res) => {
    const db = getDb();
    const enabled = req.body?.enabled ? 1 : 0;
    db.prepare('UPDATE player_state SET sandbox_mode = ? WHERE id = 1').run(enabled);
    res.json({ state: buildFullState(db) });
  });

  app.post(
    '/api/sandbox/new',
    asyncRoute(async (_req, res) => {
      const db = getDb();
      const count = (db.prepare('SELECT COUNT(*) AS cnt FROM worlds').get() as { cnt: number }).cnt;
      const generated = await insertGeneratedWorld(db, count);
      res.json({ generated, state: buildFullState(db) });
    })
  );

  app.post('/api/upgrade', (req, res) => {
    const db = getDb();
    const target = req.body?.target === 'ram' ? 'ram' : req.body?.target === 'cpu' ? 'cpu' : null;
    if (!target) {
      res.status(400).json({ error: 'target must be cpu or ram' });
      return;
    }
    const st = getPlayerState(db);
    const cur = target === 'cpu' ? st.cpu_level : st.ram_level;
    const cost = 120 * cur;
    if (cur >= 5) {
      res.status(400).json({ error: `${target.toUpperCase()} already at max level 5.` });
      return;
    }
    if (st.credits < cost) {
      res.status(400).json({ error: `Need ${cost} credits (have ${st.credits}).` });
      return;
    }
    const col = target === 'cpu' ? 'cpu_level' : 'ram_level';
    db.prepare(`UPDATE player_state SET credits = credits - ?, ${col} = ${col} + 1 WHERE id = 1`).run(cost);
    res.json({ state: buildFullState(db) });
  });

  app.post(
    '/api/sqli/query',
    asyncRoute(async (req, res) => {
      const db = getDb();
      const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
      const result = await runIsolatedSqliQuery(sql, DEFAULT_SQLI_DB_PATH);
      let completed = { completedMissions: [] as unknown[], completedBonuses: [] as unknown[] };
      if (result.ok && /sandbox_vuln_app_users/i.test(sql) && result.rows.length > 0) {
        completed = recordProgressAndCheck(db, 'sqli_dump_users');
      }
      if (result.ok && /union\s+select/i.test(sql) && result.rows.some((r) => JSON.stringify(r).includes('CF{SQLI_UN10N'))) {
        recordProgressAndCheck(db, 'sqli_union_secret');
      }
      res.json({ result, completed, state: buildFullState(db) });
    })
  );

  app.post(
    '/api/sqli/login',
    asyncRoute(async (req, res) => {
      const db = getDb();
      const username = typeof req.body?.username === 'string' ? req.body.username : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const result = await runLoginFormSimulation(username, password, DEFAULT_SQLI_DB_PATH);
      if (result.bypassedAuth) {
        recordProgressAndCheck(db, 'sqli_auth_bypass');
      }
      res.json({ result, state: buildFullState(db) });
    })
  );

  app.post('/api/sqli/submit-fix', (req, res) => {
    const db = getDb();
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verdict = validateParameterizedFix(code);
    if (verdict.ok) {
      recordProgressAndCheck(db, 'sqli_param_fix');
    }
    res.json({ verdict, state: buildFullState(db) });
  });

  app.post('/api/xss/test', (req, res) => {
    const db = getDb();
    const payload = typeof req.body?.payload === 'string' ? req.body.payload : '';
    const triggered = /<script|onerror=|onload=|javascript:/i.test(payload);
    if (triggered) {
      recordProgressAndCheck(db, 'xss_sandbox_tested');
    }
    res.json({ triggered, state: buildFullState(db) });
  });

  app.post('/api/rules/test', (req, res) => {
    const db = getDb();
    const rule = typeof req.body?.rule === 'string' ? req.body.rule : '';
    const engine = req.body?.engine === 'snort' ? 'snort' : 'suricata';
    const pkts = db.prepare('SELECT * FROM replayed_packets ORDER BY id').all() as unknown as ReplayedPacket[];
    const evaluation = evaluateIdsRule(rule, pkts, engine);
    if (evaluation.valid) {
      db.prepare(
        'INSERT INTO player_rules (engine, rule_text, last_tp, last_fp, last_fn, last_status) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(engine, rule, evaluation.tp, evaluation.fp, evaluation.fn, evaluation.passed ? 'passed' : 'needs_tuning');
      if (evaluation.tp >= 1) recordProgressAndCheck(db, 'suricata_tested');
      if (evaluation.passed) recordProgressAndCheck(db, 'suricata_clean_pass');
      if (engine === 'snort') recordProgressAndCheck(db, 'bonus_snort');
    }
    res.json({ evaluation, state: buildFullState(db) });
  });

  app.post('/api/malware/contain', (req, res) => {
    const db = getDb();
    const sampleId = Number(req.body?.sampleId);
    if (!Number.isInteger(sampleId) || sampleId <= 0) {
      res.status(400).json({ error: 'Invalid sampleId' });
      return;
    }
    const existing = db.prepare('SELECT id FROM malware_samples WHERE id = ?').get(sampleId) as { id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Malware sample not found' });
      return;
    }
    db.prepare('UPDATE malware_samples SET is_contained = 1 WHERE id = ?').run(sampleId);
    recordProgressAndCheck(db, 'sample_contained');
    res.json({ state: buildFullState(db) });
  });

  app.post('/api/cloud/remediate', (req, res) => {
    const db = getDb();
    const assetName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!assetName) {
      res.status(400).json({ error: 'Invalid cloud asset name' });
      return;
    }
    const existing = db.prepare('SELECT id FROM cloud_assets WHERE name = ?').get(assetName) as { id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Cloud asset not found' });
      return;
    }
    db.prepare('UPDATE cloud_assets SET is_remediated = 1, is_public = 0 WHERE name = ?').run(assetName);
    if (assetName === 'imds-169-254-169-254') {
      recordProgressAndCheck(db, 'patch_imds');
    }
    res.json({ state: buildFullState(db) });
  });

  app.post('/api/tutorial/dismiss', (_req, res) => {
    const db = getDb();
    db.prepare('UPDATE player_state SET tutorial_seen = 1 WHERE id = 1').run();
    res.json({ state: buildFullState(db) });
  });

  app.post('/api/reset', (_req, res) => {
    if (dbInstance) {
      dbInstance.close();
      dbInstance = null;
    }
    dbInstance = resetAllDatabases();
    res.json({ state: buildFullState(dbInstance) });
  });

  // Unknown API route handler (avoid returning SPA HTML for bad /api/* calls)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Centralized error handler (clean JSON, no leaked stack traces)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    console.error('[CyberForge API error]', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
