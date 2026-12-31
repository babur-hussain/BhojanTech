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
        className="fixed top-3 sm:top-4 inset-x-3 sm:inset-x-auto sm:right-4 z-[9999] flex flex-col gap-2 sm:w-80 pointer-events-none"
      >
        {toasts.map((t) => {
          const meta = VARIANT_META[t.variant];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-2xl border bg-white/95 backdrop-blur-xl shadow-apple-float text-sm transition-all animate-fadeIn ${meta.classes}`}
            >
              {meta.icon}
              <div className="flex-1 min-w-0">
                <p className="font-semibold leading-snug whitespace-pre-line">{t.message}</p>
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      t.action?.onClick();
                      setToasts((prev) => prev.filter((item) => item.id !== t.id));
                    }}
                    className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-maroon text-white hover:bg-maroon/90 transition-colors shadow-xs"
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-gray-400 hover:text-gray-700 p-0.5 rounded-lg hover:bg-black/[0.05]"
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
          className="fixed inset-0 z-[9998] bg-black/25 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => closeConfirm(false)}
        >
          <div
            className="bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] max-w-md w-full p-5 sm:p-6 space-y-4 animate-fadeIn max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold tracking-tight text-[#1D1D1F]">
              {activeConfirm.title || 'Please Confirm'}
            </h3>
            <p className="text-sm font-medium text-gray-600 whitespace-pre-line leading-relaxed">
              {activeConfirm.message}
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 rounded-full border border-black/[0.08] bg-black/[0.03] text-sm font-semibold text-[#1D1D1F] hover:bg-black/[0.06] transition-colors"
              >
                {activeConfirm.cancelText || 'Cancel'}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 rounded-full text-sm font-bold text-white shadow-apple-sm transition-colors ${
                  activeConfirm.destructive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-maroon hover:bg-maroon/90'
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
          className="fixed inset-0 z-[9998] bg-black/25 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => closePrompt(null)}
        >
          <form
            className="bg-white/95 backdrop-blur-2xl rounded-2xl shadow-apple-float ring-1 ring-black/[0.08] max-w-md w-full p-6 space-y-4 animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              closePrompt(promptInput.trim() || null);
            }}
          >
            <h3 className="text-[17px] font-semibold tracking-tight text-[#1D1D1F]">
              {activePrompt.title || 'Enter Details'}
            </h3>
            <p className="text-sm text-gray-600">{activePrompt.message}</p>
            <input
              type="text"
              autoFocus
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder={activePrompt.placeholder || ''}
              className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.1] bg-black/[0.02] text-sm text-[#1D1D1F] focus:outline-none focus:ring-2 focus:ring-maroon/30 focus:bg-white"
            />
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => closePrompt(null)}
                className="px-4 py-2 rounded-full border border-black/[0.08] bg-black/[0.03] text-sm font-medium text-[#1D1D1F] hover:bg-black/[0.06] transition-colors"
              >
                {activePrompt.cancelText || 'Cancel'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-full text-sm font-semibold text-white bg-maroon hover:bg-maroon/90 shadow-apple-sm transition-colors"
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
