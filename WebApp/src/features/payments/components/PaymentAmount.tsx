'use client';

import type { Payment } from '@/domain/types';
import { useFormat } from '@/lib/format';

/** A payment as it was received, and what has happened to its booking's money since, so it is never read on its own. */
export function PaymentAmount({ payment: p }: { payment: Payment }) {
  const f = useFormat();
  return (
    <span className="flex flex-col items-end">
      <span className="t-text-strong">{f.money(p.amount)}</span>
      {p.bookingRefundDue > 0 && <span className="t-small whitespace-nowrap text-warning">{f.money(p.bookingRefundDue)} due back</span>}
      {p.bookingCredited > 0 && <span className="t-small whitespace-nowrap text-text-muted">{f.money(p.bookingCredited)} kept as credit</span>}
      {p.bookingRefunded > 0 && <span className="t-small whitespace-nowrap text-text-muted">{f.money(p.bookingRefunded)} given back</span>}
    </span>
  );
}
