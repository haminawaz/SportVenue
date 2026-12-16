import clsx from 'clsx';

export type Tone = 'positive' | 'warning' | 'danger' | 'neutral';

const TONE: Record<Tone, string> = {
  positive: 'bg-accent-soft text-accent',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  neutral: 'bg-surface-muted text-text-muted',
};

/** The text says it. The color only supports it. */
export function Badge({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span className={clsx('t-mini inline-flex min-h-[22px] items-center gap-1.5 rounded-full px-2 font-medium whitespace-nowrap', TONE[tone])}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}
