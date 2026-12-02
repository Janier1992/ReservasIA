-- ============================================================
-- Número de comprobante corto y consecutivo para los pagos en línea.
--
-- El comprobante que recibe el negocio (server/src/services/payments/
-- paymentReceipt.ts) mostraba la referencia larga de Wompi (RIA-<uuid>).
-- Ahora cada pago confirmado recibe un número consecutivo (1, 2, 3…) que
-- el correo muestra como RIA-000001. Lo asigna la misma función que
-- confirma el pago, en la misma transacción, así que no hay saltos por
-- pagos rechazados ni números repetidos por reintentos de Wompi.
-- ============================================================

create sequence if not exists public.subscription_receipt_number_seq;

alter table public.subscription_payments
  add column if not exists receipt_number bigint;

create unique index if not exists uq_subscription_payments_receipt_number
  on public.subscription_payments (receipt_number) where receipt_number is not null;

-- Los pagos en línea ya confirmados reciben su número en orden de pago.
-- Corre como dueño de la tabla, así que el trigger que restringe a soporte
-- no aplica (is_backend_caller).
update public.subscription_payments p
   set receipt_number = n.num
  from (
    select id, nextval('public.subscription_receipt_number_seq') as num
      from (
        select id from public.subscription_payments
         where provider = 'wompi' and status = 'confirmed' and receipt_number is null
         order by paid_at nulls last, created_at
      ) ordered
  ) n
 where p.id = n.id;

-- El negocio no puede reservarse un número de comprobante al reportar un
-- pago manual (bloquearía el número que le toca a un pago de Wompi).
drop policy if exists "subscription_payments_insert_admin" on public.subscription_payments;
create policy "subscription_payments_insert_admin"
  on public.subscription_payments for insert
  to authenticated
  with check (
    public.is_org_admin_or_owner(organization_id)
    and submitted_by = (select auth.uid())
    and provider = 'manual'
    and status = 'pending'
    and reference is null
    and receipt_number is null
  );

-- Soporte tampoco puede cambiar el número de comprobante.
create or replace function public.restrict_support_subscription_payment_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if public.is_backend_caller() then
    return new;
  end if;
  if new.organization_id is distinct from old.organization_id
    or new.submitted_by is distinct from old.submitted_by
    or new.receipt_storage_path is distinct from old.receipt_storage_path
    or new.amount is distinct from old.amount
    or new.note is distinct from old.note
    or new.created_at is distinct from old.created_at
    or new.provider is distinct from old.provider
    or new.reference is distinct from old.reference
    or new.months is distinct from old.months
    or new.amount_in_cents is distinct from old.amount_in_cents
    or new.provider_transaction_id is distinct from old.provider_transaction_id
    or new.provider_status is distinct from old.provider_status
    or new.paid_at is distinct from old.paid_at
    or new.receipt_number is distinct from old.receipt_number
  then
    raise exception 'Solo se pueden modificar status, reviewed_by y reviewed_at de un pago reportado';
  end if;
  -- Un pago en línea lo resuelve Wompi, no soporte.
  if old.provider = 'wompi' and new.status is distinct from old.status then
    raise exception 'Los pagos en línea los confirma Wompi, no soporte';
  end if;
  return new;
end;
$$;

-- Igual que en 20261129090000, más el número de comprobante.
create or replace function public.apply_online_subscription_payment(
  p_reference text,
  p_transaction_id text,
  p_status text,
  p_amount_in_cents bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_payment public.subscription_payments%rowtype;
  v_current timestamptz;
  v_expires timestamptz;
  v_receipt_number bigint;
begin
  if not public.is_backend_caller() then
    raise exception 'Solo el server aplica pagos en línea' using errcode = '42501';
  end if;

  select * into v_payment
    from public.subscription_payments
   where reference = p_reference and provider = 'wompi'
   for update;

  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_payment.status <> 'pending' then
    return jsonb_build_object('result', 'already_processed', 'status', v_payment.status);
  end if;

  if p_status <> 'APPROVED' then
    update public.subscription_payments
       set status = 'rejected', provider_status = p_status, provider_transaction_id = p_transaction_id, reviewed_at = now()
     where id = v_payment.id;
    return jsonb_build_object('result', 'rejected', 'organization_id', v_payment.organization_id);
  end if;

  -- Wompi cobró otro monto que el que firmamos: no se activa nada.
  if p_amount_in_cents is distinct from v_payment.amount_in_cents then
    update public.subscription_payments
       set status = 'rejected', provider_status = 'AMOUNT_MISMATCH', provider_transaction_id = p_transaction_id, reviewed_at = now()
     where id = v_payment.id;
    return jsonb_build_object('result', 'amount_mismatch', 'organization_id', v_payment.organization_id);
  end if;

  update public.subscription_payments
     set status = 'confirmed', provider_status = p_status, provider_transaction_id = p_transaction_id,
         paid_at = now(), reviewed_at = now(),
         receipt_number = nextval('public.subscription_receipt_number_seq')
   where id = v_payment.id
  returning receipt_number into v_receipt_number;

  -- Mismo criterio que confirm-subscription-payment: 30 días por mes,
  -- sumados desde el vencimiento si todavía no pasó, o desde hoy.
  select subscription_expires_at into v_current from public.organizations where id = v_payment.organization_id for update;
  v_expires := greatest(coalesce(v_current, now()), now()) + make_interval(days => 30 * v_payment.months);
  update public.organizations
     set status = 'active', subscription_expires_at = v_expires
   where id = v_payment.organization_id;

  return jsonb_build_object(
    'result', 'confirmed',
    'organization_id', v_payment.organization_id,
    'months', v_payment.months,
    'subscription_expires_at', v_expires,
    'receipt_number', v_receipt_number
  );
end;
$$;

revoke all on function public.apply_online_subscription_payment(text, text, text, bigint) from public;
grant execute on function public.apply_online_subscription_payment(text, text, text, bigint) to authenticated;
