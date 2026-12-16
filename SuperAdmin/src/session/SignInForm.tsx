'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { request } from '@/api/client';
import { fieldErrorsOf, useMe } from '@/api/queries';
import { Button } from '@/ui/Button';
import { FormError } from '@/ui/Dialog';
import { PasswordField, TextField } from '@/ui/Field';

import { safeNext } from './Session';

export function SignInForm() {
  const router = useRouter();
  const client = useQueryClient();
  const me = useMe();

  const signIn = useMutation({
    mutationFn: (credentials: object) => request('/auth/sign-in', { method: 'POST', body: credentials }),
    onSuccess: async () => {
      // Nothing that was read in an earlier session stays.
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
      await me.refetch();
    },
  });

  const signedIn = Boolean(me.data);
  useEffect(() => {
    // Read here and not while rendering, so it happens once, also while the address is already changing.
    if (signedIn) router.replace(safeNext(new URLSearchParams(window.location.search).get('next')));
  }, [signedIn, router]);

  const errors = fieldErrorsOf(signIn.error);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        signIn.mutate(Object.fromEntries(new FormData(event.currentTarget)));
      }}
    >
      <TextField name="email" label="Email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} error={errors.email} />
      <PasswordField name="password" label="Password" autoComplete="current-password" error={errors.password} />
      {Object.keys(errors).length === 0 && <FormError error={signIn.error} />}
      <Button type="submit" busy={signIn.isPending || (signIn.isSuccess && !me.isError)} className="mt-2">
        Sign in
      </Button>
    </form>
  );
}
