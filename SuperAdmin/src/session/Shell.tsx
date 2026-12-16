'use client';

import { ArrowsClockwise, ClockCounterClockwise, CreditCard, GearSix, House, Lightbulb, List, SignOut, Stack, UserCheck, UsersThree, X, type Icon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import clsx from 'clsx';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';

import { messageOf } from '@/api/client';
import { useDashboard } from '@/api/queries';
import { useModal } from '@/ui/Dialog';
import { useToast } from '@/ui/Toast';

import { signOut, useAdmin } from './Session';

const NAV: { href: string; label: string; icon: Icon; waiting?: 'owners' | 'requests' }[] = [
  { href: '/', label: 'Dashboard', icon: House },
  { href: '/owners', label: 'Owners', icon: UsersThree },
  { href: '/approvals', label: 'Approvals', icon: UserCheck, waiting: 'owners' },
  { href: '/subscriptions', label: 'Subscriptions', icon: CreditCard },
  { href: '/renewal-requests', label: 'Renewal Requests', icon: ArrowsClockwise, waiting: 'requests' },
  { href: '/plans', label: 'Plans', icon: Stack },
  { href: '/opportunity-settings', label: 'Opportunity Settings', icon: Lightbulb },
  { href: '/audit-log', label: 'Audit Logs', icon: ClockCounterClockwise },
  { href: '/account', label: 'Account Settings', icon: GearSix },
];

export function Brand({ onInk }: { onInk?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <Image src="/brand/mark.png" alt="" width={30} height={30} priority className="shrink-0 rounded-[7px] ring-1 ring-ink-line" />
      <span className="flex flex-col">
        <span className="font-display text-[14px] leading-tight font-extrabold tracking-wide">SPORTVENUE</span>
        <span className={clsx('t-mini', onInk ? 'text-ink-accent' : 'text-accent')}>Super Admin</span>
      </span>
    </span>
  );
}

/** The frame around every page: a dark sidebar, or on a small screen a bar with the same links in a drawer. */
export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="lg:pl-[248px]">
      <a href="#content" className="t-label sr-only z-50 rounded-control bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      {/* Only one of the two is ever shown. */}
      <header className="fixed inset-y-0 left-0 z-30 hidden w-[248px] bg-ink lg:flex">
        <Sidebar />
      </header>
      <header className="sticky top-0 z-30 flex items-center justify-between bg-ink px-4 py-2.5 text-on-ink sm:px-6 lg:hidden">
        <Brand onInk />
        <button type="button" aria-label="Open navigation" onClick={() => setOpen(true)} className="-mr-2 flex size-11 items-center justify-center rounded-control">
          <List size={24} aria-hidden />
        </button>
      </header>
      {open && <Drawer onClose={() => setOpen(false)} />}
      {children}
    </div>
  );
}

function Drawer({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return (
    <dialog
      ref={ref}
      aria-label="Navigation"
      onClose={() => !ref.current?.open && onClose()}
      // The panel inside fills the dialog, so a click on the dialog itself is one beside it.
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="m-0 h-dvh max-h-none w-[280px] max-w-[85vw] animate-slide-in bg-ink"
    >
      <Sidebar onClose={onClose} />
    </dialog>
  );
}

function Sidebar({ onClose }: { onClose?: () => void }) {
  const pathname = usePathname();
  const admin = useAdmin();
  const toast = useToast();
  const dashboard = useDashboard();
  const leave = useMutation({ mutationFn: signOut, onError: (error) => toast(`You are still signed in. ${messageOf(error)}`, 'error') });
  const waiting = { owners: dashboard.data?.owners.pending ?? 0, requests: dashboard.data?.waiting.planRequests ?? 0 };

  return (
    <div className="flex h-full w-full flex-col text-on-ink">
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Brand onInk />
        {onClose && (
          <button type="button" aria-label="Close navigation" onClick={onClose} className="-mr-2 flex size-11 items-center justify-center rounded-control">
            <X size={20} aria-hidden />
          </button>
        )}
      </div>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <ul className="flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon, waiting: kind }) => {
            const active = href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
            const count = kind ? waiting[kind] : 0;
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  onClick={onClose}
                  className={clsx('t-text-strong flex min-h-10 items-center gap-3 rounded-control px-3 transition-colors', active ? 'bg-ink-raised text-on-ink' : 'text-on-ink-muted hover:bg-ink-raised hover:text-on-ink')}
                >
                  <Icon size={18} weight={active ? 'fill' : 'regular'} aria-hidden className={clsx('shrink-0', active && 'text-ink-accent')} />
                  <span className="flex-1">{label}</span>{' '}
                  {count > 0 && (
                    <span className="t-mini rounded-full bg-ink-accent px-1.5 py-px font-semibold text-ink tabular-nums">
                      {count} <span className="sr-only">waiting</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="border-t border-ink-line px-3 py-3">
        <p className="t-mini px-3 pb-1 break-all text-on-ink-muted">{admin.email}</p>
        <button
          type="button"
          onClick={() => leave.mutate()}
          disabled={leave.isPending}
          className="t-text-strong flex min-h-10 w-full items-center gap-3 rounded-control px-3 text-on-ink-muted transition-colors hover:bg-ink-raised hover:text-on-ink"
        >
          <SignOut size={18} aria-hidden />
          Sign out
        </button>
      </div>
    </div>
  );
}
