'use client';

import { useState } from 'react';

import { fieldErrorsOf } from '@/api/errors';
import type { BookingDetail } from '@/domain/types';
import { useFormat } from '@/lib/format';
import { parseMoney } from '@/lib/useForm';
import { ConfirmDialog } from '@/ui/Dialogs';
import { SwitchRow, TextField } from '@/ui/Fields';
import { AppText } from '@/ui/AppText';

import { useKeepAsCredit, usePayWithCredit } from '../api';

type DialogProps = { booking: BookingDetail; onClose: () => void };

/** Turns what is due back into credit. Mounted only while it is open, so it starts from what is due now. */
export function KeepAsCreditDialog({ booking: b, onClose }: DialogProps) {
  const f = useFormat();
  const convert = useKeepAsCredit(b.id);
  const [amount, setAmount] = useState(String(b.refundDue));
  const [agreed, setAgreed] = useState(false);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; agreed?: string }>({});

  const save = () => {
    const value = parseMoney(amount);
    const problem = !(value > 0) ? 'Enter an amount above zero.' : value > b.refundDue ? `${f.money(b.refundDue)} is due back. Enter that amount or less.` : undefined;
    const missing = agreed ? undefined : 'Confirm that the customer agrees.';
    setErrors({ amount: problem, agreed: missing });
    if (problem || missing) return;
    convert.mutate({ amount: value, note: note.trim() || undefined }, { onSuccess: onClose, onError: (e) => setErrors(fieldErrorsOf(e)) });
  };

  return (
    <ConfirmDialog
      visible
      title="Keep as customer credit"
      message={`${b.customerName} can use it for a later booking here. It is then no longer due back as money.`}
      confirmLabel="Keep as credit"
      cancelLabel="Not now"
      loading={convert.isPending}
      onCancel={onClose}
      onConfirm={save}
    >
      <TextField label="Amount of credit" value={amount} onChangeText={setAmount} error={errors.amount} inputMode="decimal" prefix={f.currency} />
      <div>
        <SwitchRow label={`${b.customerName} agrees`} description="They chose credit instead of getting the money back." value={agreed} onChange={setAgreed} />
        {errors.agreed && !agreed && (
          <AppText variant="small" tone="danger" role="alert">
            {errors.agreed}
          </AppText>
        )}
      </div>
      <TextField label="Note" value={note} onChangeText={setNote} maxLength={300} optional />
    </ConfirmDialog>
  );
}

/** Pays for a booking with credit its customer has. */
export function UseCreditDialog({ booking: b, onClose }: DialogProps) {
  const f = useFormat();
  const pay = usePayWithCredit(b.id);
  const most = Math.min(b.customerCredit, b.outstanding);
  const [amount, setAmount] = useState(String(most));
  const [error, setError] = useState<string>();

  const save = () => {
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Enter an amount above zero.');
    if (value > most) return setError(`Enter ${f.money(most)} or less.`);
    pay.mutate(value, { onSuccess: onClose, onError: (e) => setError(fieldErrorsOf(e).amount) });
  };

  return (
    <ConfirmDialog
      visible
      title="Pay with credit"
      message={`${b.customerName} has ${f.money(b.customerCredit)} of credit. ${f.money(b.outstanding)} is still to pay for this booking.`}
      confirmLabel="Use credit"
      cancelLabel="Not now"
      loading={pay.isPending}
      onCancel={onClose}
      onConfirm={save}
    >
      <TextField
        label="Amount of credit to use"
        value={amount}
        onChangeText={(text) => {
          setAmount(text);
          setError(undefined);
        }}
        error={error}
        inputMode="decimal"
        prefix={f.currency}
      />
    </ConfirmDialog>
  );
}
