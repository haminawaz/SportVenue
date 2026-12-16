'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { fieldErrorsOf, useChange } from '@/api/queries';
import { formatMoment } from '@/lib/format';
import { useAdmin } from '@/session/Session';
import { Button } from '@/ui/Button';
import { FormError } from '@/ui/Dialog';
import { PasswordField } from '@/ui/Field';
import { Card, Facts, Page } from '@/ui/Page';

export function Account() {
  const admin = useAdmin();
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const save = useChange({
    inline: true,
    onDone: () => {
      form.current?.reset();
      void client.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const errors = fieldErrorsOf(save.error);
  return (
    <Page title="Account Settings" about="The one Super Admin account of SportVenue.">
      <Card title="Account">
        <Facts
          items={[
            ['Email', <span key="email" className="break-all">{admin.email}</span>],
            ['Password last changed', formatMoment(admin.passwordChangedAt)],
          ]}
        />
      </Card>
      <Card title="Change password" about="Every other browser is signed out. This one stays signed in.">
        <form
          ref={form}
          className="flex max-w-[420px] flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate({ path: '/me/password', body: Object.fromEntries(new FormData(event.currentTarget)), done: 'Your password is changed.' });
          }}
        >
          {/* For password managers, so they know whose password this is. */}
          <input type="text" autoComplete="username" value={admin.email} readOnly hidden />
          <PasswordField name="currentPassword" label="Current password" autoComplete="current-password" error={errors.currentPassword} />
          <PasswordField name="newPassword" label="New password" autoComplete="new-password" minLength={12} hint="At least 12 characters, with a letter and a number, and without your email name." error={errors.newPassword} />
          <PasswordField name="confirmPassword" label="New password again" autoComplete="new-password" error={errors.confirmPassword} />
          {Object.keys(errors).length === 0 && <FormError error={save.error} />}
          <Button type="submit" busy={save.isPending} className="self-start">
            Change password
          </Button>
        </form>
      </Card>
    </Page>
  );
}
