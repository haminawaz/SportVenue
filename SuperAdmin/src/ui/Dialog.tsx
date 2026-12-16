'use client';

import clsx from 'clsx';
import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

import { messageOf } from '@/api/client';
import { fieldErrorsOf, useChange, type Change } from '@/api/queries';

import { Button } from './Button';
import { TextField } from './Field';

/** Opens a dialog with its first render, and closes it before it leaves the page, so the focus goes back to where it was. */
export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [ref]);
}

type DialogProps = { title: string; onClose: () => void; children: ReactNode; size?: 'sm' | 'lg' };

/**
 * A native modal: the browser keeps the focus inside, closes it with Escape and
 * gives the focus back afterwards. It is open for as long as it is rendered.
 */
export function Dialog({ title, onClose, children, size = 'sm' }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModal(ref);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // In development React opens it twice, and the first "close" arrives when it is open again.
      onClose={() => !ref.current?.open && onClose()}
      className={clsx(
        'm-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] animate-fade-in overflow-y-auto rounded-hero bg-surface p-5 text-text shadow-raised sm:p-6',
        size === 'sm' ? 'max-w-[460px]' : 'max-w-[680px]',
      )}
    >
      <h1 id={titleId} className="t-heading mb-2 text-[17px]">
        {title}
      </h1>
      {children}
    </dialog>
  );
}

type ConfirmProps = {
  title: string;
  children: ReactNode;
  confirm: string;
  danger?: boolean;
  /** Asks for a reason, which goes into the audit log. */
  withReason?: boolean;
  change: Change;
  onClose: () => void;
};

/** Says what is about to happen, then does it. An error stays in the dialog. */
export function ConfirmDialog({ title, children, confirm, danger, withReason, change, onClose }: ConfirmProps) {
  const save = useChange({ onDone: onClose, inline: true });
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
          save.mutate({ ...change, body: { ...change.body, ...(reason && { reason }) } });
        }}
      >
        <div className="t-text flex flex-col gap-2 text-text-muted">{children}</div>
        {withReason && (
          <div className="mt-4">
            <TextField name="reason" label="Reason" optional maxLength={300} hint="Kept in the audit log. The owner does not see it." error={fieldErrorsOf(save.error).reason} />
          </div>
        )}
        <FormError error={save.error} />
        <DialogButtons confirm={confirm} danger={danger} busy={save.isPending} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** A problem with the whole form. */
export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="t-text mt-4 rounded-control bg-danger-soft px-3 py-2 text-danger">
      {messageOf(error)}
    </p>
  );
}

/** The safe choice comes first, so it has the focus when there is nothing to fill in. */
export function DialogButtons({ confirm, dismiss = 'Keep as it is', danger, busy, onClose }: { confirm: string; dismiss?: string; danger?: boolean; busy: boolean; onClose: () => void }) {
  return (
    <div className="mt-6 flex flex-wrap justify-end gap-2">
      <Button variant="secondary" onClick={onClose}>
        {dismiss}
      </Button>
      <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={busy}>
        {confirm}
      </Button>
    </div>
  );
}
