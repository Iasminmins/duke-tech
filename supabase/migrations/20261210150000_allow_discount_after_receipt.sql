create or replace function public.update_sale_with_discounts(
  p_sale_id uuid,
  p_items jsonb,
  p_discount numeric,
  p_is_fiado boolean,
  p_payment_method public.payment_method,
  p_customer_id uuid,
  p_customer_name text,
  p_due_date date,
  p_sale_date date
)
returns table (id uuid, number bigint, subtotal numeric, discount numeric, total numeric, payment_method public.payment_method, created_at timestamptz, customer_id uuid, customer_name text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_item record;
  v_old record;
  v_product public.products%rowtype;
  v_subtotal numeric(12,2) := 0;
  v_item_discount numeric(12,2) := 0;
  v_discount numeric(12,2);
  v_total numeric(12,2);
  v_paid numeric(12,2) := 0;
  v_pending numeric(12,2);
  v_old_quantity integer;
  v_new_quantity integer;
  v_delta integer;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode editar vendas.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Adicione ao menos um produto à venda.' using errcode = '22023';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'Informe um desconto válido.' using errcode = '22023';
  end if;
  v_discount := round(p_discount, 2);

  select sale.* into v_sale from public.sales as sale
  where sale.id = p_sale_id and sale.cancelled_at is null for update;
  if not found then raise exception 'Venda não encontrada ou cancelada.' using errcode = 'P0002'; end if;
  if v_sale.work_order_id is not null then
    raise exception 'Edite esta venda pelo resumo financeiro da comanda.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric, discount numeric)
    where item.product_id is null or item.quantity is null or item.quantity < 1
       or item.unit_price is null or item.unit_price < 0
       or coalesce(item.discount, 0) < 0 or coalesce(item.discount, 0) > item.unit_price
  ) or (select count(*) from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric, discount numeric))
       <> (select count(distinct item.product_id) from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric, discount numeric)) then
    raise exception 'Confira os produtos, quantidades, preços e descontos.' using errcode = '22023';
  end if;

  perform product.id
  from public.products as product
  where product.id in (
    select old_item.product_id from public.sale_items as old_item where old_item.sale_id = p_sale_id
    union
    select requested.product_id from jsonb_to_recordset(p_items) as requested(product_id uuid, quantity integer, unit_price numeric, discount numeric)
  )
  order by product.id for update;

  select coalesce(sum(payment.amount), 0)::numeric(12,2) into v_paid
  from public.payments as payment where payment.sale_id = p_sale_id and payment.paid_at is not null;

  for v_item in
    select item.product_id, item.quantity, item.unit_price, coalesce(item.discount, 0)::numeric(12,2) as discount
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2), discount numeric(12,2))
    order by item.product_id
  loop
    select product.* into v_product from public.products as product
    where product.id = v_item.product_id and product.active = true and product.archived_at is null;
    if not found and exists (select 1 from public.sale_items as old_item where old_item.sale_id = p_sale_id and old_item.product_id = v_item.product_id) then
      select product.* into v_product from public.products as product where product.id = v_item.product_id;
    end if;
    if v_product.id is null then raise exception 'Produto indisponível.' using errcode = 'P0002'; end if;
    v_subtotal := v_subtotal + round(v_item.quantity * v_item.unit_price, 2);
    v_item_discount := v_item_discount + round(v_item.quantity * v_item.discount, 2);
  end loop;

  if v_discount + v_item_discount >= v_subtotal and v_subtotal > 0 then
    raise exception 'Os descontos devem ser menores que o subtotal da venda.' using errcode = '22023';
  end if;
  v_total := round(v_subtotal - v_item_discount - v_discount, 2);
  v_pending := v_total - v_paid;
  if v_pending > 0 and not p_is_fiado then
    raise exception 'Para deixar saldo pendente, marque a venda como fiado.' using errcode = '22023';
  end if;
  if v_pending > 0 and p_customer_id is null and nullif(btrim(p_customer_name), '') is null then
    raise exception 'Informe o cliente para identificar a venda fiada.' using errcode = '22023';
  end if;

  for v_old in
    select product.id,
      coalesce((select sum(item.quantity)::integer from public.sale_items as item where item.sale_id = p_sale_id and item.product_id = product.id), 0) as old_quantity,
      coalesce((select sum(requested.quantity)::integer from jsonb_to_recordset(p_items) as requested(product_id uuid, quantity integer, unit_price numeric, discount numeric) where requested.product_id = product.id), 0) as new_quantity
    from public.products as product
    where product.id in (select item.product_id from public.sale_items as item where item.sale_id = p_sale_id union select requested.product_id from jsonb_to_recordset(p_items) as requested(product_id uuid, quantity integer, unit_price numeric, discount numeric))
    order by product.id
  loop
    v_delta := v_old.old_quantity - v_old.new_quantity;
    if v_delta < 0 and (select product.quantity from public.products as product where product.id = v_old.id) < -v_delta then
      raise exception 'Estoque insuficiente.' using errcode = '22023';
    end if;
    if v_delta <> 0 then
      update public.products set quantity = quantity + v_delta where products.id = v_old.id;
      insert into public.stock_movements (product_id, movement_type, quantity, reason, created_by)
      values (v_old.id, case when v_delta > 0 then 'entry'::public.stock_movement_type else 'exit'::public.stock_movement_type end,
              abs(v_delta), 'Ajuste da venda #' || v_sale.number::text, auth.uid());
    end if;
  end loop;

  delete from public.sale_items as item where item.sale_id = p_sale_id;
  for v_item in
    select item.product_id, item.quantity, item.unit_price, coalesce(item.discount, 0)::numeric(12,2) as discount
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2), discount numeric(12,2))
  loop
    insert into public.sale_items (sale_id, product_id, quantity, unit_price, discount)
    values (p_sale_id, v_item.product_id, v_item.quantity, v_item.unit_price, v_item.discount);
  end loop;

  update public.sales as sale
  set subtotal = v_subtotal - v_item_discount,
      discount = v_discount,
      total = v_total,
      customer_id = case when v_pending > 0 then null else p_customer_id end,
      customer_name = case when v_pending > 0 then nullif(btrim(p_customer_name), '') else null end,
      payment_method = case when v_paid > 0 then coalesce(p_payment_method, sale.payment_method) else null end,
      created_at = case when p_sale_date is null then sale.created_at else (p_sale_date::timestamp at time zone 'America/Sao_Paulo') end
  where sale.id = p_sale_id;

  delete from public.payments as payment where payment.sale_id = p_sale_id and payment.paid_at is null;
  if v_pending > 0 then
    insert into public.payments (sale_id, amount, payment_method, due_date, paid_at, created_by)
    values (p_sale_id, v_pending, coalesce(p_payment_method, 'other'::public.payment_method), p_due_date, null, auth.uid());
  end if;

  return query select sale.id, sale.number, sale.subtotal, sale.discount, sale.total, sale.payment_method,
    sale.created_at, sale.customer_id, sale.customer_name
  from public.sales as sale where sale.id = p_sale_id;
end;
$$;

revoke all on function public.update_sale_with_discounts(uuid, jsonb, numeric, boolean, public.payment_method, uuid, text, date, date) from public, anon;
grant execute on function public.update_sale_with_discounts(uuid, jsonb, numeric, boolean, public.payment_method, uuid, text, date, date) to authenticated;
