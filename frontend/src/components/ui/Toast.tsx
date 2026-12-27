import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ToastItem, ToastVariant } from '../../types/ui';
import { cn } from '../../utils/cn';

const DEFAULT_DURATION_MS = 4000;

const VARIANT_META: Record<
  ToastVariant,
  { icon: typeof Info; accentClass: string; role: 'status' | 'alert' }
> = {
  info: {
    icon: Info,
    accentClass: 'text-[var(--cs-logo-emerald)]',
    role: 'status',
  },
  success: {
    icon: CheckCircle2,
    accentClass: 'text-[var(--cs-logo-emerald)]',
    role: 'status',
  },
  warning: {
    icon: AlertTriangle,
    accentClass: 'text-[var(--cs-coral-text)]',
    role: 'status',
  },
  error: {
    icon: AlertCircle,
    accentClass: 'text-[var(--cs-coral-text)]',
    role: 'alert',
  },
};

export interface ToastProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  const variant = toast.variant ?? 'info';
  const meta = VARIANT_META[variant];
  const Icon = meta.icon;

  return (
    <div
      role={meta.role}
      className={cn(
        'cs-glass-card cs-rise pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-[16px] bg-[var(--cs-surface-solid)] p-3.5 text-left',
        variant === 'error' && 'border-[var(--cs-coral)]/60'
      )}
    >
      <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', meta.accentClass)} aria-hidden="true" />

      <div className="min-w-0 flex-1">
        {toast.title ? (
          <p className="text-sm font-semibold text-[var(--cs-navy)]">{toast.title}</p>
        ) : null}
        <p className="text-xs leading-relaxed text-[var(--cs-muted)]">{toast.message}</p>
      </div>

      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--cs-muted)] transition-colors hover:text-[var(--cs-navy)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--cs-coral)]"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

interface ToastContextValue {
  notify: (toast: Omit<ToastItem, 'id'>) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const counterRef = useRef(0);

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const notify = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      counterRef.current += 1;
      const id = `cs-toast-${counterRef.current}`;
      const duration = toast.durationMs ?? DEFAULT_DURATION_MS;

      setToasts((prev) => [...prev, { ...toast, id }]);

      if (duration > 0) {
        const timer = window.setTimeout(() => dismiss(id), duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [dismiss]
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ notify, dismiss, clearAll }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed right-4 bottom-20 left-4 z-50 flex flex-col items-end gap-2.5 sm:left-auto sm:w-full sm:max-w-sm"
      >
        {toasts.map((item) => (
          <Toast key={item.id} toast={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider.');
  }
  return ctx;
}
