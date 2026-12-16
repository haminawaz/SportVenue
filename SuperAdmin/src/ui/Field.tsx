'use client';

import { Eye, EyeSlash } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';

type Shell = { label: string; hint?: ReactNode; error?: string; optional?: boolean };
type ControlProps = { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true };

/** 16px on a phone: Safari zooms in on anything smaller. */
const control = (error?: string) =>
  clsx('t-text min-h-10 w-full min-w-0 rounded-control border bg-surface px-3 py-2 max-sm:text-[16px]', error ? 'border-danger' : 'border-border-strong hover:border-text-subtle');

/** Label above, hint and error below, tied to the control for screen readers. */
function Field({ label, hint, error, optional, children }: Shell & { children: (props: ControlProps) => ReactNode }) {
  const id = useId();
  const describedBy = clsx(hint && `${id}-hint`, error && `${id}-error`) || undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="t-label">
        {label}
        {optional && <span className="t-mini ml-1.5 text-text-subtle">Optional</span>}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && (
        <p id={`${id}-hint`} className="t-small text-text-subtle">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="t-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, optional, suffix, className, ...input }: Shell & ComponentProps<'input'> & { suffix?: string }) {
  return (
    <Field {...{ label, hint, error, optional }}>
      {(props) => (
        <span className="flex items-center gap-2">
          <input {...props} required={!optional} className={clsx(control(error), className)} {...input} />
          {suffix && <span className="t-small shrink-0 text-text-subtle">{suffix}</span>}
        </span>
      )}
    </Field>
  );
}

export function SelectField({ label, hint, error, optional, children, ...select }: Shell & ComponentProps<'select'>) {
  return (
    <Field {...{ label, hint, error, optional }}>
      {(props) => (
        <select {...props} className={control(error)} {...select}>
          {children}
        </select>
      )}
    </Field>
  );
}

export function PasswordField({ label, hint, error, ...input }: Shell & ComponentProps<'input'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeSlash : Eye;
  return (
    <Field {...{ label, hint, error }}>
      {(props) => (
        <span className="relative">
          <input {...props} required type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" className={clsx(control(error), 'pr-12')} {...input} />
          <button
            type="button"
            aria-pressed={shown}
            aria-label={`Show: ${label.toLowerCase()}`}
            onClick={() => setShown(!shown)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-control text-text-subtle hover:text-text"
          >
            <Icon size={18} aria-hidden />
          </button>
        </span>
      )}
    </Field>
  );
}

export function Checkbox({ label, ...input }: { label: string } & ComponentProps<'input'>) {
  return (
    <label className="t-text-strong flex min-h-10 items-center gap-2.5">
      <input type="checkbox" className="size-[18px] shrink-0 accent-accent" {...input} />
      {label}
    </label>
  );
}
