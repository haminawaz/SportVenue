import { OwnerDetails } from '@/features/OwnerDetails';

export const metadata = { title: 'Owner' };

export default async function OwnerPage({ params }: PageProps<'/owners/[id]'>) {
  return <OwnerDetails id={(await params).id} />;
}
