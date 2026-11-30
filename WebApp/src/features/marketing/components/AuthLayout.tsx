'use client';

import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle } from '@phosphor-icons/react';

import { routes } from '@/navigation/routes';
import { useTheme } from '@/theme/ThemeProvider';
import { notePush, useAppRouter } from '@/navigation/useAppRouter';
import { AppText } from '@/ui/AppText';
import { cn } from '@/ui/cn';
import { useDocumentTitle } from '@/ui/Page';

import { BrandMark } from './BrandMark';
import { AuthMascot } from './mascot/AuthMascot';

const DESKTOP = '(min-width: 1024px)';

/** True from the lg breakpoint, where the brand panel (and its mascot) is shown. */
function useDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(DESKTOP);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(DESKTOP).matches,
    () => false,
  );
}

type AuthLayoutProps = {
  /** Small label above the title (with the landing page's accent dot). */
  eyebrow?: string;
  title?: string;
  lead?: string;
  /** Up to three short points, for example what happens after signing up. */
  points?: string[];
  /** The form went through: the mascot cheers. */
  cheer?: boolean;
  /** A wider form column, for a longer form laid out two fields a row (sign-up), so it stays one screen tall like log in. */
  wide?: boolean;
  children: ReactNode;
};

/**
 * Frame for the signed-out screens (log in, get started, password help). On
 * desktop a brand panel (soft brand green in light appearance, ink in dark)
 * with the mascot, the title and points sits beside the form; on smaller
 * screens the mascot is a banner above the title. The
 * mascot reacts to the form in <main>. Only one mascot is ever mounted. The
 * desktop panel is exactly one screen tall and stays put, so a form that runs
 * longer than the screen never stretches it.
 */
export function AuthLayout({ eyebrow, title, lead, points, cheer, wide, children }: AuthLayoutProps) {
  const router = useAppRouter();
  const { scheme } = useTheme();
  const desktop = useDesktop();
  const formArea = useRef<HTMLElement>(null);
  useDocumentTitle(title);

  const intro = title && (
    <div className="flex flex-col gap-3">
      {eyebrow && (
        <div className="flex items-center gap-2">
          <span aria-hidden className="h-2 w-2 rounded-full bg-accent-decor" />
          <AppText variant="caption-uppercase" className="text-current opacity-75">
            {eyebrow}
          </AppText>
        </div>
      )}
      <AppText as="h1" variant="display-xl" className="text-current">
        {title}
      </AppText>
      {lead && (
        <AppText as="p" variant="body-md" className="max-w-[440px] text-current opacity-75">
          {lead}
        </AppText>
      )}
      {points && points.length > 0 && (
        <ul className="mt-3 flex flex-col gap-3">
          {points.slice(0, 3).map((p) => (
            <li key={p} className="flex items-start gap-2.5">
              <CheckCircle size={20} weight="fill" className="shrink-0 text-accent dark:lg:text-ink-accent" aria-hidden />
              <AppText variant="body-sm" className="flex-1 text-current">
                {p}
              </AppText>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* The brand panel: soft brand green in light appearance, ink in dark. */}
      <aside className="hidden flex-col justify-between overflow-hidden bg-accent-soft p-10 text-text lg:sticky lg:top-0 lg:flex lg:h-dvh lg:self-start xl:p-14 dark:bg-ink dark:text-on-ink">
        <Link href={routes.welcome} aria-label="SportVenue home" className="self-start">
          <BrandMark size={32} onInk={scheme === 'dark'} />
        </Link>
        {desktop && <AuthMascot tone={scheme === 'dark' ? 'ink' : 'light'} watch={formArea} cheer={cheer} className="my-6 min-h-[260px] flex-1" />}
        {/* The title renders once, in whichever column is showing, so the page has a single h1. */}
        {desktop && <div className="max-w-[460px]">{intro}</div>}
        <AppText variant="small" className="text-text-muted dark:text-on-ink-muted" suppressHydrationWarning>
          © {new Date().getFullYear()} SportVenue
        </AppText>
      </aside>

      <main ref={formArea} className="flex flex-col px-5 pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+32px)] sm:px-8">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => router.back(routes.welcome)}
            className="t-label inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-text-muted hover:bg-surface-muted hover:text-text"
            aria-label="Back to home"
          >
            <ArrowLeft size={16} weight="bold" aria-hidden />
            Back
          </button>
          <Link href={routes.welcome} aria-label="SportVenue home" className="rounded-control lg:hidden">
            <BrandMark size={28} />
          </Link>
        </div>
        {!desktop && <AuthMascot tone={scheme === 'dark' ? 'dark' : 'light'} watch={formArea} cheer={cheer} className="mt-2 h-44 sm:h-56" />}
        <div className={cn('mx-auto flex w-full flex-1 flex-col justify-center gap-6', wide ? 'max-w-150 py-4' : 'max-w-[440px] py-8')}>
          {!desktop && <div className="text-text">{intro}</div>}
          <div className="flex animate-rise flex-col gap-5">{children}</div>
        </div>
        <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-5 gap-y-1 pb-2">
          {[
            { href: routes.privacy, label: 'Privacy' },
            { href: routes.terms, label: 'Terms' },
            { href: routes.cookies, label: 'Cookies' },
          ].map((l) => (
            <Link key={l.href} href={l.href} onClick={notePush} className="t-small inline-flex min-h-9 items-center text-text-muted underline-offset-4 hover:text-text hover:underline">
              {l.label}
            </Link>
          ))}
        </nav>
      </main>
    </div>
  );
}
