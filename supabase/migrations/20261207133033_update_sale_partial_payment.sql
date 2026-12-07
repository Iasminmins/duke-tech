create or replace function public.update_sale_partial(
  p_sale_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_customer_id uuid,
  p_payment_method public.payment_method,
  p_customer_name text,
  p_due_date date,
  p_sale_date date,
  p_received_amount numeric
)
returns table (
  id uuid,
  number bigint,
  total numeric,
  payment_method public.payment_method,
  created_at timestamptz,
  customer_id uuid,
  customer_name text,
  product_id uuid,
  quantity integer,
  unit_price numeric,
  due_date date
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_updated record;
  v_pending numeric(12,2);
begin
  if p_received_amount is null or p_received_amount < 0 then
    raise exception 'Informe um valor recebido válido.' using errcode = '22023';
  end if;
  select * into v_updated from public.update_sale(
    p_sale_id, p_product_id, p_quantity, null, null,
    coalesce(nullif(btrim(p_customer_name), ''), 'Venda balcão'), p_due_date, p_sale_date
  );
  if p_received_amount > v_updated.total then
    raise exception 'O valor recebido não pode superar o total da venda.' using errcode = '22023';
  end if;
  v_pending := v_updated.total - p_received_amount;

  update public.sales as sale
  set customer_id = p_customer_id,
      customer_name = nullif(btrim(p_customer_name), ''),
      payment_method = case when p_received_amount > 0 then p_payment_method else null end
  where sale.id = p_sale_id;

  if p_received_amount > 0 then
    update public.payments as payment
    set amount = p_received_amount,
        payment_method = p_payment_method,
        paid_at = now(),
        due_date = null
    where payment.sale_id = p_sale_id and payment.paid_at is null;
  end if;
  if v_pending > 0 and p_received_amount > 0 then
    insert into public.payments (sale_id, amount, payment_method, due_date, paid_at, created_by)
    values (p_sale_id, v_pending, coalesce(p_payment_method, 'other'::public.payment_method), p_due_date, null, auth.uid());
  end if;

  return query
  select sale.id, sale.number, sale.total, sale.payment_method, sale.created_at,
         sale.customer_id, sale.customer_name, item.product_id, item.quantity,
         item.unit_price, pending.due_date
  from public.sales as sale
  join public.sale_items as item on item.sale_id = sale.id
  left join lateral (
    select payment.due_date from public.payments as payment
    where payment.sale_id = sale.id and payment.paid_at is null
    order by payment.due_date nulls first, payment.id limit 1
  ) as pending on true
  where sale.id = p_sale_id;
end;
$$;

revoke all on function public.update_sale_partial(uuid, uuid, integer, uuid, public.payment_method, text, date, date, numeric) from public, anon;
grant execute on function public.update_sale_partial(uuid, uuid, integer, uuid, public.payment_method, text, date, date, numeric) to authenticated;
