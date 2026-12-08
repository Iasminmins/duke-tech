alter table public.products
  add column if not exists variant_group_id uuid,
  add column if not exists variant_label text;

create unique index if not exists products_variant_label_unique
  on public.products (variant_group_id, lower(variant_label))
  where variant_group_id is not null and archived_at is null;

create or replace function public.save_product_size_group(
  p_variant_group_id uuid,
  p_name text,
  p_sale_price numeric,
  p_cost_price numeric,
  p_category_id uuid,
  p_image_url text,
  p_image_urls text[],
  p_show_on_site boolean,
  p_variants jsonb
)
returns setof public.products
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item jsonb;
  v_count integer;
  v_distinct_count integer;
  v_label text;
  v_quantity integer;
  v_minimum_stock integer;
  v_requested_id uuid;
  v_saved_id uuid;
  v_kept_ids uuid[] := '{}'::uuid[];
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode salvar produtos.' using errcode = '42501';
  end if;
  if p_variant_group_id is null or nullif(btrim(p_name), '') is null then
    raise exception 'Informe o nome do produto.' using errcode = '22023';
  end if;
  if p_sale_price is null or p_sale_price < 0 or p_cost_price is null or p_cost_price < 0 then
    raise exception 'Informe preços válidos.' using errcode = '22023';
  end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) = 0 then
    raise exception 'Adicione ao menos uma numeração.' using errcode = '22023';
  end if;

  select count(*)::integer,
         count(distinct lower(btrim(value ->> 'label')))::integer
    into v_count, v_distinct_count
  from jsonb_array_elements(p_variants) as entries(value);
  if v_count <> v_distinct_count
     or exists (select 1 from jsonb_array_elements(p_variants) as entries(value)
                where nullif(btrim(value ->> 'label'), '') is null) then
    raise exception 'Informe numerações únicas e não vazias.' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_variants)
  loop
    v_label := btrim(v_item ->> 'label');
    if coalesce(v_item ->> 'quantity', '') !~ '^\d+$'
       or coalesce(v_item ->> 'minimum_stock', '0') !~ '^\d+$' then
      raise exception 'Informe estoques inteiros iguais ou maiores que zero.' using errcode = '22023';
    end if;
    v_quantity := (v_item ->> 'quantity')::integer;
    v_minimum_stock := coalesce(nullif(v_item ->> 'minimum_stock', '')::integer, 0);
    v_requested_id := nullif(v_item ->> 'id', '')::uuid;

    if v_requested_id is not null then
      update public.products as product
      set name = btrim(p_name),
          sale_price = p_sale_price,
          cost_price = p_cost_price,
          quantity = v_quantity,
          minimum_stock = v_minimum_stock,
          category_id = p_category_id,
          image_url = p_image_url,
          image_urls = coalesce(p_image_urls, '{}'::text[]),
          show_on_site = coalesce(p_show_on_site, false),
          variant_label = v_label,
          active = true,
          archived_at = null
      where product.id = v_requested_id
        and product.variant_group_id = p_variant_group_id
      returning product.id into v_saved_id;
      if not found then
        raise exception 'Uma das numerações não pertence a este produto.' using errcode = '22023';
      end if;
    else
      select product.id into v_saved_id
      from public.products as product
      where product.variant_group_id = p_variant_group_id
        and lower(product.variant_label) = lower(v_label)
        and product.archived_at is null
      limit 1;
      if v_saved_id is null then
        insert into public.products (
          name, condition, sale_price, cost_price, quantity, minimum_stock,
          category_id, image_url, image_urls, show_on_site, variant_group_id, variant_label
        ) values (
          btrim(p_name), 'new'::public.product_condition, p_sale_price, p_cost_price,
          v_quantity, v_minimum_stock, p_category_id, p_image_url,
          coalesce(p_image_urls, '{}'::text[]), coalesce(p_show_on_site, false),
          p_variant_group_id, v_label
        ) returning id into v_saved_id;
      else
        update public.products as product
        set name = btrim(p_name),
            sale_price = p_sale_price,
            cost_price = p_cost_price,
            quantity = v_quantity,
            minimum_stock = v_minimum_stock,
            category_id = p_category_id,
            image_url = p_image_url,
            image_urls = coalesce(p_image_urls, '{}'::text[]),
            show_on_site = coalesce(p_show_on_site, false),
            active = true,
            archived_at = null
        where product.id = v_saved_id;
      end if;
    end if;
    v_kept_ids := array_append(v_kept_ids, v_saved_id);
  end loop;

  if exists (
    select 1 from public.products as product
    where product.variant_group_id = p_variant_group_id
      and product.archived_at is null
      and not (product.id = any(v_kept_ids))
      and product.quantity > 0
  ) then
    raise exception 'Zere o estoque de uma numeração antes de removê-la.' using errcode = '22023';
  end if;

  update public.products as product
  set active = false, archived_at = now()
  where product.variant_group_id = p_variant_group_id
    and product.archived_at is null
    and not (product.id = any(v_kept_ids));

  return query
  select product.* from public.products as product
  where product.id = any(v_kept_ids)
  order by lower(product.variant_label);
end;
$$;

revoke all on function public.save_product_size_group(uuid, text, numeric, numeric, uuid, text, text[], boolean, jsonb) from public, anon;
grant execute on function public.save_product_size_group(uuid, text, numeric, numeric, uuid, text, text[], boolean, jsonb) to authenticated;

create or replace function public.get_public_catalog_products_with_variants()
returns table (
  id uuid,
  name text,
  brand text,
  category text,
  condition text,
  sale_price numeric,
  description text,
  image_url text,
  image_urls text[],
  variants jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(product.variant_group_id, product.id),
    product.name,
    product.brand,
    category.name,
    product.condition::text,
    product.sale_price,
    product.description,
    product.image_url,
    case
      when cardinality(product.image_urls) > 0 then product.image_urls
      when product.image_url is not null then array[product.image_url]
      else '{}'::text[]
    end,
    coalesce(
      jsonb_agg(
        jsonb_build_object('id', product.id, 'label', product.variant_label, 'available', product.quantity > 0)
        order by lower(product.variant_label)
      ) filter (where product.variant_group_id is not null),
      '[]'::jsonb
    )
  from public.products as product
  left join public.categories as category on category.id = product.category_id
  where product.show_on_site = true
    and product.active = true
    and product.archived_at is null
  group by coalesce(product.variant_group_id, product.id), product.name, product.brand,
           category.name, product.condition, product.sale_price, product.description,
           product.image_url, product.image_urls
  order by min(product.created_at) desc, product.name asc;
$$;

revoke all on function public.get_public_catalog_products_with_variants() from public;
revoke execute on function public.get_public_catalog_products_with_variants() from anon, authenticated;
grant execute on function public.get_public_catalog_products_with_variants() to anon, authenticated;
