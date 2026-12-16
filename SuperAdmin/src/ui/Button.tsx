import type { Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import Link from 'next/link';
import type { ComponentProps } from 'react';

const VARIANT = {
  primary: 'bg-primary text-on-primary hover:opacity-90',
  secondary: 'border border-border-strong bg-surface text-text hover:bg-surface-muted',
  ghost: 'text-text hover:bg-surface-muted',
  danger: 'bg-danger text-on-accent hover:opacity-90',
};

type Look = { variant?: keyof typeof VARIANT; icon?: Icon };

const look = ({ variant = 'primary' }: Look, className?: string) =>
  clsx(
    't-text-strong inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-control px-4 py-2 text-center transition-[background-color,opacity]',
    'disabled:cursor-default disabled:opacity-50',
    VARIANT[variant],
    className,
  );

type ButtonProps = ComponentProps<'button'> & Look & { busy?: boolean };

export function Button({ variant, icon: Icon, busy, disabled, className, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={look({ variant }, className)} {...rest}>
      {busy ? <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent" /> : Icon && <Icon size={17} weight="bold" aria-hidden className="shrink-0" />}
      {children}
    </button>
  );
}

/** A link in a list. The padding makes it high enough to tap without moving the rows apart. */
export function TextLink({ className, ...rest }: ComponentProps<typeof Link>) {
  return <Link className={clsx('-my-1 inline-block py-1 underline-offset-2 hover:underline', className)} {...rest} />;
}

export function ButtonLink({ variant, icon: Icon, className, children, ...rest }: ComponentProps<typeof Link> & Look) {
  return (
    <Link className={look({ variant }, className)} {...rest}>
      {Icon && <Icon size={17} weight="bold" aria-hidden className="shrink-0" />}
      {children}
    </Link>
  );
}
