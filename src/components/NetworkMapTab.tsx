import { useState } from 'react';
import { Wifi } from 'lucide-react';
import type { AppState, NodeRow } from '../types';

interface NetworkMapTabProps {
  state: AppState;
  onInsertCommand: (cmd: string, run?: boolean) => void;
}

export function NetworkMapTab({ state, onInsertCommand }: NetworkMapTabProps) {
  const [selectedId, setSelectedId] = useState<number | null>(state.nodes[1]?.id ?? state.nodes[0]?.id ?? null);
  const [showWifi, setShowWifi] = useState(false);

  const selected: NodeRow | undefined =
    state.nodes.find((n) => n.id === selectedId) ?? state.nodes[0];

  // Dynamic positions on a clean 384x248 SVG subnet topology
  const positions = state.nodes.map((node, idx) => {
    if (node.ip_address === '10.13.37.10') return { node, x: 192, y: 42 };
    if (node.ip_address === '169.254.169.254') return { node, x: 316, y: 42 };
    const others = state.nodes.filter(
      (n) => n.ip_address !== '10.13.37.10' && n.ip_address !== '169.254.169.254'
    );
    const oi = others.findIndex((o) => o.id === node.id);
    const col = oi % 3;
    const row = Math.floor(oi / 3);
    return {
      node,
      x: 68 + col * 124,
      y: 122 + row * 72,
      _i: idx,
    };
  });

  const hub = positions.find((p) => p.node.ip_address === '10.13.37.10') ?? positions[0];

  const shortHost = (name: string) => {
    if (name === 'imds-metadata-sim') return 'imds-meta-sim';
    return name.length > 15 ? `${name.slice(0, 14)}…` : name;
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#eef4fa]">
            Simulated Network Map
          </h2>
          <p className="font-mono text-[11px] text-[#7b90a6]">
            10.13.37.0/24 · {state.nodes.filter((n) => n.is_discovered).length}/{state.nodes.length} discovered
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowWifi((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium ${
            showWifi
              ? 'border-[#f0b14d]/70 bg-[#f0b14d]/15 text-[#f5c878]'
              : 'border-[#253445] bg-[#121a22] text-[#9fb1c3] hover:text-[#eef4fa]'
          }`}
        >
          <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
          Wireless APs
        </button>
      </div>

      {!showWifi ? (
        <>
          <div className="overflow-hidden rounded border border-[#1d2a38] bg-[#0a0f15] p-2">
            <svg viewBox="0 0 384 248" className="h-auto w-full" role="img" aria-label="Network topology map">
              {/* Connections from workstation hub */}
              {hub &&
                positions.map((p) => {
                  if (p.node.id === hub.node.id) return null;
                  const discovered = Boolean(p.node.is_discovered);
                  return (
                    <line
                      key={`edge-${p.node.id}`}
                      x1={hub.x}
                      y1={hub.y}
                      x2={p.x}
                      y2={p.y}
                      stroke={p.node.is_compromised ? '#f0b14d' : discovered ? '#284558' : '#16202b'}
                      strokeDasharray={discovered ? undefined : '3 3'}
                      strokeWidth="1.5"
                    />
                  );
                })}

              {/* Nodes */}
              {positions.map(({ node, x, y }) => {
                const isSel = selected?.id === node.id;
                const openVulns = node.ports.filter((p) => p.vuln_type && !p.is_patched).length;
                const fill = node.is_compromised
                  ? '#261c0f'
                  : node.ip_address === '169.254.169.254'
                    ? '#172030'
                    : node.is_discovered
                      ? '#101d28'
                      : '#0d131a';
                const stroke = isSel
                  ? '#3ee08b'
                  : node.is_compromised
                    ? '#f0b14d'
                    : openVulns > 0 && node.is_discovered
                      ? '#e07a5f'
                      : node.is_discovered
                        ? '#3e627e'
                        : '#253240';
                return (
                  <g
                    key={node.id}
                    transform={`translate(${x}, ${y})`}
                    onClick={() => setSelectedId(node.id)}
                    style={{ cursor: 'pointer' }}
                    role="button"
                    tabIndex={0}
                    aria-label={`${node.hostname} ${node.ip_address}`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(node.id);
                      }
                    }}
                  >
                    <rect
                      x="-52"
                      y="-21"
                      width="104"
                      height="42"
                      rx="5"
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isSel ? 2 : 1.2}
                    />
                    <text
                      textAnchor="middle"
                      y="-3"
                      fill={node.is_discovered ? '#e6eef6' : '#65798e'}
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="600"
                    >
                      {shortHost(node.hostname)}
                    </text>
                    <text
                      textAnchor="middle"
                      y="10"
                      fill={node.is_compromised ? '#f0b14d' : node.is_discovered ? '#6ec2f5' : '#4a5c6e'}
                      fontSize="7.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {node.ip_address}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {selected && (
            <div className="rounded border border-[#223040] bg-[#101822] p-3.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-mono text-sm font-semibold text-[#eef4fa]">
                    {selected.hostname}
                  </h3>
                  <div className="mt-0.5 font-mono text-[11px] text-[#6ec2f5]">
                    {selected.ip_address} · {selected.os_type}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#8ba1b7]">
                  {selected.is_compromised ? 'COMPROMISED' : selected.is_discovered ? 'DISCOVERED' : 'UNDISCOVERED'}
                </span>
              </div>

              <div className="mt-3 space-y-1.5 border-t border-[#1d2a38] pt-2.5">
                {selected.ports.length === 0 ? (
                  <p className="text-[#728599]">No seeded ports recorded.</p>
                ) : (
                  selected.ports.map((p) => (
                    <div key={p.id} className="flex items-start justify-between gap-2 font-mono text-[11px]">
                      <div>
                        <span className={p.is_patched ? 'text-[#4ee496]' : p.vuln_type ? 'text-[#f2bc61]' : 'text-[#cfe0ee]'}>
                          {p.port_number}/{p.protocol}
                        </span>{' '}
                        <span className="text-[#8ba1b7]">{p.service_name}</span>{' '}
                        <span className="text-[#5e7287]">{p.is_patched ? '(patched/filtered)' : p.banner_version}</span>
                        {p.vuln_type && !p.is_patched && (
                          <div className="text-[#f08c8c]">{p.vuln_type}</div>
                        )}
                      </div>
                      {!p.is_patched && selected.ip_address.startsWith('10.13.37.') && p.vuln_type && (
                        <button
                          type="button"
                          onClick={() => onInsertCommand(`firewall deny ${selected.ip_address} ${p.port_number}`, true)}
                          className="shrink-0 rounded border border-[#2d4c40] bg-[#102019] px-2 py-0.5 text-[10px] text-[#6ee3a3] hover:border-[#3ee08b]"
                        >
                          Filter
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              {selected.ip_address.startsWith('10.13.37.') && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onInsertCommand(`nmap -T2 -sV ${selected.ip_address}`, true)}
                    className="rounded border border-[#294057] bg-[#13202e] px-2.5 py-1 font-mono text-[11px] text-[#7cc9f7] hover:border-[#56b4e9]"
                  >
                    Scan -T2 -sV
                  </button>
                  <button
                    type="button"
                    onClick={() => onInsertCommand(`nmap -sV --script=vuln ${selected.ip_address}`, true)}
                    className="rounded border border-[#3d4c2d] bg-[#1a2213] px-2.5 py-1 font-mono text-[11px] text-[#cde38f] hover:border-[#a8cf4c]"
                  >
                    Vuln script
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-[#8ba1b7]">
            Simulated nearby wireless access points (stored in SQLite; zero radio hardware accessed).
          </p>
          {state.wirelessAps.map((ap) => (
            <div key={ap.id} className="rounded border border-[#212f3f] bg-[#101822] p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <strong className="font-mono text-[#eef4fa]">{ap.essid}</strong>
                  <div className="font-mono text-[11px] text-[#7b90a6]">
                    {ap.bssid} · CH {ap.channel} · {ap.encryption} · {ap.signal_dbm} dBm
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    ap.is_rogue ? 'text-[#f47b7b]' : ap.wps_enabled ? 'text-[#f0b14d]' : 'text-[#6ec2f5]'
                  }`}
                >
                  {ap.is_rogue ? 'ROGUE' : ap.wps_enabled ? 'WPS ON' : ap.handshake_captured ? 'CAPTURED' : 'ACTIVE'}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#9fb1c3]">{ap.notes}</p>
              {ap.cracked_key && (
                <div className="mt-1 font-mono text-[11px] text-[#4ee496]">
                  Audit key recovered: {ap.cracked_key}
                </div>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => onInsertCommand('airodump-ng wlan0mon', true)}
            className="rounded border border-[#4a3e20] bg-[#1f1a0f] px-3 py-1.5 font-mono text-xs text-[#f2c46c] hover:border-[#f0b14d]"
          >
            Run airodump-ng wlan0mon
          </button>
        </div>
      )}
    </div>
  );
}
