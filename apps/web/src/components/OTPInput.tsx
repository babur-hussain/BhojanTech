import React, { useEffect, useId, useRef, useState, KeyboardEvent } from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';

export type OTPDeckStatus = 'idle' | 'verifying' | 'success' | 'error';

interface OTPInputProps {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  status?: OTPDeckStatus;
  onComplete?: (code: string) => void;
  disabled?: boolean;
}

type DeckPhase = 'idle' | 'fanning' | 'stacked';

export const OTPInput: React.FC<OTPInputProps> = ({
  length = 6,
  value,
  onChange,
  status = 'idle',
  onComplete,
  disabled = false,
}) => {
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prevStatusRef = useRef<OTPDeckStatus>(status);
  const gradientId = useId().replace(/:/g, '');

  const [focusedIndex, setFocusedIndex] = useState<number | null>(0);
  const [deckPhase, setDeckPhase] = useState<DeckPhase>('idle');
  const [stackOffsets, setStackOffsets] = useState<number[]>([]);

  const isLocked = disabled || status !== 'idle';
  const topIndex = Math.floor((length - 1) / 2);

  // Measure horizontal distance from each slot to the center of the deck
  const computeStackOffsets = () => {
    const container = containerRef.current;
    if (!container) return Array(length).fill(0);
    const containerRect = container.getBoundingClientRect();
    const centerX = containerRect.left + containerRect.width / 2;

    return Array.from({ length }, (_, idx) => {
      const slotEl = slotRefs.current[idx];
      if (!slotEl) return 0;
      const rect = slotEl.getBoundingClientRect();
      return centerX - (rect.left + rect.width / 2);
    });
  };

  // Drive the Fan -> Stack -> Unstack choreography based on verification status
  useEffect(() => {
    let fanTimer: number | undefined;

    if (status === 'verifying') {
      setStackOffsets(computeStackOffsets());
      setDeckPhase('fanning');
      fanTimer = window.setTimeout(() => {
        setDeckPhase('stacked');
      }, 190);
    } else if (status === 'success' || status === 'error') {
      setStackOffsets((prev) => (prev.length === length ? prev : computeStackOffsets()));
      setDeckPhase('stacked');
    } else {
      setDeckPhase('idle');
      if (prevStatusRef.current === 'error' && !disabled) {
        window.setTimeout(() => {
          const focusIdx = Math.min(value.length, length - 1);
          inputRefs.current[focusIdx]?.focus();
        }, 50);
      }
    }

    prevStatusRef.current = status;

    return () => {
      if (fanTimer) window.clearTimeout(fanTimer);
    };
  }, [status, length, disabled]);

  // Auto-focus first slot on initial mount when idle
  useEffect(() => {
    if (status === 'idle' && !disabled) {
      inputRefs.current[0]?.focus();
    }
  }, []);

  const getChars = (): string[] =>
    Array.from({ length }, (_, i) => (value[i] && /\d/.test(value[i]) ? value[i] : ''));

  const emitChange = (chars: string[], shouldAutoSubmit = true) => {
    const joined = chars.join('');
    onChange(joined);
    if (shouldAutoSubmit && chars.every((c) => c.length === 1) && joined.length === length) {
      onComplete?.(joined);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>, index: number) => {
    if (isLocked) return;
    const digitsOnly = e.target.value.replace(/[^0-9]/g, '');
    if (!digitsOnly) return;

    // Handle multi-digit input (autofill or quick paste)
    if (digitsOnly.length > 1) {
      const pasted = digitsOnly.slice(0, length);
      const nextChars = Array.from({ length }, (_, i) => pasted[i] || '');
      const focusIdx = Math.min(pasted.length, length - 1);
      inputRefs.current[focusIdx]?.focus();
      emitChange(nextChars, true);
      return;
    }

    const nextChars = getChars();
    nextChars[index] = digitsOnly;

    if (index < length - 1) {
      inputRefs.current[index + 1]?.focus();
    }

    emitChange(nextChars, true);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (isLocked) return;

    if (e.key === 'Backspace') {
      e.preventDefault();
      const nextChars = getChars();

      if (nextChars[index]) {
        nextChars[index] = '';
        emitChange(nextChars, false);
      } else if (index > 0) {
        nextChars[index - 1] = '';
        emitChange(nextChars, false);
        inputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    } else if (e.key === 'Enter') {
      const joined = getChars().join('');
      if (joined.length === length) {
        e.preventDefault();
        onComplete?.(joined);
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (isLocked) return;
    e.preventDefault();
    const pasted = e.clipboardData.getData('text/plain').replace(/[^0-9]/g, '').slice(0, length);
    if (!pasted) return;

    const nextChars = Array.from({ length }, (_, i) => pasted[i] || '');
    const focusIdx = Math.min(pasted.length, length - 1);
    inputRefs.current[focusIdx]?.focus();
    emitChange(nextChars, true);
  };

  const getCardTransform = (index: number): React.CSSProperties => {
    const offsetFromCenter = index - (length - 1) / 2;

    if (deckPhase === 'fanning') {
      const angle = offsetFromCenter * 5;
      const liftY = Math.abs(offsetFromCenter) * 2.5 - 6;
      return {
        transform: `translateY(${liftY}px) rotate(${angle}deg)`,
        zIndex: 20 - Math.abs(index - topIndex),
      };
    }

    if (deckPhase === 'stacked') {
      const dx = stackOffsets[index] ?? 0;
      const dist = index - topIndex;
      if (index === topIndex) {
        return {
          transform: `translateX(${dx}px) translateY(-2px) rotate(0deg) scale(1.08)`,
          zIndex: 30,
          opacity: 1,
        };
      }
      return {
        transform: `translateX(${dx + dist * 1.4}px) translateY(${Math.abs(dist) * 0.8}px) rotate(${dist * 1.2}deg) scale(${1.02 - Math.abs(dist) * 0.015})`,
        zIndex: 20 - Math.abs(dist),
        opacity: Math.max(0.45, 0.85 - Math.abs(dist) * 0.14),
      };
    }

    if (focusedIndex === index && !isLocked) {
      return {
        transform: 'translateY(-2px)',
        zIndex: 10,
      };
    }

    return {
      transform: 'translateY(0px) rotate(0deg)',
      zIndex: 1,
    };
  };

  const chars = getChars();
  const isStackedTop = (index: number) => deckPhase === 'stacked' && index === topIndex;

  return (
    <div className="otp-deck-stage w-full py-2">
      <div
        ref={containerRef}
        className={`relative flex justify-center items-center w-full gap-1.5 sm:gap-2.5 ${status === 'error' && deckPhase === 'stacked' ? 'otp-deck-shake' : ''}`}
      >
        {Array.from({ length }).map((_, index) => {
          const char = chars[index];
          const isFocused = focusedIndex === index && status === 'idle' && !disabled;
          const isFilled = char !== '';
          const showTopDeck = isStackedTop(index);

          let cardClass = 'otp-deck-card';
          if (showTopDeck) {
            if (status === 'success') cardClass += ' otp-deck-card--success';
            else if (status === 'error') cardClass += ' otp-deck-card--error';
            else cardClass += ' otp-deck-card--stacked-top';
          } else if (status === 'error') {
            cardClass += ' otp-deck-card--error';
          } else if (isFocused) {
            cardClass += ' otp-deck-card--focused';
          } else if (isFilled) {
            cardClass += ' otp-deck-card--filled';
          }

          return (
            <div
              key={index}
              ref={(el) => {
                slotRefs.current[index] = el;
              }}
              style={getCardTransform(index)}
              className={`relative w-11 h-14 sm:w-12 sm:h-16 rounded-xl select-none ${cardClass}`}
            >
              {/* Animated SVG Spark Border on the stacked deck card */}
              {showTopDeck && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-[3px] w-[calc(100%+6px)] h-[calc(100%+6px)] overflow-visible"
                >
                  <defs>
                    <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#FF9933" />
                      <stop offset="50%" stopColor="#FFC300" />
                      <stop offset="100%" stopColor="#800000" />
                    </linearGradient>
                  </defs>
                  <rect
                    x="1.5"
                    y="1.5"
                    style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }}
                    rx="13"
                    ry="13"
                    pathLength={1}
                    stroke={
                      status === 'success'
                        ? '#16A34A'
                        : status === 'error'
                        ? '#DC2626'
                        : `url(#${gradientId})`
                    }
                    className={
                      status === 'verifying'
                        ? 'otp-deck-spark-rect'
                        : 'otp-deck-spark-rect--solid'
                    }
                  />
                </svg>
              )}

              {/* Stacked Card Center Status Icon */}
              {showTopDeck ? (
                <div className="w-full h-full flex items-center justify-center otp-deck-pop">
                  {status === 'verifying' && (
                    <div className="w-8 h-8 rounded-lg bg-brand-50 border border-saffron/50 flex items-center justify-center text-maroon animate-pulse">
                      <ShieldCheck className="w-5 h-5 text-saffron" />
                    </div>
                  )}
                  {status === 'success' && (
                    <div className="w-8 h-8 rounded-full bg-green-50 border border-green-300 flex items-center justify-center text-green-600">
                      <Check className="w-5 h-5 stroke-[2.5]" />
                    </div>
                  )}
                  {status === 'error' && (
                    <div className="w-8 h-8 rounded-full bg-red-50 border border-red-300 flex items-center justify-center text-red-600">
                      <X className="w-5 h-5 stroke-[2.5]" />
                    </div>
                  )}
                </div>
              ) : (
                <input
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label={`Digit ${index + 1} of ${length}`}
                  maxLength={length}
                  readOnly={isLocked}
                  value={char}
                  onFocus={(e) => {
                    setFocusedIndex(index);
                    e.currentTarget.select();
                  }}
                  onBlur={() => setFocusedIndex((prev) => (prev === index ? null : prev))}
                  onChange={(e) => handleChange(e, index)}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  onPaste={handlePaste}
                  className={`w-full h-full bg-transparent border-0 rounded-xl text-center text-2xl font-extrabold focus:outline-none focus:ring-0 transition-opacity duration-150 ${
                    deckPhase === 'stacked' ? 'opacity-0 pointer-events-none' : 'opacity-100'
                  } ${
                    status === 'error'
                      ? 'text-red-600'
                      : isFilled
                      ? 'text-maroon'
                      : 'text-gray-400'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
