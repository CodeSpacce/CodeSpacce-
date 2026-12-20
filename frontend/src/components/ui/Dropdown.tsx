import { Check, ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useCallback, useId, useRef, useState } from 'react';
import { useDismiss } from '../../hooks/useDismiss';
import type { DropdownOption } from '../../types/ui';
import { cn } from '../../utils/cn';

export interface DropdownProps<T extends string = string> {
  label?: string;
  options: ReadonlyArray<DropdownOption<T>>;
  value?: T;
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  error?: string;
  className?: string;
}

export default function Dropdown<T extends string = string>({
  label,
  options,
  value,
  onChange,
  placeholder = 'Select an option',
  disabled = false,
  error,
  className,
}: DropdownProps<T>) {
  const triggerId = useId();
  const listboxId = useId();
  const errorId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, options.findIndex((opt) => opt.value === value))
  );

  const selected = options.find((opt) => opt.value === value);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  useDismiss(containerRef, open, close);

  const selectAtIndex = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    setOpen(false);
  };

  const findNextEnabledIndex = (start: number, step: 1 | -1): number => {
    if (options.length === 0) return -1;
    let idx = start;
    for (let count = 0; count < options.length; count += 1) {
      idx = (idx + step + options.length) % options.length;
      if (!options[idx].disabled) return idx;
    }
    return -1;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          const selectedIdx = options.findIndex((opt) => opt.value === value && !opt.disabled);
          setActiveIndex(selectedIdx >= 0 ? selectedIdx : findNextEnabledIndex(-1, 1));
        } else {
          setActiveIndex((prev) => findNextEnabledIndex(prev, 1));
        }
        break;
      }
      case 'ArrowUp': {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          const selectedIdx = options.findIndex((opt) => opt.value === value && !opt.disabled);
          setActiveIndex(selectedIdx >= 0 ? selectedIdx : findNextEnabledIndex(0, -1));
        } else {
          setActiveIndex((prev) => findNextEnabledIndex(prev, -1));
        }
        break;
      }
      case 'Enter':
      case ' ': {
        if (open) {
          event.preventDefault();
          selectAtIndex(activeIndex);
        }
        break;
      }
      case 'Home': {
        if (open) {
          event.preventDefault();
          setActiveIndex(findNextEnabledIndex(-1, 1));
        }
        break;
      }
      case 'End': {
        if (open) {
          event.preventDefault();
          setActiveIndex(findNextEnabledIndex(0, -1));
        }
        break;
      }
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className={cn('relative text-left', className)}>
      {label ? (
        <label
          htmlFor={triggerId}
          className="mb-1.5 block px-0.5 text-xs font-medium text-[var(--cs-muted)]"
        >
          {label}
        </label>
      ) : null}

      <button
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={cn(
          'cs-field h-12 w-full justify-between text-left text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] disabled:cursor-not-allowed disabled:opacity-60',
          error && 'is-invalid'
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5 truncate">
          {selected?.icon ? (
            <span className="inline-flex shrink-0 text-[var(--cs-muted)]">{selected.icon}</span>
          ) : null}
          <span
            className={cn(
              'truncate',
              selected ? 'text-[var(--cs-navy)]' : 'text-[var(--cs-placeholder)]'
            )}
          >
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-[var(--cs-muted)] transition-transform duration-200',
            open && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-labelledby={label ? triggerId : undefined}
          className="absolute z-30 mt-2 max-h-60 w-full overflow-auto rounded-[14px] border border-[var(--cs-border)] bg-white p-1.5 shadow-xl dark:bg-[#161e29]"
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === activeIndex;

            return (
              <li
                key={option.value}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                onMouseEnter={() => {
                  if (!option.disabled) setActiveIndex(index);
                }}
                onClick={() => selectAtIndex(index)}
                className={cn(
                  'flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition-colors',
                  option.disabled && 'cursor-not-allowed opacity-50',
                  isActive && !option.disabled && 'bg-[var(--cs-emerald)]/12',
                  isSelected
                    ? 'font-medium text-[var(--cs-logo-emerald)]'
                    : 'text-[var(--cs-navy)]'
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {option.icon ? <span className="shrink-0">{option.icon}</span> : null}
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.description ? (
                      <span className="block truncate text-xs text-[var(--cs-muted)]">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </span>
                {isSelected ? (
                  <Check className="h-4 w-4 shrink-0 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 px-1 text-xs font-medium text-[var(--cs-coral-text)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
