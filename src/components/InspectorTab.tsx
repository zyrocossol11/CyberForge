import { useState } from 'react';
import {
  containSample,
  recordXssTest,
  remediateCloudAsset,
  runSqliLogin,
  runSqliQuery,
  submitSqliFix,
  testIdsRule,
} from '../api';
import type { AppState } from '../types';

export type InspectorMode = 'http' | 'sqli' | 'rules' | 'malware';

interface InspectorTabProps {
  state: AppState;
  mode: InspectorMode;
  onModeChange: (m: InspectorMode) => void;
  onStateUpdate: (next: AppState) => void;
  onInsertCommand: (cmd: string, run?: boolean) => void;
}

export function InspectorTab({
  state,
  mode,
  onModeChange,
  onStateUpdate,
  onInsertCommand,
}: InspectorTabProps) {
  // HTTP & XSS sandbox state
  const [xssPayload, setXssPayload] = useState('<script>document.getElementById("out").textContent="XSS triggered in isolated sandbox"</script>');
  const [xssSrcDoc, setXssSrcDoc] = useState<string>('');
  const [xssStatus, setXssStatus] = useState<string | null>(null);
  const [jwtToken, setJwtToken] = useState('eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJ1c2VyIjoiZ3Vlc3QiLCJyb2xlIjoiYWRtaW4ifQ.');

  // SQLi Portal state
  const [loginUser, setLoginUser] = useState("admin' OR '1'='1' --");
  const [loginPass, setLoginPass] = useState('anything');
  const [loginOutput, setLoginOutput] = useState<string | null>(null);
  const [sqlText, setSqlText] = useState('SELECT id, username, role, secret_note FROM sandbox_vuln_app_users');
  const [sqlRows, setSqlRows] = useState<Record<string, unknown>[]>([]);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlMeta, setSqlMeta] = useState<string | null>(null);
  const [fixCode, setFixCode] = useState('SELECT id, username, role FROM sandbox_vuln_app_users WHERE username = ?');
  const [fixVerdict, setFixVerdict] = useState<{ ok: boolean; feedback: string } | null>(null);

  // Rule Tester state
  const [ruleEngine, setRuleEngine] = useState<'suricata' | 'snort'>('suricata');
  const [ruleText, setRuleText] = useState(
    'alert http any any -> any any (msg:"SQLi UNION SELECT"; content:"UNION SELECT"; sid:1000001;)'
  );
  const [ruleResult, setRuleResult] = useState<{
    valid: boolean;
    error?: string;
    tp: number;
    fp: number;
    fn: number;
    tn: number;
    passed: boolean;
  } | null>(null);

  // Malware / Cloud state
  const [selectedSampleId, setSelectedSampleId] = useState<number>(state.malwareSamples[0]?.id ?? 1);
  const sample = state.malwareSamples.find((s) => s.id === selectedSampleId) ?? state.malwareSamples[0];

  const [triageError, setTriageError] = useState<string | null>(null);

  const handleRunXss = async () => {
    // Strictly sandboxed iframe WITHOUT allow-same-origin
    const doc = `<!doctype html><html><body style="font-family:monospace;background:#0a1016;color:#d8e6f2;padding:8px;margin:0;font-size:12px;"><div>Isolated preview (no allow-same-origin):</div><div id="out" style="margin-top:6px;color:#3ee08b;">No script ran yet.</div>${xssPayload}</body></html>`;
    setXssSrcDoc(doc);
    try {
      const res = await recordXssTest(xssPayload);
      onStateUpdate(res.state);
      setXssStatus(
        res.triggered
          ? 'XSS payload rendered inside isolated sandbox iframe. Defense: always escape/encode output.'
          : 'Rendered inert text. Include <script> or onerror= to verify execution behavior.'
      );
    } catch (err) {
      setXssStatus(err instanceof Error ? err.message : 'Unable to record XSS test.');
    }
  };

  const handleLoginTest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await runSqliLogin(loginUser, loginPass);
      onStateUpdate(res.state);
      if (!res.result.ok) {
        setLoginOutput(`Error: ${res.result.error}`);
      } else if (res.result.bypassedAuth) {
        setLoginOutput(`BYPASS SUCCESS (${res.result.elapsedMs}ms): returned admin row -> ${JSON.stringify(res.result.rows[0])}`);
      } else {
        setLoginOutput(`Returned ${res.result.rows.length} row(s). Query: ${res.result.executedSql}`);
      }
    } catch (err) {
      setLoginOutput(`Error: ${err instanceof Error ? err.message : 'Login query failed.'}`);
    }
  };

  const handleRunSql = async (e: React.FormEvent) => {
    e.preventDefault();
    setSqlError(null);
    try {
      const res = await runSqliQuery(sqlText);
      onStateUpdate(res.state);
      if (!res.result.ok) {
        setSqlRows([]);
        setSqlMeta(null);
        setSqlError(res.result.error || 'Query rejected.');
      } else {
        setSqlRows(res.result.rows);
        setSqlMeta(`${res.result.rows.length} row(s) · ${res.result.elapsedMs}ms · read-only isolated DB`);
      }
    } catch (err) {
      setSqlRows([]);
      setSqlMeta(null);
      setSqlError(err instanceof Error ? err.message : 'Query request failed.');
    }
  };

  const handleSubmitFix = async () => {
    try {
      const res = await submitSqliFix(fixCode);
      onStateUpdate(res.state);
      setFixVerdict(res.verdict);
    } catch (err) {
      setFixVerdict({ ok: false, feedback: err instanceof Error ? err.message : 'Unable to verify fix.' });
    }
  };

  const handleTestRule = async () => {
    try {
      const res = await testIdsRule(ruleText, ruleEngine);
      onStateUpdate(res.state);
      setRuleResult(res.evaluation);
    } catch (err) {
      setRuleResult({
        valid: false,
        error: err instanceof Error ? err.message : 'Rule evaluation request failed.',
        tp: 0,
        fp: 0,
        fn: 0,
        tn: 0,
        passed: false,
      });
    }
  };

  const handleContainSample = async (sampleId: number) => {
    setTriageError(null);
    try {
      const res = await containSample(sampleId);
      onStateUpdate(res.state);
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Unable to contain sample.');
    }
  };

  const handleRemediateCloud = async (name: string) => {
    setTriageError(null);
    try {
      const res = await remediateCloudAsset(name);
      onStateUpdate(res.state);
    } catch (err) {
      setTriageError(err instanceof Error ? err.message : 'Unable to remediate cloud asset.');
    }
  };

  return (
    <div className="space-y-4 p-4 text-xs">
      {/* Segmented workbench switcher */}
      <div className="grid grid-cols-4 gap-1 rounded border border-[#1d2a38] bg-[#0a0f15] p-1">
        {(
          [
            ['http', 'HTTP / XSS'],
            ['sqli', 'SQLi Lab'],
            ['rules', 'IDS Rules'],
            ['malware', 'Triage'],
          ] as Array<[InspectorMode, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onModeChange(key)}
            className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              mode === key
                ? 'bg-[#1a2634] text-[#eef6fb]'
                : 'text-[#8297ab] hover:text-[#d7e2ec]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Mode 1: HTTP Repeater, JWT & Sandboxed XSS */}
      {mode === 'http' && (
        <div className="space-y-4">
          <div className="rounded border border-[#223040] bg-[#101822] p-3">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              Sandboxed XSS Playground
            </h3>
            <p className="mt-1 text-[11px] text-[#8ba1b7]">
              Executes inside an isolated <code className="font-mono text-[#6ec2f5]">sandbox="allow-scripts"</code> iframe without <code className="font-mono">allow-same-origin</code>.
            </p>
            <label htmlFor="xss-payload" className="mt-2 block text-[11px] text-[#a8bacb]">
              Untrusted HTML/XSS payload
            </label>
            <textarea
              id="xss-payload"
              rows={3}
              value={xssPayload}
              onChange={(e) => setXssPayload(e.target.value)}
              className="mt-1 w-full rounded border border-[#243242] bg-[#0a0f15] p-2 font-mono text-[11px] text-[#eef6fb] focus:border-[#3ee08b] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleRunXss}
              className="mt-2 rounded border border-[#2d4c40] bg-[#11221b] px-3 py-1.5 font-medium text-[#7ef0b4] hover:border-[#3ee08b]"
            >
              Run Payload
            </button>
            {xssStatus && <p className="mt-2 text-[11px] text-[#d9c18a]">{xssStatus}</p>}
            {xssSrcDoc && (
              <iframe
                title="Isolated XSS sandbox preview"
                sandbox="allow-scripts"
                srcDoc={xssSrcDoc}
                className="mt-2 h-24 w-full rounded border border-[#263748] bg-[#0a1016]"
              />
            )}
          </div>

          <div className="rounded border border-[#223040] bg-[#101822] p-3">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              JWT Inspector (Repeater)
            </h3>
            <input
              type="text"
              aria-label="JWT token to inspect"
              value={jwtToken}
              onChange={(e) => setJwtToken(e.target.value)}
              className="mt-2 w-full rounded border border-[#243242] bg-[#0a0f15] px-2.5 py-1.5 font-mono text-[11px] text-[#eef6fb] focus:border-[#3ee08b] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => onInsertCommand(`burp-sim jwt ${jwtToken}`, true)}
              className="mt-2 rounded border border-[#2a4258] bg-[#12202e] px-3 py-1.5 font-medium text-[#7cc9f7] hover:border-[#56b4e9]"
            >
              Inspect in Terminal
            </button>
          </div>
        </div>
      )}

      {/* Mode 2: Isolated Stage 5 SQLi Portal */}
      {mode === 'sqli' && (
        <div className="space-y-4">
          <form onSubmit={handleLoginTest} className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              Vulnerable Login Simulation
            </h3>
            <p className="text-[11px] text-[#8ba1b7]">
              Runs against isolated read-only <code className="font-mono">sqli_sandbox.sqlite</code> via worker thread (500ms timeout, 100-row cap).
            </p>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="Login username payload"
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                className="rounded border border-[#243242] bg-[#0a0f15] px-2 py-1.5 font-mono text-[11px] text-[#eef6fb]"
              />
              <input
                type="text"
                aria-label="Login password payload"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                className="rounded border border-[#243242] bg-[#0a0f15] px-2 py-1.5 font-mono text-[11px] text-[#eef6fb]"
              />
            </div>
            <button
              type="submit"
              className="rounded border border-[#4a3e20] bg-[#1f1a0f] px-3 py-1.5 font-medium text-[#f2c46c] hover:border-[#f0b14d]"
            >
              Test Login Query
            </button>
            {loginOutput && (
              <pre className="whitespace-pre-wrap break-all rounded bg-[#0a0f15] p-2 font-mono text-[11px] text-[#9de3bc]">
                {loginOutput}
              </pre>
            )}
          </form>

          <form onSubmit={handleRunSql} className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              Isolated SQL Console
            </h3>
            <textarea
              rows={2}
              aria-label="Read-only SQL query"
              value={sqlText}
              onChange={(e) => setSqlText(e.target.value)}
              className="w-full rounded border border-[#243242] bg-[#0a0f15] p-2 font-mono text-[11px] text-[#eef6fb]"
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="submit"
                className="rounded border border-[#2d4c40] bg-[#11221b] px-3 py-1.5 font-medium text-[#7ef0b4] hover:border-[#3ee08b]"
              >
                Run SELECT
              </button>
              {sqlMeta && <span className="font-mono text-[10px] text-[#7b90a6]">{sqlMeta}</span>}
            </div>
            {sqlError && <p className="font-mono text-[11px] text-[#f47b7b]">{sqlError}</p>}
            {sqlRows.length > 0 && (
              <div className="max-h-36 overflow-auto rounded border border-[#1d2a38] bg-[#090d11]">
                <table className="w-full border-collapse font-mono text-[10px]">
                  <thead>
                    <tr className="border-b border-[#1c2733] text-left text-[#7f92a6]">
                      {Object.keys(sqlRows[0]).map((col) => (
                        <th key={col} className="px-2 py-1 font-medium">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sqlRows.slice(0, 12).map((row, ri) => (
                      <tr key={ri} className="border-b border-[#141e28]">
                        {Object.values(row).map((val, ci) => (
                          <td key={ci} className="px-2 py-1 text-[#cfe0ee]">{String(val)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </form>

          <div className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              Blue-Team Parameterized Fix
            </h3>
            <input
              type="text"
              aria-label="Parameterized SQL defense"
              value={fixCode}
              onChange={(e) => setFixCode(e.target.value)}
              className="w-full rounded border border-[#243242] bg-[#0a0f15] px-2 py-1.5 font-mono text-[11px] text-[#eef6fb]"
            />
            <button
              type="button"
              onClick={handleSubmitFix}
              className="rounded border border-[#2a4258] bg-[#12202e] px-3 py-1.5 font-medium text-[#7cc9f7] hover:border-[#56b4e9]"
            >
              Verify Fix
            </button>
            {fixVerdict && (
              <p className={`text-[11px] ${fixVerdict.ok ? 'text-[#4ee496]' : 'text-[#f47b7b]'}`}>
                {fixVerdict.feedback}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Mode 3: Suricata / Snort Rule Tester */}
      {mode === 'rules' && (
        <div className="space-y-3">
          <div className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
                IDS Rule Tester
              </h3>
              <select
                aria-label="Rule engine"
                value={ruleEngine}
                onChange={(e) => setRuleEngine(e.target.value as 'suricata' | 'snort')}
                className="rounded border border-[#243242] bg-[#0a0f15] px-2 py-1 font-mono text-[11px] text-[#eef6fb]"
              >
                <option value="suricata">Suricata</option>
                <option value="snort">Snort</option>
              </select>
            </div>
            <textarea
              rows={3}
              aria-label="IDS detection rule"
              value={ruleText}
              onChange={(e) => setRuleText(e.target.value)}
              className="w-full rounded border border-[#243242] bg-[#0a0f15] p-2 font-mono text-[11px] text-[#eef6fb]"
            />
            <button
              type="button"
              onClick={handleTestRule}
              className="rounded border border-[#2d4c40] bg-[#11221b] px-3 py-1.5 font-medium text-[#7ef0b4] hover:border-[#3ee08b]"
            >
              Evaluate Against Replay ({state.replayedPackets.length} packets)
            </button>
            {ruleResult && (
              <div className="rounded bg-[#0a0f15] p-2.5 font-mono text-[11px]">
                {!ruleResult.valid ? (
                  <p className="text-[#f47b7b]">{ruleResult.error}</p>
                ) : (
                  <div className="space-y-1">
                    <div className={ruleResult.passed ? 'text-[#4ee496]' : 'text-[#f2bc61]'}>
                      {ruleResult.passed ? 'PASS: High precision rule' : 'NEEDS TUNING (aim for TP >= 2, FP = 0)'}
                    </div>
                    <div className="tabular-nums text-[#cfe0ee]">
                      TP: {ruleResult.tp} · FP: {ruleResult.fp} · FN: {ruleResult.fn} · TN: {ruleResult.tn}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="max-h-52 space-y-1 overflow-y-auto rounded border border-[#1d2a38] bg-[#0a0f15] p-2.5 font-mono text-[10px]">
            <div className="mb-1 text-[#7b90a6]">Replayed Traffic Corpus (Stages 2, 5, 6, 7 + benign)</div>
            {state.replayedPackets.map((p) => (
              <div key={p.id} className="border-b border-[#141f2a] pb-1">
                <span className={p.is_attack ? 'text-[#f2bc61]' : 'text-[#6ec2f5]'}>
                  {p.is_attack ? '[ATK]' : '[BEN]'} {p.protocol} {p.dst_ip}:{p.dst_port}
                </span>{' '}
                <span className="text-[#9cb0c4]">{p.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mode 4: Inert Malware Triage & Cloud Assets */}
      {mode === 'malware' && (
        <div className="space-y-4">
          {sample && (
            <div className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Select inert sample"
                  value={selectedSampleId}
                  onChange={(e) => setSelectedSampleId(Number(e.target.value))}
                  className="min-w-0 rounded border border-[#243242] bg-[#0a0f15] px-2 py-1 font-mono text-[11px] text-[#eef6fb]"
                >
                  {state.malwareSamples.map((s) => (
                    <option key={s.id} value={s.id}>{s.sample_name}</option>
                  ))}
                </select>
                <span className={`shrink-0 font-mono text-[11px] font-semibold ${sample.is_contained ? 'text-[#4ee496]' : sample.verdict === 'malicious' ? 'text-[#f47b7b]' : 'text-[#6ec2f5]'}`}>
                  {sample.is_contained ? 'CONTAINED' : sample.verdict.toUpperCase()}
                </span>
              </div>
              <div className="font-mono text-[10px] text-[#7b90a6] break-all">
                SHA-256: {sample.sha256}
              </div>
              <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded bg-[#0a0f15] p-2 font-mono text-[10px] text-[#d9e5f0]">
                {sample.macro_text}
              </pre>
              <div className="text-[11px] text-[#9fb1c3]">
                <strong className="text-[#dce6f0]">IOCs:</strong>{' '}
                {(() => {
                  try {
                    const iocs = JSON.parse(sample.iocs_json) as {
                      domains?: string[];
                      ips?: string[];
                      registry?: string[];
                    };
                    return [...(iocs.domains ?? []), ...(iocs.ips ?? []), ...(iocs.registry ?? [])].join(' · ');
                  } catch {
                    return 'Unable to parse IOC metadata';
                  }
                })()}
              </div>
              {triageError && <p className="font-mono text-[11px] text-[#f47b7b]">{triageError}</p>}
              {!sample.is_contained && sample.verdict === 'malicious' && (
                <button
                  type="button"
                  onClick={() => void handleContainSample(sample.id)}
                  className="rounded border border-[#2d4c40] bg-[#11221b] px-3 py-1.5 font-medium text-[#7ef0b4] hover:border-[#3ee08b]"
                >
                  Contain & Isolate Endpoint
                </button>
              )}
            </div>
          )}

          <div className="rounded border border-[#223040] bg-[#101822] p-3 space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#eef4fa]">
              Cloud Security Assets (Stage 9)
            </h3>
            {state.cloudAssets.map((a) => (
              <div key={a.id} className="flex items-start justify-between gap-2 border-t border-[#1d2a38] pt-2 text-[11px]">
                <div className="min-w-0">
                  <div className="font-mono text-[#e6eef6]">{a.name}</div>
                  <div className="text-[#8ba1b7]">{a.findings}</div>
                </div>
                {a.is_public && !a.is_remediated ? (
                  <button
                    type="button"
                    onClick={() => void handleRemediateCloud(a.name)}
                    className="shrink-0 rounded border border-[#2d4c40] bg-[#11221b] px-2 py-1 font-mono text-[10px] text-[#7ef0b4] hover:border-[#3ee08b]"
                  >
                    Fix
                  </button>
                ) : (
                  <span className="shrink-0 font-mono text-[10px] text-[#4ee496]">OK</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
