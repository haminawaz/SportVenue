import { Brand } from '@/session/Shell';
import { ButtonLink } from '@/ui/Button';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[460px] flex-col items-start justify-center gap-4 px-5">
      <Brand />
      <h1 className="t-page-title">This page does not exist</h1>
      <p className="t-text text-text-muted">The address may be wrong, or the page may have moved.</p>
      <ButtonLink href="/">Go to the dashboard</ButtonLink>
    </main>
  );
}
