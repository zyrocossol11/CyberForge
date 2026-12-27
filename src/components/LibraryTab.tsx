import { useState } from 'react';
import { Cpu, ExternalLink, HardDrive, Search, Sparkles } from 'lucide-react';
import type { AppState } from '../types';

interface LibraryTabProps {
  state: AppState;
  onUpgrade: (target: 'cpu' | 'ram') => Promise<void>;
  onGenerateWorld: () => Promise<void>;
  onInsertCommand: (cmd: string, run?: boolean) => void;
}

export function LibraryTab({ state, onUpgrade, onGenerateWorld, onInsertCommand }: LibraryTabProps) {
  const [query, setQuery] = useState('');
  const [busyGen, setBusyGen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const filteredManuals = state.manuals.filter(
    (m) =>
      !query.trim() ||
      m.tool.toLowerCase().includes(query.toLowerCase()) ||
      m.summary.toLowerCase().includes(query.toLowerCase())
  );

  const cpuCost = 120 * state.player.cpu_level;
  const ramCost = 120 * state.player.ram_level;

  const handleGen = async () => {
    setBusyGen(true);
    setStatusMsg(null);
    try {
      await onGenerateWorld();
      setStatusMsg('New fictional company added to Network Map.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setBusyGen(false);
    }
  };

  return (
    <div className="space-y-5 p-4 text-xs">
      {/* Hardware Upgrades & Procedural Sandbox */}
      <section className="space-y-2.5">
        <h2 className="font-display text-sm font-semibold text-[#eef4fa]">
          Lab Rig Upgrades
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={state.player.cpu_level >= 5 || state.player.credits < cpuCost}
            onClick={() => onUpgrade('cpu')}
            className="flex flex-col items-start rounded border border-[#243242] bg-[#101822] p-2.5 text-left transition-colors hover:border-[#3ee08b]/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#eef4fa]">
              <Cpu className="h-3.5 w-3.5 text-[#3ee08b]" aria-hidden="true" />
              CPU Lv {state.player.cpu_level}/5
            </span>
            <span className="mt-1 text-[11px] text-[#8ba1b7]">Faster cracking</span>
            <span className="mt-1 font-mono text-[11px] text-[#f0b14d]">
              {state.player.cpu_level >= 5 ? 'MAX' : `${cpuCost} credits`}
            </span>
          </button>

          <button
            type="button"
            disabled={state.player.ram_level >= 5 || state.player.credits < ramCost}
            onClick={() => onUpgrade('ram')}
            className="flex flex-col items-start rounded border border-[#243242] bg-[#101822] p-2.5 text-left transition-colors hover:border-[#3ee08b]/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#eef4fa]">
              <HardDrive className="h-3.5 w-3.5 text-[#6ec2f5]" aria-hidden="true" />
              RAM Lv {state.player.ram_level}/5
            </span>
            <span className="mt-1 text-[11px] text-[#8ba1b7]">Larger wordlists</span>
            <span className="mt-1 font-mono text-[11px] text-[#f0b14d]">
              {state.player.ram_level >= 5 ? 'MAX' : `${ramCost} credits`}
            </span>
          </button>
        </div>

        <button
          type="button"
          disabled={busyGen}
          onClick={handleGen}
          className="flex w-full items-center justify-center gap-2 rounded border border-[#2d4c40] bg-[#101f19] px-3 py-2 font-medium text-[#7ef0b4] transition-colors hover:border-[#3ee08b] disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {busyGen ? 'Generating fictional network…' : 'Generate New Sandbox Company'}
        </button>
        {statusMsg && <p className="text-[11px] text-[#9ec4b0]">{statusMsg}</p>}
      </section>

      {/* Study Resources */}
      <section className="border-t border-[#1c2733] pt-4">
        <h2 className="font-display text-sm font-semibold text-[#eef4fa]">
          Study Library
        </h2>
        <p className="mt-1 text-[11px] text-[#7f92a6]">
          Only verified URLs are linked directly. Other references are listed by name and marked unverified so no broken links are guessed.
        </p>
        <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
          {state.resources.map((r) => (
            <div key={r.id} className="rounded border border-[#1d2937] bg-[#0d141c] p-2.5">
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-[#dce6f0]">
                  {r.stage_number === 0 ? 'All Stages' : `Stage ${r.stage_number}`} · {r.title}
                </span>
                <span className={`shrink-0 font-mono text-[10px] ${r.verified ? 'text-[#4ee496]' : 'text-[#8c9eae]'}`}>
                  {r.verified ? 'VERIFIED' : 'UNVERIFIED'}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#8fa3b7]">{r.summary}</p>
              {r.verified && r.url && (
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11px] text-[#6ec2f5] hover:underline"
                >
                  Open repository <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Tool Manuals quick browser */}
      <section className="border-t border-[#1c2733] pt-4">
        <h2 className="font-display text-sm font-semibold text-[#eef4fa]">
          Tool Manuals ({state.manuals.length})
        </h2>
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#5e7287]" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter manuals (nmap, suricata, yara…)"
            aria-label="Filter tool manuals"
            className="w-full rounded border border-[#243242] bg-[#0a0f15] py-1.5 pr-3 pl-8 text-xs text-[#e6eef6] placeholder-[#526578] focus:border-[#3ee08b] focus:outline-none"
          />
        </div>
        <div className="mt-2 max-h-52 space-y-1 overflow-y-auto pr-1">
          {filteredManuals.map((m) => (
            <button
              key={m.tool}
              type="button"
              onClick={() => onInsertCommand(`man ${m.tool}`, true)}
              className="flex w-full items-baseline justify-between gap-2 rounded border border-transparent px-2 py-1.5 text-left hover:border-[#243242] hover:bg-[#101822]"
            >
              <span className="font-mono font-semibold text-[#7ef0b4]">{m.tool}</span>
              <span className="truncate text-[11px] text-[#8ba1b7]">{m.summary}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
