'use client';

import { ArrowClockwise, ArrowLeft, WarningCircle } from '@phosphor-icons/react';
import clsx from 'clsx';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { messageOf } from '@/api/client';

import { Button } from './Button';

type PageProps = { title: string; about?: ReactNode; badges?: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; children: ReactNode };

export function Page({ title, about, badges, actions, back, children }: PageProps) {
  return (
    <main id="content" tabIndex={-1} className="mx-auto flex w-full max-w-[1240px] flex-col gap-6 px-4 pt-6 pb-16 outline-none sm:px-6 lg:px-8 lg:pt-8">
      <header className="flex flex-col gap-3">
        {back && (
          <Link href={back.href} className="t-label -my-2 inline-flex items-center gap-1.5 self-start py-2 text-text-muted hover:text-text">
            <ArrowLeft size={15} aria-hidden />
            {back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="t-page-title min-w-0 wrap-anywhere">{title}</h1>
              {badges}
            </div>
            {about && <p className="t-text mt-1 max-w-[70ch] wrap-anywhere text-text-muted">{about}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      </header>
      {children}
    </main>
  );
}

type CardProps = { title?: string; about?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string };

export function Card({ title, about, actions, children, className }: CardProps) {
  return (
    <section className={clsx('surface-card min-w-0 p-4 sm:p-5', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="t-heading">{title}</h2>}
            {about && <p className="t-small mt-0.5 max-w-[70ch] text-text-muted">{about}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Facts about one thing. Those without a value say so. */
export function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,210px),1fr))] gap-x-6 gap-y-4">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="t-mini text-text-subtle">{label}</dt>
          <dd className="t-text-strong mt-0.5 break-words">{value || <span className="font-normal text-text-subtle">Not given</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-12 text-center">
      <p className="t-text-strong">{title}</p>
      {children && <div className="t-small max-w-[48ch] text-text-muted">{children}</div>}
    </div>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} aria-hidden className="h-12 animate-skeleton rounded-control bg-skeleton" />
      ))}
    </div>
  );
}

export function LoadError({ error, onRetry, busy }: { error: unknown; onRetry: () => void; busy?: boolean }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <WarningCircle size={26} aria-hidden className="text-danger" />
      <p className="t-text-strong">This could not be loaded</p>
      <p className="t-small max-w-[48ch] text-text-muted">{messageOf(error)}</p>
      <Button variant="secondary" icon={ArrowClockwise} onClick={onRetry} busy={busy} className="mt-2">
        Try again
      </Button>
    </div>
  );
}

type Read<T> = { data: T | undefined; error: unknown; isFetching: boolean; isPlaceholderData: boolean; refetch: () => unknown };

/** Loading, an error with a way to try again, or the content. Older data stays visible when refreshing it fails. */
export function Loaded<T>({ read, rows, children }: { read: Read<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (read.data !== undefined) {
    // While another page or filter is loading, what is there belongs to the last one.
    if (read.isPlaceholderData) return <div aria-busy className="opacity-50 transition-opacity">{children(read.data)}</div>;
    return children(read.data);
  }
  if (read.error) return <LoadError error={read.error} onRetry={() => void read.refetch()} busy={read.isFetching} />;
  return <Loading rows={rows} />;
}
