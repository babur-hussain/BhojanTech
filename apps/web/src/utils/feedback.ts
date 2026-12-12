export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
  durationMs?: number;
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

function emitToast(variant: ToastVariant, message: string, durationMs = 4000) {
  const item: ToastItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    variant,
    message,
    durationMs,
  };
  if (listeners.size === 0) {
    console.warn(`[toast:${variant}]`, message);
    return;
  }
  listeners.forEach((l) => l.onToast(item));
}

export const toast = {
  success: (message: string, durationMs?: number) => emitToast('success', message, durationMs),
  error: (message: string, durationMs = 5000) => emitToast('error', message, durationMs),
  info: (message: string, durationMs?: number) => emitToast('info', message, durationMs),
  warning: (message: string, durationMs?: number) => emitToast('warning', message, durationMs),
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
