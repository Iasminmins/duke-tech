create or replace function public.update_sale_payments(
  p_sale_id uuid,
  p_payment_updates jsonb
)
returns table (id uuid, amount numeric, due_date date, paid_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
  v_entry jsonb;
  v_payment_id uuid;
  v_payment_amount numeric(12,2);
  v_paid_date date;
  v_paid_count integer;
  v_pending_count integer;
  v_updated_count integer := 0;
  v_paid_total numeric(12,2);
  v_outstanding numeric(12,2);
  v_pending_id uuid;
begin
  if auth.uid() is null or public.current_user_role() not in ('admin', 'employee') then
    raise exception 'Apenas a equipe autorizada pode editar recebimentos.' using errcode = '42501';
  end if;
  if p_payment_updates is null or jsonb_typeof(p_payment_updates) <> 'array' or jsonb_array_length(p_payment_updates) = 0 then
    raise exception 'Informe os recebimentos para atualizar.' using errcode = '22023';
  end if;

  select sale.* into v_sale
  from public.sales as sale
  where sale.id = p_sale_id and sale.cancelled_at is null
  for update;
  if not found then
    raise exception 'Venda não encontrada ou cancelada.' using errcode = 'P0002';
  end if;

  select count(*)::integer into v_paid_count
  from public.payments as payment
  where payment.sale_id = p_sale_id and payment.paid_at is not null;
  if v_paid_count <> jsonb_array_length(p_payment_updates) then
    raise exception 'Atualize todos os recebimentos da venda juntos.' using errcode = '22023';
  end if;
  if (select count(distinct entry ->> 'id') from jsonb_array_elements(p_payment_updates) as entries(entry)) <> jsonb_array_length(p_payment_updates) then
    raise exception 'Cada recebimento deve aparecer uma única vez.' using errcode = '22023';
  end if;

  v_paid_total := 0;
  for v_entry in select value from jsonb_array_elements(p_payment_updates)
  loop
    v_payment_id := nullif(v_entry ->> 'id', '')::uuid;
    v_payment_amount := nullif(v_entry ->> 'amount', '')::numeric(12,2);
    v_paid_date := nullif(v_entry ->> 'paid_date', '')::date;
    if v_payment_id is null or v_payment_amount is null or v_payment_amount <= 0 or v_paid_date is null then
      raise exception 'Cada recebimento precisa de valor positivo e data válida.' using errcode = '22023';
    end if;
    update public.payments as payment
    set amount = v_payment_amount,
        paid_at = v_paid_date::timestamp at time zone 'America/Sao_Paulo'
    where payment.id = v_payment_id
      and payment.sale_id = p_sale_id
      and payment.paid_at is not null;
    if not found then
      raise exception 'Um dos recebimentos não pertence a esta venda.' using errcode = '22023';
    end if;
    v_paid_total := v_paid_total + v_payment_amount;
    v_updated_count := v_updated_count + 1;
  end loop;

  if v_updated_count <> v_paid_count then
    raise exception 'Os recebimentos não puderam ser atualizados.' using errcode = '22023';
  end if;
  if v_paid_total > v_sale.total then
    raise exception 'A soma dos recebimentos não pode superar o total da venda.' using errcode = '22023';
  end if;
  v_outstanding := v_sale.total - v_paid_total;

  select count(*)::integer into v_pending_count
  from public.payments as payment
  where payment.sale_id = p_sale_id and payment.paid_at is null;
  if v_pending_count > 1 then
    raise exception 'Esta venda tem mais de um saldo pendente e precisa de conferência.' using errcode = '22023';
  elsif v_pending_count = 1 then
    select payment.id into v_pending_id
    from public.payments as payment
    where payment.sale_id = p_sale_id and payment.paid_at is null
    for update;
    if v_outstanding = 0 then
      delete from public.payments as payment where payment.id = v_pending_id;
    else
      update public.payments as payment set amount = v_outstanding
      where payment.id = v_pending_id;
    end if;
  elsif v_outstanding > 0 then
    insert into public.payments (sale_id, amount, payment_method, paid_at, created_by)
    values (p_sale_id, v_outstanding, coalesce(v_sale.payment_method, 'other'::public.payment_method), null, auth.uid());
  end if;

  return query
  select payment.id, payment.amount, payment.due_date, payment.paid_at
  from public.payments as payment
  where payment.sale_id = p_sale_id
  order by payment.paid_at nulls last, payment.id;
end;
$$;

revoke all on function public.update_sale_payments(uuid, jsonb) from public, anon;
grant execute on function public.update_sale_payments(uuid, jsonb) to authenticated;
