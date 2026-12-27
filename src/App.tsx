import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createProceduralWorld,
  dismissTutorial,
  fetchState,
  resetProgress,
  revealHint,
  runCommand,
  toggleSandbox,
  upgradeStat,
} from './api';
import { HudPane, type HudTabKey } from './components/HudPane';
import type { InspectorMode } from './components/InspectorTab';
import { StatusBar } from './components/StatusBar';
import { TerminalPane, type TranscriptEntry } from './components/TerminalPane';
import type { AppState } from './types';

function makeWelcomeEntries(state: AppState): TranscriptEntry[] {
  return [
    {
      id: 1,
      lines: [
        { text: 'CyberForge: Zero-to-Root  —  Interactive 12-Stage Security Simulator', tone: 'accent' },
        { text: 'All targets live inside fictional subnet 10.13.37.0/24. No host commands or external target requests ever run.', tone: 'dim' },
        {
          text: `Loaded profile: ${state.player.handle} · Stage ${state.player.current_stage}/12 · XP ${state.player.xp} · ${state.aiEnabled ? 'Mentor Connected' : 'Offline Hint Mode Active'}`,
          tone: 'info',
        },
        { text: 'Start with `ls -la`, `cat .hidden_note`, `help`, `stages`, or `man nmap`.', tone: 'default' },
      ],
    },
  ];
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<HudTabKey>('missions');
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>('http');
  const [selectedStage, setSelectedStage] = useState<number>(1);
  const [toast, setToast] = useState<string | null>(null);
  const [externalCommand, setExternalCommand] = useState<{ seq: number; value: string; run?: boolean } | null>(null);
  const nextIdRef = useRef(2);
  const seqRef = useRef(1);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  }, []);

  useEffect(() => {
    fetchState()
      .then((initial) => {
        setState(initial);
        setSelectedStage(initial.player.current_stage);
        setEntries(makeWelcomeEntries(initial));
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to CyberForge backend.');
      });
  }, []);

  const handleExecute = useCallback(
    async (cmd: string) => {
      const trimmed = cmd.trim();
      if (!trimmed) return;
      setBusy(true);
      try {
        const res = await runCommand(trimmed);
        setState(res.state);
        if (res.clear) {
          setEntries([]);
        } else {
          const extraLines = [...res.lines];
          for (const m of res.completedMissions) {
            extraLines.push({
              text: `[MISSION COMPLETE] ${m.title}  (+${m.xp} XP, +${m.credits} credits)${m.stageAdvanced ? ' — Next stage unlocked!' : ''}`,
              tone: 'ok',
            });
            if (m.stageAdvanced) {
              setSelectedStage(res.state.player.current_stage);
              flashToast(`Stage ${res.state.player.current_stage} unlocked`);
            }
          }
          for (const b of res.completedBonuses) {
            extraLines.push({
              text: `[BONUS DRILL] ${b.tool}: ${b.title}  (+${b.xp} XP, +${b.credits} credits)`,
              tone: 'accent',
            });
          }
          const id = nextIdRef.current++;
          setEntries((prev) => [
            ...prev.slice(-140),
            {
              id,
              command: trimmed,
              lines: extraLines,
              bars: res.bars,
              manPage: res.manPage,
            },
          ]);
        }
        if (res.openInspectorTab) {
          setActiveTab('inspector');
          setInspectorMode(res.openInspectorTab);
        }
        if (res.alert) {
          flashToast(`${res.alert.title}: trace ${res.alert.trace_at}%`);
        }
      } catch (err) {
        const id = nextIdRef.current++;
        setEntries((prev) => [
          ...prev,
          {
            id,
            command: trimmed,
            lines: [{ text: err instanceof Error ? err.message : 'Command error', tone: 'err' }],
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [flashToast]
  );

  const handleInsertCommand = useCallback((value: string, run = false) => {
    seqRef.current += 1;
    setExternalCommand({ seq: seqRef.current, value, run });
  }, []);

  const handleToggleSandbox = async () => {
    if (!state) return;
    try {
      const next = await toggleSandbox(!state.player.sandbox_mode);
      setState(next);
      flashToast(next.player.sandbox_mode ? 'Sandbox unlock enabled' : 'Sandbox unlock disabled');
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Unable to toggle sandbox mode');
    }
  };

  const handleRevealHint = async (missionId: number) => {
    try {
      const next = await revealHint(missionId);
      setState(next);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Unable to reveal hint');
    }
  };

  const handleUpgrade = async (target: 'cpu' | 'ram') => {
    try {
      const next = await upgradeStat(target);
      setState(next);
      flashToast(`Upgraded ${target.toUpperCase()} level`);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Upgrade failed');
    }
  };

  const handleGenerateWorld = async () => {
    try {
      const { generated, state: next } = await createProceduralWorld();
      setState(next);
      setActiveTab('map');
      setEntries((prev) => [
        ...prev,
        {
          id: nextIdRef.current++,
          lines: [
            { text: `Sandbox World Generated: ${generated.world.company_name} (${generated.source})`, tone: 'accent' },
            { text: generated.world.summary, tone: 'default' },
            { text: `Hosts: ${generated.addedIps.join(', ') || 'already present'}`, tone: 'ok' },
            { text: `Clue: ${generated.world.email_clue}`, tone: 'info' },
          ],
        },
      ]);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Unable to generate sandbox world');
    }
  };

  const handleReset = async () => {
    try {
      const next = await resetProgress();
      setState(next);
      setSelectedStage(1);
      setEntries(makeWelcomeEntries(next));
      flashToast('Databases reset to Stage 1');
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Unable to reset databases');
    }
  };

  const handleDismissTutorial = async () => {
    try {
      const next = await dismissTutorial();
      setState(next);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Unable to dismiss tutorial');
    }
  };

  if (loadError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#090d11] p-6 text-center">
        <div className="max-w-md rounded border border-[#5d2e33] bg-[#160f11] p-6">
          <h1 className="font-display text-lg font-semibold text-[#f48f8f]">
            CyberForge Unavailable
          </h1>
          <p className="mt-2 text-sm text-[#d9b8b8]">{loadError}</p>
        </div>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#090d11] font-mono text-sm text-[#6e8297]">
        Initializing CyberForge simulation…
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#090d11] lg:h-screen lg:overflow-hidden">
      <StatusBar
        player={state.player}
        onToggleSandbox={handleToggleSandbox}
        onShowTutorial={() => handleInsertCommand('tutorial', true)}
        onReset={handleReset}
      />

      <main className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <div className="flex-1 lg:min-h-0 lg:w-[65%]">
          <TerminalPane
            entries={entries}
            cwd={state.player.cwd}
            handle={state.player.handle}
            history={state.recentCommands}
            busy={busy}
            onExecute={handleExecute}
            externalCommand={externalCommand}
          />
        </div>
        <div className="lg:min-h-0 lg:w-[35%]">
          <HudPane
            state={state}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            inspectorMode={inspectorMode}
            onInspectorModeChange={setInspectorMode}
            selectedStage={selectedStage}
            onSelectStage={setSelectedStage}
            onRevealHint={handleRevealHint}
            onInsertCommand={handleInsertCommand}
            onStateUpdate={setState}
            onUpgrade={handleUpgrade}
            onGenerateWorld={handleGenerateWorld}
            onDismissTutorial={handleDismissTutorial}
          />
        </div>
      </main>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-4 z-50 rounded border border-[#2d4c40] bg-[#102019] px-3.5 py-2 font-mono text-xs text-[#91f0be] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
