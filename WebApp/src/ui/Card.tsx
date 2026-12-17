import type { ReactNode } from 'react';

import { AppText } from './AppText';
import { cn } from './cn';
import { surfaceClass, type SurfaceTint } from './surface';

type CardProps = { children: ReactNode; tint?: SurfaceTint; className?: string; padded?: boolean; as?: 'div' | 'section' | 'article' };

/** A bordered surface. Pass padded={false} when the card holds a table or a list that runs edge to edge. */
export function Card({ children, tint = 'surface', className, padded = true, as: Tag = 'div' }: CardProps) {
  return <Tag className={cn(surfaceClass(tint), padded && 'p-5', 'min-w-0', className)}>{children}</Tag>;
}

type CardHeaderProps = { title: string; description?: string; actions?: ReactNode; count?: number; className?: string };

/** Title row for a card: title (and optional count/description) left, actions right. */
export function CardHeader({ title, description, actions, count, className }: CardHeaderProps) {
  return (
    <div className={cn('flex min-h-14 items-center gap-3 border-b border-border px-5 py-3', className)}>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <AppText as="h2" variant="heading" lines={1}>
            {title}
          </AppText>
          {count !== undefined && count > 0 && <span className="t-mini rounded-full bg-surface-muted px-1.5 py-px font-semibold text-text-muted tabular-nums">{count}</span>}
        </div>
        {description && (
          <AppText variant="small" tone="muted">
            {description}
          </AppText>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}
