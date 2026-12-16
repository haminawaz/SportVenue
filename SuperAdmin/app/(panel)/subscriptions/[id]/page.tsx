import { SubscriptionDetails } from '@/features/Subscriptions';

export const metadata = { title: 'Subscription' };

export default async function SubscriptionPage({ params }: PageProps<'/subscriptions/[id]'>) {
  return <SubscriptionDetails id={(await params).id} />;
}
