export const round2 = (amount: number) => Math.round(amount * 100) / 100;

/** "$24,500" or "$38.50", matching WebApp/src/lib/money.ts. */
export function formatMoney(amount: number, currency: string): string {
  const whole = Number.isInteger(round2(amount));
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    ...(whole && { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  }).format(amount);
}
