export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export type ToastIconKind =
  | 'check'
  | 'error'
  | 'warning'
  | 'info'
  | 'payment'
  | 'sale'
  | 'backup'
  | 'export'
  | 'device'
  | 'client'
  | 'security';

export interface ToastOptions {
  title?: string;
  durationMs?: number;
  iconKind?: ToastIconKind;
}

export interface ToastItem {
  id: string;
  message: string;
  title: string;
  tone: ToastTone;
  iconKind: ToastIconKind;
  durationMs: number;
  remainingMs: number;
  lastResumedAt: number;
  paused: boolean;
  createdAt: number;
}

export const DEFAULT_TOAST_DURATIONS: Record<ToastTone, number> = {
  success: 4500,
  error: 6500,
  warning: 5500,
  info: 4500,
};

export const MAX_VISIBLE_TOASTS = 4;

export function deriveToastMeta(
  message: string,
  tone: ToastTone,
  options?: ToastOptions,
): { title: string; iconKind: ToastIconKind; durationMs: number } {
  const lower = message.toLowerCase();
  const durationMs =
    typeof options?.durationMs === 'number' && options.durationMs >= 1000
      ? options.durationMs
      : DEFAULT_TOAST_DURATIONS[tone];

  let iconKind: ToastIconKind = options?.iconKind ?? 'check';
  let title = options?.title ?? '';

  if (tone === 'error') {
    iconKind = options?.iconKind ?? 'error';
    if (!title) title = 'Não foi possível concluir';
    return { title, iconKind, durationMs };
  }

  if (tone === 'warning') {
    iconKind = options?.iconKind ?? 'warning';
    if (!title) title = 'Atenção';
    return { title, iconKind, durationMs };
  }

  if (tone === 'info') {
    iconKind = options?.iconKind ?? 'info';
    if (!title) title = 'Informação';
    return { title, iconKind, durationMs };
  }

  // Context-aware title & dynamic icon for success notifications
  if (!options?.iconKind) {
    if (lower.includes('pagamento') || lower.includes('recibo')) {
      iconKind = 'payment';
    } else if (lower.includes('venda') || lower.includes('contrato')) {
      iconKind = 'sale';
    } else if (lower.includes('backup')) {
      iconKind = 'backup';
    } else if (lower.includes('exportado') || lower.includes('relatório')) {
      iconKind = 'export';
    } else if (lower.includes('aparelho')) {
      iconKind = 'device';
    } else if (lower.includes('cliente')) {
      iconKind = 'client';
    } else if (lower.includes('senha') || lower.includes('credenciais')) {
      iconKind = 'security';
    } else {
      iconKind = 'check';
    }
  }

  if (!title) {
    if (iconKind === 'payment') title = 'Pagamento registrado';
    else if (iconKind === 'sale') title = 'Venda confirmada';
    else if (iconKind === 'backup') title = 'Backup concluído';
    else if (iconKind === 'export') title = 'Relatório pronto';
    else if (iconKind === 'security') title = 'Segurança atualizada';
    else title = 'Operação concluída';
  }

  return { title, iconKind, durationMs };
}

export function enqueueToast(
  queue: ToastItem[],
  params: {
    id: string;
    message: string;
    tone?: ToastTone;
    options?: ToastOptions;
    now: number;
    maxVisible?: number;
  },
): ToastItem[] {
  const tone: ToastTone = params.tone ?? 'success';
  const maxVisible = params.maxVisible ?? MAX_VISIBLE_TOASTS;
  const meta = deriveToastMeta(params.message, tone, params.options);

  const nextToast: ToastItem = {
    id: params.id,
    message: params.message,
    title: meta.title,
    tone,
    iconKind: meta.iconKind,
    durationMs: meta.durationMs,
    remainingMs: meta.durationMs,
    lastResumedAt: params.now,
    paused: false,
    createdAt: params.now,
  };

  // Avoid duplicate consecutive identical toast bursts within 600ms by refreshing the existing one
  const existingIdx = queue.findIndex(
    (t) => t.message === params.message && t.tone === tone && params.now - t.createdAt < 600,
  );
  if (existingIdx !== -1) {
    const updated = [...queue];
    updated[existingIdx] = nextToast;
    return updated;
  }

  const nextQueue = [...queue, nextToast];
  if (nextQueue.length > maxVisible) {
    return nextQueue.slice(nextQueue.length - maxVisible);
  }
  return nextQueue;
}

export function dismissToast(queue: ToastItem[], id: string): ToastItem[] {
  return queue.filter((t) => t.id !== id);
}

export function pauseToast(queue: ToastItem[], id: string, now: number): ToastItem[] {
  return queue.map((t) => {
    if (t.id !== id || t.paused) return t;
    const elapsed = Math.max(0, now - t.lastResumedAt);
    return {
      ...t,
      paused: true,
      remainingMs: Math.max(0, t.remainingMs - elapsed),
    };
  });
}

export function resumeToast(queue: ToastItem[], id: string, now: number): ToastItem[] {
  return queue.map((t) => {
    if (t.id !== id || !t.paused) return t;
    return {
      ...t,
      paused: false,
      lastResumedAt: now,
    };
  });
}

export function computeRemainingMs(toast: ToastItem, now: number): number {
  if (toast.paused) return toast.remainingMs;
  const elapsed = Math.max(0, now - toast.lastResumedAt);
  return Math.max(0, toast.remainingMs - elapsed);
}

export function computeProgressRatio(toast: ToastItem, now: number): number {
  if (toast.durationMs <= 0) return 0;
  const remaining = computeRemainingMs(toast, now);
  return Math.max(0, Math.min(1, remaining / toast.durationMs));
}

export function pruneExpiredToasts(queue: ToastItem[], now: number): ToastItem[] {
  return queue.filter((t) => computeRemainingMs(t, now) > 0);
}
