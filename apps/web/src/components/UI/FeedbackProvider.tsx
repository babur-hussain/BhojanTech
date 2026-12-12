import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import {
  registerFeedbackListener,
  type ToastItem,
  type ToastVariant,
  type ConfirmOptions,
  type PromptOptions,
} from '../../utils/feedback';

interface ActiveConfirm extends ConfirmOptions {
  message: string;
  resolve: (value: boolean) => void;
}

interface ActivePrompt extends PromptOptions {
  message: string;
  resolve: (value: string | null) => void;
}

const VARIANT_META: Record<ToastVariant, { icon: React.ReactNode; classes: string }> = {
  success: {
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />,
    classes: 'border-emerald-200 bg-white text-gray-900',
  },
  error: {
    icon: <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />,
    classes: 'border-red-200 bg-white text-gray-900',
  },
  warning: {
    icon: <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />,
    classes: 'border-amber-200 bg-white text-gray-900',
  },
  info: {
    icon: <Info className="w-5 h-5 text-blue-600 shrink-0" />,
    classes: 'border-blue-200 bg-white text-gray-900',
  },
};

export default function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmQueue, setConfirmQueue] = useState<ActiveConfirm[]>([]);
  const [promptQueue, setPromptQueue] = useState<ActivePrompt[]>([]);
  const [promptInput, setPromptInput] = useState('');

  const activeConfirm = confirmQueue[0] || null;
  const activePrompt = promptQueue[0] || null;

  useEffect(() => {
    return registerFeedbackListener({
      onToast: (t) => {
        setToasts((prev) => [...prev.slice(-4), t]);
        setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== t.id));
        }, t.durationMs ?? 4000);
      },
      onConfirm: (req) => {
        setConfirmQueue((prev) => [...prev, req]);
      },
      onPrompt: (req) => {
        setPromptQueue((prev) => {
          if (prev.length === 0) {
            setPromptInput(req.defaultValue || '');
          }
          return [...prev, req];
        });
      },
    });
  }, []);

  const closeConfirm = (result: boolean) => {
    if (!activeConfirm) return;
    activeConfirm.resolve(result);
    setConfirmQueue((prev) => prev.slice(1));
  };

  const closePrompt = (result: string | null) => {
    if (!activePrompt) return;
    activePrompt.resolve(result);
    setPromptQueue((prev) => {
      const next = prev.slice(1);
      if (next[0]) setPromptInput(next[0].defaultValue || '');
      return next;
    });
  };

  return (
    <>
      {children}

      {/* Toast Stack */}
      <div
        aria-live="polite"
        className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none"
      >
        {toasts.map((t) => {
          const meta = VARIANT_META[t.variant];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-xl border shadow-lg text-sm transition-all ${meta.classes}`}
            >
              {meta.icon}
              <p className="flex-1 font-medium leading-snug whitespace-pre-line">{t.message}</p>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-gray-400 hover:text-gray-600 p-0.5 rounded"
                aria-label="Dismiss notification"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Confirm Dialog */}
      {activeConfirm && (
        <div
          className="fixed inset-0 z-[9998] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => closeConfirm(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-gray-100 max-w-md w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-900">
              {activeConfirm.title || 'Please Confirm'}
            </h3>
            <p className="text-sm text-gray-600 whitespace-pre-line leading-relaxed">
              {activeConfirm.message}
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 rounded-lg border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                {activeConfirm.cancelText || 'Cancel'}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 rounded-lg text-sm font-bold text-white shadow-sm ${
                  activeConfirm.destructive
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-maroon hover:bg-opacity-90'
                }`}
              >
                {activeConfirm.confirmText || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt Dialog */}
      {activePrompt && (
        <div
          className="fixed inset-0 z-[9998] bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => closePrompt(null)}
        >
          <form
            className="bg-white rounded-2xl shadow-2xl border border-gray-100 max-w-md w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              closePrompt(promptInput.trim() || null);
            }}
          >
            <h3 className="text-lg font-bold text-gray-900">
              {activePrompt.title || 'Enter Details'}
            </h3>
            <p className="text-sm text-gray-600">{activePrompt.message}</p>
            <input
              type="text"
              autoFocus
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder={activePrompt.placeholder || ''}
              className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-maroon"
            />
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => closePrompt(null)}
                className="px-4 py-2 rounded-lg border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                {activePrompt.cancelText || 'Cancel'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg text-sm font-bold text-white bg-maroon hover:bg-opacity-90 shadow-sm"
              >
                {activePrompt.confirmText || 'Submit'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
