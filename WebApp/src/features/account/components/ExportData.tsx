'use client';

import { DownloadSimple } from '@phosphor-icons/react';

import { useAppMutation } from '@/api/useAppMutation';
import { useFormat } from '@/lib/format';
import { useSession } from '@/session/SessionProvider';
import { Button } from '@/ui/Button';

import { accountService } from '../api';

const fileName = (facility: string, date: string) => `sportvenue-${facility.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'facility'}-${date}.zip`;

/** Saves everything the facility has as a ZIP of CSV files. */
export function ExportData() {
  const f = useFormat();
  const { session } = useSession();
  const save = useAppMutation({
    mutationFn: accountService.exportData,
    successMessage: 'Your data is saved',
    errorTitle: "Couldn't export your data",
    onSuccess: (file) => {
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName(session.facility.name, f.today());
      link.click();
      URL.revokeObjectURL(url);
    },
  });
  return <Button label="Download your data" icon={DownloadSimple} variant="secondary" loading={save.isPending} onPress={() => save.mutate()} />;
}
