import { BookMarked, CheckSquare, FlaskConical, Network } from 'lucide-react';
import { InspectorTab, type InspectorMode } from './InspectorTab';
import { LibraryTab } from './LibraryTab';
import { MissionsTab } from './MissionsTab';
import { NetworkMapTab } from './NetworkMapTab';
import type { AppState } from '../types';

export type HudTabKey = 'missions' | 'map' | 'inspector' | 'library';

interface HudPaneProps {
  state: AppState;
  activeTab: HudTabKey;
  onTabChange: (tab: HudTabKey) => void;
  inspectorMode: InspectorMode;
  onInspectorModeChange: (m: InspectorMode) => void;
  selectedStage: number;
  onSelectStage: (stage: number) => void;
  onRevealHint: (missionId: number) => void;
  onInsertCommand: (cmd: string, run?: boolean) => void;
  onStateUpdate: (next: AppState) => void;
  onUpgrade: (target: 'cpu' | 'ram') => Promise<void>;
  onGenerateWorld: () => Promise<void>;
  onDismissTutorial: () => void;
}

const TABS: Array<{ key: HudTabKey; label: string; icon: typeof CheckSquare }> = [
  { key: 'missions', label: 'Missions', icon: CheckSquare },
  { key: 'map', label: 'Network', icon: Network },
  { key: 'inspector', label: 'Inspector', icon: FlaskConical },
  { key: 'library', label: 'Library', icon: BookMarked },
];

export function HudPane(props: HudPaneProps) {
  const { activeTab, onTabChange } = props;

  return (
    <aside
      aria-label="Mission and analysis HUD"
      className="flex h-full min-h-[380px] flex-col bg-[#0e141b]"
    >
      <div
        role="tablist"
        aria-label="HUD panels"
        className="grid grid-cols-4 border-b border-[#1c2733] bg-[#0b1016]"
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(key)}
              className={`flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#3ee08b] ${
                active
                  ? 'border-[#3ee08b] bg-[#101822] text-[#eef6fb]'
                  : 'border-transparent text-[#7e93a8] hover:text-[#d7e2ec]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'missions' && (
          <MissionsTab
            state={props.state}
            selectedStage={props.selectedStage}
            onSelectStage={props.onSelectStage}
            onRevealHint={props.onRevealHint}
            onInsertCommand={props.onInsertCommand}
            onDismissTutorial={props.onDismissTutorial}
          />
        )}
        {activeTab === 'map' && (
          <NetworkMapTab
            state={props.state}
            onInsertCommand={props.onInsertCommand}
          />
        )}
        {activeTab === 'inspector' && (
          <InspectorTab
            state={props.state}
            mode={props.inspectorMode}
            onModeChange={props.onInspectorModeChange}
            onStateUpdate={props.onStateUpdate}
            onInsertCommand={props.onInsertCommand}
          />
        )}
        {activeTab === 'library' && (
          <LibraryTab
            state={props.state}
            onUpgrade={props.onUpgrade}
            onGenerateWorld={props.onGenerateWorld}
            onInsertCommand={props.onInsertCommand}
          />
        )}
      </div>
    </aside>
  );
}
