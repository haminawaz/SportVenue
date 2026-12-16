'use client';

import Link from 'next/link';

import { formatDayAndTime } from '@/lib/datetime';
import { useFormat } from '@/lib/format';
import { routes } from '@/navigation/routes';
import { AppText } from '@/ui/AppText';
import { Card, CardHeader } from '@/ui/Card';
import { StatusBadge } from '@/ui/StatusBadge';

import { useCustomerCredits } from '../api';

const LINK = 'font-semibold text-accent underline-offset-4 hover:underline';

/** Every credit of a customer: where it came from, what it paid for, and what is left. Nothing while they never had any. */
export function CustomerCredit({ customerId }: { customerId: string }) {
  const f = useFormat();
  const { data } = useCustomerCredits(customerId);
  if (!data || data.credits.length === 0) return null;

  return (
    <Card padded={false}>
      <CardHeader title="Credit" actions={<StatusBadge label={data.balance > 0 ? `${f.money(data.balance)} left` : 'All used'} tone={data.balance > 0 ? 'positive' : 'neutral'} />} />
      <ul className="flex flex-col divide-y divide-border px-5">
        {data.credits.map((c) => (
          <li key={c.id} className="flex items-start gap-4 py-3">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="t-text">
                {f.money(c.amount)} from booking{' '}
                <Link href={routes.booking(c.bookingId)} className={LINK}>
                  {c.bookingReference}
                </Link>
              </span>
              <AppText variant="small" tone="muted">
                {formatDayAndTime(c.at, f.timeZone, f.today())} · {c.recordedBy}
              </AppText>
              {c.uses.map((u) => (
                <span key={u.paymentId} className="t-small text-text-muted">
                  {f.money(u.amount)} used for{' '}
                  <Link href={routes.booking(u.bookingId)} className={LINK}>
                    {u.bookingReference}
                  </Link>
                </span>
              ))}
            </span>
            <AppText variant="text-strong" numeric className="whitespace-nowrap">
              {f.money(c.remaining)} left
            </AppText>
          </li>
        ))}
      </ul>
    </Card>
  );
}
