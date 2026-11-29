-- ============================================================
-- Pagos en línea de la suscripción con Wompi (Bancolombia).
--
-- Hasta ahora el negocio pagaba por Nequi, subía el comprobante y soporte lo
-- confirmaba a mano. Con Wompi el negocio paga en el checkout (Nequi, PSE,
-- tarjeta, Botón Bancolombia) y la confirmación llega sola:
--
--   1. La Edge Function wompi-checkout calcula el monto con los precios
--      vigentes (app/src/lib/pricing.ts), crea aquí una fila 'pending' con
--      provider = 'wompi' y una referencia única, y firma el checkout.
--   2. Wompi avisa al compute service (POST /api/webhooks/wompi) cuando la
--      transacción termina. El server valida la firma del evento y llama a
--      apply_online_subscription_payment (abajo), que confirma el pago y
--      extiende el vencimiento en una sola transacción.
--
-- El pago manual por Nequi sigue igual (provider = 'manual') como respaldo.
-- ============================================================

alter table public.subscription_payments
  alter column receipt_storage_path drop not null,
  add column if not exists provider text not null default 'manual',
  add column if not exists reference text,
  add column if not exists months integer,
  add column if not exists amount_in_cents bigint,
  add column if not exists provider_transaction_id text,
  add column if not exists provider_status text,
  add column if not exists paid_at timestamptz;

alter table public.subscription_payments drop constraint if exists subscription_payments_provider_check;
alter table public.subscription_payments add constraint subscription_payments_provider_check check (provider in ('manual', 'wompi'));

-- El pago manual sigue necesitando su comprobante; el de Wompi no tiene.
alter table public.subscription_payments drop constraint if exists subscription_payments_receipt_check;
alter table public.subscription_payments add constraint subscription_payments_receipt_check
  check (provider <> 'manual' or receipt_storage_path is not null);

-- Un pago en línea siempre sabe cuánto y por cuántos meses se cobró.
alter table public.subscription_payments drop constraint if exists subscription_payments_online_check;
alter table public.subscription_payments add constraint subscription_payments_online_check
  check (provider <> 'wompi' or (reference is not null and months in (1, 12) and amount_in_cents > 0));

create unique index if not exists uq_subscription_payments_reference
  on public.subscription_payments (reference) where reference is not null;

-- ------------------------------------------------------------
-- El negocio solo puede reportar pagos MANUALES y pendientes. Antes la
-- policy no fijaba el estado: un dueño podía insertar una fila ya
-- "confirmada" (no extendía nada, pero ensuciaba el historial). Las filas
-- de Wompi las crea únicamente la Edge Function con la clave admin, así el
-- monto y los meses de cada referencia son siempre los del servidor.
-- ------------------------------------------------------------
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
  );

-- Soporte sigue pudiendo tocar solo status/reviewed_by/reviewed_at; ahora
-- tampoco los datos del pago en línea (referencia, meses, monto en centavos,
-- transacción). El webhook los escribe con la clave admin vía la función
-- de abajo, que corre como su dueño.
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

-- ------------------------------------------------------------
-- Resultado de una transacción de Wompi. La llama el compute service
-- después de validar la firma del evento. Idempotente: Wompi reintenta los
-- eventos y una referencia solo se aplica una vez (la fila se bloquea con
-- FOR UPDATE, así dos eventos simultáneos no extienden dos veces).
--
--   p_status: el estado final de Wompi (APPROVED, DECLINED, VOIDED, ERROR).
--   Devuelve result: confirmed | rejected | already_processed |
--   amount_mismatch | not_found, y para confirmed el negocio y el nuevo
--   vencimiento (el server manda el correo).
-- ------------------------------------------------------------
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
         paid_at = now(), reviewed_at = now()
   where id = v_payment.id;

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
    'subscription_expires_at', v_expires
  );
end;
$$;

revoke all on function public.apply_online_subscription_payment(text, text, text, bigint) from public;
grant execute on function public.apply_online_subscription_payment(text, text, text, bigint) to authenticated;
