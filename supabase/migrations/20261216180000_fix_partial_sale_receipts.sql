-- Registra somente o valor efetivamente recebido em vendas parciais.
create or replace function public.create_sale_with_items_and_notes_partial(
  p_items jsonb,
  p_customer_id uuid,
  p_payment_method public.payment_method,
  p_customer_name text,
  p_due_date date,
  p_notes text,
  p_received_amount numeric
)
returns table (id uuid, number bigint, total numeric, payment_method public.payment_method, created_at timestamptz, customer_id uuid, customer_name text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale record;
  v_pending numeric(12,2);
begin
  if p_received_amount is null or p_received_amount < 0 then
    raise exception 'Informe um valor recebido válido.' using errcode = '22023';
  end if;
  select * into v_sale from public.create_sale_with_items_and_notes(
    p_items, p_customer_id, null, coalesce(nullif(btrim(p_customer_name), ''), 'Venda balcão'), p_due_date, p_notes
  );
  if p_received_amount > v_sale.total then
    raise exception 'O valor recebido não pode superar o total da venda.' using errcode = '22023';
  end if;
  v_pending := v_sale.total - p_received_amount;
  update public.sales as sale set customer_id = p_customer_id,
    customer_name = nullif(btrim(p_customer_name), ''),
    payment_method = case when p_received_amount > 0 then coalesce(p_payment_method, 'other'::public.payment_method) else null end
  where sale.id = v_sale.id;
  if v_sale.total > 0 and p_received_amount > 0 then
    update public.payments as payment set amount = p_received_amount, paid_at = now(), due_date = null,
      payment_method = coalesce(p_payment_method, 'other'::public.payment_method)
    where payment.sale_id = v_sale.id and payment.paid_at is null;
    if v_pending > 0 then
      insert into public.payments (sale_id, amount, payment_method, due_date, paid_at, created_by)
      values (v_sale.id, v_pending, coalesce(p_payment_method, 'other'::public.payment_method), p_due_date, null, auth.uid());
    end if;
  end if;
  return query select v_sale.id, v_sale.number, v_sale.total,
    case when p_received_amount > 0 then coalesce(p_payment_method, 'other'::public.payment_method) else null end,
    v_sale.created_at, p_customer_id, nullif(btrim(p_customer_name), '');
end;
$$;

-- Guarda os valores anteriores das correções identificadas pela assinatura da rotina antiga.
create table public.sale_receipt_corrections (
  payment_id uuid primary key,
  sale_id uuid not null,
  previous_amount numeric(12,2) not null,
  corrected_amount numeric(12,2) not null,
  corrected_at timestamptz not null default now()
);
alter table public.sale_receipt_corrections enable row level security;
revoke all on public.sale_receipt_corrections from public, anon, authenticated;
grant select on public.sale_receipt_corrections to authenticated;
create policy sale_receipt_corrections_admin_read on public.sale_receipt_corrections
  for select to authenticated using (public.current_user_role() = 'admin');

-- A rotina antiga criava um recebimento do subtotal bruto e um saldo pendente.
-- Corrige somente vendas com exatamente esses dois lançamentos, criados na mesma transação.
with candidates as (
  select sale.id as sale_id, paid.id as payment_id, paid.amount as previous_amount,
         (sale.total - pending.amount)::numeric(12,2) as corrected_amount
  from public.sales as sale
  join public.payments as paid on paid.sale_id = sale.id and paid.paid_at = sale.created_at
  join public.payments as pending on pending.sale_id = sale.id and pending.paid_at is null
  where sale.cancelled_at is null and sale.work_order_id is null
    and paid.created_by is not distinct from sale.created_by
    and pending.created_by is not distinct from sale.created_by
    and pending.amount > 0 and pending.amount < sale.total
    and paid.amount >= sale.total and paid.amount > sale.total - pending.amount
    and paid.amount = (select sum(item.quantity * item.unit_price) from public.sale_items as item where item.sale_id = sale.id)
    and (select count(*) from public.payments as payment where payment.sale_id = sale.id) = 2
), recorded as (
  insert into public.sale_receipt_corrections (payment_id, sale_id, previous_amount, corrected_amount)
  select payment_id, sale_id, previous_amount, corrected_amount from candidates
  returning payment_id, corrected_amount
)
update public.payments as payment set amount = recorded.corrected_amount
from recorded where payment.id = recorded.payment_id;

