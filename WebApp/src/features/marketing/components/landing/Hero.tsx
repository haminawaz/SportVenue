'use client';

import type { CSSProperties } from 'react';
import { ArrowRight } from '@phosphor-icons/react';

import { notePush } from '@/navigation/useAppRouter';
import { Button } from '@/ui/Button';
import { cn } from '@/ui/cn';

import { CourtSketch } from './CourtSketch';
import { COLUMN, type LandingLinks } from './LandingScroll';
import { ProductShot } from './ProductShot';

type HeroProps = { links: LandingLinks };

/** Staggered entrance: copy, actions, then the product (static under reduced motion). */
const rise = (i: number): CSSProperties => ({ animationDelay: `${i * 90}ms` });

/**
 * Left-aligned copy with one action pair (and, on wide screens, a padel court
 * that draws itself beside it), then the real dashboard. The
 * screenshot is cropped by a fade so the page continues below it without a
 * hard edge; the headline and actions always sit above the fold.
 */
export function Hero({ links }: HeroProps) {
  return (
    <div id="top" className="overflow-hidden pt-14 sm:pt-20 lg:pt-24">
      <div className={cn(COLUMN, 'relative flex flex-col gap-6')}>
        <h1
          className="max-w-[16ch] animate-rise font-display text-[40px] leading-[1.04] font-normal tracking-[-0.025em] text-balance text-text sm:text-[54px] lg:text-[68px]"
          style={rise(0)}
        >
          The back office for your sports facility.
        </h1>
        <p className="max-w-[52ch] animate-rise text-[17px] leading-[1.6] text-pretty text-text-muted sm:text-lg" style={rise(1)}>
          Bookings, payments and customers for every court, in one place. Built for padel, tennis, futsal and squash venues.
        </p>
        <div className="flex animate-rise flex-wrap gap-3 pt-2" style={rise(2)}>
          <Button label="Get started" variant="accent" size="lg" trailingIcon={ArrowRight} href={links.getStarted} onPress={notePush} />
          <Button label="Book a demo" variant="secondary" size="lg" href={links.bookDemo} onPress={notePush} />
        </div>
        {/* Beside the copy from lg up, out of the flow so the copy keeps its width; the copy is never wider than 640px. */}
        <CourtSketch className="absolute top-1/2 right-8 hidden aspect-2/1 w-[calc(100%-704px)] max-w-140 -translate-y-1/2 lg:block" />
      </div>

      <div className={cn(COLUMN, 'mt-14 animate-rise lg:mt-16')} style={rise(3)}>
        <div className="[mask-image:linear-gradient(to_bottom,black_62%,transparent)]">
          <ProductShot
            name="dashboard"
            priority
            alt="The SportVenue dashboard for a padel club over eight weeks: revenue, bookings, utilization and average booking compared with the weeks before, with revenue by week and by court."
            className="max-h-[640px]"
          />
        </div>
      </div>
    </div>
  );
}
