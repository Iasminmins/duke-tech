alter table public.sale_items
  add column discount numeric(12,2) not null default 0 check (discount >= 0 and discount <= unit_price);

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
    p_items, p_customer_id, p_payment_method, p_customer_name, p_due_date, p_notes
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

create or replace function public.create_sale_with_discount(
  p_items jsonb,
  p_customer_id uuid,
  p_payment_method public.payment_method,
  p_customer_name text,
  p_due_date date,
  p_notes text,
  p_received_amount numeric,
  p_discount numeric,
  p_is_fiado boolean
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
  v_product_discount numeric(12,2);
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

  update public.sale_items as item
  set discount = requested.discount
  from jsonb_to_recordset(p_items) as requested(product_id uuid, discount numeric(12,2))
  where item.sale_id = v_sale.id and item.product_id = requested.product_id;

  select coalesce(sum(item.quantity * item.discount), 0)::numeric(12,2)
  into v_product_discount
  from public.sale_items as item where item.sale_id = v_sale.id;

  if v_product_discount + v_discount >= v_sale.total and v_sale.total > 0 then
    raise exception 'Os descontos devem ser menores que o subtotal da venda.' using errcode = '22023';
  end if;
  v_total := round(v_sale.total - v_product_discount - v_discount, 2);
  if p_received_amount > v_total then
    raise exception 'O total com desconto não pode ficar abaixo do valor já recebido.' using errcode = '22023';
  end if;
  if not coalesce(p_is_fiado, false) and p_received_amount <> v_total then
    raise exception 'Para deixar saldo pendente, selecione Pagar depois (fiado).' using errcode = '22023';
  end if;
  v_pending := v_total - p_received_amount;

  update public.sales as sale
  set subtotal = v_sale.total - v_product_discount,
      discount = v_discount,
      total = v_total
  where sale.id = v_sale.id;

  if v_total = 0 and p_received_amount = 0 then
    delete from public.payments as payment where payment.sale_id = v_sale.id;
    update public.sales as sale set payment_method = null where sale.id = v_sale.id;
  elsif v_pending <= 0 then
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

revoke all on function public.create_sale_with_discount(jsonb, uuid, public.payment_method, text, date, text, numeric, numeric, boolean) from public, anon;
grant execute on function public.create_sale_with_discount(jsonb, uuid, public.payment_method, text, date, text, numeric, numeric, boolean) to authenticated;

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
  if v_paid > v_total then
    raise exception 'O novo total não pode ficar abaixo dos valores já recebidos.' using errcode = '22023';
  end if;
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

create or replace function public.record_work_order_sale(
  p_work_order_id uuid,
  p_charge_amount numeric,
  p_received_amount numeric,
  p_payment_method public.payment_method,
  p_due_date date,
  p_parts_cost numeric,
  p_parts_charge numeric,
  p_discount numeric,
  p_is_fiado boolean
)
returns table (sale_id uuid, sale_number bigint, charged numeric, received numeric, outstanding numeric)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.work_orders%rowtype;
  v_sale public.sales%rowtype;
  v_received numeric(12,2) := 0;
  v_outstanding numeric(12,2);
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode registrar cobranças.' using errcode = '42501';
  end if;
  if p_charge_amount is null or p_charge_amount < 0
     or p_received_amount is null or p_received_amount < 0 or p_received_amount > p_charge_amount
     or p_parts_cost is null or p_parts_cost < 0
     or p_parts_charge is null or p_parts_charge < 0
     or p_discount is null or p_discount < 0 then
    raise exception 'Confira os valores cobrados, recebidos, das peças e do desconto.' using errcode = '22023';
  end if;
  if not coalesce(p_is_fiado, false) and p_received_amount <> p_charge_amount then
    raise exception 'Para deixar saldo pendente, marque a venda como fiado.' using errcode = '22023';
  end if;
  select * into v_order from public.work_orders
  where id = p_work_order_id and archived_at is null for update;
  if not found then raise exception 'Comanda não encontrada.' using errcode = 'P0002'; end if;
  select sale.* into v_sale from public.sales as sale where sale.work_order_id = p_work_order_id and sale.cancelled_at is null for update;
  if found then
    update public.payments as payment set sale_id = v_sale.id
    where payment.work_order_id = p_work_order_id and payment.sale_id is null;
    select coalesce(sum(payment.amount), 0)::numeric(12,2) into v_received
    from public.payments as payment where payment.sale_id = v_sale.id and payment.paid_at is not null;
    if v_received <> p_received_amount then
      raise exception 'Os recebimentos registrados não podem ser alterados ao editar a cobrança.' using errcode = '22023';
    end if;
  else
    select coalesce(sum(payment.amount), 0)::numeric(12,2) into v_received
    from public.payments as payment where payment.work_order_id = p_work_order_id and payment.sale_id is null and payment.paid_at is not null;
    if v_received <> p_received_amount then
      raise exception 'Os recebimentos registrados não podem ser alterados ao editar a cobrança.' using errcode = '22023';
    end if;
  end if;
  update public.work_orders
  set quote = p_charge_amount + p_discount,
      discount = p_discount,
      parts_cost = p_parts_cost,
      parts_charge = p_parts_charge
  where id = p_work_order_id;

  insert into public.sales (work_order_id, customer_id, subtotal, discount, total, payment_method, created_by, notes)
  values (p_work_order_id, v_order.customer_id, p_charge_amount + p_discount, p_discount, p_charge_amount, p_payment_method, auth.uid(), 'Serviço da comanda #' || v_order.number::text)
  on conflict (work_order_id) do update set
    customer_id = excluded.customer_id,
    subtotal = excluded.subtotal,
    discount = excluded.discount,
    total = excluded.total,
    payment_method = excluded.payment_method,
    notes = excluded.notes
  returning * into v_sale;

  update public.payments as payment set sale_id = v_sale.id
  where payment.work_order_id = p_work_order_id and payment.sale_id is null;

  if v_received > 0 and not exists (select 1 from public.payments as payment where payment.sale_id = v_sale.id and payment.paid_at is not null) then
    insert into public.payments (sale_id, work_order_id, amount, payment_method, paid_at, created_by)
    values (v_sale.id, p_work_order_id, v_received, p_payment_method, now(), auth.uid());
  end if;
  v_outstanding := p_charge_amount - v_received;
  delete from public.payments as payment where payment.sale_id = v_sale.id and payment.paid_at is null;
  if v_outstanding > 0 then
    insert into public.payments (sale_id, work_order_id, amount, payment_method, due_date, paid_at, created_by)
    values (v_sale.id, p_work_order_id, v_outstanding, p_payment_method, p_due_date, null, auth.uid());
  end if;
  return query select v_sale.id, v_sale.number, p_charge_amount, v_received, v_outstanding;
end;
$$;

revoke all on function public.record_work_order_sale(uuid, numeric, numeric, public.payment_method, date, numeric, numeric, numeric, boolean) from public, anon;
grant execute on function public.record_work_order_sale(uuid, numeric, numeric, public.payment_method, date, numeric, numeric, numeric, boolean) to authenticated;
