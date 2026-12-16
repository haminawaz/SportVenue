'use client';

import { usePathname } from 'next/navigation';

import type { Subscription } from '@/domain/types';
import { formatCalendarDate } from '@/lib/datetime';
import { routes } from '@/navigation/routes';
import { Button } from '@/ui/Button';
import { Notice } from '@/ui/States';

import { useSubscription } from '../api';

/** From this many days before a trial ends or a plan is due, every page says so. */
const SHOW_FROM_DAYS = 7;

const WHAT_WORKS = 'Your data is safe. You can still see and export everything, finish the bookings you have and record payments, but not add or change anything else until you renew.';

const inDays = (n: number) => `in ${n} ${n === 1 ? 'day' : 'days'}`;

/** What an owner should know about their plan right now, or nothing. */
export function planNotice(s: Subscription): { tone: 'warning' | 'danger'; title: string; message: string } | null {
  if (s.ended) return { tone: 'danger', title: s.status === 'TRIALING' ? 'Your trial has ended' : 'Your plan has ended', message: WHAT_WORKS };
  const date = s.renewsOn && formatCalendarDate(s.renewsOn);
  if (s.trialDaysLeft !== undefined && s.trialDaysLeft <= SHOW_FROM_DAYS) {
    return { tone: 'warning', title: `Your trial ends ${inDays(s.trialDaysLeft)}`, message: `From ${date} you can't add anything new unless you renew. Your data stays.` };
  }
  if (s.renewalDaysLeft !== undefined && s.renewalDaysLeft <= SHOW_FROM_DAYS) {
    const left = s.renewalDaysLeft;
    const title = left > 0 ? `Your plan is due for renewal ${inDays(left)}` : left === 0 ? 'Your plan is due for renewal today' : `Your plan was due for renewal on ${date}`;
    return { tone: 'warning', title, message: `Everything works until ${formatCalendarDate(s.worksUntil!)}. After that you can't add anything new until it is renewed. Nothing is charged automatically.` };
  }
  return null;
}

/** Above every page. The billing page says it itself. */
export function PlanBanner() {
  const { data: s } = useSubscription();
  const notice = s && planNotice(s);
  if (usePathname() === routes.billing || !notice) return null;

  return (
    <div className="px-4 pt-5 sm:px-6 lg:px-8">
      <Notice {...notice} action={<Button label={s.request ? 'See your request' : 'Renew'} size="sm" variant="secondary" href={routes.billing} />} />
    </div>
  );
}
