'use client';

import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowClockwise } from '@phosphor-icons/react';

import { qk } from '@/api/queryKeys';
import { BOOKING_STATUS, COURT_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@/domain/labels';
import type { Weekday } from '@/domain/types';
import { bookingsService } from '@/features/bookings/api';
import { courtsService } from '@/features/courts/api';
import { customersService } from '@/features/customers/api';
import { useAnalytics } from '@/features/dashboard/hooks/useAnalytics';
import { paymentsService } from '@/features/payments/api';
import { pricingService } from '@/features/pricing/api';
import { formatDayAndTime, todayIn, type CalendarDate } from '@/lib/datetime';
import { formatClock, formatWeekdays } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { notePush } from '@/navigation/useAppRouter';
import { useSession } from '@/session/SessionProvider';
import { Button } from '@/ui/Button';

import { dataTopic, spanLabel } from './helpFunctions';

type ResultProps = {
  topic: string;
  startDate?: CalendarDate;
  endDate?: CalendarDate;
  /** Called once the answer has its data (or failed), so the conversation can re-settle its scroll. */
  onSettled: () => void;
  /** Leaving for the full screen closes the assistant. */
  onGo: () => void;
};

/** How many rows an answer lists before pointing to the full screen. */
const ROWS = 6;
const WEEKDAYS: Record<Weekday, string> = { 0: 'Sundays', 1: 'Mondays', 2: 'Tuesdays', 3: 'Wednesdays', 4: 'Thursdays', 5: 'Fridays', 6: 'Saturdays' };
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
const change = (pct: number | null | undefined) => (pct == null ? null : `${pct > 0 ? '+' : ''}${pct.toFixed(1)}% vs the period before`);

/**
 * An answer from live data: the help assistant runs the same API calls as the
 * screens (analytics, payments, bookings, balances) for the dates the owner
 * picked, and sums up what comes back, with a link to the full screen.
 */
export function HelpResult({ topic, startDate, endDate, onSettled, onGo }: ResultProps) {
  const t = dataTopic(topic);
  const dates = startDate && endDate ? { startDate, endDate } : null;
  if (!t) return <p>I can&apos;t answer that one any more.</p>;
  const link = <GoTo label={t.link.label} href={t.link.href} onGo={onGo} />;
  switch (t.id) {
    case 'payments':
      return dates && <Payments {...dates} link={link} onSettled={onSettled} />;
    case 'bookings':
      return dates && <Bookings {...dates} link={link} onSettled={onSettled} />;
    case 'owed':
      return <Owed link={link} onSettled={onSettled} />;
    case 'courts':
      return <Courts link={link} onSettled={onSettled} />;
    case 'rates':
      return <Rates link={link} onSettled={onSettled} />;
    case 'regulars':
    case 'customer-balances':
      return <CustomerList owing={t.id === 'customer-balances'} link={link} onSettled={onSettled} />;
    default:
      return dates && <FromAnalytics topic={t.id} {...dates} link={link} onSettled={onSettled} />;
  }
}

type PartProps = { link: ReactNode; onSettled: () => void };
type DatedProps = PartProps & { startDate: CalendarDate; endDate: CalendarDate };

function useFacility() {
  const { session } = useSession();
  const f = session.facility;
  return { money: (n: number) => formatMoney(n, f.currency), timezone: f.timezone, today: todayIn(f.timezone) };
}

/** Loading, failure and the "settled" signal, shared by every answer. */
function Lookup({ q, empty, children, onSettled }: { q: { isPending: boolean; isError: boolean; refetch: () => unknown }; empty?: boolean; children: ReactNode; onSettled: () => void }) {
  const done = !q.isPending;
  useEffect(() => {
    if (done) onSettled();
  }, [done, onSettled]);
  if (q.isPending) {
    return (
      <p className="flex items-center gap-2 text-text-muted">
        <span aria-hidden className="h-3 w-3 animate-spin rounded-full border-2 border-text-subtle border-t-transparent" />
        Looking that up…
      </p>
    );
  }
  if (q.isError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p>I couldn&apos;t load that just now.</p>
        <Button label="Try again" icon={ArrowClockwise} variant="secondary" size="sm" onPress={() => void q.refetch()} />
      </div>
    );
  }
  return <div className="flex flex-col gap-2.5">{empty ? null : children}</div>;
}

function Rows({ rows }: { rows: { key: string; main: ReactNode; sub?: ReactNode; value?: ReactNode }[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
      {rows.map((r) => (
        <li key={r.key} className="flex items-start gap-3 px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-text">{r.main}</span>
            {r.sub && <span className="t-small text-text-muted">{r.sub}</span>}
          </div>
          {r.value && <span className="shrink-0 font-medium text-text tabular-nums">{r.value}</span>}
        </li>
      ))}
    </ul>
  );
}

function GoTo({ label, href, onGo }: { label: string; href: string; onGo: () => void }) {
  return (
    <Button
      label={label}
      variant="secondary"
      size="sm"
      trailingIcon={ArrowRight}
      href={href}
      onPress={() => {
        notePush();
        onGo();
      }}
      className="self-start"
    />
  );
}

const more = (shown: number, total: number) => (total > shown ? <p className="t-small text-text-muted">and {total - shown} more.</p> : null);

function Payments({ startDate, endDate, link, onSettled }: DatedProps) {
  const { money, timezone, today } = useFacility();
  const q = useQuery({
    queryKey: [...qk.payments, 'help', startDate, endDate],
    queryFn: () => paymentsService.list({ from: startDate, to: endDate }, null, ROWS),
    staleTime: 30_000,
  });
  const d = q.data;
  const span = spanLabel(startDate, endDate);
  return (
    <Lookup q={q} onSettled={onSettled}>
      {d && d.total === 0 ? (
        <p>No payments were recorded {span.includes(' - ') ? `between ${span.replace(' - ', ' and ')}` : `on ${span}`}.</p>
      ) : (
        d && (
          <>
            <p>
              <strong>{money(d.totalAmount ?? 0)}</strong> received in {d.total} {d.total === 1 ? 'payment' : 'payments'}, {span}.
            </p>
            <Rows
              rows={d.items.map((p) => ({
                key: p.id,
                main: p.customerName,
                sub: `${PAYMENT_METHOD[p.method]?.label ?? p.method} · ${formatDayAndTime(p.receivedAt, timezone, today)} · ${p.bookingReference}`,
                value: money(p.amount),
              }))}
            />
            {more(d.items.length, d.total)}
          </>
        )
      )}
      {link}
    </Lookup>
  );
}

function Bookings({ startDate, endDate, link, onSettled }: DatedProps) {
  const { money, timezone, today } = useFacility();
  const q = useQuery({
    queryKey: [...qk.bookings, 'help', startDate, endDate],
    queryFn: () => bookingsService.list({ from: startDate, to: endDate, order: 'asc' }),
    staleTime: 30_000,
  });
  const d = q.data;
  const span = spanLabel(startDate, endDate);
  const items = d?.items.slice(0, ROWS) ?? [];
  return (
    <Lookup q={q} onSettled={onSettled}>
      {d && d.total === 0 ? (
        <p>There are no bookings for {span}.</p>
      ) : (
        d && (
          <>
            <p>
              <strong>{d.total}</strong> {d.total === 1 ? 'booking' : 'bookings'}, {span}.
            </p>
            <Rows
              rows={items.map((b) => ({
                key: b.id,
                main: `${b.customerName} · ${b.courtName}`,
                sub: `${formatDayAndTime(b.startAt, timezone, today)} · ${BOOKING_STATUS[b.status]?.label ?? b.status} · ${PAYMENT_STATUS[b.paymentStatus]?.label ?? b.paymentStatus}`,
                value: money(b.total),
              }))}
            />
            {more(items.length, d.total)}
          </>
        )
      )}
      {link}
    </Lookup>
  );
}

function Owed({ link, onSettled }: PartProps) {
  const { money } = useFacility();
  const q = useQuery({
    queryKey: [...qk.payments, 'help-owed'],
    queryFn: () => paymentsService.outstanding({ sort: 'amount' }),
    staleTime: 30_000,
  });
  const d = q.data;
  const items = d?.items.slice(0, ROWS) ?? [];
  return (
    <Lookup q={q} onSettled={onSettled}>
      {d && d.total === 0 ? (
        <p>Nobody owes you anything right now.</p>
      ) : (
        d && (
          <>
            <p>
              <strong>{money(d.totalAmount)}</strong> is still owed on {d.total} {d.total === 1 ? 'booking' : 'bookings'}. The largest:
            </p>
            <Rows
              rows={items.map((b) => ({
                key: b.id,
                main: b.customerName,
                sub: `${b.reference} · ${b.courtName} · ${b.daysOverdue > 0 ? `${b.daysOverdue} ${b.daysOverdue === 1 ? 'day' : 'days'} overdue` : 'due'}`,
                value: money(b.outstanding),
              }))}
            />
            {more(items.length, d.total)}
          </>
        )
      )}
      {link}
    </Lookup>
  );
}

function Courts({ link, onSettled }: PartProps) {
  const { money } = useFacility();
  const q = useQuery({ queryKey: [...qk.courts, 'help'], queryFn: () => courtsService.list(), staleTime: 30_000 });
  const courts = q.data ?? [];
  const count = (s: string) => courts.filter((c) => c.status === s).length;
  return (
    <Lookup q={q} onSettled={onSettled}>
      {courts.length === 0 ? (
        <p>You haven&apos;t added any courts yet.</p>
      ) : (
        <>
          <p>
            <strong>{courts.length}</strong> {courts.length === 1 ? 'court' : 'courts'}: {count('ACTIVE')} active
            {count('MAINTENANCE') ? `, ${count('MAINTENANCE')} in maintenance` : ''}
            {count('INACTIVE') ? `, ${count('INACTIVE')} inactive` : ''}.
          </p>
          <Rows
            rows={courts.map((c) => ({
              key: c.id,
              main: c.name,
              sub: `${c.sport} · ${c.indoor ? 'Indoor' : 'Outdoor'} · ${COURT_STATUS[c.status]?.label ?? c.status} · ${c.upcomingBookings} upcoming`,
              value: `${money(c.hourlyRate)}/h`,
            }))}
          />
        </>
      )}
      {link}
    </Lookup>
  );
}

function Rates({ link, onSettled }: PartProps) {
  const { money } = useFacility();
  const rules = useQuery({ queryKey: [...qk.pricing, 'help-rules'], queryFn: () => pricingService.rules(), staleTime: 30_000 });
  const discounts = useQuery({ queryKey: [...qk.pricing, 'help-discounts'], queryFn: () => pricingService.discounts(), staleTime: 30_000 });
  const both = { isPending: rules.isPending || discounts.isPending, isError: rules.isError || discounts.isError, refetch: () => Promise.all([rules.refetch(), discounts.refetch()]) };
  const r = (rules.data ?? []).filter((x) => x.active);
  const d = (discounts.data ?? []).filter((x) => x.active);
  return (
    <Lookup q={both} onSettled={onSettled}>
      <p>
        <strong>{r.length}</strong> time-based {r.length === 1 ? 'rate' : 'rates'} and <strong>{d.length}</strong> {d.length === 1 ? 'discount' : 'discounts'} are active. Every other hour is
        charged at each court&apos;s base rate.
      </p>
      {r.length > 0 && (
        <Rows
          rows={r.slice(0, ROWS).map((x) => ({
            key: x.id,
            main: x.name,
            sub: `${x.courtName ?? 'All courts'} · ${formatWeekdays(x.weekdays)} · ${formatClock(x.startTime)} - ${formatClock(x.endTime)}`,
            value: `${money(x.hourlyRate)}/h`,
          }))}
        />
      )}
      {d.length > 0 && (
        <Rows
          rows={d.slice(0, ROWS).map((x) => ({
            key: x.id,
            main: x.name,
            sub: `${x.code ? `Code ${x.code}` : 'No code'} · used ${x.usageCount}${x.maxUses ? ` of ${x.maxUses}` : ''} ${x.usageCount === 1 && !x.maxUses ? 'time' : 'times'}`,
            value: x.kind === 'PERCENT' ? `${x.value}% off` : `${money(x.value)} off`,
          }))}
        />
      )}
      {link}
    </Lookup>
  );
}

function CustomerList({ owing, link, onSettled }: PartProps & { owing: boolean }) {
  const { money } = useFacility();
  const q = useQuery({
    queryKey: [...qk.customers, 'help', owing ? 'balance' : 'regular'],
    queryFn: () => customersService.list(owing ? { filter: 'balance', sort: 'balance' } : { filter: 'regular', sort: 'spent' }),
    staleTime: 30_000,
  });
  const d = q.data;
  const items = d?.items.slice(0, ROWS) ?? [];
  return (
    <Lookup q={q} onSettled={onSettled}>
      {d && d.total === 0 ? (
        <p>{owing ? 'No customer owes you money right now.' : 'None of your customers is marked as a regular yet.'}</p>
      ) : (
        d && (
          <>
            <p>
              <strong>{d.total}</strong> {owing ? (d.total === 1 ? 'customer owes' : 'customers owe') : d.total === 1 ? 'regular' : 'regulars'} {owing ? 'money. The largest balances:' : 'play every week. By spend:'}
            </p>
            <Rows
              rows={items.map((c) => ({
                key: c.id,
                main: c.name,
                sub: `${c.totalBookings} ${c.totalBookings === 1 ? 'booking' : 'bookings'} · ${money(c.totalSpent)} spent`,
                value: owing ? money(c.outstanding) : undefined,
              }))}
            />
            {more(items.length, d.total)}
          </>
        )
      )}
      {link}
    </Lookup>
  );
}

/** Revenue, busy courts, cancellations and best customers all come from the analytics report the dashboard uses. */
function FromAnalytics({ topic, startDate, endDate, link, onSettled }: DatedProps & { topic: string }) {
  const { money } = useFacility();
  const q = useAnalytics(startDate, endDate);
  const a = q.data;
  const span = spanLabel(startDate, endDate);
  let body: ReactNode = null;
  if (a && topic === 'revenue') {
    body = (
      <>
        <p>
          <strong>{money(a.revenue.total)}</strong> in revenue from {a.bookings.total} {a.bookings.total === 1 ? 'booking' : 'bookings'}, {span}.
        </p>
        <Rows
          rows={[
            { key: 'change', main: 'Revenue', sub: change(a.revenue.changePercent) ?? undefined, value: money(a.revenue.total) },
            { key: 'avg', main: 'Average booking', value: money(a.bookings.averageValue) },
            ...[...a.revenueByCourt]
              .sort((x, y) => y.amount - x.amount)
              .slice(0, 3)
              .map((c) => ({ key: c.courtId, main: c.courtName, sub: 'Revenue', value: money(c.amount) })),
          ]}
        />
      </>
    );
  } else if (a && topic === 'busy') {
    const peak = [...a.peakHours].sort((x, y) => y.utilization - x.utilization)[0];
    body = (
      <>
        <p>
          Courts were <strong>{Math.round(a.utilization.overall)}%</strong> booked across their open hours, {span}
          {peak && peak.utilization > 0 ? `. Busiest: ${WEEKDAYS[peak.weekday]} at ${hourLabel(peak.hour)}.` : '.'}
        </p>
        <Rows rows={[...a.utilization.byCourt].sort((x, y) => y.utilization - x.utilization).map((c) => ({ key: c.courtId, main: c.courtName, value: `${Math.round(c.utilization)}%` }))} />
      </>
    );
  } else if (a && topic === 'cancellations') {
    const reasons = [...a.cancellations.reasons].sort((x, y) => y.count - x.count).slice(0, 3);
    body = (
      <>
        <p>
          <strong>{a.cancellations.count}</strong> {a.cancellations.count === 1 ? 'cancellation' : 'cancellations'} ({Math.round(a.cancellations.rate)}% of bookings) and{' '}
          <strong>{a.cancellations.noShows}</strong> {a.cancellations.noShows === 1 ? 'no-show' : 'no-shows'}, {span}.
        </p>
        {reasons.length > 0 && <Rows rows={reasons.map((r) => ({ key: r.reason, main: r.reason, value: String(r.count) }))} />}
      </>
    );
  } else if (a && topic === 'top-customers') {
    const top = a.customers.top.slice(0, 5);
    body = (
      <>
        <p>
          {a.customers.active} customers booked, {span}: {a.customers.new} new and {a.customers.returning} returning.
          {top.length ? ' Your best:' : ''}
        </p>
        {top.length > 0 && <Rows rows={top.map((c) => ({ key: c.customerId, main: c.name, sub: `${c.bookings} ${c.bookings === 1 ? 'booking' : 'bookings'}`, value: money(c.spent) }))} />}
      </>
    );
  }
  return (
    <Lookup q={q} onSettled={onSettled}>
      {body}
      {link}
    </Lookup>
  );
}
