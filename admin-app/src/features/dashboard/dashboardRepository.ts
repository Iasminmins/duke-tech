import { supabase } from '../../lib/supabase';
import { fetchAllPages } from '../../lib/fetchAllPages';
import type { WorkOrderStatus } from '../work-orders/workOrderSchema';

export type DashboardOrder = { id: string; number: number; status: WorkOrderStatus; final_amount: number; created_at: string; estimated_due_date: string | null; customers: any; devices: any };
export type DashboardReceivable = { id: string; number: number; total: number; outstanding: number; created_at: string; customer: string };
export type DashboardReceipt = { id: string; amount: number; paid_at: string };
type DashboardPaymentRow = { id: string; amount: number; paid_at: string | null };
export type DashboardData = { orders: DashboardOrder[]; openOrders: DashboardOrder[]; receipts: DashboardReceipt[]; outstandingSales: DashboardReceivable[]; lowStock: { id: string; name: string; quantity: number; minimum_stock: number }[] };
const emptyData: DashboardData = { orders: [], openOrders: [], receipts: [], outstandingSales: [], lowStock: [] };

export async function loadDashboardData(startDate: string, endExclusive: string): Promise<{ data: DashboardData; error: Error | null }> {
  if (!supabase) return { data: emptyData, error: new Error('Supabase não configurado.') };
  const client = supabase;
  const endDate = new Date(Math.min(Date.parse(endExclusive), Date.now())).toISOString();

  const [recentOrders, openOrders, receipts, receivables, products] = await Promise.all([
    client.from('work_orders').select('id,number,status,final_amount,created_at,estimated_due_date,customers(full_name),devices(brand,model)').is('archived_at', null).gte('created_at', startDate).lt('created_at', endDate).order('created_at', { ascending: false }).limit(5),
    fetchAllPages<DashboardOrder>((from, to) => client.from('work_orders').select('id,number,status,final_amount,created_at,estimated_due_date,customers(full_name),devices(brand,model)').is('archived_at', null).not('status', 'in', '("delivered","cancelled")').range(from, to)),
    fetchAllPages<DashboardPaymentRow>((from, to) => client.from('payments').select('id,amount,paid_at,sales!inner(cancelled_at)').not('sale_id', 'is', null).not('paid_at', 'is', null).gte('paid_at', startDate).lt('paid_at', endDate).is('sales.cancelled_at', null).order('paid_at', { ascending: true }).range(from, to)),
    fetchAllPages<{ id: string; number: number; total: number; created_at: string; customer_name: string | null; customers: { full_name: string } | { full_name: string }[] | null; payments: { amount: number; paid_at: string | null }[] | null }>((from, to) => client.from('sales').select('id,number,total,created_at,customer_name,customers(full_name),payments(amount,paid_at)').is('cancelled_at', null).order('created_at', { ascending: false }).range(from, to)),
    fetchAllPages<{ id: string; name: string; quantity: number; minimum_stock: number }>((from, to) => client.from('products').select('id,name,quantity,minimum_stock').eq('active', true).is('archived_at', null).order('quantity', { ascending: true }).range(from, to)),
  ]);

  const errorResult = recentOrders.error || openOrders.error || receipts.error || receivables.error || products.error;
  const error = errorResult ? new Error(errorResult.message) : null;
  if (error) return { data: emptyData, error };
  return {
    data: {
      orders: (recentOrders.data || []) as DashboardOrder[],
      openOrders: openOrders.data,
      receipts: receipts.data.filter((row): row is DashboardPaymentRow & { paid_at: string } => row.paid_at !== null).map(({ id, amount, paid_at }) => ({ id, amount: Number(amount), paid_at })),
      outstandingSales: receivables.data.map(row => {
        const received = (row.payments || []).filter(payment => Boolean(payment.paid_at)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
        const outstanding = Math.max(0, Number(row.total) - received);
        const customer = Array.isArray(row.customers) ? row.customers[0]?.full_name : row.customers?.full_name;
        return { id: row.id, number: row.number, total: Number(row.total), outstanding, created_at: row.created_at, customer: row.customer_name || customer || 'Venda balcão' };
      }).filter(row => row.outstanding > 0),
      lowStock: products.data.filter(item => item.quantity <= item.minimum_stock),
    },
    error: null,
  };
}
