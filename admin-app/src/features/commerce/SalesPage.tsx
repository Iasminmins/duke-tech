import { FormEvent, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Drawer } from '../../components/ui/Drawer';
import { KpiCard } from '../../components/ui/KpiCard';
import { useToast } from '../../components/ui/ToastProvider';
import { BarChart } from '../../components/ui/charts/BarChart';
import { ChartSkeleton } from '../../components/ui/charts/ChartSkeleton';
import { DonutChart } from '../../components/ui/charts/DonutChart';
import { PAYMENT_METHOD_COLORS } from '../../lib/chartColors';
import { localDayKey } from '../../lib/dateUtils';
import { fetchAllPages } from '../../lib/fetchAllPages';
import '../../styles/sale-payment-date.css';

type Product = { id: string; name: string; sale_price: number; quantity: number; variant_group_id?: string | null; variant_label?: string | null };
type Customer = { id: string; full_name: string };
type SaleProduct = { name: string; variant_label?: string | null; active?: boolean; archived_at?: string | null };
type SaleItem = { product_id: string; quantity: number; unit_price: number; products?: SaleProduct | SaleProduct[] | null };
type SalePayment = { id?: string; amount: number; due_date: string | null; paid_at: string | null };
type SaleDraftItem = { product_id: string; quantity: string; unit_price: string };
type Sale = { id: string; number: number; total: number; discount?: number; payment_method: string | null; customer_id?: string | null; customer_name?: string | null; work_order_id?: string | null; work_orders?: { number: number } | { number: number }[] | null; notes?: string | null; created_at: string; customers?: any; sale_items?: SaleItem[] | SaleItem | null; payments?: SalePayment[] | SalePayment | null };
const methods = { pix: 'Pix', cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito', installments: 'Parcelado', other: 'Outro' };
const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dayLabel = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const saleItem = (row: Sale) => Array.isArray(row.sale_items) ? row.sale_items[0] : row.sale_items || null;
const salePayment = (row: Sale) => Array.isArray(row.payments) ? row.payments[0] : row.payments || null;
const salePayments = (row: Sale) => Array.isArray(row.payments) ? row.payments : row.payments ? [row.payments] : [];
const saleReceived = (row: Sale) => (Array.isArray(row.payments) ? row.payments : row.payments ? [row.payments] : []).filter(payment => Boolean(payment.paid_at)).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
const saleIsPaid = (row: Sale) => Number(row.total) === 0 || saleReceived(row) >= Number(row.total);
const saleProduct = (item: SaleItem | null) => item ? Array.isArray(item.products) ? item.products[0] || null : item.products || null : null;

export function SalesPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Sale[]>([]); const [products, setProducts] = useState<Product[]>([]); const [customers, setCustomers] = useState<Customer[]>([]); const [open, setOpen] = useState(false); const [editing, setEditing] = useState<Sale | null>(null); const [saleDate, setSaleDate] = useState(''); const [paymentDatesSale, setPaymentDatesSale] = useState<Sale | null>(null); const [paymentDates, setPaymentDates] = useState<Record<string, string>>({}); const [paymentAmounts, setPaymentAmounts] = useState<Record<string, string>>({}); const [paymentDateError, setPaymentDateError] = useState(''); const [savingPaymentDates, setSavingPaymentDates] = useState(false); const [observingSale, setObservingSale] = useState<Sale | null>(null); const [observationText, setObservationText] = useState(''); const [observationError, setObservationError] = useState(''); const [savingObservation, setSavingObservation] = useState(false); const [receivingSale, setReceivingSale] = useState<Sale | null>(null); const [receivingAmount, setReceivingAmount] = useState(''); const [receivingMethod, setReceivingMethod] = useState('pix'); const [receivingError, setReceivingError] = useState(''); const [savingReceipt, setSavingReceipt] = useState(false); const [productId, setProductId] = useState(''); const [customerId, setCustomerId] = useState(''); const [customerName, setCustomerName] = useState(''); const [dueDate, setDueDate] = useState(''); const [receivedAmount, setReceivedAmount] = useState(''); const [discount, setDiscount] = useState('0'); const [quantity, setQuantity] = useState('1'); const [unitPrice, setUnitPrice] = useState(''); const [cartItems, setCartItems] = useState<SaleDraftItem[]>([]); const [notes, setNotes] = useState(''); const [payment, setPayment] = useState('pix'); const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const [methodView, setMethodView] = useState<'bar' | 'pie'>('bar'); const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!supabase) { setLoading(false); setError('Supabase não está configurado.'); return; }
    let active = true;
    const client = supabase;
    Promise.all([
      fetchAllPages<Sale>((from, to) => client.from('sales').select('id,number,total,discount,payment_method,customer_id,customer_name,work_order_id,work_orders(number),notes,created_at,customers(full_name),sale_items(product_id,quantity,unit_price,products(name,variant_label,active,archived_at)),payments(id,amount,due_date,paid_at)').is('cancelled_at', null).order('created_at', { ascending: false }).range(from, to)),
      client.from('products').select('id,name,sale_price,quantity,variant_group_id,variant_label').eq('active', true).is('archived_at', null).order('name').order('variant_label'),
      client.from('customers').select('id,full_name').is('archived_at', null).order('full_name'),
    ]).then(([sales, productResult, customerResult]) => {
      if (!active) return;
      if (sales.error || productResult.error || customerResult.error) setError('Não foi possível carregar todos os dados de vendas. Atualize a página para tentar novamente.');
      setRows((sales.error ? [] : sales.data) as Sale[]);
      setProducts((productResult.data || []) as Product[]);
      setCustomers((customerResult.data || []) as Customer[]);
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  function startEditing(row: Sale) {
    if (row.work_order_id) { toast.error('Edite valores e recebimentos pela própria comanda.'); return; }
    if (Number(row.total) === 0) { toast.error('Vendas registradas como brinde ainda não podem ser editadas.'); return; }
    if (salePayments(row).length > 1) { toast.error('Esta venda tem mais de um lançamento de pagamento. Registre novos recebimentos pelo botão “Receber saldo”.'); return; }
    if (Array.isArray(row.sale_items) && row.sale_items.length !== 1) { toast.error('A edição de vendas com vários produtos ainda não está disponível.'); return; }
    const item = saleItem(row);
    if (!item) { toast.error('Esta venda não possui um item que possa ser editado.'); return; }
    const linkedPayment = salePayment(row);
    setError('');
    setOpen(false);
    setEditing(row);
    setSaleDate(localDayKey(row.created_at));
    setProductId(item.product_id);
    setQuantity(String(item.quantity));
    setCustomerId(row.customer_id || '');
    setCustomerName(row.customer_name || '');
    setPayment(row.payment_method || 'pix');
    setReceivedAmount(String(saleReceived(row)));
    setDueDate(linkedPayment?.due_date || '');
  }

  function startEditingObservation(row: Sale) {
    setObservingSale(row);
    setObservationText(row.notes || '');
    setObservationError('');
  }

  async function saveObservation(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !observingSale) return;
    setSavingObservation(true);
    setObservationError('');
    const cleaned = observationText.trim();
    const { data, error: saveError } = await supabase.rpc('update_sale_note', {
      p_sale_id: observingSale.id,
      p_notes: cleaned || null,
    });
    const saved = Array.isArray(data) ? data[0] : data;
    if (saveError || !saved) {
      setObservationError(saveError?.message || 'Não foi possível salvar a observação.');
      setSavingObservation(false);
      return;
    }
    setRows(previous => previous.map(row => row.id === observingSale.id ? { ...row, notes: saved.notes } : row));
    setObservingSale(null);
    setSavingObservation(false);
    toast.success(cleaned ? 'Observação salva na venda.' : 'Observação removida da venda.');
  }

  function startEditingPaymentDates(row: Sale) {
    const paidPayments = salePayments(row).filter(payment => payment.paid_at && payment.id);
    if (!paidPayments.length) { toast.error('Esta venda ainda não tem recebimentos registrados.'); return; }
    setPaymentDatesSale(row);
    setPaymentDates(Object.fromEntries(paidPayments.map(item => [item.id!, localDayKey(item.paid_at)])));
    setPaymentAmounts(Object.fromEntries(paidPayments.map(item => [item.id!, String(item.amount)])));
    setPaymentDateError('');
  }

  async function savePaymentDates(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !paymentDatesSale || savingPaymentDates) return;
    const paidPayments = salePayments(paymentDatesSale).filter(payment => payment.paid_at && payment.id);
    if (paidPayments.some(item => !paymentDates[item.id!])) { setPaymentDateError('Informe a data de cada recebimento.'); return; }
    const amounts = paidPayments.map(item => Number(paymentAmounts[item.id!]));
    if (amounts.some(amount => !Number.isFinite(amount) || amount <= 0)) { setPaymentDateError('Informe um valor maior que zero para cada recebimento.'); return; }
    if (amounts.reduce((sum, amount) => sum + amount, 0) > Number(paymentDatesSale.total)) { setPaymentDateError('A soma dos recebimentos não pode superar o total da venda.'); return; }
    setSavingPaymentDates(true);
    setPaymentDateError('');
    const { data, error: saveError } = await supabase.rpc('update_sale_payments', {
      p_sale_id: paymentDatesSale.id,
      p_payment_updates: paidPayments.map(item => ({ id: item.id, amount: Number(paymentAmounts[item.id!]), paid_date: paymentDates[item.id!] })),
    });
    const updatedPayments = Array.isArray(data) ? data as SalePayment[] : [];
    if (saveError || updatedPayments.length < paidPayments.length) {
      setPaymentDateError(saveError?.message || 'Não foi possível atualizar as datas de pagamento.');
      setSavingPaymentDates(false);
      return;
    }
    setRows(previous => previous.map(row => row.id !== paymentDatesSale.id ? row : {
      ...row,
      payments: updatedPayments,
    }));
    setPaymentDatesSale(null);
    setSavingPaymentDates(false);
    toast.success('Valores e datas dos recebimentos atualizados; o saldo pendente foi recalculado.');
  }

  async function saveReceipt(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !receivingSale || savingReceipt) return;
    const amount = Number(receivingAmount);
    const outstanding = Math.max(0, Number(receivingSale.total) - saleReceived(receivingSale));
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) { setReceivingError(`Informe um valor entre R$ 0,01 e ${money(outstanding)}.`); return; }
    setSavingReceipt(true); setReceivingError('');
    const { error: receiveError } = await supabase.rpc('receive_sale_payment', { p_sale_id: receivingSale.id, p_amount: amount, p_payment_method: receivingMethod });
    if (receiveError) { setReceivingError(receiveError.message || 'Não foi possível registrar o recebimento.'); setSavingReceipt(false); return; }
    const { data, error: reloadError } = await supabase.from('payments').select('id,amount,due_date,paid_at').eq('sale_id', receivingSale.id);
    if (reloadError) { setReceivingError('Recebimento registrado, mas não foi possível atualizar a tela. Atualize a página.'); setSavingReceipt(false); return; }
    setRows(previous => previous.map(row => row.id === receivingSale.id ? { ...row, payments: data as SalePayment[] } : row));
    setReceivingSale(null); setSavingReceipt(false); toast.success(`Recebimento de ${money(amount)} registrado.`);
  }

  function addCartItem() {
    const product = products.find(item => item.id === productId);
    const amount = Number(quantity);
    const price = Number(unitPrice);
    if (!product || !Number.isInteger(amount) || amount < 1 || !Number.isFinite(price) || price < 0) { setError('Selecione um produto e informe quantidade e preço válidos.'); return; }
    const next = [...cartItems];
    const existing = next.find(item => item.product_id === product.id);
    const combined = Number(existing?.quantity || 0) + amount;
    if (combined > product.quantity) { setError(`Estoque insuficiente para ${product.name}. Disponível: ${product.quantity}.`); return; }
    if (existing) { existing.quantity = String(combined); existing.unit_price = String(price); }
    else next.push({ product_id: product.id, quantity: String(amount), unit_price: String(price) });
    setCartItems(next); setProductId(''); setQuantity('1'); setUnitPrice(''); setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const itemBeforeEdit = editing ? saleItem(editing) : null;
    if (!editing) {
      const normalizedItems = cartItems.map(item => ({ product_id: item.product_id, quantity: Number(item.quantity), unit_price: Number(item.unit_price) }));
      if (!normalizedItems.length || normalizedItems.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || !Number.isFinite(item.unit_price) || item.unit_price < 0)) { setError('Adicione ao menos um produto e confira as quantidades e preços.'); return; }
      const productTotals = new Map<string, number>();
      normalizedItems.forEach(item => productTotals.set(item.product_id, (productTotals.get(item.product_id) || 0) + item.quantity));
      for (const [id, amount] of productTotals) {
        const availableProduct = products.find(item => item.id === id);
        if (!availableProduct || amount > availableProduct.quantity) { setError(`Estoque insuficiente para ${availableProduct?.name || 'um dos produtos'}. Atualize a quantidade e tente novamente.`); return; }
      }
      const subtotal = normalizedItems.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
      const discountAmount = Math.round(Number(discount || 0) * 100) / 100;
      if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount >= subtotal && subtotal > 0) { setError('O desconto deve ser menor que o subtotal da venda.'); return; }
      const total = Math.round((subtotal - discountAmount) * 100) / 100;
      const received = payment === 'pay_later' ? 0 : (receivedAmount === '' ? total : Number(receivedAmount));
      const outstanding = Math.round((total - received) * 100) / 100;
      const payLater = outstanding > 0;
      if (!Number.isFinite(received) || received < 0 || received > total) { setError('O valor recebido deve estar entre R$ 0,00 e o total da venda.'); return; }
      if (payLater && !customerName.trim() && !customerId) { setError('Informe o cliente para identificar a venda com saldo pendente.'); return; }
      setSaving(true); setError('');
      const { data, error: saleError } = await supabase.rpc('create_sale_with_discount', {
        p_items: normalizedItems,
        p_customer_id: customerId || null,
        p_payment_method: total === 0 ? 'other' : payment === 'pay_later' ? 'other' : payment,
        p_customer_name: customerName.trim() || null,
        p_due_date: payLater ? dueDate || null : null,
        p_received_amount: total === 0 ? 0 : received,
        p_notes: notes.trim() || null,
        p_discount: discountAmount,
      });
      const created = Array.isArray(data) ? data[0] : data;
      if (saleError || !created) {
        const message = saleError?.message || '';
        setError(message.includes('Estoque insuficiente') || message.includes('Produto indisponível') || message.includes('preço válido') || message.includes('quantidade')
          ? message
          : 'Não foi possível concluir a venda. Nenhuma alteração foi aplicada ao estoque ou ao financeiro.');
        setSaving(false); return;
      }
      const customer = customers.find(item => item.id === customerId);
      const saleItems: SaleItem[] = normalizedItems.map(item => {
        const productInfo = products.find(productItem => productItem.id === item.product_id)!;
        return { product_id: item.product_id, quantity: item.quantity, unit_price: item.unit_price, products: { name: productInfo.name, variant_label: productInfo.variant_label } };
      });
      setRows(prev => [{ ...created, total: Number(created.total), discount: discountAmount, payment_method: payment === 'pay_later' ? null : payment, notes: notes.trim() || null, customer_id: customerId || null, customer_name: customerName.trim() || null, customers: customer || null, sale_items: saleItems, payments: total > 0 ? [...(received > 0 ? [{ amount: received, due_date: null, paid_at: new Date().toISOString() }] : []), ...(outstanding > 0 ? [{ amount: outstanding, due_date: dueDate || null, paid_at: null }] : [])] : [] } as Sale, ...prev]);
      setProducts(prev => prev.map(productInfo => {
        const sold = productTotals.get(productInfo.id) || 0;
        return sold ? { ...productInfo, quantity: productInfo.quantity - sold } : productInfo;
      }));
      setOpen(false); setProductId(''); setCustomerId(''); setCustomerName(''); setDueDate(''); setQuantity('1'); setUnitPrice(''); setCartItems([]); setNotes(''); setDiscount('0');
      toast.success(total === 0 ? 'Brinde registrado e estoque atualizado.' : discountAmount > 0 ? `Venda com desconto de ${money(discountAmount)} registrada por ${money(total)}.` : payLater ? `${money(received)} recebido; saldo de ${money(outstanding)} ficou pendente.` : `Venda de ${money(total)} registrada e lançada no financeiro.`);
      setSaving(false); return;
    }
    const product = products.find(item => item.id === productId) || (editing && itemBeforeEdit?.product_id === productId
      ? { id: productId, name: saleProduct(itemBeforeEdit)?.name || 'Produto atual', sale_price: Number(itemBeforeEdit.unit_price), quantity: 0 }
      : undefined);
    const amount = Number(quantity);
    const available = product ? product.quantity + (itemBeforeEdit?.product_id === product.id ? Number(itemBeforeEdit.quantity) : 0) : 0;
    if (!product || !Number.isInteger(amount) || amount < 1 || (!editing && amount > available)) { setError('Selecione um produto e uma quantidade disponível.'); return; }
    const received = Number(receivedAmount || 0);
    const currentUnitPrice = itemBeforeEdit?.product_id === product.id ? Number(itemBeforeEdit.unit_price) : Number(product.sale_price);
    const newTotal = currentUnitPrice * amount - Number(editing?.discount || 0);
    if (!Number.isFinite(received) || received < 0 || received > newTotal) { setError('O valor recebido deve estar entre R$ 0,00 e o total da venda.'); return; }
    const payLater = received < newTotal;
    if (payLater && !customerName.trim() && !customerId) { setError('Informe o cliente para identificar a venda com saldo pendente.'); return; }
    setSaving(true); setError('');
    if (editing) {
      const { data, error: updateError } = await supabase.rpc('update_sale_partial', {
        p_sale_id: editing.id,
        p_product_id: product.id,
        p_quantity: amount,
        p_customer_id: customerId || null,
        p_payment_method: payment,
        p_customer_name: customerName.trim() || null,
        p_due_date: payLater ? dueDate || null : null,
        p_sale_date: saleDate,
        p_received_amount: received,
      });
      const updated = Array.isArray(data) ? data[0] : data;
      if (updateError || !updated) {
        const message = updateError?.message || '';
        setError(message.includes('Estoque insuficiente') || message.includes('Produto indisponível') || message.includes('preço válido') || message.includes('cancelada') || message.includes('vários itens') || message.includes('lançamentos financeiros') || message.includes('desconto')
          ? message
          : 'Não foi possível salvar a edição. Nenhuma alteração foi aplicada ao estoque ou ao financeiro.');
        setSaving(false);
        return;
      }
      const linkedPayment = salePayment(editing);
      const customer = customers.find(item => item.id === customerId) || null;
      const selectedProduct = products.find(item => item.id === product.id);
      setRows(prev => prev.map(row => row.id !== editing.id ? row : {
        ...row,
        ...updated,
        total: Number(updated.total),
        payment_method: received > 0 ? payment : null,
        customer_id: customerId || null,
        customer_name: customerName.trim() || null,
        customers: customer,
        sale_items: [{ ...(itemBeforeEdit as SaleItem), product_id: product.id, quantity: amount, unit_price: Number(updated.unit_price), products: { name: selectedProduct?.name || product.name, variant_label: selectedProduct?.variant_label || null } }],
        payments: [...(received > 0 ? [{ ...(linkedPayment || {}), amount: received, due_date: null, paid_at: linkedPayment?.paid_at || new Date().toISOString() }] : []), ...(payLater ? [{ amount: Number(updated.total) - received, due_date: updated.due_date, paid_at: null }] : [])],
      }));
      setProducts(prev => prev.map(item => {
        if (itemBeforeEdit?.product_id === product.id && item.id === product.id) return { ...item, quantity: item.quantity + Number(itemBeforeEdit.quantity) - amount };
        if (itemBeforeEdit && item.id === itemBeforeEdit.product_id) return { ...item, quantity: item.quantity + Number(itemBeforeEdit.quantity) };
        if (item.id === product.id) return { ...item, quantity: item.quantity - amount };
        return item;
      }));
      setEditing(null);
      toast.success('Venda atualizada; estoque e financeiro foram ajustados.');
      setSaving(false);
      return;
    }
    const { data, error: saleError } = await supabase.rpc('create_sale', {
      p_product_id: product.id,
      p_quantity: amount,
      p_customer_id: payLater ? null : customerId || null,
      p_payment_method: payLater ? null : payment,
      p_customer_name: payLater ? customerName.trim() : null,
      p_due_date: payLater ? dueDate || null : null,
    });
    const created = Array.isArray(data) ? data[0] : data;
    if (saleError || !created) {
      const message = saleError?.message || '';
      setError(message.includes('Estoque insuficiente') || message.includes('Produto indisponível') || message.includes('preço válido')
        ? message
        : 'Não foi possível concluir a venda. Nenhuma alteração foi aplicada ao estoque ou ao financeiro.');
      setSaving(false);
      return;
    }
    const customer = customers.find(item => item.id === customerId);
    setRows(prev => [{
      ...created,
      customers: payLater ? null : customer || null,
      sale_items: [{ product_id: product.id, quantity: amount, unit_price: product.sale_price, products: { name: product.name, variant_label: product.variant_label || null } }],
      payments: [{ amount: Number(created.total), due_date: payLater ? dueDate || null : null, paid_at: payLater ? null : new Date().toISOString() }],
    } as Sale, ...prev]);
    setProducts(prev => prev.map(item => item.id === product.id ? { ...item, quantity: item.quantity - amount } : item));
    setOpen(false); setProductId(''); setCustomerId(''); setCustomerName(''); setDueDate(''); setQuantity('1');
    toast.success(payLater ? 'Venda registrada e cobrança adicionada às contas a vencer.' : 'Venda registrada e lançada no financeiro.');
    setSaving(false);
  }

  const paidSales = rows.filter(saleIsPaid);
  const unpaidSales = rows.filter(row => Number(row.total) > saleReceived(row));
  const outstandingTotal = unpaidSales.reduce((sum, row) => sum + Math.max(0, Number(row.total) - saleReceived(row)), 0);
  const receivedSales = rows.filter(row => saleReceived(row) > 0 || Number(row.total) === 0);
  const revenue = receivedSales.reduce((sum, row) => sum + Math.min(Number(row.total), saleReceived(row)), 0);
  const average = receivedSales.length ? revenue / receivedSales.length : 0;
  const draftSubtotal = cartItems.reduce((sum, item) => sum + Number(item.quantity) * (Number(item.unit_price) || 0), 0);
  const draftDiscount = Math.min(Math.max(0, Number(discount) || 0), Math.max(0, draftSubtotal - 0.01));
  const draftTotal = Math.round((draftSubtotal - draftDiscount) * 100) / 100;
  const byMethod = useMemo(() => {
    const map = new Map<string, number>();
    receivedSales.forEach(row => { if (!row.payment_method) return; const key = row.payment_method; map.set(key, (map.get(key) || 0) + Math.min(Number(row.total), saleReceived(row))); });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [receivedSales]);
  const maxMethod = Math.max(1, ...byMethod.map(([, value]) => value));
  const dailyRevenue = useMemo(() => {
    const map = new Map<string, number>();
    receivedSales.forEach(row => {
      let remaining = Math.max(0, Number(row.total));
      salePayments(row).filter(item => item.paid_at).sort((a, b) => (a.paid_at || '').localeCompare(b.paid_at || '')).forEach(item => {
        const amount = Math.min(remaining, Number(item.amount || 0));
        remaining -= amount;
        if (amount <= 0) return;
        const key = localDayKey(item.paid_at);
        map.set(key, (map.get(key) || 0) + amount);
      });
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([key, value]) => ({ label: dayLabel(key), values: { revenue: value } }));
  }, [receivedSales]);

  return <section className="content">
    <div className="page-toolbar-top"><span className="page-toolbar-count">{`${paidSales.length} ${paidSales.length === 1 ? 'venda paga' : 'vendas pagas'}${rows.length > paidSales.length ? ` · ${rows.length - paidSales.length} fiado(s) aguardando pagamento` : ''}`}</span><button className="btn primary" onClick={() => { if (!open) { setEditing(null); setReceivedAmount(''); setDiscount('0'); setCartItems([]); setProductId(''); setQuantity('1'); setUnitPrice(''); setNotes(''); } setOpen(value => !value); setError(''); }}>+ Nova venda</button></div>
    <div className="module-overview">
      <KpiCard icon="wallet" tone="blue" label="Faturamento recebido" value={money(revenue)} note={`${paidSales.length} venda(s) pagas`} />
      <KpiCard icon="wallet" tone="red" label="Fiados em aberto" value={money(outstandingTotal)} note={`${unpaidSales.length} venda(s) aguardando pagamento`} />
      <KpiCard icon="cart" tone="violet" label="Ticket médio" value={money(average)} note="Por venda" />
      <KpiCard icon="chart" tone="green" label="Forma mais usada" value={byMethod.length ? methods[byMethod[0][0] as keyof typeof methods] || 'Outro' : '—'} note={byMethod.length ? money(byMethod[0][1]) : 'Sem dados'} />
    </div>
    <section className="panel" style={{ marginBottom: 16 }}><header className="panel-header"><div><h3>Fiados aguardando pagamento</h3><p className="muted">Saldo pendente: {money(outstandingTotal)}</p></div><span className="badge amber">{unpaidSales.length} em aberto</span></header>{loading ? <div className="empty">Carregando vendas pendentes…</div> : unpaidSales.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Nº</th><th>Cliente</th><th>Valor da venda</th><th>Já recebido</th><th>Falta receber</th><th>Data</th><th>Ações</th></tr></thead><tbody>{unpaidSales.slice(0, 8).map(row => { const customer = row.customer_name || (Array.isArray(row.customers) ? row.customers[0]?.full_name : row.customers?.full_name) || 'Venda balcão'; const received = saleReceived(row); const outstanding = Math.max(0, Number(row.total) - received); return <tr key={row.id}><td>#{row.number}</td><td>{customer}</td><td>{money(row.total)}</td><td>{money(received)}</td><td><strong>{money(outstanding)}</strong></td><td>{new Date(row.created_at).toLocaleDateString('pt-BR')}</td><td><button type="button" className="btn" onClick={() => { setReceivingSale(row); setReceivingAmount(outstanding.toFixed(2)); setReceivingMethod(row.payment_method || 'pix'); setReceivingError(''); }}>Receber restante</button></td></tr>; })}</tbody></table></div> : <div className="empty">Nenhum fiado pendente.</div>}</section>
    {open && <form className="form-card" onSubmit={submit}>
      <h3>Nova venda</h3>
      <div className="form-grid">
        <div className="field full"><label htmlFor="sale-product">Produto <span className="required">*</span></label><select id="sale-product" className="select" value={productId} onChange={event => { const selectedId = event.target.value; setProductId(selectedId); setUnitPrice(String(products.find(product => product.id === selectedId)?.sale_price ?? '')); }}><option value="">Selecione um produto</option>{products.map(product => <option key={product.id} value={product.id}>{product.name}{product.variant_label ? ` · ${product.variant_label}` : ''} · {money(product.sale_price)} · {product.quantity} disponíveis</option>)}</select></div>
        <div className="field"><label htmlFor="sale-quantity">Quantidade</label><input id="sale-quantity" className="input" type="number" min="1" value={quantity} onChange={event => setQuantity(event.target.value)} /></div>
        <div className="field"><label htmlFor="sale-unit-price">Preço unitário (R$)</label><input id="sale-unit-price" className="input" type="number" min="0" step="0.01" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} disabled={!productId} required={Boolean(productId)} /></div>
        <div className="field"><span className="field-label" aria-hidden="true">&nbsp;</span><button type="button" className="btn" onClick={addCartItem} disabled={!productId || saving}>Adicionar produto</button></div>
      </div>
      {cartItems.length > 0 && <div className="sale-cart" aria-label="Produtos desta venda">
        <h4>Produtos da venda</h4>
        {cartItems.map(item => { const product = products.find(candidate => candidate.id === item.product_id); const amount = Number(item.quantity); const price = Number(item.unit_price); return <div className="sale-cart-row" key={item.product_id}>
          <div><strong>{product?.name || 'Produto'}</strong><small>{amount} unidade(s)</small></div>
          <label className="sale-cart-price" htmlFor={`sale-cart-price-${item.product_id}`}><span>Preço unitário (R$)</span><input id={`sale-cart-price-${item.product_id}`} className="input" type="number" min="0" step="0.01" value={item.unit_price} onChange={event => setCartItems(previous => previous.map(cartItem => cartItem.product_id === item.product_id ? { ...cartItem, unit_price: event.target.value } : cartItem))} /></label>
          <strong>{money(amount * (Number.isFinite(price) ? price : 0))}</strong>
          <button type="button" className="btn" aria-label={`Remover ${product?.name || 'produto'} da venda`} onClick={() => setCartItems(previous => previous.filter(cartItem => cartItem.product_id !== item.product_id))}>Remover</button>
        </div>; })}
        <div className="sale-cart-summary">
          <div><span>Subtotal</span><strong>{money(draftSubtotal)}</strong></div>
          <label htmlFor="sale-discount">Desconto para o cliente (R$)<input id="sale-discount" className="input" type="number" min="0" max={Math.max(0, draftSubtotal - 0.01)} step="0.01" value={discount} onChange={event => setDiscount(event.target.value)} /></label>
          <div className="sale-cart-total"><span>Total com desconto</span><strong>{money(draftTotal)}</strong></div>
        </div>
      </div>}
      <div className="form-grid" style={{ marginTop: 16 }}>
        {draftTotal === 0 && cartItems.length > 0 ? <>
          <p className="sale-gift-note field full">Brinde sem cobrança: o valor não entra no financeiro, mas os produtos serão baixados do estoque.</p>
          <div className="field"><label htmlFor="sale-customer">Cliente</label><select id="sale-customer" className="select" value={customerId} onChange={event => setCustomerId(event.target.value)}><option value="">Venda balcão</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.full_name}</option>)}</select></div>
        </> : <>
          <div className="field"><label htmlFor="sale-payment">Forma de pagamento agora</label><select id="sale-payment" className="select" value={payment} onChange={event => { setPayment(event.target.value); if (event.target.value === 'pay_later') setReceivedAmount('0'); else if (receivedAmount === '0') setReceivedAmount(''); }}>{Object.entries(methods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}<option value="pay_later">Pagar depois (fiado)</option></select></div>
          {payment !== 'pay_later' && <div className="field"><label htmlFor="sale-received-now">Valor recebido agora</label><input id="sale-received-now" className="input" type="number" min="0" max={draftTotal} step="0.01" placeholder={money(draftTotal)} value={receivedAmount} onChange={event => setReceivedAmount(event.target.value)} /><small className="muted">Deixe vazio para receber o total.</small></div>}
          <div className="field"><label htmlFor="sale-customer">Cliente</label><select id="sale-customer" className="select" value={customerId} onChange={event => setCustomerId(event.target.value)}><option value="">Venda balcão</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.full_name}</option>)}</select></div>
          {(payment === 'pay_later' || (receivedAmount !== '' && Number(receivedAmount) < draftTotal)) && <><div className="field"><label htmlFor="sale-customer-name">Nome do cliente{!customerId && <span className="required"> *</span>}</label><input id="sale-customer-name" className="input" value={customerName} onChange={event => setCustomerName(event.target.value)} maxLength={120} required={!customerId} /></div><div className="field"><label htmlFor="sale-due-date">Data para cobrar o restante</label><input id="sale-due-date" className="input" type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} /></div></>}
        </>}
        <div className="field full"><label htmlFor="sale-notes">Observação <span className="muted">(opcional)</span></label><textarea id="sale-notes" className="textarea" rows={3} maxLength={1000} placeholder="Ex.: Brinde por parceria — modelo entregue: iPhone 15 Pro" value={notes} onChange={event => setNotes(event.target.value)} /></div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="actions"><button type="button" className="btn" onClick={() => { setOpen(false); setCartItems([]); setUnitPrice(''); setNotes(''); setReceivedAmount(''); setDiscount('0'); setError(''); }}>Cancelar</button><button className="btn primary" disabled={saving || cartItems.length === 0}>{saving ? 'Salvando…' : `Finalizar venda · ${money(draftTotal)}`}</button></div>
    </form>}

    <div className="dashboard-grid secondary-grid">
      <section className="panel">
        <header className="panel-header"><h3>Recebimentos por dia</h3><span className="panel-total">{money(revenue)}</span></header>
        {loading ? <ChartSkeleton height={220} /> : <BarChart data={dailyRevenue} series={[{ key: 'revenue', label: 'Recebido', color: 'var(--series-1)' }]} formatValue={money} modes={['line', 'bar']} defaultMode="line" emptyLabel="Nenhum recebimento registrado." />}
      </section>
      <section className="panel">
        <header className="panel-header"><h3>Formas de pagamento</h3><div className="view-toggle chart-view-toggle" role="group" aria-label="Tipo de gráfico"><button type="button" className={`btn${methodView === 'bar' ? ' active' : ''}`} aria-pressed={methodView === 'bar'} onClick={() => setMethodView('bar')}>Barras</button><button type="button" className={`btn${methodView === 'pie' ? ' active' : ''}`} aria-pressed={methodView === 'pie'} onClick={() => setMethodView('pie')}>Pizza</button></div></header>
        {!byMethod.length ? <div className="empty">Nenhuma venda registrada.</div> : methodView === 'bar' ? <div className="report-bars" style={{ marginTop: 16 }}>{byMethod.map(([method, value]) => <div className="report-bar-row" key={method}><span className="report-bar-label">{methods[method as keyof typeof methods] || 'Outro'}</span><div className="report-bar-track"><div className="report-bar-fill" style={{ width: `${(value / maxMethod) * 100}%`, background: PAYMENT_METHOD_COLORS[method] || PAYMENT_METHOD_COLORS.other }} /></div><strong className="report-bar-value">{money(value)}</strong></div>)}</div> : <DonutChart data={byMethod.slice(0, 6).map(([method, value]) => ({ key: method, label: methods[method as keyof typeof methods] || 'Outro', value, color: PAYMENT_METHOD_COLORS[method] || PAYMENT_METHOD_COLORS.other }))} formatValue={money} />}
      </section>
    </div>

    <section className="panel" style={{ marginTop: 16 }}><header className="panel-header"><h3>Vendas recentes</h3></header>{rows.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Nº</th><th>Cliente</th><th>Total</th><th>Pagamento</th><th>Observação</th><th>Data da venda</th><th>Pago em</th><th>Ações</th></tr></thead><tbody>{rows.map(row => { const linkedOrder = Array.isArray(row.work_orders) ? row.work_orders[0] : row.work_orders; const customer = row.customer_name || (Array.isArray(row.customers) ? row.customers[0]?.full_name || 'Venda balcão' : row.customers?.full_name || 'Venda balcão'); const received = saleReceived(row); return <tr key={row.id}><td>#{row.number}</td><td>{salePayments(row).some(item => item.paid_at && item.id) ? <button type="button" className="sale-customer-link" onClick={() => startEditingPaymentDates(row)} aria-label={`Editar data de pagamento de ${customer}`}>{customer}</button> : customer}{linkedOrder && <small className="table-secondary">Serviço · Comanda #{linkedOrder.number}</small>}</td><td>{money(row.total)}</td><td>{Number(row.total) === 0 ? 'Brinde' : saleIsPaid(row) ? `${methods[row.payment_method as keyof typeof methods] || 'Recebido'} · recebido` : received > 0 ? `${money(received)} recebido · ${money(Number(row.total) - received)} em aberto` : 'Pendente'}</td><td className="sale-note-cell" title={row.notes || ''}>{row.notes || '—'}</td><td>{new Date(row.created_at).toLocaleDateString('pt-BR')}</td><td>{salePayments(row).filter(item => item.paid_at).map(item => localDayKey(item.paid_at)).filter((day, index, all) => all.indexOf(day) === index).map(dayLabel).join(', ') || '—'}</td><td><div className="sale-row-actions"><button type="button" className="btn" onClick={() => startEditingObservation(row)} aria-label={`${row.notes ? 'Editar' : 'Adicionar'} observação da venda número ${row.number}`}>Observação</button>{Number(row.total) > received && <button type="button" className="btn" onClick={() => { setReceivingSale(row); setReceivingAmount(String(Number(row.total) - received)); setReceivingMethod(row.payment_method || 'pix'); setReceivingError(''); }} aria-label={`Registrar recebimento da venda número ${row.number}`}>Receber saldo</button>}{salePayments(row).some(item => item.paid_at && item.id) && <button type="button" className="btn" onClick={() => startEditingPaymentDates(row)} aria-label={`Editar data de pagamento da venda número ${row.number}`}>Editar pagamento</button>}{!row.work_order_id && <button type="button" className="btn" onClick={() => startEditing(row)} aria-label={`Editar venda número ${row.number}`}>Editar</button>}</div></td></tr>; })}</tbody></table></div> : <div className="empty">Nenhuma venda registrada.</div>}</section>
    <Drawer open={Boolean(editing)} onClose={() => { if (!saving) setEditing(null); }} title={editing ? `Editar venda #${editing.number}` : 'Editar venda'} description="A alteração ajusta o estoque e o lançamento financeiro junto com a venda.">
      {editing && <form className="sale-edit-form" onSubmit={submit}>
        <div className="form-grid">
          <div className="field full"><label htmlFor="edit-sale-product">Produto <span className="required">*</span></label><select id="edit-sale-product" className="select" value={productId} onChange={event => setProductId(event.target.value)} required><option value="">Selecione um produto</option>{(() => { const item = saleItem(editing); return item && !products.some(product => product.id === item.product_id) ? <option value={item.product_id}>{saleProduct(item)?.name || 'Produto atual'}{saleProduct(item)?.variant_label ? ` · ${saleProduct(item)?.variant_label}` : ''} · item desta venda</option> : null; })()}{products.map(product => <option key={product.id} value={product.id}>{product.name}{product.variant_label ? ` · ${product.variant_label}` : ''} · {money(product.sale_price)} · {product.quantity} disponíveis</option>)}</select></div>
          <div className="field"><label htmlFor="edit-sale-payment">Forma de pagamento recebido</label><select id="edit-sale-payment" className="select" value={payment} onChange={event => setPayment(event.target.value)}>{Object.entries(methods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></div>
          <div className="field"><label htmlFor="edit-sale-received">Valor já recebido</label><input id="edit-sale-received" className="input" type="number" min="0" step="0.01" value={receivedAmount} onChange={event => setReceivedAmount(event.target.value)} /></div>
          <div className="field"><label htmlFor="edit-sale-quantity">Quantidade <span className="required">*</span></label><input id="edit-sale-quantity" className="input" type="number" min="1" value={quantity} onChange={event => setQuantity(event.target.value)} required /></div>
          <div className="field"><label htmlFor="edit-sale-date">Data da venda <span className="required">*</span></label><input id="edit-sale-date" className="input" type="date" value={saleDate} onChange={event => setSaleDate(event.target.value)} required /></div>
          <div className="field"><label htmlFor="edit-sale-customer">Cliente</label><select id="edit-sale-customer" className="select" value={customerId} onChange={event => setCustomerId(event.target.value)}><option value="">Venda balcão</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.full_name}</option>)}</select></div>
          {(Number(receivedAmount || 0) < Number(editing.total) || !saleReceived(editing)) && <><div className="field"><label htmlFor="edit-sale-customer-name">Nome do cliente{!customerId && <span className="required"> *</span>}</label><input id="edit-sale-customer-name" className="input" value={customerName} onChange={event => setCustomerName(event.target.value)} maxLength={120} required={!customerId && Number(receivedAmount || 0) < Number(editing.total)} /></div><div className="field"><label htmlFor="edit-sale-due-date">Data para cobrar o restante</label><input id="edit-sale-due-date" className="input" type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} /></div></>}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        <p className="muted sale-edit-note">A alteração da data atualiza também o gráfico diário. Ao trocar o produto, vale o preço de venda atual.</p>
        <div className="actions"><button type="button" className="btn" onClick={() => setEditing(null)} disabled={saving}>Cancelar</button><button className="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar alterações'}</button></div>
      </form>}
    </Drawer>
    <Drawer open={Boolean(paymentDatesSale)} onClose={() => { if (!savingPaymentDates) setPaymentDatesSale(null); }} title={paymentDatesSale ? `Pagamentos da venda #${paymentDatesSale.number}` : 'Pagamentos'} description={paymentDatesSale ? `Edite os valores e as datas recebidos. O saldo em aberto será recalculado sobre o total de ${money(Number(paymentDatesSale.total))}.` : ''}>
      {paymentDatesSale && <form className="sale-edit-form" onSubmit={savePaymentDates}>
        {salePayments(paymentDatesSale).filter(item => item.paid_at && item.id).map(item => <div className="form-grid" key={item.id}><div className="field"><label htmlFor={`payment-amount-${item.id}`}>Valor recebido</label><input id={`payment-amount-${item.id}`} className="input" type="number" min="0.01" step="0.01" value={paymentAmounts[item.id!] || ''} onChange={event => setPaymentAmounts(previous => ({ ...previous, [item.id!]: event.target.value }))} required /></div><div className="field"><label htmlFor={`payment-date-${item.id}`}>Data do recebimento</label><input id={`payment-date-${item.id}`} className="input" type="date" value={paymentDates[item.id!] || ''} onChange={event => setPaymentDates(previous => ({ ...previous, [item.id!]: event.target.value }))} required /></div></div>)}
        {paymentDateError && <div className="error" role="alert">{paymentDateError}</div>}
        <div className="actions"><button type="button" className="btn" onClick={() => setPaymentDatesSale(null)} disabled={savingPaymentDates}>Cancelar</button><button className="btn primary" disabled={savingPaymentDates}>{savingPaymentDates ? 'Salvando…' : 'Salvar pagamentos'}</button></div>
      </form>}
    </Drawer>
    <Drawer open={Boolean(receivingSale)} onClose={() => { if (!savingReceipt) setReceivingSale(null); }} title={receivingSale ? `Receber venda #${receivingSale.number}` : 'Receber venda'} description={receivingSale ? `Saldo pendente: ${money(Number(receivingSale.total) - saleReceived(receivingSale))}. Você pode receber tudo ou apenas uma parte agora.` : ''}>
      {receivingSale && <form className="sale-edit-form" onSubmit={saveReceipt}><div className="form-grid"><div className="field"><label htmlFor="receipt-amount">Valor recebido agora</label><input id="receipt-amount" className="input" type="number" min="0.01" max={Number(receivingSale.total) - saleReceived(receivingSale)} step="0.01" value={receivingAmount} onChange={event => setReceivingAmount(event.target.value)} required /></div><div className="field"><label htmlFor="receipt-method">Forma de pagamento</label><select id="receipt-method" className="select" value={receivingMethod} onChange={event => setReceivingMethod(event.target.value)}>{Object.entries(methods).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></div></div>{receivingError && <div className="error" role="alert">{receivingError}</div>}<div className="actions"><button type="button" className="btn" onClick={() => setReceivingSale(null)} disabled={savingReceipt}>Cancelar</button><button className="btn primary" disabled={savingReceipt}>{savingReceipt ? 'Salvando…' : 'Registrar recebimento'}</button></div></form>}
    </Drawer>
    <Drawer open={Boolean(observingSale)} onClose={() => { if (!savingObservation) setObservingSale(null); }} title={observingSale ? `Observação da venda #${observingSale.number}` : 'Observação da venda'} description="Inclua detalhes como o motivo do brinde ou o modelo entregue. Essa alteração não muda o valor nem o estoque.">
      {observingSale && <form className="sale-edit-form" onSubmit={saveObservation}>
        <div className="form-grid"><div className="field full"><label htmlFor="edit-sale-notes">Observação <span className="muted">(opcional)</span></label><textarea id="edit-sale-notes" className="textarea" rows={5} maxLength={1000} placeholder="Ex.: Brinde por parceria — modelo entregue: iPhone 15 Pro" value={observationText} onChange={event => setObservationText(event.target.value)} /></div></div>
        {observationError && <div className="error" role="alert">{observationError}</div>}
        <div className="actions"><button type="button" className="btn" onClick={() => setObservingSale(null)} disabled={savingObservation}>Cancelar</button><button className="btn primary" disabled={savingObservation}>{savingObservation ? 'Salvando…' : 'Salvar observação'}</button></div>
      </form>}
    </Drawer>
  </section>;
}
