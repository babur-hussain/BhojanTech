export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  durationMs?: number;
  action?: ToastAction;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  durationMs?: number;
  action?: ToastAction;
}

export interface ConfirmOptions {
  title?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}

export interface PromptOptions {
  title?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
}

interface ConfirmRequest extends ConfirmOptions {
  message: string;
  resolve: (value: boolean) => void;
}

interface PromptRequest extends PromptOptions {
  message: string;
  resolve: (value: string | null) => void;
}

type Listener = {
  onToast: (t: ToastItem) => void;
  onConfirm: (req: ConfirmRequest) => void;
  onPrompt: (req: PromptRequest) => void;
};

const listeners = new Set<Listener>();

export function registerFeedbackListener(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitToast(
  variant: ToastVariant,
  message: string,
  durationOrOptions: number | ToastOptions = 4000
) {
  const opts: ToastOptions =
    typeof durationOrOptions === 'number' ? { durationMs: durationOrOptions } : durationOrOptions;
  const item: ToastItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    variant,
    message,
    durationMs: opts.durationMs ?? 4000,
    action: opts.action,
  };
  if (listeners.size === 0) {
    console.warn(`[toast:${variant}]`, message);
    return;
  }
  listeners.forEach((l) => l.onToast(item));
}

export const toast = {
  success: (message: string, durationOrOptions?: number | ToastOptions) =>
    emitToast('success', message, durationOrOptions),
  error: (message: string, durationOrOptions: number | ToastOptions = 5000) =>
    emitToast('error', message, durationOrOptions),
  info: (message: string, durationOrOptions?: number | ToastOptions) =>
    emitToast('info', message, durationOrOptions),
  warning: (message: string, durationOrOptions?: number | ToastOptions) =>
    emitToast('warning', message, durationOrOptions),
};

export function confirmDialog(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  if (listeners.size === 0) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const first = listeners.values().next().value;
    if (first) {
      first.onConfirm({ message, ...options, resolve });
    } else {
      resolve(false);
    }
  });
}

export function promptDialog(message: string, options: PromptOptions = {}): Promise<string | null> {
  if (listeners.size === 0) {
    return Promise.resolve(null);
  }
  return new Promise<string | null>((resolve) => {
    const first = listeners.values().next().value;
    if (first) {
      first.onPrompt({ message, ...options, resolve });
    } else {
      resolve(null);
    }
  });
}
