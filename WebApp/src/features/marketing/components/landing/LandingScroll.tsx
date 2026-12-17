'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import type { Href } from '@/navigation/routes';
import { useTheme } from '@/theme/ThemeProvider';
import BlurText from '@/ui/bits/BlurText';
import ShinyText from '@/ui/bits/ShinyText';
import { cn } from '@/ui/cn';
import { useReducedMotion } from '@/ui/useReducedMotion';

export type SectionId = 'features' | 'how' | 'owners' | 'pricing';

/** Where the landing page's calls to action go. */
export type LandingLinks = { getStarted: Href; bookDemo: Href; getQuote: Href; login: Href };

type LandingScrollApi = {
  /** Scroll the page so a section sits just below the sticky header. */
  scrollTo: (id: SectionId) => void;
};

const LandingScrollContext = createContext<LandingScrollApi | null>(null);

export function LandingScrollProvider({ value, children }: { value: LandingScrollApi; children: ReactNode }) {
  return <LandingScrollContext.Provider value={value}>{children}</LandingScrollContext.Provider>;
}

export function useLandingScroll() {
  const v = useContext(LandingScrollContext);
  if (!v) throw new Error('useLandingScroll must be used inside <LandingScrollProvider>');
  return v;
}

/** Shared page column: the hero, every section and the footer line up on it. */
export const COLUMN = 'mx-auto w-full max-w-[1200px] px-5 lg:px-8';

/** Sections reveal when their top passes this share of the screen height. */
const REVEAL_AT = 0.88;

type SectionProps = {
  id?: SectionId;
  children: ReactNode;
  className?: string;
  /** Outer band classes (backgrounds and borders that run edge to edge). */
  bandClassName?: string;
};

/** Section that fades up on first view (static under reduced motion); `scroll-mt-16` clears the sticky header. */
export function Section({ id, children, className, bandClassName }: SectionProps) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || shown) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { rootMargin: `0px 0px -${Math.round((1 - REVEAL_AT) * 100)}% 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown]);

  const visible = shown || reduced;

  return (
    <section ref={ref} id={id} className={cn('scroll-mt-16 py-20 lg:py-28', bandClassName)}>
      <div
        className={cn(
          COLUMN,
          'flex flex-col transition-[opacity,transform] duration-500 ease-out',
          visible ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0',
          className,
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** Headline whose real words blur into focus on first view (React Bits BlurText); instant under reduced motion. */
export function SectionTitle({ children, className, id }: { children: string; className?: string; id?: string }) {
  return (
    <h2 id={id} className={cn('max-w-[22ch] font-display text-[32px] leading-[1.08] font-normal tracking-[-0.02em] text-balance text-text sm:text-[40px] lg:text-[46px]', className)}>
      <BlurText as="span" text={children} animateBy="words" direction="bottom" delay={55} stepDuration={0.32} blur={8} distance={14} threshold={0.4} />
    </h2>
  );
}

/** Text and shine colours per scheme: ShinyText mixes real colours, so these mirror --text-muted and --accent. */
const EYEBROW = { light: { color: '#45433f', shine: '#0b7a4b' }, dark: { color: '#cfcac3', shine: '#3dd68c' } };

/** Section eyebrow (same words as the nav link) with one shine on first view (React Bits ShinyText). */
export function Eyebrow({ children }: { children: string }) {
  const { scheme } = useTheme();
  const c = EYEBROW[scheme === 'dark' ? 'dark' : 'light'];
  return (
    <p className="flex items-center gap-2">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-decor" />
      <ShinyText text={children} trigger="view" color={c.color} shineColor={c.shine} speed={2.2} shineWidth={30} className="t-caption-uppercase" />
    </p>
  );
}

/** Body copy under a section headline. */
export function Lede({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('max-w-[58ch] text-[17px] leading-[1.6] text-pretty text-text-muted', className)}>{children}</p>;
}
