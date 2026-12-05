create or replace function public.update_sale_payment_dates(
  p_sale_id uuid,
  p_payment_dates jsonb
)
returns table (id uuid, paid_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_entry jsonb;
  v_payment_id uuid;
  v_paid_date date;
  v_expected_count integer;
  v_updated_count integer := 0;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode alterar datas de pagamento.' using errcode = '42501';
  end if;
  if p_payment_dates is null or jsonb_typeof(p_payment_dates) <> 'array' or jsonb_array_length(p_payment_dates) = 0 then
    raise exception 'Informe ao menos uma data de recebimento.' using errcode = '22023';
  end if;

  select sale.* into v_sale
  from public.sales as sale
  where sale.id = p_sale_id and sale.cancelled_at is null
  for update;
  if not found then
    raise exception 'Venda não encontrada ou cancelada.' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_expected_count
  from public.payments as payment
  where payment.sale_id = p_sale_id and payment.paid_at is not null;
  if v_expected_count <> jsonb_array_length(p_payment_dates) then
    raise exception 'Atualize todas as parcelas recebidas juntas.' using errcode = '22023';
  end if;
  if (select count(distinct entry ->> 'id') from jsonb_array_elements(p_payment_dates) as entries(entry)) <> jsonb_array_length(p_payment_dates) then
    raise exception 'Cada recebimento deve aparecer uma única vez.' using errcode = '22023';
  end if;

  for v_entry in select value from jsonb_array_elements(p_payment_dates)
  loop
    v_payment_id := nullif(v_entry ->> 'id', '')::uuid;
    v_paid_date := nullif(v_entry ->> 'paid_date', '')::date;
    if v_payment_id is null or v_paid_date is null then
      raise exception 'Cada recebimento precisa de uma data válida.' using errcode = '22023';
    end if;

    update public.payments as payment
    set paid_at = v_paid_date::timestamp at time zone 'America/Sao_Paulo'
    where payment.id = v_payment_id
      and payment.sale_id = p_sale_id
      and payment.paid_at is not null;
    if not found then
      raise exception 'Um dos recebimentos não pertence a esta venda.' using errcode = '22023';
    end if;
    v_updated_count := v_updated_count + 1;
  end loop;

  if v_updated_count <> v_expected_count then
    raise exception 'As datas dos recebimentos não puderam ser atualizadas.' using errcode = '22023';
  end if;

  return query
  select payment.id, payment.paid_at
  from public.payments as payment
  where payment.sale_id = p_sale_id and payment.paid_at is not null
  order by payment.paid_at, payment.id;
end;
$$;

revoke all on function public.update_sale_payment_dates(uuid, jsonb) from public, anon;
grant execute on function public.update_sale_payment_dates(uuid, jsonb) to authenticated;
