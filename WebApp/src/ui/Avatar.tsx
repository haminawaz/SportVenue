import { initials } from '@/lib/format';

import { cn } from './cn';

/** Decorative: CSS draws the initials (::before), so a button or link holding it keeps its real label. */
export function Avatar({ name, size = 44, tone = 'neutral' }: { name: string; size?: number; tone?: 'neutral' | 'accent' }) {
  return (
    <span
      aria-hidden
      data-initials={initials(name)}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full whitespace-nowrap before:content-[attr(data-initials)]',
        size >= 56 ? 't-heading' : size >= 36 ? 't-label' : 't-mini',
        tone === 'accent' ? 'bg-accent-soft text-accent' : 'bg-surface-muted text-text-muted',
      )}
      style={{ width: size, height: size }}
    />
  );
}
