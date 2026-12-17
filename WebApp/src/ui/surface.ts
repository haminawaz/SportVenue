export type SurfaceTint = 'surface' | 'accent' | 'warning' | 'muted';

/**
 * One elevation language for every card-like surface.
 * Light: white surface on the stone canvas with a hairline edge and a faint
 * shadow. Dark: a surface step plus a hairline edge, no shadow.
 * Tinted surfaces (accent, warning, muted) are flat: colour already groups them.
 */
export function surfaceClass(tint: SurfaceTint = 'surface') {
  switch (tint) {
    case 'accent':
      return 'bg-accent-soft rounded-card';
    case 'warning':
      return 'bg-warning-soft rounded-card';
    case 'muted':
      return 'bg-surface-muted rounded-card';
    default:
      return 'surface-card';
  }
}

