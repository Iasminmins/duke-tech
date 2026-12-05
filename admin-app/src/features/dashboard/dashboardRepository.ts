import { supabase } from '../../lib/supabase';
import { fetchAllPages } from '../../lib/fetchAllPages';
import type { WorkOrderStatus } from '../work-orders/workOrderSchema';

export type DashboardOrder = { id: string; number: number; status: WorkOrderStatus; final_amount: number; created_at: string; estimated_due_date: string | null; customers: any; devices: any };
export type DashboardReceivable = { id: string; number: number; total: number; outstanding: number; created_at: string; customer: string };
export type DashboardData = { orders: DashboardOrder[]; openOrders: DashboardOrder[]; sales: { id: string; total: number; created_at: string }[]; outstandingSales: DashboardReceivable[]; lowStock: { id: string; name: string; quantity: number; minimum_stock: number }[] };
const emptyData: DashboardData = { orders: [], openOrders: [], sales: [], outstandingSales: [], lowStock: [] };

export async function loadDashboardData(startDate: string): Promise<{ data: DashboardData; error: Error | null }> {
  if (!supabase) return { data: emptyData, error: new Error('Supabase não configurado.') };
  const client = supabase;

  const [recentOrders, openOrders, sales, receivables, products] = await Promise.all([
    client.from('work_orders').select('id,number,status,final_amount,created_at,estimated_due_date,customers(full_name),devices(brand,model)').is('archived_at', null).gte('created_at', startDate).order('created_at', { ascending: false }).limit(5),
    fetchAllPages<DashboardOrder>((from, to) => client.from('work_orders').select('id,number,status,final_amount,created_at,estimated_due_date,customers(full_name),devices(brand,model)').is('archived_at', null).not('status', 'in', '("delivered","cancelled")').range(from, to)),
    fetchAllPages<{ id: string; total: number; created_at: string; payments: { paid_at: string | null }[] | null }>((from, to) => client.from('sales').select('id,total,created_at,payments(paid_at)').is('cancelled_at', null).gte('created_at', startDate).order('created_at', { ascending: true }).range(from, to)),
    fetchAllPages<{ id: string; number: number; total: number; created_at: string; customer_name: string | null; customers: { full_name: string } | { full_name: string }[] | null; payments: { amount: number; paid_at: string | null }[] | null }>((from, to) => client.from('sales').select('id,number,total,created_at,customer_name,customers(full_name),payments(amount,paid_at)').is('cancelled_at', null).order('created_at', { ascending: false }).range(from, to)),
    fetchAllPages<{ id: string; name: string; quantity: number; minimum_stock: number }>((from, to) => client.from('products').select('id,name,quantity,minimum_stock').eq('active', true).is('archived_at', null).order('quantity', { ascending: true }).range(from, to)),
  ]);

  const errorResult = recentOrders.error || openOrders.error || sales.error || receivables.error || products.error;
  const error = errorResult ? new Error(errorResult.message) : null;
  if (error) return { data: emptyData, error };
  return {
    data: {
      orders: (recentOrders.data || []) as DashboardOrder[],
      openOrders: openOrders.data,
      sales: sales.data.filter(row => Number(row.total) === 0 || (row.payments || []).some(payment => Boolean(payment.paid_at))).map(({ id, total, created_at }) => ({ id, total, created_at })),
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
