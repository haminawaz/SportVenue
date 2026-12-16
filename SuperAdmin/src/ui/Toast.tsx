'use client';

import { CheckCircle, WarningCircle, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

type Kind = 'success' | 'error';
type Show = (text: string, kind?: Kind) => void;

const ToastContext = createContext<Show>(() => {});
export const useToast = () => useContext(ToastContext);

/** Says how it went. Good news goes away by itself. A problem stays until it is closed or replaced. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text: string; kind: Kind } | null>(null);
  const show = useCallback<Show>((text, kind = 'success') => setToast({ text, kind }), []);

  useEffect(() => {
    if (toast?.kind !== 'success') return;
    const timer = setTimeout(() => setToast(null), 6_000);
    return () => clearTimeout(timer);
  }, [toast]);

  const Icon = toast?.kind === 'error' ? WarningCircle : CheckCircle;
  return (
    <ToastContext value={show}>
      {children}
      {/* Always on the page: a live region that appears together with its text is not read out. */}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center">
        {toast && (
          <div className="t-text pointer-events-auto flex max-w-[520px] animate-fade-in items-start gap-3 rounded-card bg-ink py-3 pr-2 pl-4 text-on-ink shadow-raised">
            <Icon size={20} weight="fill" aria-hidden className={clsx('shrink-0', toast.kind === 'error' ? 'text-[#ff8a80]' : 'text-ink-accent')} />
            <span className="min-w-0 break-words">{toast.text}</span>
            <button type="button" aria-label="Close message" onClick={() => setToast(null)} className="-my-1 flex size-8 shrink-0 items-center justify-center rounded-control text-on-ink-muted hover:text-on-ink">
              <X size={16} aria-hidden />
            </button>
          </div>
        )}
      </div>
    </ToastContext>
  );
}
