alter table public.sales add column notes text;

create or replace function public.create_sale_with_items_and_notes(
  p_items jsonb,
  p_customer_id uuid default null,
  p_payment_method public.payment_method default null,
  p_customer_name text default null,
  p_due_date date default null,
  p_notes text default null
)
returns table (
  id uuid,
  number bigint,
  total numeric,
  payment_method public.payment_method,
  created_at timestamptz,
  customer_id uuid,
  customer_name text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_product public.products%rowtype;
  v_item record;
  v_total numeric(12,2) := 0;
  v_item_count integer;
  v_pay_later boolean := p_payment_method is null;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode registrar vendas.' using errcode = '42501';
  end if;
  if p_items is null then
    raise exception 'Adicione ao menos um produto à venda.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'A lista de produtos da venda é inválida.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Adicione ao menos um produto à venda.' using errcode = '22023';
  end if;
  if length(p_notes) > 1000 then
    raise exception 'A observação deve ter no máximo 1000 caracteres.' using errcode = '22023';
  end if;

  select count(*)::integer into v_item_count
  from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2));
  if v_item_count < 1 or exists (
    select 1
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2))
    where item.product_id is null or item.quantity is null or item.quantity < 1
       or item.unit_price is null or item.unit_price < 0
  ) then
    raise exception 'Informe produtos, quantidades e preços válidos.' using errcode = '22023';
  end if;
  if v_item_count <> (
    select count(distinct item.product_id)::integer
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2))
  ) then
    raise exception 'Cada produto deve aparecer uma única vez na venda.' using errcode = '22023';
  end if;

  -- Lock products in a stable order to prevent simultaneous sales from overselling stock.
  perform product.id
  from public.products as product
  join (
    select item.product_id
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2))
    group by item.product_id
  ) as requested on requested.product_id = product.id
  order by product.id
  for update of product;

  for v_item in
    select item.product_id, item.quantity, item.unit_price
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2))
    order by item.product_id
  loop
    select product.* into v_product
    from public.products as product
    where product.id = v_item.product_id
      and product.active = true
      and product.archived_at is null;
    if not found then
      raise exception 'Produto indisponível.' using errcode = 'P0002';
    end if;
    if v_product.quantity < v_item.quantity then
      raise exception 'Estoque insuficiente para %.', v_product.name using errcode = '22023';
    end if;
    v_total := v_total + round(v_item.unit_price * v_item.quantity, 2);
  end loop;

  if v_pay_later and nullif(btrim(p_customer_name), '') is null then
    raise exception 'Informe o nome do cliente para registrar a venda a prazo.' using errcode = '22023';
  end if;

  insert into public.sales (customer_id, customer_name, subtotal, total, payment_method, created_by, notes)
  values (case when v_pay_later then null else p_customer_id end,
          case when v_pay_later then btrim(p_customer_name) else null end,
          v_total, v_total,
          case when v_total = 0 then null else p_payment_method end,
          auth.uid(), nullif(btrim(p_notes), ''))
  returning * into v_sale;

  for v_item in
    select item.product_id, item.quantity, item.unit_price
    from jsonb_to_recordset(p_items) as item(product_id uuid, quantity integer, unit_price numeric(12,2))
    order by item.product_id
  loop
    select product.* into v_product
    from public.products as product
    where product.id = v_item.product_id;

    insert into public.sale_items (sale_id, product_id, quantity, unit_price)
    values (v_sale.id, v_product.id, v_item.quantity, v_item.unit_price);

    update public.products
    set quantity = quantity - v_item.quantity
    where products.id = v_product.id;

    insert into public.stock_movements (product_id, movement_type, quantity, reason, created_by)
    values (v_product.id, 'exit', v_item.quantity, 'Venda #' || v_sale.number::text, auth.uid());
  end loop;

  if v_total > 0 then
    insert into public.payments (sale_id, amount, payment_method, paid_at, due_date, created_by)
    values (v_sale.id, v_total, coalesce(p_payment_method, 'other'::public.payment_method),
            case when v_pay_later then null else now() end,
            case when v_pay_later then p_due_date else null end,
            auth.uid());
  end if;

  return query select v_sale.id, v_sale.number, v_sale.total, v_sale.payment_method,
                      v_sale.created_at, v_sale.customer_id, v_sale.customer_name;
end;
$$;

revoke all on function public.create_sale_with_items_and_notes(jsonb, uuid, public.payment_method, text, date, text) from public, anon;
grant execute on function public.create_sale_with_items_and_notes(jsonb, uuid, public.payment_method, text, date, text) to authenticated;
