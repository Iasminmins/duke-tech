alter table public.sales
  add column work_order_id uuid references public.work_orders(id),
  add constraint sales_work_order_id_unique unique (work_order_id);

create or replace function public.record_work_order_sale(
  p_work_order_id uuid,
  p_charge_amount numeric,
  p_received_amount numeric,
  p_payment_method public.payment_method default 'other',
  p_due_date date default null
)
returns table (sale_id uuid, sale_number bigint, charged numeric, received numeric, outstanding numeric)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.work_orders%rowtype;
  v_sale public.sales%rowtype;
  v_outstanding numeric(12,2);
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode registrar cobranças.' using errcode = '42501';
  end if;
  if p_charge_amount is null or p_charge_amount < 0
     or p_received_amount is null or p_received_amount < 0
     or p_received_amount > p_charge_amount then
    raise exception 'Confira os valores cobrados e recebidos.' using errcode = '22023';
  end if;

  select * into v_order from public.work_orders
  where id = p_work_order_id and archived_at is null for update;
  if not found then raise exception 'Comanda não encontrada.' using errcode = 'P0002'; end if;

  update public.work_orders set quote = p_charge_amount + discount
  where id = p_work_order_id;

  insert into public.sales (work_order_id, customer_id, subtotal, total, payment_method, created_by, notes)
  values (p_work_order_id, v_order.customer_id, p_charge_amount, p_charge_amount, p_payment_method, auth.uid(), 'Serviço da comanda #' || v_order.number::text)
  on conflict (work_order_id) do update set
    customer_id = excluded.customer_id,
    subtotal = excluded.subtotal,
    total = excluded.total,
    payment_method = excluded.payment_method,
    notes = excluded.notes
  returning * into v_sale;

  delete from public.payments where sale_id = v_sale.id;
  v_outstanding := p_charge_amount - p_received_amount;
  if p_received_amount > 0 then
    insert into public.payments (sale_id, work_order_id, amount, payment_method, paid_at, created_by)
    values (v_sale.id, p_work_order_id, p_received_amount, p_payment_method, now(), auth.uid());
  end if;
  if v_outstanding > 0 then
    insert into public.payments (sale_id, work_order_id, amount, payment_method, due_date, paid_at, created_by)
    values (v_sale.id, p_work_order_id, v_outstanding, p_payment_method, p_due_date, null, auth.uid());
  end if;

  return query select v_sale.id, v_sale.number, p_charge_amount, p_received_amount, v_outstanding;
end;
$$;

revoke all on function public.record_work_order_sale(uuid, numeric, numeric, public.payment_method, date) from public, anon;
grant execute on function public.record_work_order_sale(uuid, numeric, numeric, public.payment_method, date) to authenticated;
