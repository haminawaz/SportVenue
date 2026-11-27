import { notePush } from '@/navigation/useAppRouter';
import GlareHover from '@/ui/bits/GlareHover';
import SpotlightCard from '@/ui/bits/SpotlightCard';
import { Button } from '@/ui/Button';

import { Eyebrow, Lede, Section, SectionTitle, type LandingLinks } from './LandingScroll';

/**
 * Pricing and the closing call to action in one place: plans are quoted per
 * facility, so the section offers a quote or a demo instead of a price table.
 * The card lights up under the pointer (React Bits SpotlightCard) and the main
 * action catches a glare on hover (GlareHover).
 */
export function Pricing({ links }: { links: LandingLinks }) {
  return (
    <Section id="pricing">
      <SpotlightCard
        spotlightColor="#2fbf71"
        intensity={0.45}
        spotlightSize={420}
        borderGlow={0.7}
        className="flex flex-col gap-8 rounded-hero p-8 sm:p-10 lg:flex-row lg:items-end lg:justify-between lg:gap-16 lg:p-14"
      >
        <div className="flex flex-col gap-4">
          <Eyebrow>Pricing</Eyebrow>
          <SectionTitle>Pricing that fits your facility.</SectionTitle>
          <Lede>Plans depend on how many courts you run. Tell us about your facility and we will send you a quote, or book a demo first.</Lede>
        </div>
        <div className="flex shrink-0 flex-wrap gap-3">
          <GlareHover borderRadius="var(--radius-control)" glareOpacity={0.35} glareSize={70} transitionDuration={750} style={{ borderWidth: 0 }}>
            <Button label="Get a quote" variant="accent" size="lg" href={links.getQuote} onPress={notePush} />
          </GlareHover>
          <Button label="Book a demo" variant="secondary" size="lg" href={links.bookDemo} onPress={notePush} />
        </div>
      </SpotlightCard>
    </Section>
  );
}
