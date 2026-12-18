import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/ui/Icon';
import { KpiCard } from '../components/ui/KpiCard';
import { BarChart } from '../components/ui/charts/BarChart';
import { ChartSkeleton } from '../components/ui/charts/ChartSkeleton';
import { loadDashboardData, type DashboardData } from '../features/dashboard/dashboardRepository';
import { statusLabels } from '../features/work-orders/workOrderSchema';
import { localDayKey } from '../lib/dateUtils';
import { DashboardPeriodFilter, type AppliedDashboardPeriod } from '../features/dashboard/DashboardPeriodFilter';
import { dashboardToday, periodDays, shiftDay, startOfAppDay } from '../features/dashboard/dashboardPeriod';

const empty: DashboardData = { orders: [], openOrders: [], receipts: [], outstandingSales: [], lowStock: [] };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dayLabel = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function DashboardPage() {
  const [period, setPeriod] = useState<AppliedDashboardPeriod>(() => ({ period: 'Últimos 30 dias', ...periodDays('Últimos 30 dias', dashboardToday()) }));
  const [data, setData] = useState<DashboardData>(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    loadDashboardData(startOfAppDay(period.start), startOfAppDay(shiftDay(period.end, 1))).then(result => {
      if (!active) return;
      setData(result.data);
      if (result.error) setError('Alguns indicadores não puderam ser carregados.');
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setData(empty);
      setError('Não foi possível carregar os indicadores.');
      setLoading(false);
    });
    return () => { active = false; };
  }, [period.start, period.end]);
  const filtered = useMemo(() => ({ orders: data.orders, receipts: data.receipts }), [data]);
  const openOrders = data.openOrders; const repairs = openOrders.filter(row => ['repair', 'awaiting_part', 'testing'].includes(row.status)); const awaiting = openOrders.filter(row => ['quote_sent', 'awaiting_approval'].includes(row.status)); const revenue = filtered.receipts.reduce((sum, row) => sum + Number(row.amount), 0); const overdue = openOrders.filter(row => row.estimated_due_date && row.estimated_due_date < dashboardToday()); const outstandingTotal = data.outstandingSales.reduce((sum, row) => sum + row.outstanding, 0);
  const dailyRevenue = useMemo(() => {
    const map = new Map<string, number>();
    filtered.receipts.forEach(row => { const key = localDayKey(row.paid_at); map.set(key, (map.get(key) || 0) + Number(row.amount)); });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([key, value]) => ({ label: dayLabel(key), values: { revenue: value } }));
  }, [filtered.receipts]);
  const metricItems = [{ label: 'Faturamento recebido', value: money(revenue), note: `${filtered.receipts.length} pagamento(s) recebido(s) no período`, icon: 'wallet' as const, to: '/admin/vendas', primary: true }, { label: 'Fiados em aberto', value: money(outstandingTotal), note: `${data.outstandingSales.length} venda(s) pendente(s) agora`, tone: 'red', icon: 'wallet' as const, to: '/admin/vendas' }, { label: 'Comandas abertas', value: String(openOrders.length), note: 'Situação atual', tone: 'violet', icon: 'clipboard' as const, to: '/admin/comandas' }, { label: 'Em reparo agora', value: String(repairs.length), note: 'Situação atual', tone: 'green', icon: 'wrench' as const, to: '/admin/comandas' }, { label: 'Aguardando aprovação', value: String(awaiting.length), note: 'Situação atual', tone: 'amber', icon: 'calendar' as const, to: '/admin/comandas' }];
  return <section className="content dashboard-page"><div className="page-toolbar-top"><span className="page-toolbar-count">Indicadores do período</span><DashboardPeriodFilter applied={period} onApply={setPeriod} /></div>{error && <div className="error" role="alert">{error}</div>}<div className="metric-grid has-primary">{metricItems.map(metric => <KpiCard key={metric.label} to={metric.to} primary={metric.primary} icon={metric.icon} tone={metric.tone as 'blue' | 'violet' | 'green' | 'amber' | 'red' | undefined} label={metric.label} value={loading ? '—' : metric.value} note={metric.note} />)}</div><div className="dashboard-grid primary-grid"><section className="panel chart-panel"><header className="panel-header"><h3>Recebimentos no período</h3><span className="panel-total">{money(revenue)}</span></header>{loading ? <ChartSkeleton height={220} /> : <BarChart data={dailyRevenue} series={[{ key: 'revenue', label: 'Recebido', color: 'var(--series-1)' }]} formatValue={money} modes={['line', 'bar']} defaultMode="line" emptyLabel="Nenhum recebimento no período selecionado." />}</section><section className="panel status-panel"><header className="panel-header"><h3>Comandas por status</h3><Link to="/admin/comandas" className="panel-link">Ver comandas <Icon name="arrow" size={14}/></Link></header><div className="status-summary"><strong>{openOrders.length}</strong><span>comandas abertas</span><div className="status-legend"><span>Em reparo <b>{repairs.length}</b></span><span>Aguardando <b>{awaiting.length}</b></span><span>Outros <b>{Math.max(0, openOrders.length - repairs.length - awaiting.length)}</b></span></div></div></section></div><div className="dashboard-grid secondary-grid"><section className="panel orders-panel"><header className="panel-header"><h3>Últimas comandas</h3><Link to="/admin/comandas" className="panel-link">Ver comandas <Icon name="arrow" size={14}/></Link></header><div className="orders-table">{filtered.orders.slice(0, 5).map(order => { const customer = Array.isArray(order.customers) ? order.customers[0]?.full_name : order.customers?.full_name; const device = Array.isArray(order.devices) ? order.devices[0] : order.devices; return <Link to={`/admin/comandas/${order.id}`} className="order-row" key={order.id}><strong>#{order.number}</strong><span>{customer || 'Cliente'}</span><span>{device ? `${device.brand} ${device.model}` : 'Aparelho'}</span><span>{statusLabels[order.status]}</span><small>{new Date(order.created_at).toLocaleDateString('pt-BR')}</small></Link>; })}{!filtered.orders.length && <div className="empty">Nenhuma comanda no período.</div>}</div></section><section className="panel alert-panel"><header className="panel-header"><h3>Alertas importantes</h3><span className="alert-count">{data.lowStock.length + overdue.length}</span></header><div className="alert-list">{data.lowStock.slice(0, 3).map(product => <div className="alert-item" key={product.id}><div className="alert-symbol red"><Icon name="box" size={16}/></div><div><strong>Estoque baixo</strong><p>{product.name} com {product.quantity} unidade(s).</p></div><Link aria-label={`Ver estoque de ${product.name}`} to="/admin/estoque"><Icon name="arrow" size={15}/></Link></div>)}{overdue.slice(0, 3).map(order => <div className="alert-item" key={order.id}><div className="alert-symbol amber"><Icon name="calendar" size={16}/></div><div><strong>Comanda atrasada</strong><p>Comanda #{order.number} passou da previsão.</p></div><Link aria-label={`Ver comanda ${order.number}`} to={`/admin/comandas/${order.id}`}><Icon name="arrow" size={15}/></Link></div>)}{!data.lowStock.length && !overdue.length && <div className="empty">Nenhum alerta no momento.</div>}</div></section></div><section className="panel" style={{ marginTop: 16 }}><header className="panel-header"><div><h3>Fiados aguardando pagamento</h3><p className="muted">Saldo total em aberto: {money(outstandingTotal)}</p></div><Link to="/admin/vendas" className="panel-link">Ver vendas <Icon name="arrow" size={14}/></Link></header>{loading ? <div className="empty">Carregando fiados…</div> : data.outstandingSales.length ? <div className="orders-table">{data.outstandingSales.slice(0, 5).map(sale => <Link to="/admin/vendas" className="order-row" key={sale.id}><strong>#{sale.number}</strong><span>{sale.customer}</span><span>{money(sale.outstanding)} em aberto</span><span>Venda fiada</span><small>{new Date(sale.created_at).toLocaleDateString('pt-BR')}</small></Link>)}</div> : <div className="empty">Nenhum fiado pendente.</div>}</section><section className="quick-actions"><h3>O que você precisa fazer?</h3><div className="quick-action-list"><Link to="/admin/comandas/nova"><span className="quick-icon blue"><Icon name="plus"/></span><span><strong>Nova comanda</strong><small>Registrar entrada</small></span><Icon name="arrow" size={15}/></Link><Link to="/admin/clientes"><span className="quick-icon violet"><Icon name="users"/></span><span><strong>Novo cliente</strong><small>Cadastrar contato</small></span><Icon name="arrow" size={15}/></Link><Link to="/admin/vendas"><span className="quick-icon green"><Icon name="cart"/></span><span><strong>Nova venda</strong><small>Produtos e serviços</small></span><Icon name="arrow" size={15}/></Link><Link to="/admin/estoque"><span className="quick-icon amber"><Icon name="box"/></span><span><strong>Entrada de estoque</strong><small>Registrar peças</small></span><Icon name="arrow" size={15}/></Link></div></section></section>;
}
