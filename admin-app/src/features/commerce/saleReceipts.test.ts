import { expect, test } from 'vitest';
import { receivedByMethod, saleReceived } from './saleReceipts';

test('não inclui o saldo pendente no valor recebido', () => {
  const sale = { payment_method: 'pix', payments: [
    { amount: 20, due_date: null, paid_at: '2026-12-16T12:00:00Z' },
    { amount: 30, due_date: '2026-12-20', paid_at: null },
  ] };
  expect(saleReceived(sale)).toBe(20);
  expect(receivedByMethod([sale])).toEqual([['pix', 20]]);
});

test('agrupa cada recebimento pela forma usada naquele pagamento', () => {
  const sale = { payment_method: 'pix', payments: [
    { amount: 20, due_date: null, paid_at: '2026-12-16T12:00:00Z', payment_method: 'pix' },
    { amount: 10, due_date: null, paid_at: '2026-12-17T12:00:00Z', payment_method: 'cash' },
    { amount: 30, due_date: '2026-12-20', paid_at: null, payment_method: 'cash' },
  ] };
  expect(receivedByMethod([sale])).toEqual([['pix', 20], ['cash', 10]]);
});
