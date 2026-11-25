import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  HardDriveDownload,
  Info,
  Pause,
  ReceiptText,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  UserCheck,
  X,
} from 'lucide-react';
import {
  computeProgressRatio,
  computeRemainingMs,
  type ToastIconKind,
  type ToastItem,
  type ToastTone,
} from '../utils/toastQueue';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onExpireCheck: (now: number) => void;
}

function renderDynamicIcon(iconKind: ToastIconKind) {
  const iconClass = 'h-4.5 w-4.5';
  switch (iconKind) {
    case 'error':
      return <AlertOctagon className={iconClass} />;
    case 'warning':
      return <AlertTriangle className={iconClass} />;
    case 'info':
      return <Info className={iconClass} />;
    case 'payment':
      return <ReceiptText className={iconClass} />;
    case 'sale':
      return <ShoppingBag className={iconClass} />;
    case 'backup':
      return <HardDriveDownload className={iconClass} />;
    case 'export':
      return <FileCheck2 className={iconClass} />;
    case 'device':
      return <Smartphone className={iconClass} />;
    case 'client':
      return <UserCheck className={iconClass} />;
    case 'security':
      return <ShieldCheck className={iconClass} />;
    case 'check':
    default:
      return <CheckCircle2 className={iconClass} />;
  }
}

const TONE_STYLES: Record<
  ToastTone,
  {
    cardBorder: string;
    iconBox: string;
    iconAnim: string;
    titleText: string;
    timerBadge: string;
    progressBar: string;
  }
> = {
  success: {
    cardBorder: 'border-emerald-200/90 dark:border-emerald-500/30',
    iconBox:
      'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-400 dark:ring-emerald-500/30',
    iconAnim: 'animate-toast-pop',
    titleText: 'text-slate-900 dark:text-slate-100',
    timerBadge:
      'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    progressBar: 'bg-emerald-500 dark:bg-emerald-400',
  },
  error: {
    cardBorder: 'border-red-200/90 dark:border-red-500/35',
    iconBox:
      'bg-red-50 text-red-600 ring-1 ring-red-200/80 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/30',
    iconAnim: 'animate-toast-shake',
    titleText: 'text-red-900 dark:text-red-200',
    timerBadge: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
    progressBar: 'bg-red-500 dark:bg-red-400',
  },
  warning: {
    cardBorder: 'border-amber-200/90 dark:border-amber-500/35',
    iconBox:
      'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-500/30',
    iconAnim: 'animate-toast-shake',
    titleText: 'text-amber-950 dark:text-amber-200',
    timerBadge:
      'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    progressBar: 'bg-amber-500 dark:bg-amber-400',
  },
  info: {
    cardBorder: 'border-teal-200/90 dark:border-teal-500/35',
    iconBox:
      'bg-teal-50 text-teal-700 ring-1 ring-teal-200/80 dark:bg-teal-500/15 dark:text-teal-400 dark:ring-teal-500/30',
    iconAnim: 'animate-toast-pop',
    titleText: 'text-slate-900 dark:text-slate-100',
    timerBadge: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
    progressBar: 'bg-teal-600 dark:bg-teal-400',
  },
};

export function ToastContainer({
  toasts,
  onDismiss,
  onPause,
  onResume,
  onExpireCheck,
}: ToastContainerProps) {
  const [now, setNow] = useState(() => Date.now());

  const hasActiveRunningToast = toasts.some((t) => !t.paused);

  useEffect(() => {
    if (toasts.length === 0) return;

    let frameId = 0;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      onExpireCheck(current);
      if (hasActiveRunningToast) {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (hasActiveRunningToast) {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, [toasts.length, hasActiveRunningToast, onExpireCheck]);

  if (toasts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Notificações do sistema"
      className="pointer-events-none fixed bottom-4 right-4 left-4 z-[60] flex flex-col items-end gap-3 sm:left-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm"
    >
      {toasts.map((toast) => {
        const style = TONE_STYLES[toast.tone];
        const remainingMs = computeRemainingMs(toast, now);
        const progressPct = Math.round(computeProgressRatio(toast, now) * 1000) / 10;
        const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));

        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
            onMouseEnter={() => onPause(toast.id)}
            onMouseLeave={() => onResume(toast.id)}
            onFocus={() => onPause(toast.id)}
            onBlur={() => onResume(toast.id)}
            className={`pointer-events-auto relative w-full overflow-hidden rounded-2xl border bg-white/95 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.18)] backdrop-blur-md transition-shadow hover:shadow-[0_18px_40px_-10px_rgba(15,23,42,0.24)] dark:bg-[#0E1525]/95 dark:shadow-[0_16px_42px_-10px_rgba(0,0,0,0.65)] animate-toast-in ${style.cardBorder}`}
          >
            <div className="flex items-start gap-3.5 p-4">
              {/* Dynamic Animated Icon */}
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${style.iconBox}`}
              >
                <span className={style.iconAnim}>{renderDynamicIcon(toast.iconKind)}</span>
              </div>

              {/* Content + Live Timer Badge */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className={`truncate text-sm font-semibold ${style.titleText}`}>{toast.title}</p>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${style.timerBadge}`}
                    title={toast.paused ? 'Temporizador pausado enquanto em foco' : `Fecha automaticamente em ${remainingSec}s`}
                  >
                    {toast.paused ? (
                      <>
                        <Pause className="h-2.5 w-2.5" />
                        <span>Pausado</span>
                      </>
                    ) : (
                      <span>{remainingSec}s</span>
                    )}
                  </span>
                </div>
                <p className="mt-1 text-sm font-normal leading-snug text-slate-600 dark:text-slate-300">
                  {toast.message}
                </p>
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label={`Fechar notificação: ${toast.title}`}
                className=" -mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Countdown Timer Bar */}
            <div className="h-1 w-full bg-slate-100 dark:bg-slate-800/80" aria-hidden="true">
              <div
                className={`h-full transition-none ${style.progressBar}`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
