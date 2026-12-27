import { useEffect, useRef, useState } from 'react';
import { fetchAutocomplete } from '../api';
import type { AsciiBar, LineTone, ManPage, TerminalLine } from '../types';

export interface TranscriptEntry {
  id: number;
  command?: string;
  lines: TerminalLine[];
  bars?: AsciiBar[];
  manPage?: ManPage | null;
}

interface TerminalPaneProps {
  entries: TranscriptEntry[];
  cwd: string;
  handle: string;
  history: string[];
  busy: boolean;
  onExecute: (cmd: string) => void;
  externalCommand: { seq: number; value: string; run?: boolean } | null;
}

const TONE_CLASS: Record<LineTone, string> = {
  default: 'text-[#cfe0ee]',
  ok: 'text-[#4ee496]',
  warn: 'text-[#f2bc61]',
  err: 'text-[#f47b7b]',
  info: 'text-[#6ec2f5]',
  dim: 'text-[#6e8297]',
  accent: 'text-[#7ef0b4] font-semibold',
  cmd: 'text-[#eef6fb] font-semibold',
  code: 'text-[#c3d6e8] bg-[#111923] px-1.5 py-0.5 rounded inline-block',
};

function renderAsciiBar(percent: number): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round(clamped / 5);
  return `[${'#'.repeat(filled)}${'-'.repeat(20 - filled)}] ${clamped}%`;
}

export function TerminalPane({
  entries,
  cwd,
  handle,
  history,
  busy,
  onExecute,
  externalCommand,
}: TerminalPaneProps) {
  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries]);

  useEffect(() => {
    if (!externalCommand || externalCommand.seq === lastSeqRef.current) return;
    lastSeqRef.current = externalCommand.seq;
    if (externalCommand.run) {
      onExecute(externalCommand.value);
      setInput('');
      setSuggestions([]);
      setHistIdx(-1);
    } else {
      setInput(externalCommand.value);
      inputRef.current?.focus();
    }
  }, [externalCommand, onExecute]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cmd = input;
    setInput('');
    setSuggestions([]);
    setHistIdx(-1);
    onExecute(cmd);
  };

  const applySuggestion = (choice: string) => {
    const parts = input.split(/\s+/);
    if (parts.length <= 1) {
      setInput(choice + ' ');
    } else {
      parts[parts.length - 1] = choice;
      setInput(parts.join(' ') + ' ');
    }
    setSuggestions([]);
    inputRef.current?.focus();
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(nextIdx);
      setInput(history[nextIdx] ?? '');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      const nextIdx = histIdx + 1;
      if (nextIdx >= history.length) {
        setHistIdx(-1);
        setInput('');
      } else {
        setHistIdx(nextIdx);
        setInput(history[nextIdx] ?? '');
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const matches = await fetchAutocomplete(input);
      if (matches.length === 1) {
        applySuggestion(matches[0]);
      } else if (matches.length > 1) {
        setSuggestions(matches);
      }
      return;
    }
    if (e.key === 'Escape') {
      setSuggestions([]);
    }
  };

  const shortCwd = cwd.replace('/home/operator', '~');

  return (
    <section
      aria-label="Interactive cybersecurity terminal"
      className="crt-surface flex h-full min-h-[420px] flex-col border-b border-[#1c2733] lg:border-r lg:border-b-0"
      onClick={(e) => {
        // Keep clicks on buttons/links from stealing focus unnecessarily
        const tag = (e.target as HTMLElement).tagName;
        if (tag !== 'BUTTON' && tag !== 'A' && window.getSelection()?.toString() === '') {
          inputRef.current?.focus();
        }
      }}
    >
      {/* Scrollback viewport */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3.5 py-3.5 font-mono text-[11px] leading-relaxed sm:text-[13px] lg:px-5 lg:py-4"
        role="log"
        aria-live="polite"
      >
        {entries.map((entry) => (
          <div key={entry.id} className="mb-3">
            {entry.command !== undefined && (
              <div className="mb-1 flex items-start gap-2 break-all">
                <span className="shrink-0 font-semibold text-[#3ee08b]">
                  {handle}@cyberforge:{shortCwd}$
                </span>
                <span className="text-[#eef6fb]">{entry.command}</span>
              </div>
            )}

            {entry.bars?.map((bar, bi) => (
              <div key={bi} className="my-1 font-mono text-xs text-[#6ec2f5]">
                <span>{bar.label}: </span>
                <span className="text-[#3ee08b]">{renderAsciiBar(bar.percent)}</span>
                {bar.detail ? <span className="text-[#889cb0]"> ({bar.detail})</span> : null}
              </div>
            ))}

            {entry.manPage ? (
              <div className="my-2 rounded border border-[#243242] bg-[#0c1219] p-3.5 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#1d2a38] pb-2">
                  <span className="text-sm font-semibold text-[#7ef0b4]">
                    man {entry.manPage.tool}
                  </span>
                  <span className="text-[#7e94aa]">{entry.manPage.synopsis}</span>
                </div>
                <p className="mt-2 font-sans text-[13px] text-[#c7d6e4]">{entry.manPage.summary}</p>
                <div className="mt-3 space-y-1.5">
                  {entry.manPage.sections.map((sec, si) => (
                    <div key={si} className="grid gap-1 sm:grid-cols-[170px_1fr]">
                      <span className={sec.referenceOnly ? 'text-[#76889b]' : 'font-semibold text-[#6ec2f5]'}>
                        {sec.flag}
                        {sec.referenceOnly ? ' (ref)' : ''}
                      </span>
                      <span className="text-[#b8c8d8]">
                        {sec.description}{' '}
                        <span className="text-[#6e8196]">· {sec.example}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-3 border-t border-[#1d2a38] pt-2 text-[#9fd9b8]">
                  Tip: {entry.manPage.proTip}
                </div>
                <div className="mt-1 text-[#ebc175]">
                  Defense: {entry.manPage.defenseNote}
                </div>
              </div>
            ) : (
              entry.lines.map((line, idx) => (
                <pre
                  key={idx}
                  className={`m-0 whitespace-pre-wrap break-words font-mono text-[11px] sm:text-[13px] ${TONE_CLASS[line.tone ?? 'default']}`}
                >
                  {line.text}
                </pre>
              ))
            )}
          </div>
        ))}
      </div>

      {/* Autocomplete bar */}
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#1c2733] bg-[#0b1118] px-4 py-1.5 font-mono text-xs">
          <span className="text-[#6e8196]">Tab matches:</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => applySuggestion(s)}
              className="rounded border border-[#243343] bg-[#131d27] px-2 py-0.5 text-[#a9c7e0] hover:border-[#3ee08b]/60 hover:text-[#3ee08b]"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Command prompt form */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-[#1c2733] bg-[#0a0f15] px-4 py-2.5 lg:px-5"
      >
        <div className="flex items-center gap-2 font-mono text-[13px]">
          <label
            htmlFor="cf-terminal-input"
            className="shrink-0 font-semibold text-[#3ee08b]"
          >
            {handle}@cyberforge:{shortCwd}$
          </label>
          <input
            id="cf-terminal-input"
            ref={inputRef}
            type="text"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={busy ? 'Running command…' : 'Type a command (help, ls -la, nmap -sn 10.13.37.0/24, man nmap)'}
            className="w-full min-w-0 bg-transparent text-[#eef6fb] placeholder-[#4f6275] focus:outline-none"
          />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#607387]">
          <span>Tab autocomplete · Up/Down history · help · stages · man &lt;tool&gt; · mentor &lt;question&gt;</span>
          <span className="font-mono">Isolated subnet 10.13.37.0/24</span>
        </div>
      </form>
    </section>
  );
}
