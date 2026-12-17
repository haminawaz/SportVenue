export type SurfaceTint = 'surface' | 'accent' | 'warning' | 'muted';

/** Tinted surfaces are flat: colour already groups them. */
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

