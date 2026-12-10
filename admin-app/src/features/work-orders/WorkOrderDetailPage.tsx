import '../../styles/work-order-financial.css';
import { FormEvent, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { Icon } from '../../components/ui/Icon';
import { priorityLabels } from '../../components/ui/status';
import { getWorkOrderDetail, updateWorkOrderStatus, updateWorkOrderDetails, getWhatsappTemplate, formatWorkOrderNumber, recordWorkOrderSale, type WorkOrderDetail } from './workOrderRepository';
import { statuses, statusLabels, statusTone, priorityTone, type WorkOrderStatus } from './workOrderSchema';
import { buildWhatsappMessage, buildWhatsappUrl } from './whatsappMessage';
import { useAuth } from '../../auth/AuthProvider';
import { useToast } from '../../components/ui/ToastProvider';

const reminderStatuses: WorkOrderStatus[] = ['ready', 'delivered'];

const formatDate = (value?: string | null) => value ? new Date(`${value.length === 10 ? `${value}T12:00:00` : value}`).toLocaleDateString('pt-BR') : 'Não informada';
const formatDateTime = (value: string) => new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const formatHistoryNote = (note: string | null, status?: WorkOrderStatus) => {
  const clean = (note || '').replace(/\s*[—-]?\s*DADOS DEMO/gi, '').trim();
  const match = clean.match(/^Status alterado para\s+([a-z_]+)$/i);
  if (match && statusLabels[match[1] as WorkOrderStatus]) return `Status alterado para ${statusLabels[match[1] as WorkOrderStatus]}`;
  return clean || (status ? `Status atualizado para ${statusLabels[status]}` : 'Atualização registrada.');
};

export function WorkOrderDetailPage() {
  const toast = useToast();
  const { id } = useParams();
  const [order, setOrder] = useState<WorkOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusOpen, setStatusOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<WorkOrderStatus | ''>('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [whatsappTemplate, setWhatsappTemplate] = useState('');
  const [chargedAmount, setChargedAmount] = useState('0');
  const [partsCost, setPartsCost] = useState('0');
  const [partsCharge, setPartsCharge] = useState('0');
  const [saleDiscount, setSaleDiscount] = useState('0');
  const [receivedAmount, setReceivedAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('pix');
  const [paymentDueDate, setPaymentDueDate] = useState('');
  const [payLater, setPayLater] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsDraft, setDetailsDraft] = useState({ service_requested: '', diagnosis: '', priority: 'normal' as 'normal' | 'high' | 'urgent', estimated_due_date: '', internal_notes: '' });
  const [savingDetails, setSavingDetails] = useState(false);
  const { profile } = useAuth();

  useEffect(() => {
    if (!id) { setError('Comanda não encontrada.'); setLoading(false); return; }
    getWorkOrderDetail(id).then(result => { if (result.error) setError('Não foi possível carregar esta comanda.'); else if (!result.data) setError('Comanda não encontrada.'); else { setOrder(result.data); setPartsCost(String(result.data.parts_cost || 0)); setPartsCharge(String(result.data.parts_charge || 0)); setSaleDiscount(String(result.data.discount || 0)); setChargedAmount(String(Math.max(0, Number(result.data.quote || 0) - Number(result.data.parts_charge || 0)))); setReceivedAmount(String((result.data.payments || []).filter(payment => payment.paid_at).reduce((sum, payment) => sum + Number(payment.amount), 0))); setPayLater((result.data.payments || []).some(payment => !payment.paid_at)); setPaymentDueDate((result.data.payments || []).find(payment => !payment.paid_at)?.due_date || ''); } setLoading(false); });
  }, [id]);

  useEffect(() => { getWhatsappTemplate().then(({ whatsappMessage }) => setWhatsappTemplate(whatsappMessage)); }, []);

  if (loading) return <section className="content"><div className="page-toolbar-top"><span className="page-toolbar-count">Carregando comanda…</span><Link className="btn" to="/admin/comandas">Voltar</Link></div><section className="panel empty">Carregando dados da comanda…</section></section>;
  if (error || !order) return <section className="content"><div className="page-toolbar-top"><span className="page-toolbar-count">{error || 'O registro solicitado não existe ou foi arquivado.'}</span><Link className="btn primary" to="/admin/comandas">Voltar para comandas</Link></div></section>;

  const currentOrder = order;
  async function saveStatus() { if (!id || !nextStatus || nextStatus === currentOrder.status) { setError('Escolha um status diferente do atual.'); return; } setSavingStatus(true); setError(''); const result = await updateWorkOrderStatus(id, nextStatus); if (result.error || !result.history) { setError('Não foi possível alterar o status.'); setSavingStatus(false); return; } setOrder({ ...currentOrder, status: nextStatus, updated_at: result.data?.updated_at || currentOrder.updated_at, work_order_status_history: [...currentOrder.work_order_status_history, result.history] }); setStatusOpen(false); setNextStatus(''); toast.success('Status atualizado com sucesso.'); setSavingStatus(false); }

  async function savePayment() {
    if (!id) return;
    const charged = Number(chargedAmount);
    const cost = Number(partsCost);
    const partSale = Number(partsCharge);
    const discount = Number(saleDiscount);
    const totalCharged = charged + partSale - discount;
    const received = Number(receivedAmount);
    if (![charged, cost, partSale, received, discount].every(Number.isFinite) || charged < 0 || cost < 0 || partSale < 0 || discount < 0 || discount > charged + partSale || received < 0 || received > totalCharged) { setError('Confira os valores. O desconto e o recebido não podem superar o total cobrado.'); return; }
    if (!payLater && received < totalCharged) { setError('Para deixar saldo pendente, marque esta cobrança como fiado.'); return; }
    setSavingPayment(true); setError('');
    const saved = await recordWorkOrderSale(id, totalCharged, received, paymentMethod, paymentDueDate, cost, partSale, discount, payLater);
    if (saved.error) { setError(saved.error.message || 'Não foi possível registrar a cobrança.'); setSavingPayment(false); return; }
    const refreshed = await getWorkOrderDetail(id);
    if (refreshed.data) setOrder(refreshed.data);
    toast.success(received >= totalCharged ? 'Recebimento registrado e venda baixada.' : 'Cobrança e recebimento registrados em Vendas.');
    setSavingPayment(false);
  }

  function startEditingDetails() {
    setDetailsDraft({ service_requested: currentOrder.service_requested, diagnosis: currentOrder.diagnosis || '', priority: currentOrder.priority, estimated_due_date: currentOrder.estimated_due_date || '', internal_notes: currentOrder.internal_notes || '' });
    setDetailsOpen(true);
    setError('');
  }

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    if (!id || savingDetails) return;
    setSavingDetails(true);
    setError('');
    const result = await updateWorkOrderDetails(id, detailsDraft);
    if (result.error || !result.data) {
      setError(result.error?.message || 'Não foi possível salvar as informações da comanda.');
      setSavingDetails(false);
      return;
    }
    setOrder({ ...currentOrder, ...result.data });
    setDetailsOpen(false);
    toast.success('Informações da comanda atualizadas.');
    setSavingDetails(false);
  }

  const customer = order.customers;
  const device = order.devices;
  const publicUrl = `${window.location.origin}/acompanhar/${order.public_code}`;
  const whatsappUrl = customer?.phone || customer?.whatsapp ? `https://wa.me/${(customer.phone || customer.whatsapp || '').replace(/\D/g, '')}?text=${encodeURIComponent(`Olá, ${customer.full_name || ''}! Você pode acompanhar o reparo do seu aparelho pelo link: ${publicUrl}`)}` : '';
  const showReminder = reminderStatuses.includes(order.status);
  const reminderMessage = buildWhatsappMessage(whatsappTemplate, { cliente: customer?.full_name, aparelho: device ? `${device.brand} ${device.model}` : '', status: statusLabels[order.status], link: publicUrl, previsao: formatDate(order.estimated_due_date) });
  const reminderUrl = buildWhatsappUrl(customer?.phone || customer?.whatsapp, reminderMessage);
  const serviceCharge = Number(chargedAmount) || 0;
  const partCostValue = Number(partsCost) || 0;
  const partChargeValue = Number(partsCharge) || 0;
  const discountValue = Number(saleDiscount) || 0;
  const receivedValue = Number(receivedAmount) || 0;
  const totalChargeValue = Math.max(0, serviceCharge + partChargeValue - discountValue);
  const grossProfit = totalChargeValue - partCostValue;
  const profitMargin = totalChargeValue > 0 ? (grossProfit / totalChargeValue) * 100 : 0;
  const returnOnCost = partCostValue > 0 ? (grossProfit / partCostValue) * 100 : 0;
  const openBalance = payLater ? Math.max(0, totalChargeValue - receivedValue) : 0;
  async function copyTrackingLink() { try { await navigator.clipboard.writeText(publicUrl); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { setError('Não foi possível copiar o link.'); } }
  return <section className="content"><div className="page-toolbar-top"><span className="page-toolbar-count">Comanda {formatWorkOrderNumber(order.number)}</span><div className="heading-actions"><button type="button" className="btn" onClick={startEditingDetails}>Editar informações</button><button type="button" className="btn" onClick={copyTrackingLink}><Icon name={copied ? 'check' : 'link'} size={15}/> {copied ? 'Link copiado' : 'Copiar link do cliente'}</button><Link className="btn" to="/admin/comandas">← Voltar</Link></div></div>
    {detailsOpen && <form className="form-card work-order-details-editor" onSubmit={saveDetails}>
      <h3>Editar informações da comanda</h3>
      <div className="form-grid">
        <div className="field full"><label htmlFor="edit-work-order-problem">Problema ou serviço solicitado</label><textarea id="edit-work-order-problem" className="textarea" minLength={5} value={detailsDraft.service_requested} onChange={event => setDetailsDraft({ ...detailsDraft, service_requested: event.target.value })} required /></div>
        <div className="field"><label htmlFor="edit-work-order-diagnosis">Diagnóstico</label><textarea id="edit-work-order-diagnosis" className="textarea" value={detailsDraft.diagnosis} onChange={event => setDetailsDraft({ ...detailsDraft, diagnosis: event.target.value })} /></div>
        <div className="field"><label htmlFor="edit-work-order-priority">Prioridade</label><select id="edit-work-order-priority" className="select" value={detailsDraft.priority} onChange={event => setDetailsDraft({ ...detailsDraft, priority: event.target.value as typeof detailsDraft.priority })}><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option></select></div>
        <div className="field"><label htmlFor="edit-work-order-due">Previsão de entrega</label><input id="edit-work-order-due" className="input" type="date" value={detailsDraft.estimated_due_date} onChange={event => setDetailsDraft({ ...detailsDraft, estimated_due_date: event.target.value })} /></div>
        <div className="field full"><label htmlFor="edit-work-order-notes">Observações internas</label><textarea id="edit-work-order-notes" className="textarea" value={detailsDraft.internal_notes} onChange={event => setDetailsDraft({ ...detailsDraft, internal_notes: event.target.value })} /></div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="actions"><button type="button" className="btn" onClick={() => setDetailsOpen(false)} disabled={savingDetails}>Cancelar</button><button className="btn primary" disabled={savingDetails}>{savingDetails ? 'Salvando…' : 'Salvar informações'}</button></div>
    </form>}
    <div className="detail-grid"><section className="card detail-card"><div className="detail-card-heading"><div><Badge tone={statusTone[order.status]}>{statusLabels[order.status]}</Badge><h3>{customer?.full_name || 'Cliente não informado'}</h3></div><Badge tone={priorityTone[order.priority]} variant="tag">{priorityLabels[order.priority]}</Badge></div><dl className="detail-list"><div><dt>Telefone</dt><dd>{customer?.phone || customer?.whatsapp || 'Não informado'}</dd></div><div><dt>Aparelho</dt><dd>{device ? `${device.brand} ${device.model}` : 'Não informado'}</dd></div><div><dt>Problema relatado</dt><dd>{device?.reported_problem || order.service_requested}</dd></div><div><dt>Diagnóstico</dt><dd>{order.diagnosis || 'Não informado'}</dd></div><div><dt>Data de entrada</dt><dd>{formatDate(order.created_at)}</dd></div><div><dt>Previsão de entrega</dt><dd>{formatDate(order.estimated_due_date)}</dd></div><div><dt>Orçamento</dt><dd>{Number(order.quote || order.final_amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</dd></div><div className="full"><dt>Observações</dt><dd>{order.internal_notes || 'Nenhuma observação registrada.'}</dd></div></dl></section><section className="card"><h3>Linha do tempo</h3><div className="timeline">{order.work_order_status_history.length ? order.work_order_status_history.map(item => <div className="timeline-item" key={item.id}><span className="dot"/><div><strong>{statusLabels[item.status] || item.status}</strong><p className="muted">{formatHistoryNote(item.note, item.status)}</p><small className="muted">{formatDateTime(item.created_at)}</small></div></div>) : <p className="muted">Nenhuma atualização registrada.</p>}</div></section></div>
    <section className="card" style={{ marginTop: 16 }}><h3>Resumo financeiro da comanda</h3><p className="muted">Preencha os valores e salve para atualizar Vendas e Financeiro. Lucro bruto e margem são estimados após o custo da peça; outros custos não informados ficam fora do cálculo.</p><div className="form-grid"><div className="field"><label htmlFor="work-order-charged">Mão de obra / serviço cobrado</label><input id="work-order-charged" className="input" type="number" min="0" step="0.01" value={chargedAmount} onChange={event => setChargedAmount(event.target.value)} /></div><div className="field"><label htmlFor="work-order-parts-cost">Custo da peça</label><input id="work-order-parts-cost" className="input" type="number" min="0" step="0.01" value={partsCost} onChange={event => setPartsCost(event.target.value)} /></div><div className="field"><label htmlFor="work-order-parts-charge">Preço de venda da peça</label><input id="work-order-parts-charge" className="input" type="number" min="0" step="0.01" value={partsCharge} onChange={event => setPartsCharge(event.target.value)} /></div><div className="field"><label htmlFor="work-order-discount">Desconto (R$)</label><input id="work-order-discount" className="input" type="number" min="0" max={serviceCharge + partChargeValue} step="0.01" value={saleDiscount} onChange={event => setSaleDiscount(event.target.value)} /></div><div className="field"><label htmlFor="work-order-received">Valor recebido</label><input id="work-order-received" className="input" type="number" min="0" step="0.01" value={receivedAmount} onChange={event => setReceivedAmount(event.target.value)} readOnly={Boolean(order.payments.some(payment => payment.paid_at))} /></div><div className="field"><label htmlFor="work-order-payment-status">Como ficou a venda?</label><select id="work-order-payment-status" className="select" value={payLater ? 'fiado' : 'paid'} onChange={event => setPayLater(event.target.value === 'fiado')}><option value="paid">Recebida</option><option value="fiado">Fiado</option></select></div><div className="field"><label htmlFor="work-order-payment-method">Forma de pagamento</label><select id="work-order-payment-method" className="select" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)}><option value="pix">Pix</option><option value="cash">Dinheiro</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="installments">Parcelado</option><option value="other">Outro</option></select></div>{payLater && <div className="field"><label htmlFor="work-order-payment-due">Vencimento do restante</label><input id="work-order-payment-due" className="input" type="date" value={paymentDueDate} onChange={event => setPaymentDueDate(event.target.value)} /></div>}</div>
      <div className="work-order-financial-summary" aria-live="polite">
        <div><span>Total cobrado</span><strong>{totalChargeValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong><small>Mão de obra + peça</small></div>
        <div><span>Custo da peça</span><strong>{partCostValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong><small>Valor de compra informado</small></div>
        <div className={grossProfit < 0 ? 'is-negative' : 'is-positive'}><span>Lucro bruto estimado</span><strong>{grossProfit.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong><small>Após custo da peça</small></div>
        <div className={profitMargin < 0 ? 'is-negative' : 'is-positive'}><span>Margem de lucro</span><strong>{profitMargin.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</strong><small>Lucro ÷ total cobrado</small></div>
        <div><span>Valor recebido</span><strong>{receivedValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong><small>{totalChargeValue > 0 ? `${Math.min(100, receivedValue / totalChargeValue * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% pago` : 'Sem cobrança'}</small></div>
        <div><span>Saldo em aberto</span><strong>{openBalance.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong><small>{openBalance > 0 ? 'A receber do cliente' : 'Tudo recebido'}</small></div>
        {partCostValue > 0 && <div><span>Retorno sobre o custo</span><strong>{returnOnCost.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</strong><small>Lucro ÷ custo da peça</small></div>}
      </div>
      {error && <div className="error" role="alert">{error}</div>}<button type="button" className="btn primary" disabled={savingPayment} onClick={savePayment}>{savingPayment ? 'Salvando…' : 'Salvar cobrança e recebimento'}</button></section>
    <section className="card detail-actions"><h3>Ações</h3><div><button className="btn primary" onClick={() => { setStatusOpen(value => !value); setNextStatus(order.status); setError(''); }} aria-expanded={statusOpen}><Icon name="arrow" size={15}/> Alterar status</button><button className="btn" onClick={() => setTrackingOpen(value => !value)} aria-expanded={trackingOpen}><Icon name="arrow" size={15}/> Acompanhamento do cliente</button><button className="btn" disabled title="Upload de fotos será habilitado na próxima etapa">Adicionar foto</button></div>{showReminder && <div className="tracking-share" role="region" aria-label="Lembrete automático de WhatsApp"><h3>{order.status === 'ready' ? 'Aparelho pronto — avise o cliente' : 'Comanda entregue — envie a confirmação'}</h3><p className="muted">Mensagem pré-preenchida com o template de Configurações &gt; Preferências.</p>{reminderUrl ? <a className="btn primary" href={reminderUrl} target="_blank" rel="noreferrer"><Icon name="arrow" size={15}/> Enviar lembrete no WhatsApp</a> : <span className="muted">Cadastre um telefone do cliente para habilitar o lembrete.</span>}</div>}{trackingOpen && <div className="tracking-share" role="region" aria-label="Link de acompanhamento do cliente"><h3>Acompanhe o reparo pelo celular</h3><p className="muted">Envie este endereço para o cliente consultar o status, a previsão e as atualizações da comanda.</p><div className="tracking-link-row"><input className="input" aria-label="Link público da comanda" value={publicUrl} readOnly /><button className="btn primary" onClick={copyTrackingLink}>{copied ? 'Copiado' : 'Copiar link'}</button></div><div className="tracking-share-actions">{whatsappUrl ? <a className="btn" href={whatsappUrl} target="_blank" rel="noreferrer">Enviar pelo WhatsApp</a> : <span className="muted">Cadastre um telefone para habilitar o WhatsApp.</span>}<a className="panel-link" href={publicUrl} target="_blank" rel="noreferrer">Abrir página pública ↗</a></div></div>}{statusOpen && <div className="status-editor" role="region" aria-label="Alteração de status"><p className="status-change-summary">Status atual: <strong>{statusLabels[order.status]}</strong><br />Novo status: <strong>{nextStatus ? statusLabels[nextStatus] : 'selecione'}</strong><br /><span className="muted">Responsável: {profile?.full_name || 'Administrador atual'}</span></p><label htmlFor="next-status">Novo status <span className="required">*</span></label><select id="next-status" className="select" value={nextStatus} onChange={event => setNextStatus(event.target.value as WorkOrderStatus)}>{statuses.map(status => <option value={status} key={status}>{statusLabels[status]}</option>)}</select>{nextStatus && nextStatus !== order.status && <p className="muted">A comanda e os indicadores relacionados serão atualizados após a confirmação.</p>}{error && <div className="error" role="alert">{error}</div>}<div className="actions"><button className="btn" type="button" onClick={() => setStatusOpen(false)}>Cancelar</button><button className="btn primary" type="button" disabled={savingStatus || nextStatus === order.status} onClick={saveStatus}>{savingStatus ? 'Salvando…' : 'Confirmar alteração'}</button></div></div>}</section>
  </section>;
}
