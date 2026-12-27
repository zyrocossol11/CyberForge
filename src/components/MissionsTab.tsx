import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Lightbulb, Lock, Play, Radio, ShieldAlert } from 'lucide-react';
import type { AppState } from '../types';

interface MissionsTabProps {
  state: AppState;
  selectedStage: number;
  onSelectStage: (stage: number) => void;
  onRevealHint: (missionId: number) => void;
  onInsertCommand: (cmd: string, run?: boolean) => void;
  onDismissTutorial: () => void;
}

export function MissionsTab({
  state,
  selectedStage,
  onSelectStage,
  onRevealHint,
  onInsertCommand,
  onDismissTutorial,
}: MissionsTabProps) {
  const [showBonus, setShowBonus] = useState(false);
  const [showWireless, setShowWireless] = useState(false);

  const stage = state.stages.find((s) => s.stage_number === selectedStage) ?? state.stages[0];
  const stageMissions = state.missions.filter((m) => m.stage_number === selectedStage);
  const coreBonuses = state.bonusDrills.filter((b) => b.track === 'core' && b.stage_number === selectedStage);
  const wirelessBonuses = state.bonusDrills.filter((b) => b.track === 'wireless');

  const stageUnlocked = (num: number) =>
    Boolean(state.player.sandbox_mode) || num <= state.player.current_stage;

  const totalCompleted = state.missions.filter((m) => m.status === 'completed').length;

  return (
    <div className="space-y-5 p-4">
      {/* Dismissible compact first-run tutorial strip */}
      {!state.player.tutorial_seen && (
        <div className="rounded border border-[#2d4c40] bg-[#0e1915] p-3 text-xs leading-relaxed text-[#c6e8d5]">
          <div className="flex items-start justify-between gap-2">
            <strong className="font-semibold text-[#7ef0b4]">Quick Start</strong>
            <button
              type="button"
              onClick={onDismissTutorial}
              className="text-[11px] text-[#8ebca4] hover:text-[#eef6fb]"
            >
              Dismiss
            </button>
          </div>
          <p className="mt-1">
            Each stage has 5 required steps: 3 drills, a Boss Lab, and a Blue-Team defense. Type commands in the terminal or click <span className="font-mono text-[#7ef0b4]">Run</span> on hints/drills.
          </p>
        </div>
      )}

      {/* Adaptive SOC Alerts when trace > 75 */}
      {state.alerts.length > 0 && (
        <div className="rounded border border-[#5d2e33] bg-[#1a1012] p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f48f8f]">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Recent SOC Alerts ({state.alerts.length})
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#e6c2c2]">
            {state.alerts[0].title}: {state.alerts[0].message}
          </p>
          <div className="mt-1 font-mono text-[11px] text-[#a37d7d]">
            Trace {state.alerts[0].trace_at}% · {state.alerts[0].source}
          </div>
        </div>
      )}

      {/* Stage selector strip */}
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="font-display text-sm font-semibold text-[#eef4fa]">
            Campaign Stages
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#7b90a6]">
            {totalCompleted}/60 steps done
          </span>
        </div>
        <div className="grid grid-cols-6 gap-1.5">
          {state.stages.map((s) => {
            const unlocked = stageUnlocked(s.stage_number);
            const doneCount = state.missions.filter(
              (m) => m.stage_number === s.stage_number && m.status === 'completed'
            ).length;
            const active = selectedStage === s.stage_number;
            return (
              <button
                key={s.stage_number}
                type="button"
                disabled={!unlocked}
                onClick={() => onSelectStage(s.stage_number)}
                aria-label={`Stage ${s.stage_number}: ${s.title}${unlocked ? '' : ' (locked)'}`}
                className={`flex flex-col items-center justify-center rounded border py-1.5 font-mono text-xs tabular-nums transition-colors ${
                  active
                    ? 'border-[#3ee08b] bg-[#3ee08b]/15 text-[#eef6fb]'
                    : doneCount === 5
                      ? 'border-[#27543f] bg-[#102019] text-[#5ce39a] hover:border-[#3ee08b]/70'
                      : unlocked
                        ? 'border-[#243242] bg-[#111922] text-[#a8bacb] hover:border-[#3d546d]'
                        : 'cursor-not-allowed border-[#17202b] bg-[#0b1016] text-[#47586b]'
                }`}
              >
                <span>{String(s.stage_number).padStart(2, '0')}</span>
                <span className="text-[10px] text-[#7f92a6]">
                  {unlocked ? `${doneCount}/5` : <Lock className="inline h-2.5 w-2.5" aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active stage heading */}
      {stage && (
        <div className="border-t border-[#1c2733] pt-4">
          <div className="text-xs text-[#7f92a6]">
            Stage {stage.stage_number} · {stage.category}
          </div>
          <h3 className="mt-0.5 font-display text-lg font-semibold text-[#eef4fa]">
            {stage.title}
          </h3>
          <div className="mt-1 font-mono text-xs text-[#6ec2f5]">{stage.tool_name}</div>
          <p className="mt-2 text-xs leading-relaxed text-[#9fb1c3]">
            Defense focus: {stage.defensive_summary}
          </p>
        </div>
      )}

      {/* 5-step checklist */}
      <div className="space-y-2.5">
        {stageMissions.map((m) => {
          const isDone = m.status === 'completed';
          const isActive = m.status === 'active' || Boolean(state.player.sandbox_mode);
          const hints = [m.hint_1, m.hint_2, m.hint_3].slice(0, m.hints_used);
          return (
            <article
              key={m.id}
              className={`rounded border p-3 transition-colors ${
                isDone
                  ? 'border-[#204535] bg-[#0d1713]'
                  : isActive
                    ? 'border-[#2d4054] bg-[#111923]'
                    : 'border-[#19232f] bg-[#0c1218] opacity-75'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#7b90a6]">
                    {m.step_order}. {m.mission_type} · {m.xp_reward} XP · {m.credit_reward} cr
                  </div>
                  <h4 className="mt-0.5 text-sm font-semibold text-[#e6eef6]">{m.title}</h4>
                </div>
                <span
                  className={`shrink-0 font-mono text-[11px] font-semibold ${
                    isDone ? 'text-[#4ee496]' : isActive ? 'text-[#6ec2f5]' : 'text-[#5a6d80]'
                  }`}
                >
                  {isDone ? (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      PASS
                    </span>
                  ) : isActive ? (
                    'ACTIVE'
                  ) : (
                    'LOCKED'
                  )}
                </span>
              </div>

              <p className="mt-1.5 text-xs leading-relaxed text-[#a8bacb]">{m.briefing}</p>

              {/* Tiered hints */}
              {hints.length > 0 && (
                <div className="mt-2.5 space-y-1 border-t border-[#1e2a38] pt-2 text-xs text-[#e6ca8e]">
                  {hints.map((h, i) => (
                    <div key={i} className="flex items-start justify-between gap-2">
                      <span>
                        <strong className="font-medium">Hint {i + 1}:</strong> {h}
                      </span>
                      {i === 2 && h.startsWith('Run: ') && (
                        <button
                          type="button"
                          onClick={() => onInsertCommand(h.replace(/^Run:\s*/, ''), true)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-[#3d5648] bg-[#13221c] px-2 py-0.5 font-mono text-[11px] text-[#7ef0b4] hover:border-[#3ee08b]"
                        >
                          <Play className="h-2.5 w-2.5" aria-hidden="true" />
                          Run
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!isDone && isActive && m.hints_used < 3 && (
                <div className="mt-2.5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onRevealHint(m.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#f0b14d] hover:text-[#ffd27d]"
                  >
                    <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                    Reveal hint {m.hints_used + 1}/3
                  </button>
                  <button
                    type="button"
                    onClick={() => onInsertCommand(`mentor help with ${m.title}`, true)}
                    className="text-xs font-medium text-[#6ec2f5] hover:text-[#9dd8fb]"
                  >
                    Ask mentor
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Bonus drills for added tools in this stage */}
      {coreBonuses.length > 0 && (
        <div className="border-t border-[#1c2733] pt-3">
          <button
            type="button"
            onClick={() => setShowBonus((v) => !v)}
            aria-expanded={showBonus}
            className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#c5d6e6] hover:text-[#eef4fa]"
          >
            <span>Bonus Tool Drills ({coreBonuses.filter((b) => b.completed).length}/{coreBonuses.length})</span>
            {showBonus ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          {showBonus && (
            <div className="mt-2 space-y-2">
              {coreBonuses.map((b) => (
                <div key={b.id} className="rounded border border-[#1f2c3a] bg-[#0e151d] p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#6ec2f5]">{b.tool_name}</span>
                    <span className={b.completed ? 'font-mono text-[11px] text-[#4ee496]' : 'font-mono text-[11px] text-[#7f92a6]'}>
                      {b.completed ? 'DONE' : `+${b.xp_reward} XP`}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[#a8bacb]">{b.briefing}</div>
                  <button
                    type="button"
                    onClick={() => onInsertCommand(`man ${b.tool_name}`, true)}
                    className="mt-1.5 font-mono text-[11px] text-[#84d8ad] hover:underline"
                  >
                    man {b.tool_name}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Optional Wireless & Network Attack Track */}
      <div className="border-t border-[#1c2733] pt-3">
        <button
          type="button"
          onClick={() => setShowWireless((v) => !v)}
          aria-expanded={showWireless}
          className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#c5d6e6] hover:text-[#eef4fa]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-[#f0b14d]" aria-hidden="true" />
            Wireless & Network Track ({wirelessBonuses.filter((b) => b.completed).length}/{wirelessBonuses.length})
          </span>
          {showWireless ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        {showWireless && (
          <div className="mt-2 space-y-2">
            <p className="text-[11px] text-[#7f92a6]">
              Optional simulated track over seeded access points and LAN traffic — zero real packets or NIC access.
            </p>
            {wirelessBonuses.map((b) => (
              <div key={b.id} className="rounded border border-[#1f2c3a] bg-[#0e151d] p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#f0b14d]">{b.tool_name}</span>
                  <span className={b.completed ? 'font-mono text-[11px] text-[#4ee496]' : 'font-mono text-[11px] text-[#7f92a6]'}>
                    {b.completed ? 'DONE' : `+${b.xp_reward} XP`}
                  </span>
                </div>
                <div className="mt-0.5 text-[#a8bacb]">{b.briefing}</div>
                <button
                  type="button"
                  onClick={() => onInsertCommand(`man ${b.tool_name}`, true)}
                  className="mt-1.5 font-mono text-[11px] text-[#6ec2f5] hover:underline"
                >
                  man {b.tool_name}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
