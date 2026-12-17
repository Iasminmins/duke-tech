export type SalePayment = { id?: string; amount: number; due_date: string | null; paid_at: string | null; payment_method?: string | null };
export type SaleWithPayments = { payment_method: string | null; payments?: SalePayment[] | SalePayment | null };

export const salePayments = (row: SaleWithPayments) => Array.isArray(row.payments) ? row.payments : row.payments ? [row.payments] : [];
export const saleReceived = (row: SaleWithPayments) => salePayments(row).filter(payment => Boolean(payment.paid_at)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

export function receivedByMethod(rows: SaleWithPayments[]) {
  const map = new Map<string, number>();
  rows.forEach(row => {
    salePayments(row).forEach(payment => {
      const method = payment.payment_method || row.payment_method || 'other';
      if (!payment.paid_at || Number(payment.amount) <= 0) return;
      map.set(method, (map.get(method) || 0) + Number(payment.amount));
    });
  });
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}
