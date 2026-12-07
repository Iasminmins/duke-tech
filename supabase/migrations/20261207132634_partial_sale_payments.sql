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
  v_pending_amount numeric(12,2);
begin
  if p_received_amount is null or p_received_amount < 0 then
    raise exception 'Informe um valor recebido válido.' using errcode = '22023';
  end if;
  -- The existing transactional routine handles stock validation and sale creation.
  select * into v_sale from public.create_sale_with_items_and_notes(
    p_items, p_customer_id, null, coalesce(nullif(btrim(p_customer_name), ''), 'Venda balcão'), p_due_date, p_notes
  );
  if p_received_amount > v_sale.total then
    raise exception 'O valor recebido não pode superar o total da venda.' using errcode = '22023';
  end if;
  v_pending_amount := v_sale.total - p_received_amount;
  update public.sales as sale
  set customer_id = p_customer_id,
      customer_name = nullif(btrim(p_customer_name), ''),
      payment_method = case when p_received_amount > 0 then p_payment_method else null end
  where sale.id = v_sale.id;

  if v_sale.total > 0 then
    if p_received_amount > 0 then
      update public.payments as payment
      set amount = p_received_amount, paid_at = now(), due_date = null,
          payment_method = p_payment_method
      where payment.sale_id = v_sale.id and payment.paid_at is null;
    end if;
    if v_pending_amount > 0 and p_received_amount > 0 then
      insert into public.payments (sale_id, amount, payment_method, due_date, paid_at, created_by)
      values (v_sale.id, v_pending_amount, coalesce(p_payment_method, 'other'::public.payment_method), p_due_date, null, auth.uid());
    end if;
  end if;
  return query select v_sale.id, v_sale.number, v_sale.total,
    case when p_received_amount > 0 then p_payment_method else null end,
    v_sale.created_at, p_customer_id, nullif(btrim(p_customer_name), '');
end;
$$;

create or replace function public.receive_sale_payment(
  p_sale_id uuid,
  p_amount numeric,
  p_payment_method public.payment_method
)
returns table (id uuid, amount numeric, due_date date, paid_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_pending public.payments%rowtype;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode registrar recebimentos.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Informe um valor recebido maior que zero.' using errcode = '22023';
  end if;
  select sale.* into v_sale from public.sales as sale
  where sale.id = p_sale_id and sale.cancelled_at is null for update;
  if not found then raise exception 'Venda não encontrada ou cancelada.' using errcode = 'P0002'; end if;
  select payment.* into v_pending from public.payments as payment
  where payment.sale_id = p_sale_id and payment.paid_at is null
  order by payment.due_date nulls first, payment.id limit 1 for update;
  if not found or p_amount > v_pending.amount then
    raise exception 'O recebimento não pode superar o saldo pendente.' using errcode = '22023';
  end if;
  if p_amount = v_pending.amount then
    update public.payments as payment set paid_at = now(), payment_method = p_payment_method
    where payment.id = v_pending.id returning payment.id, payment.amount, payment.due_date, payment.paid_at
    into id, amount, due_date, paid_at;
  else
    update public.payments as payment set amount = payment.amount - p_amount
    where payment.id = v_pending.id;
    insert into public.payments (sale_id, amount, payment_method, paid_at, created_by)
    values (p_sale_id, p_amount, p_payment_method, now(), auth.uid())
    returning payments.id, payments.amount, payments.due_date, payments.paid_at
    into id, amount, due_date, paid_at;
  end if;
  update public.sales as sale set payment_method = coalesce(sale.payment_method, p_payment_method)
  where sale.id = p_sale_id;
  return next;
end;
$$;

revoke all on function public.create_sale_with_items_and_notes_partial(jsonb, uuid, public.payment_method, text, date, text, numeric) from public, anon;
grant execute on function public.create_sale_with_items_and_notes_partial(jsonb, uuid, public.payment_method, text, date, text, numeric) to authenticated;
revoke all on function public.receive_sale_payment(uuid, numeric, public.payment_method) from public, anon;
grant execute on function public.receive_sale_payment(uuid, numeric, public.payment_method) to authenticated;
