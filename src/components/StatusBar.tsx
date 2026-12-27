import { useState } from 'react';
import { BookOpen, RotateCcw, Shield, ShieldAlert, Unlock } from 'lucide-react';
import type { PlayerState } from '../types';

interface StatusBarProps {
  player: PlayerState;
  onToggleSandbox: () => void;
  onShowTutorial: () => void;
  onReset: () => void;
}

export function StatusBar({ player, onToggleSandbox, onShowTutorial, onReset }: StatusBarProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  const traceState =
    player.trace_level >= 76 ? 'HIGH' : player.trace_level >= 45 ? 'ELEVATED' : 'LOW';
  const traceColor =
    player.trace_level >= 76
      ? 'bg-[#f06464]'
      : player.trace_level >= 45
        ? 'bg-[#f0b14d]'
        : 'bg-[#3ee08b]';

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-[#1c2733] bg-[#0b1016] px-4 py-2.5 lg:flex-nowrap lg:px-5">
      {/* Brand zone */}
      <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
        <Shield className="h-4 w-4 text-[#3ee08b]" aria-hidden="true" />
        <span className="font-display text-base font-bold tracking-tight text-[#eef4fa]">
          CyberForge
        </span>
        <span className="hidden text-xs text-[#6e8196] sm:inline" aria-hidden="true">
          ·
        </span>
        <span className="hidden font-mono text-xs text-[#8fa4b8] sm:inline">
          {player.handle}
        </span>
      </div>

      {/* Live metrics readout — clean unboxed tabular figures */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#a8bacb]">
        <span className="whitespace-nowrap">
          <span className="text-[#6e8196]">Stage </span>
          <strong className="font-semibold text-[#eef4fa]">{player.current_stage}/12</strong>
        </span>
        <span className="text-[#263444]" aria-hidden="true">·</span>
        <span className="whitespace-nowrap">
          <span className="text-[#6e8196]">XP </span>
          <strong className="font-semibold text-[#3ee08b]">{player.xp}</strong>
        </span>
        <span className="text-[#263444]" aria-hidden="true">·</span>
        <span className="whitespace-nowrap">
          <span className="text-[#6e8196]">Credits </span>
          <strong className="font-semibold text-[#f0b14d]">{player.credits}</strong>
        </span>
        <span className="hidden text-[#263444] md:inline" aria-hidden="true">·</span>
        <span className="hidden whitespace-nowrap md:inline">
          <span className="text-[#6e8196]">CPU </span>
          <strong className="font-semibold text-[#d7e2ec]">{player.cpu_level}</strong>
          <span className="text-[#6e8196]"> / RAM </span>
          <strong className="font-semibold text-[#d7e2ec]">{player.ram_level}</strong>
        </span>
        <span className="hidden text-[#263444] sm:inline" aria-hidden="true">·</span>
        <div className="flex items-center gap-2 whitespace-nowrap" aria-label={`Trace level ${player.trace_level} out of 100`}>
          {player.trace_level >= 76 && (
            <ShieldAlert className="h-3.5 w-3.5 text-[#f06464]" aria-hidden="true" />
          )}
          <span className="text-[#6e8196]">Trace</span>
          <div className="h-1.5 w-20 overflow-hidden rounded-sm bg-[#1a2430]">
            <div
              className={`h-full transition-all duration-200 ${traceColor}`}
              style={{ width: `${Math.min(100, player.trace_level)}%` }}
            />
          </div>
          <span
            className={
              player.trace_level >= 76
                ? 'font-semibold text-[#f06464]'
                : player.trace_level >= 45
                  ? 'font-semibold text-[#f0b14d]'
                  : 'text-[#b7c7d6]'
            }
          >
            {player.trace_level}% {traceState}
          </span>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
        <button
          type="button"
          onClick={onToggleSandbox}
          aria-pressed={Boolean(player.sandbox_mode)}
          className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3ee08b] ${
            player.sandbox_mode
              ? 'border-[#f0b14d]/60 bg-[#f0b14d]/15 text-[#f5c878]'
              : 'border-[#253445] bg-[#121a22] text-[#a8bacb] hover:border-[#395069] hover:text-[#eef4fa]'
          }`}
        >
          <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
          Sandbox {player.sandbox_mode ? 'On' : 'Off'}
        </button>

        <button
          type="button"
          onClick={onShowTutorial}
          className="flex items-center gap-1.5 rounded border border-[#253445] bg-[#121a22] px-2.5 py-1 text-xs font-medium text-[#a8bacb] transition-colors hover:border-[#395069] hover:text-[#eef4fa] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3ee08b]"
        >
          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Guide
        </button>

        {!confirmReset ? (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            aria-label="Reset progress"
            className="flex items-center gap-1.5 rounded border border-[#253445] bg-[#121a22] px-2.5 py-1 text-xs font-medium text-[#a8bacb] transition-colors hover:border-[#f06464]/50 hover:text-[#f08b8b] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f06464]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setConfirmReset(false);
                onReset();
              }}
              className="rounded border border-[#f06464]/70 bg-[#f06464]/20 px-2 py-1 text-xs font-semibold text-[#ffd1d1] hover:bg-[#f06464]/30 whitespace-nowrap"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="rounded border border-[#253445] bg-[#121a22] px-2 py-1 text-xs text-[#95a8bb] hover:text-[#eef4fa] whitespace-nowrap"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
