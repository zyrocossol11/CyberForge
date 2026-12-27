import { GoogleGenAI } from '@google/genai';

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface MentorContext {
  question: string;
  stageNumber: number;
  stageTitle: string;
  missionTitle: string;
  missionBriefing: string;
  recentCommands: string[];
  fallbackHints: [string, string, string];
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Gemini request timed out')), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function askMentor(ctx: MentorContext): Promise<{ reply: string; source: 'gemini' | 'offline' }> {
  const fallback = [
    `[Offline Mentor — Stage ${ctx.stageNumber}: ${ctx.stageTitle}]`,
    `Focus: ${ctx.missionTitle}. ${ctx.missionBriefing}`,
    `Hint 1: ${ctx.fallbackHints[0]}`,
    `Hint 2: ${ctx.fallbackHints[1]}`,
    `(Run \`man <tool>\` or unlock Hint 3 in the Missions tab if you need the exact syntax.)`,
  ].join('\n');

  const ai = getClient();
  if (!ai) return { reply: fallback, source: 'offline' };

  try {
    const prompt = [
      `Stage ${ctx.stageNumber}: ${ctx.stageTitle}`,
      `Active objective: ${ctx.missionTitle}`,
      `Briefing: ${ctx.missionBriefing}`,
      `Recent commands: ${ctx.recentCommands.slice(-5).join(' | ') || '(none)'}`,
      `Learner question: ${ctx.question}`,
    ].join('\n');

    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are the CyberForge cybersecurity mentor. Explain WHY concepts matter, give progressive hints without revealing the exact final answer flag or solution command immediately, and reinforce defensive takeaways. Keep replies concise (max 5 short lines). Never ask for API keys.',
        input: prompt,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      8000
    );
    const text = interaction.output_text?.trim();
    if (!text) return { reply: fallback, source: 'offline' };
    return { reply: text, source: 'gemini' };
  } catch {
    return { reply: fallback, source: 'offline' };
  }
}

export interface GeneratedWorldPayload {
  company_name: string;
  summary: string;
  hosts: Array<{
    ip_address: string;
    hostname: string;
    os_type: string;
    role: string;
    ports: Array<{
      port_number: number;
      protocol: 'tcp' | 'udp';
      service_name: string;
      banner_version: string;
      vuln_type: string;
    }>;
  }>;
  email_clue: string;
  log_event: string;
}

const OFFLINE_TEMPLATES: GeneratedWorldPayload[] = [
  {
    company_name: 'Kestrel Freight Systems',
    summary: 'Simulated logistics network with an exposed staging web app, legacy FTP relay, and internal metrics node.',
    hosts: [
      {
        ip_address: '10.13.37.71',
        hostname: 'kf-dispatch-web',
        os_type: 'Ubuntu 22.04 LTS',
        role: 'webapp',
        ports: [{ port_number: 80, protocol: 'tcp', service_name: 'http', banner_version: 'nginx 1.20.1', vuln_type: 'Missing CSP header & verbose API debug route' }],
      },
      {
        ip_address: '10.13.37.72',
        hostname: 'kf-manifest-ftp',
        os_type: 'Debian 11',
        role: 'edge',
        ports: [{ port_number: 21, protocol: 'tcp', service_name: 'ftp', banner_version: 'vsftpd 2.3.4', vuln_type: 'Legacy FTP service exposure (sim)' }],
      },
    ],
    email_clue: 'From: ops@kestrel-freight.sim — "Staging portal is live on 10.13.37.71; remember to shut off legacy FTP on .72 before audit."',
    log_event: 'Suspicious banner grab observed against kf-manifest-ftp (10.13.37.72:21)',
  },
  {
    company_name: 'Helios Civic Grid',
    summary: 'Simulated regional utility lab with an SMB archive share and an outdated telemetry dashboard.',
    hosts: [
      {
        ip_address: '10.13.37.81',
        hostname: 'hc-grid-dash',
        os_type: 'Debian 12',
        role: 'webapp',
        ports: [{ port_number: 8080, protocol: 'tcp', service_name: 'http', banner_version: 'GridDash 0.9', vuln_type: 'SQL query concatenation candidate' }],
      },
      {
        ip_address: '10.13.37.82',
        hostname: 'hc-archive-smb',
        os_type: 'Windows Server 2019 (sim)',
        role: 'fileserver',
        ports: [{ port_number: 445, protocol: 'tcp', service_name: 'microsoft-ds', banner_version: 'SMBv2 (signing off)', vuln_type: 'Anonymous SMB read exposure' }],
      },
    ],
    email_clue: 'From: it@helios-grid.sim — "Temporary archive moved to 10.13.37.82 until Friday."',
    log_event: 'Repeated failed anonymous SMB bind attempts on 10.13.37.82:445',
  },
];

function isValidLabIp(ip: string): boolean {
  const m = ip.match(/^10\.13\.37\.(\d{1,3})$/);
  if (!m) return false;
  const last = Number(m[1]);
  return last >= 70 && last <= 240;
}

export async function generateSandboxWorld(seedIndex: number): Promise<{ world: GeneratedWorldPayload; source: 'gemini' | 'offline' }> {
  const fallback = OFFLINE_TEMPLATES[Math.abs(seedIndex) % OFFLINE_TEMPLATES.length];
  const ai = getClient();
  if (!ai) return { world: fallback, source: 'offline' };

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: 'Generate a fictional cybersecurity training company network strictly inside 10.13.37.70 - 10.13.37.240. Never include real company names, real IPs, or SQL.',
        input: 'Create a realistic fictional company with 2 vulnerable hosts, 1 email clue, and 1 SOC log line.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              company_name: { type: 'string' },
              summary: { type: 'string' },
              email_clue: { type: 'string' },
              log_event: { type: 'string' },
              hosts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    ip_address: { type: 'string' },
                    hostname: { type: 'string' },
                    os_type: { type: 'string' },
                    role: { type: 'string' },
                    ports: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          port_number: { type: 'integer' },
                          protocol: { type: 'string' },
                          service_name: { type: 'string' },
                          banner_version: { type: 'string' },
                          vuln_type: { type: 'string' },
                        },
                        required: ['port_number', 'protocol', 'service_name', 'banner_version', 'vuln_type'],
                      },
                    },
                  },
                  required: ['ip_address', 'hostname', 'os_type', 'role', 'ports'],
                },
              },
            },
            required: ['company_name', 'summary', 'hosts', 'email_clue', 'log_event'],
          },
        },
      }),
      10000
    );

    const parsed = JSON.parse(interaction.output_text || '{}') as GeneratedWorldPayload;
    if (!parsed.company_name || !Array.isArray(parsed.hosts) || parsed.hosts.length === 0) {
      return { world: fallback, source: 'offline' };
    }
    // Strict validation & sanitization of all addresses and port ranges
    const safeHosts = parsed.hosts.slice(0, 3).map((h, i) => ({
      ip_address: isValidLabIp(h.ip_address) ? h.ip_address : `10.13.37.${120 + (seedIndex % 80) + i}`,
      hostname: String(h.hostname || `lab-host-${i + 1}`).replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 32),
      os_type: String(h.os_type || 'Linux 6.1 LTS').slice(0, 40),
      role: ['webapp', 'edge', 'fileserver', 'internal'].includes(h.role) ? h.role : 'internal',
      ports: (Array.isArray(h.ports) ? h.ports : []).slice(0, 4).map((p) => ({
        port_number: Math.max(1, Math.min(65535, Math.floor(Number(p.port_number) || 80))),
        protocol: (p.protocol === 'udp' ? 'udp' : 'tcp') as 'tcp' | 'udp',
        service_name: String(p.service_name || 'http').slice(0, 24),
        banner_version: String(p.banner_version || 'sim 1.0').slice(0, 48),
        vuln_type: String(p.vuln_type || 'Simulated misconfiguration').slice(0, 80),
      })),
    }));

    return {
      world: {
        company_name: String(parsed.company_name).slice(0, 60),
        summary: String(parsed.summary || '').slice(0, 200),
        email_clue: String(parsed.email_clue || '').slice(0, 240),
        log_event: String(parsed.log_event || '').slice(0, 200),
        hosts: safeHosts,
      },
      source: 'gemini',
    };
  } catch {
    return { world: fallback, source: 'offline' };
  }
}

export async function generateSocAlert(traceLevel: number, lastCommand: string): Promise<{
  title: string;
  message: string;
  source: 'gemini' | 'offline';
}> {
  const fallback = {
    title: 'SOC High-Noise Alert Triggered',
    message: `Automated firewall watcher flagged elevated activity (${traceLevel}/100 trace) after "${lastCommand.slice(0, 48)}". Slow down with -T1/-T2 scans or run \`clearlogs\` on compromised nodes.`,
    source: 'offline' as const,
  };

  const ai = getClient();
  if (!ai) return fallback;

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: 'Write one crisp, realistic defensive SOC alert sentence (under 25 words) reacting to noisy lab scanning inside 10.13.37.0/24.',
        input: `Trace reached ${traceLevel}/100 after command: ${lastCommand}`,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      6000
    );
    const text = interaction.output_text?.trim();
    if (!text) return fallback;
    return {
      title: 'Adaptive SOC Defender Alert',
      message: text.slice(0, 240),
      source: 'gemini',
    };
  } catch {
    return fallback;
  }
}
