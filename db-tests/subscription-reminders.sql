-- ============================================================
-- Recordatorios de suscripción: cada aviso se registra una sola vez por
-- vencimiento, y solo el server puede registrarlos. Transacción revertida.
-- ============================================================
\set QUIET on
begin;
set local role postgres;
insert into public.organizations (id, name, slug, business_type, timezone, status, subscription_expires_at) values
  ('11111111-bbbb-0000-0000-000000000001', 'Barbería R', 'barberia-r-reminders', 'barbershop', 'America/Bogota', 'active', '2026-12-10T05:00:00Z');
insert into public.organization_members (organization_id, user_id, role) values
  ('11111111-bbbb-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'owner');

do $$ begin
  if not public.claim_subscription_reminder('11111111-bbbb-0000-0000-000000000001', 'expiring_5d', '2026-12-10T05:00:00Z') then
    raise exception 'FAIL: el primer aviso no se registró';
  end if;
  if public.claim_subscription_reminder('11111111-bbbb-0000-0000-000000000001', 'expiring_5d', '2026-12-10T05:00:00Z') then
    raise exception 'FAIL: el mismo aviso se registró dos veces';
  end if;
  if not public.claim_subscription_reminder('11111111-bbbb-0000-0000-000000000001', 'expiring_5d', '2027-01-09T05:00:00Z') then
    raise exception 'FAIL: después de pagar (otro vencimiento) el aviso debe volver a salir';
  end if;
  raise notice 'OK: cada recordatorio sale una vez por vencimiento';
end $$;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    perform public.claim_subscription_reminder('11111111-bbbb-0000-0000-000000000001', 'suspended', '2026-12-10T05:00:00Z');
    raise exception 'FAIL: un usuario de la app registró un recordatorio';
  exception when insufficient_privilege then null; end;
  begin
    if exists (select 1 from public.subscription_reminders) then
      raise exception 'FAIL: un usuario de la app ve los recordatorios';
    end if;
  exception when insufficient_privilege then null; end;
  raise notice 'OK: solo el server registra recordatorios';
end $$;

rollback;
