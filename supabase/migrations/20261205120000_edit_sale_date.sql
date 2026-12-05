create or replace function public.update_sale(
  p_sale_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_customer_id uuid default null,
  p_payment_method public.payment_method default null,
  p_customer_name text default null,
  p_due_date date default null,
  p_sale_date date default null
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
  v_sale public.sales%rowtype;
  v_item public.sale_items%rowtype;
  v_payment public.payments%rowtype;
  v_old_product public.products%rowtype;
  v_new_product public.products%rowtype;
  v_item_count integer;
  v_payment_count integer;
  v_unit_price numeric(12,2);
  v_subtotal numeric(12,2);
  v_total numeric(12,2);
  v_pay_later boolean := p_payment_method is null;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode editar vendas.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity < 1 then
    raise exception 'Informe uma quantidade válida.' using errcode = '22023';
  end if;
  if v_pay_later and nullif(btrim(p_customer_name), '') is null then
    raise exception 'Informe o nome do cliente para registrar a venda a prazo.' using errcode = '22023';
  end if;

  select sale.* into v_sale
  from public.sales as sale
  where sale.id = p_sale_id and sale.cancelled_at is null
  for update;
  if not found then
    raise exception 'Venda não encontrada ou cancelada.' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_item_count
  from public.sale_items as item where item.sale_id = p_sale_id;
  if v_item_count <> 1 then
    raise exception 'Esta venda não pode ser editada porque possui vários itens.' using errcode = '22023';
  end if;
  select item.* into v_item
  from public.sale_items as item
  where item.sale_id = p_sale_id
  for update;

  select count(*)::integer into v_payment_count
  from public.payments as payment where payment.sale_id = p_sale_id;
  if v_payment_count <> 1 then
    raise exception 'Esta venda não pode ser editada porque possui vários lançamentos financeiros.' using errcode = '22023';
  end if;
  select payment.* into v_payment
  from public.payments as payment
  where payment.sale_id = p_sale_id
  for update;

  if v_item.product_id = p_product_id then
    select product.* into v_old_product
    from public.products as product
    where product.id = v_item.product_id
    for update;
    if not found then
      raise exception 'O produto original não está disponível.' using errcode = 'P0002';
    end if;
    if p_quantity > v_item.quantity and v_old_product.quantity < p_quantity - v_item.quantity then
      raise exception 'Estoque insuficiente.' using errcode = '22023';
    end if;
    v_unit_price := v_item.unit_price;
  else
    -- Lock both products in a stable order to avoid deadlocks when two sales
    -- are edited concurrently and exchange the same products.
    perform product.id
    from public.products as product
    where product.id in (v_item.product_id, p_product_id)
    order by product.id
    for update;

    select product.* into v_old_product
    from public.products as product
    where product.id = v_item.product_id;
    select product.* into v_new_product
    from public.products as product
    where product.id = p_product_id
      and product.active = true
      and product.archived_at is null;
    if not found then
      raise exception 'O novo produto está indisponível.' using errcode = 'P0002';
    end if;
    if v_new_product.sale_price <= 0 then
      raise exception 'O produto precisa ter um preço de venda válido.' using errcode = '22023';
    end if;
    if v_new_product.quantity < p_quantity then
      raise exception 'Estoque insuficiente.' using errcode = '22023';
    end if;
    v_unit_price := v_new_product.sale_price;
  end if;

  v_subtotal := round(v_unit_price * p_quantity, 2);
  if v_sale.discount > v_subtotal then
    raise exception 'O desconto da venda não pode ser maior que o novo subtotal.' using errcode = '22023';
  end if;
  v_total := v_subtotal - v_sale.discount;

  if v_item.product_id = p_product_id then
    if p_quantity > v_item.quantity then
      update public.products
      set quantity = quantity - (p_quantity - v_item.quantity)
      where products.id = v_item.product_id;
      insert into public.stock_movements (product_id, movement_type, quantity, reason, created_by)
      values (v_item.product_id, 'exit', p_quantity - v_item.quantity,
              'Aumento de quantidade na venda #' || v_sale.number::text, auth.uid());
    elsif p_quantity < v_item.quantity then
      update public.products
      set quantity = quantity + (v_item.quantity - p_quantity)
      where products.id = v_item.product_id;
      insert into public.stock_movements (product_id, movement_type, quantity, reason, created_by)
      values (v_item.product_id, 'entry', v_item.quantity - p_quantity,
              'Redução de quantidade na venda #' || v_sale.number::text, auth.uid());
    end if;
  else
    update public.products
    set quantity = quantity + v_item.quantity
    where products.id = v_item.product_id;
    update public.products
    set quantity = quantity - p_quantity
    where products.id = p_product_id;
    insert into public.stock_movements (product_id, movement_type, quantity, reason, created_by)
    values (v_item.product_id, 'entry', v_item.quantity,
            'Troca de produto na venda #' || v_sale.number::text, auth.uid()),
           (p_product_id, 'exit', p_quantity,
            'Troca de produto na venda #' || v_sale.number::text, auth.uid());
  end if;

  update public.sale_items
  set product_id = p_product_id, quantity = p_quantity, unit_price = v_unit_price
  where sale_items.id = v_item.id;

  update public.sales as sale
  set customer_id = case when v_pay_later then null else p_customer_id end,
      customer_name = case when v_pay_later then btrim(p_customer_name) else null end,
      subtotal = v_subtotal,
      total = v_total,
      payment_method = p_payment_method,
      created_at = case when p_sale_date is null then sale.created_at else (p_sale_date::timestamp at time zone 'America/Sao_Paulo') end
  where sale.id = p_sale_id;

  update public.payments as payment
  set amount = v_total,
      payment_method = coalesce(p_payment_method, 'other'::public.payment_method),
      paid_at = case
        when v_pay_later then null
        when v_sale.payment_method is null then now()
        else payment.paid_at
      end,
      due_date = case when v_pay_later then p_due_date else null end
  where payment.id = v_payment.id;

  return query
  select sale.id, sale.number, sale.total, sale.payment_method, sale.created_at,
         sale.customer_id, sale.customer_name, item.product_id, item.quantity,
         item.unit_price, payment.due_date
  from public.sales as sale
  join public.sale_items as item on item.sale_id = sale.id
  join public.payments as payment on payment.sale_id = sale.id
  where sale.id = p_sale_id;
end;
$$;

revoke all on function public.update_sale(uuid, uuid, integer, uuid, public.payment_method, text, date, date) from public, anon;
grant execute on function public.update_sale(uuid, uuid, integer, uuid, public.payment_method, text, date, date) to authenticated;
