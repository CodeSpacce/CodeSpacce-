import { Command, Search } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface CommandItem {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  icon?: ReactNode;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: ReadonlyArray<CommandItem>;
  onClose: () => void;
}

export default function CommandPalette({ open, commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) || cmd.category.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const clampedIndex = Math.min(selectedIndex, Math.max(0, filtered.length - 1));

  const runSelected = (index: number) => {
    const item = filtered[index];
    if (!item) return;
    onClose();
    item.action();
  };

  return createPortal(
    <div
      className="cs-ide fixed inset-0 z-[70] flex items-start justify-center bg-black/55 px-3 pt-10 backdrop-blur-sm sm:px-4 sm:pt-16"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-5rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-300/90 bg-white text-left text-[#1c2228] shadow-2xl dark:border-white/15 dark:bg-[#141b24] dark:text-[#e6edf3]"
      >
        <div className="flex shrink-0 items-center gap-2.5 border-b border-slate-200 px-3.5 py-2.5 dark:border-white/10">
          <Search
            className="h-4 w-4 shrink-0 text-[#5a6572] dark:text-[#93a1b2]"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length === 0 ? 0 : (prev + 1) % filtered.length
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runSelected(clampedIndex);
              }
            }}
            placeholder="Type a command or file action..."
            aria-label="Search commands"
            className="min-w-0 flex-1 bg-transparent text-sm text-[#1c2228] placeholder:text-[#788492] focus:outline-none dark:text-[#e6edf3] dark:placeholder:text-[#6d7b8c]"
          />
          <kbd className="shrink-0 rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#5a6572] dark:border-white/15 dark:bg-white/5 dark:text-[#93a1b2]">
            ESC
          </kbd>
        </div>

        <ul role="listbox" className="cs-ide-scroll flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-[#5a6572] dark:text-[#93a1b2]">
              No matching commands found.
            </li>
          ) : (
            filtered.map((cmd, index) => {
              const isSelected = index === clampedIndex;
              return (
                <li key={cmd.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => runSelected(index)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[#1a7b6b]/12 text-[#1c2228] dark:bg-[#19a97f]/18 dark:text-[#e6edf3]'
                        : 'text-[#5a6572] hover:bg-slate-100 dark:text-[#93a1b2] dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 text-[#1a7b6b] dark:text-[#19a97f]">
                        {cmd.icon ?? <Command className="h-3.5 w-3.5" aria-hidden="true" />}
                      </span>
                      <span className="min-w-0 truncate">
                        <span className="font-medium text-[#1c2228] dark:text-[#e6edf3]">
                          {cmd.label}
                        </span>
                        <span className="ml-2 text-[11px] text-[#788492] dark:text-[#6d7b8c]">
                          {cmd.category}
                        </span>
                      </span>
                    </span>
                    {cmd.shortcut ? (
                      <kbd className="shrink-0 font-mono text-[10px] text-[#5a6572] dark:text-[#93a1b2]">
                        {cmd.shortcut}
                      </kbd>
                    ) : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>,
    document.body
  );
}
