export type LineTone = 'default' | 'ok' | 'warn' | 'err' | 'info' | 'dim' | 'accent' | 'cmd' | 'code';

export interface TerminalLine {
  text: string;
  tone?: LineTone;
}

export interface AsciiBar {
  label: string;
  percent: number;
  detail?: string;
}

export interface ManPage {
  tool: string;
  summary: string;
  synopsis: string;
  sections: Array<{
    flag: string;
    description: string;
    example: string;
    referenceOnly?: boolean;
  }>;
  proTip: string;
  defenseNote: string;
}

export interface PlayerState {
  handle: string;
  current_stage: number;
  xp: number;
  credits: number;
  cpu_level: number;
  ram_level: number;
  trace_level: number;
  sandbox_mode: number;
  active_world_id: number;
  cwd: string;
  active_node_ip: string | null;
  tutorial_seen: number;
}

export interface StageRow {
  stage_number: number;
  title: string;
  tool_name: string;
  category: string;
  defensive_summary: string;
  extra_tools: string;
}

export interface MissionRow {
  id: number;
  stage_number: number;
  step_order: number;
  mission_type: string;
  title: string;
  briefing: string;
  check_type: string;
  check_target: string;
  xp_reward: number;
  credit_reward: number;
  hint_1: string;
  hint_2: string;
  hint_3: string;
  status: string;
  attempts: number;
  hints_used: number;
  completed_at: string | null;
}

export interface BonusDrillRow {
  id: number;
  stage_number: number;
  tool_name: string;
  track: string;
  title: string;
  briefing: string;
  check_target: string;
  xp_reward: number;
  credit_reward: number;
  completed: number;
}

export interface PortRow {
  id: number;
  node_id: number;
  port_number: number;
  protocol: string;
  state: string;
  service_name: string;
  banner_version: string;
  vuln_type: string | null;
  is_patched: number;
}

export interface NodeRow {
  id: number;
  world_id: number;
  ip_address: string;
  hostname: string;
  os_type: string;
  role: string;
  stage_unlock: number;
  is_discovered: number;
  is_compromised: number;
  ports: PortRow[];
}

export interface ResourceRow {
  id: number;
  stage_number: number;
  title: string;
  url: string | null;
  verified: number;
  summary: string;
}

export interface SocAlertRow {
  id: number;
  severity: string;
  title: string;
  message: string;
  source: string;
  trace_at: number;
  created_at: string;
}

export interface CloudAssetRow {
  id: number;
  asset_type: string;
  name: string;
  region: string;
  is_public: number;
  policy_json: string;
  findings: string;
  is_remediated: number;
}

export interface MalwareSampleRow {
  id: number;
  sample_name: string;
  sha256: string;
  md5: string;
  file_type: string;
  verdict: string;
  strings_json: string;
  macro_text: string;
  behavior_tree_json: string;
  iocs_json: string;
  disasm_text: string;
  memory_dump_text: string;
  timeline_json: string;
  is_contained: number;
}

export interface WirelessApRow {
  id: number;
  bssid: string;
  essid: string;
  channel: number;
  encryption: string;
  wps_enabled: number;
  signal_dbm: number;
  is_rogue: number;
  handshake_captured: number;
  cracked_key: string | null;
  notes: string;
}

export interface PlayerRuleRow {
  id: number;
  engine: string;
  rule_text: string;
  last_tp: number;
  last_fp: number;
  last_fn: number;
  last_status: string;
  created_at: string;
}

export interface ReplayedPacketRow {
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

export interface AppState {
  player: PlayerState;
  stages: StageRow[];
  missions: MissionRow[];
  bonusDrills: BonusDrillRow[];
  nodes: NodeRow[];
  resources: ResourceRow[];
  alerts: SocAlertRow[];
  cloudAssets: CloudAssetRow[];
  malwareSamples: MalwareSampleRow[];
  wirelessAps: WirelessApRow[];
  playerRules: PlayerRuleRow[];
  replayedPackets: ReplayedPacketRow[];
  recentCommands: string[];
  manuals: ManPage[];
  aiEnabled: boolean;
}

export interface CommandApiResponse {
  lines: TerminalLine[];
  manPage?: ManPage | null;
  bars?: AsciiBar[];
  clear?: boolean;
  completedMissions: Array<{ title: string; xp: number; credits: number; stageAdvanced?: boolean }>;
  completedBonuses: Array<{ tool: string; title: string; xp: number; credits: number }>;
  alert?: SocAlertRow | null;
  openInspectorTab?: 'http' | 'sqli' | 'rules' | 'malware' | null;
  state: AppState;
}
