import SpotlightCard from '@/ui/bits/SpotlightCard';

import { Eyebrow, Lede, Section, SectionTitle } from './LandingScroll';

const STEPS = [
  { title: 'Add your courts', body: 'Enter each court with its sport, opening hours, base rate and any peak or off-peak pricing. You do this once.' },
  { title: 'Take bookings', body: 'Book customers into open slots from the calendar. A slot can only be sold once, so busy evenings stop getting double-booked.' },
  { title: 'Collect and grow', body: 'Record payments as they come in, follow up on what is still owed, and use analytics to fill the hours that sit empty.' },
];

/**
 * Headline, then the three steps as cards in a row (stacked on phones). Each
 * card lights up in brand green under the pointer or keyboard focus (React Bits
 * SpotlightCard).
 */
export function HowItWorks() {
  return (
    <Section id="how" className="gap-12">
      <div className="flex flex-col gap-4">
        <Eyebrow>How it works</Eyebrow>
        <SectionTitle>Set up in an afternoon.</SectionTitle>
        <Lede>We set it up with your courts and prices, then walk you through it.</Lede>
      </div>
      <ol className="grid grid-cols-1 gap-4 md:grid-cols-3 lg:gap-5">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex">
            <SpotlightCard spotlightColor="#2fbf71" intensity={0.55} spotlightSize={280} borderGlow={0.8} className="flex flex-1 flex-col gap-3 p-6 lg:p-8">
              <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft font-display text-[20px] leading-none text-accent tabular-nums">
                {i + 1}
              </span>
              <h3 className="pt-3 t-title-md text-text">
                <span className="sr-only">Step {i + 1}: </span>
                {s.title}
              </h3>
              <p className="t-body-md text-text-muted">{s.body}</p>
            </SpotlightCard>
          </li>
        ))}
      </ol>
    </Section>
  );
}
