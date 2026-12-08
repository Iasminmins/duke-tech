create or replace function public.create_sale_with_discount(
  p_items jsonb,
  p_customer_id uuid,
  p_payment_method public.payment_method,
  p_customer_name text,
  p_due_date date,
  p_notes text,
  p_received_amount numeric,
  p_discount numeric
)
returns table (
  id uuid,
  number bigint,
  total numeric,
  payment_method public.payment_method,
  created_at timestamptz,
  customer_id uuid,
  customer_name text,
  discount numeric
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale record;
  v_total numeric(12,2);
  v_pending numeric(12,2);
  v_discount numeric(12,2);
begin
  if p_discount is null or p_discount < 0 then
    raise exception 'Informe um desconto válido.' using errcode = '22023';
  end if;
  v_discount := round(p_discount, 2);

  select * into v_sale
  from public.create_sale_with_items_and_notes_partial(
    p_items, p_customer_id, p_payment_method, p_customer_name,
    p_due_date, p_notes, p_received_amount
  );

  v_total := round(v_sale.total - v_discount, 2);
  if v_discount >= v_sale.total and v_sale.total > 0 then
    raise exception 'O desconto deve ser menor que o subtotal da venda.' using errcode = '22023';
  end if;
  if p_received_amount > v_total then
    raise exception 'O valor recebido não pode superar o total após o desconto.' using errcode = '22023';
  end if;
  v_pending := v_total - p_received_amount;

  update public.sales as sale
  set discount = v_discount,
      total = v_total
  where sale.id = v_sale.id;

  if v_pending <= 0 then
    delete from public.payments as payment
    where payment.sale_id = v_sale.id and payment.paid_at is null;
  else
    update public.payments as payment
    set amount = v_pending
    where payment.sale_id = v_sale.id and payment.paid_at is null;
  end if;

  return query select v_sale.id, v_sale.number, v_total,
    v_sale.payment_method, v_sale.created_at, v_sale.customer_id,
    v_sale.customer_name, v_discount;
end;
$$;

revoke all on function public.create_sale_with_discount(jsonb, uuid, public.payment_method, text, date, text, numeric, numeric) from public, anon;
grant execute on function public.create_sale_with_discount(jsonb, uuid, public.payment_method, text, date, text, numeric, numeric) to authenticated;
