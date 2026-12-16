'use client';

import { useState } from 'react';

import { fieldErrorsOf } from '@/api/errors';
import { PAYMENT_METHOD, PAYMENT_METHODS } from '@/domain/labels';
import type { BookingDetail, PaymentMethod } from '@/domain/types';
import { useFormat } from '@/lib/format';
import { parseMoney } from '@/lib/useForm';
import { ConfirmDialog } from '@/ui/Dialogs';
import { SelectField, TextField } from '@/ui/Fields';

import { useRefundBooking } from '../api';

/** Records money the owner has already given back. Mounted only while it is open, so it starts from what is due now. */
export function RefundDialog({ booking: b, onClose }: { booking: BookingDetail; onClose: () => void }) {
  const f = useFormat();
  const refund = useRefundBooking(b.id);
  const [amount, setAmount] = useState(String(b.refundDue));
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();

  const save = () => {
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Enter an amount above zero.');
    if (value > b.refundDue) return setError(`${f.money(b.refundDue)} is due back. Enter that amount or less.`);
    refund.mutate({ amount: value, method, note: note.trim() || undefined }, { onSuccess: onClose, onError: (e) => setError(fieldErrorsOf(e).amount) });
  };

  return (
    <ConfirmDialog
      visible
      title="Record a refund"
      message={`Give ${b.customerName} the money first, then record it here. SportVenue does not send money.`}
      confirmLabel="Record refund"
      cancelLabel="Not now"
      loading={refund.isPending}
      onCancel={onClose}
      onConfirm={save}
    >
      <TextField
        label="Amount given back"
        value={amount}
        onChangeText={(text) => {
          setAmount(text);
          setError(undefined);
        }}
        error={error}
        inputMode="decimal"
        prefix={f.currency}
      />
      <SelectField label="Given back by" value={method} options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD[m].label }))} onChange={setMethod} />
      <TextField label="Note" value={note} onChangeText={setNote} maxLength={300} optional />
    </ConfirmDialog>
  );
}
